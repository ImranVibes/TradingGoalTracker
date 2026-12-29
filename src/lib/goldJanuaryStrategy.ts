import type { GoldCandle } from "./ctrader";
import type { GoldTimeframe } from "./goldConstants";
import { evaluateEliteAlgo13Intraday } from "./goldEliteAlgo13";
import { evaluateFisherM11 } from "./goldFisherM11";
import { evaluateRoundSweepWithParams } from "./goldRoundSweep";

/**
 * January Strategy — trades ONLY in January (UTC month 0).
 *
 * Built from the January lab over 16 Januaries (Jan 2010-2025, HistData 1m, $200 start,
 * 0.01 lot, 1 slot, 180s cooldown, $0.13 cost): the best pack was
 * v11 + FISH11 + RND5a + RND50_7 = +$279 total, positive in 11/16 Januaries, ~99 trades
 * per January, PF 1.08, worst min balance $144.
 *
 * This single strategy id maps each timeframe to that pack's exact rule:
 *   5m  -> NR7_5 compression breakout (fallback RND5a: $25 sweep, 1.5x ATR, 1:2)
 *   6m  -> RND $25 sweep, 2.0x ATR, 1:1.5
 *   7m  -> RND $50 sweep, 1.5x ATR, 1:2
 *   9m  -> RND $25 sweep, 1.5x ATR, 1:2
 *   11m -> Fisher_m11 (R=14, pS=0.67, iS=0.5, 2.0x ATR, 1:2.5)
 *   12m -> Elite Algo 13 Intraday (12m: Sens=1.9, ATR=27, 2.5x ATR, 1:2)
 *   13m -> Donchian 20-breakout + EMA200 + volume gate, 2.0x ATR, 1:2.5
 *
 * Every rule is closed-bar only (non-repainting) and matches the backtest formulas 1-for-1.
 */

export interface JanuaryStrategySignalResult {
  side: "BUY" | "SELL";
  entryPrice: number;
  slDistance: number;
  tpDistance: number;
  tp1Distance: number;
  rrRatio: number;
  rule: string;
  reason: string;
}

