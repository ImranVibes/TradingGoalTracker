import type { GoldCandle } from "./ctrader";
import {
  TIMEFRAME_SECONDS,
  computeAtrSeries,
  computeEmaLine,
  computeMacdSeries,
  computeRsiSeries,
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

interface Pivot {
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

  const lastPivot = out[out.length - 1];
  if (dir === "up") {
    if (
      candHigh.index > 0 &&
      (!lastPivot ||
        (lastPivot.kind === "low" &&
          candHigh.index > lastPivot.index &&
          candHigh.price - lastPivot.price >= th * 0.4))
    ) {
      out.push({ index: candHigh.index, time: bars[candHigh.index].time, price: candHigh.price, kind: "high" });
    }
  } else if (
    candLow.index > 0 &&
    (!lastPivot ||
      (lastPivot.kind === "high" &&
        candLow.index > lastPivot.index &&
        lastPivot.price - candLow.price >= th * 0.4))
  ) {
    out.push({ index: candLow.index, time: bars[candLow.index].time, price: candLow.price, kind: "low" });
  }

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

function buildTrendline(
  pivots: Pivot[],
  kind: "high" | "low",
  bars: GoldCandle[],
  n: number,
  tfSec: number
): InternalTrendline | null {
  const ofKind = pivots.filter((p) => p.kind === kind);
  if (ofKind.length < 2) return null;
  const b = ofKind[ofKind.length - 1];
  const a = ofKind[ofKind.length - 2];
  const span = b.index - a.index;
  if (span < 2) return null;
  const slopePerBar = (b.price - a.price) / span;
  const gap = n >= 2 ? Math.max(1, bars[n - 1].time - bars[n - 2].time) : tfSec;
  const extendBars = 10;
  const endLogical = n - 1 + extendBars;
  const projected = b.price + slopePerBar * (endLogical - b.index);
  const endTime = bars[n - 1].time + extendBars * gap;
  const isUpper = kind === "high";
  return {
    id: `auto_tl_${kind}`,
    role: isUpper ? "upper" : "lower",
    color: isUpper ? "#e8686e" : "#57c793",
    label: isUpper ? "Upper trendline" : "Lower trendline",
    points: [
      { time: a.time, price: round2(a.price) },
      { time: endTime, price: round2(projected) },
    ],
    anchorIndex: b.index,
    anchorPrice: b.price,
    slopePerBar,
  };
}

function detectPatterns(
  pivots: Pivot[],
  bars: GoldCandle[],
  atr: number,
  n: number,
  tfSec: number
): AnalysisPattern[] {
  const highs = pivots.filter((p) => p.kind === "high");
  const lows = pivots.filter((p) => p.kind === "low");
  const found: AnalysisPattern[] = [];
  const rightTime = bars[n - 1].time + 6 * tfSec;
  const minLegDepth = atr * 1.5;

  const lowsBetween = (from: number, to: number) => lows.filter((l) => l.index > from && l.index < to);
  const highsBetween = (from: number, to: number) => highs.filter((h) => h.index > from && h.index < to);

  const recency = (anchorIndex: number) => 1 - clamp((n - 1 - anchorIndex) / Math.max(1, n), 0, 1);

  // ---------- Head & Shoulders (bearish) ----------
  {
    const recent = highs.slice(-6);
    let best: { score: number; pattern: AnalysisPattern } | null = null;
    for (let i = 0; i < recent.length - 2; i++) {
      for (let j = i + 1; j < recent.length - 1; j++) {
        for (let k = j + 1; k < recent.length; k++) {
          const ls = recent[i];
          const head = recent[j];
          const rs = recent[k];
          const shoulderDiff = Math.abs(ls.price - rs.price);
          if (shoulderDiff > atr * 1.3) continue;
          if (!(head.price > ls.price + atr * 0.3 && head.price > rs.price + atr * 0.3)) continue;
          const neckLows = lowsBetween(ls.index, rs.index);
          if (!neckLows.length) continue;
          const neck = neckLows.reduce((a, b) => (a.price < b.price ? a : b));
          if (head.price - neck.price < minLegDepth) continue;
          const symmetry = 1 - shoulderDiff / Math.max(0.0001, atr * 1.3);
          const score = symmetry * 0.6 + recency(rs.index) * 0.4;
          if (best && score <= best.score) continue;
          const outline: DrawingPoint[] = [{ time: ls.time, price: round2(ls.price) }];
          const leftLow = neckLows.filter((l) => l.index < head.index);
          if (leftLow.length) {
            const neckL = leftLow.reduce((a, b) => (a.price < b.price ? a : b));
            outline.push({ time: neckL.time, price: round2(neckL.price) });
          }
          outline.push({ time: head.time, price: round2(head.price) });
          const rightLow = neckLows.filter((l) => l.index > head.index);
          if (rightLow.length) {
            const neckR = rightLow.reduce((a, b) => (a.price < b.price ? a : b));
            outline.push({ time: neckR.time, price: round2(neckR.price) });
          }
          outline.push({ time: rs.time, price: round2(rs.price) });
          best = {
            score,
            pattern: {
              name: "Head & Shoulders",
              bias: "bearish",
              confidence: Math.round(clamp(58 + symmetry * 24, 55, 86)),
              description: "Three peaks with a higher middle peak. A break under the neckline favors sellers.",
              outline,
              neckline: { price: round2(neck.price), fromTime: ls.time, toTime: rightTime },
            },
          };
        }
      }
    }
    if (best) found.push(best.pattern);
  }

  // ---------- Inverse Head & Shoulders (bullish) ----------
  {
    const recent = lows.slice(-6);
    let best: { score: number; pattern: AnalysisPattern } | null = null;
    for (let i = 0; i < recent.length - 2; i++) {
      for (let j = i + 1; j < recent.length - 1; j++) {
        for (let k = j + 1; k < recent.length; k++) {
          const ls = recent[i];
          const head = recent[j];
          const rs = recent[k];
          const shoulderDiff = Math.abs(ls.price - rs.price);
          if (shoulderDiff > atr * 1.3) continue;
          if (!(head.price < ls.price - atr * 0.3 && head.price < rs.price - atr * 0.3)) continue;
          const neckHighs = highsBetween(ls.index, rs.index);
          if (!neckHighs.length) continue;
          const neck = neckHighs.reduce((a, b) => (a.price > b.price ? a : b));
          if (neck.price - head.price < minLegDepth) continue;
          const symmetry = 1 - shoulderDiff / Math.max(0.0001, atr * 1.3);
          const score = symmetry * 0.6 + recency(rs.index) * 0.4;
          if (best && score <= best.score) continue;
          const outline: DrawingPoint[] = [{ time: ls.time, price: round2(ls.price) }];
          const leftHigh = neckHighs.filter((h) => h.index < head.index);
          if (leftHigh.length) {
            const neckL = leftHigh.reduce((a, b) => (a.price > b.price ? a : b));
            outline.push({ time: neckL.time, price: round2(neckL.price) });
          }
          outline.push({ time: head.time, price: round2(head.price) });
          const rightHigh = neckHighs.filter((h) => h.index > head.index);
          if (rightHigh.length) {
            const neckR = rightHigh.reduce((a, b) => (a.price > b.price ? a : b));
            outline.push({ time: neckR.time, price: round2(neckR.price) });
          }
          outline.push({ time: rs.time, price: round2(rs.price) });
          best = {
            score,
            pattern: {
              name: "Inverse Head & Shoulders",
              bias: "bullish",
              confidence: Math.round(clamp(58 + symmetry * 24, 55, 86)),
              description: "Three troughs with a lower middle trough. A break above the neckline favors buyers.",
              outline,
              neckline: { price: round2(neck.price), fromTime: ls.time, toTime: rightTime },
            },
          };
        }
      }
    }
    if (best) found.push(best.pattern);
  }

  // ---------- Double Top (bearish) ----------
  {
    const recent = highs.slice(-6);
    const tolerance = Math.max(atr * 0.85, (lastOf(bars)?.close || 1) * 0.0007);
    let best: { score: number; pattern: AnalysisPattern } | null = null;
    for (let j = recent.length - 1; j >= 1; j--) {
      for (let i = j - 1; i >= 0; i--) {
        const h1 = recent[i];
        const h2 = recent[j];
        if (h2.index - h1.index < 4) continue;
        if (Math.abs(h1.price - h2.price) > tolerance) continue;
        const between = lowsBetween(h1.index, h2.index);
        if (!between.length) continue;
        const neck = between.reduce((a, b) => (a.price < b.price ? a : b));
        if (Math.min(h1.price, h2.price) - neck.price < minLegDepth) continue;
        const similarity = 1 - Math.abs(h1.price - h2.price) / tolerance;
        const score = similarity * 0.65 + recency(h2.index) * 0.35;
        if (best && score <= best.score) continue;
        best = {
          score,
          pattern: {
            name: "Double Top",
            bias: "bearish",
            confidence: Math.round(clamp(56 + similarity * 22, 54, 82)),
            description: `Two highs near $${round2((h1.price + h2.price) / 2)}. A break under $${round2(neck.price)} favors sellers.`,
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
    if (best) found.push(best.pattern);
  }

  // ---------- Double Bottom (bullish) ----------
  {
    const recent = lows.slice(-6);
    const tolerance = Math.max(atr * 0.85, (lastOf(bars)?.close || 1) * 0.0007);
    let best: { score: number; pattern: AnalysisPattern } | null = null;
    for (let j = recent.length - 1; j >= 1; j--) {
      for (let i = j - 1; i >= 0; i--) {
        const l1 = recent[i];
        const l2 = recent[j];
        if (l2.index - l1.index < 4) continue;
        if (Math.abs(l1.price - l2.price) > tolerance) continue;
        const between = highsBetween(l1.index, l2.index);
        if (!between.length) continue;
        const neck = between.reduce((a, b) => (a.price > b.price ? a : b));
        if (neck.price - Math.max(l1.price, l2.price) < minLegDepth) continue;
        const similarity = 1 - Math.abs(l1.price - l2.price) / tolerance;
        const score = similarity * 0.65 + recency(l2.index) * 0.35;
        if (best && score <= best.score) continue;
        best = {
          score,
          pattern: {
            name: "Double Bottom",
            bias: "bullish",
            confidence: Math.round(clamp(56 + similarity * 22, 54, 82)),
            description: `Two lows near $${round2((l1.price + l2.price) / 2)}. A break above $${round2(neck.price)} favors buyers.`,
            outline: [
              { time: l1.time, price: round2(l1.price) },
              { time: l2.time, price: round2(l2.price) },
              { time: neck.time, price: round2(neck.price) },
            ].sort((a, b) => a.time - b.time),
            neckline: { price: round2(neck.price), fromTime: l1.time, toTime: rightTime },
          },
        };
      }
    }
    if (best) found.push(best.pattern);
  }

  // ---------- Triangles / Channels / Range from the last two highs and two lows ----------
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
    const outline = pivots
      .filter((p) => p.index >= firstIndex && p.index <= lastIndex)
      .sort((a, b) => a.index - b.index)
      .map((p) => ({ time: p.time, price: round2(p.price) }));
    const resistance = round2(avgHigh);
    const support = round2(avgLow);

    if (height >= atr * 1.5) {
      if (Math.abs(highSlope) <= flat && lowSlope > flat) {
        found.push({
          name: "Ascending Triangle",
          bias: "bullish",
          confidence: 64,
          description: `Rising lows into resistance near $${resistance}. A breakout above it favors buyers.`,
          outline,
          neckline: { price: resistance, fromTime: hA.time, toTime: rightTime },
        });
      } else if (highSlope < -flat && Math.abs(lowSlope) <= flat) {
        found.push({
          name: "Descending Triangle",
          bias: "bearish",
          confidence: 64,
          description: `Falling highs into support near $${support}. A breakdown below it favors sellers.`,
          outline,
          neckline: { price: support, fromTime: lA.time, toTime: rightTime },
        });
      } else if (highSlope > flat && lowSlope > flat) {
        found.push({
          name: "Rising Channel",
          bias: "bullish",
          confidence: 60,
          description: "Higher highs and higher lows inside a rising channel. Buyers keep control while the lower line holds.",
          outline,
        });
      } else if (highSlope < -flat && lowSlope < -flat) {
        found.push({
          name: "Falling Channel",
          bias: "bearish",
          confidence: 60,
          description: "Lower highs and lower lows inside a falling channel. Sellers keep control while the upper line holds.",
          outline,
        });
      } else if (Math.abs(highSlope) <= flat && Math.abs(lowSlope) <= flat) {
        found.push({
          name: "Range",
          bias: "neutral",
          confidence: 56,
          description: `Sideways range between $${support} and $${resistance}. Trade the edges until a close breaks out.`,
          outline,
          neckline: { price: resistance, fromTime: hA.time, toTime: rightTime },
        });
      }
    }
  }

  found.sort((a, b) => b.confidence - a.confidence);
  const seen = new Set<string>();
  const unique: AnalysisPattern[] = [];
  for (const p of found) {
    if (seen.has(p.name)) continue;
    seen.add(p.name);
    unique.push(p);
    if (unique.length >= 2) break;
  }
  return unique;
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

  // Significant swings only: ATR-based zig-zag, fractal fallback on quiet data.
  let pivots = zigzagPivots(bars, atr * 1.25);
  if (pivots.length < 4) pivots = fractalPivots(bars, 3, 3);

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
  const upper = buildTrendline(pivots, "high", bars, n, tfSec);
  const lower = buildTrendline(pivots, "low", bars, n, tfSec);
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
  const patterns = detectPatterns(pivots, bars, atr, n, tfSec);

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

  // Only the primary non-neutral pattern feeds the score; overlapping patterns
  // (for example a double top that also looks like a triangle) must not cancel out.
  const primaryPattern = patterns.find((p) => p.bias !== "neutral");
  if (primaryPattern) {
    const w = Math.max(4, Math.min(14, Math.round(primaryPattern.confidence * 0.15)));
    add(
      primaryPattern.bias === "bullish" ? w : -w,
      `${primaryPattern.name} pattern is ${primaryPattern.bias}`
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
