"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createChart, ColorType, IChartApi, ISeriesApi, SeriesMarker, Time } from "lightweight-charts";
import type { DerivCandle } from "@/lib/derivClient";

export interface ChartOpenPosition {
  id: string;
  entrySpot: number;
  direction: "CALL" | "PUT";
  stakeUsd?: number;
}

export interface ChartClosedTradeMarker {
  id: string;
  openTime: number;
  direction: "CALL" | "PUT";
  result: "WIN" | "LOSS" | "TIE";
}

interface BinaryLiveChartProps {
  candles: DerivCandle[];
  symbol: string;
  timeframe?: string;
  entrySpot?: number;
  direction?: "CALL" | "PUT";
  openPositions?: ChartOpenPosition[];
  closedTrades?: ChartClosedTradeMarker[];
  signalDirection?: "CALL" | "PUT" | "NEUTRAL";
  signalReason?: string;
  resetTrigger?: number;
}

function tfToSec(tf?: string): number {
  if (tf === "2m") return 120;
  if (tf === "3m") return 180;
  if (tf === "5m") return 300;
  if (tf === "15m") return 900;
  if (tf === "1h") return 3600;
  return 60;
}

function computeEMA(candles: DerivCandle[], period: number): Array<{ time: Time; value: number }> {
  if (candles.length < period) return [];
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += candles[i].close;
  let ema = sum / period;
  const out: Array<{ time: Time; value: number }> = [{ time: candles[period - 1].time as Time, value: ema }];
  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out.push({ time: candles[i].time as Time, value: ema });
  }
  return out;
}

function computeBollinger(
  candles: DerivCandle[],
  period = 20,
  mult = 2
): {
  upper: Array<{ time: Time; value: number }>;
  lower: Array<{ time: Time; value: number }>;
} {
  if (candles.length < period) return { upper: [], lower: [] };
  const upper: Array<{ time: Time; value: number }> = [];
  const lower: Array<{ time: Time; value: number }> = [];
  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = candles[j].close - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / period);
    const t = candles[i].time as Time;
    upper.push({ time: t, value: mean + mult * std });
    lower.push({ time: t, value: mean - mult * std });
  }
  return { upper, lower };
}

