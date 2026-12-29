import type { GoldCandle } from "./ctrader";
import {
  TIMEFRAME_SECONDS,
  computeAtrSeries,
  computeEmaLine,
  computeMacdSeries,
  computeRsiSeries,
  normalizeGoldCandles,
} from "./goldIndicators";
import type { DrawingPoint } from "./goldChartDrawings";

export type AnalysisBias = "BULLISH" | "LEAN_BULLISH" | "NEUTRAL" | "LEAN_BEARISH" | "BEARISH";
export type AnalysisDirection = "UP" | "DOWN" | "SIDEWAYS";

export interface AnalysisLevel {
  price: number;
  kind: "support" | "resistance";
  touches: number;
  strength: number;
  label: string;
}

export interface AnalysisTrendline {
  id: string;
  role: "upper" | "lower";
  points: [DrawingPoint, DrawingPoint];
  color: string;
  label: string;
}

export interface AnalysisNeckline {
  price: number;
  fromTime: number;
  toTime: number;
}

export interface AnalysisPattern {
  name: string;
  bias: "bullish" | "bearish" | "neutral";
  confidence: number;
  /** "forming" = shape is there but the neckline has not broken yet; "confirmed" = neckline broken. */
  status: "forming" | "confirmed";
  description: string;
  outline: DrawingPoint[];
  neckline?: AnalysisNeckline;
}

export interface AnalysisReason {
  text: string;
  weight: number;
}

export interface AutoAnalysisResult {
  ready: boolean;
  bias: AnalysisBias;
  biasLabel: string;
  direction: AnalysisDirection;
  score: number;
  confidence: number;
  lastPrice: number;
  atr: number;
  levels: AnalysisLevel[];
  trendlines: AnalysisTrendline[];
  patterns: AnalysisPattern[];
  reasons: AnalysisReason[];
  nearestSupport?: number;
  nearestResistance?: number;
  invalidation?: number;
  summary: string;
}

export interface Pivot {
  index: number;
  time: number;
  price: number;
  kind: "high" | "low";
}

interface InternalTrendline extends AnalysisTrendline {
  anchorIndex: number;
  anchorPrice: number;
  slopePerBar: number;
}

const BIAS_LABEL: Record<AnalysisBias, string> = {
  BULLISH: "Bullish",
  LEAN_BULLISH: "Leaning bullish",
  NEUTRAL: "Neutral",
  LEAN_BEARISH: "Leaning bearish",
  BEARISH: "Bearish",
};

const EMPTY_ANALYSIS: AutoAnalysisResult = {
  ready: false,
  bias: "NEUTRAL",
  biasLabel: "Neutral",
  direction: "SIDEWAYS",
  score: 0,
  confidence: 0,
  lastPrice: 0,
  atr: 0,
  levels: [],
  trendlines: [],
  patterns: [],
  reasons: [],
  summary: "Not enough candles for automatic analysis yet.",
};

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lastOf<T>(arr: T[]): T | undefined {
  return arr.length ? arr[arr.length - 1] : undefined;
}

/**
 * Zig-zag swing detector: keeps only swings that move at least `threshold`
 * (in price) from the previous extreme, so micro noise does not create fake
 * swings, trend lines, or patterns. The last, still-forming leg is included.
 */
function zigzagPivots(bars: GoldCandle[], threshold: number): Pivot[] {
  const out: Pivot[] = [];
  if (bars.length < 5) return out;
  const th = Math.max(threshold, 0.0001);
  let dir: "up" | "down" = "up";
  let candHigh = { index: 0, price: bars[0].high };
  let candLow = { index: 0, price: bars[0].low };

  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    if (dir === "up") {
      if (b.high >= candHigh.price) {
        candHigh = { index: i, price: b.high };
      } else if (b.low <= candHigh.price - th) {
        out.push({ index: candHigh.index, time: bars[candHigh.index].time, price: candHigh.price, kind: "high" });
        dir = "down";
        candLow = { index: i, price: b.low };
      }
    } else {
      if (b.low <= candLow.price) {
        candLow = { index: i, price: b.low };
      } else if (b.high >= candLow.price + th) {
        out.push({ index: candLow.index, time: bars[candLow.index].time, price: candLow.price, kind: "low" });
        dir = "up";
        candHigh = { index: i, price: b.high };
      }
    }
  }

  // Only confirmed swings are returned. The still-forming leg is left out on purpose:
  // otherwise every new bar moves the last swing, and trend lines / patterns wiggle
  // around on each candle update instead of staying fixed.
  return out;
}

