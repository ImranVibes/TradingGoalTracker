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
  TIMEFRAME_SECONDS,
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
  Sparkles,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  DRAWING_COLORS,
  FIB_RATIOS,
  createBarTimeMapper,
  roundPrice,
  translateDrawing,
  type BarTimeMapper,
  type ChartDrawing,
  type DrawingPoint,
  type DrawingToolType,
} from "@/lib/goldChartDrawings";
import { runGoldAutoAnalysis } from "@/lib/goldAutoAnalysis";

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

export type { DrawingToolType, ChartDrawing } from "@/lib/goldChartDrawings";

type DrawingDragMode = "move" | "p1" | "p2" | "rect-nw" | "rect-ne" | "rect-se" | "rect-sw";

interface DrawingDragState {
  id: string;
  mode: DrawingDragMode;
  startX: number;
  startY: number;
  startLogical: number;
  startPrice: number;
  origin: ChartDrawing;
  moved: boolean;
  latest?: ChartDrawing;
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
  "3m": "3",
  "5m": "5",
  "15m": "15",
  "30m": "30",
  "1h": "60",
  "4h": "240",
  "1d": "D",
};

const DRAWINGS_KEY = "gold_portal_drawings_v1";
const AUTO_ANALYSIS_KEY = "gold_portal_auto_analysis_v1";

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
  const [pendingPoint, setPendingPoint] = useState<DrawingPoint | null>(null);
  const [svgTick, setSvgTick] = useState(0);
  const [lockLevels, setLockLevels] = useState(false);
  const [barCountdown, setBarCountdown] = useState<string>("--:--");
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [hoverDrawingId, setHoverDrawingId] = useState<string | null>(null);
  const [draggingDrawingId, setDraggingDrawingId] = useState<string | null>(null);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(null);
  const [autoAnalysisOn, setAutoAnalysisOn] = useState(true);
  const [analysisCollapsed, setAnalysisCollapsed] = useState(false);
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
  const cleanCandlesRef = useRef<GoldCandle[]>([]);
  const drawingsRef = useRef<ChartDrawing[]>([]);
  const selectedIdRef = useRef<string | null>(null);
  const drawingDragRef = useRef<DrawingDragState | null>(null);

  drawingsCountRef.current = drawings.length;
  positionsRef.current = positions;
  dragLevelRef.current = dragLevel;
  drawingsRef.current = drawings;
  selectedIdRef.current = selectedDrawingId;

  const showSubPane = indicators.rsi.enabled || indicators.macd.enabled || indicators.atr.enabled;
  showSubPaneRef.current = showSubPane;

  // Snap to the timeframe grid, drop invalid bars, and merge duplicates so every
  // candle gets exactly one slot (no scattered, doubled or stretched candles).
  const cleanCandles = useMemo(
    () => normalizeGoldCandles(candles, timeframe),
    [candles, timeframe]
  );
  cleanCandlesRef.current = cleanCandles;

  useEffect(() => {
    const periodSec = TIMEFRAME_SECONDS[timeframe] || 300;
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

  const overlaySigRef = useRef<string>("");
  const syncOverlay = useCallback(() => {
    syncPositionHandles();
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const el = containerRef.current;
    if (!chart || !series || !el) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const l0 = chart.timeScale().coordinateToLogical(0) as unknown as number;
    const l1 = chart.timeScale().coordinateToLogical(w) as unknown as number;
    const p0 = series.coordinateToPrice(0);
    const p1 = series.coordinateToPrice(h);
    const sig = `${w}|${h}|${l0}|${l1}|${p0}|${p1}`;
    if (sig !== overlaySigRef.current) {
      overlaySigRef.current = sig;
      setSvgTick((t) => t + 1);
    }
  }, [syncPositionHandles]);

  useEffect(() => {
    syncOverlay();
  }, [positions, dragLevel, showSubPane, syncOverlay]);

  // Load saved drawings + analysis preference
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAWINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const safe = parsed.filter(
            (d: any) => d && typeof d.id === "string" && Array.isArray(d.points) && typeof d.type === "string"
          );
          setDrawings(safe);
        }
      }
      const aa = localStorage.getItem(AUTO_ANALYSIS_KEY);
      if (aa === "0") setAutoAnalysisOn(false);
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
        background: { type: ColorType.Solid, color: "#0e1015" },
        textColor: "#9a9283",
      },
      grid: {
        vertLines: { color: "rgba(236, 224, 196, 0.05)" },
        horzLines: { color: "rgba(236, 224, 196, 0.05)" },
      },
      crosshair: {
        vertLine: { color: "rgba(226, 180, 90, 0.42)" },
        horzLine: { color: "rgba(226, 180, 90, 0.42)" },
      },
      rightPriceScale: {
        borderColor: "rgba(236, 224, 196, 0.09)",
        autoScale: true,
      },
      timeScale: {
        borderColor: "rgba(236, 224, 196, 0.09)",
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
      upColor: "#57c793",
      downColor: "#e8686e",
      borderUpColor: "#57c793",
      borderDownColor: "#e8686e",
      wickUpColor: "#57c793",
      wickDownColor: "#e8686e",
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

    const ema9 = chart.addLineSeries({ color: "#e2b45a", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    const ema21 = chart.addLineSeries({ color: "#7ba7d9", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    const ema50 = chart.addLineSeries({ color: "#a58fe0", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    const ema200 = chart.addLineSeries({ color: "#c98b5b", lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
    const vwapLine = chart.addLineSeries({
      color: "#b8a6ea",
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbUpper = chart.addLineSeries({ color: "rgba(123,167,217,0.5)", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    const bbMid = chart.addLineSeries({ color: "rgba(123,167,217,0.3)", lineWidth: 1, lineStyle: LineStyle.Dotted, priceLineVisible: false, lastValueVisible: false });
    const bbLower = chart.addLineSeries({ color: "rgba(123,167,217,0.5)", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      setSvgTick((t) => t + 1);
      if (range && subChartRef.current) {
        try {
          subChartRef.current.timeScale().setVisibleLogicalRange(range);
        } catch {}
      }
      if (range && range.from < 60 && hasMoreRef.current && !loadingRef.current && loadMoreCbRef.current) {
        loadMoreCbRef.current();
      }
    });

    zonesPrimitiveRef.current.setOnDraw(syncOverlay);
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
  }, [mode, showSubPane, syncOverlay]);

  // Sub-pane initialization (RSI / MACD / ATR)
  useEffect(() => {
    if (mode !== "engine" || !showSubPane || !subContainerRef.current || cleanCandles.length === 0) {
      if (subChartRef.current) {
        subChartRef.current.remove();
        subChartRef.current = null;
      }
      return;
    }

    const sub = createChart(subContainerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: "#0c0e13" },
        textColor: "#9a9283",
      },
      grid: {
        vertLines: { color: "rgba(236, 224, 196, 0.04)" },
        horzLines: { color: "rgba(236, 224, 196, 0.04)" },
      },
      rightPriceScale: { borderColor: "rgba(236, 224, 196, 0.09)" },
      timeScale: { borderColor: "rgba(236, 224, 196, 0.09)", timeVisible: true, visible: false },
      height: 115,
    });

    if (indicators.rsi.enabled) {
      const rsiSeries = sub.addLineSeries({ color: "#e2b45a", lineWidth: 1, title: `RSI(${indicators.rsi.period})` });
      rsiSeries.setData(computeRsiSeries(cleanCandles, indicators.rsi.period) as any);
      rsiSeries.createPriceLine({ price: 70, color: "rgba(232,104,110,0.45)", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
      rsiSeries.createPriceLine({ price: 30, color: "rgba(87,199,147,0.45)", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
    } else if (indicators.macd.enabled) {
      const macdData = computeMacdSeries(cleanCandles, indicators.macd.fast, indicators.macd.slow, indicators.macd.signal);
      const hist = sub.addHistogramSeries({});
      const mLine = sub.addLineSeries({ color: "#7ba7d9", lineWidth: 1, title: "MACD" });
      const sLine = sub.addLineSeries({ color: "#c98b5b", lineWidth: 1, title: "Sig" });
      hist.setData(macdData.histogram as any);
      mLine.setData(macdData.macdLine as any);
      sLine.setData(macdData.signalLine as any);
    } else if (indicators.atr.enabled) {
      const atrSeries = sub.addLineSeries({ color: "#7ba7d9", lineWidth: 1, title: `ATR(${indicators.atr.period})` });
      atrSeries.setData(computeAtrSeries(cleanCandles, indicators.atr.period) as any);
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
  }, [mode, showSubPane, cleanCandles, indicators.rsi, indicators.macd, indicators.atr]);

  const barMapper = useMemo(
    () => createBarTimeMapper(cleanCandles, TIMEFRAME_SECONDS[timeframe] || 300),
    [cleanCandles, timeframe]
  );

  const autoAnalysis = useMemo(
    () => (mode === "engine" ? runGoldAutoAnalysis(cleanCandles, timeframe) : null),
    [cleanCandles, timeframe, mode]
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
            color: c.close >= c.open ? "rgba(87,199,147,0.28)" : "rgba(232,104,110,0.28)",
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
            fillColor: "rgba(87, 199, 147, 0.07)",
            borderColor: "rgba(87, 199, 147, 0.32)",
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
            fillColor: "rgba(232, 104, 110, 0.07)",
            borderColor: "rgba(232, 104, 110, 0.32)",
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
              color: s.side === "BUY" ? "#57c793" : "#e8686e",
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
          color: pos.side === "BUY" ? "#57c793" : "#e8686e",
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
            color: "#e8686e",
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
            color: "#57c793",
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
          color: isBuy ? "#74d6a8" : "#f08186",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `Preview ${orderPreview.side} (1:${orderPreview.rr.toFixed(2)}R)`,
        }),
        candleSeriesRef.current.createPriceLine({
          price: orderPreview.slPrice,
          color: "#e8686e",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `Preview SL -$${Math.abs(orderPreview.riskUsd).toFixed(2)}`,
        }),
        candleSeriesRef.current.createPriceLine({
          price: orderPreview.tpPrice,
          color: "#57c793",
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

  // ---------- Drawing & overlay helpers ----------
  const mapperRef = useRef<BarTimeMapper>(barMapper);
  mapperRef.current = barMapper;

  const toCoords = useCallback((pt: DrawingPoint) => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series) return null;
    const logical = mapperRef.current.timeToLogical(pt.time);
    const xRaw = chart.timeScale().logicalToCoordinate(logical as any) as unknown as number | null;
    const y = series.priceToCoordinate(pt.price);
    if (xRaw === null || y === null || !Number.isFinite(xRaw) || !Number.isFinite(y)) return null;
    return { x: xRaw, y };
  }, []);

  const getPointer = (e: { clientX: number; clientY: number }) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const screenToData = useCallback((x: number, y: number, snapTime = true) => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series) return null;
    const logicalRaw = chart.timeScale().coordinateToLogical(x) as unknown as number;
    const priceRaw = series.coordinateToPrice(y);
    if (
      logicalRaw === null ||
      priceRaw === null ||
      !Number.isFinite(logicalRaw) ||
      !Number.isFinite(priceRaw)
    ) {
      return null;
    }
    const logical = snapTime ? Math.round(logicalRaw) : logicalRaw;
    return { time: mapperRef.current.logicalToTime(logical), price: roundPrice(priceRaw), logical };
  }, []);

  const createDrawing = useCallback(
    (type: Exclude<DrawingToolType, "cursor">, points: DrawingPoint[], text?: string) => {
      const drawing: ChartDrawing = {
        id: `d_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        type,
        points,
        color: DRAWING_COLORS[type],
        ...(text ? { text } : {}),
      };
      const next = [...drawingsRef.current, drawing];
      drawingsRef.current = next;
      persistDrawings(next);
      setSelectedDrawingId(drawing.id);
      return drawing;
    },
    [persistDrawings]
  );

  const beginDrawingDrag = (
    e: React.PointerEvent<SVGElement>,
    drawing: ChartDrawing,
    mode: DrawingDragMode
  ) => {
    if (activeTool !== "cursor") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series || drawing.locked) return;
    const { x: startX, y: startY } = getPointer(e);
    const startLogicalRaw = chart.timeScale().coordinateToLogical(startX) as unknown as number;
    const startPriceRaw = series.coordinateToPrice(startY);
    if (
      startLogicalRaw === null ||
      startPriceRaw === null ||
      !Number.isFinite(startLogicalRaw) ||
      !Number.isFinite(startPriceRaw)
    ) {
      return;
    }
    const drag: DrawingDragState = {
      id: drawing.id,
      mode,
      startX,
      startY,
      startLogical: startLogicalRaw,
      startPrice: startPriceRaw,
      origin: { ...drawing, points: drawing.points.map((p) => ({ ...p })) },
      moved: false,
    };
    drawingDragRef.current = drag;
    setSelectedDrawingId(drawing.id);
    setDraggingDrawingId(drawing.id);
    chart.applyOptions({ handleScroll: false, handleScale: false });

    const onMove = (ev: PointerEvent) => {
      const active = drawingDragRef.current;
      const ch = chartRef.current;
      const se = candleSeriesRef.current;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!active || !ch || !se || !rect) return;
      const x = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
      if (!active.moved) {
        if (Math.hypot(x - active.startX, y - active.startY) < 2) return;
        active.moved = true;
      }
      const logicalNow = ch.timeScale().coordinateToLogical(x) as unknown as number;
      const priceNow = se.coordinateToPrice(y);
      if (
        logicalNow === null ||
        priceNow === null ||
        !Number.isFinite(logicalNow) ||
        !Number.isFinite(priceNow)
      ) {
        return;
      }
      const mapper = mapperRef.current;
      const origin = active.origin;
      let nextDrawing: ChartDrawing | null = null;

      if (active.mode === "move") {
        nextDrawing = translateDrawing(origin, logicalNow - active.startLogical, priceNow - active.startPrice, mapper);
      } else if (active.mode === "p1" || active.mode === "p2") {
        const idx = active.mode === "p1" ? 0 : 1;
        if (!origin.points[idx]) return;
        const target = screenToData(x, y, true);
        if (!target) return;
        const pts = origin.points.map((p) => ({ ...p }));
        pts[idx] = { time: target.time, price: target.price };
        nextDrawing = { ...origin, points: pts };
      } else {
        // Rectangle corner resize: the pointer corner moves, the opposite corner stays fixed.
        const target = screenToData(x, y, true);
        const a = origin.points[0];
        const b = origin.points[1];
        if (!target || !a || !b) return;
        const aLog = mapper.timeToLogical(a.time);
        const bLog = mapper.timeToLogical(b.time);
        const leftLog = Math.min(aLog, bLog);
        const rightLog = Math.max(aLog, bLog);
        const topPrice = Math.max(a.price, b.price);
        const bottomPrice = Math.min(a.price, b.price);
        const isWest = active.mode === "rect-nw" || active.mode === "rect-sw";
        const isNorth = active.mode === "rect-nw" || active.mode === "rect-ne";
        const fixedTime = mapper.logicalToTime(isWest ? rightLog : leftLog);
        const fixedPrice = isNorth ? bottomPrice : topPrice;
        nextDrawing = {
          ...origin,
          points: [
            { time: target.time, price: target.price },
            { time: fixedTime, price: roundPrice(fixedPrice) },
          ],
        };
      }

      if (!nextDrawing) return;
      active.latest = nextDrawing;
      const nextList = drawingsRef.current.map((item) =>
        item.id === nextDrawing!.id ? nextDrawing! : item
      );
      drawingsRef.current = nextList;
      setDrawings(nextList);
    };

    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      const active = drawingDragRef.current;
      drawingDragRef.current = null;
      setDraggingDrawingId(null);
      chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
      if (!active) return;
      if (commit) {
        if (active.moved && active.latest) {
          const finalDrawing = active.latest;
          const nextList = drawingsRef.current.map((item) =>
            item.id === active.id ? finalDrawing : item
          );
          drawingsRef.current = nextList;
          persistDrawings(nextList);
        }
      } else {
        const nextList = drawingsRef.current.map((item) =>
          item.id === active.id ? active.origin : item
        );
        drawingsRef.current = nextList;
        persistDrawings(nextList);
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    const onKeyDown = (kev: KeyboardEvent) => {
      if (kev.key === "Escape") {
        kev.stopPropagation();
        finish(false);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown);
  };

  const handleOverlayClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeTool === "cursor" || !chartRef.current || !candleSeriesRef.current || !containerRef.current) return;
    const { x, y } = getPointer(e);
    const target = screenToData(x, y, true);
    if (!target) return;
    const point: DrawingPoint = { time: target.time, price: target.price };

    if (activeTool === "hline") {
      createDrawing("hline", [point]);
      setActiveTool("cursor");
      setPendingPoint(null);
      setPointerPos(null);
      return;
    }

    if (activeTool === "text") {
      const label = window.prompt("Enter chart note:");
      if (label && label.trim()) createDrawing("text", [point], label.trim());
      setActiveTool("cursor");
      setPointerPos(null);
      return;
    }

    if (!pendingPoint) {
      setPendingPoint(point);
    } else {
      createDrawing(activeTool, [pendingPoint, point]);
      setPendingPoint(null);
      setActiveTool("cursor");
      setPointerPos(null);
    }
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeTool === "cursor") return;
    setPointerPos(getPointer(e));
  };

  const handleOverlayContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeTool === "cursor" && !pendingPoint) return;
    e.preventDefault();
    setPendingPoint(null);
    setActiveTool("cursor");
    setPointerPos(null);
  };

  const toggleAutoAnalysis = () => {
    setAutoAnalysisOn((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AUTO_ANALYSIS_KEY, next ? "1" : "0");
      } catch {}
      return next;
    });
  };

  // Delete selected drawing / cancel with the keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      if (drawingDragRef.current) return;
      if (e.key === "Escape") {
        if (pendingPoint) {
          setPendingPoint(null);
          setPointerPos(null);
          return;
        }
        if (activeTool !== "cursor") {
          setActiveTool("cursor");
          setPointerPos(null);
          return;
        }
        if (selectedIdRef.current) setSelectedDrawingId(null);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedIdRef.current && activeTool === "cursor") {
        e.preventDefault();
        const id = selectedIdRef.current;
        setSelectedDrawingId(null);
        const nextList = drawingsRef.current.filter((d) => d.id !== id);
        drawingsRef.current = nextList;
        persistDrawings(nextList);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTool, pendingPoint, persistDrawings]);

  const drawingEventProps = (d: ChartDrawing, cursor: string): React.SVGProps<SVGGElement> => {
    const interactive = activeTool === "cursor" && !d.locked;
    return {
      style: {
        pointerEvents: interactive ? "auto" : "none",
        cursor: interactive ? (draggingDrawingId === d.id ? "grabbing" : cursor) : "default",
      },
      onPointerDown: (e) => beginDrawingDrag(e, d, "move"),
      onPointerEnter: () => setHoverDrawingId(d.id),
      onPointerLeave: () => setHoverDrawingId((prev) => (prev === d.id ? null : prev)),
    };
  };

  const renderHandles = (
    d: ChartDrawing,
    handles: Array<{ x: number; y: number; mode: DrawingDragMode; cursor?: string }>
  ) => {
    if (activeTool !== "cursor" || d.locked) return null;
    if (selectedDrawingId !== d.id && hoverDrawingId !== d.id) return null;
    return handles.map((h, idx) => (
      <circle
        key={`h_${d.id}_${h.mode}_${idx}`}
        cx={h.x}
        cy={h.y}
        r={selectedDrawingId === d.id ? 4.8 : 4}
        fill="#0b0d11"
        stroke={d.color}
        strokeWidth={2}
        style={{ pointerEvents: "auto", cursor: h.cursor || "grab" }}
        onPointerDown={(e) => beginDrawingDrag(e, d, h.mode)}
      />
    ));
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
    <div className="relative w-full rounded-b-xl overflow-hidden flex flex-col">
      {/* Compact Drawing Tools Strip */}
      <div className="gp-toolbar px-3 py-1.5 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: "cursor", label: "Pan / Zoom", title: "Select and drag drawings, pan and zoom the chart", icon: MousePointer },
            { id: "hline", label: "H-Line", title: "Click chart to place horizontal price line", icon: Minus },
            { id: "trend", label: "Trend", title: "Click 2 points to draw a trend line", icon: TrendingUp },
            { id: "rect", label: "Box", title: "Click 2 corners to draw a box", icon: Square },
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
                  setPointerPos(null);
                  setSelectedDrawingId(null);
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
          {activeTool !== "cursor" && (
            <span className="text-[11px] font-mono text-amber-300 ml-2 hidden md:inline">
              {pendingPoint
                ? "Click the 2nd point. Esc or right-click cancels."
                : activeTool === "text"
                ? "Click the chart to place a note."
                : activeTool === "hline"
                ? "Click the chart to place a horizontal line."
                : "Click the chart to place the 1st point."}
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
          <button
            type="button"
            onClick={toggleAutoAnalysis}
            title="Show or hide automatic market analysis (support, resistance, trend lines, patterns, direction)"
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1.5 border transition-colors ${
              autoAnalysisOn
                ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                : "bg-slate-800/70 border-slate-700/70 text-slate-300 hover:text-white"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Auto Analysis</span>
          </button>
          {selectedDrawingId && activeTool === "cursor" && (
            <button
              type="button"
              onClick={() => {
                const id = selectedDrawingId;
                setSelectedDrawingId(null);
                const nextList = drawingsRef.current.filter((d) => d.id !== id);
                drawingsRef.current = nextList;
                persistDrawings(nextList);
              }}
              className="p-1.5 rounded-md text-slate-300 hover:text-rose-400 hover:bg-slate-800"
              title="Delete selected drawing (Delete)"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          {drawings.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  const nextList = drawingsRef.current.slice(0, -1);
                  drawingsRef.current = nextList;
                  setSelectedDrawingId(null);
                  persistDrawings(nextList);
                }}
                className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800"
                title="Undo last drawing"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedDrawingId(null);
                  drawingsRef.current = [];
                  persistDrawings([]);
                }}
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
          onPointerMove={handleOverlayPointerMove}
          onPointerLeave={() => {
            if (activeTool !== "cursor") setPointerPos(null);
          }}
          onContextMenu={handleOverlayContextMenu}
          style={{ pointerEvents: activeTool === "cursor" ? "none" : "auto" }}
          className={`absolute inset-0 w-full h-full z-10 ${activeTool === "cursor" ? "" : "cursor-crosshair"}`}
        >
          {/* ==== Automatic analysis layer (view only) ==== */}
          {autoAnalysisOn && autoAnalysis?.ready && (
            <g pointerEvents="none">
              {autoAnalysis.levels.map((lvl) => {
                const y = candleSeriesRef.current?.priceToCoordinate(lvl.price);
                if (y === null || y === undefined || !Number.isFinite(y)) return null;
                const isRes = lvl.kind === "resistance";
                const color = isRes ? "#e8686e" : "#57c793";
                const tag = `${isRes ? "Resistance" : "Support"} $${lvl.price.toFixed(2)} (${lvl.touches})`;
                return (
                  <g key={`auto_${lvl.kind}_${lvl.price}`}>
                    <line x1={0} y1={y} x2="100%" y2={y} stroke={color} strokeWidth={1.15} strokeDasharray="2 4" strokeOpacity={0.8} />
                    <rect x={8} y={y - 16} width={tag.length * 5.6 + 10} height={13.5} rx={3} fill="rgba(11,13,17,0.82)" stroke={color} strokeOpacity={0.35} strokeWidth={0.6} />
                    <text x={13} y={y - 6} fill={color} fontSize={9} fontWeight={600} fontFamily="JetBrains Mono, monospace">
                      {tag}
                    </text>
                  </g>
                );
              })}

              {autoAnalysis.trendlines.map((tl) => {
                const c1 = toCoords(tl.points[0]);
                const c2 = toCoords(tl.points[1]);
                if (!c1 || !c2) return null;
                return (
                  <g key={tl.id}>
                    <line x1={c1.x} y1={c1.y} x2={c2.x} y2={c2.y} stroke={tl.color} strokeWidth={1.5} strokeOpacity={0.9} strokeDasharray="9 4" />
                    <text x={c1.x + 6} y={c1.y - 5} fill={tl.color} fontSize={9} fontWeight={600} fontFamily="JetBrains Mono, monospace">
                      {tl.label}
                    </text>
                  </g>
                );
              })}

              {autoAnalysis.patterns.map((p, pi) => {
                const pts = p.outline
                  .map((pt) => toCoords(pt))
                  .filter(Boolean) as Array<{ x: number; y: number }>;
                const color = p.bias === "bullish" ? "#57c793" : p.bias === "bearish" ? "#e8686e" : "#e2b45a";
                const neckA = p.neckline ? toCoords({ time: p.neckline.fromTime, price: p.neckline.price }) : null;
                const neckB = p.neckline ? toCoords({ time: p.neckline.toTime, price: p.neckline.price }) : null;
                const labelAt = pts.length ? pts[pts.length - 1] : neckB;
                return (
                  <g key={`pattern_${pi}`}>
                    {pts.length >= 2 && (
                      <polyline
                        points={pts.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" ")}
                        fill="none"
                        stroke={color}
                        strokeWidth={1.1}
                        strokeOpacity={0.5}
                        strokeDasharray="1 4"
                        strokeLinejoin="round"
                      />
                    )}
                    {pts.map((pt, idx) => (
                      <circle key={idx} cx={pt.x} cy={pt.y} r={2.2} fill={color} fillOpacity={0.7} />
                    ))}
                    {neckA && neckB && (
                      <line x1={neckA.x} y1={neckA.y} x2={neckB.x} y2={neckB.y} stroke={color} strokeWidth={1.25} strokeDasharray="6 4" strokeOpacity={0.85} />
                    )}
                    {labelAt && (
                      <text x={labelAt.x + 8} y={labelAt.y - 7} fill={color} fontSize={9.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">
                        {p.name} ({p.bias})
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          )}

          {/* ==== Manual drawings: select, drag, resize ==== */}
          {drawings.map((d) => {
            const selected = selectedDrawingId === d.id;
            const hovered = hoverDrawingId === d.id;
            const emphasized = selected || hovered;
            const strokeW = (d.lineWidth || 1.6) + (selected ? 0.4 : 0);
            const color = d.color;

            if (d.type === "hline" && d.points[0]) {
              const y = candleSeriesRef.current?.priceToCoordinate(d.points[0].price);
              if (y === null || y === undefined || !Number.isFinite(y)) return null;
              const label = `$${d.points[0].price.toFixed(2)}`;
              return (
                <g key={d.id} {...drawingEventProps(d, "ns-resize")}>
                  {emphasized && <line x1={0} y1={y} x2="100%" y2={y} stroke={color} strokeOpacity={0.18} strokeWidth={7} />}
                  <line x1={0} y1={y} x2="100%" y2={y} stroke={color} strokeWidth={strokeW} strokeDasharray={selected ? undefined : "5 3"} />
                  <line x1={0} y1={y} x2="100%" y2={y} stroke="transparent" strokeWidth={16} pointerEvents="stroke" />
                  <rect x={8} y={y - 16} width={label.length * 6 + 14} height={14} rx={3} fill="rgba(11,13,17,0.88)" stroke={color} strokeOpacity={emphasized ? 0.7 : 0.35} strokeWidth={0.7} />
                  <text x={14} y={y - 5.5} fill={color} fontSize={9.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">
                    {label}
                  </text>
                  {selected && <circle cx={12} cy={y} r={3.6} fill="#0b0d11" stroke={color} strokeWidth={1.8} pointerEvents="none" />}
                </g>
              );
            }

            if (d.type === "text" && d.points[0]) {
              const c = toCoords(d.points[0]);
              if (!c) return null;
              const w = Math.max(30, (d.text || "").length * 6.8 + 14);
              return (
                <g key={d.id} {...drawingEventProps(d, "move")}>
                  <rect
                    x={c.x - 5}
                    y={c.y - 13}
                    width={w}
                    height={19}
                    rx={4}
                    fill={selected ? "rgba(226,180,90,0.10)" : "rgba(11,13,17,0.55)"}
                    stroke={color}
                    strokeOpacity={emphasized ? 0.65 : 0.22}
                    strokeWidth={0.8}
                    pointerEvents="all"
                  />
                  <text x={c.x + 2} y={c.y} fill={color} fontSize={11.5} fontWeight={700} fontFamily="Manrope, sans-serif" pointerEvents="none">
                    {d.text}
                  </text>
                </g>
              );
            }

            if (d.points.length < 2) return null;
            const p1 = toCoords(d.points[0]);
            const p2 = toCoords(d.points[1]);
            if (!p1 || !p2) return null;

            if (d.type === "trend") {
              return (
                <g key={d.id} {...drawingEventProps(d, "move")}>
                  {emphasized && <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={color} strokeOpacity={0.2} strokeWidth={strokeW + 6} strokeLinecap="round" />}
                  <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={color} strokeWidth={strokeW} strokeLinecap="round" />
                  <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="transparent" strokeWidth={16} strokeLinecap="round" pointerEvents="stroke" />
                  {renderHandles(d, [
                    { x: p1.x, y: p1.y, mode: "p1" },
                    { x: p2.x, y: p2.y, mode: "p2" },
                  ])}
                </g>
              );
            }

            if (d.type === "rect") {
              const x = Math.min(p1.x, p2.x);
              const y = Math.min(p1.y, p2.y);
              const w = Math.max(2, Math.abs(p2.x - p1.x));
              const h = Math.max(2, Math.abs(p2.y - p1.y));
              const corners: Array<{ x: number; y: number; mode: DrawingDragMode; cursor: string }> = [
                { x, y, mode: "rect-nw", cursor: "nwse-resize" },
                { x: x + w, y, mode: "rect-ne", cursor: "nesw-resize" },
                { x: x + w, y: y + h, mode: "rect-se", cursor: "nwse-resize" },
                { x, y: y + h, mode: "rect-sw", cursor: "nesw-resize" },
              ];
              return (
                <g key={d.id} {...drawingEventProps(d, "move")}>
                  <rect x={x} y={y} width={w} height={h} fill="rgba(165, 143, 224, 0.12)" stroke={color} strokeWidth={strokeW} strokeOpacity={emphasized ? 1 : 0.85} />
                  <rect x={x} y={y} width={w} height={h} fill="transparent" pointerEvents="all" />
                  {renderHandles(d, corners)}
                </g>
              );
            }

            if (d.type === "fib") {
              const priceA = d.points[0].price;
              const priceB = d.points[1].price;
              const leftX = Math.min(p1.x, p2.x);
              const rightX = Math.max(p1.x, p2.x);
              const series = candleSeriesRef.current;
              const levelYs: Array<number | null> = FIB_RATIOS.map((r) => {
                const p = series?.priceToCoordinate(priceA + (priceB - priceA) * r) as unknown as
                  | number
                  | null
                  | undefined;
                return p === null || p === undefined || !Number.isFinite(p) ? null : p;
              });
              const validYs = levelYs.filter((v): v is number => v !== null);
              const boxTop = validYs.length ? Math.min(...validYs) - 5 : Math.min(p1.y, p2.y) - 5;
              const boxBottom = validYs.length ? Math.max(...validYs) + 5 : Math.max(p1.y, p2.y) + 5;
              return (
                <g key={d.id} {...drawingEventProps(d, "move")}>
                  {FIB_RATIOS.map((r, idx) => {
                    const ly = levelYs[idx];
                    if (ly === null) return null;
                    return (
                      <line
                        key={`lvl_${r}`}
                        x1={leftX}
                        y1={ly}
                        x2={rightX}
                        y2={ly}
                        stroke={color}
                        strokeWidth={r === 0 || r === 1 ? strokeW : 1}
                        strokeOpacity={r === 0.618 || r === 0.5 ? 0.95 : 0.65}
                        pointerEvents="none"
                      />
                    );
                  })}
                  <rect
                    x={leftX}
                    y={boxTop}
                    width={Math.max(4, rightX - leftX)}
                    height={Math.max(4, boxBottom - boxTop)}
                    fill="transparent"
                    pointerEvents="all"
                  />
                  {FIB_RATIOS.map((r, idx) => {
                    const ly = levelYs[idx];
                    if (ly === null) return null;
                    const lvlPrice = priceA + (priceB - priceA) * r;
                    return (
                      <text key={`txt_${r}`} x={rightX - 6} y={ly - 3} textAnchor="end" fill={color} fontSize={9} fontFamily="JetBrains Mono, monospace" pointerEvents="none">
                        {r} ($${lvlPrice.toFixed(2)})
                      </text>
                    );
                  })}
                  {renderHandles(d, [
                    { x: p1.x, y: p1.y, mode: "p1" },
                    { x: p2.x, y: p2.y, mode: "p2" },
                  ])}
                </g>
              );
            }

            return null;
          })}

          {/* ==== Live preview while placing a new drawing ==== */}
          {activeTool !== "cursor" && pointerPos && (
            <g pointerEvents="none">
              {activeTool === "hline" && (() => {
                const pr = candleSeriesRef.current?.coordinateToPrice(pointerPos.y);
                if (pr === null || pr === undefined) return null;
                return (
                  <>
                    <line x1={0} y1={pointerPos.y} x2="100%" y2={pointerPos.y} stroke={DRAWING_COLORS.hline} strokeWidth={1.2} strokeDasharray="4 4" strokeOpacity={0.85} />
                    <text x={10} y={pointerPos.y - 5} fill={DRAWING_COLORS.hline} fontSize={9.5} fontFamily="JetBrains Mono, monospace">
                      $${pr.toFixed(2)}
                    </text>
                  </>
                );
              })()}
              {(activeTool === "trend" || activeTool === "rect" || activeTool === "fib") && pendingPoint && (() => {
                const a = toCoords(pendingPoint);
                if (!a) return null;
                const b = pointerPos;
                const col = DRAWING_COLORS[activeTool];
                if (activeTool === "trend") {
                  return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={col} strokeWidth={1.4} strokeDasharray="4 4" />;
                }
                if (activeTool === "rect") {
                  const x = Math.min(a.x, b.x);
                  const y = Math.min(a.y, b.y);
                  return (
                    <rect
                      x={x}
                      y={y}
                      width={Math.max(2, Math.abs(b.x - a.x))}
                      height={Math.max(2, Math.abs(b.y - a.y))}
                      fill="rgba(165, 143, 224, 0.1)"
                      stroke={col}
                      strokeWidth={1.2}
                      strokeDasharray="4 3"
                    />
                  );
                }
                const target = screenToData(b.x, b.y, true);
                if (!target) {
                  return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={col} strokeWidth={1.2} strokeDasharray="4 4" />;
                }
                return (
                  <>
                    {FIB_RATIOS.map((r) => {
                      const lvlPrice = pendingPoint.price + (target.price - pendingPoint.price) * r;
                      const ly = candleSeriesRef.current?.priceToCoordinate(lvlPrice);
                      if (ly === null || ly === undefined) return null;
                      return (
                        <g key={r}>
                          <line x1={Math.min(a.x, b.x)} y1={ly} x2={Math.max(a.x, b.x)} y2={ly} stroke={col} strokeWidth={1} strokeOpacity={0.6} strokeDasharray="3 3" />
                          <text x={Math.max(a.x, b.x) - 4} y={ly - 3} textAnchor="end" fill={col} fontSize={9} fontFamily="JetBrains Mono, monospace">
                            {r}
                          </text>
                        </g>
                      );
                    })}
                  </>
                );
              })()}
              {(activeTool === "hline" || activeTool === "text") && (
                <circle cx={pointerPos.x} cy={pointerPos.y} r={3} fill={DRAWING_COLORS[activeTool]} />
              )}
            </g>
          )}
        </svg>

        {/* Auto Analysis summary card */}
        {autoAnalysisOn && autoAnalysis?.ready && (
          <div
            className="gp-menu-panel absolute top-2 right-[78px] z-30 w-[238px] max-w-[calc(100%-6rem)] !p-0 overflow-hidden"
            style={{ background: "rgba(13, 15, 20, 0.9)", backdropFilter: "blur(8px)" }}
          >
            <button
              type="button"
              onClick={() => setAnalysisCollapsed((v) => !v)}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left"
              title={analysisCollapsed ? "Show analysis details" : "Hide analysis details"}
            >
              <span className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                <Sparkles className="w-3 h-3 text-amber-400" />
                <span>Auto analysis</span>
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border whitespace-nowrap ${
                  autoAnalysis.direction === "UP"
                    ? "text-emerald-300 border-emerald-500/35 bg-emerald-500/10"
                    : autoAnalysis.direction === "DOWN"
                    ? "text-rose-300 border-rose-500/35 bg-rose-500/10"
                    : "text-amber-300 border-amber-500/35 bg-amber-500/10"
                }`}
              >
                {autoAnalysis.direction === "UP" ? "▲ " : autoAnalysis.direction === "DOWN" ? "▼ " : "◆ "}
                {autoAnalysis.biasLabel} {autoAnalysis.confidence}%
              </span>
              {analysisCollapsed ? <ChevronDown className="w-3.5 h-3.5 text-slate-400" /> : <ChevronUp className="w-3.5 h-3.5 text-slate-400" />}
            </button>
            {!analysisCollapsed && (
              <div className="px-2.5 pb-2.5 pt-2 space-y-1.5 border-t border-slate-800/70 text-[10.5px] leading-snug">
                <p className="text-slate-200">{autoAnalysis.summary}</p>
                {autoAnalysis.patterns.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {autoAnalysis.patterns.map((p, i) => (
                      <span
                        key={`${p.name}_${i}`}
                        className={`px-1.5 py-0.5 rounded font-mono text-[9.5px] border ${
                          p.bias === "bullish"
                            ? "text-emerald-300 border-emerald-500/30 bg-emerald-500/10"
                            : p.bias === "bearish"
                            ? "text-rose-300 border-rose-500/30 bg-rose-500/10"
                            : "text-amber-300 border-amber-500/30 bg-amber-500/10"
                        }`}
                      >
                        {p.name} ({p.bias})
                      </span>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-1 font-mono text-[9.5px]">
                  <div className="rounded-md bg-slate-950/60 border border-slate-800 px-1.5 py-1">
                    <div className="text-slate-500">Support</div>
                    <div className="text-emerald-300">
                      {autoAnalysis.nearestSupport !== undefined ? `$${autoAnalysis.nearestSupport.toFixed(2)}` : "--"}
                    </div>
                  </div>
                  <div className="rounded-md bg-slate-950/60 border border-slate-800 px-1.5 py-1">
                    <div className="text-slate-500">Resistance</div>
                    <div className="text-rose-300">
                      {autoAnalysis.nearestResistance !== undefined ? `$${autoAnalysis.nearestResistance.toFixed(2)}` : "--"}
                    </div>
                  </div>
                </div>
                {autoAnalysis.reasons.length > 0 && (
                  <ul className="space-y-0.5">
                    {autoAnalysis.reasons.slice(0, 3).map((r, i) => (
                      <li key={i} className="flex gap-1 text-slate-400 text-[10px]">
                        <span className={r.weight >= 0 ? "text-emerald-400" : "text-rose-400"}>
                          {r.weight > 0 ? "+" : r.weight < 0 ? "−" : "•"}
                        </span>
                        <span>{r.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {autoAnalysis.invalidation !== undefined && (
                  <div className="text-[9.5px] font-mono text-slate-500">
                    Watch level: <span className="text-slate-300">$${autoAnalysis.invalidation.toFixed(2)}</span>
                  </div>
                )}
                <p className="text-[9px] text-slate-500">Analysis only. It does not place orders.</p>
              </div>
            )}
          </div>
        )}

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
