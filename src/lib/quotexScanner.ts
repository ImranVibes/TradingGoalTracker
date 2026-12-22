import { getSettingValue, setSettingValue } from "./db";
import { tenantKey } from "./tenant";
import type { QxCandle } from "./quotexClient";
import { buildAllTimeframes, fetchQuotexLive1m } from "./quotexMarket";
import {
  DEFAULT_QX_SETTINGS,
  QX_TIMEFRAMES,
  computeQxIndicatorSeries,
  evaluateSignalAtIndex,
  expectedValuePct,
  sanitizeQxSettings,
  type QxDirection,
  type QxStrategySettings,
} from "./quotexStrategy";

/**
 * 150-chart scanner: 10 pairs × 15 timeframes (1m–15m).
 *
 * Per pair it pulls ONE 1m feed (free source, never Deriv), builds all 15 timeframes
 * locally, evaluates the strategy on every timeframe and cross-checks agreement.
 */

export interface QxScanRow {
  pair: string;
  timeframe: string;
  minutes: number;
  direction: QxDirection;
  confidence: number;
  regime: string;
  reasons: string[];
  close: number;
  bars: number;
  time: number;
  expiryBars: number;
  expirySec: number;
  payoutPct: number;
  payoutKnown: boolean;
  expectedValuePct: number;
  breakEvenWinRatePct: number;
  source: string;
  isOtc: boolean;
  isOpen: boolean;
  blockedByPayout: boolean;
  blockedBySession: boolean;
  mtfAgreeCount: number;
  mtfActiveCount: number;
  mtfAgreementPct: number;
  score: number;
  indicatorSummary: string;
}

export interface QxPairScan {
  pair: string;
  payoutPct: number;
  payoutKnown: boolean;
  isOtc: boolean;
  isOpen: boolean;
  source: string;
  bars1m: number;
  timeframesScanned: number;
  best: QxScanRow | null;
  rows: QxScanRow[];
  error?: string;
}

export interface QxScanReport {
  generatedAt: number;
  elapsedMs: number;
  pairsScanned: number;
  chartsScanned: number;
  expectedCharts: number;
  timeframes: string[];
  settings: QxStrategySettings;
  minPayoutPct: number;
  includeOtc: boolean;
  pairs: QxPairScan[];
  topSignals: QxScanRow[];
  errors: string[];
}

export interface QxScanOptions {
  pairs: string[];
  timeframes?: string[];
  settings?: Partial<QxStrategySettings>;
  minPayoutPct?: number;
  includeOtc?: boolean;
  payoutBySymbol?: Record<string, { payoutPct: number; payoutKnown?: boolean; isOtc?: boolean; isOpen?: boolean }>;
  /** Per pair + timeframe overrides (applied optimizer settings). */
  settingsByPairTf?: Record<string, Record<string, Partial<QxStrategySettings>>>;
  concurrency?: number;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) return;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

function scoreRow(row: QxScanRow): number {
  if (row.direction === "NEUTRAL") return 0;
  // Expected value of a win-rate estimate equal to confidence, after payout.
  return Number((row.expectedValuePct + row.confidence * 0.05 + (row.mtfAgreementPct >= 60 ? 2 : 0)).toFixed(2));
}

