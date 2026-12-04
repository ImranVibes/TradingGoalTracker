"use client";

import React, { useEffect, useRef } from "react";
import { createChart, ColorType, IChartApi, ISeriesApi, Time } from "lightweight-charts";
import type { DerivCandle } from "@/lib/derivClient";

interface BinaryLiveChartProps {
  candles: DerivCandle[];
  symbol: string;
  entrySpot?: number;
  direction?: "CALL" | "PUT";
}

export function BinaryLiveChart({
  candles,
  symbol,
  entrySpot,
  direction,
}: BinaryLiveChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const priceLineRef = useRef<any>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#94a3b8",
        fontFamily: "Inter, system-ui, sans-serif",
      },
      grid: {
        vertLines: { color: "rgba(148, 163, 184, 0.06)" },
        horzLines: { color: "rgba(148, 163, 184, 0.06)" },
      },
      rightPriceScale: {
        borderColor: "rgba(148, 163, 184, 0.12)",
      },
      timeScale: {
        borderColor: "rgba(148, 163, 184, 0.12)",
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        vertLine: { color: "rgba(56, 189, 248, 0.35)", width: 1, style: 2 },
        horzLine: { color: "rgba(56, 189, 248, 0.35)", width: 1, style: 2 },
      },
      handleScroll: true,
      handleScale: true,
    });

    const series = chart.addCandlestickSeries({
      upColor: "#10b981",
      downColor: "#f43f5e",
      borderVisible: false,
      wickUpColor: "#10b981",
      wickDownColor: "#f43f5e",
    });

    chartRef.current = chart;
    candleSeriesRef.current = series;

    const handleResize = () => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({
          width: containerRef.current.clientWidth,
          height: containerRef.current.clientHeight,
        });
      }
    };

    handleResize();
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      priceLineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!candleSeriesRef.current || candles.length === 0) return;
    const formatted = candles.map((c) => ({
      time: c.time as Time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    candleSeriesRef.current.setData(formatted);
    chartRef.current?.timeScale().fitContent();
  }, [candles, symbol]);

  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;

    if (priceLineRef.current) {
      try {
        series.removePriceLine(priceLineRef.current);
      } catch {}
      priceLineRef.current = null;
    }

    if (entrySpot && entrySpot > 0) {
      priceLineRef.current = series.createPriceLine({
        price: entrySpot,
        color: direction === "CALL" ? "#10b981" : "#f43f5e",
        lineWidth: 2,
        lineStyle: 2,
        axisLabelVisible: true,
        title: direction ? `ENTRY ${direction}` : "ENTRY",
      });
    }
  }, [entrySpot, direction]);

  return (
    <div className="relative w-full h-[320px] sm:h-[360px]">
      <div ref={containerRef} className="w-full h-full" />
      {candles.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500">
          Connecting to Deriv live market feed...
        </div>
      )}
    </div>
  );
}
