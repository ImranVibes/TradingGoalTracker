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
  onUpdateDrawings: (next: BtDrawing[]) => void;
}

const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

type DragState = {
  id: string;
  mode: "move" | "p0" | "p1";
  startPt: BtDrawingPoint;
  origPoints: BtDrawingPoint[];
};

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
  onUpdateDrawings,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const overlaySeriesRef = useRef<ISeriesApi<"Line">[]>([]);
  const priceLinesRef = useRef<any[]>([]);
  const candlesRef = useRef<BtCandle[]>(candles);
  candlesRef.current = candles;
  const drawingsRef = useRef<BtDrawing[]>(drawings);
  drawingsRef.current = drawings;

  const [size, setSize] = useState({ w: 800, h: 460 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingPt, setPendingPt] = useState<BtDrawingPoint | null>(null);
  const [hoverPt, setHoverPt] = useState<BtDrawingPoint | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const lastCamKeyRef = useRef<string>("");
  const [, setForceFrame] = useState(0);

  // Convert (timestamp, price) -> screen (x, y) using binary search snap across ALL TFs
  const toXY = useCallback((pt: BtDrawingPoint): { x: number; y: number } | null => {
    const chart = chartRef.current;
    const s = candleSeriesRef.current;
    const cs = candlesRef.current;
    if (!chart || !s) return null;
    let t = pt.time;
    if (cs.length > 0) {
      let lo = 0, hi = cs.length - 1, best = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (cs[mid].time <= t) { best = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      t = cs[best].time;
    }
    const x = chart.timeScale().timeToCoordinate(t as Time);
    const y = s.priceToCoordinate(pt.price);
    if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  }, []);

  const eventToPoint = useCallback((clientX: number, clientY: number): BtDrawingPoint | null => {
    const chart = chartRef.current;
    const s = candleSeriesRef.current;
    const el = containerRef.current;
    if (!chart || !s || !el) return null;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const rawTime = chart.timeScale().coordinateToTime(x);
    const price = s.coordinateToPrice(y);
    if (rawTime === null || price === null || !Number.isFinite(Number(price))) return null;
    return { time: Number(rawTime), price: Number(Number(price).toFixed(2)) };
  }, []);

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
      timeScale: { borderColor: "#1e293b", timeVisible: true, secondsVisible: false },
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
    });
    ro.observe(el);

    // 60fps camera sync loop: catches BOTH horizontal pan/zoom AND vertical price-scale drag!
    let rafId = 0;
    const loop = () => {
      const cs = candlesRef.current;
      if (chartRef.current && candleSeriesRef.current && cs.length > 0 && drawingsRef.current.length > 0) {
        const range = chartRef.current.timeScale().getVisibleLogicalRange();
        const refPrice = cs[cs.length - 1].close;
        const yTop = candleSeriesRef.current.priceToCoordinate(refPrice);
        const yRef2 = candleSeriesRef.current.priceToCoordinate(refPrice + 10);
        const key = `${range ? `${range.from.toFixed(2)},${range.to.toFixed(2)}` : ""}|${yTop?.toFixed(1) ?? ""}|${yRef2?.toFixed(1) ?? ""}`;
        if (key !== lastCamKeyRef.current) {
          lastCamKeyRef.current = key;
          setForceFrame((f) => f + 1);
        }
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      overlaySeriesRef.current = [];
    };
  }, []);

  // Delete selected drawing with Delete / Backspace
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!selectedId) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Delete" || e.key === "Backspace") {
        onUpdateDrawings(drawingsRef.current.filter((d) => d.id !== selectedId));
        setSelectedId(null);
      } else if (e.key === "Escape") {
        setSelectedId(null);
        setPendingPt(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, onUpdateDrawings]);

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
    lastCamKeyRef.current = "";
  }, [candles, barColors]);

  // Update plots, hlines, markers
  useEffect(() => {
    const chart = chartRef.current;
    const s = candleSeriesRef.current;
    if (!chart || !s) return;

    for (const os of overlaySeriesRef.current) {
      try { chart.removeSeries(os); } catch {}
    }
    overlaySeriesRef.current = [];
    for (const pl of priceLinesRef.current) {
      try { s.removePriceLine(pl); } catch {}
    }
    priceLinesRef.current = [];

    for (const p of plots) {
      if (p.color === "transparent" || p.points.length === 0) continue;
      const ls = chart.addLineSeries({
        color: p.color,
        lineWidth: (Math.min(4, Math.max(1, p.lineWidth || 2)) as 1 | 2 | 3 | 4),
        lineStyle: p.style === "dashed" ? LineStyle.Dashed : LineStyle.Solid,
        priceLineVisible: false,
        lastValueVisible: p.id.startsWith("pos_"),
        crosshairMarkerVisible: false,
      });
      const dedup = new Map<number, number>();
      for (const pt of p.points) dedup.set(pt.time, pt.value);
      ls.setData(
        Array.from(dedup.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([time, value]) => ({ time: time as Time, value }))
      );
      overlaySeriesRef.current.push(ls);
    }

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
  }, [plots, hlines, markers, candles]);

  // Focus specific timestamp from trade list click
  useEffect(() => {
    if (!focusTime || !chartRef.current || candles.length === 0) return;
    const idx = candles.findIndex((c) => c.time >= focusTime);
    if (idx < 0) return;
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, idx - 60),
      to: Math.min(candles.length - 1, idx + 60),
    });
  }, [focusTime, candles]);

  // Start dragging a drawing or its handle
  const startDrag = (e: React.PointerEvent, d: BtDrawing, mode: "move" | "p0" | "p1") => {
    if (activeTool !== "select") return;
    e.stopPropagation();
    const pt = eventToPoint(e.clientX, e.clientY);
    if (!pt) return;
    setSelectedId(d.id);
    dragRef.current = {
      id: d.id,
      mode,
      startPt: pt,
      origPoints: d.points.map((p) => ({ ...p })),
    };
    // Temporarily freeze chart panning while dragging a drawing
    chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
    const onMove = (ev: PointerEvent) => {
      const dr = dragRef.current;
      if (!dr) return;
      const cur = eventToPoint(ev.clientX, ev.clientY);
      if (!cur) return;
      const dTime = cur.time - dr.startPt.time;
      const dPrice = cur.price - dr.startPt.price;
      const updated = drawingsRef.current.map((item) => {
        if (item.id !== dr.id) return item;
        if (dr.mode === "move") {
          return {
            ...item,
            points: dr.origPoints.map((op) => ({
              time: item.type === "hline" ? op.time : Math.round(op.time + dTime),
              price: item.type === "vline" ? op.price : Number((op.price + dPrice).toFixed(2)),
            })),
          };
        }
        const pts = dr.origPoints.map((op) => ({ ...op }));
        const idx = dr.mode === "p0" ? 0 : 1;
        if (pts[idx]) pts[idx] = { time: Math.round(cur.time), price: cur.price };
        return { ...item, points: pts };
      });
      drawingsRef.current = updated;
      setForceFrame((f) => f + 1);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
      if (dragRef.current) {
        onUpdateDrawings(drawingsRef.current);
        dragRef.current = null;
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeTool === "select") {
      if (e.target === svgRef.current) setSelectedId(null);
      return;
    }
    const pt = eventToPoint(e.clientX, e.clientY);
    if (!pt) return;
    const vis: "ALL" | BtTimeframe[] = drawTfScope === "ALL" ? "ALL" : [timeframe];

    if (activeTool === "hline" || activeTool === "vline") {
      const drw: BtDrawing = {
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        type: activeTool,
        points: [pt],
        color: drawColor,
        lineWidth: 2,
        visibleTfs: vis,
        createdAt: Date.now(),
      };
      onAddDrawing(drw);
      setSelectedId(drw.id);
      return;
    }
    if (activeTool === "text") {
      const txt = window.prompt("Enter chart note text:");
      if (txt && txt.trim()) {
        const drw: BtDrawing = {
          id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          symbol,
          type: "text",
          points: [pt],
          color: drawColor,
          lineWidth: 1,
          text: txt.trim().slice(0, 60),
          visibleTfs: vis,
          createdAt: Date.now(),
        };
        onAddDrawing(drw);
        setSelectedId(drw.id);
      }
      return;
    }

    if (!pendingPt) {
      setPendingPt(pt);
    } else {
      const drw: BtDrawing = {
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        type: activeTool,
        points: [pendingPt, pt],
        color: drawColor,
        lineWidth: 2,
        visibleTfs: vis,
        createdAt: Date.now(),
      };
      onAddDrawing(drw);
      setSelectedId(drw.id);
      setPendingPt(null);
      setHoverPt(null);
    }
  };

  const visibleDrawings = drawingsRef.current.filter(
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
      {selectedId && activeTool === "select" && (
        <div className="absolute top-2 right-16 z-20 flex items-center gap-1.5 bg-slate-900/95 border border-slate-700 rounded-md px-2 py-1 text-[10px] text-slate-300 shadow">
          <span>Drag to move</span>
          <button
            onClick={() => {
              onUpdateDrawings(drawingsRef.current.filter((d) => d.id !== selectedId));
              setSelectedId(null);
            }}
            className="text-rose-400 hover:text-rose-300 font-bold ml-1"
          >
            Delete
          </button>
        </div>
      )}
      <svg
        ref={svgRef}
        width={size.w}
        height={size.h}
        onClick={handleSvgClick}
        onMouseMove={(e) => { if (pendingPt) setHoverPt(eventToPoint(e.clientX, e.clientY)); }}
        className="absolute inset-0 z-10"
        style={{
          pointerEvents: activeTool === "select" ? "none" : "auto",
          cursor: activeTool === "select" ? "default" : "crosshair",
        }}
      >
        {[...visibleDrawings, ...previewDrawings].map((d) => {
          const isSel = d.id === selectedId;
          const interactive = activeTool === "select" && d.id !== "__preview__";
          const pe = interactive ? "stroke" : "none";

          if (d.type === "hline" && d.points[0]) {
            const p1 = toXY(d.points[0]);
            if (!p1) return null;
            return (
              <g key={d.id} style={{ pointerEvents: interactive ? "auto" : "none", cursor: interactive ? "ns-resize" : "default" }} onPointerDown={(e) => startDrag(e, d, "move")}>
                <line x1={0} y1={p1.y} x2={size.w - 58} y2={p1.y} stroke="transparent" strokeWidth={12} />
                <line x1={0} y1={p1.y} x2={size.w - 58} y2={p1.y} stroke={isSel ? "#ffffff" : d.color} strokeWidth={isSel ? d.lineWidth + 1 : d.lineWidth} strokeDasharray="5 4" />
                <rect x={6} y={p1.y - 16} width={66} height={15} rx={3} fill="#0f172a" fillOpacity={0.9} stroke={d.color} strokeWidth={isSel ? 1.5 : 0.8} />
                <text x={11} y={p1.y - 5} fill={d.color} fontSize={10} fontFamily="monospace">${d.points[0].price.toFixed(2)}</text>
              </g>
            );
          }

          if (d.type === "vline" && d.points[0]) {
            const cs = candlesRef.current;
            if (cs.length > 0 && (d.points[0].time < cs[0].time - 3600 || d.points[0].time > cs[cs.length - 1].time + 3600)) {
              return null;
            }
            const p1 = toXY(d.points[0]);
            if (!p1) return null;
            return (
              <g key={d.id} style={{ pointerEvents: interactive ? "auto" : "none", cursor: interactive ? "ew-resize" : "default" }} onPointerDown={(e) => startDrag(e, d, "move")}>
                <line x1={p1.x} y1={0} x2={p1.x} y2={size.h - 24} stroke="transparent" strokeWidth={12} />
                <line x1={p1.x} y1={0} x2={p1.x} y2={size.h - 24} stroke={isSel ? "#ffffff" : d.color} strokeWidth={isSel ? d.lineWidth + 1 : d.lineWidth} strokeDasharray="4 4" />
              </g>
            );
          }

          if (d.type === "text" && d.points[0]) {
            const p1 = toXY(d.points[0]);
            if (!p1) return null;
            return (
              <g
                key={d.id}
                style={{ pointerEvents: interactive ? "auto" : "none", cursor: interactive ? "move" : "default" }}
                onPointerDown={(e) => startDrag(e, d, "move")}
                onDoubleClick={(e) => {
                  if (!interactive) return;
                  e.stopPropagation();
                  const nextTxt = window.prompt("Edit chart note:", d.text || "");
                  if (nextTxt !== null && nextTxt.trim()) {
                    onUpdateDrawings(drawingsRef.current.map((item) => item.id === d.id ? { ...item, text: nextTxt.trim().slice(0, 60) } : item));
                  }
                }}
              >
                <rect x={p1.x - 4} y={p1.y - 14} width={Math.max(44, (d.text?.length || 4) * 6.8 + 12)} height={19} rx={4} fill="#0f172a" fillOpacity={0.94} stroke={isSel ? "#ffffff" : d.color} strokeWidth={isSel ? 1.8 : 1} />
                <text x={p1.x + 2} y={p1.y - 1} fill="#f8fafc" fontSize={10.5} fontWeight={600}>{d.text}</text>
              </g>
            );
          }

          if (d.points.length >= 2) {
            const p1 = toXY(d.points[0]);
            const p2 = toXY(d.points[1]);
            if (!p1 || !p2) return null;

            const handles = isSel && interactive ? (
              <>
                <circle cx={p1.x} cy={p1.y} r={6} fill="#0f172a" stroke="#fff" strokeWidth={2} style={{ pointerEvents: "auto", cursor: "grab" }} onPointerDown={(e) => startDrag(e, d, "p0")} />
                <circle cx={p2.x} cy={p2.y} r={6} fill="#0f172a" stroke="#fff" strokeWidth={2} style={{ pointerEvents: "auto", cursor: "grab" }} onPointerDown={(e) => startDrag(e, d, "p1")} />
              </>
            ) : null;

            if (d.type === "trendline") {
              return (
                <g key={d.id}>
                  <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="transparent" strokeWidth={14} style={{ pointerEvents: pe, cursor: interactive ? "move" : "default" }} onPointerDown={(e) => startDrag(e, d, "move")} />
                  <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={isSel ? "#fff" : d.color} strokeWidth={d.lineWidth} style={{ pointerEvents: "none" }} />
                  <circle cx={p1.x} cy={p1.y} r={3} fill={d.color} style={{ pointerEvents: "none" }} />
                  <circle cx={p2.x} cy={p2.y} r={3} fill={d.color} style={{ pointerEvents: "none" }} />
                  {handles}
                </g>
              );
            }
            if (d.type === "rect") {
              const rx = Math.min(p1.x, p2.x);
              const ry = Math.min(p1.y, p2.y);
              const rw = Math.abs(p2.x - p1.x);
              const rh = Math.abs(p2.y - p1.y);
              return (
                <g key={d.id}>
                  <rect x={rx} y={ry} width={rw} height={rh} fill={d.color} fillOpacity={isSel ? 0.24 : 0.14} stroke={isSel ? "#fff" : d.color} strokeWidth={1.5} style={{ pointerEvents: interactive ? "all" : "none", cursor: interactive ? "move" : "default" }} onPointerDown={(e) => startDrag(e, d, "move")} />
                  {handles}
                </g>
              );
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
                        <line x1={x1} y1={xy.y} x2={Math.max(x2, x1 + 90)} y2={xy.y} stroke="transparent" strokeWidth={8} style={{ pointerEvents: pe, cursor: interactive ? "move" : "default" }} onPointerDown={(e) => startDrag(e, d, "move")} />
                        <line x1={x1} y1={xy.y} x2={Math.max(x2, x1 + 90)} y2={xy.y} stroke={lv === 0.5 || lv === 0.618 ? "#f59e0b" : d.color} strokeWidth={1} strokeOpacity={0.8} style={{ pointerEvents: "none" }} />
                        <text x={x1 + 4} y={xy.y - 3} fill="#e2e8f0" fontSize={9.5} fontFamily="monospace" style={{ pointerEvents: "none" }}>{(lv * 100).toFixed(1)}% (${price.toFixed(2)})</text>
                      </g>
                    );
                  })}
                  {handles}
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
                  <rect x={Math.min(p1.x, p2.x)} y={Math.min(p1.y, p2.y)} width={Math.abs(p2.x - p1.x)} height={Math.abs(p2.y - p1.y)} fill={col} fillOpacity={0.14} stroke={isSel ? "#fff" : col} strokeWidth={1} strokeDasharray="3 3" style={{ pointerEvents: interactive ? "all" : "none", cursor: interactive ? "move" : "default" }} onPointerDown={(e) => startDrag(e, d, "move")} />
                  <rect x={mx - 62} y={my - 14} width={124} height={20} rx={4} fill="#0f172a" stroke={col} strokeWidth={1} style={{ pointerEvents: "none" }} />
                  <text x={mx} y={my} textAnchor="middle" fill={col} fontSize={10} fontFamily="monospace" style={{ pointerEvents: "none" }}>
                    {dPx >= 0 ? "+" : ""}${dPx.toFixed(2)} ({dPct >= 0 ? "+" : ""}{dPct.toFixed(2)}%) {dMins}m
                  </text>
                  {handles}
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