export async function runQuotexScan(opts: QxScanOptions): Promise<QxScanReport> {
  const started = Date.now();
  const settings = sanitizeQxSettings(opts.settings || DEFAULT_QX_SETTINGS);
  const tfIds = (opts.timeframes && opts.timeframes.length > 0
    ? opts.timeframes
    : QX_TIMEFRAMES.map((t) => t.id)
  ).filter((id) => QX_TIMEFRAMES.some((t) => t.id === id));
  const tfIdSet = new Set(tfIds);
  const minPayout = Math.min(100, Math.max(50, Number(opts.minPayoutPct ?? 80)));
  const includeOtc = Boolean(opts.includeOtc);
  const pairs = Array.from(
    new Set(
      (opts.pairs || [])
        .map((p) => String(p || "").trim().toUpperCase())
        .filter((p) => /^[A-Z0-9_]{3,20}$/.test(p))
    )
  ).slice(0, 16);

  const errors: string[] = [];

  const pairResults = await mapWithConcurrency(pairs, Math.max(1, Math.min(5, opts.concurrency ?? 4)), async (pair) => {
    const meta = opts.payoutBySymbol?.[pair];
    const isOtc = meta?.isOtc ?? /_otc$/i.test(pair);
    const payout = Number(meta?.payoutPct) > 0 ? Number(meta?.payoutPct) : 80;
    const payoutKnown = Boolean(meta?.payoutKnown);
    const isOpen = meta?.isOpen !== false;

    const live = await fetchQuotexLive1m(pair, 2000);
    if (!live.candles.length) {
      errors.push(`${pair}: no chart data from free feed`);
      const failed: QxPairScan = {
        pair,
        payoutPct: payout,
        payoutKnown,
        isOtc,
        isOpen,
        source: live.source,
        bars1m: 0,
        timeframesScanned: 0,
        best: null,
        rows: [],
        error: "No market data available for this pair",
      };
      return failed;
    }

    const tfs = buildAllTimeframes(live.candles as QxCandle[], 600);
    const rawRows: QxScanRow[] = [];

    for (const tf of QX_TIMEFRAMES) {
      if (!tfIdSet.has(tf.id)) continue;
      const candles = tfs[tf.id] || [];
      if (candles.length < 30) continue;
      const override = opts.settingsByPairTf?.[pair]?.[tf.id];
      const tfSettings = override ? sanitizeQxSettings({ ...settings, ...override }) : settings;
      const series = computeQxIndicatorSeries(candles, tfSettings);
      const sig = evaluateSignalAtIndex(candles, series, tfSettings, candles.length - 1, true);
      const blockedBySession = sig.direction === "NEUTRAL" && sig.reasons.includes("Outside trading session");
      const ev = sig.direction === "NEUTRAL" ? 0 : expectedValuePct(sig.confidence, payout);
      const be = 100 / (1 + payout / 100);
      const blockedByPayout = payout < minPayout;
      const row: QxScanRow = {
        pair,
        timeframe: tf.id,
        minutes: tf.minutes,
        direction: sig.direction,
        confidence: sig.confidence,
        regime: sig.regime,
        reasons: sig.reasons,
        close: sig.indicators.close,
        bars: candles.length,
        time: candles[candles.length - 1].time,
        expiryBars: tfSettings.expiryBars,
        expirySec: tf.minutes * 60 * tfSettings.expiryBars,
        payoutPct: payout,
        payoutKnown,
        expectedValuePct: Number(ev.toFixed(2)),
        breakEvenWinRatePct: Number(be.toFixed(2)),
        source: live.source,
        isOtc,
        isOpen,
        blockedByPayout: blockedByPayout && !isOtc,
        blockedBySession,
        mtfAgreeCount: 0,
        mtfActiveCount: 0,
        mtfAgreementPct: 0,
        score: 0,
        indicatorSummary: `RSI ${sig.indicators.rsi.toFixed(1)} · EMA ${sig.indicators.emaFast.toFixed(5)}/${sig.indicators.emaSlow.toFixed(5)} · ATR ${sig.indicators.atrPct.toFixed(2)}%`,
      };
      rawRows.push(row);
    }

    // Multi-timeframe cross-check: how many active timeframes lean the same way?
    const active = rawRows.filter((r) => r.direction !== "NEUTRAL");
    for (const row of rawRows) {
      if (row.direction === "NEUTRAL") {
        row.mtfActiveCount = active.length;
        row.score = 0;
        continue;
      }
      const agree = active.filter((r) => r.direction === row.direction).length;
      const pct = active.length > 0 ? (agree / active.length) * 100 : 0;
      row.mtfAgreeCount = agree;
      row.mtfActiveCount = active.length;
      row.mtfAgreementPct = Number(pct.toFixed(1));
      // A signal that goes against the majority of timeframes loses confidence.
      if (pct < 50) row.confidence = Math.max(0, row.confidence - 8);
      else if (pct >= 70) row.confidence = Math.min(98, row.confidence + 4);
      row.expectedValuePct = Number(expectedValuePct(row.confidence, row.payoutPct).toFixed(2));
      row.score = scoreRow(row);
    }

    const tradable = rawRows.filter(
      (r) =>
        r.direction !== "NEUTRAL" &&
        r.isOpen &&
        !r.blockedByPayout &&
        (includeOtc || !r.isOtc)
    );
    tradable.sort((a, b) => b.score - a.score || b.confidence - a.confidence);

    const result: QxPairScan = {
      pair,
      payoutPct: payout,
      payoutKnown,
      isOtc,
      isOpen,
      source: live.source,
      bars1m: live.candles.length,
      timeframesScanned: rawRows.length,
      best: tradable[0] || null,
      rows: rawRows.sort((a, b) => a.minutes - b.minutes),
    };
    return result;
  });

  const allRows: QxScanRow[] = [];
  let chartsScanned = 0;
  for (const pr of pairResults) {
    chartsScanned += pr.timeframesScanned;
    allRows.push(...pr.rows);
  }
  const topSignals = allRows
    .filter(
      (r) =>
        r.direction !== "NEUTRAL" &&
        r.isOpen &&
        !r.blockedByPayout &&
        (includeOtc || !r.isOtc)
    )
    .sort((a, b) => b.score - a.score || b.confidence - a.confidence)
    .slice(0, 40);

  return {
    generatedAt: Date.now(),
    elapsedMs: Date.now() - started,
    pairsScanned: pairResults.filter((p) => p.timeframesScanned > 0).length,
    chartsScanned,
    expectedCharts: pairs.length * tfIds.length,
    timeframes: tfIds,
    settings,
    minPayoutPct: minPayout,
    includeOtc,
    pairs: pairResults,
    topSignals,
    errors,
  };
}

