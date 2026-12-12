import type { DerivCandle } from "./derivClient";
import {
  EXTRA_BINARY_STRATEGIES,
  EXTRA_BINARY_STRATEGY_IDS,
  evaluateExtraBinaryStrategies,
} from "./binaryStrategiesExtra";

export type ExtraBinaryStrategyId = (typeof EXTRA_BINARY_STRATEGY_IDS)[number];

export type BinaryStrategyId =
  | "LIQUIDITY_SWEEP"
  | "SQUEEZE_POP"
  | "TRIPLE_EXHAUSTION"
  | "VWAP_EMA_PULLBACK"
  | "FVG_ENGULFING"
  | "MICRO_BOX_RETEST"
  | "STOCH_RSI_SNAP"
  | "MACD_ZERO_CROSS"
  | "PINBAR_REJECTION"
  | "RSI_DIVERGENCE"
  | "ORDER_BLOCK_SWEEP"
  | "BB_EXTREME_SNAPBACK"
  | "EMA_RIBBON_SNIPER"
  | "DOUBLE_WICK_REVERSAL"
  | ExtraBinaryStrategyId;

export type BinaryTimeframe =
  | "1m"
  | "2m"
  | "3m"
  | "4m"
  | "5m"
  | "6m"
  | "7m"
  | "8m"
  | "9m"
  | "10m"
  | "15m"
  | "1h";
export type BinaryDirection = "CALL" | "PUT" | "NEUTRAL";
export type MarketRegime = "TRENDING_UP" | "TRENDING_DOWN" | "RANGING" | "SQUEEZE";
export type BinaryExecutionMode = "OR_MODE" | "CONFLUENCE_MODE";

export const ALL_TIMEFRAMES: Array<{
  id: BinaryTimeframe;
  label: string;
  granularitySec: number;
  minutes: number;
}> = [
  { id: "1m", label: "1m", granularitySec: 60, minutes: 1 },
  { id: "2m", label: "2m", granularitySec: 120, minutes: 2 },
  { id: "3m", label: "3m", granularitySec: 180, minutes: 3 },
  { id: "4m", label: "4m", granularitySec: 240, minutes: 4 },
  { id: "5m", label: "5m", granularitySec: 300, minutes: 5 },
  { id: "6m", label: "6m", granularitySec: 360, minutes: 6 },
  { id: "7m", label: "7m", granularitySec: 420, minutes: 7 },
  { id: "8m", label: "8m", granularitySec: 480, minutes: 8 },
  { id: "9m", label: "9m", granularitySec: 540, minutes: 9 },
  { id: "10m", label: "10m", granularitySec: 600, minutes: 10 },
  { id: "15m", label: "15m", granularitySec: 900, minutes: 15 },
  { id: "1h", label: "1h", granularitySec: 3600, minutes: 60 },
];

export type StrategyGrade = "S" | "A" | "B" | "C" | "F";

export function gradeStrategy(winRatePct: number, trades: number): StrategyGrade {
  if (trades < 8) return "C";
  if (winRatePct >= 68) return "S";
  if (winRatePct >= 60) return "A";
  if (winRatePct >= 54.5) return "B";
  if (winRatePct >= 49) return "C";
  return "F";
}

export function timeframeToGranularitySec(tf: BinaryTimeframe): number {
  return ALL_TIMEFRAMES.find((t) => t.id === tf)?.granularitySec ?? 60;
}

export function timeframeToMinutes(tf: BinaryTimeframe): number {
  return ALL_TIMEFRAMES.find((t) => t.id === tf)?.minutes ?? 1;
}

/**
 * Deriv lists a minimum contract duration per market (forex CALL/PUT starts at 15m, synthetics
 * start at 1m/15s). A signal whose timeframe is shorter than that minimum cannot be traded as
 * written: the order would be silently stretched to a longer expiry, so the contract no longer
 * covers the move the setup was read from. Those charts must be skipped, not stretched.
 */
export function isTimeframeTradableAtMinimum(
  tf: BinaryTimeframe,
  minDurationMinutes: number
): boolean {
  if (!Number.isFinite(minDurationMinutes) || minDurationMinutes <= 0) return true;
  return timeframeToMinutes(tf) >= minDurationMinutes;
}

export interface BinaryStrategyMeta {
  id: BinaryStrategyId;
  name: string;
  shortName: string;
  defaultExpiryCandles: number;
  regimeFit: string;
  summary: string;
}

