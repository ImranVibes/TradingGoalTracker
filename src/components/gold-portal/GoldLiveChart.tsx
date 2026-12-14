"use client";

import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  createChart,
  ColorType,
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitivePaneView,
  ISeriesPrimitivePaneRenderer,
  SeriesAttachedParameter,
  LineStyle,
  Time,
} from "lightweight-charts";
import type { GoldCandle, CTraderPosition } from "@/lib/ctrader";
import type { GoldSignal } from "@/lib/goldEngine";
import {
  type ChartZone,
  computeAtrSeries,
  computeBollingerSeries,
  computeChartPriceLevels,
  computeEmaLine,
  computeMacdSeries,
  computeRsiSeries,
  computeVwapLine,
  DEFAULT_INDICATOR_SETTINGS,
  IndicatorSettings,
  normalizeGoldCandles,
} from "@/lib/goldIndicators";
import {
  MousePointer,
  Minus,
  TrendingUp,
  Square,
  GitCommitHorizontal,
  Type,
  Undo2,
  Trash2,
  Lock,
  Unlock,
} from "lucide-react";

class ChartZonesRenderer implements ISeriesPrimitivePaneRenderer {
  private zones: ChartZone[];
  private series: ISeriesApi<"Candlestick">;
  private onDraw?: () => void;

  constructor(zones: ChartZone[], series: ISeriesApi<"Candlestick">, onDraw?: () => void) {
    this.zones = zones;
    this.series = series;
    this.onDraw = onDraw;
  }

  draw(target: any) {
    this.onDraw?.();
    if (!this.zones.length) return;
    target.useMediaCoordinateSpace(({ context, mediaSize }: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => {
      context.save();
      context.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
      for (const z of this.zones) {
        const yTop = this.series.priceToCoordinate(z.top);
        const yBot = this.series.priceToCoordinate(z.bottom);
        if (yTop === null || yBot === null) continue;
        const y = Math.min(yTop, yBot);
        const h = Math.max(4, Math.abs(yBot - yTop));
        if (y + h < 0 || y > mediaSize.height) continue;

        context.fillStyle = z.fillColor;
        context.fillRect(0, y, mediaSize.width, h);

        context.strokeStyle = z.borderColor;
        context.lineWidth = 0.8;
        context.setLineDash([4, 3]);
        context.strokeRect(0, y, mediaSize.width, h);
        context.setLineDash([]);

        context.fillStyle = z.borderColor;
        const labelY = y + Math.min(12, Math.max(9, h - 2));
        const text =
          z.category === "RR" ? z.label : `${z.label} ($${z.bottom.toFixed(1)}-${z.top.toFixed(1)})`;
        context.fillText(text, 10, labelY);
      }
      context.restore();
    });
  }
}

class ChartZonesPrimitive implements ISeriesPrimitive<Time> {
  private zones: ChartZone[] = [];
  private series: ISeriesApi<"Candlestick"> | null = null;
  private requestUpdateCb?: () => void;
  private onDrawCb?: () => void;

  attached({ series, requestUpdate }: SeriesAttachedParameter<Time>) {
    this.series = series as ISeriesApi<"Candlestick">;
    this.requestUpdateCb = requestUpdate;
  }

  detached() {
    this.series = null;
    this.requestUpdateCb = undefined;
  }

  setOnDraw(cb?: () => void) {
    this.onDrawCb = cb;
  }

  setZones(zones: ChartZone[]) {
    this.zones = zones;
    this.requestUpdateCb?.();
  }