function computeLatestRSI(candles: DerivCandle[], period = 7): number | null {
  if (candles.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function formatPrice(p: number): string {
  if (!Number.isFinite(p) || p <= 0) return "--";
  return p > 50 ? p.toFixed(3) : p.toFixed(5);
}

export function BinaryLiveChart({
  candles,
  symbol,
  timeframe = "1m",
  entrySpot,
  direction,
  openPositions,
  closedTrades,
  signalDirection,
  signalReason,
  resetTrigger = 0,
}: BinaryLiveChartProps) {
  const [candleRemainingSec, setCandleRemainingSec] = useState(0);
  const [showEma, setShowEma] = useState(true);
  const [showBb, setShowBb] = useState(false);
  const [showSr, setShowSr] = useState(true);
  const [showRsi, setShowRsi] = useState(true);
  const [localFitTick, setLocalFitTick] = useState(0);
  const [hoverOhlc, setHoverOhlc] = useState<DerivCandle | null>(null);

  useEffect(() => {
    const gran = tfToSec(timeframe);
    const update = () => {
      const nowSec = Math.floor(Date.now() / 1000);
      setCandleRemainingSec(gran - (nowSec % gran));
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [timeframe]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const ema9Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const ema21Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const bbUpperRef = useRef<ISeriesApi<"Line"> | null>(null);
  const bbLowerRef = useRef<ISeriesApi<"Line"> | null>(null);
  const priceLinesRef = useRef<any[]>([]);
  const lastFittedSymbolRef = useRef<string>("");
  const lastPriceAnchorRef = useRef<number>(0);
  const lastResetTriggerRef = useRef<number>(0);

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

    const bbUpper = chart.addLineSeries({
      color: "rgba(148, 163, 184, 0.45)",
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const bbLower = chart.addLineSeries({
      color: "rgba(148, 163, 184, 0.45)",
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const ema9 = chart.addLineSeries({
      color: "rgba(0, 240, 255, 0.85)",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const ema21 = chart.addLineSeries({
      color: "rgba(245, 158, 11, 0.85)",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const series = chart.addCandlestickSeries({
      upColor: "#10B981",
      downColor: "#EF4444",
      borderVisible: false,
      wickUpColor: "#10B981",
      wickDownColor: "#EF4444",
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setHoverOhlc(null);
        return;
      }
      const d = param.seriesData.get(series) as any;
      if (d && typeof d.open === "number") {
        setHoverOhlc({
          time: Number(param.time),
          open: d.open,
          high: d.high,
          low: d.low,
          close: d.close,
        });
      } else {
        setHoverOhlc(null);
      }
    });

    chartRef.current = chart;
    candleSeriesRef.current = series;
    ema9Ref.current = ema9;
    ema21Ref.current = ema21;
    bbUpperRef.current = bbUpper;
    bbLowerRef.current = bbLower;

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
      ema9Ref.current = null;
      ema21Ref.current = null;
      bbUpperRef.current = null;
      bbLowerRef.current = null;
      priceLinesRef.current = [];
    };
  }, []);

  const effectiveResetTrigger = resetTrigger + localFitTick;

  const swingLevels = useMemo(() => {
    if (!showSr || candles.length < 20) return null;
    const recent = candles.slice(-22, -1);
    let high = -Infinity;
    let low = Infinity;
    for (const c of recent) {
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
    }
    return Number.isFinite(high) && Number.isFinite(low) ? { high, low } : null;
  }, [candles, showSr]);

  const latestRsi = useMemo(() => {
    if (!showRsi) return null;
    return computeLatestRSI(candles, 7);
  }, [candles, showRsi]);

  useEffect(() => {
    const series = candleSeriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;

    if (candles.length === 0) {
      series.setData([]);
      series.setMarkers([]);
      ema9Ref.current?.setData([]);
      ema21Ref.current?.setData([]);
      bbUpperRef.current?.setData([]);
      bbLowerRef.current?.setData([]);
      return;
    }

    const latestClose = candles[candles.length - 1]?.close ?? 0;
    const prevAnchor = lastPriceAnchorRef.current;
    const priceScaleJumped =
      prevAnchor > 0 && latestClose > 0 && (latestClose / prevAnchor > 3 || prevAnchor / latestClose > 3);
    const shouldRefit =
      lastFittedSymbolRef.current !== symbol ||
      priceScaleJumped ||
      lastResetTriggerRef.current !== effectiveResetTrigger;

    const prevRange = !shouldRefit ? chart.timeScale().getVisibleLogicalRange() : null;

    const formatted = candles.map((c) => ({
      time: c.time as Time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    series.setData(formatted);

    if (showEma) {
      ema9Ref.current?.setData(computeEMA(candles, 9));
      ema21Ref.current?.setData(computeEMA(candles, 21));
    } else {
      ema9Ref.current?.setData([]);
      ema21Ref.current?.setData([]);
    }

    if (showBb) {
      const bb = computeBollinger(candles, 20, 2);
      bbUpperRef.current?.setData(bb.upper);
      bbLowerRef.current?.setData(bb.lower);
    } else {
      bbUpperRef.current?.setData([]);
      bbLowerRef.current?.setData([]);
    }

    // Build combined markers: historical closed trades + active signal arrow
    const markers: SeriesMarker<Time>[] = [];
    const granSec = tfToSec(timeframe);
    const firstCandleSec = candles[0].time;
    const lastCandleSec = candles[candles.length - 1].time;

    if (closedTrades && closedTrades.length > 0) {
      for (const ct of closedTrades.slice(0, 30)) {
        const bucketSec = Math.floor(ct.openTime / 1000 / granSec) * granSec;
        if (bucketSec < firstCandleSec || bucketSec > lastCandleSec) continue;
        markers.push({
          time: bucketSec as Time,
          position: ct.direction === "CALL" ? "belowBar" : "aboveBar",
          color: ct.result === "WIN" ? "#10B981" : ct.result === "LOSS" ? "#EF4444" : "#94a3b8",
          shape: "circle",
          text: ct.result === "WIN" ? "W" : ct.result === "LOSS" ? "L" : "T",
        });
      }
    }

    if (signalDirection && signalDirection !== "NEUTRAL") {
      const last = candles[candles.length - 1];
      markers.push({
        time: last.time as Time,
        position: signalDirection === "CALL" ? "belowBar" : "aboveBar",
        color: signalDirection === "CALL" ? "#10B981" : "#EF4444",
        shape: signalDirection === "CALL" ? "arrowUp" : "arrowDown",
        text: signalDirection,
      });
    }

    markers.sort((a, b) => Number(a.time) - Number(b.time));
    series.setMarkers(markers);

    if (shouldRefit) {
      lastFittedSymbolRef.current = symbol;
      lastPriceAnchorRef.current = latestClose;
      lastResetTriggerRef.current = effectiveResetTrigger;
      chart.priceScale("right").applyOptions({ autoScale: true });
      if (candles.length > 140) {
        chart.timeScale().setVisibleLogicalRange({
          from: candles.length - 140,
          to: candles.length + 5,
        });
      } else {
        chart.timeScale().fitContent();
      }
    } else if (prevRange) {
      chart.timeScale().setVisibleLogicalRange(prevRange);
    }
  }, [candles, symbol, timeframe, signalDirection, closedTrades, effectiveResetTrigger, showEma, showBb]);

  // Render entry price lines for open positions + optional S/R swing levels
  const positionsKey = useMemo(() => {
    const posStr =
      openPositions && openPositions.length > 0
        ? openPositions.map((p) => `${p.id}:${p.entrySpot}:${p.direction}`).join("|")
        : entrySpot && entrySpot > 0
        ? `single:${entrySpot}:${direction || ""}`
        : "";
    const srStr = swingLevels ? `${swingLevels.high}:${swingLevels.low}` : "";
    return `${posStr}#${srStr}`;
  }, [openPositions, entrySpot, direction, swingLevels]);

  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;

    for (const pl of priceLinesRef.current) {
      try {
        series.removePriceLine(pl);
      } catch {}
    }
    priceLinesRef.current = [];

    if (swingLevels) {
      priceLinesRef.current.push(
        series.createPriceLine({
          price: swingLevels.high,
          color: "rgba(244, 63, 94, 0.45)",
          lineWidth: 1,
          lineStyle: 3,
          axisLabelVisible: false,
          title: "SWING H",
        })
      );
      priceLinesRef.current.push(
        series.createPriceLine({
          price: swingLevels.low,
          color: "rgba(16, 185, 129, 0.45)",
          lineWidth: 1,
          lineStyle: 3,
          axisLabelVisible: false,
          title: "SWING L",
        })
      );
    }

    const list: ChartOpenPosition[] =
      openPositions && openPositions.length > 0
        ? openPositions
        : entrySpot && entrySpot > 0
        ? [{ id: "single", entrySpot, direction: direction || "CALL" }]
        : [];

    for (const pos of list) {
      if (!pos.entrySpot || pos.entrySpot <= 0) continue;
      const line = series.createPriceLine({
        price: pos.entrySpot,
        color: pos.direction === "CALL" ? "#10B981" : "#EF4444",
        lineWidth: 2,
        lineStyle: 2,
        axisLabelVisible: true,
        title: `${pos.direction}${pos.stakeUsd ? ` $${pos.stakeUsd.toFixed(0)}` : ""}`,
      });
      priceLinesRef.current.push(line);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positionsKey]);

  const candleMins = Math.floor(candleRemainingSec / 60);
  const candleSecs = candleRemainingSec % 60;
  const candleTimerStr = `${String(candleMins).padStart(2, "0")}:${String(candleSecs).padStart(2, "0")}`;
  const displayOhlc = hoverOhlc || (candles.length > 0 ? candles[candles.length - 1] : null);

  return (
    <div className="relative w-full h-[360px] sm:h-[410px]">
      {/* Top-Left Chart HUD: Active Pair, Timeframe, Candle Expiry Countdown & OHLC Readout */}
      <div className="pointer-events-none absolute top-2.5 left-3 z-20 flex flex-wrap items-center gap-1.5 max-w-[65%]">
        <span className="px-2.5 py-1 rounded-lg bg-[#0D111A]/90 border border-cyan-500/30 text-xs font-mono font-bold text-white shadow">
          {symbol} <span className="text-[#00F0FF]">• {timeframe}</span>
        </span>
        <span className="px-2.5 py-1 rounded-lg bg-[#0D111A]/90 border border-white/10 text-[11px] font-mono text-slate-300 shadow">
          Candle: <span className="text-amber-300 font-bold tabular-nums">{candleTimerStr}</span>
        </span>
        {displayOhlc && (
          <span className="hidden md:inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#0D111A]/85 border border-white/10 text-[10px] font-mono text-slate-400 shadow tabular-nums">
            <span>O <b className="text-slate-200">{formatPrice(displayOhlc.open)}</b></span>
            <span>H <b className="text-emerald-400">{formatPrice(displayOhlc.high)}</b></span>
            <span>L <b className="text-rose-400">{formatPrice(displayOhlc.low)}</b></span>
            <span>C <b className={displayOhlc.close >= displayOhlc.open ? "text-emerald-400" : "text-rose-400"}>{formatPrice(displayOhlc.close)}</b></span>
          </span>
        )}
      </div>

      {/* Top-Right Indicator & Fit Controls */}
      <div className="absolute top-2.5 right-14 z-20 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setShowEma((v) => !v)}
          className={`px-2 py-1 rounded-lg border text-[10px] font-mono font-bold transition-colors ${
            showEma
              ? "bg-cyan-500/20 border-cyan-500/40 text-[#00F0FF]"
              : "bg-[#0D111A]/85 border-white/10 text-slate-400 hover:text-white"
          }`}
          title="Toggle EMA 9 (cyan) & EMA 21 (amber)"
        >
          EMA
        </button>
        <button
          type="button"
          onClick={() => setShowBb((v) => !v)}
          className={`px-2 py-1 rounded-lg border text-[10px] font-mono font-bold transition-colors ${
            showBb
              ? "bg-slate-600/30 border-slate-400/50 text-slate-100"
              : "bg-[#0D111A]/85 border-white/10 text-slate-400 hover:text-white"
          }`}
          title="Toggle Bollinger Bands (20, 2)"
        >
          BB
        </button>
        <button
          type="button"
          onClick={() => setShowSr((v) => !v)}
          className={`px-2 py-1 rounded-lg border text-[10px] font-mono font-bold transition-colors ${
            showSr
              ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
              : "bg-[#0D111A]/85 border-white/10 text-slate-400 hover:text-white"
          }`}
          title="Toggle 20-bar Swing High / Low levels"
        >
          S/R
        </button>
        <button
          type="button"
          onClick={() => setShowRsi((v) => !v)}
          className={`px-2 py-1 rounded-lg border text-[10px] font-mono font-bold transition-colors ${
            showRsi
              ? "bg-purple-500/20 border-purple-400/45 text-purple-300"
              : "bg-[#0D111A]/85 border-white/10 text-slate-400 hover:text-white"
          }`}
          title="Toggle RSI(7) momentum gauge"
        >
          RSI
        </button>
        <button
          type="button"
          onClick={() => setLocalFitTick((n) => n + 1)}
          className="px-2 py-1 rounded-lg border bg-[#0D111A]/85 border-white/10 text-[10px] font-mono font-bold text-slate-400 hover:text-white transition-colors"
          title="Reset chart zoom to latest candles"
        >
          Fit
        </button>
      </div>

      {/* Bottom-Left HUD: RSI(7) Gauge + Active Signal Reason */}
      {(latestRsi !== null || (signalDirection && signalDirection !== "NEUTRAL" && signalReason)) && (
        <div className="pointer-events-none absolute bottom-7 left-3 z-20 flex flex-wrap items-center gap-1.5 max-w-[80%]">
          {latestRsi !== null && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0D111A]/90 border border-white/10 text-[10px] font-mono shadow">
              <span className="text-slate-400">RSI(7)</span>
              <span
                className={`font-bold tabular-nums ${
                  latestRsi >= 70
                    ? "text-rose-400"
                    : latestRsi <= 30
                    ? "text-emerald-400"
                    : "text-cyan-300"
                }`}
              >
                {latestRsi.toFixed(1)}
              </span>
              <div className="w-12 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full ${
                    latestRsi >= 70
                      ? "bg-rose-400"
                      : latestRsi <= 30
                      ? "bg-emerald-400"
                      : "bg-cyan-400"
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, latestRsi))}%` }}
                />
              </div>
            </div>
          )}
          {signalDirection && signalDirection !== "NEUTRAL" && signalReason && (
            <span
              className={`px-2.5 py-1 rounded-lg bg-[#0D111A]/90 border text-[10px] font-mono truncate max-w-[360px] shadow ${
                signalDirection === "CALL"
                  ? "border-emerald-500/35 text-emerald-300"
                  : "border-rose-500/35 text-rose-300"
              }`}
            >
              {signalReason}
            </span>
          )}
        </div>
      )}

      <div ref={containerRef} className="w-full h-full" />
      {candles.length === 0 && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-6 text-center text-xs font-mono text-cyan-400/70">
          <span>Loading Deriv candles for {symbol} · {timeframe}…</span>
          <span className="text-[10px] text-slate-500">
            If this stays empty, Deriv is not serving this interval for this market — try another timeframe.
          </span>
        </div>
      )}
    </div>
  );
}
