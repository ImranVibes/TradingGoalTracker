import type { DerivCandle } from "./derivClient";

export type BinaryStrategyId =
  | "AUTO_ENSEMBLE"
  | "SNAPBACK_REVERSAL"
  | "MOMENTUM_SURGE"
  | "SQUEEZE_BREAKOUT";

export type BinaryDirection = "CALL" | "PUT" | "NEUTRAL";

export interface BinaryStrategyMeta {
  id: BinaryStrategyId;
  name: string;
  expiryRange: string;
  summary: string;
}

export const BINARY_STRATEGIES: BinaryStrategyMeta[] = [
  {
    id: "AUTO_ENSEMBLE",
    name: "Auto Ensemble (Smart Select)",
    expiryRange: "1m - 5m",
    summary: "Dynamically picks the highest-probability binary setup across reversal, momentum, and breakout engines.",
  },
  {
    id: "SNAPBACK_REVERSAL",
    name: "Snapback Reversal",
    expiryRange: "1m - 2m",
    summary: "Mean-reversion at Bollinger extremes with RSI(7) exhaustion, Stochastic hook, and rejection wick.",
  },
  {
    id: "MOMENTUM_SURGE",
    name: "Momentum Surge",
    expiryRange: "2m - 3m",
    summary: "Micro-trend pullback continuation aligned with EMA(9/21/50), ADX strength, and MACD impulse.",
  },
  {
    id: "SQUEEZE_BREAKOUT",
    name: "Squeeze Breakout",
    expiryRange: "3m - 5m",
    summary: "Volatility expansion out of Bollinger compression confirmed by CCI(14) and directional candle body.",
  },
];

export interface BinaryIndicatorSnapshot {
  price: number;
  ema9: number;
  ema21: number;
  ema50: number;
  rsi7: number;
  rsi14: number;
  stochK: number;
  stochD: number;
  bbUpper: number;
  bbMiddle: number;
  bbLower: number;
  bbPercentB: number; // 0 = lower, 0.5 = mid, 1 = upper
  bbWidthPct: number;
  cci14: number;
  adx14: number;
  macdHist: number;
  prevMacdHist: number;
  emaTrend: "BULLISH" | "BEARISH" | "SIDEWAYS";
}

export interface BinarySignalResult {
  direction: BinaryDirection;
  confidence: number; // 0 - 100
  recommendedExpiryMinutes: 1 | 2 | 3 | 5;
  strategyUsed: Exclude<BinaryStrategyId, "AUTO_ENSEMBLE">;
  reasons: string[];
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

export function calcStochastic(
  candles: DerivCandle[],
  kPeriod = 5,
  dPeriod = 3
): { k: number; d: number; prevK: number; prevD: number } {
  if (candles.length < kPeriod + dPeriod) {
    return { k: 50, d: 50, prevK: 50, prevD: 50 };
  }
  const rawK: number[] = [];
  for (let i = kPeriod - 1; i < candles.length; i++) {
    let highest = -Infinity;
    let lowest = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].high > highest) highest = candles[j].high;
      if (candles[j].low < lowest) lowest = candles[j].low;
    }
    const range = highest - lowest;
    rawK.push(range === 0 ? 50 : ((candles[i].close - lowest) / range) * 100);
  }
  // Smooth %K with 3-SMA
  const smoothK: number[] = [];
  for (let i = 2; i < rawK.length; i++) {
    smoothK.push((rawK[i] + rawK[i - 1] + rawK[i - 2]) / 3);
  }
  if (smoothK.length < dPeriod + 1) {
    const last = smoothK[smoothK.length - 1] ?? 50;
    return { k: last, d: last, prevK: last, prevD: last };
  }
  const dArr: number[] = [];
  for (let i = dPeriod - 1; i < smoothK.length; i++) {
    let sum = 0;
    for (let j = i - dPeriod + 1; j <= i; j++) sum += smoothK[j];
    dArr.push(sum / dPeriod);
  }
  const k = smoothK[smoothK.length - 1];
  const prevK = smoothK[smoothK.length - 2];
  const d = dArr[dArr.length - 1];
  const prevD = dArr[dArr.length - 2];
  return { k, d, prevK, prevD };
}

