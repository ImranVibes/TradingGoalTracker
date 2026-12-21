import type { GoldCandle } from "./ctrader";

export interface FisherM11Params {
  rangePeriods: number;
  priceSmoothing: number;
  indexSmoothing: number;
  slAtrMult: number;
  rrRatio: number;
}

/**
 * Winning 5-year + Blind OOS + Latest 4-week non-repainting Fisher_m11 settings for XAU/USD.
 * Exact closed-bar port of Fisher_m11.mq4 (MartinG, 2006).
 */
export const FISHER_M11_PARAMS: Record<string, FisherM11Params> = {
  "11m": { rangePeriods: 14, priceSmoothing: 0.67, indexSmoothing: 0.5, slAtrMult: 2.0, rrRatio: 2.5 },
  "10m": { rangePeriods: 10, priceSmoothing: 0.5, indexSmoothing: 0.7, slAtrMult: 2.0, rrRatio: 2.5 },
  "12m": { rangePeriods: 14, priceSmoothing: 0.3, indexSmoothing: 0.5, slAtrMult: 2.0, rrRatio: 2.5 },
  "14m": { rangePeriods: 10, priceSmoothing: 0.3, indexSmoothing: 0.5, slAtrMult: 2.0, rrRatio: 2.5 },
  "15m": { rangePeriods: 10, priceSmoothing: 0.3, indexSmoothing: 0.5, slAtrMult: 1.5, rrRatio: 2.5 },
};

export interface FisherM11SignalResult {
  side: "BUY" | "SELL";
  entryPrice: number;
  slDistance: number;
  tpDistance: number;
  rrRatio: number;
  fishValue: number;
  reason: string;
  params: FisherM11Params;
}

function computeRMA(src: Float64Array, len: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  if (n < len) return out;
  let sum = 0;
  for (let i = 0; i < len; i++) sum += src[i];
  let prev = sum / len;
  out[len - 1] = prev;
  const alpha = 1 / len;
  for (let i = len; i < n; i++) {
    prev = alpha * src[i] + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

/**
 * Evaluates the closed-bar, 100% non-repainting Fisher_m11 zero-cross flip signal.
 * Only pass confirmed (closed) candles.
 */
export function evaluateFisherM11(
  candles: GoldCandle[],
  timeframe: string,
  maxSlDist = 8.0
): FisherM11SignalResult | null {
  const params = FISHER_M11_PARAMS[timeframe];
  if (!params) return null;
  const n = candles.length;
  const drawStart = 2 * params.rangePeriods + 4;
  if (n < Math.max(50, drawStart + 5)) return null;

  const tr = new Float64Array(n);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < n; i++) {
    const k = candles[i];
    const pC = candles[i - 1].close;
    const hl = k.high - k.low;
    const hc = Math.abs(k.high - pC);
    const lc = Math.abs(k.low - pC);
    tr[i] = hl >= hc && hl >= lc ? hl : hc >= lc ? hc : lc;
  }
  const atr14 = computeRMA(tr, 14);

  const pS = Math.min(0.9999, Math.max(0, params.priceSmoothing));
  const iS = Math.min(0.9999, Math.max(0, params.indexSmoothing));
  const R = params.rangePeriods;

  let prevBuf4 = 0;
  let prevFish = 0;
  let signal: "BUY" | "SELL" | null = null;
  let finalFish = 0;
  const lastIdx = n - 1;

  for (let i = R; i <= lastIdx; i++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = i - R + 1; j <= i; j++) {
      if (candles[j].low < lo) lo = candles[j].low;
      if (candles[j].high > hi) hi = candles[j].high;
    }
    if (hi - lo < 0.001) hi = lo + 0.001;
    const mid = (candles[i].high + candles[i].low) * 0.5;
    const loc = 2.0 * ((mid - lo) / (hi - lo)) - 1.0;

    const buf4 = pS * prevBuf4 + (1.0 - pS) * loc;
    const smoothLoc = Math.max(-0.99, Math.min(0.99, buf4));
    const fishIdx = Math.log((1 + smoothLoc) / (1 - smoothLoc));
    let fish = iS * prevFish + (1.0 - iS) * fishIdx;
    if (i < drawStart) fish = 0;

    if (i === lastIdx && i > drawStart) {
      if (prevFish <= 0 && fish > 0) signal = "BUY";
      else if (prevFish >= 0 && fish < 0) signal = "SELL";
      finalFish = fish;
    }

    prevBuf4 = buf4;
    prevFish = fish;
  }

  const atr = atr14[lastIdx];
  if (!signal || !Number.isFinite(atr) || atr <= 0) return null;

  const entryPrice = candles[lastIdx].close;
  const slDistance = Number(Math.min(maxSlDist, Math.max(0.8, atr * params.slAtrMult)).toFixed(2));
  const tpDistance = Number((slDistance * params.rrRatio).toFixed(2));

  return {
    side: signal,
    entryPrice,
    slDistance,
    tpDistance,
    rrRatio: params.rrRatio,
    fishValue: Number(finalFish.toFixed(3)),
    reason: `Fisher_m11 NR (${timeframe}: R=${params.rangePeriods}, pS=${params.priceSmoothing}, iS=${params.indexSmoothing}, Fish=${finalFish.toFixed(2)}, ${params.slAtrMult}xATR / 1:${params.rrRatio}R)`,
    params,
  };
}
