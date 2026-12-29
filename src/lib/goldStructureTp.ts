import type { GoldCandle } from "./ctrader";
import { TIMEFRAME_SECONDS } from "./goldIndicators";

export function toGoldEpochSec(time: number): number {
  return time > 1e12 ? Math.floor(time / 1000) : Math.floor(time);
}

export function goldTimeframeToSeconds(timeframe: string): number {
  const tf = timeframe.toLowerCase();
  if (TIMEFRAME_SECONDS[tf]) return TIMEFRAME_SECONDS[tf];
  const minMatch = /^(\d+)m$/.exec(tf);
  if (minMatch) return Math.max(60, Number(minMatch[1]) * 60);
  const hourMatch = /^(\d+)h$/.exec(tf);
  if (hourMatch) return Math.max(3600, Number(hourMatch[1]) * 3600);
  return 660;
}

interface PivotPoint {
  confirmTimeSec: number;
  price: number;
}

function findCausalFractals(
  candles: GoldCandle[],
  wing: number,
  periodSec: number,
  evalTimeSec: number
): { highs: PivotPoint[]; lows: PivotPoint[] } {
  const highs: PivotPoint[] = [];
  const lows: PivotPoint[] = [];
  if (candles.length < wing * 2 + 1) return { highs, lows };

  for (let i = wing; i < candles.length - wing; i++) {
    const rightTimeSec = toGoldEpochSec(candles[i + wing].time);
    const confirmTimeSec = rightTimeSec + periodSec;
    if (confirmTimeSec > evalTimeSec) break;

    const p = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= wing; j++) {
      if (candles[i - j].high > p.high || candles[i + j].high > p.high) isHigh = false;
      if (candles[i - j].low < p.low || candles[i + j].low < p.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) highs.push({ confirmTimeSec, price: p.high });
    if (isLow) lows.push({ confirmTimeSec, price: p.low });
  }
  return { highs, lows };
}

function gatherDirectionalDistances(
  pivots: PivotPoint[],
  side: "BUY" | "SELL",
  entryPrice: number,
  evalTimeSec: number,
  lookbackSec: number
): number[] {
  const isBuy = side === "BUY";
  const out: number[] = [];
  for (let i = pivots.length - 1; i >= 0; i--) {
    if (evalTimeSec - pivots[i].confirmTimeSec > lookbackSec) break;
    const dist = isBuy ? pivots[i].price - entryPrice : entryPrice - pivots[i].price;
    if (dist > 0.2) out.push(dist);
  }
  return out;
}

/**
 * Extract sorted directional distances from `entryPrice` to causal 2+ touch HTF
 * swing clusters on 1H (wing=3, 5d) and 4H (wing=2, 20d) candles.
 * Never peeks past `evalTimeSec` so live and historical replay match with zero lookahead.
 */
export function extractDoubleTouchHtfZones(params: {
  side: "BUY" | "SELL";
  entryPrice: number;
  atr: number;
  h1Candles?: GoldCandle[];
  h4Candles?: GoldCandle[];
  evalTimeSec: number;
  h1LookbackSec?: number;
  h4LookbackSec?: number;
}): number[] {
  const {
    side,
    entryPrice,
    atr,
    h1Candles = [],
    h4Candles = [],
    evalTimeSec,
    h1LookbackSec = 5 * 86400,
    h4LookbackSec = 20 * 86400,
  } = params;

  const h1F = findCausalFractals(h1Candles, 3, 3600, evalTimeSec);
  const h4F = findCausalFractals(h4Candles, 2, 14400, evalTimeSec);

  const isBuy = side === "BUY";
  const combined = [
    ...gatherDirectionalDistances(isBuy ? h1F.highs : h1F.lows, side, entryPrice, evalTimeSec, h1LookbackSec),
    ...gatherDirectionalDistances(isBuy ? h4F.highs : h4F.lows, side, entryPrice, evalTimeSec, h4LookbackSec),
  ].sort((a, b) => a - b);

  const tol = Math.max(1.5, atr * 0.75);
  const clusters: number[] = [];
  for (let i = 0; i < combined.length; i++) {
    let count = 1;
    for (let j = i + 1; j < combined.length && combined[j] - combined[i] <= tol; j++) {
      count++;
    }
    if (count >= 2 && (clusters.length === 0 || combined[i] - clusters[clusters.length - 1] > tol)) {
      clusters.push(combined[i]);
    }
  }
  return clusters;
}