/** Fractal swing fallback for very quiet markets where zig-zag finds too few legs. */
function fractalPivots(bars: GoldCandle[], left: number, right: number): Pivot[] {
  const out: Pivot[] = [];
  for (let i = left; i < bars.length - right; i++) {
    const bar = bars[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (bars[j].high >= bar.high) isHigh = false;
      if (bars[j].low <= bar.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) out.push({ index: i, time: bar.time, price: bar.high, kind: "high" });
    if (isLow) out.push({ index: i, time: bar.time, price: bar.low, kind: "low" });
  }
  return out;
}

/**
 * Confirmed swing pivots used by the chart read, waves and patterns.
 * Only swings that were confirmed by a reversal of at least 1.25 ATR are returned.
 */
export function findConfirmedSwings(bars: GoldCandle[], atr: number): Pivot[] {
  const pivots = zigzagPivots(bars, atr * 1.25);
  // Only fall back to fractals for extremely quiet data with almost no swings.
  // Replacing real zig-zag swings with fractals on normal data adds noise pivots
  // that make patterns flip on every new bar.
  if (pivots.length < 2) return fractalPivots(bars, 3, 3);
  return pivots;
}

interface LevelCluster {
  price: number;
  weighted: number;
  touches: number;
  lastIndex: number;
}

function clusterPivots(pivots: Pivot[], tolerance: number): LevelCluster[] {
  const sorted = [...pivots].sort((a, b) => a.price - b.price);
  const clusters: LevelCluster[] = [];
  for (const p of sorted) {
    const cur = clusters[clusters.length - 1];
    if (cur && p.price - cur.weighted <= tolerance) {
      cur.weighted = (cur.weighted * cur.touches + p.price) / (cur.touches + 1);
      cur.touches += 1;
      if (p.index >= cur.lastIndex) cur.lastIndex = p.index;
    } else {
      clusters.push({
        weighted: p.price,
        price: p.price,
        touches: 1,
        lastIndex: p.index,
      });
    }
  }
  return clusters.map((c) => ({ ...c, price: round2(c.weighted) }));
}

/**
 * Picks the strongest valid trend line from recent confirmed swings of one kind.
 * A line must touch at least two swings and must not cut through the candles between
 * them, so the line stays fixed until the structure really changes.
 */
function buildTrendline(
  pivots: Pivot[],
  kind: "high" | "low",
  bars: GoldCandle[],
  n: number,
  tfSec: number,
  atr: number
): InternalTrendline | null {
  const ofKind = pivots.filter((p) => p.kind === kind).slice(-7);
  if (ofKind.length < 2) return null;
  const gap = n >= 2 ? Math.max(1, bars[n - 1].time - bars[n - 2].time) : tfSec;
  const extendBars = 10;
  const endLogical = n - 1 + extendBars;
  const endTime = bars[n - 1].time + extendBars * gap;
  const isUpper = kind === "high";
  const tolerance = atr * 0.3;
  const lastClose = bars[n - 1].close;

  let best: { score: number; line: InternalTrendline } | null = null;

  for (let bi = ofKind.length - 1; bi >= 1; bi--) {
    const b = ofKind[bi];
    for (let ai = bi - 1; ai >= 0; ai--) {
      const a = ofKind[ai];
      const span = b.index - a.index;
      if (span < 4) continue;
      const slopePerBar = (b.price - a.price) / span;
      if (Math.abs(slopePerBar) > atr * 0.75) continue;
      const lineAt = (idx: number) => a.price + slopePerBar * (idx - a.index);

      // The line must not cut through the price action between the anchors.
      let valid = true;
      for (let i = a.index + 1; i < n; i++) {
        const bar = bars[i];
        if (isUpper) {
          if (Math.max(bar.high, bar.close) > lineAt(i) + tolerance) {
            valid = false;
            break;
          }
        } else if (Math.min(bar.low, bar.close) < lineAt(i) - tolerance) {
          valid = false;
          break;
        }
      }
      if (!valid) continue;

      // Count swings that test the line (touches).
      let touches = 0;
      for (const p of ofKind) {
        if (p.index >= a.index && p.index <= b.index && Math.abs(p.price - lineAt(p.index)) <= atr * 0.35) {
          touches++;
        }
      }
      if (touches < 2) continue;

      const projected = b.price + slopePerBar * (endLogical - b.index);
      if (isUpper && projected < lastClose - atr * 4) continue;
      if (!isUpper && projected > lastClose + atr * 4) continue;

      const recency = 1 - (n - 1 - b.index) / Math.max(1, n);
      const score = touches * 2 + recency * 2 + Math.min(1, span / Math.max(1, n * 0.25));
      if (!best || score > best.score) {
        best = {
          score,
          line: {
            id: `auto_tl_${kind}`,
            role: isUpper ? "upper" : "lower",
            color: isUpper ? "#e8686e" : "#57c793",
            label: `${isUpper ? "Upper" : "Lower"} trendline (${touches} touches)`,
            points: [
              { time: a.time, price: round2(a.price) },
              { time: endTime, price: round2(projected) },
            ],
            anchorIndex: b.index,
            anchorPrice: b.price,
            slopePerBar,
          },
        };
      }
    }
  }
  return best?.line ?? null;
}

function detectPatterns(
  pivots: Pivot[],
  bars: GoldCandle[],
  atr: number,
  n: number,
  tfSec: number,
  lastPrice: number
): AnalysisPattern[] {
  const highs = pivots.filter((p) => p.kind === "high");
  const lows = pivots.filter((p) => p.kind === "low");
  const found: Array<{ pattern: AnalysisPattern; score: number }> = [];
  const rightTime = bars[n - 1].time + 6 * tfSec;
  const minLegDepth = atr * 1.5;
  const maxFormingAge = Math.max(40, Math.round(n * 0.4));

  const lowsBetween = (from: number, to: number) => lows.filter((l) => l.index > from && l.index < to);
  const highsBetween = (from: number, to: number) => highs.filter((h) => h.index > from && h.index < to);
  const recency = (anchorIndex: number) => 1 - clamp((n - 1 - anchorIndex) / Math.max(1, n), 0, 1);

  // ---------- Head & Shoulders (bearish) ----------
  {
    const recent = highs.slice(-5);
    let best: { score: number; pattern: AnalysisPattern } | null = null;
    for (let i = 0; i < recent.length - 2; i++) {
      for (let j = i + 1; j < recent.length - 1; j++) {
        for (let k = j + 1; k < recent.length; k++) {
          const ls = recent[i];
          const head = recent[j];
          const rs = recent[k];
          const shoulderDiff = Math.abs(ls.price - rs.price);
          if (shoulderDiff > atr * 0.7) continue;
          if (!(head.price > ls.price + atr * 0.55 && head.price > rs.price + atr * 0.55)) continue;
          const neckLows = lowsBetween(ls.index, rs.index);
          if (!neckLows.length) continue;
          const neck = neckLows.reduce((a, b) => (a.price < b.price ? a : b));
          if (head.price - neck.price < minLegDepth) continue;
          if (lastPrice > head.price + atr * 0.2) continue; // failed: price is back above the head
          const confirmed = lastPrice < neck.price - atr * 0.1;
          const age = n - 1 - rs.index;
          if (!confirmed && age > maxFormingAge) continue;
          if (confirmed && lastPrice < neck.price - atr * 4) continue;
          const symmetry = 1 - shoulderDiff / Math.max(0.0001, atr * 0.7);
          const score = symmetry * 0.5 + recency(rs.index) * 0.35 + (confirmed ? 0.15 : 0);
          if (best && score <= best.score) continue;
          const outline: DrawingPoint[] = [{ time: ls.time, price: round2(ls.price) }];
          const leftLows = neckLows.filter((l) => l.index < head.index);
          if (leftLows.length) {
            const neckL = leftLows.reduce((a, b) => (a.price < b.price ? a : b));
            outline.push({ time: neckL.time, price: round2(neckL.price) });
          }
          outline.push({ time: head.time, price: round2(head.price) });
          const rightLows = neckLows.filter((l) => l.index > head.index);
          if (rightLows.length) {
            const neckR = rightLows.reduce((a, b) => (a.price < b.price ? a : b));
            outline.push({ time: neckR.time, price: round2(neckR.price) });
          }
          outline.push({ time: rs.time, price: round2(rs.price) });
          best = {
            score,
            pattern: {
              name: "Head & Shoulders",
              bias: "bearish",
              confidence: Math.round(clamp(54 + symmetry * 24 + (confirmed ? 8 : 0), 52, 90)),
              status: confirmed ? "confirmed" : "forming",
              description: confirmed
                ? "Neckline broken after three peaks with a higher middle peak. Sellers are in control."
                : "Three peaks with a higher middle peak are forming. A close under the neckline confirms it.",
              outline,
              neckline: { price: round2(neck.price), fromTime: ls.time, toTime: rightTime },
            },
          };
        }
      }
    }
    if (best) found.push(best);
  }

  // ---------- Inverse Head & Shoulders (bullish) ----------
  {
    const recent = lows.slice(-5);
    let best: { score: number; pattern: AnalysisPattern } | null = null;
    for (let i = 0; i < recent.length - 2; i++) {
      for (let j = i + 1; j < recent.length - 1; j++) {
        for (let k = j + 1; k < recent.length; k++) {
          const ls = recent[i];
          const head = recent[j];
          const rs = recent[k];
          const shoulderDiff = Math.abs(ls.price - rs.price);
          if (shoulderDiff > atr * 0.7) continue;
          if (!(head.price < ls.price - atr * 0.55 && head.price < rs.price - atr * 0.55)) continue;
          const neckHighs = highsBetween(ls.index, rs.index);
          if (!neckHighs.length) continue;
          const neck = neckHighs.reduce((a, b) => (a.price > b.price ? a : b));
          if (neck.price - head.price < minLegDepth) continue;
          if (lastPrice < head.price - atr * 0.2) continue; // failed: price is back below the head
          const confirmed = lastPrice > neck.price + atr * 0.1;
          const age = n - 1 - rs.index;
          if (!confirmed && age > maxFormingAge) continue;
          if (confirmed && lastPrice > neck.price + atr * 4) continue;
          const symmetry = 1 - shoulderDiff / Math.max(0.0001, atr * 0.7);
          const score = symmetry * 0.5 + recency(rs.index) * 0.35 + (confirmed ? 0.15 : 0);
          if (best && score <= best.score) continue;
          const outline: DrawingPoint[] = [{ time: ls.time, price: round2(ls.price) }];
          const leftHighs = neckHighs.filter((h) => h.index < head.index);
          if (leftHighs.length) {
            const neckL = leftHighs.reduce((a, b) => (a.price > b.price ? a : b));
            outline.push({ time: neckL.time, price: round2(neckL.price) });
          }
          outline.push({ time: head.time, price: round2(head.price) });
          const rightHighs = neckHighs.filter((h) => h.index > head.index);
          if (rightHighs.length) {
            const neckR = rightHighs.reduce((a, b) => (a.price > b.price ? a : b));
            outline.push({ time: neckR.time, price: round2(neckR.price) });
          }
          outline.push({ time: rs.time, price: round2(rs.price) });
          best = {
            score,
            pattern: {
              name: "Inverse Head & Shoulders",
              bias: "bullish",
              confidence: Math.round(clamp(54 + symmetry * 24 + (confirmed ? 8 : 0), 52, 90)),
              status: confirmed ? "confirmed" : "forming",
              description: confirmed
                ? "Neckline broken after three troughs with a lower middle trough. Buyers are in control."
                : "Three troughs with a lower middle trough are forming. A close above the neckline confirms it.",
              outline,
              neckline: { price: round2(neck.price), fromTime: ls.time, toTime: rightTime },
            },
          };
        }
      }
    }
    if (best) found.push(best);
  }

  // ---------- Double Top (bearish) ----------
  {
    const recent = highs.slice(-5);
    const tolerance = Math.max(atr * 0.55, lastPrice * 0.0005);
    let best: { score: number; pattern: AnalysisPattern } | null = null;
    for (let j = recent.length - 1; j >= 1; j--) {
      for (let i = j - 1; i >= 0; i--) {
        const h1 = recent[i];
        const h2 = recent[j];
        if (h2.index - h1.index < 5) continue;
        if (Math.abs(h1.price - h2.price) > tolerance) continue;
        const between = lowsBetween(h1.index, h2.index);
        if (!between.length) continue;
        const neck = between.reduce((a, b) => (a.price < b.price ? a : b));
        if (Math.min(h1.price, h2.price) - neck.price < minLegDepth) continue;
        if (lastPrice > Math.max(h1.price, h2.price) + atr * 0.3) continue; // broke above the top
        const confirmed = lastPrice < neck.price - atr * 0.1;
        const age = n - 1 - h2.index;
        if (!confirmed && age > maxFormingAge) continue;
        if (confirmed && lastPrice < neck.price - atr * 4) continue;
        const similarity = 1 - Math.abs(h1.price - h2.price) / tolerance;
        const score = similarity * 0.5 + recency(h2.index) * 0.35 + (confirmed ? 0.15 : 0);
        if (best && score <= best.score) continue;
        best = {
          score,
          pattern: {
            name: "Double Top",
            bias: "bearish",
            confidence: Math.round(clamp(54 + similarity * 22 + (confirmed ? 8 : 0), 52, 86)),
            status: confirmed ? "confirmed" : "forming",
            description: confirmed
              ? `Two highs near $${round2((h1.price + h2.price) / 2)} and a break under $${round2(neck.price)}. Sellers are in control.`
              : `Two highs near $${round2((h1.price + h2.price) / 2)}. A close under $${round2(neck.price)} confirms it.`,
            outline: [
              { time: h1.time, price: round2(h1.price) },
              { time: neck.time, price: round2(neck.price) },
              { time: h2.time, price: round2(h2.price) },
            ],
            neckline: { price: round2(neck.price), fromTime: h1.time, toTime: rightTime },
          },
        };
      }
    }
    if (best) found.push(best);
  }

  // ---------- Double Bottom (bullish) ----------
  {
    const recent = lows.slice(-5);
    const tolerance = Math.max(atr * 0.55, lastPrice * 0.0005);
    let best: { score: number; pattern: AnalysisPattern } | null = null;
    for (let j = recent.length - 1; j >= 1; j--) {
      for (let i = j - 1; i >= 0; i--) {
        const l1 = recent[i];
        const l2 = recent[j];
        if (l2.index - l1.index < 5) continue;
        if (Math.abs(l1.price - l2.price) > tolerance) continue;
        const between = highsBetween(l1.index, l2.index);
        if (!between.length) continue;
        const neck = between.reduce((a, b) => (a.price > b.price ? a : b));
        if (neck.price - Math.max(l1.price, l2.price) < minLegDepth) continue;
        if (lastPrice < Math.min(l1.price, l2.price) - atr * 0.3) continue; // broke below the bottom
        const confirmed = lastPrice > neck.price + atr * 0.1;
        const age = n - 1 - l2.index;
        if (!confirmed && age > maxFormingAge) continue;
        if (confirmed && lastPrice > neck.price + atr * 4) continue;
        const similarity = 1 - Math.abs(l1.price - l2.price) / tolerance;
        const score = similarity * 0.5 + recency(l2.index) * 0.35 + (confirmed ? 0.15 : 0);
        if (best && score <= best.score) continue;
        best = {
          score,
          pattern: {
            name: "Double Bottom",
            bias: "bullish",
            confidence: Math.round(clamp(54 + similarity * 22 + (confirmed ? 8 : 0), 52, 86)),
            status: confirmed ? "confirmed" : "forming",
            description: confirmed
              ? `Two lows near $${round2((l1.price + l2.price) / 2)} and a break above $${round2(neck.price)}. Buyers are in control.`
              : `Two lows near $${round2((l1.price + l2.price) / 2)}. A close above $${round2(neck.price)} confirms it.`,
            outline: [
              { time: l1.time, price: round2(l1.price) },
              { time: neck.time, price: round2(neck.price) },
              { time: l2.time, price: round2(l2.price) },
            ].sort((a, b) => a.time - b.time),
            neckline: { price: round2(neck.price), fromTime: l1.time, toTime: rightTime },
          },
        };
      }
    }
    if (best) found.push(best);
  }

  // ---------- Triangles / Channels / Range from the last two confirmed highs and lows ----------
  if (highs.length >= 2 && lows.length >= 2) {
    const [hA, hB] = highs.slice(-2);
    const [lA, lB] = lows.slice(-2);
    const flat = 0.07;
    const highSlope = (hB.price - hA.price) / Math.max(1, hB.index - hA.index) / atr;
    const lowSlope = (lB.price - lA.price) / Math.max(1, lB.index - lA.index) / atr;
    const avgHigh = (hA.price + hB.price) / 2;
    const avgLow = (lA.price + lB.price) / 2;
    const height = avgHigh - avgLow;
    const firstIndex = Math.min(hA.index, lA.index);
    const lastIndex = Math.max(hB.index, lB.index);
    const anchorAge = n - 1 - lastIndex;
    const outline = pivots
      .filter((p) => p.index >= firstIndex && p.index <= lastIndex)
      .sort((a, b) => a.index - b.index)
      .map((p) => ({ time: p.time, price: round2(p.price) }));
    const resistance = round2(avgHigh);
    const support = round2(avgLow);
    const baseScore = recency(lastIndex) * 0.3;

    if (height >= atr * 1.5 && anchorAge <= maxFormingAge) {
      if (Math.abs(highSlope) <= flat && lowSlope > flat) {
        const confirmed = lastPrice > resistance + atr * 0.1;
        const failed = lastPrice < support - atr * 0.25;
        if (!failed) {
          found.push({
            pattern: {
              name: "Ascending Triangle",
              bias: "bullish",
              confidence: confirmed ? 72 : 60,
              status: confirmed ? "confirmed" : "forming",
              description: confirmed
                ? `Breakout above resistance near $${resistance}. Buyers are in control.`
                : `Rising lows into resistance near $${resistance}. A breakout above it favors buyers.`,
              outline,
              neckline: { price: resistance, fromTime: hA.time, toTime: rightTime },
            },
            score: (confirmed ? 0.72 : 0.6) + baseScore + (confirmed ? 0.15 : 0),
          });
        }
      } else if (highSlope < -flat && Math.abs(lowSlope) <= flat) {
        const confirmed = lastPrice < support - atr * 0.1;
        const failed = lastPrice > resistance + atr * 0.25;
        if (!failed) {
          found.push({
            pattern: {
              name: "Descending Triangle",
              bias: "bearish",
              confidence: confirmed ? 72 : 60,
              status: confirmed ? "confirmed" : "forming",
              description: confirmed
                ? `Breakdown below support near $${support}. Sellers are in control.`
                : `Falling highs into support near $${support}. A breakdown below it favors sellers.`,
              outline,
              neckline: { price: support, fromTime: lA.time, toTime: rightTime },
            },
            score: (confirmed ? 0.72 : 0.6) + baseScore + (confirmed ? 0.15 : 0),
          });
        }
      } else if (highSlope > flat && lowSlope > flat) {
        found.push({
          pattern: {
            name: "Rising Channel",
            bias: "bullish",
            confidence: 60,
            status: "confirmed",
            description: "Higher highs and higher lows inside a rising channel. Buyers keep control while the lower line holds.",
            outline,
          },
          score: 0.6 + baseScore,
        });
      } else if (highSlope < -flat && lowSlope < -flat) {
        found.push({
          pattern: {
            name: "Falling Channel",
            bias: "bearish",
            confidence: 60,
            status: "confirmed",
            description: "Lower highs and lower lows inside a falling channel. Sellers keep control while the upper line holds.",
            outline,
          },
          score: 0.6 + baseScore,
        });
      } else if (Math.abs(highSlope) <= flat && Math.abs(lowSlope) <= flat) {
        found.push({
          pattern: {
            name: "Range",
            bias: "neutral",
            confidence: 56,
            status: "confirmed",
            description: `Sideways range between $${support} and $${resistance}. Trade the edges until a close breaks out.`,
            outline,
            neckline: { price: resistance, fromTime: hA.time, toTime: rightTime },
          },
          score: 0.56 + baseScore,
        });
      }
    }
  }

  // One primary pattern only: opposite patterns at the same time confuse the read.
  found.sort((a, b) => b.score - a.score);
  return found.length ? [found[0].pattern] : [];
}

/**
 * Rule-based chart read: support / resistance lines, two trend lines, chart patterns,
 * and a directional score. Analysis only — it never places or changes orders.
 */
export function runGoldAutoAnalysis(candles: GoldCandle[], timeframe: string): AutoAnalysisResult {
  const tfSec = TIMEFRAME_SECONDS[timeframe] || 300;
  const valid = (candles || []).filter(
    (c) => c && Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.high) && Number.isFinite(c.low)
  );
  if (valid.length < 60) return EMPTY_ANALYSIS;

  const start = Math.max(0, valid.length - 420);
  const bars = valid.slice(start);
  const n = bars.length;
  const lastPrice = bars[n - 1].close;

  const atrSeries = computeAtrSeries(bars, 14);
  const atrRaw = lastOf(atrSeries)?.value || 0;
  const atr = Math.max(atrRaw > 0 ? atrRaw : lastPrice * 0.002, lastPrice * 0.0004);

  // Confirmed swings only: ATR-based zig-zag, fractal fallback on quiet data.
  const pivots = findConfirmedSwings(bars, atr);

  const clusters = clusterPivots(pivots, Math.max(atr * 0.9, lastPrice * 0.001));

  // ---------- support / resistance horizontal lines ----------
  const toleranceEdge = atr * 0.12;
  const supportClusters = clusters
    .filter((c) => c.touches >= 2 && c.price < lastPrice - toleranceEdge)
    .sort((a, b) => b.price - a.price);
  const resistanceClusters = clusters
    .filter((c) => c.touches >= 2 && c.price > lastPrice + toleranceEdge)
    .sort((a, b) => a.price - b.price);

  const recent = bars.slice(Math.max(0, n - 80));
  const fallbackSupport = Math.min(...recent.map((b) => b.low));
  const fallbackResistance = Math.max(...recent.map((b) => b.high));

  const pickLevels = (
    list: LevelCluster[],
    kind: "support" | "resistance",
    fallback: number
  ): AnalysisLevel[] => {
    const picked = list.slice(0, 2).map((c, idx) => {
      const recencyBonus = c.lastIndex >= n - 45 ? 0.12 : 0;
      return {
        price: round2(c.price),
        kind,
        touches: c.touches,
        strength: round2(clamp(0.4 + c.touches * 0.14 + recencyBonus, 0, 1)),
        label: `${kind === "support" ? "Support" : "Resistance"} ${idx + 1}`,
      };
    });
    if (picked.length === 0) {
      const fallbackPrice = round2(fallback);
      const validFallback = kind === "support" ? fallbackPrice < lastPrice : fallbackPrice > lastPrice;
      if (validFallback) {
        picked.push({
          price: fallbackPrice,
          kind,
          touches: 1,
          strength: 0.4,
          label: kind === "support" ? "Support 1" : "Resistance 1",
        });
      }
    }
    return picked;
  };

  const supports = pickLevels(supportClusters, "support", fallbackSupport);
  const resistances = pickLevels(resistanceClusters, "resistance", fallbackResistance);
  const levels: AnalysisLevel[] = [...resistances, ...supports].sort((a, b) => b.price - a.price);
  const nearestSupport = supports[0]?.price;
  const nearestResistance = resistances[0]?.price;

  // ---------- trend lines ----------
  const upper = buildTrendline(pivots, "high", bars, n, tfSec, atr);
  const lower = buildTrendline(pivots, "low", bars, n, tfSec, atr);
  const internalTrendlines: InternalTrendline[] = [];
  if (upper && upper.points[1].price <= lastPrice + atr * 4) internalTrendlines.push(upper);
  if (lower && lower.points[1].price >= lastPrice - atr * 4) internalTrendlines.push(lower);
  const trendlines: AnalysisTrendline[] = internalTrendlines.map((t) => ({
    id: t.id,
    role: t.role,
    points: t.points,
    color: t.color,
    label: t.label,
  }));

  // ---------- chart patterns ----------
  const patterns = detectPatterns(pivots, bars, atr, n, tfSec, lastPrice);

  // ---------- directional score ----------
  let score = 0;
  const reasons: AnalysisReason[] = [];
  const add = (weight: number, text: string) => {
    if (weight === 0) return;
    score += weight;
    reasons.push({ text, weight });
  };

  const ema20 = computeEmaLine(bars, 20);
  const ema50 = computeEmaLine(bars, 50);
  const ema200 = computeEmaLine(bars, 200);
  const e20 = lastOf(ema20)?.value ?? lastPrice;
  const e50 = lastOf(ema50)?.value ?? lastPrice;
  const e200 = lastOf(ema200)?.value ?? lastPrice;

  add(e20 > e50 ? 8 : -8, e20 > e50 ? "EMA 20 is above EMA 50" : "EMA 20 is below EMA 50");
  add(e50 > e200 ? 9 : -9, e50 > e200 ? "EMA 50 is above EMA 200" : "EMA 50 is below EMA 200");
  add(lastPrice > e200 ? 8 : -8, lastPrice > e200 ? "Price is above EMA 200" : "Price is below EMA 200");

  if (ema20.length > 11) {
    const slope = e20 - ema20[ema20.length - 11].value;
    if (slope > atr * 0.2) add(6, "EMA 20 is rising");
    else if (slope < -atr * 0.2) add(-6, "EMA 20 is falling");
  }

  // Swing structure
  const highs = pivots.filter((p) => p.kind === "high");
  const lows = pivots.filter((p) => p.kind === "low");
  if (highs.length >= 2 && lows.length >= 2) {
    const hPrev = highs[highs.length - 2];
    const hLast = highs[highs.length - 1];
    const lPrev = lows[lows.length - 2];
    const lLast = lows[lows.length - 1];
    const higherHigh = hLast.price > hPrev.price + atr * 0.1;
    const lowerHigh = hLast.price < hPrev.price - atr * 0.1;
    const higherLow = lLast.price > lPrev.price + atr * 0.1;
    const lowerLow = lLast.price < lPrev.price - atr * 0.1;
    if (higherHigh && higherLow) add(15, "Higher highs and higher lows (uptrend structure)");
    else if (lowerHigh && lowerLow) add(-15, "Lower highs and lower lows (downtrend structure)");
    else if (higherHigh && lowerLow) reasons.push({ text: "Swings are expanding in both directions", weight: 0 });
    else if (lowerHigh && higherLow) reasons.push({ text: "Swings are compressing (triangle structure)", weight: 0 });
  }

  // Momentum
  const rsiSeries = computeRsiSeries(bars, 14);
  const rsi = lastOf(rsiSeries)?.value;
  if (rsi !== undefined) {
    if (rsi >= 70) add(-4, `RSI ${rsi.toFixed(0)} is overbought, chase risk is high`);
    else if (rsi >= 55) add(9, `RSI ${rsi.toFixed(0)} shows strong momentum`);
    else if (rsi <= 30) add(4, `RSI ${rsi.toFixed(0)} is oversold, bounce risk is high`);
    else if (rsi <= 45) add(-9, `RSI ${rsi.toFixed(0)} is weak`);
  }

  const macd = computeMacdSeries(bars, 12, 26, 9);
  const histLast = lastOf(macd.histogram)?.value;
  const histPrev = macd.histogram.length > 1 ? macd.histogram[macd.histogram.length - 2].value : undefined;
  if (histLast !== undefined) {
    add(histLast > 0 ? 8 : -8, histLast > 0 ? "MACD histogram is positive" : "MACD histogram is negative");
    if (histPrev !== undefined && Math.abs(histLast - histPrev) > atr * 0.01) {
      add(histLast > histPrev ? 3 : -3, histLast > histPrev ? "MACD momentum is rising" : "MACD momentum is falling");
    }
  }

  // 20-bar breakout
  if (n > 21) {
    const win = bars.slice(n - 21, n - 1);
    const high20 = Math.max(...win.map((b) => b.high));
    const low20 = Math.min(...win.map((b) => b.low));
    if (lastPrice > high20) add(10, "Price closed above the 20-bar high");
    else if (lastPrice < low20) add(-10, "Price closed below the 20-bar low");
  }

  // Room to the nearest level
  if (nearestSupport !== undefined && nearestResistance !== undefined) {
    const dS = lastPrice - nearestSupport;
    const dR = nearestResistance - lastPrice;
    if (dS < dR * 0.55) add(5, `Price sits closer to support at $${nearestSupport.toFixed(2)}`);
    else if (dR < dS * 0.55) add(-5, `Price sits closer to resistance at $${nearestResistance.toFixed(2)}`);
  }

  // Trendline breaks
  for (const tl of internalTrendlines) {
    const lineAtLast = tl.anchorPrice + tl.slopePerBar * (n - 1 - tl.anchorIndex);
    if (tl.role === "upper" && lastPrice > lineAtLast + atr * 0.15) {
      add(8, "Price broke above the upper trendline");
    } else if (tl.role === "lower" && lastPrice < lineAtLast - atr * 0.15) {
      add(-8, "Price broke below the lower trendline");
    }
  }

  // Only the single primary pattern feeds the score. A forming pattern gets half
  // weight so an unconfirmed shape cannot flip the whole read by itself.
  const primaryPattern = patterns[0];
  if (primaryPattern && primaryPattern.bias !== "neutral") {
    const baseW = Math.max(4, Math.min(14, Math.round(primaryPattern.confidence * 0.15)));
    const w = primaryPattern.status === "confirmed" ? baseW : Math.max(2, Math.round(baseW * 0.5));
    add(
      primaryPattern.bias === "bullish" ? w : -w,
      `${primaryPattern.name} pattern is ${primaryPattern.bias} (${primaryPattern.status})`
    );
  }

  score = Math.round(clamp(score, -100, 100));

  const bias: AnalysisBias =
    score >= 35 ? "BULLISH" : score >= 12 ? "LEAN_BULLISH" : score <= -35 ? "BEARISH" : score <= -12 ? "LEAN_BEARISH" : "NEUTRAL";
  const direction: AnalysisDirection = score >= 12 ? "UP" : score <= -12 ? "DOWN" : "SIDEWAYS";

  const opposing = reasons.filter((r) => Math.sign(r.weight) !== 0 && Math.sign(r.weight) !== Math.sign(score)).length;
  const confidence = Math.round(clamp(40 + Math.abs(score) * 0.55 - opposing * 2, 38, 95));

  const invalidation = direction === "UP" ? nearestSupport : direction === "DOWN" ? nearestResistance : undefined;

  const sortedReasons = [...reasons].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  const topReasons = sortedReasons.filter((r) => r.weight !== 0).slice(0, 5);
  const contextReasons = sortedReasons.filter((r) => r.weight === 0).slice(0, 1);

  const dirText =
    direction === "UP" ? "favors upside" : direction === "DOWN" ? "favors downside" : "no clear directional edge";
  let summary = `${BIAS_LABEL[bias]} (${confidence}% confidence), ${dirText}.`;
  if (nearestSupport !== undefined && nearestResistance !== undefined) {
    summary += ` Support $${nearestSupport.toFixed(2)}, resistance $${nearestResistance.toFixed(2)}.`;
  } else if (patterns.length > 0) {
    summary += ` ${patterns[0].name} is forming.`;
  }

  return {
    ready: true,
    bias,
    biasLabel: BIAS_LABEL[bias],
    direction,
    score,
    confidence,
    lastPrice: round2(lastPrice),
    atr: round2(atr),
    levels,
    trendlines,
    patterns,
    reasons: [...topReasons, ...contextReasons],
    nearestSupport,
    nearestResistance,
    invalidation,
    summary,
  };
}