export function calcBollinger(closes: number[], period = 20, mult = 2.0) {
  if (closes.length < period) {
    const last = closes[closes.length - 1] || 0;
    return { upper: last, middle: last, lower: last, percentB: 0.5, widthPct: 0, prevWidthPct: 0 };
  }
  const slice = closes.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period;
  const std = Math.sqrt(variance);
  const upper = mean + mult * std;
  const lower = mean - mult * std;
  const last = closes[closes.length - 1];
  const bandSpan = upper - lower;
  const percentB = bandSpan === 0 ? 0.5 : (last - lower) / bandSpan;
  const widthPct = mean === 0 ? 0 : (bandSpan / mean) * 100;

  // Previous width for squeeze expansion check
  let prevWidthPct = widthPct;
  if (closes.length >= period + 3) {
    const prevSlice = closes.slice(-period - 3, -3);
    const pMean = prevSlice.reduce((a, b) => a + b, 0) / period;
    const pVar = prevSlice.reduce((a, b) => a + (b - pMean) ** 2, 0) / period;
    const pStd = Math.sqrt(pVar);
    prevWidthPct = pMean === 0 ? 0 : ((2 * mult * pStd) / pMean) * 100;
  }

  return { upper, middle: mean, lower, percentB, widthPct, prevWidthPct };
}

