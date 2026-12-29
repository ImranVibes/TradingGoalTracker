import { getSettingValue, setSettingValue, updateSettingValue } from "./db";
import { goldScopedKey, isGoldAdminId } from "./goldTenant";
import {
  DEFAULT_SCALP_SETTINGS,
  type ScalpSettingsConfig,
  type TradingStyleMode,
} from "./goldScalping";
import { evaluateEliteAlgo13Intraday, evaluateEliteAlgo13Scalp } from "./goldEliteAlgo13";
import { evaluateFisherM11 } from "./goldFisherM11";
import {
  applyDoubleTouchBarrierFrontRun,
  extractDoubleTouchHtfZones,
  goldTimeframeToSeconds,
  toGoldEpochSec,
} from "./goldStructureTp";
import { evaluateRoundSweepV12 } from "./goldRoundSweep";
import { evaluateJanuaryStrategy } from "./goldJanuaryStrategy";
import { evaluateOneMinShot } from "./goldOneMinShot";
import type { GoldCandle } from "./ctrader";
import type { GoldStrategyId, GoldTimeframe } from "./goldConstants";
import {
  getEffectiveStrategiesForTimeframe,
  JANUARY_STRATEGY_TIMEFRAMES,
  LEGACY_DEFAULT_STRATEGIES,
  RECOMMENDED_SWING_STRATEGIES,
  RETIRED_STRATEGIES,
  STRATEGY_SET_VERSION,
} from "./goldConstants";
export { getEffectiveStrategiesForTimeframe };
import { getWeekdayBiasConfidenceDelta, type WeekdayStat } from "./goldSeasonality";
import { computePreviousDayVolumeProfile, detectVolumeProfileSetup } from "./goldVolumeProfile";
import { computeBollingerSeries, computeRsiSeries } from "./goldIndicators";
import type { StoppedOutContext } from "./goldSmartAlgo";
import type { TradeForensicEntryEnv } from "./goldDemoAccount";
import { evaluateExtraStrategies } from "./goldStrategiesExtra";
import { evaluateProStrategies } from "./goldStrategiesPro";
import {
  calcKaufmanER,
  calcRealizedVolRatio,
  computeMetaQualityAdjustment,
  evaluateQuantStrategies,
} from "./goldStrategiesQuant";
export type { GoldStrategyId };

export type BotExecutionMode = "OFF" | "SEMI_AUTO" | "FULL_AUTO";
export type SignalFrequencyMode = "AGGRESSIVE" | "BALANCED" | "CONSERVATIVE";
export type MarketDirection = "BULLISH" | "BEARISH" | "NEUTRAL";
export type MarketCondition =
  | "STRONG_BULL_TREND"
  | "STRONG_BEAR_TREND"
  | "SIDEWAYS"
  | "CONSOLIDATION"
  | "BREAKOUT"
  | "HIGH_VOLATILITY"
  | "LOW_VOLATILITY";

export interface GoldPortalConfig {
  mode: BotExecutionMode;
  frequency: SignalFrequencyMode;
  timeframe: GoldTimeframe;
  enabledTimeframes?: GoldTimeframe[];
  enabledStrategies: GoldStrategyId[];
  strategiesByTimeframe?: Partial<Record<GoldTimeframe, GoldStrategyId[]>>;
  /** Require at least N confirming strategies on the same side before a signal can execute (default 1). */
  minConfirmingStrategies?: number;
  dynamicSizingEnabled?: boolean;
  postNewsCooldownEnabled?: boolean;
  partialTpEnabled?: boolean;
  dayOfWeekBiasEnabled?: boolean;
  smartWickReentryEnabled?: boolean;
  rollingAutoThrottleEnabled?: boolean;
  /** Automatically pause new entries for N hours after M consecutive losses. */
  lossStreakPauseEnabled?: boolean;
  lossStreakPauseAfter?: number;
  lossStreakPauseHours?: number;
  oppositeFlowEarlyExitEnabled?: boolean;
  progressiveTrailingEnabled?: boolean;
  riskPerTradePct: number;
  maxLots: number;
  skipIfMinLotExceedsRisk: boolean;
  defaultRrRatio: number;
  atrSlMultiplier: number;
  maxOpenPositions: number;
  maxDailyLossPct: number;
  dailyProfitTargetEnabled?: boolean;
  dailyProfitTargetUsd?: number;
  autoEquityLotScalingEnabled?: boolean;
  /** Balance step in USD per +0.01 lot when Auto Lot Growth is ON (scales UP and DOWN). */
  autoLotStepUsd?: number;
  /** Maximum lot size allowed when Auto Lot Growth is ON (capped 0.01..1.00). */
  autoLotMaxLots?: number;
  maxSpreadUsd: number;
  /** Total notional exposure cap in USD across all gold positions. */
  maxExposureUsd?: number;
  /** Max USD at risk between entry and stop for one trade. */
  maxRiskPerTradeUsd?: number;
  /** Flight recorder: adopt broker positions and drop ghosts after a restart. */
  reconcileBrokerState?: boolean;
  cooldownMinutes: number;
  autoBreakeven: boolean;
  autoTrailingStop: boolean;
  partialTp1Pct: number;
  partialTp2Pct: number;
  allowAsianSession: boolean;
  allowLondonSession: boolean;
  allowNySession: boolean;
  skipDeadChop?: boolean;
  strategySetVersion?: number;
  tradingStyle?: TradingStyleMode;
  autoSessionSwitch?: boolean;
  relaxHtfOnCleanStructure?: boolean;
  intradayMaxSlUsd?: number;
  scalpSettings?: ScalpSettingsConfig;
}

export interface GoldSignal {
  id: string;
  strategy: GoldStrategyId;
  strategyLabel: string;
  side: "BUY" | "SELL";
  timeframe: string;
  confidence: number; // 0..100
  confirmation: "CONFIRMED" | "DEVELOPING";
  entryPrice: number;
  stopLoss: number;
  takeProfit: number; // TP2 primary
  tp1: number;
  tp2: number;
  tp3: number;
  slDistance: number;
  tpDistance: number;
  rrRatio: number;
  suggestedLots: number;
  estimatedRiskUsd: number;
  marketDirection: MarketDirection;
  marketCondition: MarketCondition;
  reason: string;
  timestamp: number;
  status: "ACTIVE" | "EXECUTED" | "BLOCKED_RISK" | "CONFLICT_FILTERED" | "MONITOR_ONLY";
  blockReason?: string;
  style?: "INTRADAY" | "SCALPING";
}

export interface GoldAuditEntry {
  id: string;
  timestamp: number;
  type: "SIGNAL" | "ORDER" | "RISK_GUARD" | "SLTP_MANAGE" | "CONFLICT" | "INFO";
  message: string;
}

export interface LiveTradeJournalEntry {
  id: string;
  side: "BUY" | "SELL";
  entryTime: number;
  entryPrice: number;
  lots: number;
  strategy: string;
  entryReason: string;
  origSl?: number;
  origTp?: number;
  /** Broker position ticket once the fill is confirmed, and the client order id it came from. */
  ticket?: number;
  cid?: string;
  riskUsd?: number;
  marketCondition: string;
  newsState: string;
  entryEnv?: TradeForensicEntryEnv;
  mfeR?: number;
  maeR?: number;
}

export interface GoldEngineState {
  lastAutoOrderAt: number;
  lastSignalId?: string;
  signals: GoldSignal[];
  auditLog: GoldAuditEntry[];
  binancePartialTracker?: {
    side: "BUY" | "SELL";
    entryPrice: number;
    qty: number;
    tpOrdersCount: number;
  } | null;
  lastStoppedOutContext?: StoppedOutContext | null;
  lastClosedPosition?: {
    side: "BUY" | "SELL";
    entryPrice: number;
    exitPrice: number;
    closedAt: number;
    reason: string;
    strategy: string;
  } | null;
  lastLivePositions?: Array<{
    id: string;
    side: "BUY" | "SELL";
    entryPrice: number;
    stopLoss?: number;
    takeProfit?: number;
    strategy: string;
    entryTime?: number;
    mfeR?: number;
    maeR?: number;
  }>;
  liveStrategyTrades?: Array<{ strategy?: string; netPnl: number }>;
  liveTradeJournal?: LiveTradeJournalEntry[];
  liveTradeNotes?: Record<string, string>;
}

export interface MtfOverview {
  daily: MarketDirection;
  h4: MarketDirection;
  h1: MarketDirection;
  condition: MarketCondition;
  conditionLabel: string;
  adx: number;
  atr: number;
  rsi: number;
  vwap: number;
  pdh: number | null;
  pdl: number | null;
  session: string;
  sentimentLabel?: string;
  nearSupport?: number | null;
  nearResistance?: number | null;
}

export interface ConfluenceCheckItem {
  id: string;
  name: string;
  category: "Trend" | "Momentum" | "Liquidity" | "Orderflow" | "Regime" | "Timing";
  passedBuy: boolean;
  passedSell: boolean;
  currentValue: string;
  requirement: string;
  explanation: string;
}

export interface StrategyReadinessItem {
  id: GoldStrategyId;
  name: string;
  status: "ACTIVE" | "WAITING" | "PAUSED";
  detail: string;
}

export interface TradeReadinessReport {
  buyPassed: number;
  sellPassed: number;
  totalChecks: number;
  requiredCount: number;
  preferredSide: "BUY" | "SELL" | "WAIT";
  verdict: "READY TO TRADE" | "BUILDING SETUP" | "WAITING (Low Confluence)";
  checks: ConfluenceCheckItem[];
  strategyStatuses: StrategyReadinessItem[];
}

export const GOLD_CONFIG_KEY = "gold_portal_config_v1";
export const GOLD_STATE_KEY = "gold_portal_state_v1";

export { ALL_GOLD_STRATEGIES } from "./goldConstants";

// v16 default: the January Strategy pack. It trades ONLY in January (UTC month 0)
// on 5m/6m/7m/9m/11m/12m/13m (NR7+RND5, RND6 1:1.5, RND50 7m 1:2, RND9 1:2, Fisher11,
// Elite12, Donchian13). January lab 2010-2025 (HistData 1m, $200, 0.01 lot, MO=1):
// +$279 total, 11/16 Januaries green, ~99 trades/Jan, PF 1.08, worst min balance $144.
export const DEFAULT_GOLD_CONFIG: GoldPortalConfig = {
  mode: "SEMI_AUTO",
  frequency: "BALANCED",
  timeframe: "7m",
  enabledTimeframes: [...JANUARY_STRATEGY_TIMEFRAMES],
  dynamicSizingEnabled: true,
  postNewsCooldownEnabled: true,
  partialTpEnabled: false,
  enabledStrategies: ["JANUARY_STRATEGY"],
  strategiesByTimeframe: {
    "5m": ["JANUARY_STRATEGY"],
    "6m": ["JANUARY_STRATEGY"],
    "7m": ["JANUARY_STRATEGY"],
    "9m": ["JANUARY_STRATEGY"],
    "11m": ["JANUARY_STRATEGY"],
    "12m": ["JANUARY_STRATEGY"],
    "13m": ["JANUARY_STRATEGY"],
  },
  riskPerTradePct: 6.0,
  maxLots: 0.01,
  skipIfMinLotExceedsRisk: false,
  defaultRrRatio: 2.0,
  atrSlMultiplier: 1.5,
  maxOpenPositions: 1,
  maxDailyLossPct: 100.0,
  maxRiskPerTradeUsd: 8.0,
  dailyProfitTargetEnabled: false,
  dailyProfitTargetUsd: 70,
  autoEquityLotScalingEnabled: true,
  autoLotStepUsd: 400,
  autoLotMaxLots: 0.50,
  maxSpreadUsd: 0.75,
  cooldownMinutes: 3,
  autoBreakeven: false,
  autoTrailingStop: false,
  partialTp1Pct: 100,
  partialTp2Pct: 0,
  allowAsianSession: true,
  allowLondonSession: true,
  allowNySession: true,
  skipDeadChop: true,
  dayOfWeekBiasEnabled: false,
  smartWickReentryEnabled: false,
  rollingAutoThrottleEnabled: false,
  lossStreakPauseEnabled: false,
  lossStreakPauseAfter: 3,
  lossStreakPauseHours: 4,
  oppositeFlowEarlyExitEnabled: false,
  progressiveTrailingEnabled: false,
  strategySetVersion: STRATEGY_SET_VERSION,
  tradingStyle: "INTRADAY",
  autoSessionSwitch: false,
  relaxHtfOnCleanStructure: true,
  intradayMaxSlUsd: 8.0,
  scalpSettings: DEFAULT_SCALP_SETTINGS,
};

// One-time config migration. v4 replaces the untested default list with the strategies that
// survived the three-timeframe walk-forward (see RECOMMENDED_SWING_STRATEGIES) and drops the
// retired, consistently losing ones from saved custom lists. Everything else a user picked by
// hand is left alone.
export async function getGoldPortalConfig(userId?: string): Promise<GoldPortalConfig> {
  const key = goldScopedKey(GOLD_CONFIG_KEY, userId);
  const saved = await getSettingValue<Partial<GoldPortalConfig>>(key);
  const merged: GoldPortalConfig = {
    ...DEFAULT_GOLD_CONFIG,
    ...(saved || {}),
    scalpSettings: {
      ...DEFAULT_SCALP_SETTINGS,
      ...(saved?.scalpSettings || {}),
    },
  };
  const savedVersion = saved?.strategySetVersion ?? 1;
  const looksLikeLegacyDefault =
    savedVersion === 1 &&
    Array.isArray(merged.enabledStrategies) &&
    merged.enabledStrategies.length > 0 &&
    merged.enabledStrategies.every((id) => LEGACY_DEFAULT_STRATEGIES.includes(id));

  if (saved && savedVersion < STRATEGY_SET_VERSION) {
    if (savedVersion <= 3 || looksLikeLegacyDefault) {
      merged.enabledStrategies = [...RECOMMENDED_SWING_STRATEGIES];
      // 15m is the reference chart: the 5m edge is thinner and far costlier in spread,
      // and the 1h sample is too short to trade blind, so a migrated install watches 15m.
      merged.timeframe = "15m";
      merged.enabledTimeframes = Array.from(new Set<GoldTimeframe>([...(merged.enabledTimeframes || []), "15m"]));
      if (merged.strategiesByTimeframe) {
        const byTf: Partial<Record<"1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d", GoldStrategyId[]>> = {};
        for (const [tf, list] of Object.entries(merged.strategiesByTimeframe)) {
          if (!Array.isArray(list)) continue;
          const kept = list.filter((id) => RECOMMENDED_SWING_STRATEGIES.includes(id));
          if (kept.length > 0) byTf[tf as keyof typeof byTf] = kept;
        }
        merged.strategiesByTimeframe = byTf;
      }
    } else if (savedVersion < 12 && (!userId || isGoldAdminId(userId))) {
      merged.tradingStyle = "BOTH";
      merged.timeframe = "11m";
      merged.enabledStrategies = [...DEFAULT_GOLD_CONFIG.enabledStrategies];
      merged.enabledTimeframes = [...(DEFAULT_GOLD_CONFIG.enabledTimeframes || [])];
      merged.strategiesByTimeframe = { ...DEFAULT_GOLD_CONFIG.strategiesByTimeframe };
      merged.scalpSettings = { ...DEFAULT_SCALP_SETTINGS };
      merged.riskPerTradePct = 6.0;
      merged.maxLots = 0.01;
      merged.defaultRrRatio = 2.0;
      merged.atrSlMultiplier = 1.5;
      merged.maxOpenPositions = 1;
      merged.maxRiskPerTradeUsd = 8.0;
      merged.intradayMaxSlUsd = 8.0;
      merged.maxDailyLossPct = 100.0;
      merged.dailyProfitTargetEnabled = false;
      merged.lossStreakPauseEnabled = false;
      merged.postNewsCooldownEnabled = true;
      merged.autoBreakeven = false;
      merged.autoTrailingStop = false;
      merged.partialTpEnabled = false;
      merged.partialTp1Pct = 100;
      merged.partialTp2Pct = 0;
      merged.oppositeFlowEarlyExitEnabled = false;
      merged.progressiveTrailingEnabled = false;
    } else if (savedVersion < 13) {
      // Remove default daily profit/loss caps (keep both toggles available to re-enable later).
      merged.dailyProfitTargetEnabled = false;
      merged.maxDailyLossPct = 100.0;
    } else if (savedVersion < 14) {
      // Exact v12 backtest parity: disable un-backtested live overrides (keep toggles in UI).
      merged.dailyProfitTargetEnabled = false;
      merged.maxDailyLossPct = 100.0;
      merged.smartWickReentryEnabled = false;
      merged.rollingAutoThrottleEnabled = false;
      merged.dayOfWeekBiasEnabled = false;
      merged.autoEquityLotScalingEnabled = true;
      merged.autoLotStepUsd = 400;
    } else if (savedVersion < 15) {
      // Enable Auto Lot Growth: +0.01 lot per $400 equity (scales up and down).
      merged.autoEquityLotScalingEnabled = true;
      merged.autoLotStepUsd = 400;
    } else if (Array.isArray(merged.enabledStrategies)) {
      // A hand-picked list keeps its picks, minus the rules that lost money every sample.
      const kept = merged.enabledStrategies.filter((id) => !RETIRED_STRATEGIES.includes(id));
      const quantPack: GoldStrategyId[] =
        savedVersion < 6
          ? ["KALMAN_OU_REGIME", "SCORED_FVG_OB", "MTF_DONCHIAN_VOL", "SQUEEZE_KALMAN_BREAK"]
          : [];
      const nextList = Array.from(new Set<GoldStrategyId>([...kept, ...quantPack]));
      if (nextList.length > 0) merged.enabledStrategies = nextList;
    }
    if (savedVersion < 16 && (!userId || isGoldAdminId(userId))) {
      // v16: default to the January Strategy pack (trades only in January, UTC).
      merged.timeframe = DEFAULT_GOLD_CONFIG.timeframe;
      merged.enabledStrategies = [...DEFAULT_GOLD_CONFIG.enabledStrategies];
      merged.enabledTimeframes = [...JANUARY_STRATEGY_TIMEFRAMES];
      merged.strategiesByTimeframe = {
        "5m": ["JANUARY_STRATEGY"],
        "6m": ["JANUARY_STRATEGY"],
        "7m": ["JANUARY_STRATEGY"],
        "9m": ["JANUARY_STRATEGY"],
        "11m": ["JANUARY_STRATEGY"],
        "12m": ["JANUARY_STRATEGY"],
        "13m": ["JANUARY_STRATEGY"],
      };
      merged.tradingStyle = "INTRADAY";
      merged.cooldownMinutes = DEFAULT_GOLD_CONFIG.cooldownMinutes;
      merged.maxOpenPositions = DEFAULT_GOLD_CONFIG.maxOpenPositions;
      merged.defaultRrRatio = DEFAULT_GOLD_CONFIG.defaultRrRatio;
      merged.atrSlMultiplier = DEFAULT_GOLD_CONFIG.atrSlMultiplier;
      merged.maxRiskPerTradeUsd = DEFAULT_GOLD_CONFIG.maxRiskPerTradeUsd;
      merged.intradayMaxSlUsd = DEFAULT_GOLD_CONFIG.intradayMaxSlUsd;
      merged.partialTpEnabled = false;
      merged.partialTp1Pct = 100;
      merged.partialTp2Pct = 0;
      merged.autoBreakeven = false;
      merged.autoTrailingStop = false;
      merged.dailyProfitTargetEnabled = false;
      merged.maxDailyLossPct = 100.0;
      merged.autoEquityLotScalingEnabled = true;
      merged.autoLotStepUsd = 400;
      merged.lossStreakPauseEnabled = false;
      merged.smartWickReentryEnabled = false;
      merged.rollingAutoThrottleEnabled = false;
      merged.dayOfWeekBiasEnabled = false;
      merged.oppositeFlowEarlyExitEnabled = false;
      merged.progressiveTrailingEnabled = false;
      merged.skipDeadChop = true;
      merged.allowAsianSession = true;
      merged.allowLondonSession = true;
      merged.allowNySession = true;
    }
    merged.strategySetVersion = STRATEGY_SET_VERSION;
    await setSettingValue(key, merged);
  }

  return merged;
}