// ------------------------------------------------------------- persisted state
const QX_SCAN_KEY = "quotex_last_scan_v1";
const QX_OPT_KEY = "quotex_optimizer_v1";
const QX_BOT_KEY = "quotex_bot_config_v1";

export interface QxBotConfig {
  enabled: boolean;
  pairs: string[];
  timeframes: string[];
  minPayoutPct: number;
  minConfidence: number;
  stakeUsd: number;
  maxTradesPerDay: number;
  dailyStopLossUsd: number;
  dailyTakeProfitUsd: number;
  cooldownSec: number;
  martingaleEnabled: boolean;
  martingaleMultiplier: number;
  martingaleMaxSteps: number;
  martingaleMaxStakeUsd: number;
  useOptimizedSettings: boolean;
  cycleSec: number;
}

export const DEFAULT_QX_BOT_CONFIG: QxBotConfig = {
  enabled: false,
  pairs: ["EURUSD", "GBPUSD", "USDJPY", "USDCHF", "USDCAD", "AUDUSD", "NZDUSD", "EURJPY", "GBPJPY", "EURGBP"],
  timeframes: ["1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m", "10m", "11m", "12m", "13m", "14m", "15m"],
  minPayoutPct: 80,
  minConfidence: 72,
  stakeUsd: 1,
  maxTradesPerDay: 20,
  dailyStopLossUsd: 10,
  dailyTakeProfitUsd: 20,
  cooldownSec: 60,
  martingaleEnabled: false,
  martingaleMultiplier: 2.0,
  martingaleMaxSteps: 2,
  martingaleMaxStakeUsd: 10,
  useOptimizedSettings: true,
  cycleSec: 45,
};

export interface QxAppliedSettingsMap {
  [pair: string]: {
    [tfId: string]: {
      settings: QxStrategySettings;
      verdict: string;
      oosWinRatePct: number;
      oosExpectancyPct: number;
      oosTrades: number;
      payoutPct: number;
      savedAt: number;
    };
  };
}

export interface QxOptimizerStore {
  reports: Array<{
    pair: string;
    lookbackDays: number;
    payoutPct: number;
    source: string;
    generatedAt: number;
    elapsedMs: number;
    timeframes: Array<{
      timeframe: string;
      bars: number;
      combosTested: number;
      best: {
        settings: QxStrategySettings;
        verdict: string;
        oosTrades: number;
        oosWinRatePct: number;
        oosExpectancyPct: number;
        oosProfitFactor: number;
        oosMaxDrawdownPct: number;
        overallTrades: number;
        overallWinRatePct: number;
        score: number;
      } | null;
    }>;
  }>;
  applied: QxAppliedSettingsMap;
}

// Global in-memory fallback when Postgres is unavailable (local dev).
const gm = globalThis as unknown as {
  __qxScanCache?: QxScanReport | null;
  __qxOptimizerStore?: QxOptimizerStore;
  __qxBotConfig?: QxBotConfig;
};

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export async function saveLastQxScanReport(report: QxScanReport): Promise<void> {
  gm.__qxScanCache = report;
  try {
    await setSettingValue(tenantKey(QX_SCAN_KEY), report);
  } catch {
    // memory cache already updated
  }
}