// ============================================================================
// Multi-timeframe analysis: higher-timeframe scenario, trade plan, and signals
// ============================================================================

export const MTF_TIMEFRAME_ORDER = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"] as const;

const MTF_LABEL: Record<string, string> = {
  "1m": "1M",
  "3m": "3M",
  "5m": "5M",
  "15m": "15M",
  "30m": "30M",
  "1h": "1H",
  "4h": "4H",
  "1d": "1D",
};

export interface TimeframeRead {
  timeframe: string;
  label: string;
  role: "current" | "higher";
  bias: AnalysisBias;
  biasLabel: string;
  direction: AnalysisDirection;
  score: number;
  confidence: number;
  nearestSupport?: number;
  nearestResistance?: number;
  levels?: AnalysisLevel[];
  summary: string;
}

export interface AutoSignalPlan {
  side: "BUY" | "SELL";
  entry: number;
  stopLoss: number;
  takeProfit: number;
  risk: number;
  reward: number;
  rr: number;
  confidence: number;
  reason: string;
  time: number;
}

export interface AutoSignalMarker {
  time: number;
  side: "BUY" | "SELL";
  price: number;
  reason: string;
  /** Result of a simple 1.5R check (1.2 ATR stop, 1.8 ATR target) on later loaded candles. */
  outcome: "WIN" | "LOSS" | "OPEN";
  strength: 1 | 2 | 3;
}