/**
 * Computes lot size dynamically from live equity when Auto Lot Growth is enabled.
 * Automatically scales UP as balance grows AND DOWN if balance drops, protecting small accounts.
 * Example with step=$500: $0-$999 -> 0.01 | $1,000-$1,499 -> 0.02 | $1,500-$1,999 -> 0.03.
 */
export function computeAutoScaledLots(
  equity: number,
  config: Pick<GoldPortalConfig, "autoLotStepUsd" | "autoLotMaxLots">
): number {
  const stepUsd = Math.max(100, Math.min(50000, Number(config.autoLotStepUsd) || 500));
  const capLots = Math.max(0.01, Math.min(1.0, Number(config.autoLotMaxLots) || 0.5));
  const safeEq = Number.isFinite(equity) && equity > 0 ? equity : 0;
  const rawLots = Math.floor(safeEq / stepUsd) * 0.01;
  return Number(Math.max(0.01, Math.min(capLots, rawLots)).toFixed(2));
}

export async function saveGoldPortalConfig(cfg: Partial<GoldPortalConfig>, userId?: string): Promise<GoldPortalConfig> {
  const current = await getGoldPortalConfig(userId);
  const merged: GoldPortalConfig = { ...current, ...cfg };
  if (cfg.autoLotStepUsd !== undefined) {
    merged.autoLotStepUsd = Math.max(100, Math.min(50000, Math.round(Number(cfg.autoLotStepUsd) || 500)));
  }
  if (cfg.autoLotMaxLots !== undefined) {
    merged.autoLotMaxLots = Number(Math.max(0.01, Math.min(1.0, Number(cfg.autoLotMaxLots) || 0.5)).toFixed(2));
  }
  await setSettingValue(goldScopedKey(GOLD_CONFIG_KEY, userId), merged);
  return merged;
}

export async function getGoldEngineState(userId?: string): Promise<GoldEngineState> {
  const saved = await getSettingValue<GoldEngineState>(goldScopedKey(GOLD_STATE_KEY, userId));
  return (
    saved || {
      lastAutoOrderAt: 0,
      signals: [],
      auditLog: [],
    }
  );
}

export async function saveGoldEngineState(state: GoldEngineState, userId?: string): Promise<void> {
  await setSettingValue(goldScopedKey(GOLD_STATE_KEY, userId), {
    ...state,
    signals: state.signals.slice(0, 40),
    auditLog: state.auditLog.slice(0, 60),
  });
}

export async function updateGoldEngineState(
  updater: (cur: GoldEngineState) => GoldEngineState,
  userId?: string
): Promise<GoldEngineState> {
  return updateSettingValue<GoldEngineState>(goldScopedKey(GOLD_STATE_KEY, userId), (cur) => {
    const base: GoldEngineState = cur || {
      lastAutoOrderAt: 0,
      signals: [],
      auditLog: [],
    };
    const next = updater(base);
    return {
      ...next,
      signals: (next.signals || []).slice(0, 40),
      auditLog: (next.auditLog || []).slice(0, 60),
    };
  });
}

// ============================================================================
// Technical Calculations
// ============================================================================
export function calcEMA(values: number[], period: number): number[] {
  const out: number[] = [];
  if (values.length === 0) return out;
  const k = 2 / (period + 1);
  let ema = values[0];
  out.push(ema);
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out.push(ema);
  }
  return out;
}

export function calcRSI(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  return Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
}

export function calcATR(candles: GoldCandle[], period = 14): number {
  if (candles.length < period + 1) return 2.5;
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    sum += tr;
  }
  return Number(Math.max(0.8, sum / period).toFixed(2));
}

export function calcADX(candles: GoldCandle[], period = 14): number {
  if (candles.length < period * 2) return 20;
  const slice = candles.slice(-(period * 2));
  let plusDmSum = 0;
  let minusDmSum = 0;
  let trSum = 0;
  for (let i = 1; i < slice.length; i++) {
    const up = slice[i].high - slice[i - 1].high;
    const down = slice[i - 1].low - slice[i].low;
    plusDmSum += up > down && up > 0 ? up : 0;
    minusDmSum += down > up && down > 0 ? down : 0;
    trSum += Math.max(
      slice[i].high - slice[i].low,
      Math.abs(slice[i].high - slice[i - 1].close),
      Math.abs(slice[i].low - slice[i - 1].close)
    );
  }
  if (trSum === 0) return 15;
  const plusDi = (plusDmSum / trSum) * 100;
  const minusDi = (minusDmSum / trSum) * 100;
  const denom = plusDi + minusDi;
  if (denom === 0) return 15;
  return Number(((Math.abs(plusDi - minusDi) / denom) * 100).toFixed(1));
}

export function calcBollinger(closes: number[], period = 20, mult = 2) {
  if (closes.length < period) {
    const last = closes[closes.length - 1] || 0;
    return { upper: last + 3, middle: last, lower: last - 3, percentB: 0.5, bandwidthPct: 0.5 };
  }
  const slice = closes.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / period;
  const std = Math.sqrt(variance);
  const upper = mean + mult * std;
  const lower = mean - mult * std;
  const last = closes[closes.length - 1];
  const bandWidth = upper - lower;
  const percentB = bandWidth > 0 ? (last - lower) / bandWidth : 0.5;
  const bandwidthPct = mean > 0 ? (bandWidth / mean) * 100 : 0.5;
  return { upper, middle: mean, lower, percentB, bandwidthPct };
}

export function calcSessionVWAP(candles: GoldCandle[]): number {
  if (candles.length === 0) return 0;
  const lastDay = new Date(candles[candles.length - 1].time * 1000).toISOString().slice(0, 10);
  const todayBars = candles.filter((c) => new Date(c.time * 1000).toISOString().slice(0, 10) === lastDay);
  const slice = todayBars.length >= 5 ? todayBars : candles.slice(-60);
  let pv = 0;
  let vol = 0;
  for (const c of slice) {
    const typical = (c.high + c.low + c.close) / 3;
    const v = Math.max(1, c.volume);
    pv += typical * v;
    vol += v;
  }
  return vol > 0 ? Number((pv / vol).toFixed(2)) : slice[slice.length - 1].close;
}

// ============================================================================
// Non-repainting signal helpers (swings only, never intra-bar state)
// Every series below is built strictly causally: value at bar i uses only
// bars <= i, and pivots are only confirmed after their right-hand confirm bar
// has CLOSED. A value printed for a closed bar can never change afterwards.
// ============================================================================
export interface ConfirmedPivot {
  index: number;
  price: number;
  time: number;
}

/** Swing pivots confirmed only after `right` bars have closed on both sides. */
export function findConfirmedPivots(
  candles: GoldCandle[],
  left: number,
  right: number
): { highs: ConfirmedPivot[]; lows: ConfirmedPivot[] } {
  const highs: ConfirmedPivot[] = [];
  const lows: ConfirmedPivot[] = [];
  if (candles.length < left + right + 1) return { highs, lows };
  for (let i = left; i < candles.length - right; i++) {
    const c = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (candles[j].high >= c.high) isHigh = false;
      if (candles[j].low <= c.low) isLow = false;
    }
    if (isHigh) highs.push({ index: i, price: c.high, time: c.time });
    if (isLow) lows.push({ index: i, price: c.low, time: c.time });
  }
  return { highs, lows };
}

/** ATR Supertrend series (bar i state uses only bars <= i). */
export function calcSupertrend(
  candles: GoldCandle[],
  period = 10,
  multiplier = 3
): { values: (number | null)[]; dirs: (1 | -1)[] } {
  const n = candles.length;
  const values: (number | null)[] = new Array(n).fill(null);
  const dirs: (1 | -1)[] = new Array(n).fill(1);
  if (n === 0) return { values, dirs };

  const atrs: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const c = candles[i];
    const prev = candles[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev));
    if (i < period) atrs[i] = tr;
    else if (i === period) {
      let sum = 0;
      for (let j = 1; j <= period; j++) {
        const cc = candles[j];
        const pp = candles[j - 1].close;
        sum += Math.max(cc.high - cc.low, Math.abs(cc.high - pp), Math.abs(cc.low - pp));
      }
      atrs[i] = sum / period;
    } else atrs[i] = (atrs[i - 1] * (period - 1) + tr) / period;
  }

  let finalUpper = 0;
  let finalLower = 0;
  let prevUpper = 0;
  let prevLower = 0;
  let dir: 1 | -1 = 1;
  for (let i = 0; i < n; i++) {
    const medium = (candles[i].high + candles[i].low) / 2;
    const upperBand = medium + multiplier * atrs[i];
    const lowerBand = medium - multiplier * atrs[i];
    if (i === 0) {
      finalUpper = upperBand;
      finalLower = lowerBand;
      prevUpper = finalUpper;
      prevLower = finalLower;
      dir = candles[i].close >= medium ? 1 : -1;
      values[i] = dir === 1 ? finalLower : finalUpper;
      dirs[i] = dir;
      continue;
    }
    finalUpper = upperBand < prevUpper || candles[i - 1].close > prevUpper ? upperBand : prevUpper;
    finalLower = lowerBand > prevLower || candles[i - 1].close < prevLower ? lowerBand : prevLower;
    if (dir === 1 && candles[i].close < finalLower) dir = -1;
    else if (dir === -1 && candles[i].close > finalUpper) dir = 1;
    values[i] = dir === 1 ? finalLower : finalUpper;
    dirs[i] = dir;
    prevUpper = finalUpper;
    prevLower = finalLower;
  }
  return { values, dirs };
}

/** Bollinger bandwidth series; value at bar i uses the last `period` closes up to i. */
export function calcBandwidthSeries(closes: number[], period = 20, mult = 2): number[] {
  const out: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) {
      out.push(0);
      continue;
    }
    const slice = closes.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const std = Math.sqrt(slice.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / period);
    out.push(mean > 0 ? ((2 * mult * std) / mean) * 100 : 0);
  }
  return out;
}

export function inferTrendDirection(candles: GoldCandle[]): MarketDirection {
  if (candles.length < 25) return "NEUTRAL";
  const closes = candles.map((c) => c.close);
  const ema9 = calcEMA(closes, 9);
  const ema21 = calcEMA(closes, 21);
  const ema50 = calcEMA(closes, Math.min(50, closes.length));
  const last = closes[closes.length - 1];
  const e9 = ema9[ema9.length - 1];
  const e21 = ema21[ema21.length - 1];
  const e50 = ema50[ema50.length - 1];
  if (last > e21 && e9 > e21 && e21 >= e50 * 0.999) return "BULLISH";
  if (last < e21 && e9 < e21 && e21 <= e50 * 1.001) return "BEARISH";
  return "NEUTRAL";
}

export function detectMarketCondition(candles: GoldCandle[], atr: number, adx: number, bbBandwidthPct: number): {
  condition: MarketCondition;
  label: string;
} {
  if (candles.length < 30) return { condition: "SIDEWAYS", label: "Sideways / Range" };
  const closes = candles.map((c) => c.close);
  const last = closes[closes.length - 1];
  const atrPct = (atr / Math.max(1, last)) * 100;
  const ema21 = calcEMA(closes, 21);
  const ema50 = calcEMA(closes, 50);
  const e21 = ema21[ema21.length - 1];
  const e50 = ema50[ema50.length - 1];

  if (bbBandwidthPct < 0.25 && adx < 20) {
    return { condition: "CONSOLIDATION", label: "Tight Consolidation" };
  }
  if (atrPct > 0.35) {
    return { condition: "HIGH_VOLATILITY", label: "High Volatility" };
  }
  if (adx >= 28 && last > e21 && e21 > e50) {
    return { condition: "STRONG_BULL_TREND", label: "Strong Bullish Trend" };
  }
  if (adx >= 28 && last < e21 && e21 < e50) {
    return { condition: "STRONG_BEAR_TREND", label: "Strong Bearish Trend" };
  }
  if (bbBandwidthPct > 0.55 && adx >= 22) {
    return { condition: "BREAKOUT", label: "Volatility Breakout" };
  }
  if (atrPct < 0.08) {
    return { condition: "LOW_VOLATILITY", label: "Low Volatility" };
  }
  return { condition: "SIDEWAYS", label: "Sideways / Range" };
}

