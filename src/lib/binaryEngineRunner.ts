import { getSettingValue, setSettingValue } from "./db";
import { DEFAULT_TENANT, currentBinaryTenant, runWithBinaryTenant, tenantKey } from "./tenant";
import { getRiskLimitsForTenant, listActiveBotTenants } from "./users";
import {
  buyDerivContract,
  DEFAULT_DERIV_APP_ID,
  DerivAccountInfo,
  DerivCandle,
  fetchDerivActiveSymbols,
  fetchDerivCandles,
  fetchDerivContractStatus,
  classifyDerivSymbol,
  getCachedDerivRiseFallSupport,
  getDerivRiseFallSupport,
  getDerivTradingTimes,
  getDerivTradingWindow,
  getMinStakeUsdForSymbol,
  isWithinDerivTradingWindow,
  getLastDerivLatencyMs,
  isDerivSocketClosedError,
  isStructurallyNonBinarySymbol,
  verifyDerivCredentials,
} from "./derivClient";
import {
  ALL_BINARY_STRATEGIES,
  analyzeBinarySignal,
  BinaryExecutionMode,
  BinarySignalResult,
  BinaryStrategyId,
  BinaryTimeframe,
  computeHtfTrendBias,
  isTimeframeTradableAtMinimum,
  MarketRegime,
  timeframeToGranularitySec,
  timeframeToMinutes,
} from "./binaryStrategy";
import { fetchEconomicCalendar, type EconomicEventItem } from "./goldNews";
import {
  DEFAULT_BINARY_NEWS_RESTRICTIONS,
  binaryNewsBlackoutReason,
  type BinaryNewsRestrictions,
} from "./binaryNews";
import {
  DEFAULT_BINARY_TELEGRAM_BOT_TOKEN,
  DEFAULT_BINARY_TELEGRAM_CHAT_ID,
  notifyBinaryError,
  notifyPocketOptionError,
  notifyUserTradeEvent,
} from "./binaryTelegram";
import {
  analyzeLossMartingaleRecovery,
  BinaryAccountProfile,
  BinaryClosedTrade,
  BinaryOpenContract,
  computeBinaryAccountMetrics,
  computeStrategyAnalytics,
  getLocalBinaryDemoAccount,
  getSymbolDefaultPayoutPct,
  openLocalBinaryContract,
  saveLocalBinaryDemoAccount,
  settleLocalBinaryContracts,
  StrategyPerformanceRow,
} from "./binaryDemoAccount";
import { computeCapitalMartingaleSchedule } from "./binaryDemoMath";
import {
  fetchPocketOptionCandles,
  getPocketOptionBalance,
  getPocketOptionOrders,
  getPocketOptionPayouts,
  placePocketOptionTrade,
} from "./binaryPocketOption";
import {
  callPocketOptionBridge,
  getSsidForMode,
  loadPocketOptionConfigAsync,
} from "./pocketOptionBridge";
import { resampleCandlesFrom1m } from "./pocketOptionAutoScan";
import { ensureLiveForexSubscriptions, getLiveForex1mCandles } from "./liveForexStream";

export const BINARY_CONFIG_KEY = "binary_bot_config_v2";
export const BINARY_STATE_KEY = "binary_engine_state_v2";

/**
 * Starter Pocket Option assets for the strategy engine (spec §5: forex + OTC variants, OTC
 * excluded from research scope but fine for live scanning). Users can add more PO assets in
 * Settings — anything not in this list is scanned normally if it matches a saved symbol.
 */
const PO_DEFAULT_ASSETS = ["EURUSD", "GBPUSD", "USDJPY", "EURUSD_otc", "GBPUSD_otc", "USDJPY_otc"];
const DERIV_ONLY_SYMBOL_RE =
  /^(frx|cry|WLD|OTC_|R_\d+|1HZ\d+V|RDBEAR|RDBULL|JD\d+|BOOM\d+|CRASH\d+|stpRNG)/i;

export function isDerivOnlySymbol(sym: string): boolean {
  return DERIV_ONLY_SYMBOL_RE.test((sym || "").trim());
}
let lastPoAutoReconnectAt = 0;

export type TradingSessionName = "ASIA" | "LONDON" | "NEW_YORK";

export const TRADING_SESSIONS: Record<
  TradingSessionName,
  { label: string; startHourUtc: number; endHourUtc: number }
> = {
  ASIA: { label: "Asia · 00:00–09:00 UTC", startHourUtc: 0, endHourUtc: 9 },
  LONDON: { label: "London · 07:00–16:00 UTC", startHourUtc: 7, endHourUtc: 16 },
  NEW_YORK: { label: "New York · 12:00–21:00 UTC", startHourUtc: 12, endHourUtc: 21 },
};

export function normalizeTradingSessions(raw: any): TradingSessionName[] {
  const all: TradingSessionName[] = ["ASIA", "LONDON", "NEW_YORK"];
  if (!Array.isArray(raw)) return all;
  const picked = raw.filter((v): v is TradingSessionName => all.includes(v));
  return picked.length ? Array.from(new Set(picked)) : all;
}

export function activeTradingSessions(nowDate = new Date()): TradingSessionName[] {
  const hour = nowDate.getUTCHours() + nowDate.getUTCMinutes() / 60;
  return (Object.keys(TRADING_SESSIONS) as TradingSessionName[]).filter((name) => {
    const { startHourUtc, endHourUtc } = TRADING_SESSIONS[name];
    return startHourUtc <= endHourUtc
      ? hour >= startHourUtc && hour < endHourUtc
      : hour >= startHourUtc || hour < endHourUtc;
  });
}

/** Forex is only traded while at least one of the member's chosen sessions is open. */
export function isForexSessionOpen(
  config: Pick<BinaryBotConfig, "tradingSessions">,
  nowDate = new Date()
): boolean {
  const chosen = normalizeTradingSessions(config.tradingSessions);
  const active = activeTradingSessions(nowDate);
  return chosen.some((s) => active.includes(s));
}

export interface SymbolBinaryConfig {
  symbol: string;
  label?: string;
  timeframes: BinaryTimeframe[];
  expiryCandlesOverride?: number; // 0 or undefined = use strategy default
  enabledStrategies: BinaryStrategyId[];
  strategiesByTimeframe?: Partial<Record<BinaryTimeframe, BinaryStrategyId[]>>;
  bypassPayoutFilter?: boolean;
}

export interface BinaryBotConfig {
  accountMode: BinaryAccountProfile;
  derivAppId: string;
  derivDemoToken: string;
  derivRealToken: string;
  derivDemoAccountInfo: DerivAccountInfo | null;
  derivRealAccountInfo: DerivAccountInfo | null;
  virtualBankrollCapUsd: number; // 0 = disabled (use full balance)

  autoTradeEnabled: boolean;
  executionMode: BinaryExecutionMode;
  activeSymbol: string; // Currently viewed chart symbol
  activeTimeframe: BinaryTimeframe; // Currently viewed chart timeframe
  symbolConfigs: SymbolBinaryConfig[];
  disabledStrategies: BinaryStrategyId[];

  // Position sizing & part-trade controls
  stakeMode: "FIXED" | "RISK_PCT" | "MTG_CAPITAL";
  stakeUsd: number;
  riskPct: number;
  minConfidence: number;
  maxConcurrentTrades: number;
  maxTradesPerSymbol: number;
  cooldownSeconds: number;

  // Martingale Recovery Module
  martingaleEnabled: boolean;
  martingaleMultiplier: number;
  martingaleMaxSteps: number;
  martingaleScope: "GLOBAL" | "PER_SYMBOL";
  /** Recovery (ladder) entries must clear this confidence, not just minConfidence. */
  martingaleMinConfidence: number;
  martingaleCapitalMinPayoutPct?: number;
  maxSingleStakeUsd: number;

  // Hard Circuit Breakers & Trailing Profit Lock
  dailyStopLossType: "USD" | "PCT";
  dailyStopLossValue: number;
  dailyTakeProfitType: "USD" | "PCT";
  dailyTakeProfitValue: number;
  trailingProfitLockEnabled: boolean;
  trailingProfitTriggerUsd: number;
  trailingProfitLockPct: number;

  // Economic News Blackout (Forex & Metals)
  newsBlackoutEnabled: boolean;
  /** Legacy single window, kept for compatibility with older saved configs. */
  newsBlackoutMins: number;
  news: BinaryNewsRestrictions;

  // AI Auto-Prune Rule
  autoPruneEnabled: boolean;
  autoPruneMinWinRate: number;
  autoPruneWindow: number;

  // Scanner & Calibration Defaults
  calibrationMinWinRate: number;
  minPayoutPct: number;
  allowedTimeframes: BinaryTimeframe[];
  tradeMarketScope: "ALL" | "FOREX" | "OTC" | "CRYPTO" | "COMMODITIES";
  autoSessionScope: boolean;
  /** Forex liquidity windows the scanner may trade inside (UTC). */
  tradingSessions: TradingSessionName[];

  // Telegram Error Notifications
  telegramEnabled: boolean;
  telegramBotToken: string;
  telegramChatId: string;
}

export interface RadarOpportunity {
  key: string; // `${symbol}:${timeframe}`
  symbol: string;
  timeframe: BinaryTimeframe;
  price: number;
  regime: MarketRegime;
  direction: "CALL" | "PUT" | "NEUTRAL";
  confidence: number;
  strategyUsed: BinaryStrategyId;
  agreeingCount: number;
  payoutPct: number;
  provenWinRatePct?: number;
  provenProfitFactor?: number;
  edgeScore?: number;
  recommendedExpiryMinutes: number;
  reasons: string[];
  sparkline?: number[];
  updatedAt: number;
}

export interface BinaryActivityLogEntry {
  id: string;
  timestamp: number;
  level: "INFO" | "TRADE" | "WARN" | "ERROR" | "AI";
  message: string;
}

export type AiCoreState =
  | "STANDBY"
  | "SCANNING"
  | "ANALYZING_CONFLUENCE"
  | "EXECUTING_ORDER"
  | "COOLDOWN";

export interface BinaryEngineState {
  aiState: AiCoreState;
  wsLatencyMs: number;
  derivDemoOpenContracts: BinaryOpenContract[];
  derivDemoClosedTrades: BinaryClosedTrade[];
  derivRealOpenContracts: BinaryOpenContract[];
  derivRealClosedTrades: BinaryClosedTrade[];
  /** Pocket Option bridge session: open contracts tracked by bridge orderId. */
  poOpenContracts: BinaryOpenContract[];
  poClosedTrades: BinaryClosedTrade[];
  /** Last known Pocket Option account balance (synced from the bridge each cycle). */
  poBalance: number | null;
  poBalanceCurrency: string | null;
  lastTradeTimeBySymbol: Record<string, number>;
  lossStreakGlobal: number;
  lossStreakBySymbol: Record<string, number>;
  symbolPausedUntil?: Record<string, number>;
  /** Minimum Rise/Fall expiry Deriv demands per market, learned from real order rejections. */
  minExpiryBySymbol?: Record<string, number>;
  strategyPausedUntilByKey?: Record<string, number>;
  peakTodayNetPnl?: number;
  peakTodayDate?: string;
  /** Last news lockout we logged, so the activity feed is not flooded every scan. */
  newsBlackoutReason?: string | null;
  newsBlackoutLoggedAt?: number;
  /**
   * Risk-driven pause. Unlike flipping autoTradeEnabled off, this is temporary: the scanner keeps
   * running and the bot resumes by itself at `until` (the next UTC day for daily limits).
   */
  riskHalt?: { reason: string; until: number; hitAt: number; kind: "SL" | "TP" | "TRAIL" } | null;
  /** Last "no trade" explanation we wrote, so the feed isn't spammed every 10s. */
  noTradeReason?: string | null;
  noTradeLoggedAt?: number;
  /** Throttles the "AI signal -> order" line so one stuck signal doesn't flood the feed. */
  lastSignalLogKey?: string | null;
  lastSignalLogAt?: number;
  radarOpportunities: RadarOpportunity[];
  lastCandlesByKey: Record<string, DerivCandle[]>;
  activityLog: BinaryActivityLogEntry[];
  logsClearedAt?: number;
}

const ALL_STRAT_IDS: BinaryStrategyId[] = ALL_BINARY_STRATEGIES.map((s) => s.id);

/**
 * Resolve which strategies a chart/timeframe should be analysed with.
 *
 * Falls back to every registered (non-disabled) strategy when the configured list is empty
 * or holds only ids that no longer exist. Without this, a stale or blanked config made
 * analyzeBinarySignal() run with zero strategies, so the chart silently reported NEUTRAL
 * forever and the scanner logged "0 signals" while auto-trade sat idle.
 */
/** Bars requested for the chart on screen: one WebSocket frame, deep enough for every indicator. */
const ACTIVE_CHART_BARS = 1200;

/**
 * Auto trades are capped at 15 minutes. Binary options pay at most ~2x, so a 20-30 minute hold
 * has the same payout but far more time exposure; the shortest tradeable expiry is the better one.
 */
export const AUTO_TRADE_MAX_DURATION_MINUTES = 15;

/** Smallest allowed timeframe that Deriv will actually book for this market. */
function smallestTradableTimeframe(
  allowed: Set<BinaryTimeframe>,
  minMinutes: number,
  maxMinutes: number
): BinaryTimeframe | null {
  const ordered = Array.from(allowed).sort(
    (a, b) => timeframeToMinutes(a) - timeframeToMinutes(b)
  );
  for (const tf of ordered) {
    const minutes = timeframeToMinutes(tf);
    if (minutes < minMinutes) continue;
    if (maxMinutes > 0 && minutes > maxMinutes) return null;
    return tf;
  }
  return null;
}

/** Strategies configured for the timeframe closest to the promoted one. */
function nearestConfiguredStrategies(
  sc: SymbolBinaryConfig,
  tf: BinaryTimeframe
): BinaryStrategyId[] | undefined {
  const entries = Object.entries(sc.strategiesByTimeframe || {}) as Array<
    [BinaryTimeframe, BinaryStrategyId[]]
  >;
  if (entries.length === 0) return undefined;
  const target = timeframeToMinutes(tf);
  let best: BinaryStrategyId[] | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [entryTf, list] of entries) {
    const distance = Math.abs(timeframeToMinutes(entryTf) - target);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = list;
    }
  }
  return best;
}

function resolveChartStrategies(
  config: BinaryBotConfig,
  tfSpecific: BinaryStrategyId[] | undefined,
  enabledStrategies: BinaryStrategyId[] | undefined
): BinaryStrategyId[] {
  const disabled = new Set(config.disabledStrategies || []);
  const target = tfSpecific !== undefined ? tfSpecific : enabledStrategies;
  const usable = (target || []).filter((id) => ALL_STRAT_IDS.includes(id) && !disabled.has(id));
  if (usable.length > 0) return usable;
  const fallback = ALL_STRAT_IDS.filter((id) => !disabled.has(id));
  return fallback.length > 0 ? fallback : ALL_STRAT_IDS;
}

export const DEFAULT_BINARY_CONFIG: BinaryBotConfig = {
  accountMode: "LOCAL",
  derivAppId: DEFAULT_DERIV_APP_ID,
  derivDemoToken: "",
  derivRealToken: "",
  derivDemoAccountInfo: null,
  derivRealAccountInfo: null,
  virtualBankrollCapUsd: 0,

  autoTradeEnabled: false,
  executionMode: "OR_MODE",
  activeSymbol: "R_100",
  activeTimeframe: "1m",
  symbolConfigs: [
    { symbol: "R_100", label: "Volatility 100 Index", timeframes: ["1m", "2m"], enabledStrategies: [...ALL_STRAT_IDS] },
    { symbol: "R_75", label: "Volatility 75 Index", timeframes: ["1m", "3m"], enabledStrategies: [...ALL_STRAT_IDS] },
    { symbol: "R_50", label: "Volatility 50 Index", timeframes: ["1m", "5m"], enabledStrategies: [...ALL_STRAT_IDS] },
    { symbol: "1HZ100V", label: "Volatility 100 (1s) Index", timeframes: ["1m"], enabledStrategies: [...ALL_STRAT_IDS] },
  ],
  disabledStrategies: [],

  stakeMode: "FIXED",
  stakeUsd: 1.0,
  riskPct: 2.0,
  minConfidence: 68,
  maxConcurrentTrades: 3,
  maxTradesPerSymbol: 1,
  cooldownSeconds: 45,

  martingaleEnabled: false,
  martingaleMultiplier: 2.1,
  martingaleMaxSteps: 3,
  martingaleScope: "GLOBAL",
  martingaleMinConfidence: 86,
  maxSingleStakeUsd: 25,

  dailyStopLossType: "USD",
  dailyStopLossValue: 50,
  dailyTakeProfitType: "USD",
  dailyTakeProfitValue: 100,
  trailingProfitLockEnabled: true,
  trailingProfitTriggerUsd: 15,
  trailingProfitLockPct: 60,
  newsBlackoutEnabled: true,
  newsBlackoutMins: 20,
  news: DEFAULT_BINARY_NEWS_RESTRICTIONS,

  autoPruneEnabled: false,
  autoPruneMinWinRate: 55,
  autoPruneWindow: 20,

  calibrationMinWinRate: 60,
  minPayoutPct: 80,
  allowedTimeframes: ["1m", "2m", "3m", "5m", "15m"],
  tradeMarketScope: "ALL",
  autoSessionScope: false,
  tradingSessions: ["ASIA", "LONDON", "NEW_YORK"],

  telegramEnabled: true,
  telegramBotToken: DEFAULT_BINARY_TELEGRAM_BOT_TOKEN,
  telegramChatId: DEFAULT_BINARY_TELEGRAM_CHAT_ID,
};

