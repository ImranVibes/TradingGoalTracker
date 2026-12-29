"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, Radio, Layers, Eye, EyeOff, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import type { GoldCandle } from "@/lib/ctrader";
import { computeAtrSeries } from "@/lib/goldIndicators";
import { runGoldSuperAnalysis } from "@/lib/goldProAnalysis";
import {
  analyzeLiquidity,
  analyzeSmc,
  buildMtfMatrix,
  type MtfTimeframeInput,
} from "@/lib/goldLiquiditySMC";
import {
  computeFixedRangeProfile,
  type ExtendedVolumeProfile,
} from "@/lib/goldVolumeProfile";
import {
  analyzeDelta,
  analyzeDepth,
  computeFootprint,
  computeOrderFlowWave,
  detectLargeTrades,
  detectPotentialIcebergs,
  type DeltaRead,
  type DepthRead,
  type FootprintRead,
  type IcebergEvent,
  type LargeTradeRead,
  type OrderFlowWaveRead,
} from "@/lib/goldOrderFlowEngine";
import {
  computeBasisUsd,
  createBinanceOrderFlowAdapter,
  type OrderFlowFeedStatus,
} from "@/lib/goldOrderFlowFeed";
import { buildAnalystVerdict, type AnalystEventLite } from "@/lib/goldAnalystEngine";
import {
  GoldAnalysisChart,
  type AnalysisChartLayers,
  type AnalysisChartMarker,
  type AnalysisLevelLine,
  type AnalysisZoneBand,
} from "./GoldAnalysisChart";
import {
  ANALYST_CARD_DEFS,
  GoldAnalystCards,
  type AnalystCardPrefs,
} from "./GoldAnalystCards";

const ANALYST_TFS = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"] as const;
const CARD_PREFS_KEY = "gold_analyst_card_prefs_v1";
const LAYER_PREFS_KEY = "gold_analyst_layers_v1";

const DEFAULT_LAYERS: AnalysisChartLayers = {
  levels: true,
  smc: true,
  liquidity: true,
  volumeProfile: true,
  heatmap: true,
  footprint: true,
  scenarios: true,
};

function tfToBarMs(tf: string): number {
  switch (tf) {
    case "1m":
      return 60_000;
    case "3m":
      return 180_000;
    case "5m":
      return 300_000;
    case "15m":
      return 900_000;
    case "30m":
      return 1_800_000;
    case "1h":
      return 3_600_000;
    case "4h":
      return 14_400_000;
    case "1d":
      return 86_400_000;
    default:
      return 900_000;
  }
}

function snapSecToCandles(sec: number, candles: GoldCandle[]): number | null {
  if (!candles.length) return null;
  let best = candles[0].time;
  let bestDiff = Math.abs(best - sec);
  for (let i = 1; i < candles.length; i++) {
    const diff = Math.abs(candles[i].time - sec);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = candles[i].time;
    }
  }
  return best;
}

interface AnalystApiResponse {
  success: boolean;
  timeframe: string;
  candles: GoldCandle[];
  source: string;
  feedSource: string;
  feedError?: string | null;
  mtfReads: MtfTimeframeInput[];
  dailyProfile: ExtendedVolumeProfile | null;
  weeklyProfile: ExtendedVolumeProfile | null;
  sessionProfiles: {
    ASIA: ExtendedVolumeProfile | null;
    LONDON: ExtendedVolumeProfile | null;
    NEW_YORK: ExtendedVolumeProfile | null;
  };
  macro: {
    dxyPrice?: number | null;
    dxyChangePct?: number | null;
    us10yYield?: number | null;
    us10yChangePct?: number | null;
    usRealYield?: number | null;
    goldFuturesPrice?: number | null;
    macroNote?: string | null;
  } | null;
  events: AnalystEventLite[];
  generatedAt: number;
}