export const ALL_BINARY_STRATEGIES: BinaryStrategyMeta[] = [
  {
    id: "LIQUIDITY_SWEEP",
    name: "Liquidity Sweep + Rejection Wick",
    shortName: "Liquidity Sweep",
    defaultExpiryCandles: 1,
    regimeFit: "Ranging / Reversal",
    summary: "15-bar swing high/low sweep closing back inside with >= 55% rejection wick.",
  },
  {
    id: "SQUEEZE_POP",
    name: "Bollinger + Keltner Squeeze Pop",
    shortName: "Squeeze Pop",
    defaultExpiryCandles: 2,
    regimeFit: "Squeeze Breakout",
    summary: "BB(20,2) compressed inside Keltner(20,1.5) for 3+ bars, popping with >1.5x avg body.",
  },
  {
    id: "TRIPLE_EXHAUSTION",
    name: "Triple-Exhaustion Extreme Bounce",
    shortName: "Triple Exhaustion",
    defaultExpiryCandles: 1,
    regimeFit: "Extreme Mean Reversion",
    summary: "3+ consecutive candles closing outside BB(20,2.5) with RSI(7) > 82 or < 18.",
  },
  {
    id: "VWAP_EMA_PULLBACK",
    name: "VWAP + 9/21 EMA Micro-Pullback",
    shortName: "VWAP EMA Pullback",
    defaultExpiryCandles: 2,
    regimeFit: "Trending (ADX > 22)",
    summary: "Trend continuation pullback to EMA(9) or VWAP with RSI(7) reset & confirmation candle.",
  },
  {
    id: "FVG_ENGULFING",
    name: "Fair Value Gap Tap + Engulfing",
    shortName: "FVG Engulfing",
    defaultExpiryCandles: 3,
    regimeFit: "Smart Money Reaction",
    summary: "Price taps an unmitigated 3-candle Fair Value Gap and prints an engulfing candle.",
  },
  {
    id: "MICRO_BOX_RETEST",
    name: "10-Bar Micro-Box Breakout & Retest",
    shortName: "Micro-Box Retest",
    defaultExpiryCandles: 3,
    regimeFit: "Breakout Continuation",
    summary: "Tight 12-bar box breakout & retest aligned with EMA(9/21/50) and ADX > 22.",
  },
  {
    id: "STOCH_RSI_SNAP",
    name: "Stochastic + RSI(7) Dual Oscillator Snap",
    shortName: "Stoch RSI Snap",
    defaultExpiryCandles: 1,
    regimeFit: "Ranging / Mean Reversion",
    summary: "Stochastic(5,3,3) & RSI(7) cross out of deep <22 / >78 zones near Bollinger edges.",
  },
  {
    id: "MACD_ZERO_CROSS",
    name: "MACD Zero-Line Momentum Flip",
    shortName: "MACD Zero Flip",
    defaultExpiryCandles: 3,
    regimeFit: "Trending Momentum",
    summary: "MACD(12,26,9) histogram flips across zero with EMA(9/21) & ADX > 20.",
  },
  {
    id: "PINBAR_REJECTION",
    name: "Institutional Pinbar Rejection",
    shortName: "Pinbar Rejection",
    defaultExpiryCandles: 2,
    regimeFit: "Support / Resistance",
    summary: "Long-wick (>=65%) pinbar rejecting Bollinger Band or EMA(21) dynamic S/R.",
  },
  {
    id: "RSI_DIVERGENCE",
    name: "RSI(7) Swing Divergence Reversal",
    shortName: "RSI Divergence",
    defaultExpiryCandles: 2,
    regimeFit: "Exhaustion Reversal",
    summary: "10-bar price vs RSI(7) bullish/bearish divergence confirmed by directional close.",
  },
  {
    id: "ORDER_BLOCK_SWEEP",
    name: "Order Block + Liquidity Sweep Sniper",
    shortName: "Order Block Sweep",
    defaultExpiryCandles: 2,
    regimeFit: "Institutional Reversal",
    summary: "20-bar sweep tapping an unmitigated impulse Order Block with RSI extreme & rejection wick.",
  },
  {
    id: "BB_EXTREME_SNAPBACK",
    name: "BB(2.75) Extreme Spike Snapback",
    shortName: "BB 2.75 Snapback",
    defaultExpiryCandles: 1,
    regimeFit: "Extreme Mean Reversion",
    summary: "Rare >2.75-sigma Bollinger spike with >=50% rejection wick and RSI(7) < 20 or > 80.",
  },
  {
    id: "EMA_RIBBON_SNIPER",
    name: "EMA(9/21/50) Trend Pullback Sniper",
    shortName: "EMA Ribbon Sniper",
    defaultExpiryCandles: 2,
    regimeFit: "Strong Trend (ADX > 24)",
    summary: "Strict EMA(9>21>50) trend pullback to EMA(21) with strong engulfing/wick confirmation.",
  },
  {
    id: "DOUBLE_WICK_REVERSAL",
    name: "Dual-Candle Rejection Exhaustion",
    shortName: "Double Wick Flip",
    defaultExpiryCandles: 1,
    regimeFit: "Support / Resistance",
    summary: "Two consecutive rejection wicks (>=48%) at Bollinger extreme with RSI(7) hook.",
  },
  ...EXTRA_BINARY_STRATEGIES,
];

// Backward-compatible alias
export const BINARY_STRATEGIES = ALL_BINARY_STRATEGIES;

export interface StrategyVote {
  strategyId: BinaryStrategyId;
  direction: Exclude<BinaryDirection, "NEUTRAL">;
  confidence: number;
  expiryCandles: number;
  reason: string;
}

export interface BinaryIndicatorSnapshot {
  price: number;
  ema9: number;
  ema21: number;
  vwap: number;
  rsi7: number;
  adx14: number;
  bbUpper20: number;
  bbLower20: number;
  bbWidthPct: number;
  kcUpper: number;
  kcLower: number;
  regime: MarketRegime;
}

export interface BinarySignalResult {
  direction: BinaryDirection;
  confidence: number; // 0 - 100
  recommendedExpiryCandles: number;
  recommendedExpiryMinutes: number;
  strategyUsed: BinaryStrategyId;
  agreeingStrategies: BinaryStrategyId[];
  votes: StrategyVote[];
  reasons: string[];
  regime: MarketRegime;
  indicators: BinaryIndicatorSnapshot;
  timestamp: number;
}

