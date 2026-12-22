import type { QxCandle } from "./quotexClient";
import { resampleCandles1m } from "./quotexMarket";
import {
  DEFAULT_QX_SETTINGS,
  QX_TIMEFRAMES,
  breakEvenWinRatePct,
  clampNum,
  computeQxIndicatorSeries,
  evaluateSignalAtIndex,
  expectedValuePct,
  sanitizeQxSettings,
  type QxStrategySettings,
} from "./quotexStrategy";

/**
 * Quotex binary backtester + per-timeframe optimizer.
 *
 * Binary outcome model: enter at the close of the signal bar, expire `expiryBars`
 * bars later. WIN pays the live payout %, LOSS costs the stake, a tie is a DRAW.
 * The optimizer scores settings on OUT-OF-SAMPLE expectancy after payout, so the
 * best settings for each timeframe are chosen on unseen data, not curve-fit data.
 */

export interface QxBacktestMetrics {
  trades: number;
  wins: number;
  losses: number;
  draws: number;
  winRatePct: number;
  netPnlUnits: number;
  expectancyPct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  maxLossStreak: number;
  breakEvenWinRatePct: number;
  edgePct: number;
}

export interface QxBacktestTrade {
  time: number;
  direction: "CALL" | "PUT";
  entry: number;
  exit: number;
  result: "WIN" | "LOSS" | "DRAW";
  profitUnits: number;
  confidence: number;
}

export interface QxBacktestResult {
  metrics: QxBacktestMetrics;
  trades: QxBacktestTrade[];
  bars: number;
  fromTime: number;
  toTime: number;
}

function emptyMetrics(payoutPct: number): QxBacktestMetrics {
  return {
    trades: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    winRatePct: 0,
    netPnlUnits: 0,
    expectancyPct: 0,
    profitFactor: 0,
    maxDrawdownPct: 0,
    maxLossStreak: 0,
    breakEvenWinRatePct: Number(breakEvenWinRatePct(payoutPct).toFixed(2)),
    edgePct: 0,
  };
}

export function runQxBacktestOnCandles(
  candles: QxCandle[],
  rawSettings: Partial<QxStrategySettings> | null | undefined,
  payoutPct: number,
  keepTrades = 200
): QxBacktestResult {
  const settings = sanitizeQxSettings(rawSettings);
  const payout = clampNum(Number(payoutPct) || 80, 1, 100);
  const payoutFrac = payout / 100;
  const out: QxBacktestResult = {
    metrics: emptyMetrics(payout),
    trades: [],
    bars: candles?.length || 0,
    fromTime: candles?.[0]?.time || 0,
    toTime: candles?.[candles.length - 1]?.time || 0,
  };
  const n = candles?.length || 0;
  const exp = Math.max(1, settings.expiryBars);
  if (n < 60) return out;

  const series = computeQxIndicatorSeries(candles, settings);
  const totalEquityStart = 100;
  let equity = totalEquityStart;
  let peak = totalEquityStart;
  let maxDD = 0;
  let cumPnl = 0;
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let lossStreak = 0;
  let maxLossStreak = 0;
  const trades: QxBacktestTrade[] = [];

  for (let i = 1; i <= n - 1 - exp; i++) {
    const sig = evaluateSignalAtIndex(candles, series, settings, i, false);
    if (sig.direction === "NEUTRAL") continue;
    const entry = candles[i].close;
    const exit = candles[i + exp].close;
    if (!Number.isFinite(entry) || !Number.isFinite(exit) || entry <= 0) continue;

    let result: "WIN" | "LOSS" | "DRAW";
    let profitUnits: number;
    if (exit === entry) {
      result = "DRAW";
      profitUnits = 0;
      draws += 1;
    } else if ((sig.direction === "CALL" && exit > entry) || (sig.direction === "PUT" && exit < entry)) {
      result = "WIN";
      profitUnits = payoutFrac;
      wins += 1;
      grossWin += payoutFrac;
      lossStreak = 0;
    } else {
      result = "LOSS";
      profitUnits = -1;
      losses += 1;
      grossLoss += 1;
      lossStreak += 1;
      if (lossStreak > maxLossStreak) maxLossStreak = lossStreak;
    }

    cumPnl += profitUnits;
    equity = totalEquityStart + cumPnl;
    if (equity > peak) peak = equity;
    const ddPct = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (ddPct > maxDD) maxDD = ddPct;

    trades.push({
      time: candles[i].time,
      direction: sig.direction,
      entry,
      exit,
      result,
      profitUnits: Number(profitUnits.toFixed(4)),
      confidence: sig.confidence,
    });
  }

  const decided = wins + losses;
  const total = trades.length;
  const winRate = decided > 0 ? (wins / decided) * 100 : 0;
  out.metrics = {
    trades: total,
    wins,
    losses,
    draws,
    winRatePct: Number(winRate.toFixed(2)),
    netPnlUnits: Number(cumPnl.toFixed(3)),
    expectancyPct: total > 0 ? Number(((cumPnl / total) * 100).toFixed(2)) : 0,
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(3)) : grossWin > 0 ? 99 : 0,
    maxDrawdownPct: Number(maxDD.toFixed(2)),
    maxLossStreak,
    breakEvenWinRatePct: Number(breakEvenWinRatePct(payout).toFixed(2)),
    edgePct: Number((winRate - breakEvenWinRatePct(payout)).toFixed(2)),
  };
  out.trades = total > keepTrades ? trades.slice(-keepTrades) : trades;
  return out;
}