const g = globalThis as unknown as {
  __binaryCycleInFlightByTenant?: Record<string, Promise<any>>;
  __binaryCycleInFlight?: Promise<any> | null;
  __binaryBgWorkerStarted?: boolean;
  __lastAutoCalibrateAt?: number;
  __lastScannerHeartbeatAt?: number;
  __lastTfPromotionLogAt?: number;
  __autoCalibrateInFlight?: boolean;
  __activeChartCandlesCache?: Map<string, DerivCandle[]>;
  __binaryBgWorkerStats?: {
    running: boolean;
    startedAt: number;
    lastRunAt: number | null;
    cyclesCount: number;
    lastError: string | null;
  };
};

/**
 * Silent failures in trading cost money: a failed credential refresh, a failed settlement
 * reconcile or a failed calendar fetch must leave a trace. Background paths can recur every
 * 10s tick, so these log at warn level with context instead of vanishing into empty catches.
 */
function logBinaryFailure(context: string, err: any): void {
  const msg = err?.message || String(err || "unknown error");
  console.warn(`[BinaryEngine] ${context}: ${msg}`);
}

export function getBinaryBackgroundWorkerStatus() {
  return (
    g.__binaryBgWorkerStats || {
      running: false,
      startedAt: 0,
      lastRunAt: null,
      cyclesCount: 0,
      lastError: null,
    }
  );
}

export function maskApiToken(token: string): string {
  const t = (token || "").trim();
  if (!t) return "";
  if (t.length <= 4) return "••••";
  return `••••${t.slice(-4)}`;
}

const DEFAULT_PO_FOREX_SYMBOLS: SymbolBinaryConfig[] = [
  "EURUSD",
  "GBPUSD",
  "USDJPY",
  "EURJPY",
  "AUDUSD",
  "USDCAD",
  "EURUSD_otc",
  "GBPUSD_otc",
  "XAUUSD",
].map((sym) => ({
  symbol: sym,
  label: sym.endsWith("_otc") ? `${sym.replace(/_otc$/i, "")} (OTC)` : sym,
  timeframes: ["1m", "5m", "15m"] as BinaryTimeframe[],
  enabledStrategies: [...ALL_STRAT_IDS],
}));

export async function getBinaryBotConfig(): Promise<BinaryBotConfig> {
  const isPoWorkspace = currentBinaryTenant().endsWith("__po");
  const saved = await getSettingValue<Partial<BinaryBotConfig>>(tenantKey(BINARY_CONFIG_KEY));
  const defaults: BinaryBotConfig = isPoWorkspace
    ? {
        ...DEFAULT_BINARY_CONFIG,
        accountMode: "POCKET_OPTION",
        activeSymbol: "EURUSD",
        activeTimeframe: "15m",
        allowedTimeframes: ["1m", "2m", "3m", "5m", "15m"],
        tradeMarketScope: "FOREX",
        symbolConfigs: DEFAULT_PO_FOREX_SYMBOLS,
      }
    : DEFAULT_BINARY_CONFIG;
  const merged: BinaryBotConfig = {
    ...defaults,
    ...(saved || {}),
    derivAppId: (saved?.derivAppId || DEFAULT_DERIV_APP_ID).trim() || DEFAULT_DERIV_APP_ID,
    derivDemoToken: saved?.derivDemoToken || "",
    derivRealToken: saved?.derivRealToken || "",
    symbolConfigs: Array.isArray(saved?.symbolConfigs)
      ? saved!.symbolConfigs.slice(0, 150)
      : defaults.symbolConfigs,
    disabledStrategies: Array.isArray(saved?.disabledStrategies) ? saved!.disabledStrategies : [],
    calibrationMinWinRate: Math.min(Math.max(Number(saved?.calibrationMinWinRate ?? 60) || 60, 45), 85),
    minPayoutPct: Math.min(Math.max(Number(saved?.minPayoutPct ?? 80) || 80, 50), 95),
    allowedTimeframes:
      Array.isArray(saved?.allowedTimeframes) && saved!.allowedTimeframes.length > 0
        ? saved!.allowedTimeframes
        : defaults.allowedTimeframes,
    tradeMarketScope: saved?.tradeMarketScope || defaults.tradeMarketScope,
    autoSessionScope: Boolean(saved?.autoSessionScope),
    tradingSessions: normalizeTradingSessions(saved?.tradingSessions),
    martingaleMinConfidence: Math.min(
      Math.max(Number(saved?.martingaleMinConfidence ?? 86) || 86, 50),
      98
    ),
  };
  if (isPoWorkspace || merged.accountMode === "POCKET_OPTION") {
    merged.symbolConfigs = merged.symbolConfigs.filter((sc) => !isDerivOnlySymbol(sc.symbol));
    if (isDerivOnlySymbol(merged.activeSymbol)) {
      merged.activeSymbol = merged.symbolConfigs[0]?.symbol || "EURUSD";
    }
  }
  return merged;
}

export async function saveBinaryBotConfig(patch: Partial<BinaryBotConfig>): Promise<BinaryBotConfig> {
  const current = await getBinaryBotConfig();
  const merged: BinaryBotConfig = {
    ...current,
    ...patch,
    derivAppId: (patch.derivAppId !== undefined ? patch.derivAppId : current.derivAppId).trim() || DEFAULT_DERIV_APP_ID,
    stakeUsd: Math.min(Math.max(Number(patch.stakeUsd ?? current.stakeUsd) || 1, 0.35), 10000),
    riskPct: Math.min(Math.max(Number(patch.riskPct ?? current.riskPct) || 2, 0.2), 25),
    minConfidence: Math.min(Math.max(Number(patch.minConfidence ?? current.minConfidence) || 68, 50), 98),
    maxConcurrentTrades: Math.min(Math.max(Math.round(Number(patch.maxConcurrentTrades ?? current.maxConcurrentTrades) || 3), 1), 15),
    maxTradesPerSymbol: Math.min(Math.max(Math.round(Number(patch.maxTradesPerSymbol ?? current.maxTradesPerSymbol) || 1), 1), 5),
    cooldownSeconds: Math.min(Math.max(Math.round(Number(patch.cooldownSeconds ?? current.cooldownSeconds) || 45), 5), 600),
    martingaleMultiplier: Math.min(Math.max(Number(patch.martingaleMultiplier ?? current.martingaleMultiplier) || 2.1, 1.1), 5),
    martingaleMaxSteps: Math.min(Math.max(Math.round(Number(patch.martingaleMaxSteps ?? current.martingaleMaxSteps) || 3), 1), 8),
    martingaleMinConfidence: Math.min(
      Math.max(Number(patch.martingaleMinConfidence ?? current.martingaleMinConfidence) || 86, 50),
      98
    ),
    maxSingleStakeUsd: Math.max(0.35, Number(patch.maxSingleStakeUsd ?? current.maxSingleStakeUsd) || 25),
    dailyStopLossValue: Math.max(1, Number(patch.dailyStopLossValue ?? current.dailyStopLossValue) || 50),
    dailyTakeProfitValue: Math.max(1, Number(patch.dailyTakeProfitValue ?? current.dailyTakeProfitValue) || 100),
    trailingProfitLockEnabled: patch.trailingProfitLockEnabled ?? current.trailingProfitLockEnabled ?? true,
    trailingProfitTriggerUsd: Math.max(1, Number(patch.trailingProfitTriggerUsd ?? current.trailingProfitTriggerUsd) || 15),
    trailingProfitLockPct: Math.min(Math.max(Number(patch.trailingProfitLockPct ?? current.trailingProfitLockPct) || 60, 10), 95),
    newsBlackoutEnabled: patch.newsBlackoutEnabled ?? current.newsBlackoutEnabled ?? true,
    newsBlackoutMins: Math.min(Math.max(Math.round(Number(patch.newsBlackoutMins ?? current.newsBlackoutMins) || 20), 5), 60),
    news: normalizeNewsRestrictions(patch.news, current.news),
    autoPruneMinWinRate: Math.min(Math.max(Number(patch.autoPruneMinWinRate ?? current.autoPruneMinWinRate) || 55, 30), 85),
    autoPruneWindow: Math.min(Math.max(Math.round(Number(patch.autoPruneWindow ?? current.autoPruneWindow) || 20), 5), 100),
    calibrationMinWinRate: Math.min(Math.max(Number(patch.calibrationMinWinRate ?? current.calibrationMinWinRate) || 60, 45), 85),
    minPayoutPct: Math.min(Math.max(Number(patch.minPayoutPct ?? current.minPayoutPct) || 80, 50), 95),
    allowedTimeframes:
      Array.isArray(patch.allowedTimeframes) && patch.allowedTimeframes.length > 0
        ? patch.allowedTimeframes
        : current.allowedTimeframes,
    tradeMarketScope: patch.tradeMarketScope ?? current.tradeMarketScope ?? "ALL",
    autoSessionScope: patch.autoSessionScope ?? current.autoSessionScope ?? false,
    tradingSessions: normalizeTradingSessions(patch.tradingSessions ?? current.tradingSessions),
    symbolConfigs: (patch.symbolConfigs ?? current.symbolConfigs).slice(0, 150),
  };

  // Administrator ceilings win over whatever the client sent. These are re-checked at
  // order time too, so a stale config saved before a limit was lowered still obeys it.
  const limits = await getRiskLimitsForTenant(currentBinaryTenant());
  merged.stakeUsd = Math.min(merged.stakeUsd, limits.maxStakeUsd);
  merged.maxSingleStakeUsd = Math.min(merged.maxSingleStakeUsd, limits.maxStakeUsd);
  merged.martingaleMaxSteps = Math.min(merged.martingaleMaxSteps, limits.maxMartingaleSteps);
  merged.maxConcurrentTrades = Math.min(merged.maxConcurrentTrades, limits.maxOpenTrades);
  merged.dailyStopLossValue = Math.min(merged.dailyStopLossValue, limits.maxDailyLossUsd);

  await setSettingValue(tenantKey(BINARY_CONFIG_KEY), merged);
  // Re-engaging the bot is an explicit override of any risk pause.
  if (patch.autoTradeEnabled === true) {
    const st = await getBinaryEngineState();
    if (st.riskHalt) {
      st.riskHalt = null;
      await saveBinaryEngineState(st);
    }
  }
  return merged;
}

export async function getBinaryEngineState(): Promise<BinaryEngineState> {
  const saved = await getSettingValue<Partial<BinaryEngineState>>(tenantKey(BINARY_STATE_KEY));
  return {
    aiState: saved?.aiState || "STANDBY",
    wsLatencyMs: saved?.wsLatencyMs || 0,
    derivDemoOpenContracts: Array.isArray(saved?.derivDemoOpenContracts) ? saved!.derivDemoOpenContracts : [],
    derivDemoClosedTrades: Array.isArray(saved?.derivDemoClosedTrades) ? saved!.derivDemoClosedTrades : [],
    derivRealOpenContracts: Array.isArray(saved?.derivRealOpenContracts) ? saved!.derivRealOpenContracts : [],
    derivRealClosedTrades: Array.isArray(saved?.derivRealClosedTrades) ? saved!.derivRealClosedTrades : [],
    poOpenContracts: Array.isArray(saved?.poOpenContracts) ? saved!.poOpenContracts : [],
    poClosedTrades: Array.isArray(saved?.poClosedTrades) ? saved!.poClosedTrades : [],
    poBalance: typeof saved?.poBalance === "number" ? saved!.poBalance : null,
    poBalanceCurrency: typeof saved?.poBalanceCurrency === "string" ? saved!.poBalanceCurrency : null,
    lastTradeTimeBySymbol: saved?.lastTradeTimeBySymbol || {},
    lossStreakGlobal: saved?.lossStreakGlobal || 0,
    lossStreakBySymbol: saved?.lossStreakBySymbol || {},
    symbolPausedUntil: saved?.symbolPausedUntil || {},
    minExpiryBySymbol: saved?.minExpiryBySymbol || {},
    strategyPausedUntilByKey: saved?.strategyPausedUntilByKey || {},
    peakTodayNetPnl: saved?.peakTodayNetPnl || 0,
    peakTodayDate: saved?.peakTodayDate || "",
    riskHalt: saved?.riskHalt || null,
    noTradeReason: saved?.noTradeReason || null,
    noTradeLoggedAt: saved?.noTradeLoggedAt || 0,
    lastSignalLogKey: saved?.lastSignalLogKey || null,
    lastSignalLogAt: saved?.lastSignalLogAt || 0,
    radarOpportunities: Array.isArray(saved?.radarOpportunities) ? saved!.radarOpportunities : [],
    lastCandlesByKey: saved?.lastCandlesByKey || {},
    activityLog: Array.isArray(saved?.activityLog) ? saved!.activityLog : [],
  };
}

export async function saveBinaryEngineState(
  state: BinaryEngineState,
  opts: { replace?: boolean } = {}
): Promise<void> {
  if (state.activityLog.length > 120) state.activityLog = state.activityLog.slice(0, 120);
  if (state.derivDemoClosedTrades.length > 300) state.derivDemoClosedTrades = state.derivDemoClosedTrades.slice(0, 300);
  if (state.derivRealClosedTrades.length > 300) state.derivRealClosedTrades = state.derivRealClosedTrades.slice(0, 300);
  // Keep only last 120 candles per key to avoid bloating JSON store
  const trimmedCandles: Record<string, DerivCandle[]> = {};
  for (const [k, arr] of Object.entries(state.lastCandlesByKey)) {
    trimmedCandles[k] = arr.slice(-120);
  }
  state.lastCandlesByKey = trimmedCandles;

  // The background cycle and the API routes each keep their own snapshot. A cycle that started
  // before an order was placed used to save its stale copy over the new one, which is how a
  // filled contract and its log line could disappear before settlement. Merge the append-only
  // collections from storage unless the caller is deliberately replacing them (delete_trades).
  let outgoing: BinaryEngineState = state;
  if (!opts.replace) {
    try {
      const stored = await getSettingValue<Partial<BinaryEngineState>>(tenantKey(BINARY_STATE_KEY));
      if (stored) {
        const unionById = <T extends { id: string }>(next: T[], prev: T[] | undefined, limit: number): T[] => {
          const seen = new Map<string, T>();
          for (const item of next || []) seen.set(item.id, item);
          for (const item of prev || []) if (!seen.has(item.id)) seen.set(item.id, item);
          return Array.from(seen.values()).slice(0, limit);
        };
        const mergeMax = (
          prev: Record<string, number> | undefined,
          next: Record<string, number> | undefined
        ): Record<string, number> => {
          const out: Record<string, number> = { ...(prev || {}) };
          for (const [k, v] of Object.entries(next || {})) out[k] = Math.max(out[k] ?? 0, v);
          return out;
        };

        const effectiveClearedAt = Math.max(state.logsClearedAt || 0, stored.logsClearedAt || 0);
        const merged = {
          ...stored,
          ...state,
          logsClearedAt: effectiveClearedAt,
          activityLog: unionById(state.activityLog, stored.activityLog, 120)
            .filter((entry) => entry.timestamp > effectiveClearedAt)
            .sort((a, b) => b.timestamp - a.timestamp),
          derivDemoClosedTrades: unionById(
            state.derivDemoClosedTrades,
            stored.derivDemoClosedTrades,
            300
          ),
          derivRealClosedTrades: unionById(
            state.derivRealClosedTrades,
            stored.derivRealClosedTrades,
            300
          ),
          lastTradeTimeBySymbol: mergeMax(stored.lastTradeTimeBySymbol, state.lastTradeTimeBySymbol),
          symbolPausedUntil: mergeMax(stored.symbolPausedUntil, state.symbolPausedUntil),
          minExpiryBySymbol: mergeMax(stored.minExpiryBySymbol, state.minExpiryBySymbol),
        } as BinaryEngineState;

        // Open contracts are a live set: keep the caller's removals, but re-add anything another
        // writer opened that this snapshot never saw. A settled contract stays settled because
        // its id is already in one of the merged closed lists.
        const settledIds = new Set([
          ...merged.derivDemoClosedTrades.map((t) => t.id),
          ...merged.derivRealClosedTrades.map((t) => t.id),
        ]);
        const mergeOpen = (next: BinaryOpenContract[], prev: BinaryOpenContract[] | undefined) => {
          const seen = new Map<string, BinaryOpenContract>();
          for (const c of next || []) seen.set(c.id, c);
          for (const c of prev || []) if (!seen.has(c.id) && !settledIds.has(c.id)) seen.set(c.id, c);
          return Array.from(seen.values());
        };
        merged.derivDemoOpenContracts = mergeOpen(state.derivDemoOpenContracts, stored.derivDemoOpenContracts);
        merged.derivRealOpenContracts = mergeOpen(state.derivRealOpenContracts, stored.derivRealOpenContracts);
        outgoing = merged;
      }
    } catch {
      // A failed read must not block the write: saving our snapshot is still better than losing it.
    }
  }

  await setSettingValue(tenantKey(BINARY_STATE_KEY), outgoing);
}