interface GoldMarketAnalystProps {
  initialTimeframe?: string;
  liveBid?: number;
  liveAsk?: number;
  fallbackCandles?: GoldCandle[];
}

export const GoldMarketAnalyst: React.FC<GoldMarketAnalystProps> = ({
  initialTimeframe = "15m",
  liveBid = 0,
  liveAsk = 0,
  fallbackCandles = [],
}) => {
  const initTf = ANALYST_TFS.includes(initialTimeframe as any) ? initialTimeframe : "15m";
  const [timeframe, setTimeframe] = useState<string>(initTf);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiData, setApiData] = useState<AnalystApiResponse | null>(null);
  const [profilePeriod, setProfilePeriod] = useState<"DAILY" | "SESSION" | "WEEKLY">("DAILY");
  const [sessionChoice, setSessionChoice] = useState<"AUTO" | "ASIA" | "LONDON" | "NEW_YORK">("AUTO");
  const [fixedRange, setFixedRange] = useState<{ from: number; to: number } | null>(null);
  const [tapeEnabled, setTapeEnabled] = useState(true);
  const [showCardFilter, setShowCardFilter] = useState(false);

  const [layers, setLayers] = useState<AnalysisChartLayers>(() => {
    if (typeof window === "undefined") return DEFAULT_LAYERS;
    try {
      const raw = localStorage.getItem(LAYER_PREFS_KEY);
      return raw ? { ...DEFAULT_LAYERS, ...JSON.parse(raw) } : DEFAULT_LAYERS;
    } catch {
      return DEFAULT_LAYERS;
    }
  });

  const [prefs, setPrefs] = useState<AnalystCardPrefs>(() => {
    if (typeof window === "undefined") return { collapsed: {}, hidden: {} };
    try {
      const raw = localStorage.getItem(CARD_PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          collapsed: parsed?.collapsed || {},
          hidden: parsed?.hidden || {},
        };
      }
    } catch {}
    return { collapsed: {}, hidden: {} };
  });

  useEffect(() => {
    try {
      localStorage.setItem(LAYER_PREFS_KEY, JSON.stringify(layers));
    } catch {}
  }, [layers]);

  useEffect(() => {
    try {
      localStorage.setItem(CARD_PREFS_KEY, JSON.stringify(prefs));
    } catch {}
  }, [prefs]);

  const [feedStatus, setFeedStatus] = useState<OrderFlowFeedStatus>({
    state: "IDLE",
    symbol: "XAUUSDT",
    provenance: "OHLC_PROXY",
    wsConnected: false,
    usedFallback: false,
    lastEventTs: 0,
    lastDepthTs: 0,
    lastTradeTs: 0,
    reconnects: 0,
    gapResyncs: 0,
    warmupTrades: 0,
    updates: 0,
    error: null,
  });
  const [tapePulse, setTapePulse] = useState(0);
  const adapterRef = useRef<ReturnType<typeof createBinanceOrderFlowAdapter> | null>(null);
  const dirtyRef = useRef(false);

  const fetchAnalystData = useCallback(async (tf: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/gold-portal/analyst?timeframe=${encodeURIComponent(tf)}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(`Analyst API HTTP ${res.status}`);
      }
      const json: AnalystApiResponse = await res.json();
      if (!json?.success) {
        throw new Error("Analyst API returned unsuccessful response");
      }
      setApiData(json);
    } catch (err: any) {
      setError(err?.message || "Failed to load Market Analyst data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAnalystData(timeframe);
    const poll = setInterval(() => {
      void fetchAnalystData(timeframe);
    }, 15_000);
    return () => clearInterval(poll);
  }, [timeframe, fetchAnalystData]);

  // Live Binance USD-M Futures XAUUSDT (fallback PAXGUSDT) real-time tape + depth.
  useEffect(() => {
    if (!tapeEnabled) {
      adapterRef.current?.stop();
      adapterRef.current = null;
      return;
    }
    const adapter = createBinanceOrderFlowAdapter({
      primarySymbol: "XAUUSDT",
      fallbackSymbol: "PAXGUSDT",
      maxTrades: 5000,
      maxSnapshots: 120,
    });
    adapterRef.current = adapter;
    const unsub = adapter.subscribe((ev) => {
      if (ev.type === "status" && ev.status) {
        setFeedStatus(ev.status);
      } else {
        dirtyRef.current = true;
      }
    });
    adapter.start();
    setFeedStatus(adapter.getStatus());

    const uiFlush = setInterval(() => {
      if (dirtyRef.current) {
        dirtyRef.current = false;
        setFeedStatus(adapter.getStatus());
        setTapePulse((v) => v + 1);
      }
    }, 750);

    return () => {
      clearInterval(uiFlush);
      unsub();
      adapter.stop();
      if (adapterRef.current === adapter) {
        adapterRef.current = null;
      }
    };
  }, [tapeEnabled]);

  const candles = useMemo(() => {
    if (apiData?.candles && apiData.candles.length > 0 && apiData.timeframe === timeframe) {
      return apiData.candles;
    }
    return fallbackCandles;
  }, [apiData, timeframe, fallbackCandles]);

  const lastPrice = useMemo(() => {
    if (candles.length > 0) return candles[candles.length - 1].close;
    if (liveBid > 0) return liveBid;
    return 0;
  }, [candles, liveBid]);

  const atr = useMemo(() => {
    if (candles.length < 16) return lastPrice > 0 ? Math.max(0.5, lastPrice * 0.0015) : 2;
    const series = computeAtrSeries(candles, 14);
    const val = series[series.length - 1]?.value ?? 0;
    return val > 0 ? val : Math.max(0.5, lastPrice * 0.0015);
  }, [candles, lastPrice]);

  const superAnalysis = useMemo(() => {
    if (!candles.length) return null;
    const macroIn = apiData?.macro
      ? {
          dxyPrice: apiData.macro.dxyPrice ?? null,
          dxyChangePct: apiData.macro.dxyChangePct ?? null,
          us10yYield: apiData.macro.us10yYield ?? null,
          us10yChangePct: apiData.macro.us10yChangePct ?? null,
          usRealYield: apiData.macro.usRealYield ?? null,
          goldFuturesPrice: apiData.macro.goldFuturesPrice ?? null,
          spotGoldPrice: lastPrice > 0 ? lastPrice : null,
        }
      : null;
    return runGoldSuperAnalysis(candles, timeframe, macroIn);
  }, [candles, timeframe, apiData?.macro, lastPrice]);

  const liquidity = useMemo(() => (candles.length >= 10 ? analyzeLiquidity(candles) : null), [candles]);
  const smc = useMemo(() => (candles.length >= 15 ? analyzeSmc(candles) : null), [candles]);

  const mtf = useMemo(() => {
    const reads = apiData?.mtfReads || [];
    if (!reads.length) return null;
    const freshZones = (smc?.zones || []).filter((z) => z.status === "FRESH" || z.status === "PARTIALLY_MITIGATED");
    const lastZone = freshZones.length ? freshZones[freshZones.length - 1] : null;
    const activePoi = lastZone
      ? { timeframe, low: lastZone.bottom, high: lastZone.top, kind: `${lastZone.kind} ${lastZone.direction}` }
      : null;
    return buildMtfMatrix(reads, activePoi);
  }, [apiData?.mtfReads, smc?.zones, timeframe]);

  const sessionProfile = useMemo(() => {
    const sp = apiData?.sessionProfiles;
    if (!sp) return null;
    if (sessionChoice !== "AUTO") return sp[sessionChoice] || null;
    const list = [sp.NEW_YORK, sp.LONDON, sp.ASIA].filter(Boolean) as ExtendedVolumeProfile[];
    if (!list.length) return null;
    list.sort((a, b) => b.toTime - a.toTime);
    return list[0];
  }, [apiData?.sessionProfiles, sessionChoice]);

  const fixedRangeProfile = useMemo(() => {
    if (!fixedRange || candles.length < 4) return null;
    return computeFixedRangeProfile(candles, fixedRange.from, fixedRange.to);
  }, [candles, fixedRange]);

  const tapeBundle = useMemo(() => {
    const adapter = adapterRef.current;
    const trades = adapter && tapeEnabled ? adapter.getTrades() : [];
    const currentDepth = adapter && tapeEnabled ? adapter.getDepth() : null;
    const snapshots = adapter && tapeEnabled ? adapter.getSnapshots() : [];
    const barMs = tfToBarMs(timeframe);
    const prov = feedStatus.state === "OHLC_PROXY_OFFLINE" || !tapeEnabled ? "OHLC_PROXY" : feedStatus.provenance;

    const delta: DeltaRead | null = trades.length
      ? analyzeDelta(trades, { barMs }, prov)
      : null;
    const footprint: FootprintRead | null = trades.length
      ? computeFootprint(trades, { atr, barMs, maxBars: 14 })
      : null;
    const wave: OrderFlowWaveRead | null = trades.length
      ? computeOrderFlowWave(trades, { barMs: Math.min(barMs, 60_000) })
      : null;
    const prevSnaps = snapshots.length > 1 ? snapshots.slice(0, -1) : [];
    const depth: DepthRead | null = currentDepth
      ? analyzeDepth(currentDepth, prevSnaps, trades, { atr })
      : null;
    const largeTrades: LargeTradeRead | null = trades.length ? detectLargeTrades(trades) : null;
    const icebergs: IcebergEvent[] | null =
      trades.length && snapshots.length >= 2 ? detectPotentialIcebergs(trades, snapshots) : null;

    return { delta, footprint, wave, depth, largeTrades, icebergs, pulse: tapePulse };
  }, [tapeEnabled, timeframe, atr, feedStatus.provenance, feedStatus.state, tapePulse]);

  const basisUsd = useMemo(() => {
    const mid = tapeBundle.depth?.available ? tapeBundle.depth.mid : 0;
    if (mid <= 0 || liveBid <= 0) return null;
    return computeBasisUsd(mid, liveBid, liveAsk > 0 ? liveAsk : liveBid);
  }, [tapeBundle.depth, liveBid, liveAsk]);

  const verdict = useMemo(() => {
    const provTape =
      tapeEnabled && tapeBundle.delta?.available && feedStatus.provenance === "REAL_TAPE"
        ? "REAL_TAPE"
        : "OHLC_PROXY";
    return buildAnalystVerdict({
      lastPrice,
      timeframe,
      candles,
      atr,
      superAnalysis,
      orderFlowProxy: superAnalysis?.orderFlow ?? null,
      mtf,
      liquidity,
      smc,
      dailyProfile: apiData?.dailyProfile ?? null,
      weeklyProfile: apiData?.weeklyProfile ?? null,
      sessionProfile,
      fixedRangeProfile,
      delta: tapeBundle.delta,
      footprint: tapeBundle.footprint,
      wave: tapeBundle.wave,
      candleWave: superAnalysis?.wave ?? null,
      depth: tapeBundle.depth,
      largeTrades: tapeBundle.largeTrades,
      icebergs: tapeBundle.icebergs,
      session: superAnalysis?.session ?? null,
      macro: {
        read: superAnalysis?.macro ?? null,
        events: apiData?.events || [],
      },
      provenance: {
        tape: provTape,
        wsConnected: Boolean(tapeEnabled && feedStatus.wsConnected),
        basisUsd,
        axiomBid: liveBid > 0 ? liveBid : null,
        axiomAsk: liveAsk > 0 ? liveAsk : null,
      },
    });
  }, [
    tapeEnabled,
    tapeBundle,
    feedStatus.provenance,
    feedStatus.wsConnected,
    lastPrice,
    timeframe,
    candles,
    atr,
    superAnalysis,
    mtf,
    liquidity,
    smc,
    apiData?.dailyProfile,
    apiData?.weeklyProfile,
    apiData?.events,
    sessionProfile,
    fixedRangeProfile,
    basisUsd,
    liveBid,
    liveAsk,
  ]);

  const activeProfile = useMemo(() => {
    if (fixedRangeProfile) return fixedRangeProfile;
    if (profilePeriod === "WEEKLY") return apiData?.weeklyProfile ?? null;
    if (profilePeriod === "SESSION") return sessionProfile;
    return apiData?.dailyProfile ?? null;
  }, [fixedRangeProfile, profilePeriod, apiData?.weeklyProfile, apiData?.dailyProfile, sessionProfile]);

  const chartOverlays = useMemo(() => {
    const levels: AnalysisLevelLine[] = [];
    const zones: AnalysisZoneBand[] = [];
    const markers: AnalysisChartMarker[] = [];

    if (layers.levels) {
      if (liquidity?.pdh) levels.push({ price: liquidity.pdh, label: "PDH", color: "#fb7185", style: "dashed" });
      if (liquidity?.pdl) levels.push({ price: liquidity.pdl, label: "PDL", color: "#34d399", style: "dashed" });
      if (liquidity?.pwh) levels.push({ price: liquidity.pwh, label: "PWH", color: "#f43f5e", style: "dotted" });
      if (liquidity?.pwl) levels.push({ price: liquidity.pwl, label: "PWL", color: "#10b981", style: "dotted" });
      if (verdict.keyLevels.nearestBsL) {
        levels.push({ price: verdict.keyLevels.nearestBsL, label: "BSL", color: "#f59e0b", style: "dashed" });
      }
      if (verdict.keyLevels.nearestSsL) {
        levels.push({ price: verdict.keyLevels.nearestSsL, label: "SSL", color: "#38bdf8", style: "dashed" });
      }
      if (verdict.keyLevels.equilibrium) {
        levels.push({ price: verdict.keyLevels.equilibrium, label: "EQ 50%", color: "#a78bfa", style: "dotted" });
      }
    }

    if (layers.volumeProfile && activeProfile) {
      levels.push({ price: activeProfile.poc, label: "POC", color: "#fbbf24", style: "solid" });
      levels.push({ price: activeProfile.vah, label: "VAH", color: "#38bdf8", style: "dashed" });
      levels.push({ price: activeProfile.val, label: "VAL", color: "#38bdf8", style: "dashed" });
      zones.push({
        id: "vp_va",
        top: activeProfile.vah,
        bottom: activeProfile.val,
        label: `${activeProfile.period} VA`,
        fillColor: "rgba(56, 189, 248, 0.06)",
        borderColor: "rgba(56, 189, 248, 0.45)",
      });
    }

    if (layers.scenarios) {
      const bull = verdict.bullishScenario;
      const bear = verdict.bearishScenario;
      zones.push({
        id: "scn_bull_entry",
        top: Math.max(bull.entryZone.from, bull.entryZone.to),
        bottom: Math.min(bull.entryZone.from, bull.entryZone.to),
        label: "Bull Entry",
        fillColor: "rgba(16, 185, 129, 0.12)",
        borderColor: "rgba(52, 211, 153, 0.7)",
      });
      zones.push({
        id: "scn_bear_entry",
        top: Math.max(bear.entryZone.from, bear.entryZone.to),
        bottom: Math.min(bear.entryZone.from, bear.entryZone.to),
        label: "Bear Entry",
        fillColor: "rgba(244, 63, 94, 0.12)",
        borderColor: "rgba(251, 113, 133, 0.7)",
      });
      levels.push({ price: bull.targets.tp1, label: "Bull TP1", color: "#34d399", style: "dotted" });
      levels.push({ price: bear.targets.tp1, label: "Bear TP1", color: "#fb7185", style: "dotted" });
    }

    if (layers.smc && smc) {
      const activeZones = smc.zones
        .filter((z) => z.status === "FRESH" || z.status === "PARTIALLY_MITIGATED")
        .slice(-8);
      for (const z of activeZones) {
        const bull = z.direction === "BULLISH";
        zones.push({
          id: `smc_${z.id}`,
          top: z.top,
          bottom: z.bottom,
          label: `${z.kind} ${bull ? "Bull" : "Bear"}`,
          fillColor: bull ? "rgba(34, 197, 94, 0.11)" : "rgba(239, 68, 68, 0.11)",
          borderColor: bull ? "rgba(74, 222, 128, 0.65)" : "rgba(248, 113, 113, 0.65)",
        });
      }
      for (const ev of smc.events.slice(-8)) {
        const bull = ev.direction === "BULLISH";
        markers.push({
          time: ev.time,
          position: bull ? "belowBar" : "aboveBar",
          color: bull ? "#34d399" : "#fb7185",
          shape: bull ? "arrowUp" : "arrowDown",
          text: `SMC ${ev.kind}`,
        });
      }
    }

    if (layers.liquidity && liquidity) {
      for (const sw of liquidity.sweeps.slice(-6)) {
        markers.push({
          time: sw.time,
          position: sw.side === "HIGH" ? "aboveBar" : "belowBar",
          color: sw.side === "HIGH" ? "#f59e0b" : "#38bdf8",
          shape: "circle",
          text: sw.side === "HIGH" ? "BSL Sweep" : "SSL Sweep",
        });
      }
      for (const sfp of liquidity.sfps.slice(-4)) {
        markers.push({
          time: sfp.time,
          position: sfp.bias === "BULLISH" ? "belowBar" : "aboveBar",
          color: sfp.bias === "BULLISH" ? "#34d399" : "#fb7185",
          shape: "circle",
          text: "SFP",
        });
      }
    }

    if (layers.footprint && tapeBundle.footprint?.available && candles.length > 0) {
      for (const bar of tapeBundle.footprint.bars) {
        if (bar.maxStackedBuy < 3 && bar.maxStackedSell < 3) continue;
        const barTime = snapSecToCandles(Math.floor(bar.barStart / 1000), candles);
        if (barTime === null) continue;
        if (bar.maxStackedBuy >= 3) {
          markers.push({
            time: barTime,
            position: "belowBar",
            color: "#34d399",
            shape: "arrowUp",
            text: `FP +${bar.maxStackedBuy}`,
          });
        }
        if (bar.maxStackedSell >= 3) {
          markers.push({
            time: barTime,
            position: "aboveBar",
            color: "#fb7185",
            shape: "arrowDown",
            text: `FP -${bar.maxStackedSell}`,
          });
        }
      }
    }

    const heatBands: Array<{ top: number; bottom: number; fillColor: string }> = [];
    if (layers.heatmap && tapeBundle.depth?.available) {
      const bandHalf = Math.max(0.08, Math.min(0.45, atr * 0.08));
      for (const w of tapeBundle.depth.walls.slice(0, 10)) {
        const alpha = Math.min(0.28, Math.max(0.08, w.shareOfSidePct / 100));
        heatBands.push({
          top: w.price + bandHalf,
          bottom: w.price - bandHalf,
          fillColor: w.side === "BID" ? `rgba(16, 185, 129, ${alpha.toFixed(2)})` : `rgba(244, 63, 94, ${alpha.toFixed(2)})`,
        });
      }
    }

    const profile =
      activeProfile && activeProfile.bins && activeProfile.bins.length > 0
        ? {
            poc: activeProfile.poc,
            vah: activeProfile.vah,
            val: activeProfile.val,
            bins: activeProfile.bins,
          }
        : null;

    return { levels, zones, markers, heatBands, profile };
  }, [layers, liquidity, verdict, activeProfile, smc, tapeBundle.footprint, tapeBundle.depth, candles, atr]);

  const toggleLayer = (key: keyof AnalysisChartLayers) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleCollapse = useCallback((id: string) => {
    setPrefs((prev) => ({
      ...prev,
      collapsed: { ...prev.collapsed, [id]: !prev.collapsed[id] },
    }));
  }, []);

  const toggleHidden = (id: string) => {
    setPrefs((prev) => ({
      ...prev,
      hidden: { ...prev.hidden, [id]: !prev.hidden[id] },
    }));
  };

  const setAllCollapsed = (collapsed: boolean) => {
    const next: Record<string, boolean> = {};
    for (const c of ANALYST_CARD_DEFS) next[c.id] = collapsed;
    setPrefs((prev) => ({ ...prev, collapsed: next }));
  };

  return (
    <div className="flex-1 p-3 sm:p-4 space-y-3">
      {/* Analyst Control Strip */}
      <div className="gp-panel p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-slate-900/90 border border-slate-800 rounded-lg p-0.5">
            {ANALYST_TFS.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => {
                  setFixedRange(null);
                  setTimeframe(tf);
                }}
                className={`px-2 py-1 rounded text-[11px] font-mono font-semibold transition ${
                  timeframe === tf
                    ? "bg-amber-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {tf === "1d" ? "1D" : tf}
              </button>
            ))}
          </div>

          {/* Live Order Flow Status Pill */}
          <button
            type="button"
            onClick={() => setTapeEnabled((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono transition ${
              tapeEnabled && feedStatus.wsConnected
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : tapeEnabled
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                  : "border-slate-700 bg-slate-900 text-slate-400"
            }`}
            title="Toggle live Binance USD-M Futures XAUUSDT (fallback PAXGUSDT) aggTrade + depth stream"
          >
            <Radio className={`w-3.5 h-3.5 ${tapeEnabled && feedStatus.wsConnected ? "animate-pulse" : ""}`} />
            <span>
              {!tapeEnabled
                ? "Tape Paused (OHLC Proxy)"
                : feedStatus.wsConnected
                  ? `${feedStatus.symbol} LIVE (${feedStatus.updates})`
                  : feedStatus.state}
            </span>
          </button>

          {apiData?.source && (
            <span className="text-[11px] font-mono text-slate-400">
              Chart: <strong className="text-sky-300">{apiData.source}</strong>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Volume Profile selector */}
          <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg px-1.5 py-0.5 text-[10.5px] font-mono">
            <span className="text-slate-500 mr-1">VP:</span>
            {(["DAILY", "SESSION", "WEEKLY"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setFixedRange(null);
                  setProfilePeriod(p);
                }}
                className={`px-1.5 py-0.5 rounded ${
                  !fixedRange && profilePeriod === p
                    ? "bg-sky-500/20 text-sky-300"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {p === "DAILY" ? "Daily" : p === "SESSION" ? "Session" : "Weekly"}
              </button>
            ))}
            {profilePeriod === "SESSION" && !fixedRange && (
              <select
                value={sessionChoice}
                onChange={(e) => setSessionChoice(e.target.value as any)}
                className="bg-slate-950 border border-slate-700 rounded px-1 py-0.5 text-[10px] text-slate-200 focus:outline-none"
              >
                <option value="AUTO">Latest</option>
                <option value="ASIA">Asia</option>
                <option value="LONDON">London</option>
                <option value="NEW_YORK">New York</option>
              </select>
            )}
            {fixedRange && (
              <button
                type="button"
                onClick={() => setFixedRange(null)}
                className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                title="Clear Shift+Drag fixed range profile"
              >
                Clear Fixed
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setAllCollapsed(false)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300"
            title="Expand all 11 analyst cards"
          >
            <ChevronsUpDown className="w-3.5 h-3.5" />
            <span>Expand</span>
          </button>
          <button
            type="button"
            onClick={() => setAllCollapsed(true)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300"
            title="Collapse all 11 analyst cards"
          >
            <ChevronsDownUp className="w-3.5 h-3.5" />
            <span>Collapse</span>
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowCardFilter((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300"
            >
              <Layers className="w-3.5 h-3.5 text-amber-300" />
              <span>Cards ({ANALYST_CARD_DEFS.filter((c) => !prefs.hidden[c.id]).length}/11)</span>
            </button>
            {showCardFilter && (
              <div className="absolute right-0 mt-1.5 w-64 rounded-xl border border-slate-700 bg-[#0b1220] p-2 shadow-2xl z-50 space-y-1">
                {ANALYST_CARD_DEFS.map((c) => {
                  const hidden = Boolean(prefs.hidden[c.id]);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => toggleHidden(c.id)}
                      className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded text-[11px] hover:bg-slate-800/80 text-left"
                    >
                      <span className={hidden ? "text-slate-500 line-through" : "text-slate-200"}>
                        {c.title}
                      </span>
                      {hidden ? <EyeOff className="w-3.5 h-3.5 text-slate-500" /> : <Eye className="w-3.5 h-3.5 text-emerald-400" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => void fetchAnalystData(timeframe)}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] text-amber-300"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Chart Overlay Layer Bar */}
      <div className="flex flex-wrap items-center gap-1.5 px-1">
        <span className="text-[10px] font-mono uppercase tracking-wide text-slate-500 mr-1">Chart Layers:</span>
        {(
          [
            ["levels", "Levels (PDH/PDL/BSL/SSL)"],
            ["smc", "SMC (OB/FVG/BOS/CHoCH)"],
            ["liquidity", "Liquidity Sweeps & SFP"],
            ["volumeProfile", "Volume Profile (POC/VA)"],
            ["heatmap", "Order Book Heatmap"],
            ["footprint", "Footprint Imbalances"],
            ["scenarios", "Scenario Zones"],
          ] as Array<[keyof AnalysisChartLayers, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => toggleLayer(key)}
            className={`px-2 py-0.5 rounded-md border text-[10.5px] font-mono transition ${
              layers[key]
                ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                : "border-slate-800 bg-slate-900/70 text-slate-500 hover:text-slate-300"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Analysis Chart */}
      <div className="gp-panel overflow-hidden">
        <GoldAnalysisChart
          candles={candles}
          timeframe={timeframe}
          height={500}
          layers={layers}
          levels={chartOverlays.levels}
          zones={chartOverlays.zones}
          markers={chartOverlays.markers}
          profile={chartOverlays.profile}
          heatBands={chartOverlays.heatBands}
          lastPrice={lastPrice}
          onFixedRangeSelect={(from, to) => setFixedRange({ from, to })}
        />
      </div>

      {/* 11 Institutional Analyst Cards */}
      <GoldAnalystCards
        verdict={verdict}
        delta={tapeBundle.delta}
        footprint={tapeBundle.footprint}
        wave={tapeBundle.wave}
        candleWave={superAnalysis?.wave ?? null}
        depth={tapeBundle.depth}
        largeTrades={tapeBundle.largeTrades}
        icebergs={tapeBundle.icebergs}
        liquidity={liquidity}
        smc={smc}
        dailyProfile={apiData?.dailyProfile ?? null}
        weeklyProfile={apiData?.weeklyProfile ?? null}
        sessionProfile={sessionProfile}
        fixedRangeProfile={fixedRangeProfile}
        mtf={mtf}
        macro={superAnalysis?.macro ?? null}
        macroEvents={apiData?.events || []}
        macroNote={apiData?.macro?.macroNote ?? null}
        binanceSymbol={feedStatus.symbol}
        basisUsd={basisUsd}
        prefs={prefs}
        onToggleCollapse={toggleCollapse}
      />
    </div>
  );
};
