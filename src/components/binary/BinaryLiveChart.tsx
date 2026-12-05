"use client";

import React, { useEffect, useRef } from "react";
import { createChart, ColorType, IChartApi, ISeriesApi, Time } from "lightweight-charts";
import type { DerivCandle } from "@/lib/derivClient";

interface BinaryLiveChartProps {
  candles: DerivCandle[];
  symbol: string;
  entrySpot?: number;
  direction?: "CALL" | "PUT";
  signalDirection?: "CALL" | "PUT" | "NEUTRAL";
}

export function BinaryLiveChart({
  candles,
  symbol,
  entrySpot,
  direction,
  signalDirection,
}: BinaryLiveChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const priceLineRef = useRef<any>(null);
  const lastFittedSymbolRef = useRef<string>("");

  useEffect(() => {
    if (!containerRef.current) return;

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#94a3b8",
        fontFamily: "JetBrains Mono, ui-monospace, monospace",
      },
      grid: {
        vertLines: { color: "rgba(56, 189, 248, 0.05)" },
        horzLines: { color: "rgba(56, 189, 248, 0.05)" },
      },
      rightPriceScale: {
        borderColor: "rgba(56, 189, 248, 0.14)",
      },
      timeScale: {
        borderColor: "rgba(56, 189, 248, 0.14)",
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        vertLine: { color: "rgba(0, 240, 255, 0.4)", width: 1, style: 2 },
        horzLine: { color: "rgba(0, 240, 255, 0.4)", width: 1, style: 2 },
      },
      handleScroll: true,
      handleScale: true,
    });

    const series = chart.addCandlestickSeries({
      upColor: "#10B981",
      downColor: "#EF4444",
      borderVisible: false,
      wickUpColor: "#10B981",
      wickDownColor: "#EF4444",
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
    const chart = chartRef.current;
    const prevRange =
      lastFittedSymbolRef.current === symbol
        ? chart?.timeScale().getVisibleLogicalRange()
        : null;

    const formatted = candles.map((c) => ({
      time: c.time as Time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    candleSeriesRef.current.setData(formatted);

    // Add signal marker on latest candle if active signal
    if (signalDirection && signalDirection !== "NEUTRAL") {
      const last = candles[candles.length - 1];
      candleSeriesRef.current.setMarkers([
        {
          time: last.time as Time,
          position: signalDirection === "CALL" ? "belowBar" : "aboveBar",
          color: signalDirection === "CALL" ? "#10B981" : "#EF4444",
          shape: signalDirection === "CALL" ? "arrowUp" : "arrowDown",
          text: signalDirection,
        },
      ]);
    } else {
      candleSeriesRef.current.setMarkers([]);
    }

    if (lastFittedSymbolRef.current !== symbol) {
      lastFittedSymbolRef.current = symbol;
      if (candles.length > 140) {
        // Show the latest ~140 candles cleanly while keeping all 2,000 candles scrollable to the left
        chart?.timeScale().setVisibleLogicalRange({
          from: candles.length - 140,
          to: candles.length + 5,
        });
      } else {
        chart?.timeScale().fitContent();
      }
    } else if (prevRange) {
      // Preserve the user's exact scroll & zoom position across 7-second updates
      chart?.timeScale().setVisibleLogicalRange(prevRange);
    }
  }, [candles, symbol, signalDirection]);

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
        color: direction === "CALL" ? "#10B981" : "#EF4444",
        lineWidth: 2,
        lineStyle: 2,
        axisLabelVisible: true,
        title: direction ? `ENTRY ${direction}` : "ENTRY",
      });
    }
  }, [entrySpot, direction]);

  return (
    <div className="relative w-full h-[340px] sm:h-[380px]">
      <div ref={containerRef} className="w-full h-full" />
      {candles.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center text-xs font-mono text-cyan-400/70">
          Establishing Deriv WebSocket candle stream for {symbol}...
        </div>
      )}
    </div>
  );
}