function appendLog(
  state: BinaryEngineState,
  level: BinaryActivityLogEntry["level"],
  message: string
) {
  state.activityLog.unshift({
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    level,
    message,
  });
}

/**
 * The fast expiry pass and the engine cycle can settle the same contract within seconds of each
 * other while each holds its own snapshot of the open list. The closed-trade merge already
 * de-duplicates by id, so this only has to keep the activity log from printing the settlement twice.
 */
function appendSettledLogOnce(
  state: BinaryEngineState,
  profile: string,
  contractId: string | number,
  direction: string,
  symbol: string,
  result: string,
  netPnlUsd: number
) {
  const marker = `Settled #${contractId} `;
  if ((state.activityLog || []).some((l) => l.message.includes(marker))) return;
  appendLog(
    state,
    "TRADE",
    `[${profile}] ${marker}${direction} ${symbol}: ${result} (${
      netPnlUsd >= 0 ? "+" : ""
    }$${netPnlUsd.toFixed(2)})`
  );
}

/** Member-facing settlement alert. The platform channel stays for errors and backups. */
function notifySettlement(
  config: BinaryBotConfig,
  profile: string,
  t: {
    direction: string;
    symbol: string;
    result: string;
    netPnlUsd: number;
    strategy?: string;
    timeframe?: string;
    stakeUsd?: number;
    contractId?: string | number;
  }
) {
  const icon = t.result === "WIN" ? "✅" : t.result === "LOSS" ? "🔻" : "➖";
  void notifyUserTradeEvent(
    config.telegramBotToken,
    config.telegramChatId,
    config.telegramEnabled,
    `${icon} <b>Trade settled · ${t.result}</b>`,
    [
      `${profile} · ${t.direction} ${t.symbol}${t.timeframe ? ` (${t.timeframe})` : ""}`,
      `Stake $${Number(t.stakeUsd || 0).toFixed(2)} → P&L ${t.netPnlUsd >= 0 ? "+" : ""}$${t.netPnlUsd.toFixed(2)}`,
      t.strategy ? `Strategy: ${t.strategy}` : "",
      t.contractId ? `#${t.contractId}` : "",
    ].filter(Boolean)
  );
}

function getActiveDerivToken(config: BinaryBotConfig): string {
  if (config.accountMode === "DERIV_DEMO") return config.derivDemoToken;
  if (config.accountMode === "DERIV_REAL") return config.derivRealToken;
  return "";
}

function getEffectiveBankroll(config: BinaryBotConfig, localBalance: number, poBalance?: number | null): number {
  if (config.accountMode === "LOCAL") return localBalance;
  if (config.accountMode === "POCKET_OPTION") return poBalance ?? 0;
  const rawBal =
    config.accountMode === "DERIV_DEMO"
      ? config.derivDemoAccountInfo?.balance ?? 0
      : config.derivRealAccountInfo?.balance ?? 0;

  if (config.accountMode === "DERIV_DEMO" && config.virtualBankrollCapUsd > 0) {
    return Math.min(rawBal, config.virtualBankrollCapUsd);
  }
  return rawBal;
}

function computeNextStake(
  config: BinaryBotConfig,
  state: BinaryEngineState,
  symbol: string,
  bankroll: number
): number {
  const minFloor = config.accountMode === "POCKET_OPTION" ? 1.0 : 0.35;

  if (config.stakeMode === "MTG_CAPITAL") {
    const schedule = computeCapitalMartingaleSchedule(
      bankroll,
      config.martingaleMaxSteps || 5,
      config.martingaleCapitalMinPayoutPct ?? 80,
      minFloor
    );
    const streak =
      config.martingaleScope === "PER_SYMBOL"
        ? state.lossStreakBySymbol[symbol] || 0
        : state.lossStreakGlobal || 0;
    const idx = Math.min(streak, Math.max(0, schedule.levels.length - 1));
    const amt = schedule.levels[idx]?.stakeUsd ?? minFloor;
    return Math.min(Math.max(minFloor, amt), Math.max(minFloor, bankroll));
  }

  const base =
    config.stakeMode === "RISK_PCT"
      ? Math.max(minFloor, Number(((bankroll * config.riskPct) / 100).toFixed(2)))
      : Math.max(minFloor, config.stakeUsd);

  if (!config.martingaleEnabled) {
    return Math.min(base, config.maxSingleStakeUsd);
  }

  const streak =
    config.martingaleScope === "PER_SYMBOL"
      ? state.lossStreakBySymbol[symbol] || 0
      : state.lossStreakGlobal || 0;

  if (streak <= 0) return Math.min(base, config.maxSingleStakeUsd);
  const step = Math.min(streak, config.martingaleMaxSteps);
  const scaled = Number((base * Math.pow(config.martingaleMultiplier, step)).toFixed(2));
  return Math.min(scaled, config.maxSingleStakeUsd, bankroll);
}