export function calcCCI(candles: DerivCandle[], period = 14): number {
  if (candles.length < period) return 0;
  const slice = candles.slice(-period);
  const tps = slice.map((c) => (c.high + c.low + c.close) / 3);
  const sma = tps.reduce((a, b) => a + b, 0) / period;
  const meanDev = tps.reduce((a, b) => a + Math.abs(b - sma), 0) / period;
  if (meanDev === 0) return 0;
  return (tps[tps.length - 1] - sma) / (0.015 * meanDev);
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

export function analyzeBinarySignal(
  candles: DerivCandle[],
  strategy: BinaryStrategyId = "AUTO_ENSEMBLE",
  preferredExpiryMinutes: 1 | 2 | 3 | 5 = 2
): BinarySignalResult {
  // Use closed candles (all except potentially forming last if we want strict zero-repainting,
  // or if length >= 50 use up to last closed candle -2 and confirm with -1)
  const safeCandles = candles.length >= 2 ? candles : [];
  const closes = safeCandles.map((c) => c.close);
  const lastCandle = safeCandles[safeCandles.length - 1] || {
    time: Math.floor(Date.now() / 1000),
    open: 0,
    high: 0,
    low: 0,
    close: 0,
  };
  const prevCandle = safeCandles[safeCandles.length - 2] || lastCandle;

  if (safeCandles.length < 35) {
    return {
      direction: "NEUTRAL",
      confidence: 0,
      recommendedExpiryMinutes: preferredExpiryMinutes,
      strategyUsed: "SNAPBACK_REVERSAL",
      reasons: ["Waiting for sufficient candle history (need 35+ candles)"],
      indicators: {
        price: lastCandle.close,
        ema9: lastCandle.close,
        ema21: lastCandle.close,
        ema50: lastCandle.close,
        rsi7: 50,
        rsi14: 50,
        stochK: 50,
        stochD: 50,
        bbUpper: lastCandle.close,
        bbMiddle: lastCandle.close,
        bbLower: lastCandle.close,
        bbPercentB: 0.5,
        bbWidthPct: 0,
        cci14: 0,
        adx14: 15,
        macdHist: 0,
        prevMacdHist: 0,
        emaTrend: "SIDEWAYS",
      },
      timestamp: Date.now(),
    };
  }

  const ema9Arr = calcEMAArray(closes, 9);
  const ema21Arr = calcEMAArray(closes, 21);
  const ema50Arr = calcEMAArray(closes, 50);
  const ema12Arr = calcEMAArray(closes, 12);
  const ema26Arr = calcEMAArray(closes, 26);
  const macdLine = ema12Arr.map((v, i) => v - ema26Arr[i]);
  const macdSignal = calcEMAArray(macdLine, 9);

  const rsi7Arr = calcRSIArray(closes, 7);
  const rsi14Arr = calcRSIArray(closes, 14);
  const stoch = calcStochastic(safeCandles, 5, 3);
  const bb = calcBollinger(closes, 20, 2.0);
  const cci14 = calcCCI(safeCandles, 14);
  const adx14 = calcADX(safeCandles, 14);

  const idx = closes.length - 1;
  const ema9 = ema9Arr[idx];
  const ema21 = ema21Arr[idx];
  const ema50 = ema50Arr[idx];
  const rsi7 = rsi7Arr[idx];
  const prevRsi7 = rsi7Arr[idx - 1] ?? rsi7;
  const rsi14 = rsi14Arr[idx];
  const macdHist = macdLine[idx] - macdSignal[idx];
  const prevMacdHist = (macdLine[idx - 1] ?? 0) - (macdSignal[idx - 1] ?? 0);

  const emaTrend: BinaryIndicatorSnapshot["emaTrend"] =
    ema9 > ema21 && ema21 > ema50
      ? "BULLISH"
      : ema9 < ema21 && ema21 < ema50
      ? "BEARISH"
      : "SIDEWAYS";

  const indicators: BinaryIndicatorSnapshot = {
    price: lastCandle.close,
    ema9,
    ema21,
    ema50,
    rsi7: Number(rsi7.toFixed(1)),
    rsi14: Number(rsi14.toFixed(1)),
    stochK: Number(stoch.k.toFixed(1)),
    stochD: Number(stoch.d.toFixed(1)),
    bbUpper: bb.upper,
    bbMiddle: bb.middle,
    bbLower: bb.lower,
    bbPercentB: Number(bb.percentB.toFixed(3)),
    bbWidthPct: Number(bb.widthPct.toFixed(3)),
    cci14: Number(cci14.toFixed(1)),
    adx14: Number(adx14.toFixed(1)),
    macdHist,
    prevMacdHist,
    emaTrend,
  };

  // Evaluate each strategy independently
  const candidates: Array<{
    strategyUsed: Exclude<BinaryStrategyId, "AUTO_ENSEMBLE">;
    direction: BinaryDirection;
    confidence: number;
    recommendedExpiryMinutes: 1 | 2 | 3 | 5;
    reasons: string[];
  }> = [];

  // 1. SNAPBACK_REVERSAL (1m-2m Mean Reversion)
  {
    const candleRange = Math.max(lastCandle.high - lastCandle.low, 1e-9);
    const lowerWick = Math.min(lastCandle.open, lastCandle.close) - lastCandle.low;
    const upperWick = lastCandle.high - Math.max(lastCandle.open, lastCandle.close);
    const bullishRejection = lowerWick / candleRange >= 0.35 || lastCandle.close > lastCandle.open;
    const bearishRejection = upperWick / candleRange >= 0.35 || lastCandle.close < lastCandle.open;

    let callScore = 0;
    const callReasons: string[] = [];
    if (bb.percentB <= 0.12) {
      callScore += 28;
      callReasons.push(`Price at lower Bollinger Band (%B ${(bb.percentB * 100).toFixed(0)}%)`);
    }
    if (rsi7 <= 28) {
      callScore += 26;
      callReasons.push(`RSI(7) oversold (${rsi7.toFixed(1)})`);
    } else if (rsi7 <= 35 && rsi7 > prevRsi7) {
      callScore += 18;
      callReasons.push(`RSI(7) hooking up from ${prevRsi7.toFixed(1)}`);
    }
    if (stoch.k < 25 && stoch.k > stoch.d) {
      callScore += 22;
      callReasons.push(`Stochastic bullish cross (${stoch.k.toFixed(0)} > ${stoch.d.toFixed(0)})`);
    } else if (stoch.k < 22) {
      callScore += 12;
    }
    if (cci14 < -110) {
      callScore += 14;
      callReasons.push(`CCI(14) stretched (${cci14.toFixed(0)})`);
    }
    if (bullishRejection && callScore > 30) {
      callScore += 12;
      callReasons.push("Bullish rejection wick / bounce candle");
    }

    let putScore = 0;
    const putReasons: string[] = [];
    if (bb.percentB >= 0.88) {
      putScore += 28;
      putReasons.push(`Price at upper Bollinger Band (%B ${(bb.percentB * 100).toFixed(0)}%)`);
    }
    if (rsi7 >= 72) {
      putScore += 26;
      putReasons.push(`RSI(7) overbought (${rsi7.toFixed(1)})`);
    } else if (rsi7 >= 65 && rsi7 < prevRsi7) {
      putScore += 18;
      putReasons.push(`RSI(7) hooking down from ${prevRsi7.toFixed(1)}`);
    }
    if (stoch.k > 75 && stoch.k < stoch.d) {
      putScore += 22;
      putReasons.push(`Stochastic bearish cross (${stoch.k.toFixed(0)} < ${stoch.d.toFixed(0)})`);
    } else if (stoch.k > 78) {
      putScore += 12;
    }
    if (cci14 > 110) {
      putScore += 14;
      putReasons.push(`CCI(14) stretched (+${cci14.toFixed(0)})`);
    }
    if (bearishRejection && putScore > 30) {
      putScore += 12;
      putReasons.push("Bearish rejection wick / fade candle");
    }

    if (callScore >= putScore && callScore >= 52) {
      candidates.push({
        strategyUsed: "SNAPBACK_REVERSAL",
        direction: "CALL",
        confidence: Math.min(96, callScore),
        recommendedExpiryMinutes: rsi7 <= 22 ? 1 : 2,
        reasons: callReasons,
      });
    } else if (putScore > callScore && putScore >= 52) {
      candidates.push({
        strategyUsed: "SNAPBACK_REVERSAL",
        direction: "PUT",
        confidence: Math.min(96, putScore),
        recommendedExpiryMinutes: rsi7 >= 78 ? 1 : 2,
        reasons: putReasons,
      });
    }
  }

  // 2. MOMENTUM_SURGE (2m-3m Micro-Trend Continuation)
  {
    let callScore = 0;
    const callReasons: string[] = [];
    if (emaTrend === "BULLISH") {
      callScore += 28;
      callReasons.push("EMA 9 > 21 > 50 bullish stack");
    }
    if (adx14 >= 20) {
      callScore += 18;
      callReasons.push(`ADX(14) trend strength (${adx14.toFixed(1)})`);
    }
    if (lastCandle.close > ema9 && prevCandle.low <= ema21 * 1.001) {
      callScore += 22;
      callReasons.push("Pullback bounce off EMA(21) zone");
    } else if (lastCandle.close > ema9 && rsi14 >= 48 && rsi14 <= 66) {
      callScore += 16;
      callReasons.push(`Healthy bullish RSI(14) zone (${rsi14.toFixed(1)})`);
    }
    if (macdHist > 0 && macdHist > prevMacdHist) {
      callScore += 20;
      callReasons.push("MACD histogram expanding positive");
    }
    if (stoch.k > stoch.d && stoch.k < 80) {
      callScore += 12;
      callReasons.push("Stochastic momentum aligned up");
    }

    let putScore = 0;
    const putReasons: string[] = [];
    if (emaTrend === "BEARISH") {
      putScore += 28;
      putReasons.push("EMA 9 < 21 < 50 bearish stack");
    }
    if (adx14 >= 20) {
      putScore += 18;
      putReasons.push(`ADX(14) trend strength (${adx14.toFixed(1)})`);
    }
    if (lastCandle.close < ema9 && prevCandle.high >= ema21 * 0.999) {
      putScore += 22;
      putReasons.push("Pullback rejection off EMA(21) zone");
    } else if (lastCandle.close < ema9 && rsi14 >= 34 && rsi14 <= 52) {
      putScore += 16;
      putReasons.push(`Healthy bearish RSI(14) zone (${rsi14.toFixed(1)})`);
    }
    if (macdHist < 0 && macdHist < prevMacdHist) {
      putScore += 20;
      putReasons.push("MACD histogram expanding negative");
    }
    if (stoch.k < stoch.d && stoch.k > 20) {
      putScore += 12;
      putReasons.push("Stochastic momentum aligned down");
    }

    if (callScore >= putScore && callScore >= 55 && emaTrend === "BULLISH") {
      candidates.push({
        strategyUsed: "MOMENTUM_SURGE",
        direction: "CALL",
        confidence: Math.min(95, callScore),
        recommendedExpiryMinutes: 3,
        reasons: callReasons,
      });
    } else if (putScore > callScore && putScore >= 55 && emaTrend === "BEARISH") {
      candidates.push({
        strategyUsed: "MOMENTUM_SURGE",
        direction: "PUT",
        confidence: Math.min(95, putScore),
        recommendedExpiryMinutes: 3,
        reasons: putReasons,
      });
    }
  }

  // 3. SQUEEZE_BREAKOUT (3m-5m Volatility Expansion)
  {
    const expanding = bb.widthPct > bb.prevWidthPct * 1.08;
    const bodyRatio =
      Math.abs(lastCandle.close - lastCandle.open) /
      Math.max(lastCandle.high - lastCandle.low, 1e-9);

    let callScore = 0;
    const callReasons: string[] = [];
    if (expanding && lastCandle.close > bb.middle) {
      callScore += 26;
      callReasons.push("Bollinger volatility expanding upward");
    }
    if (cci14 >= 100) {
      callScore += 24;
      callReasons.push(`CCI(14) breakout impulse (+${cci14.toFixed(0)})`);
    }
    if (lastCandle.close > lastCandle.open && bodyRatio >= 0.55) {
      callScore += 20;
      callReasons.push("Strong bullish breakout candle body");
    }
    if (ema9 > ema21 && macdHist > prevMacdHist) {
      callScore += 18;
      callReasons.push("EMA(9>21) + MACD confirming breakout");
    }

    let putScore = 0;
    const putReasons: string[] = [];
    if (expanding && lastCandle.close < bb.middle) {
      putScore += 26;
      putReasons.push("Bollinger volatility expanding downward");
    }
    if (cci14 <= -100) {
      putScore += 24;
      putReasons.push(`CCI(14) breakdown impulse (${cci14.toFixed(0)})`);
    }
    if (lastCandle.close < lastCandle.open && bodyRatio >= 0.55) {
      putScore += 20;
      putReasons.push("Strong bearish breakdown candle body");
    }
    if (ema9 < ema21 && macdHist < prevMacdHist) {
      putScore += 18;
      putReasons.push("EMA(9<21) + MACD confirming breakdown");
    }

    if (callScore >= putScore && callScore >= 58) {
      candidates.push({
        strategyUsed: "SQUEEZE_BREAKOUT",
        direction: "CALL",
        confidence: Math.min(94, callScore),
        recommendedExpiryMinutes: 5,
        reasons: callReasons,
      });
    } else if (putScore > callScore && putScore >= 58) {
      candidates.push({
        strategyUsed: "SQUEEZE_BREAKOUT",
        direction: "PUT",
        confidence: Math.min(94, putScore),
        recommendedExpiryMinutes: 5,
        reasons: putReasons,
      });
    }
  }

  // Filter by selected strategy
  const filtered =
    strategy === "AUTO_ENSEMBLE"
      ? candidates
      : candidates.filter((c) => c.strategyUsed === strategy);

  if (filtered.length === 0) {
    return {
      direction: "NEUTRAL",
      confidence: 35,
      recommendedExpiryMinutes: preferredExpiryMinutes,
      strategyUsed: strategy === "AUTO_ENSEMBLE" ? "SNAPBACK_REVERSAL" : strategy,
      reasons: [
        `No high-probability ${strategy === "AUTO_ENSEMBLE" ? "binary" : strategy.toLowerCase().replace("_", " ")} setup right now — waiting for confluence.`,
      ],
      indicators,
      timestamp: Date.now(),
    };
  }

  filtered.sort((a, b) => b.confidence - a.confidence);
  const best = filtered[0];

  return {
    direction: best.direction,
    confidence: best.confidence,
    recommendedExpiryMinutes:
      strategy === "AUTO_ENSEMBLE" ? best.recommendedExpiryMinutes : preferredExpiryMinutes,
    strategyUsed: best.strategyUsed,
    reasons: best.reasons,
    indicators,
    timestamp: Date.now(),
  };
}