export async function getLastQxScanReport(): Promise<QxScanReport | null> {
  if (gm.__qxScanCache) return gm.__qxScanCache;
  try {
    const dbVal = await getSettingValue<QxScanReport>(tenantKey(QX_SCAN_KEY));
    if (dbVal) {
      gm.__qxScanCache = dbVal;
      return dbVal;
    }
  } catch {
    // ignore
  }
  return null;
}

export async function loadQxOptimizerStore(): Promise<QxOptimizerStore> {
  if (gm.__qxOptimizerStore) return gm.__qxOptimizerStore;
  try {
    const dbVal = await getSettingValue<QxOptimizerStore>(tenantKey(QX_OPT_KEY));
    if (dbVal) {
      gm.__qxOptimizerStore = { reports: dbVal.reports || [], applied: dbVal.applied || {} };
      return gm.__qxOptimizerStore;
    }
  } catch {
    // ignore
  }
  gm.__qxOptimizerStore = { reports: [], applied: {} };
  return gm.__qxOptimizerStore;
}

export async function saveQxOptimizerStore(store: QxOptimizerStore): Promise<void> {
  gm.__qxOptimizerStore = store;
  try {
    await setSettingValue(tenantKey(QX_OPT_KEY), store);
  } catch {
    // memory store already updated
  }
}

export async function getQxBotConfig(): Promise<QxBotConfig> {
  if (gm.__qxBotConfig) return gm.__qxBotConfig;
  try {
    const dbVal = await getSettingValue<Partial<QxBotConfig>>(tenantKey(QX_BOT_KEY));
    if (dbVal) {
      gm.__qxBotConfig = { ...DEFAULT_QX_BOT_CONFIG, ...dbVal };
      return gm.__qxBotConfig;
    }
  } catch {
    // ignore
  }
  gm.__qxBotConfig = clone(DEFAULT_QX_BOT_CONFIG);
  return gm.__qxBotConfig;
}

export async function saveQxBotConfig(patch: Partial<QxBotConfig>): Promise<QxBotConfig> {
  const current = await getQxBotConfig();
  const next: QxBotConfig = {
    ...current,
    ...patch,
    pairs: Array.isArray(patch.pairs) ? patch.pairs.map((p) => p.toUpperCase()).slice(0, 16) : current.pairs,
    timeframes: Array.isArray(patch.timeframes) ? patch.timeframes : current.timeframes,
    minPayoutPct: Math.min(100, Math.max(50, Number(patch.minPayoutPct ?? current.minPayoutPct) || 80)),
    minConfidence: Math.min(98, Math.max(50, Number(patch.minConfidence ?? current.minConfidence) || 72)),
    stakeUsd: Math.min(20000, Math.max(1, Number(patch.stakeUsd ?? current.stakeUsd) || 1)),
    maxTradesPerDay: Math.max(1, Math.round(Number(patch.maxTradesPerDay ?? current.maxTradesPerDay) || 20)),
    dailyStopLossUsd: Math.max(0, Number(patch.dailyStopLossUsd ?? current.dailyStopLossUsd) || 0),
    dailyTakeProfitUsd: Math.max(0, Number(patch.dailyTakeProfitUsd ?? current.dailyTakeProfitUsd) || 0),
    cooldownSec: Math.max(5, Math.round(Number(patch.cooldownSec ?? current.cooldownSec) || 60)),
    martingaleMultiplier: Math.min(10, Math.max(1, Number(patch.martingaleMultiplier ?? current.martingaleMultiplier) || 2)),
    martingaleMaxSteps: Math.min(8, Math.max(0, Math.round(Number(patch.martingaleMaxSteps ?? current.martingaleMaxSteps) || 2))),
    martingaleMaxStakeUsd: Math.max(1, Number(patch.martingaleMaxStakeUsd ?? current.martingaleMaxStakeUsd) || 10),
    cycleSec: Math.min(600, Math.max(15, Math.round(Number(patch.cycleSec ?? current.cycleSec) || 45))),
  };
  gm.__qxBotConfig = next;
  try {
    await setSettingValue(tenantKey(QX_BOT_KEY), next);
  } catch {
    // memory updated
  }
  return next;
}

/** Per-pair/timeframe settings: applied optimizer settings override defaults. */
export async function getEffectiveSettingsFor(
  pair: string,
  tfId: string,
  useApplied: boolean
): Promise<Partial<QxStrategySettings>> {
  if (!useApplied) return {};
  const store = await loadQxOptimizerStore();
  return store.applied[pair.toUpperCase()]?.[tfId]?.settings || {};
}
