"use client";

import React, { useEffect, useRef } from "react";
import { createChart, ColorType, IChartApi, ISeriesApi, LineStyle } from "lightweight-charts";
import type { GoldCandle, CTraderPosition } from "@/lib/ctrader";

interface GoldLiveChartProps {
  candles: GoldCandle[];
  positions: CTraderPosition[];
  vwap?: number;
  mode: "engine" | "tradingview";
  timeframe: string;
}

function computeEmaSeries(candles: GoldCandle[], period: number) {
  const out: { time: any; value: number }[] = [];
  if (candles.length === 0) return out;
  const k = 2 / (period + 1);
  let ema = candles[0].close;
  for (const c of candles) {
    ema = c.close * k + ema * (1 - k);
    out.push({ time: c.time as any, value: Number(ema.toFixed(2)) });
  }
  return out;
}

const TV_TF: Record<string, string> = {
  "1m": "1",
  "5m": "5",
  "15m": "15",
  "1h": "60",
};

export const GoldLiveChart: React.FC<GoldLiveChartProps> = ({
  candles,
  positions,
  vwap,
  mode,
  timeframe,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const ema9Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const ema21Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const priceLinesRef = useRef<any[]>([]);

  useEffect(() => {
    if (mode !== "engine" || !containerRef.current) return;

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: "#0b101b" },
        textColor: "#94a3b8",
      },
      grid: {
        vertLines: { color: "rgba(148, 163, 184, 0.06)" },
        horzLines: { color: "rgba(148, 163, 184, 0.06)" },
      },
      crosshair: {
        vertLine: { color: "rgba(245, 158, 11, 0.35)" },
        horzLine: { color: "rgba(245, 158, 11, 0.35)" },
      },
      rightPriceScale: {
        borderColor: "rgba(148, 163, 184, 0.14)",
      },
      timeScale: {
        borderColor: "rgba(148, 163, 184, 0.14)",
        timeVisible: true,
        secondsVisible: false,
      },
      height: 460,
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: "#10b981",
      downColor: "#ef4444",
      borderUpColor: "#10b981",
      borderDownColor: "#ef4444",
      wickUpColor: "#10b981",
      wickDownColor: "#ef4444",
    });

    const ema9 = chart.addLineSeries({
      color: "#f59e0b",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const ema21 = chart.addLineSeries({
      color: "#38bdf8",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    ema9Ref.current = ema9;
    ema21Ref.current = ema21;

    const handleResize = () => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({ width: containerRef.current.clientWidth });
      }
    };
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
    };
  }, [mode]);

  useEffect(() => {
    if (mode !== "engine" || !candleSeriesRef.current || candles.length === 0) return;

    candleSeriesRef.current.setData(
      candles.map((c) => ({
        time: c.time as any,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    ema9Ref.current?.setData(computeEmaSeries(candles, 9));
    ema21Ref.current?.setData(computeEmaSeries(candles, 21));

    // Clear old price lines
    for (const line of priceLinesRef.current) {
      try {
        candleSeriesRef.current.removePriceLine(line);
      } catch {}
    }
    priceLinesRef.current = [];

    if (vwap && vwap > 0) {
      priceLinesRef.current.push(
        candleSeriesRef.current.createPriceLine({
          price: vwap,
          color: "#a855f7",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: "VWAP",
        })
      );
    }

    for (const pos of positions) {
      priceLinesRef.current.push(
        candleSeriesRef.current.createPriceLine({
          price: pos.entryPrice,
          color: pos.side === "BUY" ? "#10b981" : "#f43f5e",
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `${pos.side} ${pos.lots}`,
        })
      );
      if (pos.stopLoss) {
        priceLinesRef.current.push(
          candleSeriesRef.current.createPriceLine({
            price: pos.stopLoss,
            color: "#ef4444",
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: "SL",
          })
        );
      }
      if (pos.takeProfit) {
        priceLinesRef.current.push(
          candleSeriesRef.current.createPriceLine({
            price: pos.takeProfit,
            color: "#22c55e",
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: "TP",
          })
        );
      }
    }
  }, [candles, positions, vwap, mode]);

  if (mode === "tradingview") {
    const tvParams = {
      symbol: "OANDA:XAUUSD",
      interval: TV_TF[timeframe] || "5",
      theme: "dark",
      style: "1",
      timezone: "Etc/UTC",
      hide_side_toolbar: "0",
      hide_top_toolbar: "0",
      withdateranges: "1",
      save_image: "1",
    };
    const src = `https://s.tradingview.com/widgetembed/?locale=en#${encodeURIComponent(JSON.stringify(tvParams))}`;
    return (
      <iframe
        key={`tv_xau_${timeframe}`}
        src={src}
        title="TradingView XAUUSD"
        className="w-full h-[460px] border-0 rounded-b-xl bg-[#0b101b]"
        allow="clipboard-write; fullscreen"
        allowFullScreen
      />
    );
  }

  return (
    <div className="relative w-full h-[460px] bg-[#0b101b] rounded-b-xl overflow-hidden">
      <div ref={containerRef} className="w-full h-full" />
      <div className="absolute top-2 left-3 flex items-center gap-3 text-[11px] font-mono pointer-events-none">
        <span className="text-amber-400">● EMA 9</span>
        <span className="text-sky-400">● EMA 21</span>
        <span className="text-purple-400">--- VWAP</span>
      </div>
    </div>
  );
};