  paneViews(): readonly ISeriesPrimitivePaneView[] {
    if (!this.series) return [];
    const series = this.series;
    const zones = this.zones;
    const onDraw = this.onDrawCb;
    return [
      {
        zOrder: () => "bottom" as const,
        renderer: () => new ChartZonesRenderer(zones, series, onDraw),
      },
    ];
  }
}

export type DrawingToolType = "cursor" | "hline" | "trend" | "rect" | "fib" | "text";

export interface ChartDrawing {
  id: string;
  type: Exclude<DrawingToolType, "cursor">;
  points: { time: number; price: number }[];
  text?: string;
  color: string;
}

interface GoldLiveChartProps {
  candles: GoldCandle[];
  positions: CTraderPosition[];
  signals?: GoldSignal[];
  mode: "engine" | "tradingview";
  timeframe: string;
  indicators?: IndicatorSettings;
  hasMoreHistory?: boolean;
  loadingHistory?: boolean;
  onLoadMoreHistory?: () => void;
  focusTimestamp?: number | null;
  onAmendPosition?: (pos: CTraderPosition, newSl?: number, newTp?: number) => void;
  onMoveBreakeven?: (pos: CTraderPosition) => void;
  onClosePos?: (pos: CTraderPosition, closePct?: number) => void;
  orderBusy?: boolean;
  liveMarkPrice?: number;
  liveSpread?: number;
  contractSize?: number;
  orderPreview?: {
    side: "BUY" | "SELL";
    entryPrice: number;
    slPrice: number;
    tpPrice: number;
    riskUsd: number;
    rewardUsd: number;
    rr: number;
  } | null;
}

const TF_SECONDS: Record<string, number> = {
  "1m": 60,
  "3m": 180,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
};

function formatCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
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

const DRAWINGS_KEY = "gold_portal_drawings_v1";

export const GoldLiveChart: React.FC<GoldLiveChartProps> = ({
  candles,
  positions,
  signals = [],
  mode,
  timeframe,
  indicators = DEFAULT_INDICATOR_SETTINGS,
  hasMoreHistory = false,
  loadingHistory = false,
  onLoadMoreHistory,
  focusTimestamp,
  onAmendPosition,
  onMoveBreakeven,
  onClosePos,
  orderBusy = false,
  liveMarkPrice: liveMarkPriceProp,
  liveSpread,
  contractSize = 100,
  orderPreview = null,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const subContainerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const subChartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const ema9Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const ema21Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const ema50Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const ema200Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const vwapRef = useRef<ISeriesApi<"Line"> | null>(null);
  const bbUpperRef = useRef<ISeriesApi<"Line"> | null>(null);
  const bbMidRef = useRef<ISeriesApi<"Line"> | null>(null);
  const bbLowerRef = useRef<ISeriesApi<"Line"> | null>(null);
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

  // Drawing tools state
  const [activeTool, setActiveTool] = useState<DrawingToolType>("cursor");
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [pendingPoint, setPendingPoint] = useState<{ time: number; price: number } | null>(null);
  const [svgTick, setSvgTick] = useState(0);
  const [lockLevels, setLockLevels] = useState(false);
  const [barCountdown, setBarCountdown] = useState<string>("--:--");
  const [dragLevel, setDragLevel] = useState<{
    pos: CTraderPosition;
    field: "TP" | "SL";
    price: number;
    invalid?: boolean;
  } | null>(null);
  const zonesPrimitiveRef = useRef<ChartZonesPrimitive>(new ChartZonesPrimitive());
  const drawingsCountRef = useRef(0);
  const handleElRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const positionsRef = useRef<CTraderPosition[]>(positions);
  const dragLevelRef = useRef(dragLevel);
  const showSubPaneRef = useRef(false);

  drawingsCountRef.current = drawings.length;
  positionsRef.current = positions;
  dragLevelRef.current = dragLevel;

  const showSubPane = indicators.rsi.enabled || indicators.macd.enabled || indicators.atr.enabled;
  showSubPaneRef.current = showSubPane;

  useEffect(() => {
    const periodSec = TF_SECONDS[timeframe] || 300;
    const update = () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const rem = periodSec - (nowSec % periodSec);
      setBarCountdown(formatCountdown(rem));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [timeframe]);

  const syncPositionHandles = useCallback(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    const maxY = showSubPaneRef.current ? 390 : 480;
    const drag = dragLevelRef.current;
    for (const pos of positionsRef.current) {
      const levels: Array<["TP" | "SL", number | undefined]> = [
        [
          "TP",
          drag && drag.pos.positionId === pos.positionId && drag.field === "TP"
            ? drag.price
            : pos.takeProfit,
        ],
        [
          "SL",
          drag && drag.pos.positionId === pos.positionId && drag.field === "SL"
            ? drag.price
            : pos.stopLoss,
        ],
      ];
      for (const [field, priceVal] of levels) {
        const el = handleElRefs.current[`${pos.positionId}_${field}`];
        if (!el) continue;
        if (!priceVal) {
          el.style.display = "none";
          continue;
        }
        const y = series.priceToCoordinate(priceVal);
        if (y === null || y < 6 || y > maxY) {
          el.style.display = "none";
        } else {
          el.style.display = "flex";
          el.style.transform = `translate3d(0, ${y - 11}px, 0)`;
        }
      }
    }
  }, []);

  useEffect(() => {
    syncPositionHandles();
  }, [positions, dragLevel, showSubPane, syncPositionHandles]);

  // Load saved drawings
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAWINGS_KEY);
      if (raw) setDrawings(JSON.parse(raw));
    } catch {}
  }, []);

  const persistDrawings = useCallback((next: ChartDrawing[]) => {
    setDrawings(next);
    try {
      localStorage.setItem(DRAWINGS_KEY, JSON.stringify(next));
    } catch {}
  }, []);

  // Main chart initialization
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
        axisPressedMouseMove: { time: true, price: true },
        mouseWheel: true,
        pinch: true,
      },
      height: showSubPane ? 400 : 490,
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: "#10b981",
      downColor: "#ef4444",
      borderUpColor: "#10b981",
      borderDownColor: "#ef4444",
      wickUpColor: "#10b981",
      wickDownColor: "#ef4444",
    });

    const volSeries = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
      priceLineVisible: false,
      lastValueVisible: false,
    });
    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.84, bottom: 0 },
    });

    const ema9 = chart.addLineSeries({ color: "#f59e0b", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    const ema21 = chart.addLineSeries({ color: "#38bdf8", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    const ema50 = chart.addLineSeries({ color: "#a855f7", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    const ema200 = chart.addLineSeries({ color: "#ec4899", lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
    const vwapLine = chart.addLineSeries({
      color: "#c084fc",
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbUpper = chart.addLineSeries({ color: "rgba(45,212,191,0.55)", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    const bbMid = chart.addLineSeries({ color: "rgba(45,212,191,0.3)", lineWidth: 1, lineStyle: LineStyle.Dotted, priceLineVisible: false, lastValueVisible: false });
    const bbLower = chart.addLineSeries({ color: "rgba(45,212,191,0.55)", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (drawingsCountRef.current > 0) {
        setSvgTick((t) => t + 1);
      }
      if (range && subChartRef.current) {
        try {
          subChartRef.current.timeScale().setVisibleLogicalRange(range);
        } catch {}
      }
      if (range && range.from < 60 && hasMoreRef.current && !loadingRef.current && loadMoreCbRef.current) {
        loadMoreCbRef.current();
      }
    });

    zonesPrimitiveRef.current.setOnDraw(syncPositionHandles);
    candleSeries.attachPrimitive(zonesPrimitiveRef.current);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volSeriesRef.current = volSeries;
    ema9Ref.current = ema9;
    ema21Ref.current = ema21;
    ema50Ref.current = ema50;
    ema200Ref.current = ema200;
    vwapRef.current = vwapLine;
    bbUpperRef.current = bbUpper;
    bbMidRef.current = bbMid;
    bbLowerRef.current = bbLower;
    prevFirstTimeRef.current = null;
    prevLenRef.current = 0;

    const handleResize = () => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({ width: containerRef.current.clientWidth });
        setSvgTick((t) => t + 1);
      }
    };
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
    };
  }, [mode, showSubPane]);

  // Sub-pane initialization (RSI / MACD / ATR)
  useEffect(() => {
    if (mode !== "engine" || !showSubPane || !subContainerRef.current || candles.length === 0) {
      if (subChartRef.current) {
        subChartRef.current.remove();
        subChartRef.current = null;
      }
      return;
    }

    const sub = createChart(subContainerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: "#090e18" },
        textColor: "#94a3b8",
      },
      grid: {
        vertLines: { color: "rgba(148, 163, 184, 0.05)" },
        horzLines: { color: "rgba(148, 163, 184, 0.05)" },
      },
      rightPriceScale: { borderColor: "rgba(148, 163, 184, 0.14)" },
      timeScale: { borderColor: "rgba(148, 163, 184, 0.14)", timeVisible: true, visible: false },
      height: 115,
    });

    if (indicators.rsi.enabled) {
      const rsiSeries = sub.addLineSeries({ color: "#f59e0b", lineWidth: 1, title: `RSI(${indicators.rsi.period})` });
      rsiSeries.setData(computeRsiSeries(candles, indicators.rsi.period) as any);
      rsiSeries.createPriceLine({ price: 70, color: "rgba(244,63,94,0.45)", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
      rsiSeries.createPriceLine({ price: 30, color: "rgba(16,185,129,0.45)", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
    } else if (indicators.macd.enabled) {
      const macdData = computeMacdSeries(candles, indicators.macd.fast, indicators.macd.slow, indicators.macd.signal);
      const hist = sub.addHistogramSeries({});
      const mLine = sub.addLineSeries({ color: "#38bdf8", lineWidth: 1, title: "MACD" });
      const sLine = sub.addLineSeries({ color: "#f97316", lineWidth: 1, title: "Sig" });
      hist.setData(macdData.histogram as any);
      mLine.setData(macdData.macdLine as any);
      sLine.setData(macdData.signalLine as any);
    } else if (indicators.atr.enabled) {
      const atrSeries = sub.addLineSeries({ color: "#2dd4bf", lineWidth: 1, title: `ATR(${indicators.atr.period})` });
      atrSeries.setData(computeAtrSeries(candles, indicators.atr.period) as any);
    }

    if (chartRef.current) {
      const mainRange = chartRef.current.timeScale().getVisibleLogicalRange();
      if (mainRange) {
        try {
          sub.timeScale().setVisibleLogicalRange(mainRange);
        } catch {}
      }
    }

    subChartRef.current = sub;
    const onResize = () => {
      if (subContainerRef.current && subChartRef.current) {
        subChartRef.current.applyOptions({ width: subContainerRef.current.clientWidth });
      }
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      sub.remove();
      subChartRef.current = null;
    };
  }, [mode, showSubPane, candles, indicators.rsi, indicators.macd, indicators.atr]);

  // Snap to the timeframe grid, drop invalid bars, and merge duplicates so every
  // candle gets exactly one slot (no scattered, doubled or stretched candles).
  const cleanCandles = useMemo(
    () => normalizeGoldCandles(candles, timeframe),
    [candles, timeframe]
  );

  // Populate candles, indicators, price levels, and markers
  useEffect(() => {
    if (mode !== "engine" || !candleSeriesRef.current || !chartRef.current || cleanCandles.length === 0) {
      return;
    }

    const firstTime = cleanCandles[0].time;
    const tfChanged = prevTfRef.current !== timeframe;
    const prepended =
      !tfChanged &&
      prevFirstTimeRef.current !== null &&
      firstTime < prevFirstTimeRef.current &&
      cleanCandles.length > prevLenRef.current;
    const isInitialOrReset = tfChanged || prevLenRef.current === 0;

    // Always replace the whole series. A partial `update()` cannot fix a restated
    // older bar and can leave stale or doubled candles on the chart.
    const currentRange = chartRef.current.timeScale().getVisibleLogicalRange();
    candleSeriesRef.current.setData(cleanCandles as any);

    if (isInitialOrReset) {
      const total = cleanCandles.length;
      if (total > 160 && !focusTimestamp) {
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: total - 160,
          to: total + 6,
        });
      }
    } else if (prepended && currentRange) {
      const addedBars = cleanCandles.length - prevLenRef.current;
      chartRef.current.timeScale().setVisibleLogicalRange({
        from: currentRange.from + addedBars,
        to: currentRange.to + addedBars,
      });
    }

    // Update overlay indicators
    volSeriesRef.current?.setData(
      indicators.volume.enabled
        ? (cleanCandles.map((c: GoldCandle) => ({
            time: c.time,
            value: c.volume,
            color: c.close >= c.open ? "rgba(16,185,129,0.28)" : "rgba(239,68,68,0.28)",
          })) as any)
        : []
    );

    ema9Ref.current?.setData(indicators.ema9.enabled ? (computeEmaLine(cleanCandles, indicators.ema9.period) as any) : []);
    ema21Ref.current?.setData(indicators.ema21.enabled ? (computeEmaLine(cleanCandles, indicators.ema21.period) as any) : []);
    ema50Ref.current?.setData(indicators.ema50.enabled ? (computeEmaLine(cleanCandles, indicators.ema50.period) as any) : []);
    ema200Ref.current?.setData(indicators.ema200.enabled ? (computeEmaLine(cleanCandles, indicators.ema200.period) as any) : []);
    vwapRef.current?.setData(indicators.vwap.enabled ? (computeVwapLine(cleanCandles) as any) : []);

    if (indicators.bollinger.enabled) {
      const bb = computeBollingerSeries(cleanCandles, indicators.bollinger.period, indicators.bollinger.stdDev);
      bbUpperRef.current?.setData(bb.upper as any);
      bbMidRef.current?.setData(bb.middle as any);
      bbLowerRef.current?.setData(bb.lower as any);
    } else {
      bbUpperRef.current?.setData([]);
      bbMidRef.current?.setData([]);
      bbLowerRef.current?.setData([]);
    }

    prevFirstTimeRef.current = firstTime;
    prevLenRef.current = cleanCandles.length;
    prevTfRef.current = timeframe;

    // Clear & re-apply price lines (positions + liquidity/structure levels)
    for (const line of priceLinesRef.current) {
      try {
        candleSeriesRef.current.removePriceLine(line);
      } catch {}
    }
    priceLinesRef.current = [];

    const { levels, sweeps, zones } = computeChartPriceLevels(cleanCandles, indicators);
    const rrZones: ChartZone[] = [];
    for (const pos of positions) {
      if (pos.takeProfit && Number.isFinite(pos.takeProfit)) {
        const top = Math.max(pos.entryPrice, pos.takeProfit);
        const bottom = Math.min(pos.entryPrice, pos.takeProfit);
        if (top > bottom) {
          rrZones.push({
            id: `rr_tp_${pos.positionId}`,
            top,
            bottom,
            label: "TP Target",
            fillColor: "rgba(16, 185, 129, 0.07)",
            borderColor: "rgba(16, 185, 129, 0.32)",
            category: "RR",
          });
        }
      }
      if (pos.stopLoss && Number.isFinite(pos.stopLoss)) {
        const top = Math.max(pos.entryPrice, pos.stopLoss);
        const bottom = Math.min(pos.entryPrice, pos.stopLoss);
        if (top > bottom) {
          rrZones.push({
            id: `rr_sl_${pos.positionId}`,
            top,
            bottom,
            label: "SL Risk",
            fillColor: "rgba(244, 63, 94, 0.07)",
            borderColor: "rgba(244, 63, 94, 0.32)",
            category: "RR",
          });
        }
      }
    }
    zonesPrimitiveRef.current.setZones([...zones, ...rrZones]);

    // Compact non-cluttered B / S signal markers (only if Trading Signals overlay is enabled)
    const signalMarkers =
      indicators.tradingSignals?.enabled !== false
        ? signals
            .filter((s) => s.status !== "CONFLICT_FILTERED")
            .slice(0, 12)
            .map((s) => ({
              time: Math.floor(s.timestamp / 1000),
              position: s.side === "BUY" ? ("belowBar" as const) : ("aboveBar" as const),
              color: s.side === "BUY" ? "#10b981" : "#f43f5e",
              shape: s.side === "BUY" ? ("arrowUp" as const) : ("arrowDown" as const),
              text: s.side === "BUY" ? "B" : "S",
            }))
        : [];

    const mergedMarkersMap = new Map<string, any>();
    for (const m of [...sweeps, ...signalMarkers]) {
      mergedMarkersMap.set(`${m.time}_${m.position}`, m);
    }
    const mergedMarkers = Array.from(mergedMarkersMap.values()).sort((a, b) => a.time - b.time);
    candleSeriesRef.current.setMarkers(mergedMarkers);

    for (const lvl of levels) {
      priceLinesRef.current.push(
        candleSeriesRef.current.createPriceLine({
          price: lvl.price,
          color: lvl.color,
          lineWidth: 1,
          lineStyle:
            lvl.style === "solid"
              ? LineStyle.Solid
              : lvl.style === "dashed"
              ? LineStyle.Dashed
              : LineStyle.Dotted,
          axisLabelVisible: true,
          title: lvl.label,
        })
      );
    }

    const liveMark =
      (liveMarkPriceProp && Number.isFinite(liveMarkPriceProp) ? liveMarkPriceProp : undefined) ??
      candles[candles.length - 1]?.close;
    for (const pos of positions) {
      const mark = liveMark ?? pos.entryPrice;
      const livePnl =
        typeof pos.unrealizedPnl === "number" && Number.isFinite(pos.unrealizedPnl)
          ? pos.unrealizedPnl
          : Number(((pos.side === "BUY" ? mark - pos.entryPrice : pos.entryPrice - mark) * pos.lots * contractSize).toFixed(2));
      const pnlTag = `${livePnl >= 0 ? "+" : "-"}$${Math.abs(livePnl).toFixed(2)}`;
      priceLinesRef.current.push(
        candleSeriesRef.current.createPriceLine({
          price: pos.entryPrice,
          color: pos.side === "BUY" ? "#10b981" : "#f43f5e",
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `${pos.side} ${pos.lots} • ${pnlTag}`,
        })
      );
      if (pos.stopLoss) {
        const slUsd = (pos.side === "BUY" ? pos.stopLoss - pos.entryPrice : pos.entryPrice - pos.stopLoss) * pos.lots * contractSize;
        priceLinesRef.current.push(
          candleSeriesRef.current.createPriceLine({
            price: pos.stopLoss,
            color: "#ef4444",
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: `SL ${slUsd >= 0 ? "+" : "-"}$${Math.abs(slUsd).toFixed(2)}`,
          })
        );
      }
      if (pos.takeProfit) {
        const tpUsd = (pos.side === "BUY" ? pos.takeProfit - pos.entryPrice : pos.entryPrice - pos.takeProfit) * pos.lots * contractSize;
        priceLinesRef.current.push(
          candleSeriesRef.current.createPriceLine({
            price: pos.takeProfit,
            color: "#22c55e",
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: `TP ${tpUsd >= 0 ? "+" : "-"}$${Math.abs(tpUsd).toFixed(2)}`,
          })
        );
      }
    }

    if (orderPreview && orderPreview.entryPrice > 0) {
      const isBuy = orderPreview.side === "BUY";
      priceLinesRef.current.push(
        candleSeriesRef.current.createPriceLine({
          price: orderPreview.entryPrice,
          color: isBuy ? "#34d399" : "#fb7185",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `Preview ${orderPreview.side} (1:${orderPreview.rr.toFixed(2)}R)`,
        }),
        candleSeriesRef.current.createPriceLine({
          price: orderPreview.slPrice,
          color: "#f43f5e",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `Preview SL -$${Math.abs(orderPreview.riskUsd).toFixed(2)}`,
        }),
        candleSeriesRef.current.createPriceLine({
          price: orderPreview.tpPrice,
          color: "#10b981",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `Preview TP +$${Math.abs(orderPreview.rewardUsd).toFixed(2)}`,
        })
      );
    }

    setSvgTick((t) => t + 1);
  }, [candles, positions, signals, indicators, mode, timeframe, focusTimestamp, liveMarkPriceProp, contractSize, orderPreview]);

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

  // Handle interactive drawing click
  const handleOverlayClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeTool === "cursor" || !chartRef.current || !candleSeriesRef.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const price = candleSeriesRef.current.coordinateToPrice(y);
    const timeRaw = chartRef.current.timeScale().coordinateToTime(x);
    if (price === null || timeRaw === null) return;
    const pt = { time: Number(timeRaw), price: Number(price.toFixed(2)) };

    if (activeTool === "hline") {
      persistDrawings([...drawings, { id: `d_${Date.now()}`, type: "hline", points: [pt], color: "#f59e0b" }]);
      setActiveTool("cursor");
      return;
    }

    if (activeTool === "text") {
      const label = window.prompt("Enter chart annotation text:");
      if (label && label.trim()) {
        persistDrawings([
          ...drawings,
          { id: `d_${Date.now()}`, type: "text", points: [pt], text: label.trim(), color: "#fbbf24" },
        ]);
      }
      setActiveTool("cursor");
      return;
    }

    if (!pendingPoint) {
      setPendingPoint(pt);
    } else {
      persistDrawings([
        ...drawings,
        {
          id: `d_${Date.now()}`,
          type: activeTool,
          points: [pendingPoint, pt],
          color: activeTool === "fib" ? "#38bdf8" : activeTool === "rect" ? "#a855f7" : "#f59e0b",
        },
      ]);
      setPendingPoint(null);
      setActiveTool("cursor");
    }
  };

  const toCoords = (pt: { time: number; price: number }) => {
    if (!chartRef.current || !candleSeriesRef.current) return null;
    const x = chartRef.current.timeScale().timeToCoordinate(pt.time as any);
    const y = candleSeriesRef.current.priceToCoordinate(pt.price);
    if (x === null || y === null) return null;
    return { x, y };
  };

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
        className="w-full h-[515px] border-0 rounded-b-xl bg-[#0b101b]"
        allow="clipboard-write; fullscreen"
        allowFullScreen
      />
    );
  }

  return (
    <div className="relative w-full bg-[#0b101b] rounded-b-xl overflow-hidden flex flex-col">
      {/* Compact Drawing Tools Strip */}
      <div className="px-3 py-1.5 bg-slate-950/75 border-b border-slate-800/70 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: "cursor", label: "Pan / Zoom", title: "Normal chart pan and zoom cursor", icon: MousePointer },
            { id: "hline", label: "H-Line", title: "Click chart to place horizontal price line", icon: Minus },
            { id: "trend", label: "Trend", title: "Click 2 points to draw trend line", icon: TrendingUp },
            { id: "rect", label: "Zone", title: "Click 2 corners to draw supply/demand box", icon: Square },
            { id: "fib", label: "Fib", title: "Click swing high & low for Fibonacci levels", icon: GitCommitHorizontal },
            { id: "text", label: "Note", title: "Click chart to add text annotation", icon: Type },
          ].map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                title={tool.title}
                onClick={() => {
                  setActiveTool(tool.id as DrawingToolType);
                  setPendingPoint(null);
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition ${
                  activeTool === tool.id
                    ? "bg-amber-500 text-slate-950 font-semibold shadow-sm"
                    : "text-slate-300 hover:text-white hover:bg-slate-800/90"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tool.label}</span>
              </button>
            );
          })}
          {pendingPoint && (
            <span className="text-xs font-mono text-amber-300 ml-2 animate-pulse">
              Click 2nd point on chart...
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="px-2 py-1 rounded-md bg-slate-950/80 border border-slate-800 text-[11px] font-mono text-slate-300 flex items-center gap-2">
            {typeof liveSpread === "number" && Number.isFinite(liveSpread) && (
              <span>
                Spread <strong className="text-amber-300">${liveSpread.toFixed(2)}</strong>
              </span>
            )}
            <span className="text-slate-500">•</span>
            <span>
              Next Bar <strong className="text-sky-300">{barCountdown}</strong>
            </span>
          </div>
          {positions.length > 0 && onAmendPosition && (
            <button
              type="button"
              onClick={() => setLockLevels((v) => !v)}
              className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 border transition-colors ${
                lockLevels
                  ? "bg-amber-500/20 border-amber-500/50 text-amber-300"
                  : "bg-slate-800/70 border-slate-700/70 text-slate-300 hover:text-white"
              }`}
              title={lockLevels ? "TP/SL handles locked (click to unlock dragging)" : "Lock TP/SL handles while zooming"}
            >
              {lockLevels ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              <span>{lockLevels ? "TP/SL Locked" : "TP/SL Drag"}</span>
            </button>
          )}
          {drawings.length > 0 && (
            <>
              <button
                onClick={() => persistDrawings(drawings.slice(0, -1))}
                className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800"
                title="Undo last drawing"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                onClick={() => persistDrawings([])}
                className="p-1.5 rounded-md text-slate-300 hover:text-rose-400 hover:bg-slate-800"
                title="Clear all drawings"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Chart + Synchronized Drawing SVG Overlay + Draggable TP/SL Handles */}
      <div className="relative w-full select-none" style={{ height: showSubPane ? 400 : 490 }}>
        <div ref={containerRef} className="w-full h-full" />

        {/* Exness-Style Draggable TP & SL Handles */}
        {candleSeriesRef.current && positions.length > 0 && (
          <>
            <div className="absolute top-2.5 left-2.5 z-20 flex flex-col gap-1 pointer-events-none">
              {positions.slice(0, 3).map((pos) => {
                const liveMark =
                  (liveMarkPriceProp && Number.isFinite(liveMarkPriceProp) ? liveMarkPriceProp : undefined) ??
                  candles[candles.length - 1]?.close ??
                  pos.entryPrice;
                const pnl =
                  typeof pos.unrealizedPnl === "number" && Number.isFinite(pos.unrealizedPnl)
                    ? pos.unrealizedPnl
                    : Number(
                        ((pos.side === "BUY" ? liveMark - pos.entryPrice : pos.entryPrice - liveMark) *
                          pos.lots *
                          contractSize).toFixed(2)
                      );
                return (
                  <div
                    key={`bar_${pos.positionId}`}
                    className="pointer-events-auto inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-950/90 border border-slate-700/80 shadow-lg text-[10px] font-mono"
                  >
                    <span className={`font-bold ${pos.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>
                      {pos.side} {pos.lots.toFixed(2)}
                    </span>
                    <span className={`font-bold ${pnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                      {pnl >= 0 ? "+" : "-"}${Math.abs(pnl).toFixed(2)}
                    </span>
                    {onMoveBreakeven && (
                      <button
                        type="button"
                        disabled={orderBusy}
                        onClick={() => onMoveBreakeven(pos)}
                        title="Move SL to Breakeven"
                        className="px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/30 border border-sky-500/40 text-sky-300 font-bold disabled:opacity-40"
                      >
                        BE
                      </button>
                    )}
                    {onClosePos && (
                      <>
                        <button
                          type="button"
                          disabled={orderBusy}
                          onClick={() => onClosePos(pos, 50)}
                          title="Close 50% of position"
                          className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 font-bold disabled:opacity-40"
                        >
                          50%
                        </button>
                        <button
                          type="button"
                          disabled={orderBusy}
                          onClick={() => onClosePos(pos, 100)}
                          title="Close 100% of position"
                          className="px-1.5 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 font-bold disabled:opacity-40"
                        >
                          ×
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            <div data-tick={svgTick} className="absolute inset-0 pointer-events-none z-20 overflow-hidden">
            {positions.map((pos) => {
              const tpPrice =
                dragLevel && dragLevel.pos.positionId === pos.positionId && dragLevel.field === "TP"
                  ? dragLevel.price
                  : pos.takeProfit;
              const slPrice =
                dragLevel && dragLevel.pos.positionId === pos.positionId && dragLevel.field === "SL"
                  ? dragLevel.price
                  : pos.stopLoss;

              const startDrag = (field: "TP" | "SL", initPrice: number) => (e: React.PointerEvent) => {
                if (lockLevels || !onAmendPosition || !containerRef.current || !candleSeriesRef.current) return;
                if (e.pointerType === "mouse" && e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();

                const startY = e.clientY;
                const liveMarkPrice =
                  (liveMarkPriceProp && Number.isFinite(liveMarkPriceProp) ? liveMarkPriceProp : undefined) ??
                  candles[candles.length - 1]?.close ??
                  pos.entryPrice;

                const checkInvalid = (candidate: number): boolean => {
                  if (!liveMarkPrice || !Number.isFinite(liveMarkPrice)) return false;
                  const minGap = 0.5;
                  if (pos.side === "BUY") {
                    return field === "SL"
                      ? candidate >= liveMarkPrice - minGap
                      : candidate <= liveMarkPrice + minGap;
                  }
                  return field === "SL"
                    ? candidate <= liveMarkPrice + minGap
                    : candidate >= liveMarkPrice - minGap;
                };

                let hasMoved = false;
                let latestPrice = initPrice;
                let latestInvalid = false;

                const cleanup = () => {
                  window.removeEventListener("pointermove", onMove);
                  window.removeEventListener("pointerup", onUp);
                  window.removeEventListener("pointercancel", onCancel);
                  window.removeEventListener("keydown", onKeyDown);
                  chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
                  setDragLevel(null);
                };

                const onCancel = () => {
                  cleanup();
                };

                const onKeyDown = (kev: KeyboardEvent) => {
                  if (kev.key === "Escape") {
                    cleanup();
                  }
                };

                const onMove = (ev: PointerEvent) => {
                  if (!containerRef.current || !candleSeriesRef.current) return;
                  if (!hasMoved) {
                    if (Math.abs(ev.clientY - startY) < 6) return;
                    hasMoved = true;
                    chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
                  }
                  const rect = containerRef.current.getBoundingClientRect();
                  const relY = Math.max(4, Math.min(rect.height - 4, ev.clientY - rect.top));
                  const p = candleSeriesRef.current.coordinateToPrice(relY);
                  if (p !== null && Number.isFinite(p)) {
                    latestPrice = Number(p.toFixed(2));
                    latestInvalid = checkInvalid(latestPrice);
                    setDragLevel({ pos, field, price: latestPrice, invalid: latestInvalid });
                  }
                };

                const onUp = () => {
                  const committed = hasMoved && !latestInvalid && latestPrice !== initPrice;
                  cleanup();
                  if (committed) {
                    onAmendPosition(
                      pos,
                      field === "SL" ? latestPrice : pos.stopLoss,
                      field === "TP" ? latestPrice : pos.takeProfit
                    );
                  }
                };

                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", onUp);
                window.addEventListener("pointercancel", onCancel);
                window.addEventListener("keydown", onKeyDown);
              };

              const renderHandle = (field: "TP" | "SL", priceVal: number | undefined) => {
                if (!priceVal || !candleSeriesRef.current) return null;
                const handleKey = `${pos.positionId}_${field}`;
                const y = candleSeriesRef.current.priceToCoordinate(priceVal);
                const maxY = showSubPane ? 390 : 480;
                const isVisible = y !== null && y >= 6 && y <= maxY;
                const isDragging = dragLevel?.pos.positionId === pos.positionId && dragLevel.field === field;
                const isTp = field === "TP";
                const diffUsd = Number(
                  ((pos.side === "BUY" ? priceVal - pos.entryPrice : pos.entryPrice - priceVal) * pos.lots * contractSize).toFixed(2)
                );
                return (
                  <div
                    key={handleKey}
                    ref={(el) => {
                      handleElRefs.current[handleKey] = el;
                    }}
                    style={{
                      top: 0,
                      display: isVisible ? "flex" : "none",
                      transform: isVisible ? `translate3d(0, ${y - 11}px, 0)` : undefined,
                      willChange: "transform",
                    }}
                    className="absolute left-0 right-16 items-center pointer-events-none"
                  >
                    {isDragging && (
                      <div
                        className={`flex-1 border-t-2 border-dashed ${
                          isTp ? "border-emerald-400" : "border-rose-400"
                        }`}
                      />
                    )}
                    <button
                      type="button"
                      onPointerDown={startDrag(field, priceVal)}
                      title={
                        lockLevels
                          ? "TP/SL handles are locked (click TP/SL Locked in toolbar to unlock)"
                          : `Drag up/down to move ${field} for #${pos.positionId} (Esc cancels)`
                      }
                      className={`ml-auto pointer-events-auto px-2 py-0.5 rounded-md text-[10px] font-mono font-bold shadow-lg border flex items-center gap-1 transition-colors ${
                        lockLevels ? "cursor-default opacity-80" : "cursor-ns-resize"
                      } ${
                        isDragging && dragLevel?.invalid
                          ? "bg-amber-950/95 border-amber-400 text-amber-200"
                          : isTp
                          ? "bg-emerald-950/90 border-emerald-400/70 text-emerald-200 hover:bg-emerald-900"
                          : "bg-rose-950/90 border-rose-400/70 text-rose-200 hover:bg-rose-900"
                      }`}
                    >
                      <span>{field} ${priceVal.toFixed(2)}</span>
                      {isDragging && dragLevel?.invalid ? (
                        <span className="text-[9px] text-amber-300">Crosses Market</span>
                      ) : (
                        <span className="text-[9px] opacity-95">
                          ({diffUsd >= 0 ? "+" : "-"}${Math.abs(diffUsd).toFixed(2)})
                        </span>
                      )}
                      <span className="opacity-70">{lockLevels ? "🔒" : "⇅"}</span>
                    </button>
                  </div>
                );
              };

              return (
                <React.Fragment key={`drag_${pos.positionId}`}>
                  {renderHandle("TP", tpPrice)}
                  {renderHandle("SL", slPrice)}
                </React.Fragment>
              );
            })}
            </div>
          </>
        )}

        <svg
          data-tick={svgTick}
          onClick={handleOverlayClick}
          className={`absolute inset-0 w-full h-full z-10 ${
            activeTool === "cursor" ? "pointer-events-none" : "cursor-crosshair pointer-events-auto"
          }`}
        >
          {drawings.map((d) => {
            if (d.type === "hline" && d.points[0] && candleSeriesRef.current) {
              const y = candleSeriesRef.current.priceToCoordinate(d.points[0].price);
              if (y === null) return null;
              return (
                <g key={d.id}>
                  <line x1={0} y1={y} x2="100%" y2={y} stroke={d.color} strokeWidth={1.5} strokeDasharray="5 3" />
                  <text x={8} y={y - 4} fill={d.color} fontSize={10} fontFamily="monospace">
                    ${d.points[0].price.toFixed(2)}
                  </text>
                </g>
              );
            }
            if (d.type === "text" && d.points[0]) {
              const c = toCoords(d.points[0]);
              if (!c) return null;
              return (
                <text key={d.id} x={c.x} y={c.y} fill={d.color} fontSize={11} fontWeight="bold" fontFamily="sans-serif">
                  {d.text}
                </text>
              );
            }
            if (d.points.length >= 2) {
              const c1 = toCoords(d.points[0]);
              const c2 = toCoords(d.points[1]);
              if (!c1 || !c2) return null;
              if (d.type === "trend") {
                return <line key={d.id} x1={c1.x} y1={c1.y} x2={c2.x} y2={c2.y} stroke={d.color} strokeWidth={1.5} />;
              }
              if (d.type === "rect") {
                const x = Math.min(c1.x, c2.x);
                const y = Math.min(c1.y, c2.y);
                const w = Math.max(2, Math.abs(c2.x - c1.x));
                const h = Math.max(2, Math.abs(c2.y - c1.y));
                return (
                  <rect
                    key={d.id}
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    fill="rgba(168, 85, 247, 0.14)"
                    stroke={d.color}
                    strokeWidth={1.2}
                  />
                );
              }
              if (d.type === "fib") {
                const ratios = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
                const p1 = d.points[0].price;
                const p2 = d.points[1].price;
                const leftX = Math.min(c1.x, c2.x);
                const rightX = Math.max(c1.x, c2.x);
                return (
                  <g key={d.id}>
                    {ratios.map((r) => {
                      const lvlPrice = p1 + (p2 - p1) * r;
                      const ly = candleSeriesRef.current?.priceToCoordinate(lvlPrice);
                      if (ly === null || ly === undefined) return null;
                      return (
                        <g key={r}>
                          <line x1={leftX} y1={ly} x2={rightX} y2={ly} stroke="#38bdf8" strokeWidth={1} strokeOpacity={0.75} />
                          <text x={leftX + 4} y={ly - 3} fill="#38bdf8" fontSize={9} fontFamily="monospace">
                            {r} (${lvlPrice.toFixed(2)})
                          </text>
                        </g>
                      );
                    })}
                  </g>
                );
              }
            }
            return null;
          })}
        </svg>

        {/* Active Indicator Legend */}
        <div className="absolute top-2 left-3 flex items-center gap-2.5 text-[10px] font-mono pointer-events-none z-20 flex-wrap">
          {indicators.ema9.enabled && <span className="text-amber-400">● EMA {indicators.ema9.period}</span>}
          {indicators.ema21.enabled && <span className="text-sky-400">● EMA {indicators.ema21.period}</span>}
          {indicators.ema50.enabled && <span className="text-purple-400">● EMA {indicators.ema50.period}</span>}
          {indicators.ema200.enabled && <span className="text-pink-400">● EMA {indicators.ema200.period}</span>}
          {indicators.vwap.enabled && <span className="text-purple-300">--- VWAP</span>}
          {indicators.bollinger.enabled && <span className="text-teal-300">● BB({indicators.bollinger.period})</span>}
          {loadingHistory && (
            <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
              Loading older candles...
            </span>
          )}
        </div>
      </div>

      {/* Optional Oscillator Sub-Pane */}
      {showSubPane && (
        <div className="border-t border-slate-800/80 relative">
          <div className="absolute top-1 left-3 z-10 text-[10px] font-mono text-amber-300 pointer-events-none">
            {indicators.rsi.enabled
              ? `RSI (${indicators.rsi.period})`
              : indicators.macd.enabled
              ? `MACD (${indicators.macd.fast},${indicators.macd.slow},${indicators.macd.signal})`
              : `ATR (${indicators.atr.period})`}
          </div>
          <div ref={subContainerRef} className="w-full h-[115px]" />
        </div>
      )}
    </div>
  );
};