export interface MultiTimeframeLevel {
  timeframe: string;
  label: string;
  price: number;
  kind: "support" | "resistance";
}

export type MtfAlignment = "ALIGNED" | "MIXED" | "CONFLICT" | "NEUTRAL";

export interface AutoMultiAnalysis {
  ready: boolean;
  current: AutoAnalysisResult;
  /** Current timeframe first, then every higher timeframe that has enough data. */
  timeframes: TimeframeRead[];
  higherTimeframes: TimeframeRead[];
  higherDirection: AnalysisDirection;
  higherScore: number;
  combinedScore: number;
  combinedBias: AnalysisBias;
  combinedBiasLabel: string;
  combinedDirection: AnalysisDirection;
  confidence: number;
  alignment: MtfAlignment;
  alignmentLabel: string;
  scenario: string;
  signal: AutoSignalPlan | null;
  waitReason?: string;
  markers: AutoSignalMarker[];
  signalStats: { wins: number; losses: number; open: number };
  /** Nearest support / resistance of each higher timeframe. */
  levels: MultiTimeframeLevel[];
}

function biasFromScore(score: number): AnalysisBias {
  return score >= 35
    ? "BULLISH"
    : score >= 12
    ? "LEAN_BULLISH"
    : score <= -35
    ? "BEARISH"
    : score <= -12
    ? "LEAN_BEARISH"
    : "NEUTRAL";
}

