import type { DerivCandle } from "./derivClient";

export type BinaryStrategyId =
  | "LIQUIDITY_SWEEP"
  | "SQUEEZE_POP"
  | "TRIPLE_EXHAUSTION"
  | "VWAP_EMA_PULLBACK"
  | "FVG_ENGULFING"
  | "MICRO_BOX_RETEST";

export type BinaryTimeframe = "1m" | "2m" | "3m" | "5m" | "1h";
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
  { id: "5m", label: "5m", granularitySec: 300, minutes: 5 },
  { id: "1h", label: "1h", granularitySec: 3600, minutes: 60 },
];

export function timeframeToGranularitySec(tf: BinaryTimeframe): number {
  return ALL_TIMEFRAMES.find((t) => t.id === tf)?.granularitySec ?? 60;
}

export function timeframeToMinutes(tf: BinaryTimeframe): number {
  return ALL_TIMEFRAMES.find((t) => t.id === tf)?.minutes ?? 1;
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
    summary: "Clean breakout of 10-bar range followed by a retest candle holding outside the box.",
  },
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

export function analyzeBinarySignal(
  candles: DerivCandle[],
  options?: {
    enabledStrategies?: BinaryStrategyId[];
    executionMode?: BinaryExecutionMode;
    minConfidence?: number;
    timeframe?: BinaryTimeframe;
    expiryCandlesOverride?: number;
  }
): BinarySignalResult {
  const tf = options?.timeframe ?? "1m";
  const tfMinutes = timeframeToMinutes(tf);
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

  const closes = candles.map((c) => c.close);
  const idx = candles.length - 1;
  const curr = candles[idx];
  const prev = candles[idx - 1];

  const ema9Arr = calcEMAArray(closes, 9);
  const ema21Arr = calcEMAArray(closes, 21);
  const ema20Arr = calcEMAArray(closes, 20);
  const atr20Arr = calcATRArray(candles, 20);
  const rsi7Arr = calcRSIArray(closes, 7);
  const adx14 = calcADX(candles, 14);
  const vwap = calcRollingVWAP(candles, 30);

  const ema9 = ema9Arr[idx];
  const ema21 = ema21Arr[idx];
  const rsi7 = rsi7Arr[idx];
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

  // 1. LIQUIDITY_SWEEP (15-candle swing high/low sweep + >= 55% rejection wick)
  if (enabledSet.has("LIQUIDITY_SWEEP")) {
    const lookback = candles.slice(idx - 15, idx);
    const swingHigh = Math.max(...lookback.map((c) => c.high));
    const swingLow = Math.min(...lookback.map((c) => c.low));
    const range = Math.max(curr.high - curr.low, 1e-9);
    const lowerWick = Math.min(curr.open, curr.close) - curr.low;
    const upperWick = curr.high - Math.max(curr.open, curr.close);
    const lowerWickPct = (lowerWick / range) * 100;
    const upperWickPct = (upperWick / range) * 100;

    if (curr.low < swingLow && curr.close > swingLow && lowerWickPct >= 55) {
      const conf = Math.min(96, Math.round(68 + (lowerWickPct - 55) * 0.6 + (rsi7 < 35 ? 10 : 0)));
      votes.push({
        strategyId: "LIQUIDITY_SWEEP",
        direction: "CALL",
        confidence: conf,
        expiryCandles: 1,
        reason: `Liquidity Sweep of 15-bar low (${swingLow.toFixed(4)}) + ${lowerWickPct.toFixed(0)}% rejection wick`,
      });
    } else if (curr.high > swingHigh && curr.close < swingHigh && upperWickPct >= 55) {
      const conf = Math.min(96, Math.round(68 + (upperWickPct - 55) * 0.6 + (rsi7 > 65 ? 10 : 0)));
      votes.push({
        strategyId: "LIQUIDITY_SWEEP",
        direction: "PUT",
        confidence: conf,
        expiryCandles: 1,
        reason: `Liquidity Sweep of 15-bar high (${swingHigh.toFixed(4)}) + ${upperWickPct.toFixed(0)}% rejection wick`,
      });
    }
  }

  // 2. SQUEEZE_POP (BB contracted inside KC for >= 3 prior bars, first close outside with body > 1.5x avg)
  if (enabledSet.has("SQUEEZE_POP")) {
    let priorSqueezeCount = 0;
    for (let b = idx - 1; b >= Math.max(20, idx - 6); b--) {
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

    if (priorSqueezeCount >= 3 && currBody > avgBody * 1.5) {
      if (curr.close > bb20.upper && curr.close > kcUpper) {
        votes.push({
          strategyId: "SQUEEZE_POP",
          direction: "CALL",
          confidence: Math.min(94, Math.round(74 + priorSqueezeCount * 3)),
          expiryCandles: 2,
          reason: `Squeeze Pop UP after ${priorSqueezeCount} compressed bars (body ${(currBody / Math.max(avgBody, 1e-9)).toFixed(1)}x avg)`,
        });
      } else if (curr.close < bb20.lower && curr.close < kcLower) {
        votes.push({
          strategyId: "SQUEEZE_POP",
          direction: "PUT",
          confidence: Math.min(94, Math.round(74 + priorSqueezeCount * 3)),
          expiryCandles: 2,
          reason: `Squeeze Pop DOWN after ${priorSqueezeCount} compressed bars (body ${(currBody / Math.max(avgBody, 1e-9)).toFixed(1)}x avg)`,
        });
      }
    }
  }

  // 3. TRIPLE_EXHAUSTION (>= 3 consecutive candles closing outside BB(20,2.5) + RSI(7) > 82 or < 18)
  if (enabledSet.has("TRIPLE_EXHAUSTION")) {
    const c1 = candles[idx - 2];
    const c2 = candles[idx - 1];
    const c3 = curr;
    const bb1 = calcBollingerAt(closes, idx - 2, 20, 2.5);
    const bb2 = calcBollingerAt(closes, idx - 1, 20, 2.5);
    const bb3 = calcBollingerAt(closes, idx, 20, 2.5);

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

    if (threeGreenOut && rsi7 > 82) {
      votes.push({
        strategyId: "TRIPLE_EXHAUSTION",
        direction: "PUT",
        confidence: Math.min(95, Math.round(76 + (rsi7 - 82) * 1.1)),
        expiryCandles: 1,
        reason: `Triple-Exhaustion UP outside BB(2.5) + RSI(7)=${rsi7.toFixed(1)} (>82)`,
      });
    } else if (threeRedOut && rsi7 < 18) {
      votes.push({
        strategyId: "TRIPLE_EXHAUSTION",
        direction: "CALL",
        confidence: Math.min(95, Math.round(76 + (18 - rsi7) * 1.1)),
        expiryCandles: 1,
        reason: `Triple-Exhaustion DOWN outside BB(2.5) + RSI(7)=${rsi7.toFixed(1)} (<18)`,
      });
    }
  }

  // 4. VWAP_EMA_PULLBACK (ADX > 22, EMA9/21 + VWAP pullback + RSI(7) reset + confirmation candle)
  if (enabledSet.has("VWAP_EMA_PULLBACK") && adx14 > 22) {
    const bullTrend = ema9 > ema21 && curr.close > vwap;
    const bearTrend = ema9 < ema21 && curr.close < vwap;
    const prevRsi7 = rsi7Arr[idx - 1] ?? rsi7;

    if (
      bullTrend &&
      (prev.low <= ema9Arr[idx - 1] * 1.001 || prev.low <= vwap * 1.001) &&
      (rsi7 < 40 || prevRsi7 < 40) &&
      curr.close > curr.open
    ) {
      votes.push({
        strategyId: "VWAP_EMA_PULLBACK",
        direction: "CALL",
        confidence: Math.min(92, Math.round(70 + Math.min(adx14 - 22, 18))),
        expiryCandles: 2,
        reason: `VWAP + 9/21 EMA Bullish Pullback (ADX=${adx14.toFixed(1)}, RSI7=${rsi7.toFixed(1)})`,
      });
    } else if (
      bearTrend &&
      (prev.high >= ema9Arr[idx - 1] * 0.999 || prev.high >= vwap * 0.999) &&
      (rsi7 > 60 || prevRsi7 > 60) &&
      curr.close < curr.open
    ) {
      votes.push({
        strategyId: "VWAP_EMA_PULLBACK",
        direction: "PUT",
        confidence: Math.min(92, Math.round(70 + Math.min(adx14 - 22, 18))),
        expiryCandles: 2,
        reason: `VWAP + 9/21 EMA Bearish Pullback (ADX=${adx14.toFixed(1)}, RSI7=${rsi7.toFixed(1)})`,
      });
    }
  }

  // 5. FVG_ENGULFING (Unmitigated 3-candle Fair Value Gap tap + engulfing candle)
  if (enabledSet.has("FVG_ENGULFING")) {
    const bullEngulfing =
      curr.close > curr.open &&
      prev.close < prev.open &&
      curr.close >= prev.open &&
      curr.open <= prev.close;
    const bearEngulfing =
      curr.close < curr.open &&
      prev.close > prev.open &&
      curr.close <= prev.open &&
      curr.open >= prev.close;

    if (bullEngulfing) {
      // Search recent 20 bars for unmitigated bullish FVG (c[k-2].high < c[k].low)
      for (let k = idx - 2; k >= Math.max(2, idx - 22); k--) {
        const gapLow = candles[k - 2].high;
        const gapHigh = candles[k].low;
        if (gapHigh > gapLow) {
          // Check if price tapped this FVG on prev or curr bar
          if (curr.low <= gapHigh && curr.close >= gapLow) {
            votes.push({
              strategyId: "FVG_ENGULFING",
              direction: "CALL",
              confidence: 78,
              expiryCandles: 3,
              reason: `Bullish FVG tap (${gapLow.toFixed(4)}-${gapHigh.toFixed(4)}) + Bullish Engulfing`,
            });
            break;
          }
        }
      }
    } else if (bearEngulfing) {
      for (let k = idx - 2; k >= Math.max(2, idx - 22); k--) {
        const gapHigh = candles[k - 2].low;
        const gapLow = candles[k].high;
        if (gapHigh > gapLow) {
          if (curr.high >= gapLow && curr.close <= gapHigh) {
            votes.push({
              strategyId: "FVG_ENGULFING",
              direction: "PUT",
              confidence: 78,
              expiryCandles: 3,
              reason: `Bearish FVG tap (${gapLow.toFixed(4)}-${gapHigh.toFixed(4)}) + Bearish Engulfing`,
            });
            break;
          }
        }
      }
    }
  }

  // 6. MICRO_BOX_RETEST (10-bar box breakout on prev bar + retest candle holding outside)
  if (enabledSet.has("MICRO_BOX_RETEST")) {
    const boxSlice = candles.slice(idx - 11, idx - 1);
    const boxHigh = Math.max(...boxSlice.map((c) => c.high));
    const boxLow = Math.min(...boxSlice.map((c) => c.low));

    // Bullish breakout on prev, curr retests near boxHigh and closes above boxHigh
    if (
      prev.close > boxHigh &&
      prev.open <= boxHigh * 1.002 &&
      curr.low <= boxHigh * 1.001 &&
      curr.close > boxHigh &&
      curr.close >= curr.open
    ) {
      votes.push({
        strategyId: "MICRO_BOX_RETEST",
        direction: "CALL",
        confidence: 77,
        expiryCandles: 3,
        reason: `10-Bar Micro-Box Bullish Breakout & Retest above ${boxHigh.toFixed(4)}`,
      });
    } else if (
      prev.close < boxLow &&
      prev.open >= boxLow * 0.998 &&
      curr.high >= boxLow * 0.999 &&
      curr.close < boxLow &&
      curr.close <= curr.open
    ) {
      votes.push({
        strategyId: "MICRO_BOX_RETEST",
        direction: "PUT",
        confidence: 77,
        expiryCandles: 3,
        reason: `10-Bar Micro-Box Bearish Breakdown & Retest below ${boxLow.toFixed(4)}`,
      });
    }
  }

  if (votes.length === 0) {
    return {
      direction: "NEUTRAL",
      confidence: 30,
      recommendedExpiryCandles: options?.expiryCandlesOverride || 1,
      recommendedExpiryMinutes: (options?.expiryCandlesOverride || 1) * tfMinutes,
      strategyUsed: "LIQUIDITY_SWEEP",
      agreeingStrategies: [],
      votes: [],
      reasons: [`Regime: ${regime.replace("_", " ")} • Scanning 6 binary setups...`],
      regime,
      indicators,
      timestamp: Date.now(),
    };
  }

  // Aggregate CALL vs PUT votes
  const callVotes = votes.filter((v) => v.direction === "CALL").sort((a, b) => b.confidence - a.confidence);
  const putVotes = votes.filter((v) => v.direction === "PUT").sort((a, b) => b.confidence - a.confidence);

  const callScore = callVotes[0] ? callVotes[0].confidence + (callVotes.length - 1) * 6 : 0;
  const putScore = putVotes[0] ? putVotes[0].confidence + (putVotes.length - 1) * 6 : 0;

  const winningSide: "CALL" | "PUT" = callScore >= putScore ? "CALL" : "PUT";
  const sideVotes = winningSide === "CALL" ? callVotes : putVotes;
  const lead = sideVotes[0];
  const combinedConfidence = Math.min(98, lead.confidence + (sideVotes.length - 1) * 6);

  if (execMode === "CONFLUENCE_MODE") {
    const passesConfluence = sideVotes.length >= 2 || combinedConfidence >= minConfidence;
    if (!passesConfluence) {
      return {
        direction: "NEUTRAL",
        confidence: combinedConfidence,
        recommendedExpiryCandles: options?.expiryCandlesOverride || lead.expiryCandles,
        recommendedExpiryMinutes: (options?.expiryCandlesOverride || lead.expiryCandles) * tfMinutes,
        strategyUsed: lead.strategyId,
        agreeingStrategies: sideVotes.map((v) => v.strategyId),
        votes,
        reasons: [`Confluence filter: ${sideVotes.length} strategy (${combinedConfidence}% < ${minConfidence}%)`],
        regime,
        indicators,
        timestamp: Date.now(),
      };
    }
  }

  const expiryCandles = options?.expiryCandlesOverride || lead.expiryCandles;

  return {
    direction: winningSide,
    confidence: combinedConfidence,
    recommendedExpiryCandles: expiryCandles,
    recommendedExpiryMinutes: expiryCandles * tfMinutes,
    strategyUsed: lead.strategyId,
    agreeingStrategies: sideVotes.map((v) => v.strategyId),
    votes,
    reasons: sideVotes.map((v) => v.reason),
    regime,
    indicators,
    timestamp: Date.now(),
  };
}