export async function executeBinaryTradeNow(params: {
  direction: "CALL" | "PUT";
  symbol: string;
  timeframe?: BinaryTimeframe;
  durationMinutes: number;
  durationSecOverride?: number;
  stakeUsd?: number;
  strategy: string;
  confidence: number;
  reasons: string[];
  isAuto?: boolean;
}): Promise<{ ok: boolean; error?: string; contract?: BinaryOpenContract }> {
  const config = await getBinaryBotConfig();
  const state = await getBinaryEngineState();
  const localAcc = await getLocalBinaryDemoAccount();

  const bankroll = getEffectiveBankroll(config, localAcc.balance);
  const limits = await getRiskLimitsForTenant(currentBinaryTenant());
  // Deriv's booking floor differs per market, and the administrator's stake ceiling is
  // applied here too so a manual order cannot bypass the saved limit.
  const marketFloor = getMinStakeUsdForSymbol(params.symbol);
  const requested = Number(params.stakeUsd ?? config.stakeUsd);
  let stakeUsd = Math.min(
    Math.max(marketFloor, Number.isFinite(requested) ? requested : marketFloor),
    Math.max(marketFloor, limits.maxStakeUsd)
  );
  // Never send a stake the account cannot cover: Deriv answers InsufficientBalance and the
  // signal is lost. Drop to the market floor when that still fits.
  const liveBalance =
    config.accountMode === "DERIV_DEMO"
      ? config.derivDemoAccountInfo?.balance
      : config.accountMode === "DERIV_REAL"
      ? config.derivRealAccountInfo?.balance
      : config.accountMode === "POCKET_OPTION"
      ? state.poBalance ?? undefined
      : undefined;
  if (
    typeof liveBalance === "number" &&
    Number.isFinite(liveBalance) &&
    liveBalance > 0 &&
    stakeUsd > liveBalance
  ) {
    if (liveBalance < marketFloor) {
      return {
        ok: false,
        error: `Balance $${liveBalance.toFixed(2)} is below Deriv's $${marketFloor.toFixed(
          2
        )} minimum stake for ${params.symbol}`,
      };
    }
    stakeUsd = Number(liveBalance.toFixed(2));
  }
  // Auto trades never hold longer than 15 minutes: binary options cap the payout at ~2x, so a
  // 30-minute hold adds time risk without adding profit.
  const durationMinutes = params.isAuto
    ? Math.min(Math.max(Math.round(params.durationMinutes), 1), AUTO_TRADE_MAX_DURATION_MINUTES)
    : Math.min(Math.max(Math.round(params.durationMinutes), 1), 300);

  // Pocket Option execution: the order goes through the local bridge (WebSocket session owned
  // there). Same stake clamps and tenant limits as Deriv; no Deriv contract-list checks.
  if (config.accountMode === "POCKET_OPTION") {
    if (isDerivOnlySymbol(params.symbol)) {
      return {
        ok: false,
        error: `${params.symbol} is a Deriv-only symbol and cannot be traded on Pocket Option.`,
      };
    }
    const minRequiredPayout = config.minPayoutPct ?? 80;
    const symbolCfg = config.symbolConfigs.find((sc) => sc.symbol === params.symbol);
    const bypassPayout = Boolean(symbolCfg?.bypassPayoutFilter);
    let liveMatchedPayoutPct: number | undefined;
    try {
      const poPayoutData = await getPocketOptionPayouts();
      const normSym = params.symbol.replace(/[\s/_-]/g, "").toUpperCase();
      const matched = poPayoutData.payouts.find(
        (p) => p.symbol.replace(/[\s/_-]/g, "").toUpperCase() === normSym
      );
      if (matched) {
        if (!matched.isOpen) {
          return {
            ok: false,
            error: `${params.symbol} is currently closed on Pocket Option.`,
          };
        }
        if (matched.livePayoutKnown && matched.payoutPct < minRequiredPayout && !bypassPayout) {
          return {
            ok: false,
            error: `${params.symbol} live payout is ${matched.payoutPct}%, below your ${minRequiredPayout}% minimum requirement.`,
          };
        }
        if (matched.livePayoutKnown && matched.payoutPct > 0) {
          liveMatchedPayoutPct = matched.payoutPct;
        }
      }
    } catch {
      // Transient payout probe failure should not block execution if bridge can place the order
    }

    const rawSec =
      !params.isAuto && typeof params.durationSecOverride === "number" && Number.isFinite(params.durationSecOverride)
        ? params.durationSecOverride
        : durationMinutes * 60;
    const durationSec = Math.max(5, Math.min(Math.round(rawSec), 14400));
    state.aiState = "EXECUTING_ORDER";
    try {
      const res = await placePocketOptionTrade({
        asset: params.symbol,
        amountUsd: stakeUsd,
        direction: params.direction,
        durationSec,
      });
      if (!res.ok || !res.orderId) {
        const errMsg = res.error || "Pocket Option order rejected";
        void notifyPocketOptionError(
          `Order (${params.symbol})`,
          errMsg,
          config.telegramBotToken,
          config.telegramChatId
        );
        await saveBinaryEngineState(state);
        return { ok: false, error: errMsg };
      }

      const key = `${params.symbol}:${params.timeframe || "1m"}`;
      const fallbackSpot = state.lastCandlesByKey[key]?.slice(-1)[0]?.close ?? 0;
      const payoutPct = liveMatchedPayoutPct ?? config.minPayoutPct ?? 85;
      const contract: BinaryOpenContract = {
        id: `po_${res.orderId}`,
        accountMode: "POCKET_OPTION",
        symbol: params.symbol,
        timeframe: params.timeframe || "1m",
        direction: params.direction,
        stakeUsd,
        payoutPct,
        potentialPayoutUsd: Number((stakeUsd * (1 + payoutPct / 100)).toFixed(2)),
        entrySpot: fallbackSpot,
        currentSpot: fallbackSpot,
        durationMinutes: Math.max(1, Math.round(durationSec / 60)),
        openTime: Date.now(),
        expiryTime: Date.now() + durationSec * 1000,
        strategy: params.strategy,
        confidence: params.confidence,
        reasons: params.reasons,
      };
      state.poOpenContracts.unshift(contract);
      state.lastTradeTimeBySymbol[params.symbol] = Date.now();
      appendLog(
        state,
        "TRADE",
        `[POCKET_OPTION] ${params.isAuto ? "AI AUTO " : ""}${params.direction} ${params.symbol} • $${stakeUsd.toFixed(2)} • ${durationSec}s • #${res.orderId}`
      );
      void notifyUserTradeEvent(
        config.telegramBotToken,
        config.telegramChatId,
        config.telegramEnabled,
        `📈 <b>${params.isAuto ? "AI " : ""}Trade opened (Pocket Option)</b>`,
        [
          `POCKET_OPTION · ${params.direction} ${params.symbol} → ${durationSec}s`,
          `Stake $${stakeUsd.toFixed(2)} · payout ~${payoutPct}%`,
          `Confidence ${params.confidence}% · ${params.strategy}`,
        ]
      );
      await saveBinaryEngineState(state);
      return { ok: true, contract };
    } catch (err: any) {
      const errMsg = err?.message || "Unknown Pocket Option bridge error";
      appendLog(state, "WARN", `Pocket Option order failed: ${errMsg}`);
      void notifyPocketOptionError(
        `Order Exception (${params.symbol})`,
        errMsg,
        config.telegramBotToken,
        config.telegramChatId
      );
      await saveBinaryEngineState(state);
      return { ok: false, error: errMsg };
    }
  }

  if (config.accountMode === "DERIV_DEMO" || config.accountMode === "DERIV_REAL") {
    const token = getActiveDerivToken(config);
    if (!token) {
      return { ok: false, error: `No API token configured for ${config.accountMode}` };
    }
    const support = await getDerivRiseFallSupport(params.symbol);
    const maxAllowedMinutes = Math.max(
      1,
      ...(config.allowedTimeframes || ["1m", "2m", "3m", "5m", "15m"]).map((tf) =>
        timeframeToMinutes(tf)
      )
    );

    // A failed contract-list lookup is NOT "symbol not offered". Retry next cycle instead of
    // pausing the market for hours (that bug silently de-listed every symbol during outages).
    if (support.error) {
      appendLog(
        state,
        "WARN",
        `${params.symbol}: could not read Deriv contract list (${support.error}) — will retry next scan`
      );
      await saveBinaryEngineState(state);
      return {
        ok: false,
        error: `Could not verify ${params.symbol} on Deriv: ${support.error}`,
      };
    }

    if (!support.supported) {
      // Deriv really has no intraday CALL/PUT on this symbol. Park it for the session:
      // it stays in config, but the scanner stops burning cycles on it.
      state.symbolPausedUntil = state.symbolPausedUntil || {};
      state.symbolPausedUntil[params.symbol] = Date.now() + 6 * 60 * 60_000;
      state.lastTradeTimeBySymbol[params.symbol] = Date.now() + 60 * 60_000;
      appendLog(
        state,
        "INFO",
        `${params.symbol}: Deriv does not offer Rise/Fall (CALL/PUT) on this market — removed from scanning for 6h`
      );
      await saveBinaryEngineState(state);
      return {
        ok: false,
        error: `${params.symbol} does not offer intraday Rise/Fall contracts on Deriv`,
      };
    }

    if (support.minMinutes > maxAllowedMinutes) {
      state.minExpiryBySymbol = state.minExpiryBySymbol || {};
      state.minExpiryBySymbol[params.symbol] = support.minMinutes;
      appendLog(
        state,
        "INFO",
        `${params.symbol}: Rise/Fall min expiry (${support.minMinutes}m) exceeds your max timeframe (${maxAllowedMinutes}m) — skipped`
      );
      await saveBinaryEngineState(state);
      return {
        ok: false,
        error: `${params.symbol} requires ${support.minMinutes}m min expiry (above your ${maxAllowedMinutes}m limit)`,
      };
    }

    // An AI signal read from a short chart must never be filled with a longer contract: the
    // expiry would cover a different move than the setup predicted. Manual orders still clamp,
    // because the user asked for that stake and duration explicitly.
    if (
      params.isAuto &&
      !isTimeframeTradableAtMinimum(params.timeframe || "1m", support.minMinutes)
    ) {
      appendLog(
        state,
        "WARN",
        `${params.symbol}: ${params.timeframe} signal skipped — Deriv's minimum Rise/Fall expiry is ${support.minMinutes}m. Add ${support.minMinutes}m or longer to its timeframes.`
      );
      // Remember the floor, replacing any older (possibly higher) value: Deriv changes limits
      // and a stale maximum would block a chart that became tradeable again.
      state.minExpiryBySymbol = state.minExpiryBySymbol || {};
      state.minExpiryBySymbol[params.symbol] = support.minMinutes;
      await saveBinaryEngineState(state);
      return {
        ok: false,
        error: `${params.symbol} needs a ${support.minMinutes}m+ contract; ${params.timeframe} chart is too short on Deriv`,
      };
    }

    const effectiveDuration = Math.min(
      Math.max(durationMinutes, support.minMinutes),
      Math.min(maxAllowedMinutes, support.maxMinutes || maxAllowedMinutes)
    );

    if (params.isAuto && effectiveDuration > AUTO_TRADE_MAX_DURATION_MINUTES) {
      return {
        ok: false,
        error: `${params.symbol} needs a ${effectiveDuration}m contract, above the ${AUTO_TRADE_MAX_DURATION_MINUTES}m auto-trade limit`,
      };
    }

    // Deriv will not book a contract that opens while the market is closed or expires after
    // its close. This is the "cannot take a trade at that time" rejection, caught before buy.
    const tradingWindow = await getDerivTradingWindow(params.symbol).catch(() => null);
    const windowCheck = isWithinDerivTradingWindow(tradingWindow, new Date(), effectiveDuration);
    if (!windowCheck.ok) {
      return {
        ok: false,
        error: `MARKET_CLOSED: ${params.symbol} — ${windowCheck.reason}`,
      };
    }

    try {
      state.aiState = "EXECUTING_ORDER";
      const res = await buyDerivContract(config.derivAppId, token, {
        symbol: params.symbol,
        direction: params.direction,
        stakeUsd,
        durationMinutes: effectiveDuration,
        currency:
          (config.accountMode === "DERIV_DEMO"
            ? config.derivDemoAccountInfo?.currency
            : config.derivRealAccountInfo?.currency) || "USD",
        accountTypeHint: config.accountMode === "DERIV_DEMO" ? "demo" : "real",
        minPayoutPct: config.minPayoutPct ?? 80,
      });

      if (config.accountMode === "DERIV_DEMO") {
        config.derivDemoAccountInfo = res.account;
      } else {
        config.derivRealAccountInfo = res.account;
      }
      await setSettingValue(BINARY_CONFIG_KEY, config);

      const payoutPct =
        res.buy.buyPrice > 0
          ? Number((((res.buy.payout - res.buy.buyPrice) / res.buy.buyPrice) * 100).toFixed(1))
          : 85;

      const key = `${params.symbol}:${params.timeframe || "1m"}`;
      const fallbackSpot = state.lastCandlesByKey[key]?.slice(-1)[0]?.close ?? 0;

      const actualDuration = res.buy.durationMinutes ?? durationMinutes;

      const contract: BinaryOpenContract = {
        id: `drv_${res.buy.contractId}`,
        accountMode: config.accountMode,
        contractId: res.buy.contractId,
        symbol: params.symbol,
        timeframe: params.timeframe || "1m",
        direction: params.direction,
        stakeUsd: res.buy.buyPrice,
        payoutPct,
        potentialPayoutUsd: res.buy.payout,
        entrySpot: res.buy.entrySpot ?? fallbackSpot,
        currentSpot: res.buy.entrySpot ?? fallbackSpot,
        durationMinutes: actualDuration,
        openTime: res.buy.startTime,
        expiryTime: res.buy.expiryTime,
        strategy: params.strategy,
        confidence: params.confidence,
        reasons: params.reasons,
      };

      if (config.accountMode === "DERIV_DEMO") {
        state.derivDemoOpenContracts.unshift(contract);
      } else {
        state.derivRealOpenContracts.unshift(contract);
      }

      state.lastTradeTimeBySymbol[params.symbol] = Date.now();
      appendLog(
        state,
        "TRADE",
        `[${config.accountMode}] ${params.isAuto ? "AI AUTO " : ""}${params.direction} ${params.symbol} (${params.timeframe || "1m"}) • $${res.buy.buyPrice.toFixed(2)} • ${actualDuration}m • #${res.buy.contractId}`
      );
      void notifyUserTradeEvent(
        config.telegramBotToken,
        config.telegramChatId,
        config.telegramEnabled,
        `📈 <b>${params.isAuto ? "AI " : ""}Trade opened</b>`,
        [
          `${config.accountMode} · ${params.direction} ${params.symbol} (${params.timeframe || "1m"}) → ${actualDuration}m`,
          `Stake $${res.buy.buyPrice.toFixed(2)} · payout ${payoutPct.toFixed(1)}%`,
          `Confidence ${params.confidence}% · ${params.strategy}`,
          `Entry ${contract.entrySpot} · #${res.buy.contractId}`,
        ]
      );
      await saveBinaryEngineState(state);
      return { ok: true, contract };
    } catch (err: any) {
      const errMsg = err?.message || "Unknown error";
      const lower = errMsg.toLowerCase();
      const derivCode = String(err?.derivCode || "");

      // The pooled OTP socket dying is a transport hiccup, not a rejected trade and not a closed
      // market. Report it once and retry on the next scan instead of pausing the symbol for hours.
      if (lower.includes("deriv_socket_closed") || isDerivSocketClosedError(err)) {
        const now = Date.now();
        if (!state.noTradeLoggedAt || now - state.noTradeLoggedAt > 60_000) {
          state.noTradeLoggedAt = now;
          appendLog(
            state,
            "WARN",
            `Deriv session dropped during ${params.symbol} order — reconnecting, will retry next scan.`
          );
        }
        await saveBinaryEngineState(state);
        return { ok: false, error: "Deriv session dropped — retrying next scan" };
      }
      if (lower.includes("low_payout")) {
        // Skip low-payout contract for 10 minutes without Telegram error spam
        state.lastTradeTimeBySymbol[params.symbol] = Date.now() + 10 * 60_000;
        appendLog(state, "INFO", `Skipped ${params.symbol}: ${errMsg}`);
        await saveBinaryEngineState(state);
        return { ok: false, error: errMsg };
      }
      if (lower.includes("deriv_lookup_failed")) {
        // Network/API hiccup, not a symbol problem — retry next scan, don't pause the market.
        appendLog(state, "WARN", `Deriv order deferred (${params.symbol}): ${errMsg}`);
        await saveBinaryEngineState(state);
        return { ok: false, error: errMsg };
      }
      if (lower.includes("unsupported_symbol")) {
        state.symbolPausedUntil = state.symbolPausedUntil || {};
        state.symbolPausedUntil[params.symbol] = Date.now() + 6 * 60 * 60_000;
        state.lastTradeTimeBySymbol[params.symbol] = Date.now() + 6 * 60 * 60_000;
        appendLog(state, "WARN", `Skipped ${params.symbol}: ${errMsg}`);
        await saveBinaryEngineState(state);
        return { ok: false, error: errMsg };
      }
      if (lower.includes("low_payout")) {
        // The market's live payout is under the floor. Deriv's margin on a pair does not move
        // second to second, so park it briefly instead of retrying the same dead quote every scan.
        state.symbolPausedUntil = state.symbolPausedUntil || {};
        state.symbolPausedUntil[params.symbol] = Date.now() + 10 * 60_000;
        appendLog(state, "INFO", `Skipped ${params.symbol}: ${errMsg} — parked 10m`);
        await saveBinaryEngineState(state);
        return { ok: false, error: errMsg };
      }
      if (lower.includes("insufficient_balance") || lower.includes("insufficient balance")) {
        // A balance problem is not a market problem: keep the symbol live, log once a minute.
        if (!state.noTradeLoggedAt || Date.now() - state.noTradeLoggedAt > 60_000) {
          state.noTradeLoggedAt = Date.now();
          appendLog(state, "WARN", `Deriv order skipped: ${errMsg}`);
        }
        await saveBinaryEngineState(state);
        return { ok: false, error: errMsg };
      }
      if (lower.includes("market_closed")) {
        // Outside Deriv's real market hours — expected, not a failure. Park briefly (OTC
        // indices reopen daily) instead of hiding the chart for two hours.
        state.symbolPausedUntil = state.symbolPausedUntil || {};
        state.symbolPausedUntil[params.symbol] = Date.now() + 20 * 60_000;
        state.lastTradeTimeBySymbol[params.symbol] = Date.now() + 20 * 60_000;
        appendLog(state, "INFO", `Skipped ${params.symbol}: market closed — ${errMsg}`);
        await saveBinaryEngineState(state);
        return { ok: false, error: errMsg };
      }
      if (lower.includes("duration") || lower.includes("not offered")) {
        // Deriv rejected the contract window (too short for the market, or too close to the
        // close). Re-read the real limits and retry soon — parking the market for two hours is
        // what made the bot look like it "cannot trade at that time".
        const refreshed = await getDerivRiseFallSupport(params.symbol, true).catch(() => null);
        if (refreshed?.supported && refreshed.minMinutes > 0) {
          state.minExpiryBySymbol = state.minExpiryBySymbol || {};
          state.minExpiryBySymbol[params.symbol] = refreshed.minMinutes;
        }
        state.symbolPausedUntil = state.symbolPausedUntil || {};
        state.symbolPausedUntil[params.symbol] = Date.now() + 5 * 60_000;
        state.lastTradeTimeBySymbol[params.symbol] = Date.now() + 5 * 60_000;
        appendLog(
          state,
          "INFO",
          `Skipped ${params.symbol}: Deriv rejected the contract window — rescanned in 5m (${errMsg})`
        );
        await saveBinaryEngineState(state);
        return { ok: false, error: errMsg };
      }
      // Order routing failures (bad token/session, trading disabled, market closed) must not
      // burn through every signal in the radar. Back off for a minute and shout once in the log.
      if (
        derivCode === "AuthorizationRequired" ||
        derivCode === "InvalidToken" ||
        derivCode === "TradingDisabled" ||
        derivCode === "InputValidationFailed" ||
        /not authori[sz]ed|invalid token|permission/i.test(errMsg)
      ) {
        appendLog(
          state,
          "ERROR",
          `Deriv rejected order on ${params.symbol} (auth/app-id/trading issue): ${errMsg}`
        );
        await saveBinaryEngineState(state);
        void notifyBinaryError(
          config.telegramBotToken,
          config.telegramChatId,
          config.telegramEnabled,
          `Deriv Auth/Order (${params.symbol} ${params.direction})`,
          errMsg
        );
        return { ok: false, error: errMsg };
      }
      appendLog(state, "ERROR", `Deriv order failed (${params.symbol}): ${errMsg}`);
      await saveBinaryEngineState(state);
      void notifyBinaryError(
        config.telegramBotToken,
        config.telegramChatId,
        config.telegramEnabled,
        `Deriv Order (${params.symbol} ${params.direction})`,
        errMsg
      );
      return { ok: false, error: errMsg };
    }
  }

  // LOCAL mode
  const key = `${params.symbol}:${params.timeframe || "1m"}`;
  let spot = state.lastCandlesByKey[key]?.slice(-1)[0]?.close ?? 0;
  if (!spot || spot <= 0) {
    try {
      const candles = await fetchDerivCandles(config.derivAppId, params.symbol, 60, 40);
      if (candles.length > 0) spot = candles[candles.length - 1].close;
    } catch (err) {
      logBinaryFailure("Spot fallback fetch for stake sizing", err);
    }
  }

  const opened = openLocalBinaryContract(localAcc, {
    symbol: params.symbol,
    timeframe: params.timeframe || "1m",
    direction: params.direction,
    stakeUsd: Math.min(stakeUsd, bankroll),
    durationMinutes,
    entrySpot: spot,
    strategy: params.strategy,
    confidence: params.confidence,
    reasons: params.reasons,
    payoutPct: getSymbolDefaultPayoutPct(params.symbol),
  });

  if (!opened.ok || !opened.contract) {
    return { ok: false, error: opened.error || "Failed to open local contract" };
  }

  await saveLocalBinaryDemoAccount(localAcc);
  state.lastTradeTimeBySymbol[params.symbol] = Date.now();
  appendLog(
    state,
    "TRADE",
    `[LOCAL] ${params.isAuto ? "AI AUTO " : ""}${params.direction} ${params.symbol} (${params.timeframe || "1m"}) • $${opened.contract.stakeUsd.toFixed(2)} @ ${spot} • ${durationMinutes}m`
  );
  void notifyUserTradeEvent(
    config.telegramBotToken,
    config.telegramChatId,
    config.telegramEnabled,
    `📈 <b>${params.isAuto ? "AI " : ""}Trade opened</b>`,
    [
      `LOCAL · ${params.direction} ${params.symbol} (${params.timeframe || "1m"}) → ${durationMinutes}m`,
      `Stake $${opened.contract.stakeUsd.toFixed(2)} · payout ${opened.contract.payoutPct}%`,
      `Confidence ${params.confidence}% · ${params.strategy}`,
      `Entry ${spot}`,
    ]
  );
  await saveBinaryEngineState(state);
  return { ok: true, contract: opened.contract };
}

function recordOutcomeStreaks(
  state: BinaryEngineState,
  symbol: string,
  result: "WIN" | "LOSS" | "TIE",
  maxSteps: number
) {
  if (result === "WIN") {
    state.lossStreakGlobal = 0;
    state.lossStreakBySymbol[symbol] = 0;
  } else if (result === "LOSS") {
    state.lossStreakGlobal = (state.lossStreakGlobal || 0) + 1;
    if (state.lossStreakGlobal > maxSteps) state.lossStreakGlobal = 0;
    const symStreak = (state.lossStreakBySymbol[symbol] || 0) + 1;
    state.lossStreakBySymbol[symbol] = symStreak > maxSteps ? 0 : symStreak;
  }
}

export async function fetchSingleChartFast(
  symbol: string,
  timeframe: BinaryTimeframe
): Promise<{ candles: DerivCandle[]; opportunity: RadarOpportunity | null }> {
  const config = await getBinaryBotConfig();
  const state = await getBinaryEngineState();
  const key = `${symbol}:${timeframe}`;
  const gran = timeframeToGranularitySec(timeframe);

  let candles: DerivCandle[] = [];
  try {
    // One request per chart. Asking for 5,000 bars meant 3 chunked frames per chart, so a single
    // pair switch queued behind ~30 frames of the scanner and took a minute (or timed out and
    // came back empty). 1,200 bars is ~8x what the chart window draws and keeps every
    // indicator (50 EMA, ADX) warm.
    candles = await fetchDerivCandles(config.derivAppId, symbol, gran, ACTIVE_CHART_BARS, {
      priority: true,
    });
    if (candles.length > 0) {
      state.lastCandlesByKey[key] = candles;
      setCachedActiveChartCandles(symbol, timeframe, candles);
    }
  } catch {
    candles = getCachedActiveChartCandles(symbol, timeframe);
    if (candles.length === 0) candles = state.lastCandlesByKey[key] || [];
  }

  let opportunity: RadarOpportunity | null = null;
  if (candles.length > 0) {
    const cfg = config.symbolConfigs.find((s) => s.symbol === symbol);
    const tfSpecific = cfg?.strategiesByTimeframe?.[timeframe];
    const allowedStrats = resolveChartStrategies(config, tfSpecific, cfg?.enabledStrategies);
    const sig = analyzeBinarySignal(candles, {
      enabledStrategies: allowedStrats,
      executionMode: config.executionMode,
      minConfidence: config.minConfidence,
      timeframe,
      expiryCandlesOverride: cfg?.expiryCandlesOverride,
      useClosedCandle: true,
    });
    opportunity = {
      key,
      symbol,
      timeframe,
      price: candles[candles.length - 1].close,
      regime: sig.regime,
      direction: sig.direction,
      confidence: sig.confidence,
      strategyUsed: sig.strategyUsed,
      agreeingCount: sig.agreeingStrategies.length,
      payoutPct: getSymbolDefaultPayoutPct(symbol),
      recommendedExpiryMinutes: sig.recommendedExpiryMinutes,
      reasons: sig.reasons,
      sparkline: candles.slice(-18).map((c) => c.close),
      updatedAt: Date.now(),
    };
    const idx = state.radarOpportunities.findIndex((r) => r.key === key);
    if (idx >= 0) state.radarOpportunities[idx] = opportunity;
    else state.radarOpportunities.unshift(opportunity);
    state.wsLatencyMs = getLastDerivLatencyMs();
    await saveBinaryEngineState(state);
  }

  return { candles, opportunity };
}


/**
 * News gate for one symbol. Delegates to the shared guard so the per-impact windows (high 15m,
 * medium 10m by default), forex-only mode and the exempt list all apply. Kept as a thin wrapper
 * so the existing call site keeps its shape.
 */
function isNewsBlackoutForSymbol(
  symbol: string,
  events: EconomicEventItem[],
  restrictions: BinaryNewsRestrictions
): string | null {
  return binaryNewsBlackoutReason(symbol, events, restrictions);
}

