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
  hasMoreHistory?: boolean;
  loadingHistory?: boolean;
  onLoadMoreHistory?: () => void;
  focusTimestamp?: number | null;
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
  "30m": "30",
  "1h": "60",
  "4h": "240",
  "1d": "D",
};

export const GoldLiveChart: React.FC<GoldLiveChartProps> = ({
  candles,
  positions,
  vwap,
  mode,
  timeframe,
  hasMoreHistory = false,
  loadingHistory = false,
  onLoadMoreHistory,
  focusTimestamp,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const ema9Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const ema21Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const priceLinesRef = useRef<any[]>([]);

  const prevFirstTimeRef = useRef<number | null>(null);
  const prevLenRef = useRef<number>(0);
  const prevTfRef = useRef<string>(timeframe);
  const loadMoreCbRef = useRef(onLoadMoreHistory);
  const hasMoreRef = useRef(hasMoreHistory);
  const loadingRef = useRef(loadingHistory);

  loadMoreCbRef.current = onLoadMoreHistory;
  hasMoreRef.current = hasMoreHistory;
  loadingRef.current = loadingHistory;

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
        autoScale: true,
      },
      timeScale: {
        borderColor: "rgba(148, 163, 184, 0.14)",
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 7,
        minBarSpacing: 1.5,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: {
          time: true,
          price: true,
        },
        mouseWheel: true,
        pinch: true,
      },
      height: 490,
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

    // Auto-load older candles when scrolling near the left edge
    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range) return;
      if (range.from < 60 && hasMoreRef.current && !loadingRef.current && loadMoreCbRef.current) {
        loadMoreCbRef.current();
      }
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    ema9Ref.current = ema9;
    ema21Ref.current = ema21;
    prevFirstTimeRef.current = null;
    prevLenRef.current = 0;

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
    if (mode !== "engine" || !candleSeriesRef.current || !chartRef.current || candles.length === 0) {
      return;
    }

    const firstTime = candles[0].time;
    const tfChanged = prevTfRef.current !== timeframe;
    const prepended =
      !tfChanged &&
      prevFirstTimeRef.current !== null &&
      firstTime < prevFirstTimeRef.current &&
      candles.length > prevLenRef.current;
    const isInitialOrReset =
      tfChanged || prevLenRef.current === 0 || Math.abs(candles.length - prevLenRef.current) > 10;

    if (prepended) {
      const currentRange = chartRef.current.timeScale().getVisibleLogicalRange();
      const addedBars = candles.length - prevLenRef.current;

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

      if (currentRange) {
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: currentRange.from + addedBars,
          to: currentRange.to + addedBars,
        });
      }
    } else if (isInitialOrReset) {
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

      // Show last ~160 candles initially so user sees crisp candles & can scroll back through all 5,000-10,000 bars
      const total = candles.length;
      if (total > 160 && !focusTimestamp) {
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: total - 160,
          to: total + 6,
        });
      }
    } else {
      // Live incremental update of latest 1-2 candles without touching scroll/zoom!
      const last = candles[candles.length - 1];
      candleSeriesRef.current.update({
        time: last.time as any,
        open: last.open,
        high: last.high,
        low: last.low,
        close: last.close,
      });
    }

    prevFirstTimeRef.current = firstTime;
    prevLenRef.current = candles.length;
    prevTfRef.current = timeframe;

    // Update overlay price lines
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
  }, [candles, positions, vwap, mode, timeframe, focusTimestamp]);

  // Jump to selected date if requested
  useEffect(() => {
    if (mode !== "engine" || !chartRef.current || !focusTimestamp || candles.length === 0) return;
    const idx = candles.findIndex((c) => c.time >= focusTimestamp);
    const targetIdx = idx >= 0 ? idx : Math.max(0, candles.length - 80);
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, targetIdx - 80),
      to: Math.min(candles.length + 5, targetIdx + 40),
    });
  }, [focusTimestamp, candles, mode]);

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
        className="w-full h-[490px] border-0 rounded-b-xl bg-[#0b101b]"
        allow="clipboard-write; fullscreen"
        allowFullScreen
      />
    );
  }

  return (
    <div className="relative w-full h-[490px] bg-[#0b101b] rounded-b-xl overflow-hidden">
      <div ref={containerRef} className="w-full h-full" />
      <div className="absolute top-2 left-3 flex items-center gap-3 text-[11px] font-mono pointer-events-none">
        <span className="text-amber-400">● EMA 9</span>
        <span className="text-sky-400">● EMA 21</span>
        <span className="text-purple-400">--- VWAP</span>
        {loadingHistory && (
          <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
            Loading older candles...
          </span>
        )}
      </div>
    </div>
  );
};
