"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  createChart,
  ColorType,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import type {
  BtBarColor,
  BtCandle,
  BtDrawing,
  BtDrawingPoint,
  BtDrawingType,
  BtHLine,
  BtMarker,
  BtPlotSeries,
  BtTimeframe,
} from "@/lib/btTypes";

interface Props {
  candles: BtCandle[];
  timeframe: BtTimeframe;
  symbol: string;
  plots: BtPlotSeries[];
  hlines: BtHLine[];
  markers: BtMarker[];
  barColors: BtBarColor[];
  drawings: BtDrawing[];
  activeTool: "select" | BtDrawingType;
  drawColor: string;
  drawTfScope: "ALL" | "CURRENT";
  focusTime?: number | null;
  onAddDrawing: (d: BtDrawing) => void;
}

const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

export const BtChart: React.FC<Props> = ({
  candles,
  timeframe,
  symbol,
  plots,
  hlines,
  markers,
  barColors,
  drawings,
  activeTool,
  drawColor,
  drawTfScope,
  focusTime,
  onAddDrawing,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const overlaySeriesRef = useRef<ISeriesApi<"Line">[]>([]);
  const priceLinesRef = useRef<any[]>([]);
  const [size, setSize] = useState({ w: 800, h: 460 });
  const [tick, setTick] = useState(0);
  const [pendingPt, setPendingPt] = useState<BtDrawingPoint | null>(null);
  const [hoverPt, setHoverPt] = useState<BtDrawingPoint | null>(null);

  const bump = useCallback(() => setTick((t) => t + 1), []);

  // Init chart once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, {
      width: el.clientWidth || 800,
      height: el.clientHeight || 460,
      layout: {
        background: { type: ColorType.Solid, color: "#0a0e17" },
        textColor: "#94a3b8",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "rgba(30, 41, 59, 0.45)" },
        horzLines: { color: "rgba(30, 41, 59, 0.45)" },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "#1e293b" },
      timeScale: {
        borderColor: "#1e293b",
        timeVisible: true,
        secondsVisible: false,
      },
    });
    const series = chart.addCandlestickSeries({
      upColor: "#10b981",
      downColor: "#f43f5e",
      wickUpColor: "#10b981",
      wickDownColor: "#f43f5e",
      borderVisible: false,
    });
    chartRef.current = chart;
    candleSeriesRef.current = series;

    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r || r.width <= 0 || r.height <= 0) return;
      chart.applyOptions({ width: r.width, height: r.height });
      setSize({ w: r.width, h: r.height });
      bump();
    });
    ro.observe(el);
    chart.timeScale().subscribeVisibleLogicalRangeChange(bump);
    chart.timeScale().subscribeSizeChange(bump);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      overlaySeriesRef.current = [];
    };
  }, [bump]);

  // Update candles & barColors
  useEffect(() => {
    const s = candleSeriesRef.current;
    if (!s) return;
    const colorMap = new Map<number, string>();
    for (const bc of barColors) colorMap.set(bc.time, bc.color);
    const data = candles.map((k) => {
      const custom = colorMap.get(k.time);
      return custom
        ? { time: k.time as Time, open: k.open, high: k.high, low: k.low, close: k.close, color: custom, wickColor: custom }
        : { time: k.time as Time, open: k.open, high: k.high, low: k.low, close: k.close };
    });
    s.setData(data);
    bump();
  }, [candles, barColors, bump]);

  // Update plots, markers, hlines
  useEffect(() => {
    const chart = chartRef.current;
    const s = candleSeriesRef.current;
    if (!chart || !s) return;

    // Remove previous overlay series
    for (const os of overlaySeriesRef.current) {
      try { chart.removeSeries(os); } catch {}
    }
    overlaySeriesRef.current = [];

    // Remove previous price lines
    for (const pl of priceLinesRef.current) {
      try { s.removePriceLine(pl); } catch {}
    }
    priceLinesRef.current = [];

    // Add plot lines (skip invisible helper series)
    for (const p of plots) {
      if (p.color === "transparent" || p.points.length === 0) continue;
      const lineStyle =
        p.style === "dashed"
          ? LineStyle.Dashed
          : p.style === "step"
            ? LineStyle.Solid
            : LineStyle.Solid;
      const ls = chart.addLineSeries({
        color: p.color,
        lineWidth: (Math.min(4, Math.max(1, p.lineWidth || 2)) as 1 | 2 | 3 | 4),
        lineStyle,
        priceLineVisible: false,
        lastValueVisible: p.id.startsWith("pos_"),
        crosshairMarkerVisible: false,
      });
      const dedup = new Map<number, number>();
      for (const pt of p.points) dedup.set(pt.time, pt.value);
      const sorted = Array.from(dedup.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([time, value]) => ({ time: time as Time, value }));
      ls.setData(sorted);
      overlaySeriesRef.current.push(ls);
    }

    // Add HLines
    for (const hl of hlines) {
      const pl = s.createPriceLine({
        price: hl.price,
        color: hl.color,
        lineWidth: 1,
        lineStyle: hl.style === "dotted" ? LineStyle.Dotted : hl.style === "solid" ? LineStyle.Solid : LineStyle.Dashed,
        axisLabelVisible: true,
        title: hl.title,
      });
      priceLinesRef.current.push(pl);
    }

    // Add signal markers (must be sorted by time)
    const candleSet = new Set(candles.map((c) => c.time));
    const ms = markers
      .filter((m) => candleSet.has(m.time))
      .sort((a, b) => a.time - b.time)
      .slice(-400)
      .map((m) => ({
        time: m.time as Time,
        position: m.position,
        color: m.color,
        shape: m.shape === "labelUp" ? "arrowUp" as const : m.shape === "labelDown" ? "arrowDown" as const : m.shape,
        text: m.text,
      }));
    s.setMarkers(ms);
    bump();
  }, [plots, hlines, markers, candles, bump]);

  // Focus specific timestamp (from trade list click)
  useEffect(() => {
    if (!focusTime || !chartRef.current || candles.length === 0) return;
    const idx = candles.findIndex((c) => c.time >= focusTime);
    if (idx < 0) return;
    const half = 60;
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, idx - half),
      to: Math.min(candles.length - 1, idx + half),
    });
  }, [focusTime, candles]);

  // Convert mouse event -> exact (timestamp, price)
  const eventToPoint = (e: React.MouseEvent<SVGSVGElement>): BtDrawingPoint | null => {
    const chart = chartRef.current;
    const s = candleSeriesRef.current;
    if (!chart || !s || !containerRef.current) return null;
    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rawTime = chart.timeScale().coordinateToTime(x);
    const price = s.coordinateToPrice(y);
    if (rawTime === null || price === null || !Number.isFinite(Number(price))) return null;
    return { time: Number(rawTime), price: Number(Number(price).toFixed(2)) };
  };

  // Convert (timestamp, price) -> screen (x, y), snapping cleanly across ANY timeframe
  const toXY = (pt: BtDrawingPoint): { x: number; y: number } | null => {
    const chart = chartRef.current;
    const s = candleSeriesRef.current;
    if (!chart || !s) return null;
    let t = pt.time;
    // Find nearest bar timestamp so drawings made on 1m stay perfectly anchored on 2m/5m/15m/1h!
    if (candles.length > 0) {
      let lo = 0, hi = candles.length - 1, best = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (candles[mid].time <= t) { best = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      t = candles[best].time;
    }
    const x = chart.timeScale().timeToCoordinate(t as Time);
    const y = s.priceToCoordinate(pt.price);
    if (x === null || y === null) return null;
    return { x, y };
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeTool === "select") return;
    const pt = eventToPoint(e);
    if (!pt) return;
    const vis: "ALL" | BtTimeframe[] = drawTfScope === "ALL" ? "ALL" : [timeframe];

    if (activeTool === "hline" || activeTool === "vline") {
      onAddDrawing({
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        type: activeTool,
        points: [pt],
        color: drawColor,
        lineWidth: 2,
        visibleTfs: vis,
        createdAt: Date.now(),
      });
      return;
    }
    if (activeTool === "text") {
      const txt = window.prompt("Enter chart note text:");
      if (txt && txt.trim()) {
        onAddDrawing({
          id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          symbol,
          type: "text",
          points: [pt],
          color: drawColor,
          lineWidth: 1,
          text: txt.trim().slice(0, 60),
          visibleTfs: vis,
          createdAt: Date.now(),
        });
      }
      return;
    }

    if (!pendingPt) {
      setPendingPt(pt);
    } else {
      onAddDrawing({
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        type: activeTool,
        points: [pendingPt, pt],
        color: drawColor,
        lineWidth: 2,
        visibleTfs: vis,
        createdAt: Date.now(),
      });
      setPendingPt(null);
      setHoverPt(null);
    }
  };

  // Suppress unused tick warning while using it to trigger re-projection
  void tick;

  const visibleDrawings = drawings.filter(
    (d) => d.visibleTfs === "ALL" || d.visibleTfs.includes(timeframe)
  );
  const previewDrawings: BtDrawing[] =
    pendingPt && hoverPt && activeTool !== "select" && activeTool !== "hline" && activeTool !== "vline" && activeTool !== "text"
      ? [{
          id: "__preview__",
          symbol,
          type: activeTool,
          points: [pendingPt, hoverPt],
          color: drawColor,
          lineWidth: 1.5,
          visibleTfs: "ALL",
          createdAt: 0,
        }]
      : [];

  return (
    <div ref={containerRef} className="relative w-full h-full select-none overflow-hidden bg-[#0a0e17]">
      <svg
        width={size.w}
        height={size.h}
        onClick={handleSvgClick}
        onMouseMove={(e) => { if (pendingPt) setHoverPt(eventToPoint(e)); }}
        className="absolute inset-0 z-10"
        style={{ pointerEvents: activeTool === "select" ? "none" : "auto", cursor: activeTool === "select" ? "default" : "crosshair" }}
      >
        {[...visibleDrawings, ...previewDrawings].map((d) => {
          if (d.type === "hline" && d.points[0]) {
            const p1 = toXY(d.points[0]);
            if (!p1) return null;
            return (
              <g key={d.id}>
                <line x1={0} y1={p1.y} x2={size.w - 58} y2={p1.y} stroke={d.color} strokeWidth={d.lineWidth} strokeDasharray="5 4" />
                <text x={8} y={p1.y - 4} fill={d.color} fontSize={10} fontFamily="monospace">${d.points[0].price.toFixed(2)}</text>
              </g>
            );
          }
          if (d.type === "vline" && d.points[0]) {
            const p1 = toXY(d.points[0]);
            if (!p1) return null;
            return <line key={d.id} x1={p1.x} y1={0} x2={p1.x} y2={size.h - 24} stroke={d.color} strokeWidth={d.lineWidth} strokeDasharray="4 4" />;
          }
          if (d.type === "text" && d.points[0]) {
            const p1 = toXY(d.points[0]);
            if (!p1) return null;
            return (
              <g key={d.id}>
                <rect x={p1.x - 4} y={p1.y - 14} width={Math.max(40, (d.text?.length || 4) * 6.8 + 10)} height={18} rx={4} fill="#0f172a" fillOpacity={0.9} stroke={d.color} strokeWidth={1} />
                <text x={p1.x + 2} y={p1.y - 1} fill="#f8fafc" fontSize={10.5} fontWeight={600}>{d.text}</text>
              </g>
            );
          }
          if (d.points.length >= 2) {
            const p1 = toXY(d.points[0]);
            const p2 = toXY(d.points[1]);
            if (!p1 || !p2) return null;
            if (d.type === "trendline") {
              return (
                <g key={d.id}>
                  <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={d.color} strokeWidth={d.lineWidth} />
                  <circle cx={p1.x} cy={p1.y} r={3} fill={d.color} />
                  <circle cx={p2.x} cy={p2.y} r={3} fill={d.color} />
                </g>
              );
            }
            if (d.type === "rect") {
              const rx = Math.min(p1.x, p2.x);
              const ry = Math.min(p1.y, p2.y);
              const rw = Math.abs(p2.x - p1.x);
              const rh = Math.abs(p2.y - p1.y);
              return <rect key={d.id} x={rx} y={ry} width={rw} height={rh} fill={d.color} fillOpacity={0.14} stroke={d.color} strokeWidth={1.5} />;
            }
            if (d.type === "fib") {
              const x1 = Math.min(p1.x, p2.x);
              const x2 = Math.max(p1.x, p2.x);
              const hi = Math.max(d.points[0].price, d.points[1].price);
              const lo = Math.min(d.points[0].price, d.points[1].price);
              return (
                <g key={d.id}>
                  {FIB_LEVELS.map((lv) => {
                    const price = hi - (hi - lo) * lv;
                    const xy = toXY({ time: d.points[0].time, price });
                    if (!xy) return null;
                    return (
                      <g key={lv}>
                        <line x1={x1} y1={xy.y} x2={Math.max(x2, x1 + 90)} y2={xy.y} stroke={lv === 0.5 || lv === 0.618 ? "#f59e0b" : d.color} strokeWidth={1} strokeOpacity={0.75} />
                        <text x={x1 + 4} y={xy.y - 3} fill="#e2e8f0" fontSize={9.5} fontFamily="monospace">{(lv * 100).toFixed(1)}% (${price.toFixed(2)})</text>
                      </g>
                    );
                  })}
                </g>
              );
            }
            if (d.type === "ruler") {
              const dPx = d.points[1].price - d.points[0].price;
              const dPct = d.points[0].price > 0 ? (dPx / d.points[0].price) * 100 : 0;
              const dMins = Math.round(Math.abs(d.points[1].time - d.points[0].time) / 60);
              const col = dPx >= 0 ? "#10b981" : "#f43f5e";
              const mx = (p1.x + p2.x) / 2;
              const my = Math.min(p1.y, p2.y) - 18;
              return (
                <g key={d.id}>
                  <rect x={Math.min(p1.x, p2.x)} y={Math.min(p1.y, p2.y)} width={Math.abs(p2.x - p1.x)} height={Math.abs(p2.y - p1.y)} fill={col} fillOpacity={0.14} stroke={col} strokeWidth={1} strokeDasharray="3 3" />
                  <rect x={mx - 62} y={my - 14} width={124} height={20} rx={4} fill="#0f172a" stroke={col} strokeWidth={1} />
                  <text x={mx} y={my} textAnchor="middle" fill={col} fontSize={10} fontFamily="monospace">
                    {dPx >= 0 ? "+" : ""}${dPx.toFixed(2)} ({dPct >= 0 ? "+" : ""}{dPct.toFixed(2)}%) {dMins}m
                  </text>
                </g>
              );
            }
          }
          return null;
        })}
      </svg>
    </div>
  );
};
