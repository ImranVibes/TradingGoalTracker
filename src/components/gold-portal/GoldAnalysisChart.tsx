"use client";

import React, { useEffect, useRef } from "react";
import {
  createChart,
  ColorType,
  CrosshairMode,
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitivePaneView,
  ISeriesPrimitivePaneRenderer,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts";
import type { GoldCandle } from "@/lib/ctrader";

export interface AnalysisChartLayers {
  levels: boolean;
  smc: boolean;
  liquidity: boolean;
  volumeProfile: boolean;
  heatmap: boolean;
  footprint: boolean;
  scenarios: boolean;
}

export interface AnalysisLevelLine {
  price: number;
  label: string;
  color: string;
  style?: "solid" | "dashed" | "dotted";
}

export interface AnalysisZoneBand {
  id: string;
  top: number;
  bottom: number;
  label: string;
  fillColor: string;
  borderColor: string;
}

export interface AnalysisChartMarker {
  time: number;
  position: "aboveBar" | "belowBar";
  color: string;
  shape: "arrowUp" | "arrowDown" | "circle";
  text: string;
}

interface ProfileBins {
  poc: number;
  vah: number;
  val: number;
  bins: Array<{ price: number; volume: number }>;
}

interface GoldAnalysisChartProps {
  candles: GoldCandle[];
  timeframe: string;
  height?: number;
  layers: AnalysisChartLayers;
  levels: AnalysisLevelLine[];
  zones: AnalysisZoneBand[];
  markers: AnalysisChartMarker[];
  profile: ProfileBins | null;
  heatBands: Array<{ top: number; bottom: number; fillColor: string }>;
  lastPrice: number;
  onFixedRangeSelect?: (fromTime: number, toTime: number) => void;
}

class ZonesRenderer implements ISeriesPrimitivePaneRenderer {
  private zones: AnalysisZoneBand[];
  private series: ISeriesApi<"Candlestick">;

  constructor(zones: AnalysisZoneBand[], series: ISeriesApi<"Candlestick">) {
    this.zones = zones;
    this.series = series;
  }

  draw(target: any) {
    if (!this.zones.length) return;
    target.useMediaCoordinateSpace(
      ({ context, mediaSize }: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => {
        context.save();
        context.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
        const maxDraw = Math.min(this.zones.length, 10);
        for (let i = 0; i < maxDraw; i++) {
          const z = this.zones[i];
          const yTop = this.series.priceToCoordinate(z.top);
          const yBot = this.series.priceToCoordinate(z.bottom);
          if (yTop === null || yBot === null) continue;
          const y = Math.min(yTop, yBot);
          const h = Math.max(1.5, Math.abs(yBot - yTop));
          if (y + h < 0 || y > mediaSize.height) continue;
          context.fillStyle = z.fillColor;
          context.fillRect(0, y, mediaSize.width, h);
          if (z.label) {
            context.strokeStyle = z.borderColor;
            context.lineWidth = 1;
            context.setLineDash([4, 4]);
            context.strokeRect(0, y, mediaSize.width, h);
            context.setLineDash([]);
            if (h >= 14) {
              context.fillStyle = z.borderColor;
              context.fillText(z.label, 10, y + 12);
            }
          }
        }
        context.restore();
      }
    );
  }
}

class ZonesPrimitive implements ISeriesPrimitive<Time> {
  private zones: AnalysisZoneBand[] = [];
  private series: ISeriesApi<"Candlestick"> | null = null;
  private requestUpdateCb?: () => void;

  attached({ series, requestUpdate }: SeriesAttachedParameter<Time>) {
    this.series = series as ISeriesApi<"Candlestick">;
    this.requestUpdateCb = requestUpdate;
  }

  detached() {
    this.series = null;
    this.requestUpdateCb = undefined;
  }

  setZones(zones: AnalysisZoneBand[]) {
    this.zones = zones;
    this.requestUpdateCb?.();
  }

  paneViews(): readonly ISeriesPrimitivePaneView[] {
    if (!this.series) return [];
    const series = this.series;
    const zones = this.zones;
    return [
      {
        zOrder: () => "bottom" as const,
        renderer: () => new ZonesRenderer(zones, series),
      },
    ];
  }
}

class ProfileRenderer implements ISeriesPrimitivePaneRenderer {
  private profile: ProfileBins | null;
  private maxVol: number;
  private series: ISeriesApi<"Candlestick">;

  constructor(profile: ProfileBins | null, maxVol: number, series: ISeriesApi<"Candlestick">) {
    this.profile = profile;
    this.maxVol = maxVol;
    this.series = series;
  }

  draw(target: any) {
    const p = this.profile;
    if (!p || !p.bins.length) return;
    target.useMediaCoordinateSpace(
      ({ context, mediaSize }: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => {
        const maxVol = this.maxVol || 1;
        const maxWidth = Math.min(140, mediaSize.width * 0.18);
        context.save();
        for (const b of p.bins) {
          const y = this.series.priceToCoordinate(b.price);
          if (y === null || y < 0 || y > mediaSize.height) continue;
          const w = Math.max(1, (b.volume / maxVol) * maxWidth);
          const inVa = b.price >= p.val && b.price <= p.vah;
          context.fillStyle = inVa ? "rgba(56, 189, 248, 0.25)" : "rgba(148, 163, 184, 0.15)";
          context.fillRect(mediaSize.width - w - 4, y - 1.5, w, 3);
        }
        context.restore();
      }
    );
  }
}

class ProfilePrimitive implements ISeriesPrimitive<Time> {
  private profile: ProfileBins | null = null;
  private maxVol = 1;
  private series: ISeriesApi<"Candlestick"> | null = null;
  private requestUpdateCb?: () => void;

  attached({ series, requestUpdate }: SeriesAttachedParameter<Time>) {
    this.series = series as ISeriesApi<"Candlestick">;
    this.requestUpdateCb = requestUpdate;
  }

  detached() {
    this.series = null;
    this.requestUpdateCb = undefined;
  }

  setProfile(p: ProfileBins | null) {
    this.profile = p;
    let m = 1;
    if (p && p.bins.length) {
      for (let i = 0; i < p.bins.length; i++) {
        if (p.bins[i].volume > m) m = p.bins[i].volume;
      }
    }
    this.maxVol = m;
    this.requestUpdateCb?.();
  }

  paneViews(): readonly ISeriesPrimitivePaneView[] {
    if (!this.series) return [];
    const series = this.series;
    const profile = this.profile;
    const maxVol = this.maxVol;
    return [
      {
        zOrder: () => "normal" as const,
        renderer: () => new ProfileRenderer(profile, maxVol, series),
      },
    ];
  }
}

export const GoldAnalysisChart: React.FC<GoldAnalysisChartProps> = ({
  candles,
  timeframe,
  height = 520,
  layers,
  levels,
  zones,
  markers,
  profile,
  heatBands,
  lastPrice,
  onFixedRangeSelect,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const zonesPrimitiveRef = useRef<ZonesPrimitive | null>(null);
  const profilePrimitiveRef = useRef<ProfilePrimitive | null>(null);
  const lastOverlayKeyRef = useRef<string>("");
  const priceLinesRef = useRef<any[]>([]);
  const candleTimesRef = useRef<number[]>([]);
  const initializedRef = useRef(false);
  const lastTfRef = useRef(timeframe);
  const dragRef = useRef<{ x: number; minX: number; maxX: number; active: boolean } | null>(null);

  // Create chart once.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, {
      width: el.clientWidth || 800,
      height,
      layout: {
        background: { type: ColorType.Solid, color: "#080c15" },
        textColor: "#cbd5e1",
        fontSize: 12,
      },
      grid: {
        vertLines: { color: "rgba(30, 41, 59, 0.55)" },
        horzLines: { color: "rgba(30, 41, 59, 0.55)" },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "rgba(51, 65, 85, 0.8)" },
      timeScale: { borderColor: "rgba(51, 65, 85, 0.8)", timeVisible: true, secondsVisible: false },
      handleScroll: true,
      handleScale: true,
    });
    const series = chart.addCandlestickSeries({
      upColor: "#22c55e",
      downColor: "#ef4444",
      borderUpColor: "#22c55e",
      borderDownColor: "#ef4444",
      wickUpColor: "#22c55e",
      wickDownColor: "#ef4444",
    });
    const volume = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "",
    });
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } });

    const zonesPrimitive = new ZonesPrimitive();
    series.attachPrimitive(zonesPrimitive);
    const profilePrimitive = new ProfilePrimitive();
    series.attachPrimitive(profilePrimitive);

    chartRef.current = chart;
    seriesRef.current = series;
    volumeRef.current = volume;
    zonesPrimitiveRef.current = zonesPrimitive;
    profilePrimitiveRef.current = profilePrimitive;

    const ro = new ResizeObserver(() => {
      if (!containerRef.current) return;
      chart.applyOptions({ width: containerRef.current.clientWidth });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      volumeRef.current = null;
      zonesPrimitiveRef.current = null;
      profilePrimitiveRef.current = null;
      initializedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    chartRef.current?.applyOptions({ height });
  }, [height]);

  // Data update.
  useEffect(() => {
    const series = seriesRef.current;
    const volume = volumeRef.current;
    const chart = chartRef.current;
    if (!series || !volume || !chart) return;
    const cleanMap = new Map<number, GoldCandle>();
    for (const c of candles || []) {
      if (c && Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0) {
        cleanMap.set(c.time, c);
      }
    }
    const clean = Array.from(cleanMap.values()).sort((a, b) => a.time - b.time);
    if (lastTfRef.current !== timeframe) {
      lastTfRef.current = timeframe;
      initializedRef.current = false;
    }
    candleTimesRef.current = clean.map((c) => c.time);
    series.setData(
      clean.map((c) => ({
        time: c.time as Time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );
    volume.setData(
      clean.map((c) => ({
        time: c.time as Time,
        value: c.volume || 0,
        color: c.close >= c.open ? "rgba(34, 197, 94, 0.28)" : "rgba(239, 68, 68, 0.28)",
      }))
    );
    if (!initializedRef.current && clean.length) {
      initializedRef.current = true;
      const total = clean.length;
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, total - 140),
        to: total + 5,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, timeframe]);

  // Levels, zones, markers, profile (memo-keyed so WS ticks never stall panning/zooming).
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    const overlayKey = [
      layers.levels ? 1 : 0,
      layers.smc ? 1 : 0,
      layers.liquidity ? 1 : 0,
      layers.volumeProfile ? 1 : 0,
      layers.heatmap ? 1 : 0,
      layers.footprint ? 1 : 0,
      layers.scenarios ? 1 : 0,
      levels.map((l) => `${l.label}:${l.price.toFixed(2)}`).join(","),
      layers.smc || layers.scenarios || layers.volumeProfile
        ? zones.map((z) => `${z.id}:${z.top.toFixed(2)}:${z.bottom.toFixed(2)}`).join(",")
        : "",
      layers.heatmap ? heatBands.map((b) => `${b.top.toFixed(2)}:${b.bottom.toFixed(2)}`).join(",") : "",
      layers.smc || layers.liquidity || layers.footprint
        ? markers.map((m) => `${m.time}:${m.text}`).join(",")
        : "",
      layers.volumeProfile && profile ? `${profile.poc.toFixed(2)}:${profile.bins.length}` : "",
    ].join("|");
    if (overlayKey === lastOverlayKeyRef.current) return;
    lastOverlayKeyRef.current = overlayKey;

    for (const line of priceLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {}
    }
    priceLinesRef.current = [];
    for (const lvl of levels) {
      if (!Number.isFinite(lvl.price) || lvl.price <= 0) continue;
      try {
        const line = series.createPriceLine({
          price: lvl.price,
          color: lvl.color,
          lineWidth: 2,
          lineStyle: lvl.style === "dotted" ? 1 : lvl.style === "solid" ? 0 : 2,
          axisLabelVisible: true,
          title: lvl.label,
        });
        priceLinesRef.current.push(line);
      } catch {}
    }
    const zoneList: AnalysisZoneBand[] = [];
    if (layers.scenarios && zones) {
      for (const z of zones) if (z.id.startsWith("scn_")) zoneList.push(z);
    }
    if (layers.smc && zones) {
      for (const z of zones) if (z.id.startsWith("smc_")) zoneList.push(z);
    }
    if (layers.volumeProfile && zones) {
      for (const z of zones) if (z.id.startsWith("vp_")) zoneList.push(z);
    }
    if (layers.heatmap && heatBands.length) {
      for (let i = 0; i < heatBands.length; i++) {
        const b = heatBands[i];
        zoneList.push({
          id: `heat_${i}`,
          top: b.top,
          bottom: b.bottom,
          label: "",
          fillColor: b.fillColor,
          borderColor: b.fillColor,
        });
      }
    }
    zonesPrimitiveRef.current?.setZones(zoneList);

    const markerList: any[] = [];
    if (layers.smc || layers.liquidity || layers.footprint) {
      for (const m of markers) {
        if (m.text.startsWith("SMC") && !layers.smc) continue;
        if ((m.text.startsWith("BSL") || m.text.startsWith("SSL") || m.text.startsWith("SFP")) && !layers.liquidity) continue;
        if (m.text.startsWith("FP") && !layers.footprint) continue;
        markerList.push({
          time: m.time as Time,
          position: m.position,
          color: m.color,
          shape: m.shape,
          text: m.text,
        });
      }
    }
    try {
      series.setMarkers(markerList.sort((a, b) => Number(a.time) - Number(b.time)));
    } catch {}

    profilePrimitiveRef.current?.setProfile(layers.volumeProfile ? profile : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levels, zones, markers, profile, heatBands, layers]);

  // Fixed-range selection: Shift + drag on the chart.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !onFixedRangeSelect) return;
    const onDown = (e: MouseEvent) => {
      if (!e.shiftKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      dragRef.current = { x, minX: x, maxX: x, active: true };
    };
    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag?.active) return;
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      drag.maxX = Math.max(drag.maxX, x);
      drag.minX = Math.min(drag.minX, x);
    };
    const onUp = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      const chart = chartRef.current;
      if (!drag?.active || !chart) return;
      const times = candleTimesRef.current;
      if (!times.length) return;
      const ts = chart.timeScale();
      const total = times.length;
      let fromIdx = 0;
      let toIdx = total - 1;
      if (drag.maxX - drag.minX > 8) {
        try {
          const a = ts.coordinateToLogical(drag.minX);
          const b = ts.coordinateToLogical(drag.maxX);
          if (a === null || b === null) return;
          fromIdx = Math.max(0, Math.min(total - 1, Math.floor(Math.min(a, b) + 1)));
          toIdx = Math.max(0, Math.min(total - 1, Math.ceil(Math.max(a, b) - 1)));
        } catch {
          return;
        }
      } else {
        // Simple Shift-click selects the most recent 80 bars.
        fromIdx = Math.max(0, total - 80);
      }
      if (toIdx <= fromIdx + 2) return;
      onFixedRangeSelect(times[fromIdx], times[toIdx]);
    };
    el.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      el.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [onFixedRangeSelect]);

  return (
    <div className="relative">
      <div ref={containerRef} className="w-full" style={{ height }} />
      {onFixedRangeSelect && (
        <div className="pointer-events-none absolute bottom-1.5 right-2 text-[9px] font-mono text-slate-500">
          Shift + drag to set fixed-range volume profile {timeframe ? `· ${timeframe}` : ""}
        </div>
      )}
    </div>
  );
};