/**
 * If an unadjusted TP sits near or beyond a major double-touch HTF swing barrier,
 * pull the TP back by `frontRunUsd` so price fills before bouncing off the wall.
 */
export function applyDoubleTouchBarrierFrontRun(params: {
  side: "BUY" | "SELL";
  entryPrice: number;
  slDistance: number;
  rawTpDistance: number;
  barrierDistances: number[];
  frontRunUsd?: number;
  minPullRatio?: number;
  minRr?: number;
  overshootPadUsd?: number;
}): { tpDistance: number; snapped: boolean; barrierDistance?: number; barrierPrice?: number } {
  const {
    side,
    entryPrice,
    slDistance,
    rawTpDistance,
    barrierDistances,
    frontRunUsd = 0.8,
    minPullRatio = 0.8,
    minRr = 1.3,
    overshootPadUsd = 0.5,
  } = params;

  const hit = barrierDistances.find(
    (d) =>
      d >= rawTpDistance * minPullRatio &&
      d <= rawTpDistance + overshootPadUsd &&
      d - frontRunUsd < rawTpDistance
  );
  if (hit === undefined) {
    return { tpDistance: Number(rawTpDistance.toFixed(2)), snapped: false };
  }

  const pulled = Number(Math.max(slDistance * minRr, hit - frontRunUsd).toFixed(2));
  const barrierPrice = Number((side === "BUY" ? entryPrice + hit : entryPrice - hit).toFixed(2));
  return {
    tpDistance: pulled,
    snapped: pulled < rawTpDistance,
    barrierDistance: Number(hit.toFixed(2)),
    barrierPrice,
  };
}

export function isEliteAlgo13IntradayStrategy(label?: string | null): boolean {
  if (!label) return false;
  return /elite[\s_]*algo[\s_]*13/i.test(label) && !/scalp/i.test(label);
}

/**
 * Compute tightened trailing SL for Elite Algo 13 Intraday once favorable move reaches `triggerR` (1.5R),
 * trailing by `trailMult * origSlDist` (0.85R) to convert near-miss reversals into locked profits.
 */
export function computeElite13ClosedTrailSl(params: {
  side: "BUY" | "SELL";
  entryPrice: number;
  origSlDist: number;
  currentStopLoss?: number | null;
  closedRefPrice: number;
  triggerR?: number;
  trailMult?: number;
  minStepUsd?: number;
}): number | null {
  const {
    side,
    entryPrice,
    origSlDist,
    currentStopLoss,
    closedRefPrice,
    triggerR = 1.5,
    trailMult = 0.85,
    minStepUsd = 0.25,
  } = params;

  if (!Number.isFinite(origSlDist) || origSlDist <= 0.2 || !Number.isFinite(closedRefPrice)) {
    return null;
  }
  const fav = side === "BUY" ? closedRefPrice - entryPrice : entryPrice - closedRefPrice;
  if (fav < origSlDist * triggerR) return null;

  const candidate = Number(
    (side === "BUY" ? closedRefPrice - origSlDist * trailMult : closedRefPrice + origSlDist * trailMult).toFixed(2)
  );
  if (currentStopLoss == null || !Number.isFinite(currentStopLoss)) return candidate;

  const improves =
    side === "BUY"
      ? candidate > currentStopLoss + minStepUsd
      : candidate < currentStopLoss - minStepUsd;
  return improves ? candidate : null;
}