/** Merge a partial news patch over the current rules, clamping windows to sane ranges. */
export function normalizeNewsRestrictions(
  patch: Partial<BinaryNewsRestrictions> | undefined,
  current: Partial<BinaryNewsRestrictions> | undefined
): BinaryNewsRestrictions {
  const base = { ...DEFAULT_BINARY_NEWS_RESTRICTIONS, ...(current || {}) };
  const next: BinaryNewsRestrictions = { ...base, ...(patch || {}) };
  const clamp = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(Math.max(n, min), max);
  };
  next.highMins = clamp(next.highMins, 5, 60, 15);
  next.mediumMins = clamp(next.mediumMins, 5, 60, 10);
  next.lowMins = clamp(next.lowMins, 0, 60, 5);
  next.enabled = Boolean(next.enabled);
  next.blockLowImpact = Boolean(next.blockLowImpact);
  next.blockUsdOnly = Boolean(next.blockUsdOnly);
  next.forexSymbolsOnly = Boolean(next.forexSymbolsOnly);
  next.exemptSymbols = typeof next.exemptSymbols === "string" ? next.exemptSymbols : "";
  return next;
}

export function matchesTradeMarketScope(
  symbol: string,
  scope: BinaryBotConfig["tradeMarketScope"] = "ALL"
): boolean {
  if (!scope || scope === "ALL") return true;
  const market = classifyDerivSymbol(symbol);
  if (scope === "FOREX") return market === "forex";
  if (scope === "COMMODITIES") return market === "commodities";
  if (scope === "CRYPTO") return market === "crypto";
  if (scope === "OTC") return market === "indices" || market === "synthetics";
  return true;
}

export function getEffectiveTradeScope(
  config: Pick<BinaryBotConfig, "tradeMarketScope" | "autoSessionScope">,
  nowDate = new Date()
): { scope: BinaryBotConfig["tradeMarketScope"]; force15mForForex: boolean } {
  if (config.autoSessionScope) {
    const utcDay = nowDate.getUTCDay();
    const utcHour = nowDate.getUTCHours();
    if (utcDay >= 1 && utcDay <= 5 && utcHour >= 12 && utcHour < 20) {
      return { scope: "FOREX", force15mForForex: true };
    }
    return { scope: "OTC", force15mForForex: false };
  }
  return { scope: config.tradeMarketScope || "ALL", force15mForForex: false };
}

export function getCachedActiveChartCandles(
  symbol: string,
  timeframe: BinaryTimeframe
): DerivCandle[] {
  return g.__activeChartCandlesCache?.get(`${symbol}:${timeframe}`) || [];
}

function setCachedActiveChartCandles(
  symbol: string,
  timeframe: BinaryTimeframe,
  candles: DerivCandle[]
) {
  if (!g.__activeChartCandlesCache) g.__activeChartCandlesCache = new Map();
  g.__activeChartCandlesCache.set(`${symbol}:${timeframe}`, candles);
}

function applyAdaptiveLossCoolOff(
  state: BinaryEngineState,
  closedList: BinaryClosedTrade[],
  symbol: string,
  strategy: string,
  result: BinaryClosedTrade["result"]
) {
  if (result !== "LOSS") return;
  const now = Date.now();
  state.symbolPausedUntil = state.symbolPausedUntil || {};
  state.strategyPausedUntilByKey = state.strategyPausedUntilByKey || {};

  if ((state.lossStreakBySymbol[symbol] || 0) >= 2) {
    state.symbolPausedUntil[symbol] = now + 3 * 60 * 60_000;
    appendLog(
      state,
      "WARN",
      `Auto-paused ${symbol} for 3h after ${state.lossStreakBySymbol[symbol]} consecutive losses — focusing on winning pairs`
    );
  }

  // Check last 2 trades for this (symbol, strategy) -> pause ONLY on this chart
  const pairStratTrades = closedList
    .filter((t) => t.symbol === symbol && t.strategy === strategy)
    .slice(0, 2);
  if (pairStratTrades.length >= 2 && pairStratTrades.every((t) => t.result === "LOSS")) {
    const k = `${symbol}:${strategy}`;
    state.strategyPausedUntilByKey[k] = now + 3 * 60 * 60_000;
    appendLog(
      state,
      "WARN",
      `Auto-paused ${strategy} on ${symbol} only for 3h after 2 consecutive losses`
    );
  }
}

export async function settleExpiredContractsIfNeeded(): Promise<void> {
  const [config, state, localAcc] = await Promise.all([
    getBinaryBotConfig(),
    getBinaryEngineState(),
    getLocalBinaryDemoAccount(),
  ]);

  const now = Date.now();
  const hasExpiredLocal = localAcc.openContracts.some((oc) => oc.expiryTime <= now);
  const hasExpiredDemo = state.derivDemoOpenContracts.some((oc) => oc.expiryTime <= now + 1000);
  const hasExpiredReal = state.derivRealOpenContracts.some((oc) => oc.expiryTime <= now + 1000);
  const hasUnreconciledDemo = state.derivDemoClosedTrades.some(
    (t) => t.settledByFallback && !t.reconciled && t.contractId && now - t.settledTime <= 5 * 60_000
  );
  const hasUnreconciledReal = state.derivRealClosedTrades.some(
    (t) => t.settledByFallback && !t.reconciled && t.contractId && now - t.settledTime <= 5 * 60_000
  );
  if (
    !hasExpiredLocal &&
    !hasExpiredDemo &&
    !hasExpiredReal &&
    !hasUnreconciledDemo &&
    !hasUnreconciledReal
  ) {
    return;
  }

  const latestPriceBySymbol: Record<string, number> = {};
  const expiredSyms = Array.from(
    new Set([
      ...localAcc.openContracts.filter((oc) => oc.expiryTime <= now).map((oc) => oc.symbol),
      ...state.derivDemoOpenContracts.filter((oc) => oc.expiryTime <= now + 1000).map((oc) => oc.symbol),
      ...state.derivRealOpenContracts.filter((oc) => oc.expiryTime <= now + 1000).map((oc) => oc.symbol),
    ])
  );

  await Promise.allSettled(
    expiredSyms.map(async (sym) => {
      try {
        const c = await fetchDerivCandles(config.derivAppId, sym, 60, 5);
        if (c.length > 0) latestPriceBySymbol[sym] = c[c.length - 1].close;
      } catch (err) {
        logBinaryFailure(`Settlement spot fetch (${sym})`, err);
      }
    })
  );

  let changed = false;

  if (hasExpiredLocal) {
    const settled = settleLocalBinaryContracts(localAcc, latestPriceBySymbol);
    for (const t of settled) {
      recordOutcomeStreaks(state, t.symbol, t.result, config.martingaleMaxSteps);
      applyAdaptiveLossCoolOff(state, localAcc.closedTrades, t.symbol, t.strategy, t.result);
      appendLog(
        state,
        "TRADE",
        `[LOCAL] Settled ${t.direction} ${t.symbol} (${t.strategy}): ${t.result} (${t.netPnlUsd >= 0 ? "+" : ""}$${t.netPnlUsd.toFixed(2)})`
      );
      notifySettlement(config, "LOCAL", t);
      changed = true;
    }
    if (settled.length > 0) await saveLocalBinaryDemoAccount(localAcc);
  }

  const settleDerivFast = async (
    list: BinaryOpenContract[],
    closedTarget: BinaryClosedTrade[],
    token: string,
    profile: "DERIV_DEMO" | "DERIV_REAL"
  ): Promise<BinaryOpenContract[]> => {
    if (!token || list.length === 0) return list;
    const stillOpen: BinaryOpenContract[] = [];
    for (const oc of list) {
      if (!oc.contractId || Date.now() < oc.expiryTime - 1000) {
        stillOpen.push(oc);
        continue;
      }
      const hint = profile === "DERIV_DEMO" ? "demo" : "real";
      try {
        const st = await fetchDerivContractStatus(config.derivAppId, token, oc.contractId, hint);
        if (st.isSold || Date.now() >= oc.expiryTime + 25_000) {
          const spot =
            st.exitSpot || st.currentSpot || latestPriceBySymbol[oc.symbol] || oc.currentSpot || oc.entrySpot;
          const won = st.isSold
            ? st.profit > 0
            : oc.direction === "CALL"
            ? spot > oc.entrySpot
            : spot < oc.entrySpot;
          const tied = st.isSold ? st.profit === 0 : spot === oc.entrySpot;
          const result: BinaryClosedTrade["result"] = tied ? "TIE" : won ? "WIN" : "LOSS";
          const netPnlUsd = st.isSold
            ? Number(st.profit.toFixed(2))
            : tied
            ? 0
            : won
            ? Number((oc.stakeUsd * (oc.payoutPct / 100)).toFixed(2))
            : Number((-oc.stakeUsd).toFixed(2));
          closedTarget.unshift({
            id: oc.id,
            accountMode: profile,
            contractId: oc.contractId,
            symbol: oc.symbol,
            timeframe: oc.timeframe,
            direction: oc.direction,
            stakeUsd: oc.stakeUsd,
            payoutPct: oc.payoutPct,
            entrySpot: st.entrySpot || oc.entrySpot,
            exitSpot: spot,
            durationMinutes: oc.durationMinutes,
            openTime: oc.openTime,
            expiryTime: oc.expiryTime,
            settledTime: Date.now(),
            result,
            netPnlUsd,
            strategy: oc.strategy,
            confidence: oc.confidence,
            reasons: oc.reasons,
            settledByFallback: !st.isSold,
            reconciled: st.isSold,
          });
          recordOutcomeStreaks(state, oc.symbol, result, config.martingaleMaxSteps);
          applyAdaptiveLossCoolOff(state, closedTarget, oc.symbol, oc.strategy, result);
          appendSettledLogOnce(
            state,
            profile,
            oc.contractId,
            oc.direction,
            oc.symbol,
            result,
            netPnlUsd
          );
          notifySettlement(config, profile, {
            direction: oc.direction,
            symbol: oc.symbol,
            result,
            netPnlUsd,
            strategy: oc.strategy,
            timeframe: oc.timeframe,
            stakeUsd: oc.stakeUsd,
            contractId: oc.contractId,
          });
          changed = true;
        } else {
          stillOpen.push(oc);
        }
      } catch {
        if (Date.now() >= oc.expiryTime + 25_000) {
          const spot = latestPriceBySymbol[oc.symbol] || oc.currentSpot || oc.entrySpot;
          const won = oc.direction === "CALL" ? spot > oc.entrySpot : spot < oc.entrySpot;
          const tied = spot === oc.entrySpot;
          const result: BinaryClosedTrade["result"] = tied ? "TIE" : won ? "WIN" : "LOSS";
          const netPnlUsd = tied
            ? 0
            : won
            ? Number((oc.stakeUsd * (oc.payoutPct / 100)).toFixed(2))
            : Number((-oc.stakeUsd).toFixed(2));
          closedTarget.unshift({
            id: oc.id,
            accountMode: profile,
            contractId: oc.contractId,
            symbol: oc.symbol,
            timeframe: oc.timeframe,
            direction: oc.direction,
            stakeUsd: oc.stakeUsd,
            payoutPct: oc.payoutPct,
            entrySpot: oc.entrySpot,
            exitSpot: spot,
            durationMinutes: oc.durationMinutes,
            openTime: oc.openTime,
            expiryTime: oc.expiryTime,
            settledTime: Date.now(),
            result,
            netPnlUsd,
            strategy: oc.strategy,
            confidence: oc.confidence,
            reasons: oc.reasons,
            settledByFallback: true,
            reconciled: false,
          });
          recordOutcomeStreaks(state, oc.symbol, result, config.martingaleMaxSteps);
          applyAdaptiveLossCoolOff(state, closedTarget, oc.symbol, oc.strategy, result);
          appendSettledLogOnce(
            state,
            profile,
            oc.contractId,
            oc.direction,
            oc.symbol,
            result,
            netPnlUsd
          );
          notifySettlement(config, profile, {
            direction: oc.direction,
            symbol: oc.symbol,
            result,
            netPnlUsd,
            strategy: oc.strategy,
            timeframe: oc.timeframe,
            stakeUsd: oc.stakeUsd,
            contractId: oc.contractId,
          });
          changed = true;
        } else {
          stillOpen.push(oc);
        }
      }
    }
    return stillOpen;
  };

  if (hasExpiredDemo) {
    state.derivDemoOpenContracts = await settleDerivFast(
      state.derivDemoOpenContracts,
      state.derivDemoClosedTrades,
      config.derivDemoToken,
      "DERIV_DEMO"
    );
  }
  if (hasExpiredReal) {
    state.derivRealOpenContracts = await settleDerivFast(
      state.derivRealOpenContracts,
      state.derivRealClosedTrades,
      config.derivRealToken,
      "DERIV_REAL"
    );
  }

  // Reconcile any recent spot-fallback settlements with Deriv's exact exit_tick & profit
  const reconcileFallback = async (
    closedList: BinaryClosedTrade[],
    token: string,
    hint: "demo" | "real"
  ) => {
    if (!token) return;
    for (const t of closedList) {
      if (!t.settledByFallback || t.reconciled || !t.contractId) continue;
      if (now - t.settledTime > 5 * 60_000) {
        t.reconciled = true;
        continue;
      }
      try {
        const st = await fetchDerivContractStatus(config.derivAppId, token, t.contractId, hint);
        if (st.isSold) {
          const exactRes: BinaryClosedTrade["result"] =
            st.profit > 0 ? "WIN" : st.profit < 0 ? "LOSS" : "TIE";
          t.result = exactRes;
          t.netPnlUsd = Number(st.profit.toFixed(2));
          t.exitSpot = st.exitSpot || st.currentSpot || t.exitSpot;
          t.reconciled = true;
          changed = true;
        }
      } catch (err) {
        // A failed reconcile leaves the trade unreconciled (marked with broker data missing):
        // never swallow it, the audit trail depends on knowing this happened.
        logBinaryFailure(`Deriv trade-history reconcile (${hint})`, err);
      }
    }
  };
  if (hasUnreconciledDemo) await reconcileFallback(state.derivDemoClosedTrades, config.derivDemoToken, "demo");
  if (hasUnreconciledReal) await reconcileFallback(state.derivRealClosedTrades, config.derivRealToken, "real");

  if (changed) {
    await saveBinaryEngineState(state);
  }
}

export async function waitForBinaryCycleIdle(): Promise<void> {
  const flight = g.__binaryCycleInFlightByTenant?.[currentBinaryTenant()];
  if (flight) {
    try {
      await flight;
    } catch {}
  }
}

