/**
 * Quotex multi-timeframe strategy.
 *
 * One purpose-built indicator stack for the 150-chart scan (10 pairs × 15 timeframes,
 * 1m–15m). It combines trend structure, momentum, volatility bands and liquidity sweeps
 * into one score. Every parameter is tunable, so the optimizer can find the best
 * settings separately for each timeframe.
 */

export interface QxCandleLike {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export const QX_TIMEFRAMES: Array<{ id: string; label: string; minutes: number }> = Array.from(
  { length: 15 },
  (_, i) => ({ id: `${i + 1}m`, label: `${i + 1}m`, minutes: i + 1 })
);

export type QxTimeframeId = string;

export function timeframeToMinutes(tf: string): number {
  const n = parseInt(String(tf), 10);
  if (Number.isFinite(n) && n >= 1 && n <= 15) return n;
  if (/^1h$/i.test(tf)) return 60;
  return 1;
}

export interface QxStrategySettings {
  emaFast: number; // 3..21
  emaSlow: number; // 8..55
  emaTrend: number; // 21..89
  rsiPeriod: number; // 7..21
  rsiCallMin: number; // 50..70
  rsiPutMax: number; // 30..50
  bbPeriod: number; // 10..30
  bbStd: number; // 1.5..2.6
  atrPeriod: number; // 7..21
  wickMinPct: number; // 0.30..0.70
  sweepLookback: number; // 10..30
  minConfidence: number; // 55..92
  expiryBars: number; // 1..3
  sessionStartUtc: number; // 0..23
  sessionEndUtc: number; // 0..24
}

export const DEFAULT_QX_SETTINGS: QxStrategySettings = {
  emaFast: 7,
  emaSlow: 21,
  emaTrend: 50,
  rsiPeriod: 14,
  rsiCallMin: 54,
  rsiPutMax: 46,
  bbPeriod: 20,
  bbStd: 2.0,
  atrPeriod: 14,
  wickMinPct: 0.4,
  sweepLookback: 20,
  minConfidence: 68,
  expiryBars: 1,
  sessionStartUtc: 0,
  sessionEndUtc: 24,
};

export const QX_STRATEGY_ID = "QX_MULTI_TF_SNIPER";
export const QX_STRATEGY_NAME = "Multi-TF Trend + Momentum + Liquidity Sweep Sniper";

export type QxDirection = "CALL" | "PUT" | "NEUTRAL";
export type QxRegime = "TREND_UP" | "TREND_DOWN" | "RANGE" | "SQUEEZE";

export interface QxSignalIndicators {
  close: number;
  emaFast: number;
  emaSlow: number;
  emaTrend: number;
  rsi: number;
  macdHist: number;
  bbUpper: number;
  bbLower: number;
  atr: number;
  atrPct: number;
  bullScore: number;
  bearScore: number;
}

export interface QxSignalResult {
  direction: QxDirection;
  confidence: number;
  reasons: string[];
  regime: QxRegime;
  expiryBars: number;
  indicators: QxSignalIndicators;
}

export interface QxIndicatorSeries {
  emaFast: Array<number | undefined>;
  emaSlow: Array<number | undefined>;
  emaTrend: Array<number | undefined>;
  rsi: Array<number | undefined>;
  macdHist: Array<number | undefined>;
  bbUpper: Array<number | undefined>;
  bbLower: Array<number | undefined>;
  atr: Array<number | undefined>;
}

export function clampNum(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function sanitizeQxSettings(raw: Partial<QxStrategySettings> | null | undefined): QxStrategySettings {
  const s = { ...DEFAULT_QX_SETTINGS, ...(raw || {}) };
  s.emaFast = Math.round(clampNum(Number(s.emaFast) || 7, 2, 30));
  s.emaSlow = Math.round(clampNum(Number(s.emaSlow) || 21, s.emaFast + 1, 80));
  s.emaTrend = Math.round(clampNum(Number(s.emaTrend) || 50, s.emaSlow + 1, 150));
  s.rsiPeriod = Math.round(clampNum(Number(s.rsiPeriod) || 14, 5, 30));
  s.rsiCallMin = clampNum(Number(s.rsiCallMin) || 54, 50, 80);
  s.rsiPutMax = clampNum(Number(s.rsiPutMax) || 46, 20, 50);
  s.bbPeriod = Math.round(clampNum(Number(s.bbPeriod) || 20, 8, 40));
  s.bbStd = clampNum(Number(s.bbStd) || 2, 1.2, 3.5);
  s.atrPeriod = Math.round(clampNum(Number(s.atrPeriod) || 14, 5, 30));
  s.wickMinPct = clampNum(Number(s.wickMinPct) || 0.4, 0.15, 0.85);
  s.sweepLookback = Math.round(clampNum(Number(s.sweepLookback) || 20, 6, 60));
  s.minConfidence = clampNum(Number(s.minConfidence) || 68, 0, 98);
  s.expiryBars = Math.round(clampNum(Number(s.expiryBars) || 1, 1, 4));
  s.sessionStartUtc = Math.round(clampNum(Number(s.sessionStartUtc ?? 0), 0, 23));
  s.sessionEndUtc = Math.round(clampNum(Number(s.sessionEndUtc ?? 24), 0, 24));
  return s;
}

// ---------------------------------------------------------------- indicators
export function calcEMA(values: number[], period: number): Array<number | undefined> {
  const out: Array<number | undefined> = new Array(values.length);
  if (period <= 0 || values.length === 0) return out;
  const k = 2 / (period + 1);
  let ema: number | undefined;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (i < period) {
      sum += v;
      if (i === period - 1) {
        ema = sum / period;
        out[i] = ema;
      }
      continue;
    }
    ema = v * k + (ema as number) * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function calcRSI(values: number[], period: number): Array<number | undefined> {
  const out: Array<number | undefined> = new Array(values.length);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function calcATR(candles: QxCandleLike[], period: number): Array<number | undefined> {
  const out: Array<number | undefined> = new Array(candles.length);
  if (candles.length <= period) return out;
  const trs: number[] = new Array(candles.length).fill(0);
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i === 0) {
      trs[i] = c.high - c.low;
    } else {
      const p = candles[i - 1].close;
      trs[i] = Math.max(c.high - c.low, Math.abs(c.high - p), Math.abs(c.low - p));
    }
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += trs[i];
  let atr = sum / period;
  out[period] = atr;
  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

export function calcBollinger(
  values: number[],
  period: number,
  stdMult: number
): { upper: Array<number | undefined>; lower: Array<number | undefined>; mid: Array<number | undefined> } {
  const n = values.length;
  const upper: Array<number | undefined> = new Array(n);
  const lower: Array<number | undefined> = new Array(n);
  const mid: Array<number | undefined> = new Array(n);
  if (n < period) return { upper, lower, mid };
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    sum += v;
    sumSq += v * v;
    if (i >= period) {
      const old = values[i - period];
      sum -= old;
      sumSq -= old * old;
    }
    if (i >= period - 1) {
      const mean = sum / period;
      const variance = Math.max(0, sumSq / period - mean * mean);
      const sd = Math.sqrt(variance);
      mid[i] = mean;
      upper[i] = mean + stdMult * sd;
      lower[i] = mean - stdMult * sd;
    }
  }
  return { upper, lower, mid };
}

export function calcMACDHist(
  values: number[],
  fast = 12,
  slow = 26,
  signal = 9
): Array<number | undefined> {
  const ef = calcEMA(values, fast);
  const es = calcEMA(values, slow);
  const macd: number[] = new Array(values.length).fill(NaN);
  for (let i = 0; i < values.length; i++) {
    const a = ef[i];
    const b = es[i];
    if (a !== undefined && b !== undefined) macd[i] = a - b;
  }
  const startIdx = macd.findIndex((v) => Number.isFinite(v));
  if (startIdx < 0) return new Array(values.length);
  const segment = macd.slice(startIdx).map((v) => (Number.isFinite(v) ? v : 0));
  const sig = calcEMA(segment, signal);
  const out: Array<number | undefined> = new Array(values.length);
  for (let i = 0; i < segment.length; i++) {
    if (sig[i] !== undefined) out[startIdx + i] = segment[i] - (sig[i] as number);
  }
  return out;
}

function inSession(timeSec: number, startUtc: number, endUtc: number): boolean {
  if (startUtc === endUtc) return true;
  const h = Math.floor((timeSec % 86400) / 3600);
  if (startUtc < endUtc) return h >= startUtc && h < endUtc;
  return h >= startUtc || h < endUtc;
}

/** Precompute every indicator array once for a candle series. */
export function computeQxIndicatorSeries(
  candles: QxCandleLike[],
  rawSettings: Partial<QxStrategySettings> | null | undefined
): QxIndicatorSeries {
  const s = sanitizeQxSettings(rawSettings);
  const closes = candles.map((c) => c.close);
  const bb = calcBollinger(closes, s.bbPeriod, s.bbStd);
  return {
    emaFast: calcEMA(closes, s.emaFast),
    emaSlow: calcEMA(closes, s.emaSlow),
    emaTrend: calcEMA(closes, s.emaTrend),
    rsi: calcRSI(closes, s.rsiPeriod),
    macdHist: calcMACDHist(closes),
    bbUpper: bb.upper,
    bbLower: bb.lower,
    atr: calcATR(candles, s.atrPeriod),
  };
}

const EMPTY_INDICATORS: QxSignalIndicators = {
  close: 0,
  emaFast: 0,
  emaSlow: 0,
  emaTrend: 0,
  rsi: 50,
  macdHist: 0,
  bbUpper: 0,
  bbLower: 0,
  atr: 0,
  atrPct: 0,
  bullScore: 0,
  bearScore: 0,
};

/**
 * Evaluate the strategy at one bar using precomputed indicator series.
 * Used by both the live scan (last bar) and the backtester (every bar).
 */
export function evaluateSignalAtIndex(
  candles: QxCandleLike[],
  series: QxIndicatorSeries,
  rawSettings: Partial<QxStrategySettings> | null | undefined,
  idx: number,
  withReasons = true
): QxSignalResult {
  const settings = sanitizeQxSettings(rawSettings);
  const minBars = Math.max(settings.emaTrend + 2, settings.bbPeriod + 2, settings.sweepLookback + 4);
  if (!Array.isArray(candles) || idx < minBars || idx >= candles.length) {
    return {
      direction: "NEUTRAL",
      confidence: 0,
      reasons: withReasons ? ["Not enough candles"] : [],
      regime: "RANGE",
      expiryBars: settings.expiryBars,
      indicators: EMPTY_INDICATORS,
    };
  }

  const last = candles[idx];
  const close = last.close;
  const emaFast = series.emaFast[idx];
  const emaSlow = series.emaSlow[idx];
  const emaTrend = series.emaTrend[idx];
  const rsi = series.rsi[idx];
  const atr = series.atr[idx];
  const bbUpper = series.bbUpper[idx];
  const bbLower = series.bbLower[idx];
  const macdHist = series.macdHist[idx];
  const macdPrev = series.macdHist[idx - 1];

  if (
    emaFast === undefined ||
    emaSlow === undefined ||
    emaTrend === undefined ||
    rsi === undefined ||
    atr === undefined ||
    bbUpper === undefined ||
    bbLower === undefined
  ) {
    return {
      direction: "NEUTRAL",
      confidence: 0,
      reasons: withReasons ? ["Indicators warming up"] : [],
      regime: "RANGE",
      expiryBars: settings.expiryBars,
      indicators: EMPTY_INDICATORS,
    };
  }

  const reasons: string[] = [];
  let bull = 0;
  let bear = 0;
  let bullVotes = 0;
  let bearVotes = 0;

  // 1) Trend structure (EMA ribbon + slope)
  const slowPrev = series.emaSlow[idx - 3];
  const slowSlopeUp = slowPrev !== undefined && emaSlow > slowPrev;
  if (emaFast > emaSlow && emaSlow > emaTrend) {
    bull += 26;
    bullVotes += 2;
    if (withReasons) reasons.push("EMA ribbon stacked bullish");
  } else if (emaFast < emaSlow && emaSlow < emaTrend) {
    bear += 26;
    bearVotes += 2;
    if (withReasons) reasons.push("EMA ribbon stacked bearish");
  }
  if (slowSlopeUp && close > emaSlow) {
    bull += 8;
    bullVotes += 1;
  } else if (!slowSlopeUp && close < emaSlow) {
    bear += 8;
    bearVotes += 1;
  }

  // 2) Momentum (RSI zone + MACD histogram)
  if (rsi >= settings.rsiCallMin) {
    bull += 14;
    bullVotes += 1;
    if (withReasons) reasons.push(`RSI ${rsi.toFixed(1)} above ${settings.rsiCallMin.toFixed(0)}`);
  } else if (rsi <= settings.rsiPutMax) {
    bear += 14;
    bearVotes += 1;
    if (withReasons) reasons.push(`RSI ${rsi.toFixed(1)} below ${settings.rsiPutMax.toFixed(0)}`);
  }
  if (macdHist !== undefined) {
    if (macdHist > 0 && (macdPrev === undefined || macdHist >= macdPrev)) {
      bull += 12;
      bullVotes += 1;
      if (withReasons) reasons.push("MACD momentum rising");
    } else if (macdHist < 0 && (macdPrev === undefined || macdHist <= macdPrev)) {
      bear += 12;
      bearVotes += 1;
      if (withReasons) reasons.push("MACD momentum falling");
    }
  }

  // 3) Liquidity sweep + rejection wick (reversal trigger)
  const range = Math.max(1e-12, last.high - last.low);
  const lowerWickFrac = (Math.min(last.open, last.close) - last.low) / range;
  const upperWickFrac = (last.high - Math.max(last.open, last.close)) / range;
  const lbStart = Math.max(0, idx - settings.sweepLookback);
  let swingLow = Infinity;
  let swingHigh = -Infinity;
  for (let k = lbStart; k < idx; k++) {
    const c = candles[k];
    if (c.low < swingLow) swingLow = c.low;
    if (c.high > swingHigh) swingHigh = c.high;
  }
  if (last.low < swingLow && last.close > swingLow && lowerWickFrac >= settings.wickMinPct) {
    bull += 22;
    bullVotes += 2;
    if (withReasons) reasons.push("Liquidity sweep below swing low with strong rejection wick");
  }
  if (last.high > swingHigh && last.close < swingHigh && upperWickFrac >= settings.wickMinPct) {
    bear += 22;
    bearVotes += 2;
    if (withReasons) reasons.push("Liquidity sweep above swing high with strong rejection wick");
  }

  // 4) Volatility band stretch (mean-reversion confirmation)
  const bbWidth = Math.max(1e-12, bbUpper - bbLower);
  const bbPos = (close - bbLower) / bbWidth;
  if (bbPos <= 0.05 && rsi > 38) {
    bull += 10;
    bullVotes += 1;
    if (withReasons) reasons.push("Price at lower Bollinger band with RSI not collapsing");
  }
  if (bbPos >= 0.95 && rsi < 62) {
    bear += 10;
    bearVotes += 1;
    if (withReasons) reasons.push("Price at upper Bollinger band with RSI not overextended");
  }

  // 5) Candle momentum confirmation (close near the high/low of the last bar)
  const closePos = (close - last.low) / range;
  if (closePos >= 0.7 && last.close > last.open) {
    bull += 8;
    bullVotes += 1;
  } else if (closePos <= 0.3 && last.close < last.open) {
    bear += 8;
    bearVotes += 1;
  }

  const ribbonAligned =
    (emaFast > emaSlow && emaSlow > emaTrend) || (emaFast < emaSlow && emaSlow < emaTrend);
  const squeeze = bbWidth / Math.max(close, 1e-9) < 0.0025;
  const regime: QxRegime = squeeze
    ? "SQUEEZE"
    : ribbonAligned && slowSlopeUp
      ? "TREND_UP"
      : ribbonAligned
        ? "TREND_DOWN"
        : "RANGE";

  const indicators: QxSignalIndicators = {
    close,
    emaFast,
    emaSlow,
    emaTrend,
    rsi,
    macdHist: macdHist ?? 0,
    bbUpper,
    bbLower,
    atr,
    atrPct: (atr / close) * 100,
    bullScore: bull,
    bearScore: bear,
  };

  // Session filter (server UTC hour)
  if (!inSession(last.time, settings.sessionStartUtc, settings.sessionEndUtc)) {
    return {
      direction: "NEUTRAL",
      confidence: 0,
      reasons: withReasons ? ["Outside trading session"] : [],
      regime,
      expiryBars: settings.expiryBars,
      indicators,
    };
  }

  const lead = Math.max(bull, bear);
  const lag = Math.min(bull, bear);
  const diff = lead - lag;
  const winner: QxDirection = bull > bear ? "CALL" : bear > bull ? "PUT" : "NEUTRAL";
  const votes = winner === "CALL" ? bullVotes : bearVotes;
  const confidence = Math.round(clampNum(46 + diff * 0.62 + votes * 3.5, 0, 98));
  let direction: QxDirection = winner;
  if (winner === "NEUTRAL" || diff < 10 || votes < 2 || confidence < settings.minConfidence) {
    direction = "NEUTRAL";
  }

  return {
    direction,
    confidence,
    reasons: withReasons ? reasons.slice(0, 6) : [],
    regime,
    expiryBars: settings.expiryBars,
    indicators,
  };
}

/** Evaluate the strategy on the most recent bar. */
export function evaluateQuotexSignal(
  candles: QxCandleLike[],
  rawSettings: Partial<QxStrategySettings> | null | undefined
): QxSignalResult {
  if (!Array.isArray(candles) || candles.length === 0) {
    return {
      direction: "NEUTRAL",
      confidence: 0,
      reasons: ["No candles"],
      regime: "RANGE",
      expiryBars: 1,
      indicators: EMPTY_INDICATORS,
    };
  }
  const series = computeQxIndicatorSeries(candles, rawSettings);
  return evaluateSignalAtIndex(candles, series, rawSettings, candles.length - 1, true);
}

/** Payout-adjusted value of a signal: expected % change per unit staked. */
export function expectedValuePct(winRatePct: number, payoutPct: number): number {
  const p = clampNum(payoutPct, 1, 100) / 100;
  const wr = clampNum(winRatePct, 0, 100) / 100;
  return (wr * p - (1 - wr)) * 100;
}

export function breakEvenWinRatePct(payoutPct: number): number {
  const p = clampNum(payoutPct, 1, 100) / 100;
  return (1 / (1 + p)) * 100;
}
