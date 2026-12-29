import type { GoldCandle } from "./ctrader";

export interface RoundSweepParams {
  stepUsd: number;
  slAtrMult: number;
  rrRatio: number;
}

/**
 * Exact 5-year + Blind OOS + Latest 4-week champion Round Number Sweep settings.
 * Matches the live v12 backtest 1-for-1 with zero hidden extra filters.
 */
export const ROUND_SWEEP_V12_PARAMS: Record<string, RoundSweepParams> = {
  "6m": { stepUsd: 25, slAtrMult: 2.0, rrRatio: 1.5 },
  "9m": { stepUsd: 25, slAtrMult: 1.5, rrRatio: 2.0 },
};

export interface RoundSweepSignalResult {
  side: "BUY" | "SELL";
  entryPrice: number;
  slDistance: number;
  tpDistance: number;
  rrRatio: number;
  sweptLevel: number;
  reason: string;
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
 * Evaluates the closed-bar, non-repainting Round Number ($25) Sweep & Reclaim signal.
 * Only pass confirmed (closed) candles.
 */
export function evaluateRoundSweepV12(
  candles: GoldCandle[],
  timeframe: string,
  maxSlDist = 8.0
): RoundSweepSignalResult | null {
  const params = ROUND_SWEEP_V12_PARAMS[timeframe];
  if (!params) return null;
  const sig = evaluateRoundSweepWithParams(candles, params, maxSlDist, timeframe);
  if (!sig) return null;
  return {
    ...sig,
    reason: `Round Number ($${params.stepUsd}) Sweep (${timeframe}: swept $${sig.sweptLevel}, ${params.slAtrMult}xATR / 1:${params.rrRatio}R, SL<=$${maxSlDist})`,
  };
}

/** Same closed-bar round-number sweep with explicit parameters (used by the January Strategy). */
export function evaluateRoundSweepWithParams(
  candles: GoldCandle[],
  params: RoundSweepParams,
  maxSlDist = 8.0,
  timeframe = ""
): RoundSweepSignalResult | null {
  const n = candles.length;
  if (n < 25) return null;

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
  const lastIdx = n - 1;
  const k = candles[lastIdx];
  const atr = atr14[lastIdx];
  if (!Number.isFinite(atr) || atr <= 0) return null;

  const lvlLo = Math.floor(k.close / params.stepUsd) * params.stepUsd;
  const lvlHi = lvlLo + params.stepUsd;

  let side: "BUY" | "SELL" | null = null;
  let sweptLevel = lvlLo;
  if (k.low < lvlLo && k.close >= lvlLo && k.close > k.open) {
    side = "BUY";
    sweptLevel = lvlLo;
  } else if (k.high > lvlHi && k.close <= lvlHi && k.close < k.open) {
    side = "SELL";
    sweptLevel = lvlHi;
  }
  if (!side) return null;

  const entryPrice = k.close;
  const slDistance = Number(Math.min(maxSlDist, Math.max(0.8, atr * params.slAtrMult)).toFixed(2));
  const tpDistance = Number((slDistance * params.rrRatio).toFixed(2));

  return {
    side,
    entryPrice,
    slDistance,
    tpDistance,
    rrRatio: params.rrRatio,
    sweptLevel,
    reason: `Round Number ($${params.stepUsd}) Sweep${timeframe ? ` (${timeframe}:` : " ("}swept $${sweptLevel}, ${params.slAtrMult}xATR / 1:${params.rrRatio}R, SL<=$${maxSlDist})`,
  };
}