export async function runBinaryEngineCycle(
  overrideSymbol?: string,
  overrideTimeframe?: BinaryTimeframe
): Promise<{
  success: boolean;
  candles: DerivCandle[];
  radar: RadarOpportunity[];
}> {
  const tenant = currentBinaryTenant();
  const flights = (g.__binaryCycleInFlightByTenant ||= {});
  const existing = flights[tenant] as Promise<any> | undefined;
  if (existing) {
    return existing;
  }

  const task = (async () => {
    const config = await getBinaryBotConfig();
    const state = await getBinaryEngineState();
    const activeSym = overrideSymbol || config.activeSymbol || "R_100";
    const activeTf = overrideTimeframe || config.activeTimeframe || "1m";
    const isPoMode = config.accountMode === "POCKET_OPTION";

    // Pocket Option mode: sync the bridge session (spawns it if needed) and mirror the account
    // balance into engine state so risk sizing uses the real PO bankroll, not the local paper one.
    if (isPoMode) {
      try {
        let poBal = await getPocketOptionBalance();
        if (!poBal?.connected && config.autoTradeEnabled && Date.now() - lastPoAutoReconnectAt > 60_000) {
          lastPoAutoReconnectAt = Date.now();
          const poCfg = await loadPocketOptionConfigAsync().catch(() => null);
          const savedSsid = poCfg ? getSsidForMode(poCfg) : "";
          if (poCfg && savedSsid) {
            const re = await callPocketOptionBridge("/connect", {
              method: "POST",
              body: JSON.stringify({
                ssid: savedSsid,
                accountMode: poCfg.accountMode,
                tournamentId: poCfg.tournamentId || undefined,
              }),
            }).catch(() => null);
            if (re?.ok) {
              appendLog(state, "INFO", `[POCKET_OPTION] Auto-reconnected bridge (${poCfg.accountMode})`);
              poBal = await getPocketOptionBalance();
            }
          }
        }
        if (poBal?.connected) {
          state.poBalance = poBal.balance;
          state.poBalanceCurrency = poBal.currency;
        } else {
          const bridgeMsg = poBal ? "bridge online but not connected" : "bridge unreachable";
          logBinaryFailure("Pocket Option bridge session", { message: bridgeMsg });
          if (config.autoTradeEnabled) {
            void notifyPocketOptionError(
              "Bridge Session",
              bridgeMsg,
              config.telegramBotToken,
              config.telegramChatId
            );
          }
        }
      } catch (err: any) {
        logBinaryFailure("Pocket Option bridge balance sync", err);
        if (config.autoTradeEnabled) {
          void notifyPocketOptionError(
            "Bridge Balance Sync",
            err?.message || "Pocket Option balance sync failed",
            config.telegramBotToken,
            config.telegramChatId
          );
        }
      }
    }

    state.aiState = config.autoTradeEnabled ? "SCANNING" : "STANDBY";

    // Build list of (symbol, timeframe) charts to scan
    const chartTargets: Array<{
      symbol: string;
      timeframe: BinaryTimeframe;
      cfg?: SymbolBinaryConfig;
      /** Strategies chosen when Deriv's minimum expiry forced a different timeframe. */
      strategiesOverride?: BinaryStrategyId[];
    }> = [];

    const nowMs = Date.now();
    const { scope: effectiveScope, force15mForForex } = getEffectiveTradeScope(config);
    const allowedTfSet = new Set<BinaryTimeframe>(config.allowedTimeframes || ["1m", "2m", "3m", "5m", "15m"]);
    if (force15mForForex) {
      allowedTfSet.add("15m");
    }
    // Deriv's contract list and market hours are the source of truth. Warm both before the
    // scan so each chart is put on a timeframe Deriv will actually book.
    // Pocket Option mode skips the Deriv support warm-up entirely — PO assets are validated by
    // the bridge session itself, and PO's asset list has different names (EURUSD_otc etc.).
    const scanConfigs = config.symbolConfigs;
    if (!isPoMode) {
      await Promise.allSettled(config.symbolConfigs.map((sc) => getDerivRiseFallSupport(sc.symbol)));
    }
    const tradingTimes = !isPoMode ? await getDerivTradingTimes().catch(() => null) : null;
    // Charts hidden because Deriv does not offer a contract that short for that market.
    let durationBlockedCharts = 0;
    let sessionBlockedCharts = 0;
    let hoursBlockedCharts = 0;
    const durationBlockedSymbols: string[] = [];
    const hoursBlockedSymbols: string[] = [];
    const timeframePromotions: string[] = [];
    for (const sc of scanConfigs) {
      // Boom/Crash and crypto have no intraday Rise/Fall. Range Break (RB*) DOES, so it
      // must be scanned rather than skipped like the old BOOM|CRASH|RB\d filter did.
      if (!isPoMode && isStructurallyNonBinarySymbol(sc.symbol)) continue;
      const isViewedSym = sc.symbol === activeSym;
      const cachedSupport = !isPoMode ? getCachedDerivRiseFallSupport(sc.symbol) : null;
      // Skip only when Deriv CONFIRMED there is no intraday Rise/Fall. A failed lookup
      // (cachedSupport.error) must NOT hide the market from the scanner.
      if (!isPoMode && cachedSupport && !cachedSupport.supported && !cachedSupport.error && !isViewedSym) continue;
      if (!matchesTradeMarketScope(sc.symbol, effectiveScope) && !isViewedSym) continue;
      // Forex/metals only scan inside the member's chosen liquidity sessions; OTC indices
      // and synthetics are available around the clock and are unaffected.
      if (
        !isViewedSym &&
        classifyDerivSymbol(sc.symbol) === "forex" &&
        !isForexSessionOpen(config)
      ) {
        sessionBlockedCharts += 1;
        continue;
      }
      // Skip symbols temporarily paused due to live loss streak (unless user is viewing it)
      if ((state.symbolPausedUntil?.[sc.symbol] || 0) > nowMs && !isViewedSym) continue;
      // Self-heal a chart blanked by the old calibration bug: an entry with no timeframes at
      // all inherits the bot's allowed timeframes instead of staying invisible forever.
      const chartTfs: BinaryTimeframe[] =
        sc.timeframes.length > 0 ? sc.timeframes : (config.allowedTimeframes || ["1m"]);
      // Deriv's minimum contract duration decides which of these charts are actually tradable
      // (forex/OTC indices start at 15m, metals at 5m, synthetics at 15s). Pocket Option supports
      // 1m..15m directly on all pairs, so PO mode does not enforce Deriv's minimum expiry.
      const minExpiryMinutes = isPoMode
        ? 0
        : cachedSupport?.supported
        ? cachedSupport.minMinutes
        : state.minExpiryBySymbol?.[sc.symbol] || 0;
      const maxExpiryMinutes = !isPoMode && cachedSupport?.supported ? cachedSupport.maxMinutes : 0;
      if (!isPoMode && cachedSupport?.supported && minExpiryMinutes > 0) {
        state.minExpiryBySymbol = state.minExpiryBySymbol || {};
        state.minExpiryBySymbol[sc.symbol] = minExpiryMinutes;
      }
      // Deriv is closed (OTC indices shut at 20:00 GMT, forex at the weekend).
      const windowCheck = isPoMode
        ? { ok: true }
        : isWithinDerivTradingWindow(
            tradingTimes?.get(sc.symbol),
            new Date(nowMs),
            Math.max(1, minExpiryMinutes)
          );
      if (!windowCheck.ok && !isViewedSym) {
        hoursBlockedCharts += 1;
        if (!hoursBlockedSymbols.includes(sc.symbol)) hoursBlockedSymbols.push(sc.symbol);
        continue;
      }
      let symbolHasTradableTf = false;
      let symbolBlockedByDuration = false;
      for (const tf of chartTfs) {
        if (!allowedTfSet.has(tf) && !(isViewedSym && tf === activeTf)) continue;
        if (!isTimeframeTradableAtMinimum(tf, minExpiryMinutes) && !(isViewedSym && tf === activeTf)) {
          symbolBlockedByDuration = true;
          continue;
        }
        const tfSpecific = sc.strategiesByTimeframe?.[tf];
        const baseStrats = resolveChartStrategies(config, tfSpecific, sc.enabledStrategies);
        const allowed = baseStrats.filter(
          (s) => (state.strategyPausedUntilByKey?.[`${sc.symbol}:${s}`] || 0) <= nowMs
        );
        // Skip weak charts/timeframes with 0 qualifying strategies (always keep viewed chart)
        if (allowed.length === 0 && !(isViewedSym && tf === activeTf)) continue;
        symbolHasTradableTf = true;
        chartTargets.push({ symbol: sc.symbol, timeframe: tf, cfg: sc });
      }
      // Every configured timeframe is shorter than Deriv's minimum (5m OTC charts, 1m metals).
      // Scan the smallest allowed timeframe Deriv accepts and keep the strategies configured
      // nearest to it, instead of dropping the chart and logging "need minimum expiry" forever.
      if (!symbolHasTradableTf && symbolBlockedByDuration && minExpiryMinutes > 0) {
        const promoTf = smallestTradableTimeframe(allowedTfSet, minExpiryMinutes, maxExpiryMinutes);
        if (promoTf) {
          const promoTfStrategies =
            sc.strategiesByTimeframe?.[promoTf] ??
            nearestConfiguredStrategies(sc, promoTf) ??
            sc.enabledStrategies;
          const baseStrats = resolveChartStrategies(config, promoTfStrategies, sc.enabledStrategies);
          const allowed = baseStrats.filter(
            (s) => (state.strategyPausedUntilByKey?.[`${sc.symbol}:${s}`] || 0) <= nowMs
          );
          if (allowed.length > 0) {
            chartTargets.push({
              symbol: sc.symbol,
              timeframe: promoTf,
              cfg: sc,
              strategiesOverride: promoTfStrategies,
            });
            symbolHasTradableTf = true;
            timeframePromotions.push(`${sc.symbol} ${promoTf}`);
          }
        }
      }
      if (!symbolHasTradableTf && symbolBlockedByDuration) {
        durationBlockedCharts += 1;
        if (!durationBlockedSymbols.includes(sc.symbol)) durationBlockedSymbols.push(sc.symbol);
      }
    }
    if (
      timeframePromotions.length > 0 &&
      Date.now() - (g.__lastTfPromotionLogAt || 0) > 6 * 60 * 60_000
    ) {
      g.__lastTfPromotionLogAt = Date.now();
      appendLog(
        state,
        "INFO",
        `Scanner aligned to Deriv minimum expiry: ${timeframePromotions.slice(0, 6).join(", ")}${
          timeframePromotions.length > 6 ? "…" : ""
        }`
      );
    }
    if (!chartTargets.some((t) => t.symbol === activeSym && t.timeframe === activeTf)) {
      chartTargets.unshift({ symbol: activeSym, timeframe: activeTf });
    }

    // Load calibrated edge metrics so Radar ranks by Proven Edge x Signal Confidence
    let matrixMarkets: Record<string, any> = {};
    try {
      const { getBinaryMarketMatrix } = await import("./binaryMatrixDb");
      const m = await getBinaryMarketMatrix();
      matrixMarkets = m.markets || {};
    } catch {}

    // Fetch candles concurrently in batches of 10.
    // In Pocket Option mode, fetch 1m candles ONCE per symbol and resample all 1m..15m TFs
    // locally so every timeframe (2m, 3m, 4m, 6m, 7m, 8m, 9m, 10m...) works with minimal latency.
    const po1mBySymbol: Record<string, DerivCandle[]> = {};
    if (isPoMode) {
      const uniquePoSymbols = Array.from(new Set(chartTargets.map((t) => t.symbol)));
      await ensureLiveForexSubscriptions(uniquePoSymbols).catch(() => {});
      const missingForBridge: string[] = [];
      for (const sym of uniquePoSymbols) {
        const liveTv = getLiveForex1mCandles(sym);
        if (liveTv && liveTv.length >= 40) {
          po1mBySymbol[sym] = liveTv;
          state.lastCandlesByKey[`${sym}:1m`] = liveTv;
        } else {
          missingForBridge.push(sym);
        }
      }
      for (let i = 0; i < missingForBridge.length; i += 6) {
        const symBatch = missingForBridge.slice(i, i + 6);
        await Promise.allSettled(
          symBatch.map(async (sym) => {
            try {
              const c1m = await fetchPocketOptionCandles(sym, 60, 300);
              if (c1m.length > 0) {
                po1mBySymbol[sym] = c1m;
                state.lastCandlesByKey[`${sym}:1m`] = c1m;
              }
            } catch {
              if (state.lastCandlesByKey[`${sym}:1m`]?.length) {
                po1mBySymbol[sym] = state.lastCandlesByKey[`${sym}:1m`];
              }
            }
          })
        );
      }
    }

    const radar: RadarOpportunity[] = [];
    const latestPriceBySymbol: Record<string, number> = {};

    for (let i = 0; i < chartTargets.length; i += 10) {
      const batch = chartTargets.slice(i, i + 10);
      await Promise.allSettled(
        batch.map(async (target) => {
          const key = `${target.symbol}:${target.timeframe}`;
          const gran = timeframeToGranularitySec(target.timeframe);
          let candles: DerivCandle[] = [];
          const isActiveChart = target.symbol === activeSym && target.timeframe === activeTf;
          const candleCount = isActiveChart ? ACTIVE_CHART_BARS : 110;
          try {
            if (isPoMode) {
              const base1m = po1mBySymbol[target.symbol];
              if (base1m && base1m.length > 0) {
                candles = resampleCandlesFrom1m(base1m, timeframeToMinutes(target.timeframe));
              } else {
                candles = await fetchPocketOptionCandles(target.symbol, gran, candleCount);
              }
            } else {
              candles = await fetchDerivCandles(config.derivAppId, target.symbol, gran, candleCount);
            }
            if (candles.length > 0) {
              state.lastCandlesByKey[key] = candles;
              if (isActiveChart) {
                setCachedActiveChartCandles(target.symbol, target.timeframe, candles);
              }
            }
          } catch {
            candles = isActiveChart
              ? getCachedActiveChartCandles(target.symbol, target.timeframe)
              : [];
            if (candles.length === 0) candles = state.lastCandlesByKey[key] || [];
          }

          if (candles.length === 0) return;
          const lastPrice = candles[candles.length - 1].close;
          latestPriceBySymbol[target.symbol] = lastPrice;

          const tfSpecific =
            target.strategiesOverride ?? target.cfg?.strategiesByTimeframe?.[target.timeframe];
          const baseStrats = tfSpecific !== undefined ? tfSpecific : (target.cfg?.enabledStrategies || ALL_STRAT_IDS);
          const allowedStrats = baseStrats.filter(
            (s) =>
              !config.disabledStrategies.includes(s) &&
              (state.strategyPausedUntilByKey?.[`${target.symbol}:${s}`] || 0) <= Date.now()
          );

          const htfCandles =
            state.lastCandlesByKey[`${target.symbol}:5m`] ||
            state.lastCandlesByKey[`${target.symbol}:15m`] ||
            [];
          const htfBias = computeHtfTrendBias(htfCandles);

          const edgeByTf = matrixMarkets[target.symbol]?.strategyEdgeByTf?.[target.timeframe];
          const strategyWeights: Partial<Record<BinaryStrategyId, number>> = {};
          if (edgeByTf) {
            for (const [sId, rawMeta] of Object.entries(edgeByTf)) {
              const meta = rawMeta as { trades?: number; winRatePct?: number } | undefined;
              if (!meta || (meta.trades ?? 0) < 3) continue;
              const wr = meta.winRatePct ?? 55;
              strategyWeights[sId as BinaryStrategyId] =
                wr >= 75 ? 5 : wr >= 65 ? 2 : wr < 48 ? -5 : 0;
            }
          }

          const sig = analyzeBinarySignal(candles, {
            enabledStrategies: allowedStrats,
            executionMode: config.executionMode,
            minConfidence: config.minConfidence,
            timeframe: target.timeframe,
            expiryCandlesOverride: target.cfg?.expiryCandlesOverride,
            htfBias,
            useClosedCandle: true,
            strategyWeights,
          });

          const edgeMeta = edgeByTf?.[sig.strategyUsed];
          const provenWr = Number(edgeMeta?.winRatePct ?? 55);
          const provenPf = Number(edgeMeta?.profitFactor ?? 1.0);
          const edgeScore = Number(
            (sig.confidence * 0.4 + provenWr * 0.6 + Math.min(20, Math.max(0, provenPf - 1) * 10)).toFixed(2)
          );

          radar.push({
            key,
            symbol: target.symbol,
            timeframe: target.timeframe,
            price: lastPrice,
            regime: sig.regime,
            direction: sig.direction,
            confidence: sig.confidence,
            strategyUsed: sig.strategyUsed,
            agreeingCount: sig.agreeingStrategies.length,
            payoutPct: getSymbolDefaultPayoutPct(target.symbol),
            provenWinRatePct: provenWr,
            provenProfitFactor: provenPf,
            edgeScore,
            recommendedExpiryMinutes: sig.recommendedExpiryMinutes,
            reasons: sig.reasons,
            sparkline: candles.slice(-18).map((c) => c.close),
            updatedAt: Date.now(),
          });
        })
      );
    }

    state.wsLatencyMs = getLastDerivLatencyMs();

    // Sort radar by Proven Edge x Confidence descending (actionable signals first)
    radar.sort((a, b) => {
      const aAct = a.direction === "NEUTRAL" ? 0 : 1;
      const bAct = b.direction === "NEUTRAL" ? 0 : 1;
      if (aAct !== bAct) return bAct - aAct;
      const aEdge = a.edgeScore ?? a.confidence;
      const bEdge = b.edgeScore ?? b.confidence;
      if (bEdge !== aEdge) return bEdge - aEdge;
      return b.confidence - a.confidence;
    });
    state.radarOpportunities = radar;

    // Settle expired Local Demo contracts
    const localAcc = await getLocalBinaryDemoAccount();
    if (localAcc.openContracts.length > 0) {
      const settled = settleLocalBinaryContracts(localAcc, latestPriceBySymbol);
      for (const t of settled) {
        recordOutcomeStreaks(state, t.symbol, t.result, config.martingaleMaxSteps);
        appendLog(
          state,
          "TRADE",
          `[LOCAL] Settled ${t.direction} ${t.symbol} (${t.strategy}): ${t.result} (${t.netPnlUsd >= 0 ? "+" : ""}$${t.netPnlUsd.toFixed(2)})`
        );
      }
      await saveLocalBinaryDemoAccount(localAcc);
    }

    // Poll open Deriv Demo / Real contracts
    const pollDerivList = async (
      list: BinaryOpenContract[],
      closedTarget: BinaryClosedTrade[],
      token: string,
      profile: "DERIV_DEMO" | "DERIV_REAL"
    ): Promise<BinaryOpenContract[]> => {
      if (!token || list.length === 0) return list;
      const stillOpen: BinaryOpenContract[] = [];
      for (const oc of list) {
        if (!oc.contractId) continue;
        // Do NOT hammer Deriv's single-use /otp endpoint while contract is still running;
        // live spot & ITM/OTM are already updated from the public candle feed.
        if (Date.now() < oc.expiryTime - 2000) {
          if (latestPriceBySymbol[oc.symbol]) {
            oc.currentSpot = latestPriceBySymbol[oc.symbol];
          }
          stillOpen.push(oc);
          continue;
        }
        const hint = profile === "DERIV_DEMO" ? "demo" : "real";
        try {
          const st = await fetchDerivContractStatus(config.derivAppId, token, oc.contractId, hint);
          oc.currentSpot = st.currentSpot || oc.currentSpot;
          oc.entrySpot = st.entrySpot || oc.entrySpot;
          if (st.isSold) {
            const result: BinaryClosedTrade["result"] =
              st.profit > 0 ? "WIN" : st.profit < 0 ? "LOSS" : "TIE";
            const closed: BinaryClosedTrade = {
              id: oc.id,
              accountMode: profile,
              contractId: oc.contractId,
              symbol: oc.symbol,
              timeframe: oc.timeframe,
              direction: oc.direction,
              stakeUsd: oc.stakeUsd,
              payoutPct: oc.payoutPct,
              entrySpot: st.entrySpot || oc.entrySpot,
              exitSpot: st.exitSpot || st.currentSpot || oc.currentSpot,
              durationMinutes: oc.durationMinutes,
              openTime: oc.openTime,
              expiryTime: oc.expiryTime,
              settledTime: Date.now(),
              result,
              netPnlUsd: Number(st.profit.toFixed(2)),
              strategy: oc.strategy,
              confidence: oc.confidence,
              reasons: oc.reasons,
            };
            closedTarget.unshift(closed);
            recordOutcomeStreaks(state, oc.symbol, result, config.martingaleMaxSteps);
            appendSettledLogOnce(
              state,
              profile,
              oc.contractId,
              oc.direction,
              oc.symbol,
              result,
              closed.netPnlUsd
            );
            notifySettlement(config, profile, {
              direction: oc.direction,
              symbol: oc.symbol,
              result,
              netPnlUsd: closed.netPnlUsd,
              strategy: oc.strategy,
              timeframe: oc.timeframe,
              stakeUsd: oc.stakeUsd,
              contractId: oc.contractId,
            });
            try {
              const info = await verifyDerivCredentials(config.derivAppId, token, hint);
              if (profile === "DERIV_DEMO") config.derivDemoAccountInfo = info;
              else config.derivRealAccountInfo = info;
              await setSettingValue(BINARY_CONFIG_KEY, config);
            } catch (err) {
              logBinaryFailure(`Deriv credential refresh (${profile})`, err);
            }
          } else if (Date.now() > oc.expiryTime + 25_000) {
            // Contract is >25s past expiry and Deriv hasn't flagged is_sold yet: settle via spot
            const spot = st.exitSpot || st.currentSpot || latestPriceBySymbol[oc.symbol] || oc.currentSpot || oc.entrySpot;
            const won =
              oc.direction === "CALL" ? spot > oc.entrySpot : spot < oc.entrySpot;
            const tied = spot === oc.entrySpot;
            const result: BinaryClosedTrade["result"] = tied ? "TIE" : won ? "WIN" : "LOSS";
            const netPnlUsd = tied
              ? 0
              : won
              ? Number((oc.stakeUsd * (oc.payoutPct / 100)).toFixed(2))
              : Number((-oc.stakeUsd).toFixed(2));
            closedTarget.unshift({
              id: oc.id,
              accountMode: profile,
              contractId: oc.contractId,
              symbol: oc.symbol,
              timeframe: oc.timeframe,
              direction: oc.direction,
              stakeUsd: oc.stakeUsd,
              payoutPct: oc.payoutPct,
              entrySpot: st.entrySpot || oc.entrySpot,
              exitSpot: spot,
              durationMinutes: oc.durationMinutes,
              openTime: oc.openTime,
              expiryTime: oc.expiryTime,
              settledTime: Date.now(),
              result,
              netPnlUsd,
              strategy: oc.strategy,
              confidence: oc.confidence,
              reasons: oc.reasons,
            });
            recordOutcomeStreaks(state, oc.symbol, result, config.martingaleMaxSteps);
            appendLog(
              state,
              "TRADE",
              `[${profile}] Settled #${oc.contractId} ${oc.direction} ${oc.symbol}: ${result} (${netPnlUsd >= 0 ? "+" : ""}$${netPnlUsd.toFixed(2)})`
            );
          } else {
            stillOpen.push(oc);
          }
        } catch {
          // If contract is >25s past expiry and status polling failed, settle via spot fallback ASAP
          if (Date.now() > oc.expiryTime + 25_000) {
            const spot = latestPriceBySymbol[oc.symbol] || oc.currentSpot || oc.entrySpot;
            const won =
              oc.direction === "CALL" ? spot > oc.entrySpot : spot < oc.entrySpot;
            const tied = spot === oc.entrySpot;
            const result: BinaryClosedTrade["result"] = tied ? "TIE" : won ? "WIN" : "LOSS";
            const netPnlUsd = tied
              ? 0
              : won
              ? Number((oc.stakeUsd * (oc.payoutPct / 100)).toFixed(2))
              : Number((-oc.stakeUsd).toFixed(2));
            closedTarget.unshift({
              id: oc.id,
              accountMode: profile,
              contractId: oc.contractId,
              symbol: oc.symbol,
              timeframe: oc.timeframe,
              direction: oc.direction,
              stakeUsd: oc.stakeUsd,
              payoutPct: oc.payoutPct,
              entrySpot: oc.entrySpot,
              exitSpot: spot,
              durationMinutes: oc.durationMinutes,
              openTime: oc.openTime,
              expiryTime: oc.expiryTime,
              settledTime: Date.now(),
              result,
              netPnlUsd,
              strategy: oc.strategy,
              confidence: oc.confidence,
              reasons: oc.reasons,
            });
            recordOutcomeStreaks(state, oc.symbol, result, config.martingaleMaxSteps);
            appendLog(
              state,
              "TRADE",
              `[${profile}] Settled (spot fallback) #${oc.contractId} ${oc.direction} ${oc.symbol}: ${result} (${netPnlUsd >= 0 ? "+" : ""}$${netPnlUsd.toFixed(2)})`
            );
          } else {
            stillOpen.push(oc);
          }
        }
      }
      return stillOpen;
    };

    state.derivDemoOpenContracts = await pollDerivList(
      state.derivDemoOpenContracts,
      state.derivDemoClosedTrades,
      config.derivDemoToken,
      "DERIV_DEMO"
    );
    state.derivRealOpenContracts = await pollDerivList(
      state.derivRealOpenContracts,
      state.derivRealClosedTrades,
      config.derivRealToken,
      "DERIV_REAL"
    );

    // Pocket Option settlement: match open contracts against the bridge's order book. The bridge
    // watches each order past expiry (check_win) and reports WON/LOST/DRAW with real profit.
    // Runs even if the user switched account modes with PO trades still open.
    if (state.poOpenContracts.length > 0) {
      try {
        const orders = await getPocketOptionOrders();
        const byOrderId = new Map(orders.map((o) => [String(o.orderId), o]));
        const stillOpen: BinaryOpenContract[] = [];
        const settleNow = Date.now();
        for (const oc of state.poOpenContracts) {
          const bridgeId = oc.id.replace(/^po_/, "");
          const order = byOrderId.get(bridgeId);
          const isOrphanedStale = !order && settleNow > oc.expiryTime + 120_000;
          const isUnsettledOffline =
            order && (order.status === "EXPIRED_OFFLINE" || order.status === "SETTLE_UNKNOWN");
          const isFinalOrder =
            order && (order.status === "WON" || order.status === "LOST" || order.status === "DRAW");

          if (!isFinalOrder && !isUnsettledOffline && !isOrphanedStale) {
            stillOpen.push(oc);
            continue;
          }

          if (isUnsettledOffline || isOrphanedStale) {
            state.poClosedTrades.unshift({
              id: oc.id,
              accountMode: "POCKET_OPTION",
              symbol: oc.symbol,
              timeframe: oc.timeframe,
              direction: oc.direction,
              stakeUsd: oc.stakeUsd,
              payoutPct: oc.payoutPct,
              entrySpot: oc.entrySpot,
              exitSpot: oc.currentSpot || oc.entrySpot,
              durationMinutes: oc.durationMinutes,
              openTime: oc.openTime,
              expiryTime: oc.expiryTime,
              settledTime: settleNow,
              result: "TIE",
              netPnlUsd: 0,
              strategy: oc.strategy,
              confidence: oc.confidence,
              reasons: oc.reasons,
              reconciled: false,
            });
            appendLog(
              state,
              "WARN",
              `[POCKET_OPTION] Cleared unverified expired contract #${bridgeId} (${order?.status || "BRIDGE_MISSING"})`
            );
            continue;
          }

          const profit = Number(order!.profit || 0);
          const result: BinaryClosedTrade["result"] =
            order!.status === "DRAW" || (order!.status !== "WON" && order!.status !== "LOST" && profit === 0)
              ? "TIE"
              : profit > 0
              ? "WIN"
              : "LOSS";
          const netPnlUsd = result === "WIN" ? profit : result === "LOSS" ? -Math.abs(oc.stakeUsd) : 0;
          state.poClosedTrades.unshift({
            id: oc.id,
            accountMode: "POCKET_OPTION",
            symbol: oc.symbol,
            timeframe: oc.timeframe,
            direction: oc.direction,
            stakeUsd: oc.stakeUsd,
            payoutPct: oc.payoutPct,
            entrySpot: oc.entrySpot,
            exitSpot: oc.currentSpot || oc.entrySpot,
            durationMinutes: oc.durationMinutes,
            openTime: oc.openTime,
            expiryTime: oc.expiryTime,
            settledTime: order!.closedAt ? Date.parse(order!.closedAt) || settleNow : settleNow,
            result,
            netPnlUsd,
            strategy: oc.strategy,
            confidence: oc.confidence,
            reasons: oc.reasons,
            reconciled: true,
          });
          recordOutcomeStreaks(state, oc.symbol, result, config.martingaleMaxSteps);
          appendLog(
            state,
            "TRADE",
            `[POCKET_OPTION] Settled #${bridgeId} ${oc.direction} ${oc.symbol}: ${result} (${netPnlUsd >= 0 ? "+" : ""}$${netPnlUsd.toFixed(2)})`
          );
          void notifyUserTradeEvent(
            config.telegramBotToken,
            config.telegramChatId,
            config.telegramEnabled,
            result === "WIN" ? "✅ <b>Pocket Option win</b>" : result === "LOSS" ? "❌ <b>Pocket Option loss</b>" : "➖ <b>Pocket Option tie</b>",
            [
              `${oc.direction} ${oc.symbol} · stake $${oc.stakeUsd.toFixed(2)}`,
              `Result: ${result} (${netPnlUsd >= 0 ? "+" : ""}$${netPnlUsd.toFixed(2)}) · ${oc.strategy}`,
            ]
          );
        }
        state.poOpenContracts = stillOpen;
      } catch (err: any) {
        logBinaryFailure("Pocket Option settlement poll", err);
        void notifyPocketOptionError(
          "Settlement Poll",
          err?.message || "Pocket Option settlement poll failed",
          config.telegramBotToken,
          config.telegramChatId
        );
      }
    }

    // AI Auto-Prune Check
    const activeClosed =
      config.accountMode === "DERIV_DEMO"
        ? state.derivDemoClosedTrades
        : config.accountMode === "DERIV_REAL"
        ? state.derivRealClosedTrades
        : config.accountMode === "POCKET_OPTION"
        ? state.poClosedTrades
        : localAcc.closedTrades;

    // Analyze Signal-Based S1-S3 Martingale recovery ONLY for recent LOSING trades
    // Waits for the next high-precision AI signal (CALL or PUT) on that pair
    let updatedLocalRecovery = false;
    for (const ct of activeClosed.slice(0, 25)) {
      if (ct.result !== "LOSS") continue;
      if (ct.mtgRecovery && ct.mtgRecovery.status !== "PENDING") continue;
      const tf = (ct.timeframe as BinaryTimeframe) || "1m";
      const cKey = `${ct.symbol}:${tf}`;
      const recoveryCandles =
        state.lastCandlesByKey[cKey] || state.lastCandlesByKey[`${ct.symbol}:1m`] || [];
      if (recoveryCandles.length >= 40) {
        const symCfg = config.symbolConfigs.find((s) => s.symbol === ct.symbol);
        const tfStrats = symCfg?.strategiesByTimeframe?.[tf] ?? symCfg?.enabledStrategies ?? ALL_STRAT_IDS;
        const allowedStrats = tfStrats.filter((s) => !config.disabledStrategies.includes(s));
        ct.mtgRecovery = analyzeLossMartingaleRecovery(
          ct,
          recoveryCandles,
          config.martingaleMultiplier,
          3,
          (slice) => {
            const sig = analyzeBinarySignal(slice, {
              enabledStrategies: allowedStrats.length > 0 ? allowedStrats : ALL_STRAT_IDS,
              executionMode: config.executionMode,
              minConfidence: config.minConfidence,
              timeframe: tf,
            });
            return {
              direction: sig.confidence >= config.minConfidence ? sig.direction : "NEUTRAL",
              confidence: sig.confidence,
              expiryCandles: sig.recommendedExpiryCandles,
            };
          }
        );
        if (config.accountMode === "LOCAL") updatedLocalRecovery = true;
      }
    }
    if (updatedLocalRecovery) {
      await saveLocalBinaryDemoAccount(localAcc);
    }

    if (config.autoPruneEnabled) {
      const now = Date.now();
      state.strategyPausedUntilByKey = state.strategyPausedUntilByKey || {};
      // Per-chart auto-prune ONLY (never disable a strategy globally across other charts)
      for (const sc of config.symbolConfigs) {
        for (const sId of ALL_STRAT_IDS) {
          const key = `${sc.symbol}:${sId}`;
          if ((state.strategyPausedUntilByKey[key] || 0) > now) continue;
          const recentForChartStrat = activeClosed
            .filter((t) => t.symbol === sc.symbol && t.strategy === sId)
            .slice(0, config.autoPruneWindow);
          if (recentForChartStrat.length >= config.autoPruneWindow) {
            const w = recentForChartStrat.filter((t) => t.result === "WIN").length;
            const wr = (w / recentForChartStrat.length) * 100;
            if (wr < config.autoPruneMinWinRate) {
              state.strategyPausedUntilByKey[key] = now + 3 * 60 * 60_000;
              appendLog(
                state,
                "WARN",
                `AI Auto-Prune paused ${sId} on ${sc.symbol} only for 3h: win rate ${wr.toFixed(1)}% (< ${config.autoPruneMinWinRate}%)`
              );
            }
          }
        }
      }
    }

    // A risk pause is temporary by design: it lifts by itself at the next UTC rollover so the bot
    // can never sit idle for days because it hit one good or bad day.
    if (state.riskHalt) {
      if (state.riskHalt.until <= Date.now()) {
        appendLog(state, "INFO", `Risk pause lifted (${state.riskHalt.reason}) — auto-trading resumed.`);
        state.riskHalt = null;
      } else if (config.autoTradeEnabled) {
        state.aiState = "COOLDOWN";
      }
    }

    // Auto-Trade Execution
    if (config.autoTradeEnabled && !state.riskHalt) {
      const openList =
        config.accountMode === "DERIV_DEMO"
          ? state.derivDemoOpenContracts
          : config.accountMode === "DERIV_REAL"
          ? state.derivRealOpenContracts
          : config.accountMode === "POCKET_OPTION"
          ? state.poOpenContracts
          : localAcc.openContracts;

      const bankroll = getEffectiveBankroll(config, localAcc.balance, isPoMode ? state.poBalance : undefined);
      const metrics = computeBinaryAccountMetrics(bankroll, bankroll, openList, activeClosed);

      // Track peak today's net PnL (UTC day) for Trailing Daily Profit Lock
      const todayKey = new Date().toISOString().slice(0, 10);
      if (state.peakTodayDate !== todayKey) {
        state.peakTodayDate = todayKey;
        state.peakTodayNetPnl = Math.max(0, metrics.todayNetPnl);
      } else if (metrics.todayNetPnl > (state.peakTodayNetPnl || 0)) {
        state.peakTodayNetPnl = metrics.todayNetPnl;
      }

      const stopLossUsd =
        config.dailyStopLossType === "PCT"
          ? (bankroll * config.dailyStopLossValue) / 100
          : config.dailyStopLossValue;
      const takeProfitUsd =
        config.dailyTakeProfitType === "PCT"
          ? (bankroll * config.dailyTakeProfitValue) / 100
          : config.dailyTakeProfitValue;
      const trailingLockHit =
        config.trailingProfitLockEnabled &&
        (state.peakTodayNetPnl || 0) >= config.trailingProfitTriggerUsd &&
        metrics.todayNetPnl <= ((state.peakTodayNetPnl || 0) * config.trailingProfitLockPct) / 100;

      // Daily limits pause for the rest of the UTC day, then lift automatically. They used to
      // switch auto-trading OFF permanently, which is why the bot would go silent for days after
      // a good or bad session until someone noticed and re-engaged it by hand.
      const nextUtcMidnight = (() => {
        const d = new Date();
        d.setUTCHours(24, 0, 0, 0);
        return d.getTime();
      })();

      if (metrics.todayNetPnl <= -Math.abs(stopLossUsd)) {
        if (!state.riskHalt) {
          state.riskHalt = {
            reason: `Daily stop-loss -$${stopLossUsd.toFixed(2)}`,
            until: nextUtcMidnight,
            hitAt: Date.now(),
            kind: "SL",
          };
          appendLog(
            state,
            "WARN",
            `Daily Stop-Loss (-$${stopLossUsd.toFixed(2)}) hit. New entries paused until 00:00 UTC (auto-resume).`
          );
          void notifyUserTradeEvent(
            config.telegramBotToken,
            config.telegramChatId,
            config.telegramEnabled,
            "🛑 <b>Risk halt · daily stop-loss</b>",
            [
              `Today's P&L: ${metrics.todayNetPnl >= 0 ? "+" : ""}$${metrics.todayNetPnl.toFixed(2)}`,
              `Limit: -$${stopLossUsd.toFixed(2)}`,
              "New entries paused until 00:00 UTC.",
            ]
          );
        }
      } else if (metrics.todayNetPnl >= Math.abs(takeProfitUsd)) {
        if (!state.riskHalt) {
          state.riskHalt = {
            reason: `Daily take-profit +$${takeProfitUsd.toFixed(2)}`,
            until: nextUtcMidnight,
            hitAt: Date.now(),
            kind: "TP",
          };
          appendLog(
            state,
            "INFO",
            `Daily Take-Profit (+$${takeProfitUsd.toFixed(2)}) reached. New entries paused until 00:00 UTC (auto-resume).`
          );
          void notifyUserTradeEvent(
            config.telegramBotToken,
            config.telegramChatId,
            config.telegramEnabled,
            "🎯 <b>Daily take-profit reached</b>",
            [
              `Today's P&L: +$${metrics.todayNetPnl.toFixed(2)}`,
              `Target: +$${takeProfitUsd.toFixed(2)}`,
              "New entries paused until 00:00 UTC.",
            ]
          );
        }
      } else if (trailingLockHit) {
        if (!state.riskHalt) {
          const lockedFloor = (((state.peakTodayNetPnl || 0) * config.trailingProfitLockPct) / 100).toFixed(2);
          state.riskHalt = {
            reason: `Trailing profit lock +$${lockedFloor}`,
            until: nextUtcMidnight,
            hitAt: Date.now(),
            kind: "TRAIL",
          };
          appendLog(
            state,
            "INFO",
            `Trailing Profit Lock at +$${metrics.todayNetPnl.toFixed(2)} (kept ${config.trailingProfitLockPct}% = +$${lockedFloor} of +$${(state.peakTodayNetPnl || 0).toFixed(2)} peak). New entries paused until 00:00 UTC.`
          );
        }
      } else {
        let newsEvents: EconomicEventItem[] = [];
        const newsRules: BinaryNewsRestrictions = normalizeNewsRestrictions(config.news, undefined);
        if (config.newsBlackoutEnabled && newsRules.enabled) {
          try {
            const cal = await fetchEconomicCalendar();
            newsEvents = cal.events || [];
          } catch (err) {
            logBinaryFailure("Economic calendar fetch (news blackout)", err);
          }
        }

        // A recovery step is paid for with a bigger stake, so it must earn its way in on a
        // stronger setup than a normal entry: minConfidence for the base trade, this higher
        // bar for every martingale step.
        const ladderConfidence = Math.max(
          config.minConfidence,
          config.martingaleMinConfidence ?? 86
        );
        const hasLadderStreak = config.martingaleEnabled
          ? config.martingaleScope === "PER_SYMBOL"
            ? Object.values(state.lossStreakBySymbol || {}).some((v) => (v || 0) > 0)
            : (state.lossStreakGlobal || 0) > 0
          : false;

        const bestOpp = radar.find((o) => {
          if (o.direction === "NEUTRAL") return false;
          if (!matchesTradeMarketScope(o.symbol, effectiveScope)) return false;
          if (!allowedTfSet.has(o.timeframe)) return false;
          if ((state.symbolPausedUntil?.[o.symbol] || 0) > Date.now()) return false;
          const oppSupport = getCachedDerivRiseFallSupport(o.symbol);
          if (
            oppSupport?.supported &&
            !isTimeframeTradableAtMinimum(o.timeframe, oppSupport.minMinutes)
          ) {
            return false;
          }
          const ladderStep =
            config.martingaleEnabled &&
            (config.martingaleScope === "PER_SYMBOL"
              ? state.lossStreakBySymbol[o.symbol] || 0
              : state.lossStreakGlobal || 0) > 0;
          if (o.confidence < (ladderStep ? ladderConfidence : config.minConfidence)) return false;
          if (openList.filter((c) => c.symbol === o.symbol).length >= config.maxTradesPerSymbol) return false;
          const symLosses = state.lossStreakBySymbol[o.symbol] || 0;
          const effectiveCooldown = symLosses >= 2 ? Math.max(config.cooldownSeconds, 300) : config.cooldownSeconds;
          if ((Date.now() - (state.lastTradeTimeBySymbol[o.symbol] || 0)) / 1000 < effectiveCooldown) return false;
          // Blocking rules: high impact ±15m, medium impact ±10m, low impact never (by default).
          if (config.newsBlackoutEnabled && newsRules.enabled) {
            const blackoutReason = isNewsBlackoutForSymbol(o.symbol, newsEvents, newsRules);
            if (blackoutReason) {
              if (!state.newsBlackoutReason || Date.now() - (state.newsBlackoutLoggedAt || 0) > 5 * 60 * 1000) {
                appendLog(state, "WARN", `News pause: ${blackoutReason} — skipping ${o.symbol}.`);
                state.newsBlackoutReason = blackoutReason;
                state.newsBlackoutLoggedAt = Date.now();
              }
              return false;
            }
          }
          return true;
        });

        if (bestOpp && openList.length < config.maxConcurrentTrades) {
          state.aiState = "ANALYZING_CONFLUENCE";
          const nextStake = computeNextStake(config, state, bestOpp.symbol, bankroll);
          const maxAllowedMinutes = Math.max(
            1,
            ...(config.allowedTimeframes || ["1m", "2m", "3m", "5m", "15m"]).map((tf) =>
              timeframeToMinutes(tf)
            )
          );
          const cappedDuration = Math.min(
            bestOpp.recommendedExpiryMinutes,
            maxAllowedMinutes,
            AUTO_TRADE_MAX_DURATION_MINUTES
          );
          await saveBinaryEngineState(state);
          const tradeRes = await executeBinaryTradeNow({
            direction: bestOpp.direction as "CALL" | "PUT",
            symbol: bestOpp.symbol,
            timeframe: bestOpp.timeframe,
            durationMinutes: cappedDuration,
            stakeUsd: nextStake,
            strategy: bestOpp.strategyUsed,
            confidence: bestOpp.confidence,
            reasons: bestOpp.reasons,
            isAuto: true,
          });

          const sigKey = `${bestOpp.symbol}:${bestOpp.timeframe}:${bestOpp.direction}:${bestOpp.strategyUsed}`;
          const isLadderEntry =
            config.martingaleEnabled &&
            (config.martingaleScope === "PER_SYMBOL"
              ? state.lossStreakBySymbol[bestOpp.symbol] || 0
              : state.lossStreakGlobal || 0) > 0;
          if (tradeRes.ok) {
            state.noTradeReason = null;
            appendLog(
              state,
              "AI",
              `${bestOpp.symbol} (${bestOpp.timeframe}) -> ${bestOpp.strategyUsed} -> Conf ${bestOpp.confidence}% -> ${bestOpp.direction} filled${
                isLadderEntry ? ` [martingale step, >=${ladderConfidence}% required]` : ""
              }`
            );
            state.lastSignalLogKey = sigKey;
            state.lastSignalLogAt = Date.now();
          } else {
            state.noTradeReason = `${bestOpp.symbol} ${bestOpp.direction} blocked: ${tradeRes.error || "order rejected"}`;
            state.noTradeLoggedAt = Date.now();
            // One stuck signal must not print the same "executing" line every 10 seconds.
            if (state.lastSignalLogKey !== sigKey || Date.now() - (state.lastSignalLogAt || 0) > 3 * 60_000) {
              state.lastSignalLogKey = sigKey;
              state.lastSignalLogAt = Date.now();
              appendLog(state, "WARN", `AI ${bestOpp.direction} ${bestOpp.symbol} not placed: ${tradeRes.error || "order rejected"}`);
            }
          }
          await saveBinaryEngineState(state);
          const activeKey = `${activeSym}:${activeTf}`;
          const activeCandles = getCachedActiveChartCandles(activeSym, activeTf);
          return {
            success: true,
            candles: activeCandles.length > 0 ? activeCandles : state.lastCandlesByKey[activeKey] || [],
            radar,
          };
        } else {
          // Explain why the bot is idle — "no trades" with no reason is what looks like a bug.
          const nonNeutral = radar.filter((o) => o.direction !== "NEUTRAL");
          const activeMinConf = hasLadderStreak ? ladderConfidence : config.minConfidence;
          const aboveConf = nonNeutral.filter((o) => o.confidence >= activeMinConf);
          const durationNote =
            durationBlockedCharts > 0
              ? ` · ${durationBlockedCharts} chart(s) skipped: ${durationBlockedSymbols
                  .slice(0, 3)
                  .join(", ")}${durationBlockedSymbols.length > 3 ? "…" : ""} need Deriv's minimum expiry`
              : "";
          const hoursNote =
            hoursBlockedCharts > 0
              ? ` · ${hoursBlockedCharts} chart(s) closed at Deriv: ${hoursBlockedSymbols
                  .slice(0, 3)
                  .join(", ")}${hoursBlockedSymbols.length > 3 ? "…" : ""}`
              : "";
          state.noTradeReason =
            (openList.length >= config.maxConcurrentTrades
              ? `Max concurrent trades reached (${openList.length}/${config.maxConcurrentTrades})`
              : nonNeutral.length === 0
              ? `No directional setup on ${chartTargets.length} charts`
              : aboveConf.length === 0
              ? `Best setup ${Math.max(0, ...nonNeutral.map((o) => o.confidence))}% is below your ${activeMinConf}% threshold${
                  hasLadderStreak ? " (raised for martingale recovery)" : ""
                }`
              : "Qualifying setups were blocked by cooldown, news or a paused market") +
            durationNote +
            hoursNote +
            (sessionBlockedCharts > 0
              ? ` · ${sessionBlockedCharts} forex chart(s) outside your chosen sessions`
              : "");

          if (Date.now() - (g.__lastScannerHeartbeatAt || 0) >= 5 * 60_000) {
            g.__lastScannerHeartbeatAt = Date.now();
            appendLog(
              state,
              "INFO",
              `Scanner heartbeat: ${chartTargets.length} charts scanned (scope=${effectiveScope}, mode=${config.executionMode}, minConf=${config.minConfidence}%), ${nonNeutral.length} signals (${aboveConf.length} >= minConf), open=${openList.length}/${config.maxConcurrentTrades} — ${state.noTradeReason}`
            );
          }
        }
      }
    }

    await saveBinaryEngineState(state);
    const activeKey = `${activeSym}:${activeTf}`;
    const activeCandles = getCachedActiveChartCandles(activeSym, activeTf);
    return {
      success: true,
      candles: activeCandles.length > 0 ? activeCandles : state.lastCandlesByKey[activeKey] || [],
      radar,
    };
  })().finally(() => {
    if (flights[tenant] === task) delete flights[tenant];
  });

  flights[tenant] = task;
  return task;
}