export function isJanuaryUtcEpoch(epochSec: number): boolean {
  return new Date(epochSec * 1000).getUTCMonth() === 0;
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function computeRMA(src: Float64Array, len: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  let start = 0;
  while (start < n && !Number.isFinite(src[start])) start++;
  if (start + len > n) return out;
  let sum = 0;
  for (let i = start; i < start + len; i++) sum += src[i];
  let prev = sum / len;
  out[start + len - 1] = prev;
  const alpha = 1 / len;
  for (let i = start + len; i < n; i++) {
    prev = alpha * src[i] + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

function computeEMA(src: Float64Array, len: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  let start = 0;
  while (start < n && !Number.isFinite(src[start])) start++;
  if (start + len > n) return out;
  let sum = 0;
  for (let i = start; i < start + len; i++) sum += src[i];
  let prev = sum / len;
  out[start + len - 1] = prev;
  const k = 2 / (len + 1);
  for (let i = start + len; i < n; i++) {
    const v = Number.isFinite(src[i]) ? src[i] : prev;
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function computeAtr14(candles: GoldCandle[]): Float64Array {
  const n = candles.length;
  const tr = new Float64Array(n);
  if (n === 0) return tr;
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < n; i++) {
    const k = candles[i];
    const pC = candles[i - 1].close;
    const hl = k.high - k.low;
    const hc = Math.abs(k.high - pC);
    const lc = Math.abs(k.low - pC);
    tr[i] = hl >= hc && hl >= lc ? hl : hc >= lc ? hc : lc;
  }
  return computeRMA(tr, 14);
}

/** Volume gate used by the Donchian / NR7 rules: current bar >= 1.05x its 20-bar average. */
function volumeGateOk(candles: GoldCandle[], i: number): boolean {
  let sum = 0;
  const from = Math.max(0, i - 19);
  for (let j = from; j <= i; j++) sum += candles[j].volume || 0;
  const avg = sum / (i - from + 1);
  if (!Number.isFinite(avg) || avg <= 0) return true; // feed has no volume: gate open
  return (candles[i].volume || 0) >= avg * 1.05;
}

function makeResult(
  side: "BUY" | "SELL",
  entryPrice: number,
  slDistance: number,
  rrRatio: number,
  partialAt1R: boolean,
  rule: string,
  timeframe: string,
  detail: string
): JanuaryStrategySignalResult {
  const tpDistance = round2(slDistance * rrRatio);
  // Single-target rules take profit at TP; only the 12m Elite rule has a 1R partial + 2R final.
  const tp1Distance = partialAt1R ? round2(slDistance) : tpDistance;
  return {
    side,
    entryPrice: round2(entryPrice),
    slDistance,
    tpDistance,
    tp1Distance,
    rrRatio,
    rule,
    reason: `January Strategy (${timeframe} ${rule}): ${detail}`,
  };
}

function roundRule(
  candles: GoldCandle[],
  timeframe: string,
  level: number,
  slMult: number,
  rr: number,
  maxSlDist: number
): JanuaryStrategySignalResult | null {
  const sig = evaluateRoundSweepWithParams(
    candles,
    { stepUsd: level, slAtrMult: slMult, rrRatio: rr },
    maxSlDist
  );
  if (!sig) return null;
  const rule = `RND $${level} sweep ${slMult}xATR 1:${rr}`;
  return {
    side: sig.side,
    entryPrice: round2(sig.entryPrice),
    slDistance: sig.slDistance,
    tpDistance: sig.tpDistance,
    tp1Distance: sig.tpDistance,
    rrRatio: sig.rrRatio,
    rule,
    reason: `January Strategy (${timeframe} ${rule}): ${sig.reason}`,
  };
}

function nr7Rule(candles: GoldCandle[], maxSlDist: number): JanuaryStrategySignalResult | null {
  const n = candles.length;
  if (n < 211) return null;
  const i = n - 1;
  const k = candles[i];
  const p = candles[i - 1];
  const pRng = p.high - p.low;
  if (!(pRng > 0)) return null;
  let isNr7 = true;
  for (let j = 2; j <= 7; j++) {
    if (candles[i - j].high - candles[i - j].low <= pRng) {
      isNr7 = false;
      break;
    }
  }
  if (!isNr7 || !volumeGateOk(candles, i)) return null;
  const closes = Float64Array.from(candles, (c) => c.close);
  const e200 = computeEMA(closes, 200);
  const atr = computeAtr14(candles);
  const a = atr[i];
  if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(e200[i])) return null;

  let side: "BUY" | "SELL" | null = null;
  if (k.close > p.high && k.close > e200[i]) side = "BUY";
  else if (k.close < p.low && k.close < e200[i]) side = "SELL";
  if (!side) return null;

  const sl = round2(Math.min(maxSlDist, Math.max(0.8, a * 2.0)));
  return makeResult(
    side,
    k.close,
    sl,
    3.0,
    false,
    "NR7 breakout 2.0xATR 1:3",
    "5m",
    `NR7 compression break ${side} (close ${k.close.toFixed(2)}, EMA200 ${e200[i].toFixed(2)})`
  );
}

function donchianRule(candles: GoldCandle[], maxSlDist: number): JanuaryStrategySignalResult | null {
  const n = candles.length;
  if (n < 211) return null;
  const i = n - 1;
  const k = candles[i];
  const closes = Float64Array.from(candles, (c) => c.close);
  const e200 = computeEMA(closes, 200);
  const atr = computeAtr14(candles);
  const a = atr[i];
  if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(e200[i])) return null;
  if (!volumeGateOk(candles, i)) return null;

  let dHi = -Infinity;
  let dLo = Infinity;
  for (let j = 1; j <= 20; j++) {
    if (candles[i - j].high > dHi) dHi = candles[i - j].high;
    if (candles[i - j].low < dLo) dLo = candles[i - j].low;
  }
  let side: "BUY" | "SELL" | null = null;
  if (k.close > dHi && k.close > e200[i]) side = "BUY";
  else if (k.close < dLo && k.close < e200[i]) side = "SELL";
  if (!side) return null;

  const sl = round2(Math.min(maxSlDist, Math.max(0.8, a * 2.0)));
  return makeResult(
    side,
    k.close,
    sl,
    2.5,
    false,
    "Donchian 20 breakout 2.0xATR 1:2.5",
    "13m",
    `20-bar ${side} breakout (close ${k.close.toFixed(2)}, EMA200 ${e200[i].toFixed(2)})`
  );
}

function fisherRule(
  candles: GoldCandle[],
  timeframe: string,
  maxSlDist: number
): JanuaryStrategySignalResult | null {
  const sig = evaluateFisherM11(candles, timeframe, maxSlDist);
  if (!sig) return null;
  const rule = "Fisher m11 2.0xATR 1:2.5";
  return makeResult(
    sig.side,
    sig.entryPrice,
    sig.slDistance,
    sig.rrRatio,
    false,
    rule,
    timeframe,
    sig.reason
  );
}

function eliteRule(candles: GoldCandle[], maxSlDist: number): JanuaryStrategySignalResult | null {
  const sig = evaluateEliteAlgo13Intraday(candles, "12m", maxSlDist);
  if (!sig) return null;
  const rule = "Elite Algo 13 12m 2.5xATR 1:2";
  return makeResult(
    sig.side,
    sig.entryPrice,
    sig.slDistance,
    2.0,
    true,
    rule,
    "12m",
    sig.reason
  );
}

/**
 * Returns the January Strategy signal for the last CLOSED candle of `candles`,
 * or null outside January (UTC) or when the rule does not fire.
 */
export function evaluateJanuaryStrategy(
  candles: GoldCandle[],
  timeframe: string,
  maxSlDist = 8.0
): JanuaryStrategySignalResult | null {
  if (!Array.isArray(candles) || candles.length < 25) return null;
  const last = candles[candles.length - 1];
  if (!last || !isJanuaryUtcEpoch(last.time)) return null;
  const tf = timeframe as GoldTimeframe;
  const cap = Number.isFinite(maxSlDist) && maxSlDist > 0 ? maxSlDist : 8.0;

  switch (tf) {
    case "5m":
      return nr7Rule(candles, cap) ?? roundRule(candles, "5m", 25, 1.5, 2.0, cap);
    case "6m":
      return roundRule(candles, "6m", 25, 2.0, 1.5, cap);
    case "7m":
      return roundRule(candles, "7m", 50, 1.5, 2.0, cap);
    case "9m":
      return roundRule(candles, "9m", 25, 1.5, 2.0, cap);
    case "11m":
      return fisherRule(candles, "11m", cap);
    case "12m":
      return eliteRule(candles, cap);
    case "13m":
      return donchianRule(candles, cap);
    default:
      return null;
  }
}
