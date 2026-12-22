"use client";

import { useEffect, useRef } from "react";
import {
  ColorType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";

interface QuotexMiniChartProps {
  candles: Array<{ time: number; open: number; high: number; low: number; close: number }>;
  height?: number;
  accent?: string;
}

/** Compact candlestick chart for the Quotex multi-chart grid (lightweight-charts). */
export function QuotexMiniChart({ candles, height = 150, accent = "#34d399" }: QuotexMiniChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    const chart = createChart(el, {
      width: el.clientWidth || 320,
      height,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#94a3b8",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: "rgba(52, 211, 153, 0.05)" },
        horzLines: { color: "rgba(52, 211, 153, 0.05)" },
      },
      rightPriceScale: { borderColor: "rgba(52, 211, 153, 0.15)", scaleMargins: { top: 0.1, bottom: 0.08 } },
      timeScale: {
        borderColor: "rgba(52, 211, 153, 0.15)",
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 1,
        barSpacing: 5,
      },
      crosshair: {
        vertLine: { color: accent, width: 1, style: 2, labelVisible: false },
        horzLine: { color: accent, width: 1, style: 2, labelVisible: true },
      },
      handleScroll: true,
      handleScale: true,
    });
    const series = chart.addCandlestickSeries({
      upColor: "#10b981",
      downColor: "#ef4444",
      wickUpColor: "#10b981",
      wickDownColor: "#ef4444",
      borderVisible: false,
    });
    chartRef.current = chart;
    seriesRef.current = series;

    const ro = new ResizeObserver(() => {
      if (!containerRef.current || !chartRef.current) return;
      const w = containerRef.current.clientWidth;
      if (w > 0) chartRef.current.applyOptions({ width: w });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [height, accent]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    const data = (candles || [])
      .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
      .map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }));
    try {
      series.setData(data as Array<{ time: Time; open: number; high: number; low: number; close: number }>);
      if (data.length > 0) chartRef.current?.timeScale().fitContent();
    } catch {
      // ignore malformed series
    }
  }, [candles]);

  return <div ref={containerRef} className="w-full" style={{ height }} />;
}