export function getActiveAccountView(
  config: BinaryBotConfig,
  state: BinaryEngineState,
  localAcc: Awaited<ReturnType<typeof getLocalBinaryDemoAccount>>
): {
  balance: number;
  rawDerivBalance: number;
  openContracts: BinaryOpenContract[];
  closedTrades: BinaryClosedTrade[];
  strategyAnalytics: StrategyPerformanceRow[];
} {
  const isDemo = config.accountMode === "DERIV_DEMO";
  const isReal = config.accountMode === "DERIV_REAL";
  const isPo = config.accountMode === "POCKET_OPTION";
  const openContracts = isDemo
    ? state.derivDemoOpenContracts
    : isReal
    ? state.derivRealOpenContracts
    : isPo
    ? state.poOpenContracts
    : localAcc.openContracts;
  const closedTrades = isDemo
    ? state.derivDemoClosedTrades
    : isReal
    ? state.derivRealClosedTrades
    : isPo
    ? state.poClosedTrades
    : localAcc.closedTrades;

  const rawDerivBalance = isDemo
    ? config.derivDemoAccountInfo?.balance ?? 0
    : isReal
    ? config.derivRealAccountInfo?.balance ?? 0
    : isPo
    ? state.poBalance ?? 0
    : localAcc.balance;

  const balance = getEffectiveBankroll(config, localAcc.balance, isPo ? state.poBalance : undefined);
  const strategyAnalytics = computeStrategyAnalytics(closedTrades, ALL_STRAT_IDS);

  return { balance, rawDerivBalance, openContracts, closedTrades, strategyAnalytics };
}