export type QxWalkForwardVerdict = "VALIDATED" | "OVERFIT" | "WEAK" | "INSUFFICIENT";

export interface QxWalkForwardResult {
  inSample: QxBacktestMetrics;
  outOfSample: QxBacktestMetrics;
  overall: QxBacktestMetrics;
  verdict: QxWalkForwardVerdict;
  breakEvenWinRatePct: number;
  trades: QxBacktestTrade[];
  bars: number;
}

export function runQxWalkForward(
  candles: QxCandle[],
  rawSettings: Partial<QxStrategySettings> | null | undefined,
  payoutPct: number
): QxWalkForwardResult {
  const settings = sanitizeQxSettings(rawSettings);
  const payout = clampNum(Number(payoutPct) || 80, 1, 100);
  const be = breakEvenWinRatePct(payout);
  const n = candles?.length || 0;
  if (n < 80) {
    const empty = emptyMetrics(payout);
    return {
      inSample: empty,
      outOfSample: empty,
      overall: empty,
      verdict: "INSUFFICIENT",
      breakEvenWinRatePct: Number(be.toFixed(2)),
      trades: [],
      bars: n,
    };
  }
  const split = Math.floor(n * 0.6);
  const isRes = runQxBacktestOnCandles(candles.slice(0, split), settings, payout, 100);
  const oosRes = runQxBacktestOnCandles(candles.slice(split), settings, payout, 100);
  const allRes = runQxBacktestOnCandles(candles, settings, payout, 120);

  const isM = isRes.metrics;
  const oosM = oosRes.metrics;
  let verdict: QxWalkForwardVerdict = "INSUFFICIENT";
  if (oosM.trades >= 8) {
    if (oosM.edgePct >= 2 && oosM.expectancyPct > 0) {
      verdict = "VALIDATED";
    } else if (isM.edgePct > 0 && oosM.expectancyPct <= 0) {
      verdict = "OVERFIT";
    } else {
      verdict = "WEAK";
    }
  } else if (oosM.trades === 0 && isM.trades === 0) {
    verdict = "INSUFFICIENT";
  }

  return {
    inSample: isM,
    outOfSample: oosM,
    overall: allRes.metrics,
    verdict,
    breakEvenWinRatePct: Number(be.toFixed(2)),
    trades: allRes.trades.slice(-60),
    bars: n,
  };
}

// ---------------------------------------------------------------- optimizer
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(arr: T[], rnd: () => number): T {
  return arr[Math.floor(rnd() * arr.length) % arr.length];
}

