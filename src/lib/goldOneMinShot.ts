import type { GoldCandle } from "./ctrader";

export interface OneMinShotResult {
  side: "BUY" | "SELL";
  entryPrice: number;
  slDistance: number;
  tpDistance: number;
  rrRatio: number;
  reason: string;
}

/**
 * 1-Minute Shot (Intraday 1m strategy — DISABLED by default in v12).
 * 5-year + Blind OOS winner: 20-bar high/low breakout aligned with EMA200,
 * fixed $5.00 SL / $15.00 TP (1:3 RR, PF 1.12 5yr / 1.11 Blind, +$2,223 5yr / +$1,047 Blind @ 0.01 lot).
 * Only pass confirmed (closed) 1m candles.
 */
export function evaluateOneMinShot(candles: GoldCandle[], timeframe: string): OneMinShotResult | null {
  if (timeframe !== "1m") return null;
  const n = candles.length;
  if (n < 210) return null;

  // EMA 200 on closes
  const k = 2 / 201;
  let emaSum = 0;
  for (let i = 0; i < 200; i++) emaSum += candles[i].close;
  let ema200 = emaSum / 200;
  for (let i = 200; i < n; i++) {
    ema200 = candles[i].close * k + ema200 * (1 - k);
  }

  const lastIdx = n - 1;
  const last = candles[lastIdx];
  if (!Number.isFinite(ema200) || !Number.isFinite(last.close)) return null;

  // Prior 20-bar high/low (excluding the breakout bar itself)
  let hi20 = -Infinity;
  let lo20 = Infinity;
  for (let j = lastIdx - 20; j < lastIdx; j++) {
    if (candles[j].high > hi20) hi20 = candles[j].high;
    if (candles[j].low < lo20) lo20 = candles[j].low;
  }

  let side: "BUY" | "SELL" | null = null;
  if (last.close > hi20 && last.close > ema200) side = "BUY";
  else if (last.close < lo20 && last.close < ema200) side = "SELL";
  if (!side) return null;

  const slDistance = 5.0;
  const tpDistance = 15.0;

  return {
    side,
    entryPrice: last.close,
    slDistance,
    tpDistance,
    rrRatio: 3.0,
    reason: `1-Minute Shot (1m 20-bar breakout + EMA200 ${ema200.toFixed(2)}, $5 SL / $15 TP, 1:3 RR)`,
  };
}
