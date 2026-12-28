import type { GoldCandle } from "./ctrader";

export type DrawingToolType = "cursor" | "hline" | "trend" | "rect" | "fib" | "text";

export interface DrawingPoint {
  time: number;
  price: number;
}

export interface ChartDrawing {
  id: string;
  type: Exclude<DrawingToolType, "cursor">;
  points: DrawingPoint[];
  text?: string;
  color: string;
  lineWidth?: number;
  locked?: boolean;
}

export const DRAWING_TOOLS: Array<{
  id: DrawingToolType;
  label: string;
  title: string;
}> = [
  { id: "cursor", label: "Pan / Zoom", title: "Select and drag drawings, pan and zoom the chart" },
  { id: "hline", label: "H-Line", title: "Click the chart to place a horizontal price line" },
  { id: "trend", label: "Trend", title: "Click two points to draw a trend line" },
  { id: "rect", label: "Box", title: "Click two corners to draw a box" },
  { id: "fib", label: "Fib", title: "Click swing high and low for Fibonacci levels" },
  { id: "text", label: "Note", title: "Click the chart to add a text note" },
];

export const DRAWING_COLORS: Record<Exclude<DrawingToolType, "cursor">, string> = {
  hline: "#e2b45a",
  trend: "#f4d58d",
  rect: "#a58fe0",
  fib: "#7ba7d9",
  text: "#f4d58d",
};

export const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

export function roundPrice(price: number): number {
  return Number(price.toFixed(2));
}

export interface XY {
  x: number;
  y: number;
}

/**
 * Maps candle timestamps to chart logical positions (bar index, fractional between bars)
 * and back. Logical positions stay stable while the chart is panned, zoomed, or when
 * older candles are prepended, so drawings never detach from the bars they were placed on.
 */
export interface BarTimeMapper {
  readonly count: number;
  timeToLogical(time: number): number;
  logicalToTime(logical: number): number;
  snapTime(time: number): number;
}

export function createBarTimeMapper(candles: GoldCandle[], timeframeSec: number): BarTimeMapper {
  const times = candles.map((c) => c.time);
  const n = times.length;
  const tf = timeframeSec > 0 ? timeframeSec : 300;

  const stepAt = (index: number): number => {
    if (n >= 2) {
      if (index <= 0) return Math.max(1, times[1] - times[0]);
      if (index >= n - 1) return Math.max(1, times[n - 1] - times[n - 2]);
      return Math.max(1, times[index + 1] - times[index]);
    }
    return tf;
  };

  const timeToLogical = (time: number): number => {
    if (n === 0) return time > 0 ? 0 : 0;
    if (time <= times[0]) return (time - times[0]) / stepAt(0);
    if (time >= times[n - 1]) return n - 1 + (time - times[n - 1]) / stepAt(n - 1);
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= time) lo = mid;
      else hi = mid;
    }
    const span = Math.max(1, times[lo + 1] - times[lo]);
    return lo + (time - times[lo]) / span;
  };

  const logicalToTime = (logical: number): number => {
    if (n === 0) return Math.round(logical * tf);
    if (logical <= 0) return Math.round(times[0] + logical * stepAt(0));
    if (logical >= n - 1) return Math.round(times[n - 1] + (logical - (n - 1)) * stepAt(n - 1));
    const i = Math.floor(logical);
    const frac = logical - i;
    return Math.round(times[i] + frac * (times[i + 1] - times[i]));
  };

  return {
    count: n,
    timeToLogical,
    logicalToTime,
    snapTime: (time: number) => logicalToTime(Math.round(timeToLogical(time))),
  };
}

/** Shortest distance from a point to a line segment, in pixels. */
export function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Moves a drawing's points by a screen delta, expressed as logical/price deltas. */
export function translateDrawing(
  drawing: ChartDrawing,
  logicalDelta: number,
  priceDelta: number,
  mapper: BarTimeMapper
): ChartDrawing {
  const points = drawing.points.map((p) => {
    if (drawing.type === "hline") {
      return { time: p.time, price: roundPrice(p.price + priceDelta) };
    }
    const nextLogical = mapper.timeToLogical(p.time) + logicalDelta;
    return {
      time: mapper.logicalToTime(nextLogical),
      price: roundPrice(p.price + priceDelta),
    };
  });
  return { ...drawing, points };
}

/** Snaps drawing anchor times to the nearest candle, except horizontal lines (price only). */
export function snapDrawingTime(drawing: ChartDrawing, mapper: BarTimeMapper): ChartDrawing {
  if (drawing.type === "hline") return drawing;
  return { ...drawing, points: drawing.points.map((p) => ({ ...p, time: mapper.snapTime(p.time) })) };
}