function directionFromScore(score: number): AnalysisDirection {
  return score >= 12 ? "UP" : score <= -12 ? "DOWN" : "SIDEWAYS";
}

/**
 * Picks up to three higher timeframes for the current chart: a nearby one, a
 * medium one, and a long one (for example 5m -> 15m, 1h, 4h).
 */
export function pickHigherTimeframes(timeframe: string): string[] {
  const tfSec = TIMEFRAME_SECONDS[timeframe] || 0;
  const idx = (MTF_TIMEFRAME_ORDER as readonly string[]).indexOf(timeframe);
  if (idx < 0 || tfSec <= 0) return [];
  const higher = MTF_TIMEFRAME_ORDER.slice(idx + 1).filter((tf) => (TIMEFRAME_SECONDS[tf] || 0) > tfSec);
  const out: string[] = [];
  for (const ratio of [3, 12, 48]) {
    const found = higher.find((tf) => TIMEFRAME_SECONDS[tf] / tfSec >= ratio && !out.includes(tf));
    if (found) out.push(found);
  }
  return out.slice(0, 3);
}

/**
 * Recent rule-based continuation signals on the chart timeframe, filtered so they
 * only trade in the favored direction (with the higher-timeframe scenario).
 */
export function detectAutoSignalMarkers(
  candles: GoldCandle[],
  allowedDirection: AnalysisDirection,
  maxSignals = 4
): AutoSignalMarker[] {
  if (allowedDirection === "SIDEWAYS") return [];
  const bars = (candles || []).filter(
    (c) => c && Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.high) && Number.isFinite(c.low)
  );
  if (bars.length < 80) return [];
  const slice = bars.slice(Math.max(0, bars.length - 800));
  const m = slice.length;
  if (m < 80) return [];

  const ema20 = computeEmaLine(slice, 20);
  const ema50 = computeEmaLine(slice, 50);
  const ema200 = computeEmaLine(slice, 200);
  const rsiSeries = computeRsiSeries(slice, 14);
  const rsiByIndex = new Map<number, number>();
  rsiSeries.forEach((p, idx) => rsiByIndex.set(14 + idx, p.value));
  const atrSeries = computeAtrSeries(slice, 14);
  const atrByIndex = new Map<number, number>();
  atrSeries.forEach((p, idx) => atrByIndex.set(14 + idx, p.value));
  const volumes = slice.map((b) => (b.volume > 0 ? b.volume : 0));
  const hasVolume = volumes.some((v) => v > 0);

  const out: AutoSignalMarker[] = [];
  let lastIdx = -100;
  // Skip the last few bars so a still-forming bar does not flicker a signal.
  const end = m - 3;
  for (let i = 55; i < end; i++) {
    if (i - lastIdx < 12) continue;
    const c = slice[i];
    const prev = slice[i - 1];
    const e20 = ema20[i].value;
    const e50 = ema50[i].value;
    const e20p = ema20[i - 1].value;
    const e200 = ema200[i]?.value;
    const r = rsiByIndex.get(i) ?? 50;
    let side: "BUY" | "SELL" | null = null;
    let reason = "";
    let setupScore = 50;

    if (allowedDirection === "UP") {
      let priorHigh = -Infinity;
      for (let j = i - 20; j < i; j++) priorHigh = Math.max(priorHigh, slice[j].high);
      let rsiDipped = false;
      for (let j = Math.max(0, i - 5); j < i; j++) {
        if ((rsiByIndex.get(j) ?? 50) < 48) rsiDipped = true;
      }
      const trendUp = e20 > e50 && (e200 === undefined || c.close > e200);
      const breakout = c.close > priorHigh && trendUp && r < 72;
      const crossUp = c.close > e20 && prev.close <= e20p && trendUp && rsiDipped && r >= 40 && r < 68;
      if (breakout || crossUp) {
        side = "BUY";
        reason = breakout
          ? "Breakout above the 20-bar high in an uptrend"
          : "Pullback recovery above EMA 20 after an RSI dip in an uptrend";
        setupScore = 45 + (breakout ? 12 : 6) + (r >= 50 && r <= 66 ? 10 : 0);
      }
    } else if (allowedDirection === "DOWN") {
      let priorLow = Infinity;
      for (let j = i - 20; j < i; j++) priorLow = Math.min(priorLow, slice[j].low);
      let rsiPopped = false;
      for (let j = Math.max(0, i - 5); j < i; j++) {
        if ((rsiByIndex.get(j) ?? 50) > 52) rsiPopped = true;
      }
      const trendDown = e20 < e50 && (e200 === undefined || c.close < e200);
      const breakdown = c.close < priorLow && trendDown && r > 28;
      const crossDown = c.close < e20 && prev.close >= e20p && trendDown && rsiPopped && r <= 60 && r > 32;
      if (breakdown || crossDown) {
        side = "SELL";
        reason = breakdown
          ? "Breakdown below the 20-bar low in a downtrend"
          : "Pullback rejection below EMA 20 after an RSI bounce in a downtrend";
        setupScore = 45 + (breakdown ? 12 : 6) + (r >= 34 && r <= 50 ? 10 : 0);
      }
    }
    if (!side) continue;

    // Volume is a bonus when the feed has real volume.
    if (hasVolume) {
      let vSum = 0;
      for (let j = Math.max(0, i - 20); j < i; j++) vSum += volumes[j];
      const count = Math.min(20, i);
      const avgV = count > 0 ? vSum / count : 0;
      const volRatio = avgV > 0 ? volumes[i] / avgV : 1;
      if (volRatio >= 1.25) setupScore += 20;
      else if (volRatio >= 1.0) setupScore += 8;
      else setupScore -= 10;
    }

    // Simple forward check on the loaded candles: 1.2 ATR stop, 1.8 ATR target (1.5R).
    const atr = atrByIndex.get(i) ?? Math.max(c.close * 0.002, 0.5);
    const dir = side === "BUY" ? 1 : -1;
    const entry = c.close;
    const stop = entry - dir * atr * 1.2;
    const target = entry + dir * atr * 1.8;
    let outcome: "WIN" | "LOSS" | "OPEN" = "OPEN";
    const limit = Math.min(m - 1, i + 40);
    for (let j = i + 1; j <= limit; j++) {
      const b = slice[j];
      if (side === "BUY") {
        if (b.low <= stop) {
          outcome = "LOSS";
          break;
        }
        if (b.high >= target) {
          outcome = "WIN";
          break;
        }
      } else {
        if (b.high >= stop) {
          outcome = "LOSS";
          break;
        }
        if (b.low <= target) {
          outcome = "WIN";
          break;
        }
      }
    }
    const strength: 1 | 2 | 3 = setupScore >= 75 ? 3 : setupScore >= 55 ? 2 : 1;
    out.push({ time: c.time, price: round2(entry), side, reason, outcome, strength });
    lastIdx = i;
  }
  return out.slice(-maxSignals);
}