export function startBinaryBackgroundWorker(): void {
  if (g.__binaryBgWorkerStarted) return;
  g.__binaryBgWorkerStarted = true;
  // Clear any transient/false-positive symbol pauses from previous boot
  void runWithBinaryTenant(DEFAULT_TENANT, async () => {
    const st = await getBinaryEngineState();
    if (st.symbolPausedUntil && Object.keys(st.symbolPausedUntil).length > 0) {
      st.symbolPausedUntil = {};
      await saveBinaryEngineState(st);
    }
  }).catch(() => {});
  g.__binaryBgWorkerStats = {
    running: true,
    startedAt: Date.now(),
    lastRunAt: null,
    cyclesCount: 0,
    lastError: null,
  };

  const tickTenant = async (tenant: string) =>
    runWithBinaryTenant(tenant, async () => {
    try {
      const config = await getBinaryBotConfig();
      const state = await getBinaryEngineState();
      const localAcc = await getLocalBinaryDemoAccount();

      const hasOpen =
        localAcc.openContracts.length > 0 ||
        state.derivDemoOpenContracts.length > 0 ||
        state.derivRealOpenContracts.length > 0 ||
        state.poOpenContracts.length > 0;

      if (config.autoTradeEnabled || hasOpen) {
        await runBinaryEngineCycle();
      }

      // 15-Minute Auto-Calibration Cron: backtest active markets on 5,000 candles
      // and keep only winning strategies per chart & timeframe
      const now = Date.now();
      if (!g.__lastAutoCalibrateAt) g.__lastAutoCalibrateAt = now;
      if (
        tenant === DEFAULT_TENANT &&
        !g.__autoCalibrateInFlight &&
        now - g.__lastAutoCalibrateAt >= 15 * 60_000 &&
        config.symbolConfigs.length > 0
      ) {
        g.__lastAutoCalibrateAt = now;
        g.__autoCalibrateInFlight = true;
        void (async () => {
          try {
            await fetchDerivActiveSymbols(config.derivAppId, true);
            const { scope: cronScope } = getEffectiveTradeScope(config);
            const { calibrateSymbolMatrix, applyMatrixToBotConfig } = await import("./binaryMatrixDb");
            const targets = config.symbolConfigs
              .map((s) => s.symbol)
              .filter(
                (sym) =>
                  !isStructurallyNonBinarySymbol(sym) &&
                  matchesTradeMarketScope(sym, cronScope)
              )
              .slice(0, 40);
            const minWr = config.calibrationMinWinRate ?? 60;
            for (let i = 0; i < targets.length; i += 4) {
              const chunk = targets.slice(i, i + 4);
              await Promise.allSettled(
                chunk.map((sym) => calibrateSymbolMatrix(sym, 5000, minWr))
              );
            }
            if (targets.length > 0) {
              await applyMatrixToBotConfig(targets);
            }
          } catch {
            // non-fatal background cron
          } finally {
            g.__autoCalibrateInFlight = false;
          }
        })();
      }

    } catch (err: any) {
      if (g.__binaryBgWorkerStats) {
        g.__binaryBgWorkerStats.lastError = err?.message || "Worker cycle error";
      }
    }
  });

  const tick = async () => {
    try {
      const tenants = await listActiveBotTenants();
      await Promise.allSettled(tenants.map((tenant) => tickTenant(tenant)));
      if (g.__binaryBgWorkerStats) {
        g.__binaryBgWorkerStats.lastRunAt = Date.now();
        g.__binaryBgWorkerStats.cyclesCount += 1;
      }
    } catch (err: any) {
      if (g.__binaryBgWorkerStats) {
        g.__binaryBgWorkerStats.lastError = err?.message || "Worker cycle error";
      }
    }
  };

  setInterval(tick, 10000);
}