export function getCurrentTradingSession(refTimeSec?: number): {
  session: "ASIAN" | "LONDON" | "NY_OVERLAP" | "NEW_YORK" | "OFF_HOURS";
  label: string;
} {
  const now = refTimeSec ? new Date(refTimeSec * 1000) : new Date();
  const dow = now.getUTCDay();
  const hourUtc = now.getUTCHours();
  if (dow === 6 || (dow === 0 && hourUtc < 23) || (dow === 5 && hourUtc >= 21)) {
    return { session: "OFF_HOURS", label: "Weekend (Gold Closed / Thin Liquidity)" };
  }
  if (hourUtc >= 12 && hourUtc < 16) return { session: "NY_OVERLAP", label: "London / NY Overlap" };
  if (hourUtc >= 7 && hourUtc < 12) return { session: "LONDON", label: "London Session" };
  if (hourUtc >= 16 && hourUtc < 21) return { session: "NEW_YORK", label: "New York Session" };
  if (hourUtc >= 0 && hourUtc < 7) return { session: "ASIAN", label: "Asian Session" };
  return { session: "OFF_HOURS", label: "Rollover / Low Liquidity" };
}

export function calculateRiskLotSize(params: {
  equity: number;
  riskPct: number;
  slDistanceUsd: number;
  maxLots: number;
}): { lots: number; estimatedRiskUsd: number; minLotRiskUsd: number } {
  const safeEquity = Math.max(10, params.equity);
  const targetRisk = safeEquity * (params.riskPct / 100);
  const slDist = Math.max(0.8, params.slDistanceUsd);
  const rawLots = targetRisk / (slDist * 100);
  const steppedLots = Math.floor(rawLots * 100) / 100;
  const lots = Math.max(0.01, Math.min(params.maxLots, steppedLots));
  return {
    lots,
    estimatedRiskUsd: Number((lots * slDist * 100).toFixed(2)),
    minLotRiskUsd: Number((0.01 * slDist * 100).toFixed(2)),
  };
}