export function calcEMAArray(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

export function calcRSIArray(closes: number[], period: number): number[] {
  if (closes.length < period + 1) return closes.map(() => 50);
  const out: number[] = new Array(closes.length).fill(50);
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function calcATRArray(candles: DerivCandle[], period = 20): number[] {
  if (candles.length === 0) return [];
  const trs: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  return calcEMAArray(trs, period);
}

function calcBollingerAt(closes: number[], endIdx: number, period = 20, mult = 2.0) {
  const start = Math.max(0, endIdx - period + 1);
  const slice = closes.slice(start, endIdx + 1);
  const n = slice.length || 1;
  const mean = slice.reduce((a, b) => a + b, 0) / n;
  const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const std = Math.sqrt(variance);
  const upper = mean + mult * std;
  const lower = mean - mult * std;
  const widthPct = mean === 0 ? 0 : ((upper - lower) / mean) * 100;
  return { upper, middle: mean, lower, widthPct };
}

export function calcADX(candles: DerivCandle[], period = 14): number {
  if (candles.length < period * 2) return 15;
  const trs: number[] = [];
  const plusDM: number[] = [];
  const minusDM: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
    const upMove = curr.high - prev.high;
    const downMove = prev.low - curr.low;
    trs.push(tr);
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
  }

  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let pDM = plusDM.slice(0, period).reduce((a, b) => a + b, 0);
  let mDM = minusDM.slice(0, period).reduce((a, b) => a + b, 0);

  const dxList: number[] = [];
  for (let i = period; i < trs.length; i++) {
    atr = atr - atr / period + trs[i];
    pDM = pDM - pDM / period + plusDM[i];
    mDM = mDM - mDM / period + minusDM[i];
    const pDI = atr === 0 ? 0 : (pDM / atr) * 100;
    const mDI = atr === 0 ? 0 : (mDM / atr) * 100;
    const sum = pDI + mDI;
    dxList.push(sum === 0 ? 0 : (Math.abs(pDI - mDI) / sum) * 100);
  }
  if (dxList.length === 0) return 15;
  const recent = dxList.slice(-period);
  return recent.reduce((a, b) => a + b, 0) / recent.length;
}

function calcRollingVWAP(candles: DerivCandle[], lookback = 30): number {
  const slice = candles.slice(-lookback);
  if (slice.length === 0) return 0;
  let pvSum = 0;
  let vSum = 0;
  for (const c of slice) {
    const typical = (c.high + c.low + c.close) / 3;
    // Deriv ticks_history candles don't include volume; approximate activity weight with true range
    const weight = Math.max(c.high - c.low, 1e-6);
    pvSum += typical * weight;
    vSum += weight;
  }
  return vSum === 0 ? slice[slice.length - 1].close : pvSum / vSum;
}

export function computeHtfTrendBias(
  candles: DerivCandle[]
): "BULLISH" | "BEARISH" | "NEUTRAL" {
  if (candles.length < 30) return "NEUTRAL";
  const closes = candles.map((c) => c.close);
  const ema9Arr = calcEMAArray(closes, 9);
  const ema21Arr = calcEMAArray(closes, 21);
  const idx = candles.length - 1;
  const adx = calcADX(candles, 14);
  if (adx < 22) return "NEUTRAL";
  if (ema9Arr[idx] > ema21Arr[idx]) return "BULLISH";
  if (ema9Arr[idx] < ema21Arr[idx]) return "BEARISH";
  return "NEUTRAL";
}

const MEAN_REVERSION_STRATEGIES = new Set<BinaryStrategyId>([
  "TRIPLE_EXHAUSTION",
  "LIQUIDITY_SWEEP",
  "DOUBLE_WICK_REVERSAL",
  "BB_EXTREME_SNAPBACK",
  "STOCH_RSI_SNAP",
  "RSI_DIVERGENCE",
]);

export function analyzeBinarySignal(
  rawCandles: DerivCandle[],
  options?: {
    enabledStrategies?: BinaryStrategyId[];
    executionMode?: BinaryExecutionMode;
    minConfidence?: number;
    timeframe?: BinaryTimeframe;
    expiryCandlesOverride?: number;
    htfBias?: "BULLISH" | "BEARISH" | "NEUTRAL";
    useClosedCandle?: boolean;
    strategyWeights?: Partial<Record<BinaryStrategyId, number>>;
  }
): BinarySignalResult {
  const candles =
    options?.useClosedCandle && rawCandles.length >= 36
      ? rawCandles.slice(0, -1)
      : rawCandles;
  const tf = options?.timeframe ?? "1m";
  const tfMinutes = timeframeToMinutes(tf);
  if (options?.enabledStrategies && options.enabledStrategies.length === 0) {
    const price = candles[candles.length - 1]?.close ?? 0;
    return {
      direction: "NEUTRAL",
      confidence: 0,
      recommendedExpiryCandles: options?.expiryCandlesOverride || 1,
      recommendedExpiryMinutes: (options?.expiryCandlesOverride || 1) * tfMinutes,
      strategyUsed: "LIQUIDITY_SWEEP",
      agreeingStrategies: [],
      votes: [],
      reasons: [`No winning strategies enabled for ${tf} on this market`],
      regime: "RANGING",
      indicators: {
        price, ema9: price, ema21: price, vwap: price, rsi7: 50, adx14: 15,
        bbUpper20: price, bbLower20: price, bbWidthPct: 0, kcUpper: price, kcLower: price, regime: "RANGING",
      },
      timestamp: Date.now(),
    };
  }
  const enabledSet = new Set<BinaryStrategyId>(
    options?.enabledStrategies && options.enabledStrategies.length > 0
      ? options.enabledStrategies
      : ALL_BINARY_STRATEGIES.map((s) => s.id)
  );
  const execMode: BinaryExecutionMode = options?.executionMode ?? "OR_MODE";
  const minConfidence = options?.minConfidence ?? 65;

  const emptyResult = (reason: string): BinarySignalResult => {
    const price = candles[candles.length - 1]?.close ?? 0;
    return {
      direction: "NEUTRAL",
      confidence: 0,
      recommendedExpiryCandles: options?.expiryCandlesOverride || 1,
      recommendedExpiryMinutes: (options?.expiryCandlesOverride || 1) * tfMinutes,
      strategyUsed: "LIQUIDITY_SWEEP",
      agreeingStrategies: [],
      votes: [],
      reasons: [reason],
      regime: "RANGING",
      indicators: {
        price,
        ema9: price,
        ema21: price,
        vwap: price,
        rsi7: 50,
        adx14: 15,
        bbUpper20: price,
        bbLower20: price,
        bbWidthPct: 0,
        kcUpper: price,
        kcLower: price,
        regime: "RANGING",
      },
      timestamp: Date.now(),
    };
  };

  if (candles.length < 35) {
    return emptyResult("Waiting for sufficient candle history (need 35+ candles)");
  }

  // Dead-Volatility / Flat-Doji Filter: skip ultra-compressed noise where 1-tick randomness dominates
  if (candles.length >= 50) {
    const recent5 = candles.slice(-5);
    const base50 = candles.slice(-50);
    const avg5Range =
      recent5.reduce((s, c) => s + Math.max(c.high - c.low, 0), 0) / recent5.length;
    const avg50Range =
      base50.reduce((s, c) => s + Math.max(c.high - c.low, 0), 0) / base50.length;
    if (avg50Range > 0 && avg5Range < avg50Range * 0.15) {
      return emptyResult("Dead volatility / flatline (<15% of 50-bar range) — skipped");
    }
  }

  const closes = candles.map((c) => c.close);
  const idx = candles.length - 1;
  const curr = candles[idx];
  const prev = candles[idx - 1];

  const ema9Arr = calcEMAArray(closes, 9);
  const ema21Arr = calcEMAArray(closes, 21);
  const ema50Arr = calcEMAArray(closes, 50);
  const ema20Arr = calcEMAArray(closes, 20);
  const atr20Arr = calcATRArray(candles, 20);
  const rsi7Arr = calcRSIArray(closes, 7);
  const adx14 = calcADX(candles, 14);
  const vwap = calcRollingVWAP(candles, 30);

  const ema9 = ema9Arr[idx];
  const ema21 = ema21Arr[idx];
  const ema50 = ema50Arr[idx];
  const atr20 = Math.max(atr20Arr[idx] || 0, 1e-9);
  const rsi7 = rsi7Arr[idx];
  const prevRsi7 = rsi7Arr[idx - 1] ?? rsi7;
  const bb20 = calcBollingerAt(closes, idx, 20, 2.0);
  const kcMid = ema20Arr[idx];
  const kcAtr = atr20Arr[idx];
  const kcUpper = kcMid + 1.5 * kcAtr;
  const kcLower = kcMid - 1.5 * kcAtr;

  // Determine Market Regime
  let squeezeBars = 0;
  for (let b = idx; b >= Math.max(20, idx - 5); b--) {
    const bbB = calcBollingerAt(closes, b, 20, 2.0);
    const kU = ema20Arr[b] + 1.5 * atr20Arr[b];
    const kL = ema20Arr[b] - 1.5 * atr20Arr[b];
    if (bbB.upper < kU && bbB.lower > kL) squeezeBars++;
  }

  let regime: MarketRegime = "RANGING";
  if (squeezeBars >= 3) {
    regime = "SQUEEZE";
  } else if (adx14 > 22) {
    regime = ema9 >= ema21 ? "TRENDING_UP" : "TRENDING_DOWN";
  }

  const indicators: BinaryIndicatorSnapshot = {
    price: curr.close,
    ema9,
    ema21,
    vwap,
    rsi7: Number(rsi7.toFixed(1)),
    adx14: Number(adx14.toFixed(1)),
    bbUpper20: bb20.upper,
    bbLower20: bb20.lower,
    bbWidthPct: Number(bb20.widthPct.toFixed(3)),
    kcUpper,
    kcLower,
    regime,
  };

  const votes: StrategyVote[] = [];

  // 1. LIQUIDITY_SWEEP (20-candle swing sweep + >= 58% rejection wick + BB/RSI extreme + non-parabolic ADX)
  if (enabledSet.has("LIQUIDITY_SWEEP") && adx14 < 36) {
    const lookback = candles.slice(Math.max(0, idx - 20), idx);
    const swingHigh = Math.max(...lookback.map((c) => c.high));
    const swingLow = Math.min(...lookback.map((c) => c.low));
    const range = Math.max(curr.high - curr.low, 1e-9);
    const lowerWick = Math.min(curr.open, curr.close) - curr.low;
    const upperWick = curr.high - Math.max(curr.open, curr.close);
    const lowerWickPct = (lowerWick / range) * 100;
    const upperWickPct = (upperWick / range) * 100;

    if (
      curr.low < swingLow &&
      curr.close > swingLow &&
      lowerWickPct >= 58 &&
      range >= atr20 * 0.65 &&
      (rsi7 <= 34 || curr.low <= bb20.lower)
    ) {
      const conf = Math.min(96, Math.round(70 + (lowerWickPct - 58) * 0.6 + (rsi7 < 30 ? 10 : 0)));
      votes.push({
        strategyId: "LIQUIDITY_SWEEP",
        direction: "CALL",
        confidence: conf,
        expiryCandles: 1,
        reason: `Liquidity Sweep of 20-bar low (${swingLow.toFixed(4)}) + ${lowerWickPct.toFixed(0)}% wick + RSI7=${rsi7.toFixed(1)}`,
      });
    } else if (
      curr.high > swingHigh &&
      curr.close < swingHigh &&
      upperWickPct >= 58 &&
      range >= atr20 * 0.65 &&
      (rsi7 >= 66 || curr.high >= bb20.upper)
    ) {
      const conf = Math.min(96, Math.round(70 + (upperWickPct - 58) * 0.6 + (rsi7 > 70 ? 10 : 0)));
      votes.push({
        strategyId: "LIQUIDITY_SWEEP",
        direction: "PUT",
        confidence: conf,
        expiryCandles: 1,
        reason: `Liquidity Sweep of 20-bar high (${swingHigh.toFixed(4)}) + ${upperWickPct.toFixed(0)}% wick + RSI7=${rsi7.toFixed(1)}`,
      });
    }
  }

  // 2. SQUEEZE_POP (BB inside KC >= 4 bars, breakout body > 1.6x avg, EMA9/21 & RSI momentum aligned)
  if (enabledSet.has("SQUEEZE_POP")) {
    let priorSqueezeCount = 0;
    for (let b = idx - 1; b >= Math.max(20, idx - 7); b--) {
      const bbB = calcBollingerAt(closes, b, 20, 2.0);
      const kU = ema20Arr[b] + 1.5 * atr20Arr[b];
      const kL = ema20Arr[b] - 1.5 * atr20Arr[b];
      if (bbB.upper <= kU && bbB.lower >= kL) {
        priorSqueezeCount++;
      } else {
        break;
      }
    }
    const avgBody =
      candles
        .slice(idx - 10, idx)
        .reduce((s, c) => s + Math.abs(c.close - c.open), 0) / 10;
    const currBody = Math.abs(curr.close - curr.open);

    if (priorSqueezeCount >= 4 && currBody > avgBody * 1.6) {
      if (curr.close > bb20.upper && curr.close > kcUpper && ema9 > ema21 && rsi7 > 58 && rsi7 < 84) {
        votes.push({
          strategyId: "SQUEEZE_POP",
          direction: "CALL",
          confidence: Math.min(95, Math.round(76 + priorSqueezeCount * 3)),
          expiryCandles: 2,
          reason: `Squeeze Pop UP after ${priorSqueezeCount} compressed bars (body ${(currBody / Math.max(avgBody, 1e-9)).toFixed(1)}x avg)`,
        });
      } else if (curr.close < bb20.lower && curr.close < kcLower && ema9 < ema21 && rsi7 < 42 && rsi7 > 16) {
        votes.push({
          strategyId: "SQUEEZE_POP",
          direction: "PUT",
          confidence: Math.min(95, Math.round(76 + priorSqueezeCount * 3)),
          expiryCandles: 2,
          reason: `Squeeze Pop DOWN after ${priorSqueezeCount} compressed bars (body ${(currBody / Math.max(avgBody, 1e-9)).toFixed(1)}x avg)`,
        });
      }
    }
  }

  // 3. TRIPLE_EXHAUSTION (>= 3 consecutive candles outside BB(20,2.4) + extreme RSI(7))
  if (enabledSet.has("TRIPLE_EXHAUSTION")) {
    const c1 = candles[idx - 2];
    const c2 = candles[idx - 1];
    const c3 = curr;
    const bb1 = calcBollingerAt(closes, idx - 2, 20, 2.4);
    const bb2 = calcBollingerAt(closes, idx - 1, 20, 2.4);
    const bb3 = calcBollingerAt(closes, idx, 20, 2.4);

    const threeGreenOut =
      c1.close > c1.open &&
      c2.close > c2.open &&
      c3.close > c3.open &&
      c1.close > bb1.upper &&
      c2.close > bb2.upper &&
      c3.close > bb3.upper;

    const threeRedOut =
      c1.close < c1.open &&
      c2.close < c2.open &&
      c3.close < c3.open &&
      c1.close < bb1.lower &&
      c2.close < bb2.lower &&
      c3.close < bb3.lower;

    if (threeGreenOut && rsi7 > 83) {
      votes.push({
        strategyId: "TRIPLE_EXHAUSTION",
        direction: "PUT",
        confidence: Math.min(96, Math.round(78 + (rsi7 - 83) * 1.1)),
        expiryCandles: 1,
        reason: `Triple-Exhaustion UP outside BB(2.4) + RSI(7)=${rsi7.toFixed(1)} (>83)`,
      });
    } else if (threeRedOut && rsi7 < 17) {
      votes.push({
        strategyId: "TRIPLE_EXHAUSTION",
        direction: "CALL",
        confidence: Math.min(96, Math.round(78 + (17 - rsi7) * 1.1)),
        expiryCandles: 1,
        reason: `Triple-Exhaustion DOWN outside BB(2.4) + RSI(7)=${rsi7.toFixed(1)} (<17)`,
      });
    }
  }

  // 4. VWAP_EMA_PULLBACK (ADX > 24, EMA9>21>50 macro stack + VWAP pullback + RSI(7) hook + strong body)
  if (enabledSet.has("VWAP_EMA_PULLBACK") && adx14 > 24) {
    const bullTrend = ema9 > ema21 && ema21 > ema50 && curr.close > vwap;
    const bearTrend = ema9 < ema21 && ema21 < ema50 && curr.close < vwap;
    const body = Math.abs(curr.close - curr.open);

    if (
      bullTrend &&
      (prev.low <= ema9Arr[idx - 1] * 1.0008 || prev.low <= vwap * 1.0008) &&
      prevRsi7 < 38 &&
      rsi7 > prevRsi7 &&
      curr.close > curr.open &&
      body >= atr20 * 0.45
    ) {
      votes.push({
        strategyId: "VWAP_EMA_PULLBACK",
        direction: "CALL",
        confidence: Math.min(94, Math.round(73 + Math.min(adx14 - 24, 18))),
        expiryCandles: 2,
        reason: `VWAP + 9/21/50 EMA Bullish Pullback (ADX=${adx14.toFixed(1)}, RSI7=${rsi7.toFixed(1)})`,
      });
    } else if (
      bearTrend &&
      (prev.high >= ema9Arr[idx - 1] * 0.9992 || prev.high >= vwap * 0.9992) &&
      prevRsi7 > 62 &&
      rsi7 < prevRsi7 &&
      curr.close < curr.open &&
      body >= atr20 * 0.45
    ) {
      votes.push({
        strategyId: "VWAP_EMA_PULLBACK",
        direction: "PUT",
        confidence: Math.min(94, Math.round(73 + Math.min(adx14 - 24, 18))),
        expiryCandles: 2,
        reason: `VWAP + 9/21/50 EMA Bearish Pullback (ADX=${adx14.toFixed(1)}, RSI7=${rsi7.toFixed(1)})`,
      });
    }
  }

  // 5. FVG_ENGULFING (Significant FVG >= 0.45*ATR + EMA21/50 trend alignment + strong engulfing)
  if (enabledSet.has("FVG_ENGULFING")) {
    const body = Math.abs(curr.close - curr.open);
    const bullEngulfing =
      curr.close > curr.open &&
      prev.close < prev.open &&
      curr.close >= prev.open &&
      curr.open <= prev.close &&
      body >= atr20 * 0.65 &&
      ema21 > ema50 &&
      rsi7 < 66;
    const bearEngulfing =
      curr.close < curr.open &&
      prev.close > prev.open &&
      curr.close <= prev.open &&
      curr.open >= prev.close &&
      body >= atr20 * 0.65 &&
      ema21 < ema50 &&
      rsi7 > 34;

    if (bullEngulfing) {
      for (let k = idx - 2; k >= Math.max(2, idx - 18); k--) {
        const gapLow = candles[k - 2].high;
        const gapHigh = candles[k].low;
        if (gapHigh - gapLow >= atr20 * 0.45) {
          if (curr.low <= gapHigh && curr.close >= gapLow) {
            votes.push({
              strategyId: "FVG_ENGULFING",
              direction: "CALL",
              confidence: 78,
              expiryCandles: 3,
              reason: `Trend-Aligned Bullish FVG tap (${gapLow.toFixed(4)}-${gapHigh.toFixed(4)}) + Strong Engulfing`,
            });
            break;
          }
        }
      }
    } else if (bearEngulfing) {
      for (let k = idx - 2; k >= Math.max(2, idx - 18); k--) {
        const gapHigh = candles[k - 2].low;
        const gapLow = candles[k].high;
        if (gapHigh - gapLow >= atr20 * 0.45) {
          if (curr.high >= gapLow && curr.close <= gapHigh) {
            votes.push({
              strategyId: "FVG_ENGULFING",
              direction: "PUT",
              confidence: 78,
              expiryCandles: 3,
              reason: `Trend-Aligned Bearish FVG tap (${gapLow.toFixed(4)}-${gapHigh.toFixed(4)}) + Strong Engulfing`,
            });
            break;
          }
        }
      }
    }
  }

  // 6. MICRO_BOX_RETEST (Tight 12-bar box <= 2.2*ATR + breakout + retest + EMA9>21>50 & ADX > 22)
  if (enabledSet.has("MICRO_BOX_RETEST") && adx14 > 22) {
    const boxSlice = candles.slice(Math.max(0, idx - 13), idx - 1);
    const boxHigh = Math.max(...boxSlice.map((c) => c.high));
    const boxLow = Math.min(...boxSlice.map((c) => c.low));
    const boxHeight = boxHigh - boxLow;

    if (boxHeight > 0 && boxHeight <= atr20 * 2.4) {
      if (
        ema9 > ema21 &&
        ema21 > ema50 &&
        prev.close > boxHigh &&
        prev.open <= boxHigh &&
        curr.low <= boxHigh * 1.0006 &&
        curr.close > boxHigh &&
        curr.close > curr.open &&
        rsi7 < 72
      ) {
        votes.push({
          strategyId: "MICRO_BOX_RETEST",
          direction: "CALL",
          confidence: 79,
          expiryCandles: 3,
          reason: `Tight Micro-Box Bullish Breakout & Retest above ${boxHigh.toFixed(4)} (ADX=${adx14.toFixed(1)})`,
        });
      } else if (
        ema9 < ema21 &&
        ema21 < ema50 &&
        prev.close < boxLow &&
        prev.open >= boxLow &&
        curr.high >= boxLow * 0.9994 &&
        curr.close < boxLow &&
        curr.close < curr.open &&
        rsi7 > 28
      ) {
        votes.push({
          strategyId: "MICRO_BOX_RETEST",
          direction: "PUT",
          confidence: 79,
          expiryCandles: 3,
          reason: `Tight Micro-Box Bearish Breakdown & Retest below ${boxLow.toFixed(4)} (ADX=${adx14.toFixed(1)})`,
        });
      }
    }
  }

  // 7. STOCH_RSI_SNAP (Stochastic(5,3,3) + RSI(7) dual oscillator cross in ranging market)
  if (enabledSet.has("STOCH_RSI_SNAP") && adx14 < 28 && idx >= 12) {
    // Compute Stochastic(5,3,3) for curr and prev
    const kRaw: number[] = [];
    for (let b = idx - 5; b <= idx; b++) {
      let hi = -Infinity;
      let lo = Infinity;
      for (let j = b - 4; j <= b; j++) {
        if (candles[j].high > hi) hi = candles[j].high;
        if (candles[j].low < lo) lo = candles[j].low;
      }
      kRaw.push(hi === lo ? 50 : ((candles[b].close - lo) / (hi - lo)) * 100);
    }
    const kSmooth = (kRaw[3] + kRaw[4] + kRaw[5]) / 3;
    const prevKSmooth = (kRaw[2] + kRaw[3] + kRaw[4]) / 3;
    const dCurr = (kRaw[1] + kRaw[2] + kRaw[3] + kRaw[4] + kRaw[5]) / 5;

    if (kSmooth < 26 && kSmooth > prevKSmooth && kSmooth > dCurr && prevRsi7 < 26 && rsi7 > prevRsi7 && curr.close <= bb20.middle) {
      votes.push({
        strategyId: "STOCH_RSI_SNAP",
        direction: "CALL",
        confidence: 76,
        expiryCandles: 1,
        reason: `Stoch(5)=${kSmooth.toFixed(0)} & RSI7=${rsi7.toFixed(1)} bullish cross from oversold`,
      });
    } else if (kSmooth > 74 && kSmooth < prevKSmooth && kSmooth < dCurr && prevRsi7 > 74 && rsi7 < prevRsi7 && curr.close >= bb20.middle) {
      votes.push({
        strategyId: "STOCH_RSI_SNAP",
        direction: "PUT",
        confidence: 76,
        expiryCandles: 1,
        reason: `Stoch(5)=${kSmooth.toFixed(0)} & RSI7=${rsi7.toFixed(1)} bearish cross from overbought`,
      });
    }
  }

  // 8. MACD_ZERO_CROSS (MACD(12,26,9) histogram zero-line flip + EMA9/21 + ADX > 20)
  if (enabledSet.has("MACD_ZERO_CROSS") && adx14 > 20) {
    const ema12 = calcEMAArray(closes, 12);
    const ema26 = calcEMAArray(closes, 26);
    const macdLine = ema12.map((v, i) => v - ema26[i]);
    const macdSig = calcEMAArray(macdLine, 9);
    const histCurr = macdLine[idx] - macdSig[idx];
    const histPrev = macdLine[idx - 1] - macdSig[idx - 1];

    if (histPrev <= 0 && histCurr > 0 && ema9 > ema21 && curr.close > curr.open && rsi7 > 50 && rsi7 < 74) {
      votes.push({
        strategyId: "MACD_ZERO_CROSS",
        direction: "CALL",
        confidence: 77,
        expiryCandles: 3,
        reason: `MACD Histogram bullish zero-cross + EMA9>EMA21 (ADX=${adx14.toFixed(1)})`,
      });
    } else if (histPrev >= 0 && histCurr < 0 && ema9 < ema21 && curr.close < curr.open && rsi7 < 50 && rsi7 > 26) {
      votes.push({
        strategyId: "MACD_ZERO_CROSS",
        direction: "PUT",
        confidence: 77,
        expiryCandles: 3,
        reason: `MACD Histogram bearish zero-cross + EMA9<EMA21 (ADX=${adx14.toFixed(1)})`,
      });
    }
  }

  // 9. PINBAR_REJECTION (Institutional >= 65% wick rejection at BB or EMA21 S/R)
  if (enabledSet.has("PINBAR_REJECTION")) {
    const range = Math.max(curr.high - curr.low, 1e-9);
    const body = Math.abs(curr.close - curr.open);
    const lowerWick = Math.min(curr.open, curr.close) - curr.low;
    const upperWick = curr.high - Math.max(curr.open, curr.close);
    const bodyRatio = body / range;

    if (
      range >= atr20 * 0.7 &&
      bodyRatio <= 0.28 &&
      lowerWick / range >= 0.65 &&
      (curr.low <= bb20.lower || (ema21 > ema50 && curr.low <= ema21)) &&
      rsi7 < 42
    ) {
      votes.push({
        strategyId: "PINBAR_REJECTION",
        direction: "CALL",
        confidence: 78,
        expiryCandles: 2,
        reason: `Bullish Pinbar (${((lowerWick / range) * 100).toFixed(0)}% lower wick) rejecting support`,
      });
    } else if (
      range >= atr20 * 0.7 &&
      bodyRatio <= 0.28 &&
      upperWick / range >= 0.65 &&
      (curr.high >= bb20.upper || (ema21 < ema50 && curr.high >= ema21)) &&
      rsi7 > 58
    ) {
      votes.push({
        strategyId: "PINBAR_REJECTION",
        direction: "PUT",
        confidence: 78,
        expiryCandles: 2,
        reason: `Bearish Pinbar (${((upperWick / range) * 100).toFixed(0)}% upper wick) rejecting resistance`,
      });
    }
  }

  // 10. RSI_DIVERGENCE (10-bar price vs RSI(7) divergence + directional confirmation candle)
  if (enabledSet.has("RSI_DIVERGENCE") && idx >= 15) {
    let minLow = Infinity;
    let minLowIdx = idx - 1;
    let maxHigh = -Infinity;
    let maxHighIdx = idx - 1;
    for (let k = idx - 10; k <= idx - 3; k++) {
      if (candles[k].low < minLow) {
        minLow = candles[k].low;
        minLowIdx = k;
      }
      if (candles[k].high > maxHigh) {
        maxHigh = candles[k].high;
        maxHighIdx = k;
      }
    }

    if (
      prev.low < minLow &&
      rsi7Arr[idx - 1] > rsi7Arr[minLowIdx] + 4 &&
      rsi7Arr[idx - 1] < 38 &&
      curr.close > curr.open
    ) {
      votes.push({
        strategyId: "RSI_DIVERGENCE",
        direction: "CALL",
        confidence: 77,
        expiryCandles: 2,
        reason: `Bullish RSI(7) Divergence (lower price low, higher RSI ${rsi7Arr[idx - 1].toFixed(1)})`,
      });
    } else if (
      prev.high > maxHigh &&
      rsi7Arr[idx - 1] < rsi7Arr[maxHighIdx] - 4 &&
      rsi7Arr[idx - 1] > 62 &&
      curr.close < curr.open
    ) {
      votes.push({
        strategyId: "RSI_DIVERGENCE",
        direction: "PUT",
        confidence: 77,
        expiryCandles: 2,
        reason: `Bearish RSI(7) Divergence (higher price high, lower RSI ${rsi7Arr[idx - 1].toFixed(1)})`,
      });
    }
  }

  // 11. ORDER_BLOCK_SWEEP (20-bar sweep + impulse Order Block tap + rejection wick + RSI extreme)
  if (enabledSet.has("ORDER_BLOCK_SWEEP") && idx >= 22) {
    const range = Math.max(curr.high - curr.low, 1e-9);
    const lowerWick = Math.min(curr.open, curr.close) - curr.low;
    const upperWick = curr.high - Math.max(curr.open, curr.close);
    let bullObLow = -1;
    let bullObHigh = -1;
    let bearObLow = -1;
    let bearObHigh = -1;

    for (let k = idx - 4; k >= Math.max(2, idx - 18); k--) {
      const ob = candles[k];
      const next1 = candles[k + 1];
      const next2 = candles[k + 2];
      if (
        bullObLow < 0 &&
        ob.close < ob.open &&
        next1.close > next1.open &&
        next2.close - ob.low >= atr20 * 1.6
      ) {
        bullObLow = ob.low;
        bullObHigh = ob.high;
      }
      if (
        bearObLow < 0 &&
        ob.close > ob.open &&
        next1.close < next1.open &&
        ob.high - next2.close >= atr20 * 1.6
      ) {
        bearObLow = ob.low;
        bearObHigh = ob.high;
      }
    }

    if (
      bullObLow > 0 &&
      curr.low <= bullObHigh &&
      curr.close >= bullObLow &&
      lowerWick / range >= 0.45 &&
      rsi7 <= 32
    ) {
      votes.push({
        strategyId: "ORDER_BLOCK_SWEEP",
        direction: "CALL",
        confidence: 84,
        expiryCandles: 2,
        reason: `Bullish Order Block tap (${bullObLow.toFixed(4)}) + ${(
          (lowerWick / range) *
          100
        ).toFixed(0)}% wick + RSI7=${rsi7.toFixed(1)}`,
      });
    } else if (
      bearObLow > 0 &&
      curr.high >= bearObLow &&
      curr.close <= bearObHigh &&
      upperWick / range >= 0.45 &&
      rsi7 >= 68
    ) {
      votes.push({
        strategyId: "ORDER_BLOCK_SWEEP",
        direction: "PUT",
        confidence: 84,
        expiryCandles: 2,
        reason: `Bearish Order Block tap (${bearObHigh.toFixed(4)}) + ${(
          (upperWick / range) *
          100
        ).toFixed(0)}% wick + RSI7=${rsi7.toFixed(1)}`,
      });
    }
  }

  // 12. BB_EXTREME_SNAPBACK (BB(20, 2.75) spike + rejection wick >= 50% + RSI(7) < 20 / > 80)
  if (enabledSet.has("BB_EXTREME_SNAPBACK")) {
    const bb275 = calcBollingerAt(closes, idx, 20, 2.75);
    const range = Math.max(curr.high - curr.low, 1e-9);
    const lowerWick = Math.min(curr.open, curr.close) - curr.low;
    const upperWick = curr.high - Math.max(curr.open, curr.close);

    if (curr.low < bb275.lower && lowerWick / range >= 0.5 && rsi7 <= 22) {
      votes.push({
        strategyId: "BB_EXTREME_SNAPBACK",
        direction: "CALL",
        confidence: 88,
        expiryCandles: 1,
        reason: `Extreme BB(2.75) lower spike + ${((lowerWick / range) * 100).toFixed(0)}% rejection + RSI7=${rsi7.toFixed(1)}`,
      });
    } else if (curr.high > bb275.upper && upperWick / range >= 0.5 && rsi7 >= 78) {
      votes.push({
        strategyId: "BB_EXTREME_SNAPBACK",
        direction: "PUT",
        confidence: 88,
        expiryCandles: 1,
        reason: `Extreme BB(2.75) upper spike + ${((upperWick / range) * 100).toFixed(0)}% rejection + RSI7=${rsi7.toFixed(1)}`,
      });
    }
  }

  // 13. EMA_RIBBON_SNIPER (EMA 9>21>50 alignment + ADX > 24 + EMA21 pullback + confirmation)
  if (enabledSet.has("EMA_RIBBON_SNIPER") && adx14 >= 24) {
    const range = Math.max(curr.high - curr.low, 1e-9);
    const body = Math.abs(curr.close - curr.open);
    const lowerWick = Math.min(curr.open, curr.close) - curr.low;
    const upperWick = curr.high - Math.max(curr.open, curr.close);

    if (
      ema9 > ema21 &&
      ema21 > ema50 &&
      curr.low <= ema21 * 1.0005 &&
      curr.close > ema9 &&
      curr.close > curr.open &&
      (body / range >= 0.5 || lowerWick / range >= 0.45) &&
      rsi7 >= 45 &&
      rsi7 <= 68
    ) {
      votes.push({
        strategyId: "EMA_RIBBON_SNIPER",
        direction: "CALL",
        confidence: 82,
        expiryCandles: 2,
        reason: `EMA(9/21/50) Bullish Ribbon Pullback + ADX=${adx14.toFixed(0)}`,
      });
    } else if (
      ema9 < ema21 &&
      ema21 < ema50 &&
      curr.high >= ema21 * 0.9995 &&
      curr.close < ema9 &&
      curr.close < curr.open &&
      (body / range >= 0.5 || upperWick / range >= 0.45) &&
      rsi7 <= 55 &&
      rsi7 >= 32
    ) {
      votes.push({
        strategyId: "EMA_RIBBON_SNIPER",
        direction: "PUT",
        confidence: 82,
        expiryCandles: 2,
        reason: `EMA(9/21/50) Bearish Ribbon Pullback + ADX=${adx14.toFixed(0)}`,
      });
    }
  }

  // 14. DOUBLE_WICK_REVERSAL (Two consecutive >= 48% rejection wicks at BB20 edge + RSI7 hook)
  if (enabledSet.has("DOUBLE_WICK_REVERSAL")) {
    const rCurr = Math.max(curr.high - curr.low, 1e-9);
    const rPrev = Math.max(prev.high - prev.low, 1e-9);
    const lwCurr = (Math.min(curr.open, curr.close) - curr.low) / rCurr;
    const lwPrev = (Math.min(prev.open, prev.close) - prev.low) / rPrev;
    const uwCurr = (curr.high - Math.max(curr.open, curr.close)) / rCurr;
    const uwPrev = (prev.high - Math.max(prev.open, prev.close)) / rPrev;

    if (
      lwCurr >= 0.48 &&
      lwPrev >= 0.48 &&
      Math.min(curr.low, prev.low) <= bb20.lower &&
      rsi7 <= 35 &&
      curr.close >= prev.close
    ) {
      votes.push({
        strategyId: "DOUBLE_WICK_REVERSAL",
        direction: "CALL",
        confidence: 83,
        expiryCandles: 1,
        reason: `Dual Bullish Rejection Wicks at BB lower + RSI7=${rsi7.toFixed(1)}`,
      });
    } else if (
      uwCurr >= 0.48 &&
      uwPrev >= 0.48 &&
      Math.max(curr.high, prev.high) >= bb20.upper &&
      rsi7 >= 65 &&
      curr.close <= prev.close
    ) {
      votes.push({
        strategyId: "DOUBLE_WICK_REVERSAL",
        direction: "PUT",
        confidence: 83,
        expiryCandles: 1,
        reason: `Dual Bearish Rejection Wicks at BB upper + RSI7=${rsi7.toFixed(1)}`,
      });
    }
  }

  // Evaluate 26 additional 1m-5m short-expiry binary strategies (total 40 strategies)
  const hasAnyExtra = EXTRA_BINARY_STRATEGY_IDS.some((id) => enabledSet.has(id));
  if (hasAnyExtra) {
    const ema12Arr = calcEMAArray(closes, 12);
    const ema26Arr = calcEMAArray(closes, 26);
    const macdLineArr = ema12Arr.map((v, i) => v - ema26Arr[i]);
    const macdSigArr = calcEMAArray(macdLineArr, 9);
    const mh = macdLineArr[idx] - macdSigArr[idx];
    const pmh = macdLineArr[idx - 1] - macdSigArr[idx - 1];
    const rsi14Arr = calcRSIArray(closes, 14);
    const extraVotes = evaluateExtraBinaryStrategies({
      candles,
      rsi7,
      rsi14: rsi14Arr[idx] ?? rsi7,
      bbUpper: bb20.upper,
      bbMiddle: bb20.middle,
      bbLower: bb20.lower,
      bbWidthPct: bb20.widthPct,
      atr20,
      ema9,
      ema21,
      macdHist: mh,
      prevMacdHist: pmh,
    });
    for (const ev of extraVotes) {
      if (enabledSet.has(ev.strategyId)) {
        votes.push(ev);
      }
    }
  }

  // Higher-Timeframe (5m/15m) Trend Filter: prevent 1m-3m mean-reversion from fading strong breakouts
  const htfBias = options?.htfBias ?? "NEUTRAL";
  const filteredVotes =
    htfBias !== "NEUTRAL" && tfMinutes <= 3
      ? votes.filter((v) => {
          if (!MEAN_REVERSION_STRATEGIES.has(v.strategyId)) return true;
          if (htfBias === "BULLISH" && v.direction === "PUT" && v.confidence < 92) return false;
          if (htfBias === "BEARISH" && v.direction === "CALL" && v.confidence < 92) return false;
          return true;
        })
      : votes;

  if (filteredVotes.length === 0) {
    return {
      direction: "NEUTRAL",
      confidence: 30,
      recommendedExpiryCandles: options?.expiryCandlesOverride || 1,
      recommendedExpiryMinutes: (options?.expiryCandlesOverride || 1) * tfMinutes,
      strategyUsed: "LIQUIDITY_SWEEP",
      agreeingStrategies: [],
      votes: [],
      reasons: [
        htfBias !== "NEUTRAL" && votes.length > 0
          ? `HTF ${htfBias} filter blocked counter-trend fade • Scanning ${enabledSet.size} strategies...`
          : `Regime: ${regime.replace("_", " ")} • Scanning ${enabledSet.size} active strategies...`,
      ],
      regime,
      indicators,
      timestamp: Date.now(),
    };
  }

  // Aggregate CALL vs PUT votes with calibrated strategy weighting & opposing-vote cancellation
  const FADE_ON_SPIKE = new Set<BinaryStrategyId>([
    "BB_EXTREME_SNAPBACK",
    "TRIPLE_EXHAUSTION",
    "RSI_DIVERGENCE",
    "STOCH_RSI_SNAP",
  ]);
  const currRange = Math.max(curr.high - curr.low, 0);
  const isViolentSpike = atr20 > 0 && currRange > atr20 * 3.2;

  const weightedVotes = filteredVotes
    .filter((v) => !(isViolentSpike && FADE_ON_SPIKE.has(v.strategyId)))
    .map((v) => {
      const weightDelta = options?.strategyWeights?.[v.strategyId] ?? 0;
      return {
        ...v,
        confidence: Math.min(98, Math.max(40, Math.round(v.confidence + weightDelta))),
      };
    });

  if (weightedVotes.length === 0) {
    return {
      direction: "NEUTRAL",
      confidence: 30,
      recommendedExpiryCandles: options?.expiryCandlesOverride || 1,
      recommendedExpiryMinutes: (options?.expiryCandlesOverride || 1) * tfMinutes,
      strategyUsed: "LIQUIDITY_SWEEP",
      agreeingStrategies: [],
      votes: [],
      reasons: [
        isViolentSpike
          ? `Spike candle filter (${(currRange / atr20).toFixed(1)}× ATR) blocked counter-trend fade`
          : `Regime: ${regime.replace("_", " ")} • Scanning ${enabledSet.size} active strategies...`,
      ],
      regime,
      indicators,
      timestamp: Date.now(),
    };
  }

  const callVotes = weightedVotes.filter((v) => v.direction === "CALL").sort((a, b) => b.confidence - a.confidence);
  const putVotes = weightedVotes.filter((v) => v.direction === "PUT").sort((a, b) => b.confidence - a.confidence);

  const callScore = callVotes[0] ? callVotes[0].confidence + (callVotes.length - 1) * 6 : 0;
  const putScore = putVotes[0] ? putVotes[0].confidence + (putVotes.length - 1) * 6 : 0;

  if (callVotes.length > 0 && putVotes.length > 0 && Math.abs(callScore - putScore) < 10) {
    return {
      direction: "NEUTRAL",
      confidence: 35,
      recommendedExpiryCandles: options?.expiryCandlesOverride || 1,
      recommendedExpiryMinutes: (options?.expiryCandlesOverride || 1) * tfMinutes,
      strategyUsed: callScore >= putScore ? callVotes[0].strategyId : putVotes[0].strategyId,
      agreeingStrategies: [],
      votes: weightedVotes,
      reasons: [`Conflicting signals (${callVotes.length} CALL vs ${putVotes.length} PUT) — skipped`],
      regime,
      indicators,
      timestamp: Date.now(),
    };
  }

  const winningSide: "CALL" | "PUT" = callScore >= putScore ? "CALL" : "PUT";
  const sideVotes = winningSide === "CALL" ? callVotes : putVotes;
  const opposingVotes = winningSide === "CALL" ? putVotes : callVotes;
  const lead = sideVotes[0];
  const combinedConfidence = Math.min(
    98,
    Math.max(40, lead.confidence + (sideVotes.length - 1) * 6 - opposingVotes.length * 6)
  );

  if (execMode === "CONFLUENCE_MODE") {
    const requiredAgree = enabledSet.size >= 20 ? 3 : 2;
    const ultraExtremeThreshold = Math.max(minConfidence + 10, 86);
    const passesConfluence =
      (sideVotes.length >= requiredAgree && sideVotes.length > opposingVotes.length) ||
      (sideVotes.length >= 2 && combinedConfidence >= ultraExtremeThreshold);
    if (!passesConfluence) {
      return {
        direction: "NEUTRAL",
        confidence: combinedConfidence,
        recommendedExpiryCandles: options?.expiryCandlesOverride || lead.expiryCandles,
        recommendedExpiryMinutes: (options?.expiryCandlesOverride || lead.expiryCandles) * tfMinutes,
        strategyUsed: lead.strategyId,
        agreeingStrategies: sideVotes.map((v) => v.strategyId),
        votes,
        reasons: [
          `Confluence filter: ${sideVotes.length}/${requiredAgree} strategies (${combinedConfidence}% < ${ultraExtremeThreshold}%)`,
        ],
        regime,
        indicators,
        timestamp: Date.now(),
      };
    }
  }

  const expiryCandles =
    options?.expiryCandlesOverride || (tfMinutes >= 2 ? 1 : lead.expiryCandles);
  const recommendedExpiryMinutes =
    tfMinutes >= 2 ? tfMinutes : Math.min(expiryCandles * tfMinutes, 5);

  return {
    direction: winningSide,
    confidence: combinedConfidence,
    recommendedExpiryCandles: expiryCandles,
    recommendedExpiryMinutes,
    strategyUsed: lead.strategyId,
    agreeingStrategies: sideVotes.map((v) => v.strategyId),
    votes,
    reasons: sideVotes.map((v) => v.reason),
    regime,
    indicators,
    timestamp: Date.now(),
  };
}