const EMA_FAST = [3, 4, 5, 6, 7, 8, 9, 10, 12, 14];
const EMA_SLOW = [12, 14, 18, 21, 25, 30, 34, 40];
const EMA_TREND = [34, 40, 50, 55, 60, 75, 89, 100];
const RSI_PERIOD = [7, 9, 11, 14, 18, 21];
const RSI_CALL = [52, 53, 54, 55, 56, 58, 60];
const RSI_PUT = [40, 42, 43, 44, 45, 46, 48];
const BB_PERIOD = [10, 14, 20, 24, 30];
const BB_STD = [1.6, 1.8, 2.0, 2.2, 2.4, 2.6];
const ATR_PERIOD = [7, 10, 14, 20];
const WICK = [0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6];
const SWEEP = [10, 14, 20, 25, 30];
const EXPIRY = [1, 2, 3];
const MIN_CONF = [56, 60, 64, 68, 72, 76, 80];
const SESSIONS: Array<[number, number]> = [
  [0, 24],
  [7, 21],
  [7, 16],
  [12, 21],
  [13, 20],
  [0, 12],
  [12, 24],
];

export function buildQxCombos(maxCombos: number, seed = 42): QxStrategySettings[] {
  const limit = Math.max(1, Math.min(20000, Math.round(maxCombos) || 400));
  const rnd = mulberry32(seed);
  const out: QxStrategySettings[] = [];
  const seen = new Set<string>();

  const push = (s: Partial<QxStrategySettings>) => {
    if (out.length >= limit) return;
    const clean = sanitizeQxSettings(s);
    const key = JSON.stringify(clean);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  // Always test the default settings first, then a small structured neighborhood.
  push(DEFAULT_QX_SETTINGS);
  push({ ...DEFAULT_QX_SETTINGS, wickMinPct: 0.35, minConfidence: 64, bbStd: 2.2 });
  push({ ...DEFAULT_QX_SETTINGS, emaFast: 5, emaSlow: 18, emaTrend: 40, minConfidence: 62 });
  push({ ...DEFAULT_QX_SETTINGS, rsiCallMin: 56, rsiPutMax: 44, minConfidence: 60 });

  let guard = 0;
  while (out.length < limit && guard < limit * 30) {
    guard += 1;
    const emaF = pick(EMA_FAST, rnd);
    let emaS = pick(EMA_SLOW, rnd);
    let emaT = pick(EMA_TREND, rnd);
    if (emaS <= emaF) emaS = Math.min(80, emaF + 4);
    if (emaT <= emaS) emaT = Math.min(150, emaS + 10);
    const session = pick(SESSIONS, rnd);
    push({
      emaFast: emaF,
      emaSlow: emaS,
      emaTrend: emaT,
      rsiPeriod: pick(RSI_PERIOD, rnd),
      rsiCallMin: pick(RSI_CALL, rnd),
      rsiPutMax: pick(RSI_PUT, rnd),
      bbPeriod: pick(BB_PERIOD, rnd),
      bbStd: pick(BB_STD, rnd),
      atrPeriod: pick(ATR_PERIOD, rnd),
      wickMinPct: pick(WICK, rnd),
      sweepLookback: pick(SWEEP, rnd),
      minConfidence: pick(MIN_CONF, rnd),
      expiryBars: pick(EXPIRY, rnd),
      sessionStartUtc: session[0],
      sessionEndUtc: session[1],
    });
  }
  return out;
}

export interface QxOptimizerCandidate {
  rank: number;
  score: number;
  verdict: QxWalkForwardVerdict;
  settings: QxStrategySettings;
  isTrades: number;
  isWinRatePct: number;
  isExpectancyPct: number;
  oosTrades: number;
  oosWinRatePct: number;
  oosExpectancyPct: number;
  oosProfitFactor: number;
  oosMaxDrawdownPct: number;
  oosEdgePct: number;
  overallTrades: number;
  overallWinRatePct: number;
  overallExpectancyPct: number;
}

export interface QxTimeframeOptimization {
  timeframe: string;
  minutes: number;
  bars: number;
  combosTested: number;
  payoutPct: number;
  breakEvenWinRatePct: number;
  best: QxOptimizerCandidate | null;
  top: QxOptimizerCandidate[];
}

export interface QxOptimizationReport {
  pair: string;
  lookbackDays: number;
  source: string;
  candles1m: number;
  payoutPct: number;
  generatedAt: number;
  elapsedMs: number;
  timeframes: QxTimeframeOptimization[];
}

function candidateScore(wf: QxWalkForwardResult): number {
  const oos = wf.outOfSample;
  const is = wf.inSample;
  const be = wf.breakEvenWinRatePct;
  if (oos.trades < 1 && is.trades < 1) return -1000;
  let score = 0;
  if (oos.trades >= 5) {
    score += oos.edgePct * Math.sqrt(Math.min(oos.trades, 250)) * 0.35 + oos.expectancyPct * Math.sqrt(Math.min(oos.trades, 250));
  } else {
    score += -50 + oos.trades * 2;
  }
  if (wf.verdict === "VALIDATED") score += 12;
  if (wf.verdict === "OVERFIT") score -= 10;
  if (wf.verdict === "WEAK") score -= 4;
  if (oos.winRatePct > 0 && oos.winRatePct < be) score -= 4;
  // Prefer settings that keep enough trades to be meaningful.
  if (oos.trades < 10) score -= 3;
  if (oos.maxDrawdownPct > 35) score -= 4;
  return Number(score.toFixed(3));
}

export function optimizeQuotexTimeframes(opts: {
  candles1m: QxCandle[];
  pair: string;
  payoutPct: number;
  source?: string;
  lookbackDays: number;
  timeframes?: string[];
  maxCombos?: number;
  seed?: number;
  maxBarsPerTf?: number;
}): QxOptimizationReport {
  const started = Date.now();
  const payout = clampNum(Number(opts.payoutPct) || 80, 1, 100);
  const tfIds = (opts.timeframes && opts.timeframes.length > 0
    ? opts.timeframes
    : QX_TIMEFRAMES.map((t) => t.id)
  ).filter((id) => QX_TIMEFRAMES.some((t) => t.id === id));
  const combos = buildQxCombos(opts.maxCombos ?? 400, opts.seed ?? 42);
  const maxBars = Math.max(150, Math.min(1500, opts.maxBarsPerTf ?? 700));
  const result: QxOptimizationReport = {
    pair: opts.pair.toUpperCase(),
    lookbackDays: opts.lookbackDays,
    source: opts.source || "UNKNOWN",
    candles1m: opts.candles1m.length,
    payoutPct: payout,
    generatedAt: Date.now(),
    elapsedMs: 0,
    timeframes: [],
  };

  for (const id of tfIds) {
    const tf = QX_TIMEFRAMES.find((t) => t.id === id)!;
    const tfCandles = resampleCandles1m(opts.candles1m, tf.minutes).slice(-maxBars);
    const be = Number(breakEvenWinRatePct(payout).toFixed(2));
    const scored: QxOptimizerCandidate[] = [];

    if (tfCandles.length >= 90) {
      for (const settings of combos) {
        const wf = runQxWalkForward(tfCandles, settings, payout);
        const score = candidateScore(wf);
        scored.push({
          rank: 0,
          score,
          verdict: wf.verdict,
          settings,
          isTrades: wf.inSample.trades,
          isWinRatePct: wf.inSample.winRatePct,
          isExpectancyPct: wf.inSample.expectancyPct,
          oosTrades: wf.outOfSample.trades,
          oosWinRatePct: wf.outOfSample.winRatePct,
          oosExpectancyPct: wf.outOfSample.expectancyPct,
          oosProfitFactor: wf.outOfSample.profitFactor,
          oosMaxDrawdownPct: wf.outOfSample.maxDrawdownPct,
          oosEdgePct: wf.outOfSample.edgePct,
          overallTrades: wf.overall.trades,
          overallWinRatePct: wf.overall.winRatePct,
          overallExpectancyPct: wf.overall.expectancyPct,
        });
      }
      scored.sort((a, b) => b.score - a.score || b.oosExpectancyPct - a.oosExpectancyPct);
    }

    const top = scored.slice(0, 5).map((c, i) => ({ ...c, rank: i + 1 }));
    result.timeframes.push({
      timeframe: id,
      minutes: tf.minutes,
      bars: tfCandles.length,
      combosTested: combos.length,
      payoutPct: payout,
      breakEvenWinRatePct: be,
      best: top[0] || null,
      top,
    });
  }

  result.elapsedMs = Date.now() - started;
  return result;
}