// ============================================================================
// Non-Repainting Multi-Strategy Signal & Conflict Resolution Engine
// ============================================================================
export function analyzeGoldSignals(params: {
  candles: GoldCandle[];
  h1Candles?: GoldCandle[];
  h4Candles?: GoldCandle[];
  d1Candles?: GoldCandle[];
  macro?: { dxyChangePct?: number | null; us10yChangePct?: number | null };
  weekdayStats?: WeekdayStat[] | null;
  config: GoldPortalConfig;
  equity: number;
  currentPrice?: number;
}): {
  signals: GoldSignal[];
  candidates: GoldSignal[];
  conflictSummary: string | null;
  readiness?: TradeReadinessReport;
  overview: MtfOverview;
} {
  const { candles, config, equity } = params;
  const refSec = candles.length >= 2 ? candles[candles.length - 2].time : candles[candles.length - 1]?.time;
  const sessionInfo = getCurrentTradingSession(refSec);

  // Compute HTF directions
  const h1Dir = params.h1Candles && params.h1Candles.length >= 25 ? inferTrendDirection(params.h1Candles) : "NEUTRAL";
  const h4Dir = params.h4Candles && params.h4Candles.length >= 25 ? inferTrendDirection(params.h4Candles) : "NEUTRAL";
  const d1Dir = params.d1Candles && params.d1Candles.length >= 25 ? inferTrendDirection(params.d1Candles) : "NEUTRAL";

  if (candles.length < 55) {
    const p = params.currentPrice || candles[candles.length - 1]?.close || 2650;
    return {
      signals: [],
      candidates: [],
      conflictSummary: null,
      overview: {
        daily: d1Dir,
        h4: h4Dir,
        h1: h1Dir,
        condition: "SIDEWAYS",
        conditionLabel: "Sideways / Range",
        adx: 20,
        atr: 2.5,
        rsi: 50,
        vwap: p,
        pdh: null,
        pdl: null,
        session: sessionInfo.label,
      },
    };
  }

  // Use CONFIRMED closed candles (index length - 2) for non-repainting signals!
  const confirmedCandles = candles.slice(0, -1);
  const cLast = confirmedCandles[confirmedCandles.length - 1];
  const cPrev = confirmedCandles[confirmedCandles.length - 2];
  const cPrev2 = confirmedCandles[confirmedCandles.length - 3];
  // Signal logic is evaluated ONLY on the last CLOSED candle. Never use the
  // in-progress candle or a live tick here, otherwise an ACTIVE signal can
  // appear/disappear between candle closes (repainting).
  const evalPrice = cLast.close;

  const closes = confirmedCandles.map((c) => c.close);
  const ema9Arr = calcEMA(closes, 9);
  const ema21Arr = calcEMA(closes, 21);
  const ema50Arr = calcEMA(closes, 50);
  const ema200Arr = calcEMA(closes, Math.min(200, closes.length));
  const ema9 = ema9Arr[ema9Arr.length - 1];
  const ema21 = ema21Arr[ema21Arr.length - 1];
  const ema50 = ema50Arr[ema50Arr.length - 1];
  const ema200 = ema200Arr[ema200Arr.length - 1];

  const rsi = calcRSI(closes, 14);
  const atr = calcATR(confirmedCandles, 14);
  const adx = calcADX(confirmedCandles, 14);
  const bb = calcBollinger(closes, 20, 2);
  const vwap = calcSessionVWAP(confirmedCandles);
  const { condition, label: conditionLabel } = detectMarketCondition(confirmedCandles, atr, adx, bb.bandwidthPct);

  // Previous Day High & Low from confirmed candles
  const todayStr = new Date(cLast.time * 1000).toISOString().slice(0, 10);
  const prevDayBars = confirmedCandles.filter((c) => new Date(c.time * 1000).toISOString().slice(0, 10) < todayStr);
  let pdh: number | null = null;
  let pdl: number | null = null;
  if (prevDayBars.length > 0) {
    const prevDate = new Date(prevDayBars[prevDayBars.length - 1].time * 1000).toISOString().slice(0, 10);
    const daySlice = prevDayBars.filter((c) => new Date(c.time * 1000).toISOString().slice(0, 10) === prevDate);
    if (daySlice.length > 0) {
      pdh = Math.max(...daySlice.map((x) => x.high));
      pdl = Math.min(...daySlice.map((x) => x.low));
    }
  }

  // MACD on confirmed closes
  const ema12 = calcEMA(closes, 12);
  const ema26 = calcEMA(closes, 26);
  const macdSeries = closes.map((_, i) => ema12[i] - ema26[i]);
  const macdSig = calcEMA(macdSeries, 9);
  const macdHist = macdSeries[macdSeries.length - 1] - macdSig[macdSig.length - 1];
  const macdHistPrev = macdSeries[macdSeries.length - 2] - macdSig[macdSig.length - 2];

  // Orderflow Delta Proxy & Volume Surge on confirmed bars
  const avgVol = confirmedCandles.slice(-21, -1).reduce((s, c) => s + c.volume, 0) / 20;
  const volRatio = avgVol > 0 ? cLast.volume / avgVol : 1;
  const barRange = Math.max(0.05, cLast.high - cLast.low);
  const buyPressure = (cLast.close - cLast.low) / barRange; // >0.65 bullish orderflow
  const sellPressure = (cLast.high - cLast.close) / barRange; // >0.65 bearish orderflow
  const bodySize = Math.abs(cLast.close - cLast.open);
  const prevRange = Math.max(0.05, cPrev.high - cPrev.low);
  const prevLowerWick = Math.min(cPrev.open, cPrev.close) - cPrev.low;
  const prevUpperWick = cPrev.high - Math.max(cPrev.open, cPrev.close);

  // Dynamic Structure-Aware SL & TP1/TP2/TP3
  const swingWindow = confirmedCandles.slice(-16);
  const recentSwingLow = Math.min(...swingWindow.map((c) => c.low));
  const recentSwingHigh = Math.max(...swingWindow.map((c) => c.high));

  const minConfidence =
    config.frequency === "AGGRESSIVE" ? 58 : config.frequency === "BALANCED" ? 65 : 75;
  const filterChop = config.skipDeadChop !== false;
  const adxEff = filterChop ? adx : Math.max(adx, 24);
  const minVolGate = filterChop ? 1.15 : 0.75;

  const htfScore =
    (h1Dir === "BULLISH" ? 1 : h1Dir === "BEARISH" ? -1 : 0) +
    (h4Dir === "BULLISH" ? 1 : h4Dir === "BEARISH" ? -1 : 0) +
    (d1Dir === "BULLISH" ? 1 : d1Dir === "BEARISH" ? -1 : 0);

  // Macro + Multi-Timeframe Sentiment & HTF Support/Resistance Location Intelligence
  const dxyChg = params.macro?.dxyChangePct ?? 0;
  const us10yChg = params.macro?.us10yChangePct ?? 0;
  const macroWeight =
    (dxyChg > 0.2 ? -0.75 : dxyChg < -0.2 ? 0.75 : 0) +
    (us10yChg > 0.5 ? -0.45 : us10yChg < -0.5 ? 0.45 : 0);
  const sentimentScore =
    (d1Dir === "BULLISH" ? 2.0 : d1Dir === "BEARISH" ? -2.0 : 0) +
    (h4Dir === "BULLISH" ? 1.5 : h4Dir === "BEARISH" ? -1.5 : 0) +
    (h1Dir === "BULLISH" ? 1.0 : h1Dir === "BEARISH" ? -1.0 : 0) +
    macroWeight;

  // Extract HTF Support & Resistance levels (combine BOTH 4H and 1H swings + PDH/PDL)
  const htfSupports: number[] = [];
  const htfResistances: number[] = [];
  if (pdl !== null) htfSupports.push(pdl);
  if (pdh !== null) htfResistances.push(pdh);
  const htfSources: GoldCandle[][] = [];
  if (params.h4Candles && params.h4Candles.length >= 12) htfSources.push(params.h4Candles.slice(-48));
  if (params.h1Candles && params.h1Candles.length >= 12) htfSources.push(params.h1Candles.slice(-72));
  if (htfSources.length === 0) htfSources.push(confirmedCandles.slice(-96));
  for (const htfSource of htfSources) {
    for (let idx = 1; idx < htfSource.length - 1; idx++) {
      if (htfSource[idx].low <= htfSource[idx - 1].low && htfSource[idx].low <= htfSource[idx + 1].low) {
        htfSupports.push(htfSource[idx].low);
      }
      if (htfSource[idx].high >= htfSource[idx - 1].high && htfSource[idx].high >= htfSource[idx + 1].high) {
        htfResistances.push(htfSource[idx].high);
      }
    }
  }
  const nearSupportList = htfSupports.filter((s) => s <= evalPrice + atr * 0.5);
  const nearResistList = htfResistances.filter((r) => r >= evalPrice - atr * 0.5);
  const nearSupport = nearSupportList.length > 0 ? Math.max(...nearSupportList) : null;
  const nearResistance = nearResistList.length > 0 ? Math.min(...nearResistList) : null;

  const zoneProx = Math.max(4.0, atr * 1.8);
  const atSupportZone = nearSupport !== null && evalPrice - nearSupport <= zoneProx;
  const atResistanceZone = nearResistance !== null && nearResistance - evalPrice <= zoneProx;

  const primaryHtfSource = htfSources[0];
  const htfHigh = Math.max(...primaryHtfSource.map((c) => c.high));
  const htfLow = Math.min(...primaryHtfSource.map((c) => c.low));
  const htfRangePos = htfHigh > htfLow ? (evalPrice - htfLow) / (htfHigh - htfLow) : 0.5;

  let sentimentLabel = "NEUTRAL";
  if (sentimentScore >= 1.0) {
    sentimentLabel = atResistanceZone
      ? "BULLISH (At HTF Resistance — Caution)"
      : atSupportZone || htfRangePos <= 0.35
      ? "BULLISH (Support/Discount — Buy Bias)"
      : "BULLISH";
  } else if (sentimentScore <= -1.0) {
    sentimentLabel = atSupportZone
      ? "BEARISH (At HTF Support — Reversal Watch)"
      : atResistanceZone || htfRangePos >= 0.65
      ? "BEARISH (Resistance/Premium — Sell Bias)"
      : "BEARISH";
  }

  // Daily Environment Context (Daily EMA50, Prior-Day Expansion, Avg Daily Range)
  let d1Ema50: number | null = null;
  let prevDayWasBigExpansion = false;
  let prevDayDir: "UP" | "DOWN" | null = null;
  if (params.d1Candles && params.d1Candles.length >= 25) {
    const d1Closes = params.d1Candles.map((c) => c.close);
    const d1EmaArr = calcEMA(d1Closes, Math.min(50, d1Closes.length));
    d1Ema50 = d1EmaArr[d1EmaArr.length - 1] ?? null;
    const prevDay = params.d1Candles[params.d1Candles.length - 2];
    if (prevDay) {
      prevDayDir = prevDay.close >= prevDay.open ? "UP" : "DOWN";
      const d1Slice = params.d1Candles.slice(-22, -2);
      if (d1Slice.length >= 10) {
        const avgD1Range = d1Slice.reduce((s, c) => s + Math.max(0, c.high - c.low), 0) / d1Slice.length;
        if (avgD1Range > 0 && prevDay.high - prevDay.low > avgD1Range * 1.5) {
          prevDayWasBigExpansion = true;
        }
      }
    }
  }

  const effectiveStrategies = getEffectiveStrategiesForTimeframe(config, config.timeframe);
  const closedCloses = confirmedCandles.map((c) => c.close);
  const er20 = calcKaufmanER(closedCloses, 20);
  const rvRatio = calcRealizedVolRatio(closedCloses, 20, 100);
  const recentTrSlice = confirmedCandles.slice(-21);
  let avgAtr20 = atr;
  if (recentTrSlice.length >= 2) {
    let trSum = 0;
    for (let i = 1; i < recentTrSlice.length; i++) {
      const cur = recentTrSlice[i];
      const prev = recentTrSlice[i - 1];
      trSum += Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
    }
    avgAtr20 = trSum / (recentTrSlice.length - 1);
  }
  const rawCandidates: GoldSignal[] = [];

  const addCandidate = (
    strategy: GoldStrategyId,
    strategyLabel: string,
    side: "BUY" | "SELL",
    baseConfidence: number,
    reason: string,
    isTrendStrategy: boolean,
    isMeanRevert: boolean,
    isLiquidityOrOrderflow = false,
    slMultOverride?: number,
    allowChop = false
  ) => {
    if (!effectiveStrategies.includes(strategy)) return;

    if (filterChop && !allowChop) {
      const candleDate = new Date(cLast.time * 1000);
      const candleDow = candleDate.getUTCDay();
      const candleHr = candleDate.getUTCHours();
      const candleMin = candleDate.getUTCMinutes();
      // 0. Skip weekend thin-liquidity crypto-gold hours (Sat, Sun < 23:00 UTC, Fri >= 21:00 UTC)
      if (candleDow === 6 || (candleDow === 0 && candleHr < 23) || (candleDow === 5 && candleHr >= 21)) return;
      // 1. Regime-separated chop/volume gate:
      // - Trend/breakout strategies need directional ADX (>= 17) & healthy volume (>= 0.92x).
      // - Mean-reversion & liquidity/FVG strategies intentionally trade ranges/sweeps, so they
      //   only require non-dead volume (>= 0.78x) and are not killed for low ADX.
      if (isTrendStrategy) {
        if (adxEff < 17 || volRatio < (filterChop ? 0.92 : 0.72)) {
          const volatilityExpansion =
            (strategy === "VOLATILITY_SQUEEZE" || strategy === "SQUEEZE_KALMAN_BREAK") &&
            volRatio >= 1.15 &&
            bodySize >= atr * 0.55 &&
            adx >= 14;
          if (!volatilityExpansion) return;
        }
      } else if (volRatio < (filterChop ? 0.78 : 0.65)) {
        return;
      }
      // 2. Skip low-liquidity Rollover (21:00-00:00 UTC)
      if (candleHr >= 21) return;
      // 3. Avoid weak 5m/1m NY Open stop-sweep window (12:00-13:30 UTC) unless high-conviction
      if (
        (config.timeframe === "5m" || config.timeframe === "1m") &&
        (candleHr === 12 || (candleHr === 13 && candleMin <= 30)) &&
        baseConfidence < 72 &&
        !(volRatio >= 1.25 && adxEff >= 20 && isLiquidityOrOrderflow)
      ) {
        return;
      }
      // 4. EMA 200 trend alignment (allow counter-trend for S/R mean-reversion/FVG/liquidity setups)
      const isCounterEma200 =
        (side === "BUY" && cLast.close < ema200) ||
        (side === "SELL" && cLast.close > ema200);
      if (isCounterEma200) {
        const validExtremeReversal =
          (isMeanRevert || strategy === "LIQUIDITY_FVG" || strategy === "SCORED_FVG_OB") &&
          volRatio >= 1.0 &&
          (((side === "BUY" && atSupportZone) || (side === "SELL" && atResistanceZone)) ||
            baseConfidence >= 74);
        if (!validExtremeReversal) return;
      }
    }

    // Orderflow & HTF Confluence Scoring (High-confluence priority!)
    let conf = baseConfidence;
    if (side === "BUY" && buyPressure >= 0.62 && volRatio >= 1.05) conf += 6;
    if (side === "SELL" && sellPressure >= 0.62 && volRatio >= 1.05) conf += 6;
    if (isLiquidityOrOrderflow) conf += 4;

    // Causal Meta-Labeling Quality Adjustment (regime fit, HTF, volatility health, volume, body)
    const metaQuality = computeMetaQualityAdjustment({
      side,
      isTrendStrategy,
      isMeanRevert,
      adx,
      atr,
      avgAtr20,
      er20,
      rvRatio,
      volRatio,
      buyPressure,
      sellPressure,
      candle: cLast,
      htfScore,
    });
    conf += metaQuality.confDelta;

    // Location-Aware Macro & HTF Sentiment Adjustment (prevents shorting into Support or buying into Resistance!)
    if (sentimentScore >= 1.0) {
      if (side === "BUY") {
        if (atSupportZone || htfRangePos <= 0.35) conf += 10;
        else if (atResistanceZone && htfRangePos >= 0.78) conf -= 10;
        else conf += 5;
      } else {
        if (atResistanceZone && sellPressure >= 0.65 && volRatio >= 1.15) conf += 6;
        else conf -= 10;
      }
    } else if (sentimentScore <= -1.0) {
      if (side === "SELL") {
        if (atResistanceZone || htfRangePos >= 0.65) conf += 10;
        else if (atSupportZone && htfRangePos <= 0.25) conf -= 14;
        else conf += 5;
      } else {
        if (atSupportZone && buyPressure >= 0.62 && volRatio >= 1.1) conf += 8;
        else conf -= 10;
      }
    } else {
      if (side === "BUY" && htfScore > 0) conf += htfScore * 3;
      if (side === "SELL" && htfScore < 0) conf += Math.abs(htfScore) * 3;
      if (side === "BUY" && htfScore < -1) conf -= 12;
      if (side === "SELL" && htfScore > 1) conf -= 12;
    }

    // Regime compatibility checks
    if (filterChop && isTrendStrategy && (condition === "SIDEWAYS" || condition === "CONSOLIDATION")) {
      conf -= 20;
    }
    if (isMeanRevert && ((condition === "STRONG_BULL_TREND" && side === "SELL") || (condition === "STRONG_BEAR_TREND" && side === "BUY"))) {
      conf -= 24;
    }

    let weekdayTag = "";
    if (config.dayOfWeekBiasEnabled !== false) {
      // Method 1: Daily EMA 50 Trend Regime Conditioning
      if (d1Ema50 !== null) {
        if (evalPrice > d1Ema50) {
          conf += side === "BUY" ? 5 : -6;
        } else {
          conf += side === "SELL" ? 5 : -6;
        }
      }
      // Method 2: PDH / PDL Exhaustion & Post-Expansion Guard
      if (prevDayWasBigExpansion && prevDayDir) {
        if ((prevDayDir === "UP" && side === "BUY") || (prevDayDir === "DOWN" && side === "SELL")) {
          conf -= 8;
        }
      }
      if (pdh !== null && side === "BUY" && evalPrice >= pdh - atr * 0.4 && evalPrice <= pdh + atr * 0.25 && !isMeanRevert) {
        conf -= 8;
      }
      if (pdl !== null && side === "SELL" && evalPrice <= pdl + atr * 0.4 && evalPrice >= pdl - atr * 0.25 && !isMeanRevert) {
        conf -= 8;
      }
      // Method 3: Macro DXY + US10Y Environment Confirmation
      if (dxyChg > 0.2 && us10yChg > 0.4) {
        conf += side === "SELL" ? 5 : -8;
      } else if (dxyChg < -0.2 && us10yChg < -0.4) {
        conf += side === "BUY" ? 5 : -8;
      }
      // Method 4: Weekday Seasonality Tie-Breaker (when >= 56% historical skew exists)
      if (params.weekdayStats && params.weekdayStats.length > 0) {
        const dow = new Date(cLast.time * 1000).getUTCDay();
        const dayStat = params.weekdayStats.find((w) => w.dayIndex === dow);
        const delta = getWeekdayBiasConfidenceDelta(dayStat, side);
        if (delta !== 0 && dayStat) {
          conf += delta;
          const domPct = dayStat.bias === "BULLISH" ? dayStat.upPct : dayStat.downPct;
          weekdayTag = ` • ${dayStat.dayName} ${dayStat.bias} (${domPct}%) ${delta > 0 ? `+${delta}` : delta}conf`;
        }
      }
    }

    const roundedConf = Math.max(40, Math.min(97, Math.round(conf)));
    const isMonitorOnly = roundedConf < minConfidence;
    if (roundedConf < 42) return;

    // Dynamic SL bounded by ATR & recent swing structure (never wider than 2.2x ATR)
    const atrSl = atr * (slMultOverride ?? config.atrSlMultiplier);
    const structDist =
      side === "BUY"
        ? Math.max(1.1, evalPrice - recentSwingLow + atr * 0.25)
        : Math.max(1.1, recentSwingHigh - evalPrice + atr * 0.25);
    const rawSlDist = Math.max(1.3, Math.min(atr * 2.1, Math.max(atrSl, structDist * 0.85)));
    const hardSlCap = Math.max(2.0, Number(config.maxRiskPerTradeUsd) || 8.0);
    const slDistance = Number(Math.min(hardSlCap, rawSlDist).toFixed(2));

    // Setup-Adaptive & Structural Reaching-Zone TP Targeting (NOT fixed 1:2!)
    // Also detect multi-touch S/R clusters on the active chart so TP2 snaps to the nearest opposing S/R magnet
    // instead of blindly targeting $80-$100 through multiple support/resistance floors.
    const frontRun = Math.max(0.6, Math.min(1.5, atr * 0.35));
    const srWindow = candles.slice(-180);
    const srClusterLevels: number[] = [];
    if (srWindow.length >= 25) {
      const pivots: number[] = [];
      for (let idx = 4; idx < srWindow.length - 4; idx++) {
        const cur = srWindow[idx];
        const slice = srWindow.slice(idx - 4, idx + 5);
        if (slice.every((x) => x.high <= cur.high)) pivots.push(cur.high);
        if (slice.every((x) => x.low >= cur.low)) pivots.push(cur.low);
      }
      const clusters: { price: number; count: number }[] = [];
      const tol = Math.max(1.5, evalPrice * 0.0014);
      for (const p of pivots) {
        const match = clusters.find((cl) => Math.abs(cl.price - p) <= tol);
        if (match) {
          match.price = (match.price * match.count + p) / (match.count + 1);
          match.count += 1;
        } else {
          clusters.push({ price: p, count: 1 });
        }
      }
      for (const cl of clusters) {
        if (cl.count >= 2) srClusterLevels.push(cl.price);
      }
    }

    const rawTargets =
      side === "BUY"
        ? [...htfResistances, ...srClusterLevels.filter((l) => l > evalPrice), recentSwingHigh, ...(vwap > evalPrice ? [vwap] : [])]
            .map((lvl) => Number((lvl - frontRun - evalPrice).toFixed(2)))
            .filter((d) => d >= slDistance * 0.9 && d <= Math.min(45.0, slDistance * 5.0))
            .sort((a, b) => a - b)
        : [...htfSupports, ...srClusterLevels.filter((l) => l < evalPrice), recentSwingLow, ...(vwap < evalPrice ? [vwap] : [])]
            .map((lvl) => Number((evalPrice - (lvl + frontRun)).toFixed(2)))
            .filter((d) => d >= slDistance * 0.9 && d <= Math.min(45.0, slDistance * 5.0))
            .sort((a, b) => a - b);

    const isStrongAlignedTrend =
      (isTrendStrategy || condition === "BREAKOUT") &&
      ((side === "BUY" && (condition === "STRONG_BULL_TREND" || sentimentScore >= 1.0)) ||
        (side === "SELL" && (condition === "STRONG_BEAR_TREND" || sentimentScore <= -1.0)));

    let adaptiveRr = config.defaultRrRatio;
    if (isStrongAlignedTrend) {
      adaptiveRr = conf >= 84 ? 3.0 : 2.5;
    } else if (isMeanRevert || condition === "SIDEWAYS" || condition === "CONSOLIDATION") {
      adaptiveRr = Math.min(config.defaultRrRatio, 1.65);
    } else if (conf >= 82) {
      adaptiveRr = Math.max(config.defaultRrRatio, 2.25);
    }
    if (sessionInfo.session === "ASIAN") {
      adaptiveRr = Math.min(adaptiveRr, 1.85);
    }

    const tp1Zone = rawTargets.find((d) => d >= slDistance * 0.75 && d <= slDistance * 1.35);
    const tp2Zone = rawTargets.find((d) => d >= slDistance * 1.25 && d <= Math.min(35.0, slDistance * 3.5));
    const tp3Zone = rawTargets.find(
      (d) => d >= slDistance * 2.2 && d <= Math.min(55.0, slDistance * 4.5) && (!tp2Zone || d > tp2Zone + atr * 0.5)
    );

    // Cap TP2 at nearest opposing S/R magnet if one sits closer than the blind adaptive R:R target,
    // and enforce a hard $35 intraday TP2 / $55 TP3 ceiling so gold never waits for an $80-$100 move.
    const maxTp2Cap = Math.min(35.0, slDistance * 3.5);
    const rawTp2Dist = tp2Zone !== undefined ? Math.min(tp2Zone, slDistance * adaptiveRr) : slDistance * adaptiveRr;
    const tp1Dist = Number(Math.min(20.0, tp1Zone ?? slDistance * 0.85).toFixed(2));
    const tp2Dist = Number(Math.max(slDistance * 1.15, Math.min(maxTp2Cap, rawTp2Dist)).toFixed(2));
    const tp3Dist = Number(
      Math.min(55.0, tp3Zone ?? Math.max(tp2Dist * 1.4, slDistance * Math.min(4.2, adaptiveRr * 1.4))).toFixed(2)
    );

    const stopLoss = Number((side === "BUY" ? evalPrice - slDistance : evalPrice + slDistance).toFixed(2));
    const tp1 = Number((side === "BUY" ? evalPrice + tp1Dist : evalPrice - tp1Dist).toFixed(2));
    const tp2 = Number((side === "BUY" ? evalPrice + tp2Dist : evalPrice - tp2Dist).toFixed(2));
    const tp3 = Number((side === "BUY" ? evalPrice + tp3Dist : evalPrice - tp3Dist).toFixed(2));

    const tpSource = tp2Zone ? "HTF Liquidity Zone" : isStrongAlignedTrend ? "Trend Extension" : isMeanRevert ? "Range Mean-Revert" : "Adaptive R:R";
    const dynamicRr = Number((tp2Dist / slDistance).toFixed(2));
    const enrichedReason = `${reason}${weekdayTag} [TP2 ${dynamicRr}R @ $${tp2} via ${tpSource}]`;

    const sizing = calculateRiskLotSize({
      equity,
      riskPct: config.riskPerTradePct,
      slDistanceUsd: slDistance,
      maxLots: config.maxLots,
    });

    rawCandidates.push({
      id: `${strategy}_${side}_${cLast.time}`,
      strategy,
      strategyLabel,
      side,
      timeframe: config.timeframe,
      confidence: roundedConf,
      confirmation: "CONFIRMED",
      entryPrice: Number(evalPrice.toFixed(2)),
      stopLoss,
      takeProfit: tp2,
      tp1,
      tp2,
      tp3,
      slDistance,
      tpDistance: tp2Dist,
      rrRatio: dynamicRr,
      suggestedLots: sizing.lots,
      estimatedRiskUsd: sizing.estimatedRiskUsd,
      marketDirection: side === "BUY" ? (htfScore >= 0 ? "BULLISH" : "NEUTRAL") : htfScore <= 0 ? "BEARISH" : "NEUTRAL",
      marketCondition: condition,
      reason: enrichedReason,
      timestamp: cLast.time * 1000,
      status: isMonitorOnly ? "MONITOR_ONLY" : "ACTIVE",
      blockReason: isMonitorOnly
        ? `Monitor Only (${roundedConf}% < ${minConfidence}% high-accuracy execution threshold)`
        : undefined,
    });
  };

  // 0. Exact v12 Backtest-Parity Evaluators (no hidden extra filters, strict SL cap, exact RR)
  const maxSlCap = Math.max(2.0, config.maxRiskPerTradeUsd ?? 8.0);
  if (effectiveStrategies.includes("ROUND_NUMBER_SWEEP") && (config.timeframe === "6m" || config.timeframe === "9m")) {
    const rndSig = evaluateRoundSweepV12(confirmedCandles, config.timeframe, maxSlCap);
    if (rndSig) {
      const stopLoss = Number(
        (rndSig.side === "BUY" ? rndSig.entryPrice - rndSig.slDistance : rndSig.entryPrice + rndSig.slDistance).toFixed(2)
      );
      const takeProfit = Number(
        (rndSig.side === "BUY" ? rndSig.entryPrice + rndSig.tpDistance : rndSig.entryPrice - rndSig.tpDistance).toFixed(2)
      );
      const sizing = calculateRiskLotSize({
        equity,
        riskPct: config.riskPerTradePct,
        slDistanceUsd: rndSig.slDistance,
        maxLots: config.maxLots,
      });
      rawCandidates.push({
        id: `ROUND_NUMBER_SWEEP_${rndSig.side}_${cLast.time}`,
        strategy: "ROUND_NUMBER_SWEEP",
        strategyLabel: `Round Number ($25) Sweep (${config.timeframe})`,
        side: rndSig.side,
        timeframe: config.timeframe,
        confidence: 86,
        confirmation: "CONFIRMED",
        entryPrice: Number(rndSig.entryPrice.toFixed(2)),
        stopLoss,
        takeProfit,
        tp1: takeProfit,
        tp2: takeProfit,
        tp3: takeProfit,
        slDistance: rndSig.slDistance,
        tpDistance: rndSig.tpDistance,
        rrRatio: rndSig.rrRatio,
        suggestedLots: sizing.lots,
        estimatedRiskUsd: sizing.estimatedRiskUsd,
        marketDirection: rndSig.side === "BUY" ? "BULLISH" : "BEARISH",
        marketCondition: condition,
        reason: rndSig.reason,
        timestamp: cLast.time * 1000,
        status: "ACTIVE",
        style: "INTRADAY",
      });
    }
  }
  if (effectiveStrategies.includes("JANUARY_STRATEGY")) {
    // January-only parity pack: fires only when the closed candle is in January (UTC).
    const janSig = evaluateJanuaryStrategy(confirmedCandles, config.timeframe, maxSlCap);
    if (janSig) {
      const dir = janSig.side === "BUY" ? 1 : -1;
      const stopLoss = Number((janSig.entryPrice - dir * janSig.slDistance).toFixed(2));
      const tp1 = Number((janSig.entryPrice + dir * janSig.tp1Distance).toFixed(2));
      const takeProfit = Number((janSig.entryPrice + dir * janSig.tpDistance).toFixed(2));
      const sizing = calculateRiskLotSize({
        equity,
        riskPct: config.riskPerTradePct,
        slDistanceUsd: janSig.slDistance,
        maxLots: config.maxLots,
      });
      rawCandidates.push({
        id: `JANUARY_STRATEGY_${janSig.side}_${cLast.time}`,
        strategy: "JANUARY_STRATEGY",
        strategyLabel: `January Strategy (${config.timeframe} - Jan only)`,
        side: janSig.side,
        timeframe: config.timeframe,
        confidence: 88,
        confirmation: "CONFIRMED",
        entryPrice: Number(janSig.entryPrice.toFixed(2)),
        stopLoss,
        takeProfit,
        tp1,
        tp2: takeProfit,
        tp3: takeProfit,
        slDistance: janSig.slDistance,
        tpDistance: janSig.tpDistance,
        rrRatio: janSig.rrRatio,
        suggestedLots: sizing.lots,
        estimatedRiskUsd: sizing.estimatedRiskUsd,
        marketDirection: janSig.side === "BUY" ? "BULLISH" : "BEARISH",
        marketCondition: condition,
        reason: janSig.reason,
        timestamp: cLast.time * 1000,
        status: "ACTIVE",
        style: "INTRADAY",
      });
    }
  }
  if (effectiveStrategies.includes("SCALP_ELITE_ALGO_13")) {
    const eliteSig = evaluateEliteAlgo13Scalp(confirmedCandles, config.timeframe, maxSlCap);
    if (eliteSig) {
      const stopLoss = Number(
        (eliteSig.side === "BUY" ? eliteSig.entryPrice - eliteSig.slDistance : eliteSig.entryPrice + eliteSig.slDistance).toFixed(2)
      );
      const tp1 = Number(
        (eliteSig.side === "BUY" ? eliteSig.entryPrice + eliteSig.slDistance : eliteSig.entryPrice - eliteSig.slDistance).toFixed(2)
      );
      const tp2 = Number(
        (eliteSig.side === "BUY" ? eliteSig.entryPrice + eliteSig.tpDistance : eliteSig.entryPrice - eliteSig.tpDistance).toFixed(2)
      );
      const sizing = calculateRiskLotSize({
        equity,
        riskPct: config.riskPerTradePct,
        slDistanceUsd: eliteSig.slDistance,
        maxLots: config.maxLots,
      });
      rawCandidates.push({
        id: `SCALP_ELITE_ALGO_13_${eliteSig.side}_${cLast.time}`,
        strategy: "SCALP_ELITE_ALGO_13",
        strategyLabel: "Scalp: Elite Algo 13 NR (6-TF)",
        side: eliteSig.side,
        timeframe: config.timeframe,
        confidence: 85,
        confirmation: "CONFIRMED",
        entryPrice: Number(eliteSig.entryPrice.toFixed(2)),
        stopLoss,
        takeProfit: tp2,
        tp1,
        tp2,
        tp3: tp2,
        slDistance: eliteSig.slDistance,
        tpDistance: eliteSig.tpDistance,
        rrRatio: 2.0,
        suggestedLots: sizing.lots,
        estimatedRiskUsd: sizing.estimatedRiskUsd,
        marketDirection: eliteSig.side === "BUY" ? "BULLISH" : "BEARISH",
        marketCondition: condition,
        reason: eliteSig.reason,
        timestamp: cLast.time * 1000,
        status: "ACTIVE",
        style: "SCALPING",
      });
    }
  }
  if (effectiveStrategies.includes("ONE_MIN_SHOT") && config.timeframe === "1m") {
    const shotSig = evaluateOneMinShot(confirmedCandles, config.timeframe);
    if (shotSig) {
      const stopLoss = Number(
        (shotSig.side === "BUY" ? shotSig.entryPrice - shotSig.slDistance : shotSig.entryPrice + shotSig.slDistance).toFixed(2)
      );
      const takeProfit = Number(
        (shotSig.side === "BUY" ? shotSig.entryPrice + shotSig.tpDistance : shotSig.entryPrice - shotSig.tpDistance).toFixed(2)
      );
      const sizing = calculateRiskLotSize({
        equity,
        riskPct: config.riskPerTradePct,
        slDistanceUsd: shotSig.slDistance,
        maxLots: config.maxLots,
      });
      rawCandidates.push({
        id: `ONE_MIN_SHOT_${shotSig.side}_${cLast.time}`,
        strategy: "ONE_MIN_SHOT",
        strategyLabel: "1-Minute Shot (1m Intraday 3R)",
        side: shotSig.side,
        timeframe: config.timeframe,
        confidence: 86,
        confirmation: "CONFIRMED",
        entryPrice: Number(shotSig.entryPrice.toFixed(2)),
        stopLoss,
        takeProfit,
        tp1: takeProfit,
        tp2: takeProfit,
        tp3: takeProfit,
        slDistance: shotSig.slDistance,
        tpDistance: shotSig.tpDistance,
        rrRatio: shotSig.rrRatio,
        suggestedLots: sizing.lots,
        estimatedRiskUsd: sizing.estimatedRiskUsd,
        marketDirection: shotSig.side === "BUY" ? "BULLISH" : "BEARISH",
        marketCondition: condition,
        reason: shotSig.reason,
        timestamp: cLast.time * 1000,
        status: "ACTIVE",
        style: "INTRADAY",
      });
    }
  }
  if (effectiveStrategies.includes("FISHER_M11_11M")) {
    const fishSig = evaluateFisherM11(confirmedCandles, config.timeframe, maxSlCap);
    if (fishSig) {
      const stopLoss = Number(
        (fishSig.side === "BUY" ? fishSig.entryPrice - fishSig.slDistance : fishSig.entryPrice + fishSig.slDistance).toFixed(2)
      );
      const barriers = extractDoubleTouchHtfZones({
        side: fishSig.side,
        entryPrice: fishSig.entryPrice,
        atr,
        h1Candles: params.h1Candles,
        h4Candles: params.h4Candles,
        evalTimeSec: toGoldEpochSec(cLast.time) + goldTimeframeToSeconds(config.timeframe),
      });
      const tpPlan = applyDoubleTouchBarrierFrontRun({
        side: fishSig.side,
        entryPrice: fishSig.entryPrice,
        slDistance: fishSig.slDistance,
        rawTpDistance: fishSig.tpDistance,
        barrierDistances: barriers,
      });
      const adjTpDist = tpPlan.tpDistance;
      const adjRr = Number((adjTpDist / Math.max(0.01, fishSig.slDistance)).toFixed(2));
      const takeProfit = Number(
        (fishSig.side === "BUY" ? fishSig.entryPrice + adjTpDist : fishSig.entryPrice - adjTpDist).toFixed(2)
      );
      const tpNote = tpPlan.snapped
        ? ` | Front-ran HTF double swing ($${tpPlan.barrierPrice?.toFixed(2)} - $0.80)`
        : "";
      const sizing = calculateRiskLotSize({
        equity,
        riskPct: config.riskPerTradePct,
        slDistanceUsd: fishSig.slDistance,
        maxLots: config.maxLots,
      });
      rawCandidates.push({
        id: `FISHER_M11_11M_${fishSig.side}_${cLast.time}`,
        strategy: "FISHER_M11_11M",
        strategyLabel: "Fisher_m11 Transform (NR)",
        side: fishSig.side,
        timeframe: config.timeframe,
        confidence: 88,
        confirmation: "CONFIRMED",
        entryPrice: Number(fishSig.entryPrice.toFixed(2)),
        stopLoss,
        takeProfit,
        tp1: takeProfit,
        tp2: takeProfit,
        tp3: takeProfit,
        slDistance: fishSig.slDistance,
        tpDistance: adjTpDist,
        rrRatio: adjRr,
        suggestedLots: sizing.lots,
        estimatedRiskUsd: sizing.estimatedRiskUsd,
        marketDirection: fishSig.side === "BUY" ? "BULLISH" : "BEARISH",
        marketCondition: condition,
        reason: `${fishSig.reason}${tpNote}`,
        timestamp: cLast.time * 1000,
        status: "ACTIVE",
        style: "INTRADAY",
      });
    }
  }
  if (effectiveStrategies.includes("ELITE_ALGO_13_INTRADAY")) {
    const intraSig = evaluateEliteAlgo13Intraday(confirmedCandles, config.timeframe, maxSlCap);
    if (intraSig) {
      const stopLoss = Number(
        (intraSig.side === "BUY" ? intraSig.entryPrice - intraSig.slDistance : intraSig.entryPrice + intraSig.slDistance).toFixed(2)
      );
      const tp1 = Number(
        (intraSig.side === "BUY" ? intraSig.entryPrice + intraSig.slDistance : intraSig.entryPrice - intraSig.slDistance).toFixed(2)
      );
      const tp2 = Number(
        (intraSig.side === "BUY" ? intraSig.entryPrice + intraSig.tpDistance : intraSig.entryPrice - intraSig.tpDistance).toFixed(2)
      );
      const sizing = calculateRiskLotSize({
        equity,
        riskPct: config.riskPerTradePct,
        slDistanceUsd: intraSig.slDistance,
        maxLots: config.maxLots,
      });
      rawCandidates.push({
        id: `ELITE_ALGO_13_INTRADAY_${intraSig.side}_${cLast.time}`,
        strategy: "ELITE_ALGO_13_INTRADAY",
        strategyLabel: "Elite Algo 13 NR (Intraday 3R)",
        side: intraSig.side,
        timeframe: config.timeframe,
        confidence: 87,
        confirmation: "CONFIRMED",
        entryPrice: Number(intraSig.entryPrice.toFixed(2)),
        stopLoss,
        takeProfit: tp2,
        tp1,
        tp2,
        tp3: tp2,
        slDistance: intraSig.slDistance,
        tpDistance: intraSig.tpDistance,
        rrRatio: Number((intraSig.tpDistance / Math.max(0.01, intraSig.slDistance)).toFixed(2)),
        suggestedLots: sizing.lots,
        estimatedRiskUsd: sizing.estimatedRiskUsd,
        marketDirection: intraSig.side === "BUY" ? "BULLISH" : "BEARISH",
        marketCondition: condition,
        reason: intraSig.reason,
        timestamp: cLast.time * 1000,
        status: "ACTIVE",
        style: "INTRADAY",
      });
    }
  }

  // 1. Liquidity Sweep + FVG (High-conviction sweep + displacement + FVG + orderflow)
  const lookback20 = confirmedCandles.slice(-22, -2);
  const priorLow = Math.min(...lookback20.map((c) => c.low));
  const priorHigh = Math.max(...lookback20.map((c) => c.high));
  const hasBullFvg = cLast.low > cPrev2.high + 0.15 || (bodySize > atr * 0.9 && buyPressure >= 0.72);
  const hasBearFvg = cLast.high < cPrev2.low - 0.15 || (bodySize > atr * 0.9 && sellPressure >= 0.72);

  if (
    cPrev.low < priorLow &&
    cPrev.close >= priorLow - atr * 0.15 &&
    prevLowerWick >= prevRange * 0.35 &&
    cLast.close > cPrev.high &&
    hasBullFvg &&
    volRatio >= minVolGate &&
    buyPressure >= 0.65
  ) {
    addCandidate(
      "LIQUIDITY_FVG",
      "Liquidity Sweep + FVG",
      "BUY",
      74,
      `SSL sweep ($${priorLow.toFixed(2)}) + FVG displacement (${volRatio.toFixed(1)}x vol).`,
      false,
      false,
      true
    );
  } else if (
    cPrev.high > priorHigh &&
    cPrev.close <= priorHigh + atr * 0.15 &&
    prevUpperWick >= prevRange * 0.35 &&
    cLast.close < cPrev.low &&
    hasBearFvg &&
    volRatio >= minVolGate &&
    sellPressure >= 0.65
  ) {
    addCandidate(
      "LIQUIDITY_FVG",
      "Liquidity Sweep + FVG",
      "SELL",
      74,
      `BSL sweep ($${priorHigh.toFixed(2)}) + FVG displacement (${volRatio.toFixed(1)}x vol).`,
      false,
      false,
      true
    );
  }

  // 2. Session Open Expansion (London & NY Overlap expansion from Asian range)
  const barHourUtc = new Date(cLast.time * 1000).getUTCHours();
  if (barHourUtc >= 7 && barHourUtc < 16) {
    const asianBars = confirmedCandles.filter((c) => {
      const hr = new Date(c.time * 1000).getUTCHours();
      return new Date(c.time * 1000).toISOString().slice(0, 10) === todayStr && hr >= 0 && hr < 7;
    });
    if (asianBars.length >= 4) {
      const aHigh = Math.max(...asianBars.map((x) => x.high));
      const aLow = Math.min(...asianBars.map((x) => x.low));
      if (cLast.close > aHigh && cPrev.close <= aHigh && buyPressure >= 0.62) {
        addCandidate(
          "SESSION_TRADING",
          "Session Open Expansion",
          "BUY",
          75,
          `London/NY expansion breakout above Asian High ($${aHigh.toFixed(2)}).`,
          false,
          false,
          true
        );
      } else if (cLast.close < aLow && cPrev.close >= aLow && sellPressure >= 0.62) {
        addCandidate(
          "SESSION_TRADING",
          "Session Open Expansion",
          "SELL",
          75,
          `London/NY expansion breakdown below Asian Low ($${aLow.toFixed(2)}).`,
          false,
          false,
          true
        );
      }
    }
  }

  // 3. EMA 50/100 + 200 Trend Cross (5m/1H/4H optimized — skipped on 15m where crosses lag)
  const ema100Arr = calcEMA(closes, Math.min(100, closes.length));
  const ema100 = ema100Arr[ema100Arr.length - 1];
  const ema100Prev = ema100Arr[ema100Arr.length - 2];
  const ema50Prev = ema50Arr[ema50Arr.length - 2];
  if (config.timeframe !== "15m" && adxEff >= 22 && cLast.close > ema200 && ema50Prev <= ema100Prev && ema50 > ema100 && buyPressure >= 0.6) {
    addCandidate(
      "EMA_CROSS_200",
      "EMA 50/100 + 200 Trend Cross",
      "BUY",
      75,
      `EMA50 ($${ema50.toFixed(2)}) crossed above EMA100 above EMA200 ($${ema200.toFixed(2)}).`,
      true,
      false
    );
  } else if (config.timeframe !== "15m" && adxEff >= 22 && cLast.close < ema200 && ema50Prev >= ema100Prev && ema50 < ema100 && sellPressure >= 0.6) {
    addCandidate(
      "EMA_CROSS_200",
      "EMA 50/100 + 200 Trend Cross",
      "SELL",
      75,
      `EMA50 ($${ema50.toFixed(2)}) crossed below EMA100 below EMA200 ($${ema200.toFixed(2)}).`,
      true,
      false
    );
  }

  // 5. ICT Killzone + OTE / Liquidity Sweep Reversal (London 07-11 UTC + NY 13-16 UTC, skipping 12:00 NY Open whipsaw)
  const inIctKillzone = (barHourUtc >= 7 && barHourUtc <= 11) || (barHourUtc >= 13 && barHourUtc <= 16);
  if (inIctKillzone && adxEff >= 18 && adx <= 55 && volRatio >= minVolGate) {
    const dealWindow = confirmedCandles.slice(-72);
    const dealHigh = Math.max(...dealWindow.map((c) => c.high));
    const dealLow = Math.min(...dealWindow.map((c) => c.low));
    const dealRange = Math.max(2.0, dealHigh - dealLow);
    const fibPos = (cLast.close - dealLow) / dealRange;

    const bullSweepMss =
      cLast.low < cPrev.low &&
      cLast.close > cPrev.high &&
      cLast.close > cLast.open &&
      rsi <= 55;
    const bearSweepMss =
      cLast.high > cPrev.high &&
      cLast.close < cPrev.low &&
      cLast.close < cLast.open &&
      rsi >= 45;

    if (fibPos >= 0.10 && fibPos <= 0.42 && bullSweepMss) {
      addCandidate(
        "ICT_OTE_KILLZONE",
        "ICT Killzone + OTE / Discount",
        "BUY",
        78,
        `ICT Killzone Discount OTE (${(fibPos * 100).toFixed(0)}%) + Sell-Side Sweep & Bullish Displacement.`,
        false,
        false,
        true,
        2.0
      );
    } else if (fibPos >= 0.58 && fibPos <= 0.90 && bearSweepMss) {
      addCandidate(
        "ICT_OTE_KILLZONE",
        "ICT Killzone + OTE / Discount",
        "SELL",
        78,
        `ICT Killzone Premium OTE (${(fibPos * 100).toFixed(0)}%) + Buy-Side Sweep & Bearish Displacement.`,
        false,
        false,
        true,
        2.0
      );
    }
  }

  // 4. Asia 00-07 London Breakout (Works on both 5m & 15m during 07-14 UTC)
  if (barHourUtc >= 7 && barHourUtc < 14 && adxEff >= 18) {
    const asiaBars = confirmedCandles.filter((c) => {
      const hr = new Date(c.time * 1000).getUTCHours();
      return new Date(c.time * 1000).toISOString().slice(0, 10) === todayStr && hr >= 0 && hr < 7;
    });
    if (asiaBars.length >= 6) {
      const aHigh = Math.max(...asiaBars.map((x) => x.high));
      const aLow = Math.min(...asiaBars.map((x) => x.low));
      const asiaRange = aHigh - aLow;
      if (asiaRange <= atr * 5.0) {
        if (cLast.close > aHigh && cPrev.close <= aHigh && buyPressure >= 0.62) {
          addCandidate(
            "ASIAN_LONDON_BREAKOUT",
            "Asia 00-07 London Breakout",
            "BUY",
            76,
            `London open closed above 00-07 Asia High ($${aHigh.toFixed(2)}).`,
            false,
            false,
            true
          );
        } else if (cLast.close < aLow && cPrev.close >= aLow && sellPressure >= 0.62) {
          addCandidate(
            "ASIAN_LONDON_BREAKOUT",
            "Asia 00-07 London Breakout",
            "SELL",
            76,
            `London open closed below 00-07 Asia Low ($${aLow.toFixed(2)}).`,
            false,
            false,
            true
          );
        }
      }
    }
  }

  // 6. CVD + Price Divergence (15m/1H/4H optimized — Price HH/LL vs CVD LH/HL + BB + EMA200 + Orderflow)
  if (config.timeframe !== "5m" && config.timeframe !== "1m" && adxEff >= 16 && confirmedCandles.length >= 45) {
    const cvdWin = confirmedCandles.slice(-60);
    const cvdArr: number[] = [];
    let cvdSum = 0;
    for (const c of cvdWin) {
      const r = Math.max(0.01, c.high - c.low);
      cvdSum += (c.volume || 1) * ((2 * c.close - c.high - c.low) / r);
      cvdArr.push(cvdSum);
    }
    const recStart = Math.max(10, cvdWin.length - 8);
    const priStart = Math.max(0, recStart - 24);
    const priorBars = cvdWin.slice(priStart, recStart);
    const recentBars = cvdWin.slice(recStart);
    const priorCvd = cvdArr.slice(priStart, recStart);
    const recentCvd = cvdArr.slice(recStart);

    if (priorBars.length >= 6 && recentBars.length >= 3) {
      const priorHigh = Math.max(...priorBars.map((c) => c.high));
      const recentHigh = Math.max(...recentBars.map((c) => c.high));
      const priorCvdHigh = Math.max(...priorCvd);
      const recentCvdHigh = Math.max(...recentCvd);

      const priorLow = Math.min(...priorBars.map((c) => c.low));
      const recentLow = Math.min(...recentBars.map((c) => c.low));
      const priorCvdLow = Math.min(...priorCvd);
      const recentCvdLow = Math.min(...recentCvd);

      const bearCvdDiv =
        recentHigh > priorHigh &&
        recentCvdHigh < priorCvdHigh &&
        rsi >= 55 &&
        bb.percentB >= 0.65 &&
        cLast.close < ema200 &&
        cLast.close < cLast.open &&
        sellPressure >= 0.58;

      const bullCvdDiv =
        recentLow < priorLow &&
        recentCvdLow > priorCvdLow &&
        rsi <= 45 &&
        bb.percentB <= 0.35 &&
        cLast.close > ema200 &&
        cLast.close > cLast.open &&
        buyPressure >= 0.58;

      if (bullCvdDiv) {
        addCandidate(
          "CVD_DIVERGENCE",
          "CVD + Price Divergence",
          "BUY",
          76,
          `Bullish CVD Divergence (Price LL $${recentLow.toFixed(1)} vs higher CVD) + BB (${(bb.percentB * 100).toFixed(0)}%) + EMA200 support.`,
          false,
          false,
          true,
          1.8
        );
      } else if (bearCvdDiv) {
        addCandidate(
          "CVD_DIVERGENCE",
          "CVD + Price Divergence",
          "SELL",
          76,
          `Bearish CVD Divergence (Price HH $${recentHigh.toFixed(1)} vs lower CVD) + BB (${(bb.percentB * 100).toFixed(0)}%) + EMA200 resistance.`,
          false,
          false,
          true,
          1.8
        );
      }
    }
  }

  // 7. 24h Trend Pullback (EMA21 / VWAP + EMA200 + Orderflow — works across Asian, London, and NY)
  if (adxEff >= 22) {
    if (
      cLast.close > ema200 &&
      ema21 > ema50 &&
      cPrev.low <= ema21 + atr * 0.25 &&
      cLast.close > cPrev.high &&
      cLast.close > vwap &&
      buyPressure >= 0.65 &&
      volRatio >= minVolGate &&
      rsi >= 45 &&
      rsi <= 65
    ) {
      addCandidate(
        "TREND_PULLBACK",
        "24h Trend Pullback (EMA21/VWAP)",
        "BUY",
        74,
        `Bullish EMA21 ($${ema21.toFixed(2)}) pullback above EMA200 & VWAP with ${(buyPressure * 100).toFixed(0)}% buy orderflow.`,
        true,
        false,
        true,
        1.6
      );
    } else if (
      cLast.close < ema200 &&
      ema21 < ema50 &&
      cPrev.high >= ema21 - atr * 0.25 &&
      cLast.close < cPrev.low &&
      cLast.close < vwap &&
      sellPressure >= 0.65 &&
      volRatio >= minVolGate &&
      rsi >= 35 &&
      rsi <= 55
    ) {
      addCandidate(
        "TREND_PULLBACK",
        "24h Trend Pullback (EMA21/VWAP)",
        "SELL",
        74,
        `Bearish EMA21 ($${ema21.toFixed(2)}) pullback below EMA200 & VWAP with ${(sellPressure * 100).toFixed(0)}% sell orderflow.`,
        true,
        false,
        true,
        1.6
      );
    }
  }

  // 8. MACD + EMA 50/200 Impulse (5m & 15m verified: MACD histogram zero-flip + EMA50/200 + ADX >= 20 + Volume)
  if (adxEff >= 20 && volRatio >= minVolGate && macdSeries.length >= 30) {
    const macdSigArr = calcEMA(macdSeries, 9);
    const hNow = macdSeries[macdSeries.length - 1] - macdSigArr[macdSigArr.length - 1];
    const hPrev = macdSeries[macdSeries.length - 2] - macdSigArr[macdSigArr.length - 2];

    if (hPrev <= 0 && hNow > 0 && cLast.close > ema50 && cLast.close > ema200 && buyPressure >= 0.6) {
      addCandidate(
        "MACD_IMPULSE",
        "MACD + EMA 50/200 Impulse",
        "BUY",
        75,
        `MACD histogram flipped bullish above EMA50 ($${ema50.toFixed(1)}) & EMA200 ($${ema200.toFixed(1)}) with ${volRatio.toFixed(1)}x vol.`,
        true,
        false,
        true,
        1.8
      );
    } else if (hPrev >= 0 && hNow < 0 && cLast.close < ema50 && cLast.close < ema200 && sellPressure >= 0.6) {
      addCandidate(
        "MACD_IMPULSE",
        "MACD + EMA 50/200 Impulse",
        "SELL",
        75,
        `MACD histogram flipped bearish below EMA50 ($${ema50.toFixed(1)}) & EMA200 ($${ema200.toFixed(1)}) with ${volRatio.toFixed(1)}x vol.`,
        true,
        false,
        true,
        1.8
      );
    }
  }

  // 9. Volume Profile Blueprint (Previous Session 60-row / 70% VA: POC Bounce, VA Reversal, VA Breakout + BOS)
  const vpProfile =
    config.timeframe !== "1d"
      ? computePreviousDayVolumeProfile(confirmedCandles, todayStr, { rowSize: 60, valueAreaPct: 0.7 })
      : null;
  if (vpProfile && volRatio >= minVolGate) {
    const vpMatch = detectVolumeProfileSetup({
      confirmedCandles,
      todayDateStr: todayStr,
      profile: vpProfile,
      atr,
    });
    if (vpMatch) {
      addCandidate(
        "VOLUME_PROFILE",
        "Volume Profile (POC / VAH / VAL)",
        vpMatch.side,
        vpMatch.confidence,
        vpMatch.reason,
        !vpMatch.isMeanRevert,
        vpMatch.isMeanRevert,
        true
      );
    }
  }

  // 10. Donchian 20 Swing Breakout — first closed-candle break of the prior
  // 20-bar extreme, aligned with the institutional EMA200 trend. Non-repaint.
  if (confirmedCandles.length >= 35) {
    const dWin = confirmedCandles.slice(-21, -1);
    const dHigh = Math.max(...dWin.map((c) => c.high));
    const dLow = Math.min(...dWin.map((c) => c.low));
    // Channel at cPrev-1: used only to prove cPrev had not already broken out,
    // so this is the first closed-candle break, not a continuation re-trigger.
    const dHighBefore = Math.max(...confirmedCandles.slice(-22, -2).map((c) => c.high));
    const dLowBefore = Math.min(...confirmedCandles.slice(-22, -2).map((c) => c.low));
    const bullFirstBreak =
      cPrev.close <= dHighBefore &&
      cLast.close > dHigh + atr * 0.1 &&
      cLast.close - dHigh <= atr * 1.4;
    const bearFirstBreak =
      cPrev.close >= dLowBefore &&
      cLast.close < dLow - atr * 0.1 &&
      dLow - cLast.close <= atr * 1.4;

    if (bullFirstBreak && cLast.close > ema200 && adxEff >= 24 && volRatio >= 1.3 && buyPressure >= 0.65 && rsi <= 74) {
      addCandidate(
        "DONCHIAN_BREAKOUT",
        "Donchian 20 Swing Breakout",
        "BUY",
        76,
        "Donchian 20 high ($" + dHigh.toFixed(2) + ") broken on the close with " + volRatio.toFixed(1) + "x volume and ADX " + adx.toFixed(0) + ".",
        true,
        false,
        true,
        1.6
      );
    } else if (
      bearFirstBreak &&
      cLast.close < ema200 &&
      adxEff >= 24 &&
      volRatio >= 1.3 &&
      sellPressure >= 0.65 &&
      rsi >= 26
    ) {
      addCandidate(
        "DONCHIAN_BREAKOUT",
        "Donchian 20 Swing Breakout",
        "SELL",
        76,
        "Donchian 20 low ($" + dLow.toFixed(2) + ") broken on the close with " + volRatio.toFixed(1) + "x volume and ADX " + adx.toFixed(0) + ".",
        true,
        false,
        true,
        1.6
      );
    }
  }

  // 11. Market Structure BOS / CHoCH — confirmed swing pivots only, so the
  // structure break cannot repaint. Requires a higher-low / lower-high.
  const structurePivots = findConfirmedPivots(confirmedCandles, 2, 2);
  if (structurePivots.highs.length >= 2 && structurePivots.lows.length >= 2) {
    const lastPivotHigh = structurePivots.highs[structurePivots.highs.length - 1];
    const prevPivotHigh = structurePivots.highs[structurePivots.highs.length - 2];
    const lastPivotLow = structurePivots.lows[structurePivots.lows.length - 1];
    const prevPivotLow = structurePivots.lows[structurePivots.lows.length - 2];
    // A pivot 60+ bars old is no longer "market structure" - it is history.
    const freshHigh = confirmedCandles.length - lastPivotHigh.index >= 3 && confirmedCandles.length - lastPivotHigh.index <= 60;
    const freshLow = confirmedCandles.length - lastPivotLow.index >= 3 && confirmedCandles.length - lastPivotLow.index <= 60;
    const bullishStructure = lastPivotLow.price > prevPivotLow.price;
    const bearishStructure = lastPivotHigh.price < prevPivotHigh.price;

    if (
      freshHigh &&
      bullishStructure &&
      cPrev.close <= lastPivotHigh.price &&
      cLast.close > lastPivotHigh.price + atr * 0.12 &&
      cLast.close > ema200 &&
      adxEff >= 22 &&
      volRatio >= 1.2 &&
      buyPressure >= 0.62 &&
      rsi <= 72
    ) {
      addCandidate(
        "STRUCTURE_BOS",
        "Market Structure BOS / CHoCH",
        "BUY",
        77,
        "Bullish BOS through confirmed swing high $" + lastPivotHigh.price.toFixed(2) + " with a higher low at $" + lastPivotLow.price.toFixed(2) + ".",
        true,
        false,
        true,
        1.6
      );
    } else if (
      freshLow &&
      bearishStructure &&
      cPrev.close >= lastPivotLow.price &&
      cLast.close < lastPivotLow.price - atr * 0.12 &&
      cLast.close < ema200 &&
      adxEff >= 22 &&
      volRatio >= 1.2 &&
      sellPressure >= 0.62 &&
      rsi >= 28
    ) {
      addCandidate(
        "STRUCTURE_BOS",
        "Market Structure BOS / CHoCH",
        "SELL",
        77,
        "Bearish BOS through confirmed swing low $" + lastPivotLow.price.toFixed(2) + " with a lower high at $" + lastPivotHigh.price.toFixed(2) + ".",
        true,
        false,
        true,
        1.6
      );
    }
  }

  // 12. Supertrend ATR Flip — trend leg change confirmed on candle close.
  const supertrend = calcSupertrend(confirmedCandles, 10, 3);
  const stLast = supertrend.dirs.length - 1;
  if (stLast >= 1 && supertrend.dirs[stLast] !== supertrend.dirs[stLast - 1]) {
    const stValue = supertrend.values[stLast] ?? evalPrice;
    if (
      supertrend.dirs[stLast] === 1 &&
      cLast.close > stValue &&
      cLast.close > ema200 &&
      adxEff >= 22 &&
      volRatio >= 1.15 &&
      buyPressure >= 0.6 &&
      rsi <= 72
    ) {
      addCandidate(
        "SUPERTREND_FLIP",
        "Supertrend ATR Flip",
        "BUY",
        76,
        "Supertrend(10, 3.0) flipped bullish below price ($" + stValue.toFixed(2) + ") with ADX " + adx.toFixed(0) + ".",
        true,
        false,
        false,
        1.7
      );
    } else if (
      supertrend.dirs[stLast] === -1 &&
      cLast.close < stValue &&
      cLast.close < ema200 &&
      adxEff >= 22 &&
      volRatio >= 1.15 &&
      sellPressure >= 0.6 &&
      rsi >= 28
    ) {
      addCandidate(
        "SUPERTREND_FLIP",
        "Supertrend ATR Flip",
        "SELL",
        76,
        "Supertrend(10, 3.0) flipped bearish above price ($" + stValue.toFixed(2) + ") with ADX " + adx.toFixed(0) + ".",
        true,
        false,
        false,
        1.7
      );
    }
  }

  // 13. RSI Hidden Divergence + Reclaim — pivots are only used after the
  // right-hand confirmation bars have closed, so this cannot repaint.
  const rsiSeries = computeRsiSeries(confirmedCandles, 14);
  const rsiByTime = new Map(rsiSeries.map((p) => [p.time, p.value]));
  const rsiPivotLows = structurePivots.lows.filter(
    (p) => confirmedCandles.length - p.index <= 60 && rsiByTime.has(p.time)
  );
  const rsiPivotHighs = structurePivots.highs.filter(
    (p) => confirmedCandles.length - p.index <= 60 && rsiByTime.has(p.time)
  );

  if (rsiPivotLows.length >= 2) {
    const lowA = rsiPivotLows[rsiPivotLows.length - 2];
    const lowB = rsiPivotLows[rsiPivotLows.length - 1];
    const rsiA = rsiByTime.get(lowA.time)!;
    const rsiB = rsiByTime.get(lowB.time)!;
    const bullishRsiDiv = lowB.index - lowA.index >= 4 && lowB.price < lowA.price && rsiB > rsiA + 1.5;
    if (
      bullishRsiDiv &&
      rsi > 50 &&
      cLast.close > cPrev.high &&
      cLast.close > cLast.open &&
      buyPressure >= 0.62 &&
      volRatio >= 1.2 &&
      (cLast.close > ema200 || (atSupportZone && volRatio >= 1.35))
    ) {
      addCandidate(
        "RSI_DIVERGENCE",
        "RSI Hidden Divergence + Reclaim",
        "BUY",
        75,
        "Bullish RSI divergence (price LL $" + lowB.price.toFixed(2) + " vs RSI " + rsiA.toFixed(0) + "->" + rsiB.toFixed(0) + ") + reclaim of prior high.",
        false,
        true,
        true,
        1.8
      );
    }
  }

  if (rsiPivotHighs.length >= 2) {
    const highA = rsiPivotHighs[rsiPivotHighs.length - 2];
    const highB = rsiPivotHighs[rsiPivotHighs.length - 1];
    const rsiA = rsiByTime.get(highA.time)!;
    const rsiB = rsiByTime.get(highB.time)!;
    const bearishRsiDiv = highB.index - highA.index >= 4 && highB.price > highA.price && rsiB < rsiA - 1.5;
    if (
      bearishRsiDiv &&
      rsi < 50 &&
      cLast.close < cPrev.low &&
      cLast.close < cLast.open &&
      sellPressure >= 0.62 &&
      volRatio >= 1.2 &&
      (cLast.close < ema200 || (atResistanceZone && volRatio >= 1.35))
    ) {
      addCandidate(
        "RSI_DIVERGENCE",
        "RSI Hidden Divergence + Reclaim",
        "SELL",
        75,
        "Bearish RSI divergence (price HH $" + highB.price.toFixed(2) + " vs RSI " + rsiA.toFixed(0) + "->" + rsiB.toFixed(0) + ") + rejection of prior low.",
        false,
        true,
        true,
        1.8
      );
    }
  }

  // 14. Bollinger Squeeze Expansion — prior-bar band squeeze, then a close
  // outside the (already fixed) prior band with body + volume expansion.
  const bbSeries = computeBollingerSeries(confirmedCandles, 20, 2);
  if (bbSeries.upper.length >= 30) {
    const priorUpper = bbSeries.upper[bbSeries.upper.length - 2].value;
    const priorLower = bbSeries.lower[bbSeries.lower.length - 2].value;
    const bandwidth = calcBandwidthSeries(closes, 20, 2);
    const bwCount = bandwidth.length;
    if (bwCount >= 60) {
      const priorBandwidth = bandwidth[bwCount - 2];
      const bwWindow = bandwidth
        .slice(Math.max(0, bwCount - 51), bwCount - 1)
        .filter((v) => v > 0)
        .sort((a, b) => a - b);
      const p25 = bwWindow[Math.floor(bwWindow.length * 0.25)] ?? 0;
      const inSqueeze = priorBandwidth > 0 && p25 > 0 && priorBandwidth <= p25 * 1.1;
      const expansion = volRatio >= 1.3 && bodySize >= atr * 0.5;

      if (
        inSqueeze &&
        expansion &&
        cLast.close > priorUpper &&
        cPrev.close <= priorUpper &&
        cLast.close > ema200 &&
        buyPressure >= 0.62 &&
        rsi <= 74
      ) {
        addCandidate(
          "VOLATILITY_SQUEEZE",
          "Bollinger Squeeze Expansion",
          "BUY",
          77,
          "Bollinger squeeze (bandwidth " + priorBandwidth.toFixed(2) + "%) expanded through prior upper $" + priorUpper.toFixed(2) + " on " + volRatio.toFixed(1) + "x volume.",
          true,
          false,
          true,
          1.5
        );
      } else if (
        inSqueeze &&
        expansion &&
        cLast.close < priorLower &&
        cPrev.close >= priorLower &&
        cLast.close < ema200 &&
        sellPressure >= 0.62 &&
        rsi >= 26
      ) {
        addCandidate(
          "VOLATILITY_SQUEEZE",
          "Bollinger Squeeze Expansion",
          "SELL",
          77,
          "Bollinger squeeze (bandwidth " + priorBandwidth.toFixed(2) + "%) expanded through prior lower $" + priorLower.toFixed(2) + " on " + volRatio.toFixed(1) + "x volume.",
          true,
          false,
          true,
          1.5
        );
      }
    }
  }

  // 15-24. Extra strategy pack (opening-range, Keltner, Ichimoku, triple screen,
  // PDH/PDL retest, VWAP and pivot fades, volume climax, DI cross, engulfing).
  // The evaluator only ever reads closed candles, so nothing here can repaint.
  for (const extra of evaluateExtraStrategies({
    candles: confirmedCandles,
    atr,
    adx,
    ema200,
    rsi,
    volRatio,
    buyPressure,
    sellPressure,
    vwap,
    bbUpper: bb.upper,
    bbLower: bb.lower,
    pdh,
    pdl,
  })) {
    addCandidate(
      extra.id,
      extra.label,
      extra.side,
      extra.confidence,
      extra.reason,
      extra.isTrend,
      extra.isMeanRevert,
      false,
      extra.slMult,
      extra.allowChop
    );
  }

  for (const pro of evaluateProStrategies(
    {
      candles: confirmedCandles,
      atr,
      adx,
      ema200,
      rsi,
      volRatio,
      buyPressure,
      sellPressure,
      vwap,
      bbUpper: bb.upper,
      bbLower: bb.lower,
      pdh,
      pdl,
      sentimentScore,
      htfSupports,
      htfResistances,
    },
    new Set(effectiveStrategies)
  )) {
    if (pro.id === "ROUND_NUMBER_SWEEP" && (config.timeframe === "6m" || config.timeframe === "9m")) {
      continue; // handled directly by exact v12 backtest-parity evaluator in Section 0
    }
    addCandidate(
      pro.id,
      pro.label,
      pro.side,
      pro.confidence,
      pro.reason,
      pro.isTrend,
      pro.isMeanRevert,
      false,
      pro.slMult,
      pro.allowChop
    );
  }

  for (const quant of evaluateQuantStrategies(
    {
      candles: confirmedCandles,
      atr,
      adx,
      ema200,
      rsi,
      volRatio,
      buyPressure,
      sellPressure,
      vwap,
      bbUpper: bb.upper,
      bbLower: bb.lower,
      pdh,
      pdl,
      sentimentScore,
      htfSupports,
      htfResistances,
    },
    new Set(effectiveStrategies)
  )) {
    addCandidate(
      quant.id,
      quant.label,
      quant.side,
      quant.confidence,
      quant.reason,
      quant.isTrend,
      quant.isMeanRevert,
      quant.id === "SCORED_FVG_OB",
      quant.slMult,
      quant.allowChop
    );
  }

  // 8. 24/7 Live Monitor Pulse (emits MONITOR_ONLY signal when no high-accuracy strategy fired so Signal Feed stays alive 24/7)
  if (rawCandidates.length === 0) {
    const pulseSide: "BUY" | "SELL" =
      buyPressure >= sellPressure && cLast.close >= cLast.open ? "BUY" : "SELL";
    const pulseConf = Math.min(
      minConfidence - 2,
      Math.max(46, Math.round(48 + Math.max(buyPressure, sellPressure) * 14))
    );
    const pulseSl = Number(Math.max(1.3, Math.min(atr * 1.8, atr * config.atrSlMultiplier)).toFixed(2));
    const pulseTp1 = Number((pulseSl * 1.0).toFixed(2));
    const pulseTp2 = Number((pulseSl * 1.6).toFixed(2));
    const pulseTp3 = Number((pulseSl * 2.5).toFixed(2));
    const sizing = calculateRiskLotSize({
      equity,
      riskPct: config.riskPerTradePct,
      slDistanceUsd: pulseSl,
      maxLots: config.maxLots,
    });
    rawCandidates.push({
      id: `MONITOR_${pulseSide}_${cLast.time}`,
      // Never borrow the name of a real enabled strategy: this pulse is candle pressure only.
      strategy: "LIVE_FLOW_MONITOR",
      strategyLabel: "24/7 Live Flow Monitor",
      side: pulseSide,
      timeframe: config.timeframe,
      confidence: pulseConf,
      confirmation: "CONFIRMED",
      entryPrice: Number(evalPrice.toFixed(2)),
      stopLoss: Number((pulseSide === "BUY" ? evalPrice - pulseSl : evalPrice + pulseSl).toFixed(2)),
      takeProfit: Number((pulseSide === "BUY" ? evalPrice + pulseTp2 : evalPrice - pulseTp2).toFixed(2)),
      tp1: Number((pulseSide === "BUY" ? evalPrice + pulseTp1 : evalPrice - pulseTp1).toFixed(2)),
      tp2: Number((pulseSide === "BUY" ? evalPrice + pulseTp2 : evalPrice - pulseTp2).toFixed(2)),
      tp3: Number((pulseSide === "BUY" ? evalPrice + pulseTp3 : evalPrice - pulseTp3).toFixed(2)),
      slDistance: pulseSl,
      tpDistance: pulseTp2,
      rrRatio: 1.6,
      suggestedLots: sizing.lots,
      estimatedRiskUsd: sizing.estimatedRiskUsd,
      marketDirection: pulseSide === "BUY" ? "BULLISH" : "BEARISH",
      marketCondition: condition,
      reason: `24/7 Monitor Signal (${(Math.max(buyPressure, sellPressure) * 100).toFixed(0)}% candle pressure, ADX ${adx.toFixed(1)}, RSI ${rsi.toFixed(0)}) — low confluence, will NOT auto-execute.`,
      timestamp: cLast.time * 1000,
      status: "MONITOR_ONLY",
      blockReason: `Monitor Only (${pulseConf}% < ${minConfidence}% execution threshold — high-accuracy setups only auto-execute)`,
    });
  }

  // ============================================================================
  // Signal Conflict Resolution (Score- & Structure-based, NOT naive vote counting)
  // ============================================================================
  const buys = rawCandidates.filter((s) => s.side === "BUY" && s.status === "ACTIVE");
  const sells = rawCandidates.filter((s) => s.side === "SELL" && s.status === "ACTIVE");
  let conflictSummary: string | null = null;
  let finalSignals = rawCandidates;

  if (buys.length > 0 && sells.length > 0) {
    const buyBias = (sentimentScore > 0 ? sentimentScore * 6 : 0) + (atSupportZone ? 12 : 0);
    const sellBias = (sentimentScore < 0 ? Math.abs(sentimentScore) * 6 : 0) + (atResistanceZone ? 12 : 0);
    const buyScore = buys.reduce((s, x) => s + x.confidence, 0) + buyBias;
    const sellScore = sells.reduce((s, x) => s + x.confidence, 0) + sellBias;
    const scoreMargin = Math.abs(buyScore - sellScore);
    if (scoreMargin < 12) {
      finalSignals = rawCandidates.map((s) => ({
        ...s,
        status: "CONFLICT_FILTERED",
        blockReason: `Tug-of-war conflict (${buys.length} BUY vs ${sells.length} SELL, margin ${scoreMargin.toFixed(1)} < 12)`,
      }));
      conflictSummary = `Conflict Stand-Down (${buys.length} BUY vs ${sells.length} SELL too close)`;
    } else {
      const winnerSide: "BUY" | "SELL" = buyScore >= sellScore ? "BUY" : "SELL";

      finalSignals = rawCandidates.map((s) =>
        s.side === winnerSide
          ? s
          : {
              ...s,
              status: "CONFLICT_FILTERED",
              blockReason: `Filtered by Conflict Resolver (${winnerSide} aligned stronger with ${conditionLabel} & HTF)`,
            }
      );
      conflictSummary = `Conflict Resolved → ${winnerSide} (${buys.length} BUY vs ${sells.length} SELL; ${conditionLabel}, 1H=${h1Dir}, 4H=${h4Dir})`;
    }
  }

  // HTF Dual-Opposition Gate: block low/medium-conviction entries fighting BOTH 1H and 4H trends
  for (const s of finalSignals) {
    if (s.status !== "ACTIVE") continue;
    const bothHtfOppose =
      (s.side === "BUY" && h1Dir === "BEARISH" && h4Dir === "BEARISH") ||
      (s.side === "SELL" && h1Dir === "BULLISH" && h4Dir === "BULLISH");
    if (bothHtfOppose && s.confidence < 80) {
      s.status = "MONITOR_ONLY";
      s.blockReason = `Opposes both 1H (${h1Dir}) & 4H (${h4Dir}) HTF trend (conf ${s.confidence}% < 80%)`;
    }
  }

  // Multi-Strategy Confluence Gate: require >= minConfirmingStrategies agreeing on the same direction
  const minConfirm = Math.max(1, Math.min(config.minConfirmingStrategies ?? 1, effectiveStrategies.length || 1));
  if (minConfirm >= 2) {
    const curBuys = finalSignals.filter((s) => s.status === "ACTIVE" && s.side === "BUY");
    const curSells = finalSignals.filter((s) => s.status === "ACTIVE" && s.side === "SELL");
    if (curBuys.length > 0 && curBuys.length < minConfirm) {
      for (const s of curBuys) {
        s.status = "MONITOR_ONLY";
        s.blockReason = `Needs ${minConfirm}+ confirming strategies (currently ${curBuys.length}/${minConfirm})`;
      }
    } else if (curBuys.length >= minConfirm) {
      const bonus = Math.min(12, (curBuys.length - 1) * 5);
      for (const s of curBuys) {
        s.confidence = Math.min(98, s.confidence + bonus);
        s.reason = `${s.reason} (${curBuys.length}x strategy confluence)`;
      }
    }
    if (curSells.length > 0 && curSells.length < minConfirm) {
      for (const s of curSells) {
        s.status = "MONITOR_ONLY";
        s.blockReason = `Needs ${minConfirm}+ confirming strategies (currently ${curSells.length}/${minConfirm})`;
      }
    } else if (curSells.length >= minConfirm) {
      const bonus = Math.min(12, (curSells.length - 1) * 5);
      for (const s of curSells) {
        s.confidence = Math.min(98, s.confidence + bonus);
        s.reason = `${s.reason} (${curSells.length}x strategy confluence)`;
      }
    }
  }

  // Build Live Trade Readiness & Confluence Matrix
  let activeBuys = finalSignals.filter((s) => s.status === "ACTIVE" && s.side === "BUY");
  let activeSells = finalSignals.filter((s) => s.status === "ACTIVE" && s.side === "SELL");
  const expansionRegime = volRatio >= 1.4 && bodySize >= atr * 0.65 && adx >= 16;
  const sessAllowed =
    (sessionInfo.session === "ASIAN" && config.allowAsianSession) ||
    (sessionInfo.session === "LONDON" && config.allowLondonSession) ||
    ((sessionInfo.session === "NEW_YORK" || sessionInfo.session === "NY_OVERLAP") && config.allowNySession);

  const checks: ConfluenceCheckItem[] = [
    {
      id: "htf_sentiment",
      name: "HTF & Macro Sentiment (1D/4H/1H)",
      category: "Trend",
      passedBuy: sentimentScore >= 0.5,
      passedSell: sentimentScore <= -0.5,
      currentValue: `1D:${d1Dir} | 4H:${h4Dir} | 1H:${h1Dir}`,
      requirement: "Aligned higher-timeframe bias (>= +0.5 BUY / <= -0.5 SELL)",
      explanation: "Higher timeframes set the main institutional flow so you trade with the bigger wave.",
    },
    {
      id: "ema200",
      name: "EMA 200 Institutional Bias",
      category: "Trend",
      passedBuy: evalPrice >= ema200,
      passedSell: evalPrice <= ema200,
      currentValue: `$${evalPrice.toFixed(1)} vs EMA200 $${ema200.toFixed(1)}`,
      requirement: "Above EMA200 for BUY / Below EMA200 for SELL",
      explanation: "Separates institutional bull territory from bear territory on your chart.",
    },
    {
      id: "adx_chop",
      name: "Trend Strength (Anti-Chop ADX)",
      category: "Regime",
      passedBuy: adxEff >= 20 || expansionRegime,
      passedSell: adxEff >= 20 || expansionRegime,
      currentValue: `ADX ${adx.toFixed(1)} (${conditionLabel})`,
      requirement: filterChop
        ? "ADX >= 20 OR strong volatility expansion (Skip Dead Chop ON)"
        : "Bypassed (Skip Dead Chop OFF)",
      explanation: "Low ADX (<20) means sideways chop where breakouts fail. Turn off Skip Dead Chop to override.",
    },
    {
      id: "orderflow",
      name: "Candle Orderflow Pressure",
      category: "Orderflow",
      passedBuy: buyPressure >= 0.6,
      passedSell: sellPressure >= 0.6,
      currentValue: `Buy ${(buyPressure * 100).toFixed(0)}% / Sell ${(sellPressure * 100).toFixed(0)}%`,
      requirement: ">= 60% directional close pressure",
      explanation: "Shows whether buyers or sellers actually controlled the close of the last confirmed candle.",
    },
    {
      id: "volume",
      name: "Relative Volume Surge",
      category: "Orderflow",
      passedBuy: volRatio >= minVolGate,
      passedSell: volRatio >= minVolGate,
      currentValue: `${volRatio.toFixed(2)}x avg`,
      requirement: `>= ${minVolGate}x 20-bar average`,
      explanation: "Confirms real institutional participation behind the candle instead of low-liquidity drift.",
    },
    {
      id: "sr_location",
      name: "S/R & Liquidity Zone Location",
      category: "Liquidity",
      passedBuy: atSupportZone || htfRangePos <= 0.45,
      passedSell: atResistanceZone || htfRangePos >= 0.55,
      currentValue: `${(htfRangePos * 100).toFixed(0)}% of HTF Range (${nearSupport ? `S:$${nearSupport.toFixed(0)}` : ""} ${nearResistance ? `R:$${nearResistance.toFixed(0)}` : ""})`,
      requirement: "Discount/Support (<=45%) for BUY | Premium/Resistance (>=55%) for SELL",
      explanation: "Prevents buying at the top of Resistance or shorting straight into a Support floor.",
    },
    {
      id: "session",
      name: "Trading Session Window",
      category: "Timing",
      passedBuy: sessAllowed,
      passedSell: sessAllowed,
      currentValue: `${sessionInfo.label} (${barHourUtc}:00 UTC)`,
      requirement: "Enabled in Session Settings",
      explanation: "Ensures trades only fire during sessions you enabled (Asian / London / NY).",
    },
    {
      id: "rsi_room",
      name: "RSI Momentum Room",
      category: "Momentum",
      passedBuy: rsi <= 65,
      passedSell: rsi >= 35,
      currentValue: `RSI ${rsi.toFixed(1)}`,
      requirement: "RSI <= 65 (not overbought) for BUY | >= 35 for SELL",
      explanation: "Avoids chasing exhausted moves after RSI has already stretched too far.",
    },
    {
      id: "strategy_trigger",
      name: "Confirmed Strategy Trigger",
      category: "Liquidity",
      passedBuy: activeBuys.length > 0,
      passedSell: activeSells.length > 0,
      currentValue:
        activeBuys.length > 0
          ? `${activeBuys[0].strategyLabel} BUY (${activeBuys[0].confidence}%)`
          : activeSells.length > 0
          ? `${activeSells[0].strategyLabel} SELL (${activeSells[0].confidence}%)`
          : "No pattern triggered yet",
      requirement: `>= 1 enabled strategy >= ${minConfidence}% confidence`,
      explanation: "Requires a specific entry pattern (Sweep+FVG, OTE, Pullback, Cross, or Divergence).",
    },
    {
      id: "ema_fast_cross",
      name: "EMA 9 / EMA 21 Momentum",
      category: "Trend",
      passedBuy: ema9 >= ema21,
      passedSell: ema9 <= ema21,
      currentValue: `EMA9 $${ema9.toFixed(1)} vs EMA21 $${ema21.toFixed(1)}`,
      requirement: "EMA9 >= EMA21 for BUY | EMA9 <= EMA21 for SELL",
      explanation: "Short-term momentum alignment confirms immediate trend direction.",
    },
    {
      id: "ema_mid_structure",
      name: "EMA 50 / EMA 200 Golden Structure",
      category: "Trend",
      passedBuy: ema50 >= ema200 || evalPrice >= ema50,
      passedSell: ema50 <= ema200 || evalPrice <= ema50,
      currentValue: `EMA50 $${ema50.toFixed(1)} vs EMA200 $${ema200.toFixed(1)}`,
      requirement: "Price/EMA50 aligned with institutional EMA200",
      explanation: "Medium-term institutional trend confirmation.",
    },
    {
      id: "vwap_bias",
      name: "Session VWAP Fair Value",
      category: "Orderflow",
      passedBuy: evalPrice >= vwap,
      passedSell: evalPrice <= vwap,
      currentValue: `$${evalPrice.toFixed(1)} vs VWAP $${vwap.toFixed(1)}`,
      requirement: "Above VWAP for BUY | Below VWAP for SELL",
      explanation: "Volume-Weighted Average Price shows whether buyers or sellers control the session.",
    },
    {
      id: "macd_impulse",
      name: "MACD Histogram Impulse",
      category: "Momentum",
      passedBuy: macdHist >= 0 && macdHist >= macdHistPrev,
      passedSell: macdHist <= 0 && macdHist <= macdHistPrev,
      currentValue: `Hist ${macdHist.toFixed(2)} (prev ${macdHistPrev.toFixed(2)})`,
      requirement: "Expanding positive histogram for BUY | negative for SELL",
      explanation: "Confirms momentum acceleration rather than fading into exhaustion.",
    },
    {
      id: "bb_room",
      name: "Bollinger Band Room (No Overextension)",
      category: "Regime",
      passedBuy: evalPrice <= bb.upper + atr * 0.25,
      passedSell: evalPrice >= bb.lower - atr * 0.25,
      currentValue: `BB $${bb.lower.toFixed(1)}–$${bb.upper.toFixed(1)}`,
      requirement: "Not stretched beyond outer 2σ Bollinger Band",
      explanation: "Prevents chasing vertical spikes far outside normal volatility.",
    },
  ];

  let buyPassed = checks.filter((c) => c.passedBuy).length;
  let sellPassed = checks.filter((c) => c.passedSell).length;
  const requiredCount = config.frequency === "AGGRESSIVE" ? 7 : config.frequency === "BALANCED" ? 8 : 10;

  // Execution gate: require confluence count, and guard against weak entries on the wrong side of HTF S/R.
  // High-conviction signals (>= 78%) or multi-strategy confluence (>= 2) are allowed to break through S/R.
  const srGate = checks.find((c) => c.id === "sr_location");
  let gatedByConfluence = 0;
  const activeBuyCount = finalSignals.filter((s) => s.status === "ACTIVE" && s.side === "BUY").length;
  const activeSellCount = finalSignals.filter((s) => s.status === "ACTIVE" && s.side === "SELL").length;
  for (const sig of finalSignals) {
    if (sig.status !== "ACTIVE") continue;
    // January Strategy is a backtest-parity pack: its rule, MO=1 slot and 3m cooldown are the
    // only entry filters (same as the January lab), so skip the extra confluence gate.
    if (sig.strategy === "JANUARY_STRATEGY") continue;
    const sidePassed = sig.side === "BUY" ? buyPassed : sellPassed;
    const sameSideCount = sig.side === "BUY" ? activeBuyCount : activeSellCount;
    const rawSrOk = sig.side === "BUY" ? srGate?.passedBuy : srGate?.passedSell;
    const srOk = Boolean(rawSrOk) || sig.confidence >= 78 || sameSideCount >= 2;
    if (!srOk || sidePassed < requiredCount) {
      sig.status = "MONITOR_ONLY";
      sig.blockReason = `Execution gate: ${sidePassed}/${checks.length} confluence${srOk ? "" : " + wrong side of HTF S/R"} — waiting for a cleaner entry.`;
      gatedByConfluence++;
    }
  }

  if (gatedByConfluence > 0) {
    activeBuys = finalSignals.filter((s) => s.status === "ACTIVE" && s.side === "BUY");
    activeSells = finalSignals.filter((s) => s.status === "ACTIVE" && s.side === "SELL");
    const triggerCheck = checks.find((c) => c.id === "strategy_trigger")!;
    triggerCheck.passedBuy = activeBuys.length > 0;
    triggerCheck.passedSell = activeSells.length > 0;
    triggerCheck.currentValue =
      activeBuys.length > 0
        ? `${activeBuys[0].strategyLabel} BUY (${activeBuys[0].confidence}%)`
        : activeSells.length > 0
        ? `${activeSells[0].strategyLabel} SELL (${activeSells[0].confidence}%)`
        : "No pattern passed the execution gate";
    buyPassed = checks.filter((c) => c.passedBuy).length;
    sellPassed = checks.filter((c) => c.passedSell).length;
  }

  const preferredSide: "BUY" | "SELL" | "WAIT" =
    activeBuys.length > 0 ? "BUY" : activeSells.length > 0 ? "SELL" : buyPassed > sellPassed ? "BUY" : sellPassed > buyPassed ? "SELL" : "WAIT";
  const bestCount = Math.max(buyPassed, sellPassed);
  const verdict: TradeReadinessReport["verdict"] =
    activeBuys.length > 0 || activeSells.length > 0
      ? "READY TO TRADE"
      : bestCount >= requiredCount
      ? "BUILDING SETUP"
      : "WAITING (Low Confluence)";

  const stratMeta: { id: GoldStrategyId; name: string; checkWait: () => { status: "WAITING" | "PAUSED"; detail: string } }[] = [
    {
      id: "LIQUIDITY_FVG",
      name: "Liquidity Sweep + FVG",
      checkWait: () =>
        volRatio < minVolGate
          ? { status: "WAITING", detail: `Needs Vol >= ${minVolGate}x (now ${volRatio.toFixed(2)}x) + Sweep & FVG` }
          : { status: "WAITING", detail: "Scanning for Sweep wick + 3-bar FVG displacement" },
    },
    {
      id: "TREND_PULLBACK",
      name: "24h Trend Pullback (EMA21/VWAP)",
      checkWait: () =>
        adxEff < 22
          ? { status: "PAUSED", detail: `Needs ADX >= 22 (now ${adx.toFixed(1)})` }
          : { status: "WAITING", detail: "Waiting for EMA21 pullback + VWAP alignment + 65% orderflow" },
    },
    {
      id: "ICT_OTE_KILLZONE",
      name: "ICT Killzone + OTE / Discount",
      checkWait: () =>
        !inIctKillzone
          ? { status: "PAUSED", detail: `Outside Killzone (07-11 & 13-16 UTC; now ${barHourUtc}:00)` }
          : adxEff < 18
          ? { status: "PAUSED", detail: `Needs ADX >= 18 (now ${adx.toFixed(1)})` }
          : { status: "WAITING", detail: "Scanning 72-bar OTE zone (10-42% / 58-90%) + Sweep" },
    },
    {
      id: "SESSION_TRADING",
      name: "Session Open Expansion",
      checkWait: () =>
        barHourUtc < 7 || barHourUtc >= 16
          ? { status: "PAUSED", detail: `Active 07:00-15:59 UTC only (now ${barHourUtc}:00)` }
          : { status: "WAITING", detail: "Waiting for Asian High/Low breakout candle" },
    },
    {
      id: "ASIAN_LONDON_BREAKOUT",
      name: "Asia 00-07 London Breakout",
      checkWait: () =>
        barHourUtc < 7 || barHourUtc >= 14
          ? { status: "PAUSED", detail: `Active 07:00-13:59 UTC only (now ${barHourUtc}:00)` }
          : adxEff < 18
          ? { status: "PAUSED", detail: `Needs ADX >= 18 (now ${adx.toFixed(1)})` }
          : { status: "WAITING", detail: "Waiting for 00-07 Asia range breakout" },
    },
    {
      id: "EMA_CROSS_200",
      name: "EMA 50/100 + 200 Trend Cross",
      checkWait: () =>
        config.timeframe === "15m"
          ? { status: "PAUSED", detail: "Skipped on 15m (use 5m / 1H / 4H)" }
          : adxEff < 22
          ? { status: "PAUSED", detail: `Needs ADX >= 22 (now ${adx.toFixed(1)})` }
          : { status: "WAITING", detail: "Waiting for EMA50/100 crossover aligned with EMA200" },
    },
    {
      id: "CVD_DIVERGENCE",
      name: "CVD + Price Divergence",
      checkWait: () =>
        config.timeframe === "5m" || config.timeframe === "1m"
          ? { status: "PAUSED", detail: "15m / 1H / 4H only (too noisy on 5m)" }
          : adxEff < 16
          ? { status: "PAUSED", detail: `Needs ADX >= 16 (now ${adx.toFixed(1)})` }
          : { status: "WAITING", detail: "Scanning for Price vs CVD divergence at Bollinger extreme" },
    },
    {
      id: "MACD_IMPULSE",
      name: "MACD + EMA 50/200 Impulse",
      checkWait: () =>
        adxEff < 20
          ? { status: "PAUSED", detail: `Needs ADX >= 20 (now ${adx.toFixed(1)})` }
          : { status: "WAITING", detail: "Waiting for MACD histogram zero-flip aligned with EMA50 & EMA200" },
    },
    {
      id: "VOLUME_PROFILE",
      name: "Volume Profile (POC / VAH / VAL)",
      checkWait: () =>
        !vpProfile
          ? { status: "PAUSED", detail: "Needs prior completed session bars for POC/VAH/VAL" }
          : {
              status: "WAITING",
              detail: `POC $${vpProfile.poc.toFixed(1)} • VAL $${vpProfile.val.toFixed(1)} • VAH $${vpProfile.vah.toFixed(1)}`,
            },
    },
    {
      id: "DONCHIAN_BREAKOUT",
      name: "Donchian 20 Swing Breakout",
      checkWait: () =>
        adxEff < 22
          ? { status: "PAUSED", detail: `Needs ADX >= 22 (now ${adx.toFixed(1)})` }
          : { status: "WAITING", detail: "Waiting for first close beyond the prior 20-bar high/low" },
    },
    {
      id: "STRUCTURE_BOS",
      name: "Market Structure BOS / CHoCH",
      checkWait: () =>
        adxEff < 20
          ? { status: "PAUSED", detail: `Needs ADX >= 20 (now ${adx.toFixed(1)})` }
          : { status: "WAITING", detail: "Waiting for a confirmed swing pivot break with higher-low / lower-high" },
    },
    {
      id: "SUPERTREND_FLIP",
      name: "Supertrend ATR Flip",
      checkWait: () =>
        adxEff < 22
          ? { status: "PAUSED", detail: `Needs ADX >= 22 (now ${adx.toFixed(1)})` }
          : { status: "WAITING", detail: "Waiting for Supertrend(10, 3.0) closed-candle flip" },
    },
    {
      id: "RSI_DIVERGENCE",
      name: "RSI Hidden Divergence + Reclaim",
      checkWait: () =>
        volRatio < 1.2
          ? { status: "WAITING", detail: `Needs Vol >= 1.2x (now ${volRatio.toFixed(2)}x) + confirmed RSI pivot divergence` }
          : { status: "WAITING", detail: "Scanning confirmed pivots for RSI divergence + reclaim" },
    },
    {
      id: "VOLATILITY_SQUEEZE",
      name: "Bollinger Squeeze Expansion",
      checkWait: () =>
        volRatio < 1.3
          ? { status: "WAITING", detail: `Needs Vol >= 1.3x (now ${volRatio.toFixed(2)}x) + squeeze expansion` }
          : { status: "WAITING", detail: "Waiting for a prior-bar Bollinger squeeze then band break" },
    },
    {
      id: "SCALP_ELITE_ALGO_13",
      name: "Scalp: Elite Algo 13 NR (6-TF)",
      checkWait: () => ({
        status: "WAITING",
        detail: `Monitoring ${config.timeframe} ATR Trail + Supertrend Cloud + Vol Gate (1:2 RR, MaxSL $5)`,
      }),
    },
    {
      id: "ELITE_ALGO_13_INTRADAY",
      name: "Elite Algo 13 NR (Intraday 3R)",
      checkWait: () => ({
        status: "WAITING",
        detail: `Monitoring ${config.timeframe} Trend-Only ATR Trail (1:3 RR, MaxSL $8)`,
      }),
    },
    {
      id: "JANUARY_STRATEGY",
      name: "January Strategy (January only)",
      checkWait: () =>
        new Date(Date.now()).getUTCMonth() !== 0
          ? { status: "PAUSED", detail: "Trades only in January (UTC). Waits until Jan 1." }
          : { status: "WAITING", detail: `Monitoring ${config.timeframe} January pack (5m/6m/7m/9m/11m/12m/13m rules)` },
    },
  ];

  const strategyStatuses: StrategyReadinessItem[] = stratMeta
    .filter((m) => effectiveStrategies.includes(m.id))
    .map((m) => {
      const fired = finalSignals.find((s) => s.strategy === m.id && s.status === "ACTIVE");
      if (fired) {
        return {
          id: m.id,
          name: m.name,
          status: "ACTIVE",
          detail: `${fired.side} @ $${fired.entryPrice} (${fired.confidence}% conf)`,
        };
      }
      const w = m.checkWait();
      return { id: m.id, name: m.name, status: w.status, detail: w.detail };
    });

  return {
    signals: finalSignals.sort((a, b) => b.confidence - a.confidence),
    // Every candidate before confluence/conflict filtering. The strategy lab uses this
    // to score each rule on its own; live execution never reads it.
    candidates: rawCandidates,
    conflictSummary,
    readiness: {
      buyPassed,
      sellPassed,
      totalChecks: checks.length,
      requiredCount,
      preferredSide,
      verdict,
      checks,
      strategyStatuses,
    },
    overview: {
      daily: d1Dir,
      h4: h4Dir,
      h1: h1Dir,
      condition,
      conditionLabel,
      adx,
      atr,
      rsi,
      vwap,
      pdh,
      pdl,
      session: sessionInfo.label,
      sentimentLabel,
      nearSupport: nearSupport !== null ? Number(nearSupport.toFixed(2)) : null,
      nearResistance: nearResistance !== null ? Number(nearResistance.toFixed(2)) : null,
    },
  };
}