function pickTargetDistance(
  entry: number,
  risk: number,
  candidates: number[],
  dir: 1 | -1,
  atr: number
): number {
  const frontRun = clamp(atr * 0.25, 0.5, 1.5);
  const valid = candidates
    .map((c) => (c - entry) * dir - frontRun)
    .filter((d) => d >= risk * 1.25)
    .sort((a, b) => a - b);
  if (valid.length === 0) return risk * 2;
  return clamp(valid[0], risk * 1.25, risk * 3.5);
}

/**
 * Reads the current timeframe together with higher timeframes, builds the longer
 * scenario, and proposes a trade plan (entry / stop / target) only when the
 * timeframes line up. Analysis only — it never places or changes orders.
 */
export function runGoldMultiTimeframeAnalysis(candles: GoldCandle[], timeframe: string): AutoMultiAnalysis {
  const current = runGoldAutoAnalysis(candles, timeframe);
  const empty: AutoMultiAnalysis = {
    ready: false,
    current,
    timeframes: [],
    higherTimeframes: [],
    higherDirection: "SIDEWAYS",
    higherScore: 0,
    combinedScore: 0,
    combinedBias: "NEUTRAL",
    combinedBiasLabel: BIAS_LABEL.NEUTRAL,
    combinedDirection: "SIDEWAYS",
    confidence: 0,
    alignment: "NEUTRAL",
    alignmentLabel: "No clear higher-timeframe trend",
    scenario: "Not enough candles for multi-timeframe analysis yet.",
    signal: null,
    waitReason: "Not enough candles yet.",
    markers: [],
    signalStats: { wins: 0, losses: 0, open: 0 },
    levels: [],
  };
  if (!current.ready) return empty;

  const validInput = (candles || []).filter(
    (c) => c && Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.high) && Number.isFinite(c.low)
  );
  const currentBars = normalizeGoldCandles(validInput, timeframe);
  if (currentBars.length < 60) return empty;
  const lastTime = currentBars[currentBars.length - 1].time;

  const currentLabel = MTF_LABEL[timeframe] || timeframe.toUpperCase();
  const currentRead: TimeframeRead = {
    timeframe,
    label: currentLabel,
    role: "current",
    bias: current.bias,
    biasLabel: current.biasLabel,
    direction: current.direction,
    score: current.score,
    confidence: current.confidence,
    nearestSupport: current.nearestSupport,
    nearestResistance: current.nearestResistance,
    levels: current.levels,
    summary: current.summary,
  };

  const higherTimeframes: TimeframeRead[] = [];
  for (const tf of pickHigherTimeframes(timeframe)) {
    const bars = normalizeGoldCandles(validInput, tf);
    if (bars.length < 60) continue;
    const res = runGoldAutoAnalysis(bars, tf);
    if (!res.ready) continue;
    higherTimeframes.push({
      timeframe: tf,
      label: MTF_LABEL[tf] || tf.toUpperCase(),
      role: "higher",
      bias: res.bias,
      biasLabel: res.biasLabel,
      direction: res.direction,
      score: res.score,
      confidence: res.confidence,
      nearestSupport: res.nearestSupport,
      nearestResistance: res.nearestResistance,
      levels: res.levels,
      summary: res.summary,
    });
  }

  // Nearer higher timeframes get more weight; the current timeframe has the base weight.
  const higherWeights = [0.85, 0.7, 0.55];
  let combinedNumerator = current.score;
  let combinedDenominator = 1;
  let higherNumerator = 0;
  let higherDenominator = 0;
  higherTimeframes.forEach((read, i) => {
    const w = higherWeights[i] ?? 0.5;
    combinedNumerator += read.score * w;
    combinedDenominator += w;
    higherNumerator += read.score * w;
    higherDenominator += w;
  });
  const combinedScore = Math.round(clamp(combinedNumerator / combinedDenominator, -100, 100));
  const higherScore = higherDenominator > 0 ? Math.round(clamp(higherNumerator / higherDenominator, -100, 100)) : 0;
  const combinedBias = biasFromScore(combinedScore);
  const combinedDirection = directionFromScore(combinedScore);
  const higherDirection = higherDenominator > 0 ? directionFromScore(higherScore) : "SIDEWAYS";

  let alignment: MtfAlignment = "NEUTRAL";
  let alignmentLabel = "No clear higher-timeframe trend";
  if (higherDirection !== "SIDEWAYS") {
    const hSign = higherScore > 0 ? 1 : -1;
    const opposing = higherTimeframes.filter((r) => Math.abs(r.score) >= 12 && Math.sign(r.score) === -hSign).length;
    if (current.direction !== "SIDEWAYS" && current.direction !== higherDirection) {
      alignment = "CONFLICT";
      alignmentLabel = "Conflict — the current timeframe moves against the higher timeframe";
    } else if (current.direction === higherDirection && opposing === 0) {
      alignment = "ALIGNED";
      alignmentLabel = "Aligned — current and higher timeframes point the same way";
    } else {
      alignment = "MIXED";
      alignmentLabel = "Mixed — higher timeframes are not all in line";
    }
  }

  const combinedSign = Math.sign(combinedScore);
  const disagree = [currentRead, ...higherTimeframes].filter(
    (r) => combinedSign !== 0 && Math.abs(r.score) >= 12 && Math.sign(r.score) !== combinedSign
  ).length;
  const confidence = Math.round(clamp(40 + Math.abs(combinedScore) * 0.5 - disagree * 5, 35, 95));

  const htfNames = higherTimeframes.map((r) => r.label).join(", ");
  let scenario: string;
  if (higherTimeframes.length === 0) {
    scenario = `No higher-timeframe data is ready yet. Reading the ${currentLabel} chart only: ${
      combinedDirection === "UP" ? "it favors upside" : combinedDirection === "DOWN" ? "it favors downside" : "no clear direction"
    }.`;
  } else if (higherDirection === "SIDEWAYS") {
    scenario = `Higher timeframes (${htfNames}) give no clear trend. On ${currentLabel}, ${
      current.direction === "UP"
        ? "buyers have the short-term edge"
        : current.direction === "DOWN"
        ? "sellers have the short-term edge"
        : "price is ranging"
    }. Trade small until higher timeframes agree.`;
  } else {
    const fav = higherDirection === "UP" ? "upside" : "downside";
    const act = higherDirection === "UP" ? "look for buys on pullbacks" : "look for sells on rallies";
    scenario =
      `Higher timeframes (${htfNames}) favor ${fav} (${higherScore > 0 ? "+" : ""}${higherScore}). ` +
      (alignment === "ALIGNED"
        ? `${currentLabel} agrees, so ${act}.`
        : alignment === "CONFLICT"
        ? `${currentLabel} is pulling the other way. Wait for the pullback or reversal before you trade with the higher timeframe.`
        : `${currentLabel} is not fully in line, so ${act} only after a clear trigger.`);
  }

  const levels: MultiTimeframeLevel[] = [];
  for (const r of higherTimeframes) {
    if (r.nearestSupport !== undefined) {
      levels.push({ timeframe: r.timeframe, label: r.label, price: r.nearestSupport, kind: "support" });
    }
    if (r.nearestResistance !== undefined) {
      levels.push({ timeframe: r.timeframe, label: r.label, price: r.nearestResistance, kind: "resistance" });
    }
  }

  const entry = current.lastPrice;
  const atr = Math.max(current.atr, entry * 0.0004);
  let signal: AutoSignalPlan | null = null;
  let waitReason: string | undefined;
  const against: AnalysisDirection = combinedDirection === "UP" ? "DOWN" : "UP";

  if (combinedDirection === "SIDEWAYS") {
    waitReason = "No clear direction across timeframes. Wait for a breakout or a stronger trend.";
  } else if (Math.abs(combinedScore) < 18 || confidence < 50) {
    waitReason = `The edge is weak (score ${combinedScore > 0 ? "+" : ""}${combinedScore}). Wait for a stronger setup.`;
  } else if (current.direction === against) {
    waitReason = `The ${currentLabel} chart is pulling back against the ${
      higherTimeframes.length ? "higher timeframe" : "trend"
    }. Wait for the pullback to end.`;
  } else {
    const side: "BUY" | "SELL" = combinedDirection === "UP" ? "BUY" : "SELL";
    const dir: 1 | -1 = side === "BUY" ? 1 : -1;
    const supports = [current.nearestSupport, ...levels.filter((l) => l.kind === "support").map((l) => l.price)].filter(
      (v): v is number => typeof v === "number" && v < entry - atr * 0.25
    );
    const resistances = [current.nearestResistance, ...levels.filter((l) => l.kind === "resistance").map((l) => l.price)].filter(
      (v): v is number => typeof v === "number" && v > entry + atr * 0.25
    );
    // For a buy, the stop sits under the nearest support; for a sell, above the nearest resistance.
    const rawRisk =
      side === "BUY"
        ? supports.length
          ? entry - Math.max(...supports)
          : atr * 1.5
        : resistances.length
        ? Math.min(...resistances) - entry
        : atr * 1.5;
    const risk = clamp(rawRisk, atr * 0.75, atr * 3);
    const swingBarriers = findConfirmedSwings(currentBars, atr)
      .filter((p) => (side === "BUY" ? p.kind === "high" : p.kind === "low"))
      .map((p) => p.price);
    const levelKind = side === "BUY" ? "resistance" : "support";
    const levelBarriers = [
      ...current.levels.filter((l) => l.kind === levelKind).map((l) => l.price),
      ...higherTimeframes.flatMap((r) => (r.levels ?? []).filter((l) => l.kind === levelKind).map((l) => l.price)),
      ...(side === "BUY" ? resistances : supports),
      ...swingBarriers,
    ];
    const targetDist = pickTargetDistance(entry, risk, levelBarriers, dir, atr);
    const stopLoss = round2(entry - dir * risk);
    const takeProfit = round2(entry + dir * targetDist);
    const actualRisk = round2(Math.abs(entry - stopLoss));
    const actualReward = round2(Math.abs(takeProfit - entry));
    const rr = Number((actualReward / Math.max(0.01, actualRisk)).toFixed(2));
    const favWord = combinedDirection === "UP" ? "upside" : "downside";
    const htfPart = higherTimeframes.length
      ? `Higher timeframes (${htfNames}) favor ${favWord}`
      : `${currentLabel} favors ${favWord}`;
    const alignPart = alignment === "ALIGNED" ? ` and ${currentLabel} agrees` : "";
    const reason = `${htfPart}${alignPart}. ${side} setup: entry $${round2(entry).toFixed(2)}, stop $${stopLoss.toFixed(2)}, target $${takeProfit.toFixed(2)} (${rr.toFixed(2)}R).`;
    signal = {
      side,
      entry: round2(entry),
      stopLoss,
      takeProfit,
      risk: actualRisk,
      reward: actualReward,
      rr,
      confidence,
      reason,
      time: lastTime,
    };
  }

  const tradeDirection: AnalysisDirection = higherDirection !== "SIDEWAYS" ? higherDirection : combinedDirection;
  const allMarkers = tradeDirection === "SIDEWAYS" ? [] : detectAutoSignalMarkers(currentBars, tradeDirection, 8);
  const markers = allMarkers.slice(-4);
  const signalStats = {
    wins: allMarkers.filter((m) => m.outcome === "WIN").length,
    losses: allMarkers.filter((m) => m.outcome === "LOSS").length,
    open: allMarkers.filter((m) => m.outcome === "OPEN").length,
  };

  return {
    ready: true,
    current,
    timeframes: [currentRead, ...higherTimeframes],
    higherTimeframes,
    higherDirection,
    higherScore,
    combinedScore,
    combinedBias,
    combinedBiasLabel: BIAS_LABEL[combinedBias],
    combinedDirection,
    confidence,
    alignment,
    alignmentLabel,
    scenario,
    signal,
    waitReason,
    markers,
    signalStats,
    levels,
  };
}
