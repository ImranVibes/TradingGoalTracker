"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Crown,
  Link2,
  LogOut,
  Power,
  ShieldAlert,
  TrendingUp,
  TrendingDown,
  Zap,
  RefreshCw,
  Sliders,
  Activity,
  History,
  Terminal,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Layers,
  Database,
  Newspaper,
  FlaskConical,
  Award,
  Calendar,
} from "lucide-react";
import { GoldLiveChart } from "@/components/gold-portal/GoldLiveChart";
import {
  DEFAULT_INDICATOR_SETTINGS,
  IndicatorSettings,
} from "@/lib/goldIndicators";
import type {
  CTraderAccountInfo,
  CTraderDeal,
  CTraderPosition,
  GoldCandle,
} from "@/lib/ctrader";
import { ALL_GOLD_STRATEGIES } from "@/lib/goldConstants";
import type {
  BotExecutionMode,
  GoldAuditEntry,
  GoldPortalConfig,
  GoldSignal,
  MtfOverview,
  SignalFrequencyMode,
} from "@/lib/goldEngine";

export default function GoldTradingPortalPage() {
  const [connected, setConnected] = useState(false);
  const [accounts, setAccounts] = useState<CTraderAccountInfo[]>([]);
  const [activeAccount, setActiveAccount] = useState<any>(null);
  const [snapshot, setSnapshot] = useState<any>(null);
  const [deals, setDeals] = useState<CTraderDeal[]>([]);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  const [config, setConfig] = useState<GoldPortalConfig | null>(null);
  const [candles, setCandles] = useState<GoldCandle[]>([]);
  const [telemetry, setTelemetry] = useState<any>(null);
  const [overview, setOverview] = useState<MtfOverview | null>(null);
  const [conflictSummary, setConflictSummary] = useState<string | null>(null);
  const [activeSignals, setActiveSignals] = useState<GoldSignal[]>([]);
  const [signalHistory, setSignalHistory] = useState<GoldSignal[]>([]);
  const [auditLog, setAuditLog] = useState<GoldAuditEntry[]>([]);

  const [chartMode, setChartMode] = useState<"engine" | "tradingview">("engine");
  const [dockTab, setDockTab] = useState<
    "positions" | "signals" | "history" | "audit" | "news" | "backtest" | "performance"
  >("positions");
  const [rightTab, setRightTab] = useState<"ticket" | "strategy" | "demo_news">("ticket");

  // Stage 4: Local Demo, News & Backtester State
  const [localDemo, setLocalDemo] = useState<any>(null);
  const [newsState, setNewsState] = useState<any>(null);
  const [newsEvents, setNewsEvents] = useState<any[]>([]);
  const [orderType, setOrderType] = useState<"MARKET" | "LIMIT" | "STOP">("MARKET");
  const [triggerPrice, setTriggerPrice] = useState<string>("");
  const [btTimeframe, setBtTimeframe] = useState<"5m" | "15m" | "1h" | "4h" | "1d">("15m");
  const [btCandlesLimit, setBtCandlesLimit] = useState<number>(4500);
  const [btLoading, setBtLoading] = useState(false);
  const [btResult, setBtResult] = useState<any>(null);
  const [btComparisons, setBtComparisons] = useState<any[]>([]);

  // Historical Chart State (5,000 - 10,000+ candles)
  const [chartCandles, setChartCandles] = useState<GoldCandle[]>([]);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [candleSource, setCandleSource] = useState<string>("Binance Futures (XAUUSDT)");
  const [jumpDate, setJumpDate] = useState<string>("");
  const [focusTimestamp, setFocusTimestamp] = useState<number | null>(null);
  const [selectedTf, setSelectedTf] = useState<"1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d">("5m");
  const [indicators, setIndicators] = useState<IndicatorSettings>(DEFAULT_INDICATOR_SETTINGS);
  const [showIndicatorsModal, setShowIndicatorsModal] = useState(false);
  const [showProvidersModal, setShowProvidersModal] = useState(false);
  const [providersList, setProvidersList] = useState<any[]>([]);

  useEffect(() => {
    try {
      const savedInd = localStorage.getItem("gold_portal_indicators_v1");
      if (savedInd) setIndicators({ ...DEFAULT_INDICATOR_SETTINGS, ...JSON.parse(savedInd) });
    } catch {}
  }, []);

  const updateIndicators = (patch: Partial<IndicatorSettings>) => {
    setIndicators((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem("gold_portal_indicators_v1", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const openProvidersModal = async () => {
    setShowProvidersModal(true);
    try {
      const r = await fetch("/api/gold-portal/providers", { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        setProvidersList(d.providers || []);
      }
    } catch {}
  };

  // Manual Order Ticket State
  const [orderLots, setOrderLots] = useState<number>(0.01);
  const [slDistance, setSlDistance] = useState<number>(3.5);
  const [tpDistance, setTpDistance] = useState<number>(6.5);
  const [orderBusy, setOrderBusy] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const showToast = useCallback((type: "ok" | "err", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 5000);
  }, []);

  const loadHistoricalCandles = useCallback(
    async (tf: string, opts?: { limit?: number; jumpDate?: string }) => {
      setLoadingHistory(true);
      try {
        const params = new URLSearchParams({
          timeframe: tf,
          limit: String(opts?.limit || 5000),
        });
        if (opts?.jumpDate) {
          params.set("jumpDate", opts.jumpDate);
        }
        const res = await fetch(`/api/gold-portal/candles?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.success && Array.isArray(data.candles)) {
          setChartCandles(data.candles);
          setHasMoreHistory(Boolean(data.hasMoreHistory));
          if (data.source) setCandleSource(data.source);
          if (opts?.jumpDate) {
            const targetSec = Math.floor(Date.parse(`${opts.jumpDate}T12:00:00Z`) / 1000);
            setFocusTimestamp(Number.isFinite(targetSec) ? targetSec : null);
          } else {
            setFocusTimestamp(null);
          }
        }
      } finally {
        setLoadingHistory(false);
      }
    },
    []
  );

  const loadMoreHistory = useCallback(async () => {
    if (loadingHistory || !hasMoreHistory || chartCandles.length === 0) return;
    setLoadingHistory(true);
    try {
      const oldest = chartCandles[0].time;
      const params = new URLSearchParams({
        timeframe: selectedTf,
        limit: "3000",
        endTime: String(oldest),
      });
      const res = await fetch(`/api/gold-portal/candles?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.success && Array.isArray(data.candles) && data.candles.length > 0) {
        setChartCandles((prev) => {
          const map = new Map<number, GoldCandle>();
          for (const c of data.candles) map.set(c.time, c);
          for (const c of prev) map.set(c.time, c);
          return Array.from(map.values()).sort((a, b) => a.time - b.time);
        });
        setHasMoreHistory(Boolean(data.hasMoreHistory));
      } else {
        setHasMoreHistory(false);
      }
    } finally {
      setLoadingHistory(false);
    }
  }, [loadingHistory, hasMoreHistory, chartCandles, selectedTf]);

  const refreshPortal = useCallback(async (tfOverride?: string) => {
    try {
      const activeTf = tfOverride || selectedTf;
      const [statusRes, engineRes] = await Promise.all([
        fetch("/api/ctrader/status", { cache: "no-store" }),
        fetch(`/api/gold-portal/engine?timeframe=${activeTf}`, {
          cache: "no-store",
        }),
      ]);

      if (statusRes.ok) {
        const s = await statusRes.json();
        setConnected(Boolean(s.connected));
        setAccounts(s.accounts || []);
        setActiveAccount(s.activeAccount || null);
        setSnapshot(s.snapshot || null);
        setDeals(s.deals || []);
        setSnapshotError(s.snapshotError || null);
      }

      if (engineRes.ok) {
        const e = await engineRes.json();
        if (e.config) setConfig(e.config);
        if (Array.isArray(e.candles) && e.candles.length > 0) {
          setCandles(e.candles);
          // Merge latest live candles into full historical chartCandles without losing scroll-back history
          setChartCandles((prev) => {
            if (prev.length === 0) return e.candles;
            const prevLast = prev[prev.length - 1].time;
            const incomingFirst = e.candles[0].time;
            if (incomingFirst > prevLast + 86400 * 7) return prev; // don't overwrite if viewing an older jumped date
            const map = new Map<number, GoldCandle>();
            for (const c of prev) map.set(c.time, c);
            for (const c of e.candles) map.set(c.time, c);
            return Array.from(map.values()).sort((a, b) => a.time - b.time);
          });
        }
        if (e.telemetry) setTelemetry(e.telemetry);
        if (e.overview) setOverview(e.overview);
        if (e.news) setNewsState(e.news);
        if (e.localDemo) setLocalDemo(e.localDemo);
        setConflictSummary(e.conflictSummary || null);
        if (e.activeSignals) setActiveSignals(e.activeSignals);
        if (e.signalHistory) setSignalHistory(e.signalHistory);
        if (e.auditLog) setAuditLog(e.auditLog);
        if (e.autoActionMsg) {
          showToast("ok", e.autoActionMsg);
        }
      }
    } catch {
      // silent background poll retry
    }
  }, [showToast, selectedTf]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("connected") === "1") {
      showToast("ok", "FP Markets cTrader connected! Demo account selected by default.");
      window.history.replaceState({}, "", "/gold-trading");
    } else if (params.get("auth_error")) {
      showToast("err", `cTrader OAuth error: ${params.get("auth_error")}`);
      window.history.replaceState({}, "", "/gold-trading");
    }

    const savedTf = localStorage.getItem("gold_portal_timeframe") as any;
    const validTfs = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"];
    const initTf = validTfs.includes(savedTf) ? savedTf : "5m";
    setSelectedTf(initTf);

    loadHistoricalCandles(initTf, { limit: 5000 });
    refreshPortal(initTf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      refreshPortal(selectedTf);
    }, 4500);
    return () => clearInterval(id);
  }, [refreshPortal, selectedTf]);

  const handleTimeframeChange = async (tf: "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d") => {
    setSelectedTf(tf);
    localStorage.setItem("gold_portal_timeframe", tf);
    setJumpDate("");
    setFocusTimestamp(null);
    await Promise.all([
      loadHistoricalCandles(tf, { limit: 5000 }),
      updateConfig({ timeframe: tf }),
    ]);
  };

  const updateConfig = async (patch: Partial<GoldPortalConfig>) => {
    const optimistic = config ? { ...config, ...patch } : null;
    if (optimistic) setConfig(optimistic);
    const res = await fetch("/api/gold-portal/engine", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (data.success && data.config) {
      setConfig(data.config);
      refreshPortal(data.config.timeframe);
    }
  };

  const handleSelectAccount = async (ctidTraderAccountId: number, isLive: boolean) => {
    const res = await fetch("/api/ctrader/account", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "select", ctidTraderAccountId, isLive }),
    });
    const data = await res.json();
    if (data.success) {
      showToast("ok", `Switched to ${isLive ? "LIVE" : "DEMO"} #${ctidTraderAccountId}`);
      refreshPortal(config?.timeframe);
    } else {
      showToast("err", data.error || "Failed to switch account");
    }
  };

  const handleDisconnect = async () => {
    await fetch("/api/ctrader/account", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "disconnect" }),
    });
    setConnected(false);
    setAccounts([]);
    setSnapshot(null);
    showToast("ok", "Disconnected cTrader session.");
  };

  const fetchFullNews = useCallback(async () => {
    try {
      const r = await fetch("/api/gold-portal/news", { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        setNewsEvents(d.events || []);
        if (d.macro || d.lockout || d.restrictions) {
          setNewsState({ macro: d.macro, lockout: d.lockout, restrictions: d.restrictions });
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    fetchFullNews();
    const id = setInterval(fetchFullNews, 120000);
    return () => clearInterval(id);
  }, [fetchFullNews]);

  const runBacktest = async (mode: "combined" | "compare_all") => {
    setBtLoading(true);
    try {
      const res = await fetch("/api/gold-portal/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          timeframe: btTimeframe,
          candleLimit: btCandlesLimit,
          frequency: config?.frequency || "BALANCED",
          strategies: config?.enabledStrategies,
          startingBalance: localDemo?.settings?.startingBalance || 10000,
          leverage: localDemo?.settings?.leverage || 100,
          riskPct: config?.riskPerTradePct || 1.0,
          spreadUsd: localDemo?.settings?.spreadUsd ?? 0.25,
          commissionPerLot: localDemo?.settings?.commissionPerLot ?? 6.0,
          slippageUsd: localDemo?.settings?.slippageUsd ?? 0.08,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        showToast("err", data.error || "Backtest failed");
        return;
      }
      if (mode === "compare_all") {
        setBtComparisons(data.comparisons || []);
        setBtResult(null);
      } else {
        setBtResult(data.result || null);
        setBtComparisons([]);
      }
    } finally {
      setBtLoading(false);
    }
  };

  const executeOrder = async (
    side: "BUY" | "SELL",
    lots = orderLots,
    slDist = slDistance,
    tpDist = tpDistance,
    comment = "GoldPortalManual"
  ) => {
    setOrderBusy(true);
    try {
      if (connected) {
        const res = await fetch("/api/ctrader/order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "market",
            side,
            lots,
            slDistance: slDist,
            tpDistance: tpDist,
            comment,
          }),
        });
        const data = await res.json();
        if (data.success) {
          showToast("ok", `${side} ${lots} lots XAUUSD (cTrader) submitted!`);
          refreshPortal(selectedTf);
        } else {
          showToast("err", data.error || "Order rejected");
        }
      } else {
        // Execute on Persistent Local Demo Account
        const isPending = orderType !== "MARKET";
        const payload = isPending
          ? {
              action: "pending",
              orderType,
              side,
              lots,
              triggerPrice: Number(triggerPrice || liveBid),
              stopLoss:
                side === "BUY"
                  ? Number((Number(triggerPrice || liveBid) - slDist).toFixed(2))
                  : Number((Number(triggerPrice || liveBid) + slDist).toFixed(2)),
              takeProfit:
                side === "BUY"
                  ? Number((Number(triggerPrice || liveBid) + tpDist).toFixed(2))
                  : Number((Number(triggerPrice || liveBid) - tpDist).toFixed(2)),
              comment,
            }
          : {
              action: "market",
              side,
              lots,
              slDistance: slDist,
              tpDistance: tpDist,
              strategy: comment.startsWith("Sig:") ? comment.replace("Sig:", "") : "Manual",
              marketCondition: overview?.conditionLabel || "Manual",
              comment,
            };

        const res = await fetch("/api/gold-portal/demo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.success) {
          showToast(
            "ok",
            isPending
              ? `Placed ${orderType} ${side} ${lots} lots @ $${triggerPrice || liveBid} (Local Demo)`
              : `${side} ${lots} lots XAUUSD filled on Local Demo!`
          );
          refreshPortal(selectedTf);
        } else {
          showToast("err", data.error || "Local Demo order failed");
        }
      }
    } finally {
      setOrderBusy(false);
    }
  };

  const closePos = async (pos: CTraderPosition, closePct = 100) => {
    setOrderBusy(true);
    try {
      if (connected) {
        const res = await fetch("/api/ctrader/order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "close",
            positionId: pos.positionId,
            volumeRaw: pos.volumeRaw,
          }),
        });
        const data = await res.json();
        if (data.success) {
          showToast("ok", `Closed position #${pos.positionId}`);
          refreshPortal(selectedTf);
        } else {
          showToast("err", data.error || "Failed to close position");
        }
      } else {
        const res = await fetch("/api/gold-portal/demo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "close",
            positionId: pos.positionId,
            closePct,
          }),
        });
        const data = await res.json();
        if (data.success) {
          showToast("ok", `Closed ${closePct}% of #${pos.positionId} (Local Demo)`);
          refreshPortal(selectedTf);
        }
      }
    } finally {
      setOrderBusy(false);
    }
  };

  const moveBreakeven = async (pos: CTraderPosition) => {
    const be = Number((pos.side === "BUY" ? pos.entryPrice + 0.2 : pos.entryPrice - 0.2).toFixed(2));
    const url = connected ? "/api/ctrader/order" : "/api/gold-portal/demo";
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "amend",
        positionId: pos.positionId,
        stopLoss: be,
        takeProfit: pos.takeProfit,
      }),
    });
    const data = await res.json();
    if (data.success) {
      showToast("ok", `Moved #${pos.positionId} SL to Breakeven ($${be})`);
      refreshPortal(selectedTf);
    } else {
      showToast("err", data.error || "Failed to amend SL");
    }
  };

  const handleKillSwitch = async () => {
    await updateConfig({ mode: "OFF" });
    if (connected && snapshot?.positions?.length > 0) {
      await fetch("/api/ctrader/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close_all" }),
      });
    } else if (!connected && localDemo?.metrics?.positions?.length > 0) {
      await fetch("/api/gold-portal/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close_all" }),
      });
    }
    showToast("ok", "KILL SWITCH TRIGGERED: Bot disarmed & open positions closed.");
    refreshPortal(selectedTf);
  };

  const applyRiskPreset = (pct: number) => {
    const eq = connected ? snapshot?.equity || 100 : localDemo?.metrics?.equity || 10000;
    const riskDollars = eq * (pct / 100);
    const lots = Math.max(
      0.01,
      Math.min(config?.maxLots || 0.5, Math.floor((riskDollars / (slDistance * 100)) * 100) / 100)
    );
    setOrderLots(lots);
  };

  const liveBid = snapshot?.spot?.bid || localDemo?.metrics?.bid || telemetry?.price || 0;
  const liveAsk = snapshot?.spot?.ask || localDemo?.metrics?.ask || telemetry?.price || 0;
  const liveSpread = snapshot?.spot?.spread ?? localDemo?.metrics?.spread ?? 0.25;
  const equity = connected ? (snapshot?.equity ?? 0) : (localDemo?.metrics?.equity ?? 10000);
  const balanceVal = connected ? (snapshot?.balance ?? 0) : (localDemo?.metrics?.balance ?? 10000);
  const freeMarginVal = connected ? (snapshot?.freeMargin ?? 0) : (localDemo?.metrics?.freeMargin ?? 10000);
  const leverageVal = connected ? (snapshot?.leverage ?? 500) : (localDemo?.metrics?.leverage ?? 100);
  const positions: CTraderPosition[] = connected ? (snapshot?.positions || []) : (localDemo?.metrics?.positions || []);
  const totalUnrealized = positions.reduce((s, p) => s + p.unrealizedPnl, 0);
  const estRiskUsd = Number((orderLots * slDistance * 100).toFixed(2));
  const estRewardUsd = Number((orderLots * tpDistance * 100).toFixed(2));

  return (
    <div className="min-h-screen bg-[#070b13] text-slate-100 flex flex-col">
      {/* Standalone Top Portal Bar */}
      <header className="border-b border-amber-500/20 bg-[#0b101b]/95 backdrop-blur px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-40">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs text-slate-300 hover:text-white transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Exit to Tracker</span>
          </Link>

          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-amber-400 to-yellow-600 flex items-center justify-center shadow-lg shadow-amber-500/20">
              <Crown className="w-4 h-4 text-slate-950" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold tracking-tight text-amber-300">
                  FP MARKETS GOLD PORTAL
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  XAUUSD
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {telemetry?.session || "Initializing Gold Feed..."}
              </p>
            </div>
          </div>
        </div>

        {/* Live XAUUSD Quote & Bias */}
        <div className="flex items-center gap-4 bg-slate-950/80 border border-slate-800 rounded-xl px-3.5 py-1.5">
          <div>
            <div className="text-[10px] text-slate-500 uppercase font-mono">Bid / Ask</div>
            <div className="text-sm font-mono font-bold text-white flex items-center gap-1.5">
              <span className="text-rose-400">{liveBid ? liveBid.toFixed(2) : "--"}</span>
              <span className="text-slate-600">/</span>
              <span className="text-emerald-400">{liveAsk ? liveAsk.toFixed(2) : "--"}</span>
            </div>
          </div>
          <div className="h-6 w-px bg-slate-800" />
          <div>
            <div className="text-[10px] text-slate-500 uppercase font-mono">Spread</div>
            <div className="text-xs font-mono text-amber-300">${liveSpread.toFixed(2)}</div>
          </div>
          <div className="h-6 w-px bg-slate-800" />
          <div>
            <div className="text-[10px] text-slate-500 uppercase font-mono">Bias</div>
            <span
              className={`text-xs font-mono font-semibold ${
                telemetry?.bias === "BULLISH"
                  ? "text-emerald-400"
                  : telemetry?.bias === "BEARISH"
                  ? "text-rose-400"
                  : "text-slate-300"
              }`}
            >
              {telemetry?.bias || "NEUTRAL"}
            </span>
          </div>
        </div>

        {/* Account Connection + Bot Mode + Kill Switch */}
        <div className="flex items-center gap-2 flex-wrap">
          {connected ? (
            <div className="flex items-center gap-1.5">
              <select
                value={activeAccount?.ctidTraderAccountId || ""}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  const found = accounts.find((a) => a.ctidTraderAccountId === id);
                  if (found) handleSelectAccount(found.ctidTraderAccountId, found.isLive);
                }}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-100"
              >
                {accounts.map((acc) => (
                  <option key={acc.ctidTraderAccountId} value={acc.ctidTraderAccountId}>
                    {acc.isLive ? "LIVE" : "DEMO"} #{acc.traderLogin || acc.ctidTraderAccountId} ({acc.depositCurrency || "USD"})
                  </option>
                ))}
              </select>
              <button
                onClick={handleDisconnect}
                title="Disconnect cTrader"
                className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 transition"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <a
              href="/api/ctrader/auth"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition shadow-md shadow-amber-500/20"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Connect FP Markets cTrader</span>
            </a>
          )}

          {config && (
            <div className="flex items-center rounded-lg bg-slate-900 border border-slate-800 p-0.5">
              {(["OFF", "SEMI_AUTO", "FULL_AUTO"] as BotExecutionMode[]).map((m) => (
                <button
                  key={m}
                  onClick={() => updateConfig({ mode: m })}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold transition ${
                    config.mode === m
                      ? m === "FULL_AUTO"
                        ? "bg-emerald-500 text-slate-950"
                        : m === "SEMI_AUTO"
                        ? "bg-amber-500 text-slate-950"
                        : "bg-slate-700 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {m === "FULL_AUTO" ? "AUTO" : m === "SEMI_AUTO" ? "SEMI" : "OFF"}
                </button>
              ))}
            </div>
          )}

          <button
            onClick={handleKillSwitch}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-bold transition shadow-md shadow-rose-600/20"
            title="Disarm Bot & Close All Open Positions"
          >
            <Power className="w-3.5 h-3.5" />
            <span>KILL</span>
          </button>
        </div>
      </header>

      {toast && (
        <div
          className={`mx-4 mt-3 px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between ${
            toast.type === "ok"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
              : "bg-rose-500/10 border-rose-500/30 text-rose-300"
          }`}
        >
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)} className="text-slate-400 hover:text-white">
            ✕
          </button>
        </div>
      )}

      {snapshotError && (
        <div className="mx-4 mt-3 px-4 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>cTrader Sync Notice: {snapshotError}</span>
        </div>
      )}

      {/* News Lockout Alert */}
      {newsState?.lockout?.isLocked && (
        <div className="mx-4 mt-3 px-4 py-2 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              <strong>NEWS LOCKOUT ACTIVE:</strong> {newsState.lockout.reason} — New entries paused; open positions remain protected.
            </span>
          </div>
          <span className="text-[10px] font-mono text-rose-300">
            {newsState.lockout.activeEvent?.bdtTime}
          </span>
        </div>
      )}

      {/* Account Telemetry Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 px-4 pt-3">
        {[
          { label: "Account", value: connected ? (activeAccount?.isLive ? "cTrader LIVE" : "cTrader DEMO") : "LOCAL DEMO", accent: activeAccount?.isLive ? "text-rose-400" : "text-amber-300" },
          { label: "Balance", value: `$${balanceVal.toFixed(2)}`, accent: "text-white" },
          { label: "Equity", value: `$${equity.toFixed(2)}`, accent: "text-white" },
          {
            label: "Floating PnL",
            value: `${totalUnrealized >= 0 ? "+" : ""}$${totalUnrealized.toFixed(2)}`,
            accent: totalUnrealized >= 0 ? "text-emerald-400" : "text-rose-400",
          },
          { label: "Free Margin", value: `$${freeMarginVal.toFixed(2)}`, accent: "text-sky-300" },
          { label: "Leverage", value: `1:${leverageVal}`, accent: "text-slate-200" },
          { label: "Gold ATR(14)", value: telemetry ? `$${telemetry.atr}` : "--", accent: "text-amber-300" },
          { label: "RSI(14)", value: telemetry ? `${telemetry.rsi}` : "--", accent: telemetry?.rsi > 70 ? "text-rose-400" : telemetry?.rsi < 30 ? "text-emerald-400" : "text-slate-200" },
        ].map((stat) => (
          <div
            key={stat.label}
            className="bg-[#0b101b] border border-slate-800/80 rounded-xl px-3 py-2"
          >
            <div className="text-[10px] text-slate-500 uppercase tracking-wider">{stat.label}</div>
            <div className={`text-sm font-mono font-bold mt-0.5 ${stat.accent}`}>{stat.value}</div>
          </div>
        ))}
      </div>

      {/* Market Overview Strip (MTF Direction, Condition, Key Liquidity) */}
      {overview && (
        <div className="mx-4 mt-2.5 px-3.5 py-2 rounded-xl bg-[#0b101b] border border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-[11px] font-bold text-amber-300 uppercase tracking-wider">
              Market Overview
            </span>
            {[
              { label: "Daily", dir: overview.daily },
              { label: "4H", dir: overview.h4 },
              { label: "1H", dir: overview.h1 },
            ].map((tf) => (
              <span
                key={tf.label}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 border border-slate-800 font-mono text-[11px]"
              >
                <span className="text-slate-400">{tf.label}:</span>
                <span
                  className={
                    tf.dir === "BULLISH"
                      ? "text-emerald-400 font-bold"
                      : tf.dir === "BEARISH"
                      ? "text-rose-400 font-bold"
                      : "text-slate-300"
                  }
                >
                  {tf.dir}
                </span>
              </span>
            ))}
            <span className="px-2.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-mono text-[11px] font-semibold">
              {overview.conditionLabel} (ADX {overview.adx})
            </span>
          </div>

          <div className="flex items-center gap-3 flex-wrap font-mono text-[11px] text-slate-400">
            {overview.pdh && (
              <span>
                PDH: <strong className="text-rose-300">${overview.pdh.toFixed(2)}</strong>
                {liveBid > 0 && ` (${(overview.pdh - liveBid >= 0 ? "+" : "")}${(overview.pdh - liveBid).toFixed(1)})`}
              </span>
            )}
            {overview.pdl && (
              <span>
                PDL: <strong className="text-emerald-300">${overview.pdl.toFixed(2)}</strong>
                {liveBid > 0 && ` (${(overview.pdl - liveBid >= 0 ? "+" : "")}${(overview.pdl - liveBid).toFixed(1)})`}
              </span>
            )}
            {newsState?.macro?.dxyPrice && (
              <span>
                DXY: <strong className="text-white">{newsState.macro.dxyPrice}</strong>
                {newsState.macro.dxyChangePct !== null && (
                  <span className={newsState.macro.dxyChangePct >= 0 ? "text-emerald-400" : "text-rose-400"}>
                    {" "}({newsState.macro.dxyChangePct >= 0 ? "+" : ""}{newsState.macro.dxyChangePct}%)
                  </span>
                )}
              </span>
            )}
            {newsState?.macro?.us10yYield && (
              <span>
                US10Y: <strong className="text-amber-200">{newsState.macro.us10yYield}%</strong>
              </span>
            )}
            {conflictSummary && (
              <span className="text-sky-300 font-sans">{conflictSummary}</span>
            )}
          </div>
        </div>
      )}

      {/* Main Trading Workspace */}
      <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 gap-3 p-4">
        {/* Left/Center: Chart + Bottom Dock */}
        <div className="xl:col-span-8 flex flex-col gap-3">
          <div className="bg-[#0b101b] border border-slate-800/80 rounded-xl overflow-hidden">
            <div className="px-3.5 py-2 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 flex-wrap">
                {(["1m", "5m", "15m", "30m", "1h", "4h", "1d"] as const).map((tf) => (
                  <button
                    key={tf}
                    onClick={() => handleTimeframeChange(tf)}
                    className={`px-2.5 py-1 rounded-md text-xs font-mono font-semibold transition ${
                      selectedTf === tf
                        ? "bg-amber-500 text-slate-950"
                        : "bg-slate-900 text-slate-400 hover:text-white"
                    }`}
                  >
                    {tf === "1d" ? "1D" : tf}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Date Jump Control */}
                <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-0.5">
                  <input
                    type="date"
                    value={jumpDate}
                    onChange={(e) => setJumpDate(e.target.value)}
                    className="bg-transparent text-[11px] font-mono text-slate-200 focus:outline-none"
                    title="Jump to historical date"
                  />
                  <button
                    onClick={() => {
                      if (jumpDate) loadHistoricalCandles(selectedTf, { limit: 5000, jumpDate });
                    }}
                    disabled={!jumpDate || loadingHistory}
                    className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-40 text-[10px] font-mono text-amber-300"
                  >
                    Go
                  </button>
                  {focusTimestamp && (
                    <button
                      onClick={() => {
                        setJumpDate("");
                        loadHistoricalCandles(selectedTf, { limit: 5000 });
                      }}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-mono text-slate-300"
                      title="Return to latest price"
                    >
                      Latest
                    </button>
                  )}
                </div>

                <button
                  onClick={() => setShowIndicatorsModal(true)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-amber-300 transition"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>
                    Indicators ({Object.values(indicators).filter((v: any) => v.enabled).length})
                  </span>
                </button>

                <div className="flex rounded-lg bg-slate-900 border border-slate-800 p-0.5">
                  <button
                    onClick={() => setChartMode("engine")}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                      chartMode === "engine" ? "bg-slate-700 text-white" : "text-slate-400"
                    }`}
                  >
                    Engine Chart
                  </button>
                  <button
                    onClick={() => setChartMode("tradingview")}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                      chartMode === "tradingview" ? "bg-slate-700 text-white" : "text-slate-400"
                    }`}
                  >
                    TradingView
                  </button>
                </div>
                <button
                  onClick={() => loadHistoricalCandles(selectedTf, { limit: Math.max(5000, chartCandles.length) })}
                  className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-amber-300 transition"
                  title="Reload historical candles"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? "animate-spin text-amber-400" : ""}`} />
                </button>
              </div>
            </div>

            {/* Historical Data Telemetry Sub-bar */}
            <div className="px-3.5 py-1.5 bg-slate-950/60 border-b border-slate-800/60 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
              <div className="flex items-center gap-3 flex-wrap">
                <span>
                  Loaded: <strong className="text-amber-300">{(chartCandles.length || candles.length).toLocaleString()}</strong> candles
                </span>
                {chartCandles.length > 0 && (
                  <span>
                    Oldest:{" "}
                    <strong className="text-slate-200">
                      {new Date(chartCandles[0].time * 1000).toLocaleDateString("en-GB", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })}
                    </strong>
                  </span>
                )}
                <button
                  onClick={openProvidersModal}
                  className="inline-flex items-center gap-1 hover:text-sky-200 transition"
                  title="Inspect Gold Data Providers & Limits"
                >
                  <Database className="w-3 h-3 text-sky-400" />
                  <span>
                    Source: <strong className="text-sky-300 underline decoration-dotted">{candleSource}</strong>
                  </span>
                </button>
              </div>
              <div className="flex items-center gap-2">
                {chartCandles.length < 10000 && hasMoreHistory && (
                  <button
                    onClick={loadMoreHistory}
                    disabled={loadingHistory}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 text-[10px] transition"
                  >
                    {loadingHistory ? "Loading..." : "+ Load Older (up to 10k)"}
                  </button>
                )}
              </div>
            </div>

            <GoldLiveChart
              candles={chartCandles.length > 0 ? chartCandles : candles}
              positions={positions}
              signals={[...activeSignals, ...signalHistory]}
              mode={chartMode}
              timeframe={selectedTf}
              indicators={indicators}
              hasMoreHistory={hasMoreHistory}
              loadingHistory={loadingHistory}
              onLoadMoreHistory={loadMoreHistory}
              focusTimestamp={focusTimestamp}
            />
          </div>

          {/* Bottom Dock: Positions / Signals / History / Audit */}
          <div className="bg-[#0b101b] border border-slate-800/80 rounded-xl overflow-hidden flex-1 min-h-[260px] flex flex-col">
            <div className="flex items-center gap-1 px-3 py-2 border-b border-slate-800/80 bg-slate-950/40 overflow-x-auto">
              {[
                { id: "positions", label: `Open Positions (${positions.length})`, icon: Activity },
                { id: "signals", label: `Signal Feed (${activeSignals.length} live)`, icon: Zap },
                { id: "history", label: `Trade History (${connected ? deals.length : (localDemo?.closedTrades?.length || 0)})`, icon: History },
                { id: "news", label: `News & Macro`, icon: Newspaper },
                { id: "backtest", label: `Backtester`, icon: FlaskConical },
                { id: "performance", label: `Performance & Report`, icon: Award },
                { id: "audit", label: `Bot Audit (${auditLog.length})`, icon: Terminal },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    onClick={() => setDockTab(t.id as any)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                      dockTab === t.id
                        ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="p-3 overflow-auto flex-1">
              {dockTab === "positions" && (
                positions.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-500">
                    {connected
                      ? "No open XAUUSD positions on this FP Markets account."
                      : "Connect your FP Markets cTrader account above to view & manage live positions."}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {positions.map((pos) => (
                      <div
                        key={pos.positionId}
                        className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/70 border border-slate-800"
                      >
                        <div className="flex items-center gap-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold ${
                              pos.side === "BUY"
                                ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                                : "bg-rose-500/15 text-rose-400 border border-rose-500/30"
                            }`}
                          >
                            {pos.side} {pos.lots}
                          </span>
                          <div>
                            <div className="text-xs font-mono font-semibold text-white flex items-center gap-2 flex-wrap">
                              <span>#{pos.positionId} • Entry ${pos.entryPrice.toFixed(2)}</span>
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-sans text-[10px]">
                                {pos.comment || "Manual"}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-slate-400">
                              SL: {pos.stopLoss ? `$${pos.stopLoss.toFixed(2)}` : "None"} | TP:{" "}
                              {pos.takeProfit ? `$${pos.takeProfit.toFixed(2)}` : "None"}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className={`text-sm font-mono font-bold mr-2 ${
                              pos.unrealizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"
                            }`}
                          >
                            {pos.unrealizedPnl >= 0 ? "+" : ""}${pos.unrealizedPnl.toFixed(2)}
                          </span>
                          <button
                            onClick={() => moveBreakeven(pos)}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-amber-300"
                          >
                            Breakeven
                          </button>
                          {!connected && pos.lots >= 0.02 && (
                            <button
                              onClick={() => closePos(pos, 50)}
                              disabled={orderBusy}
                              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-sky-300"
                              title="Close 50% of position"
                            >
                              50%
                            </button>
                          )}
                          <button
                            onClick={() => closePos(pos, 100)}
                            disabled={orderBusy}
                            className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-[11px] font-semibold text-rose-300"
                          >
                            Close
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}

              {dockTab === "signals" && (
                <div className="space-y-2">
                  {[...activeSignals, ...signalHistory.filter((h) => !activeSignals.some((a) => a.id === h.id))]
                    .slice(0, 12)
                    .map((sig) => (
                      <div
                        key={sig.id}
                        className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/70 border border-slate-800"
                      >
                        <div className="space-y-1 max-w-xl">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold ${
                                sig.side === "BUY"
                                  ? "bg-emerald-500/15 text-emerald-400"
                                  : "bg-rose-500/15 text-rose-400"
                              }`}
                            >
                              {sig.side}
                            </span>
                            <span className="text-xs font-semibold text-amber-300">
                              {sig.strategyLabel}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400">
                              {sig.timeframe} • {sig.confidence}% • {sig.confirmation || "CONFIRMED"}
                            </span>
                            {sig.status === "EXECUTED" && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400 font-mono">
                                <CheckCircle2 className="w-3 h-3" /> EXECUTED
                              </span>
                            )}
                            {(sig.status === "BLOCKED_RISK" || sig.status === "CONFLICT_FILTERED") && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-rose-400 font-mono">
                                <XCircle className="w-3 h-3" /> {sig.blockReason}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-300">{sig.reason}</p>
                          <div className="text-[11px] font-mono text-slate-400">
                            Entry ~${sig.entryPrice} | SL ${sig.stopLoss} (-${sig.slDistance}) | TP1 ${sig.tp1 || sig.takeProfit} | TP2 ${sig.tp2 || sig.takeProfit} | TP3 ${sig.tp3 || sig.takeProfit} | {sig.suggestedLots} lots (~${sig.estimatedRiskUsd} risk)
                          </div>
                        </div>

                        <button
                          onClick={() =>
                            executeOrder(
                              sig.side,
                              sig.suggestedLots,
                              sig.slDistance,
                              sig.tpDistance,
                              `Sig:${sig.strategyLabel}`
                            )
                          }
                          disabled={orderBusy}
                          className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-bold text-xs transition"
                        >
                          Execute 1-Click
                        </button>
                      </div>
                    ))}
                  {activeSignals.length === 0 && signalHistory.length === 0 && (
                    <div className="text-center py-8 text-xs text-slate-500">
                      Scanning Gold structure... switch frequency to AGGRESSIVE for more frequent M1/M5 scalps.
                    </div>
                  )}
                </div>
              )}

              {dockTab === "history" && (
                connected ? (
                  deals.length === 0 ? (
                    <div className="text-center py-8 text-xs text-slate-500">
                      No recent XAUUSD deals found in the last 72 hours.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {deals.slice(0, 20).map((d) => (
                        <div
                          key={d.dealId}
                          className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-900/50 border border-slate-800/70 text-xs font-mono"
                        >
                          <div className="flex items-center gap-2.5">
                            <span className={d.side === "BUY" ? "text-emerald-400" : "text-rose-400"}>
                              {d.side} {d.lots}
                            </span>
                            <span className="text-slate-300">@ ${d.executionPrice.toFixed(2)}</span>
                            <span className="text-slate-500 text-[11px]">
                              {new Date(d.timestamp).toLocaleTimeString()}
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-slate-500 text-[11px]">Fee ${d.commission.toFixed(2)}</span>
                            <span
                              className={`font-bold ${
                                d.isClosing
                                  ? d.netPnl >= 0
                                    ? "text-emerald-400"
                                    : "text-rose-400"
                                  : "text-slate-400"
                              }`}
                            >
                              {d.isClosing ? `${d.netPnl >= 0 ? "+" : ""}$${d.netPnl.toFixed(2)}` : "OPEN"}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : (localDemo?.closedTrades || []).length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-500">
                    No closed Local Demo trades yet. Open & close a trade or run Auto mode to log history.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {(localDemo?.closedTrades || []).slice(0, 30).map((t: any) => (
                      <div
                        key={t.tradeId}
                        className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800/70 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between font-mono">
                          <div className="flex items-center gap-2">
                            <span className={t.side === "BUY" ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                              {t.side} {t.lots}
                            </span>
                            <span className="text-slate-200">
                              ${t.entryPrice.toFixed(2)} → ${t.exitPrice.toFixed(2)}
                            </span>
                            <span className="text-amber-300 font-sans text-[11px]">{t.strategy}</span>
                          </div>
                          <span className={`font-bold ${t.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                            {t.netPnl >= 0 ? "+" : ""}${t.netPnl.toFixed(2)}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 flex flex-wrap gap-x-3">
                          <span>Condition: {t.marketCondition}</span>
                          <span>News: {t.newsState}</span>
                          <span>Spread: ${t.spread} | Slip: ${t.slippage} | Comm: ${t.commission}</span>
                          <span>Exit: {t.exitReason}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}

              {dockTab === "news" && (
                <div className="space-y-3 text-xs">
                  {newsState?.macro && (
                    <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-4 font-mono">
                        <span>
                          DXY: <strong className="text-white">{newsState.macro.dxyPrice ?? "--"}</strong>
                        </span>
                        <span>
                          US 10Y Yield: <strong className="text-amber-300">{newsState.macro.us10yYield ?? "--"}%</strong>
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-300">{newsState.macro.macroNote}</span>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    {newsEvents.length === 0 ? (
                      <div className="text-center py-6 text-slate-500">Loading economic calendar (UTC+6)...</div>
                    ) : (
                      newsEvents.slice(0, 20).map((ev) => (
                        <div
                          key={ev.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-900/50 border border-slate-800/70"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                                ev.impact === "VERY_HIGH"
                                  ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                                  : ev.impact === "HIGH"
                                  ? "bg-orange-500/20 text-orange-300"
                                  : ev.impact === "MEDIUM"
                                  ? "bg-amber-500/20 text-amber-300"
                                  : "bg-slate-800 text-slate-400"
                              }`}
                            >
                              {ev.impact}
                            </span>
                            <span className="font-mono text-slate-400 text-[11px]">{ev.country}</span>
                            <span className="text-white font-medium">{ev.title}</span>
                          </div>
                          <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400">
                            <span>Fcst: {ev.forecast} | Prev: {ev.previous}</span>
                            <span className="text-sky-300">{ev.bdtTime}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {dockTab === "backtest" && (
                <div className="space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        value={btTimeframe}
                        onChange={(e) => setBtTimeframe(e.target.value as any)}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-white"
                      >
                        {(["5m", "15m", "1h", "4h", "1d"] as const).map((tf) => (
                          <option key={tf} value={tf}>{tf}</option>
                        ))}
                      </select>
                      <select
                        value={btCandlesLimit}
                        onChange={(e) => setBtCandlesLimit(Number(e.target.value))}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-white"
                      >
                        <option value={2500}>2,500 bars</option>
                        <option value={4500}>4,500 bars</option>
                        <option value={8000}>8,000 bars</option>
                      </select>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => runBacktest("combined")}
                        disabled={btLoading}
                        className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs"
                      >
                        {btLoading ? "Running..." : "Test Selected Strategies"}
                      </button>
                      <button
                        onClick={() => runBacktest("compare_all")}
                        disabled={btLoading}
                        className="px-3 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-300 font-semibold text-xs"
                      >
                        Compare All 11 Individually
                      </button>
                    </div>
                  </div>

                  {btResult && (
                    <div className="space-y-2.5">
                      <div className="text-[11px] font-mono text-slate-400">
                        Tested {btResult.candleCount.toLocaleString()} real bars ({btResult.fromDate} → {btResult.toDate}) • Anti-Lookahead + Spread/Comm/Slippage
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 font-mono">
                        {[
                          { k: "Trades", v: btResult.overall.totalTrades },
                          { k: "Win Rate", v: `${btResult.overall.winRate}%` },
                          { k: "Net Profit", v: `$${btResult.overall.netProfit}` },
                          { k: "Profit Factor", v: btResult.overall.profitFactor },
                          { k: "Max DD", v: `${btResult.overall.maxDrawdownPct}%` },
                          { k: "Expectancy", v: `$${btResult.overall.expectancy}` },
                          { k: "Sharpe", v: btResult.overall.sharpeRatio },
                          { k: "Sortino", v: btResult.overall.sortinoRatio },
                          { k: "Recovery", v: btResult.overall.recoveryFactor },
                          { k: "Avg R:R", v: btResult.overall.avgRR },
                          { k: "OOS Net", v: `$${btResult.outOfSample.netProfit}` },
                          { k: "OOS PF", v: btResult.outOfSample.profitFactor },
                        ].map((m) => (
                          <div key={m.k} className="p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                            <div className="text-[10px] text-slate-500">{m.k}</div>
                            <div className="text-xs font-bold text-amber-300">{m.v}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {btComparisons.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-[11px] font-mono">
                        <thead>
                          <tr className="text-slate-400 border-b border-slate-800 text-left">
                            <th className="py-1.5">Strategy</th>
                            <th className="py-1.5">Trades</th>
                            <th className="py-1.5">Win%</th>
                            <th className="py-1.5">Net PnL</th>
                            <th className="py-1.5">PF</th>
                            <th className="py-1.5">MaxDD</th>
                            <th className="py-1.5">OOS Net</th>
                          </tr>
                        </thead>
                        <tbody>
                          {btComparisons.map((c) => (
                            <tr key={c.id} className="border-b border-slate-800/50">
                              <td className="py-1.5 font-sans text-white">{c.name}</td>
                              <td className="py-1.5">{c.overall.totalTrades}</td>
                              <td className="py-1.5">{c.overall.winRate}%</td>
                              <td className={`py-1.5 font-bold ${c.overall.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                ${c.overall.netProfit}
                              </td>
                              <td className="py-1.5">{c.overall.profitFactor}</td>
                              <td className="py-1.5 text-rose-300">{c.overall.maxDrawdownPct}%</td>
                              <td className={`py-1.5 font-bold ${c.outOfSample.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                ${c.outOfSample.netProfit}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {dockTab === "performance" && (
                <div className="space-y-3 text-xs">
                  {localDemo?.performance?.dailyReport && (
                    <div className="p-3 rounded-xl bg-slate-900/70 border border-amber-500/20 space-y-1">
                      <div className="font-bold text-amber-300 flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5" />
                        <span>Automatic Daily Report ({localDemo.performance.dailyReport.date})</span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-300 flex flex-wrap gap-x-4">
                        <span>Trades: {localDemo.performance.dailyReport.totalTrades}</span>
                        <span className="text-emerald-400">Wins: {localDemo.performance.dailyReport.wins}</span>
                        <span className="text-rose-400">Losses: {localDemo.performance.dailyReport.losses}</span>
                        <span>Daily Net: ${localDemo.performance.dailyReport.netPnl}</span>
                        <span>Best: {localDemo.performance.dailyReport.bestStrategy}</span>
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    {(localDemo?.performance?.strategies || []).length === 0 ? (
                      <div className="text-center py-6 text-slate-500">
                        Strategy performance will populate as Local Demo trades close.
                      </div>
                    ) : (
                      (localDemo?.performance?.strategies || []).map((row: any) => (
                        <div
                          key={row.strategy}
                          className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-900/50 border border-slate-800/70 font-mono text-[11px]"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-sans font-semibold text-white">{row.strategy}</span>
                            {row.needsReview && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px]">
                                Flagged for Review
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-4">
                            <span>7d: ${row.d7.netPnl}</span>
                            <span>30d: ${row.d30.netPnl}</span>
                            <span>All: ${row.overall.netPnl} (PF {row.overall.profitFactor})</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {dockTab === "audit" && (
                <div className="space-y-1.5 font-mono text-[11px]">
                  {auditLog.length === 0 ? (
                    <div className="text-center py-8 text-slate-500">No bot events logged yet.</div>
                  ) : (
                    auditLog.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-start gap-2 px-2.5 py-1.5 rounded bg-slate-900/60 border border-slate-800/60"
                      >
                        <span className="text-slate-500 shrink-0">
                          {new Date(entry.timestamp).toLocaleTimeString()}
                        </span>
                        <span className="text-amber-400 shrink-0">[{entry.type}]</span>
                        <span className="text-slate-200">{entry.message}</span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Panel: Order Ticket + Gold Strategy & Risk Config */}
        <div className="xl:col-span-4 bg-[#0b101b] border border-slate-800/80 rounded-xl flex flex-col overflow-hidden">
          <div className="grid grid-cols-3 border-b border-slate-800/80">
            <button
              onClick={() => setRightTab("ticket")}
              className={`py-2.5 text-[11px] font-semibold flex items-center justify-center gap-1 transition ${
                rightTab === "ticket"
                  ? "bg-amber-500/10 text-amber-300 border-b-2 border-amber-400"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Order Ticket</span>
            </button>
            <button
              onClick={() => setRightTab("strategy")}
              className={`py-2.5 text-[11px] font-semibold flex items-center justify-center gap-1 transition ${
                rightTab === "strategy"
                  ? "bg-amber-500/10 text-amber-300 border-b-2 border-amber-400"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Strategies</span>
            </button>
            <button
              onClick={() => setRightTab("demo_news")}
              className={`py-2.5 text-[11px] font-semibold flex items-center justify-center gap-1 transition ${
                rightTab === "demo_news"
                  ? "bg-amber-500/10 text-amber-300 border-b-2 border-amber-400"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Demo & News</span>
            </button>
          </div>

          {rightTab === "ticket" ? (
            <div className="p-4 space-y-4">
              {!connected && (
                <div className="p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/30 text-[11px] text-sky-200 flex items-center justify-between gap-2">
                  <span>Using <strong>Persistent Local Demo</strong> (no cTrader needed)</span>
                  <a
                    href="/api/ctrader/auth"
                    className="px-2 py-1 rounded bg-amber-500 text-slate-950 font-bold text-[10px] shrink-0"
                  >
                    Link cTrader
                  </a>
                </div>
              )}

              {!connected && (
                <div className="grid grid-cols-3 gap-1 bg-slate-900 border border-slate-800 rounded-lg p-0.5">
                  {(["MARKET", "LIMIT", "STOP"] as const).map((ot) => (
                    <button
                      key={ot}
                      onClick={() => setOrderType(ot)}
                      className={`py-1 rounded text-[11px] font-mono font-semibold ${
                        orderType === ot ? "bg-amber-500 text-slate-950" : "text-slate-400"
                      }`}
                    >
                      {ot}
                    </button>
                  ))}
                </div>
              )}

              {!connected && orderType !== "MARKET" && (
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Trigger Price ($)</label>
                  <input
                    type="number"
                    step="0.1"
                    placeholder={liveBid ? liveBid.toFixed(2) : "2650.00"}
                    value={triggerPrice}
                    onChange={(e) => setTriggerPrice(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-sm font-mono text-amber-300"
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-slate-400">Lot Size (XAUUSD)</span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => applyRiskPreset(1)}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-mono text-amber-300"
                    >
                      1% Risk
                    </button>
                    <button
                      onClick={() => applyRiskPreset(2)}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-mono text-amber-300"
                    >
                      2% Risk
                    </button>
                  </div>
                </div>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="20"
                  value={orderLots}
                  onChange={(e) => setOrderLots(Math.max(0.01, Number(e.target.value) || 0.01))}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm font-mono text-white"
                />
                <div className="grid grid-cols-4 gap-1.5 mt-1.5">
                  {[0.01, 0.02, 0.05, 0.1].map((l) => (
                    <button
                      key={l}
                      onClick={() => setOrderLots(l)}
                      className="py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] font-mono text-slate-300"
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Stop Loss ($ dist)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={slDistance}
                    onChange={(e) => setSlDistance(Math.max(0.5, Number(e.target.value) || 1))}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm font-mono text-rose-300"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Take Profit ($ dist)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={tpDistance}
                    onChange={(e) => setTpDistance(Math.max(0.5, Number(e.target.value) || 1))}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm font-mono text-emerald-300"
                  />
                </div>
              </div>

              {telemetry?.atr && (
                <button
                  onClick={() => {
                    const sl = Number(Math.max(1.2, telemetry.atr * 1.4).toFixed(1));
                    const tp = Number((sl * (config?.defaultRrRatio || 1.8)).toFixed(1));
                    setSlDistance(sl);
                    setTpDistance(tp);
                  }}
                  className="w-full py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] font-mono text-amber-300"
                >
                  Auto-Set SL/TP from Gold ATR (${telemetry.atr})
                </button>
              )}

              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 space-y-1 text-xs font-mono">
                <div className="flex justify-between">
                  <span className="text-slate-400">Est. Risk:</span>
                  <span className="text-rose-400 font-bold">-${estRiskUsd.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Est. Reward:</span>
                  <span className="text-emerald-400 font-bold">+${estRewardUsd.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Reward / Risk:</span>
                  <span className="text-amber-300 font-bold">
                    1 : {(tpDistance / Math.max(0.1, slDistance)).toFixed(2)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  onClick={() => executeOrder("BUY")}
                  disabled={orderBusy}
                  className="py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-500/20 transition"
                >
                  <TrendingUp className="w-4 h-4" />
                  <span>BUY GOLD</span>
                </button>
                <button
                  onClick={() => executeOrder("SELL")}
                  disabled={orderBusy}
                  className="py-3 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-40 text-white font-bold text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-rose-500/20 transition"
                >
                  <TrendingDown className="w-4 h-4" />
                  <span>SELL GOLD</span>
                </button>
              </div>
            </div>
          ) : rightTab === "demo_news" ? (
            <div className="p-4 space-y-4 overflow-y-auto max-h-[680px] text-xs">
              {localDemo?.settings && (
                <div className="space-y-2.5">
                  <div className="font-bold text-amber-300">Local Demo Account (30-Day Simulation)</div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { k: "startingBalance", label: "Start Balance ($)" },
                      { k: "leverage", label: "Leverage (1:X)" },
                      { k: "spreadUsd", label: "Spread ($)" },
                      { k: "commissionPerLot", label: "Comm ($/lot)" },
                      { k: "slippageUsd", label: "Slippage ($)" },
                      { k: "maxDrawdownPct", label: "Max Drawdown %" },
                    ].map((f) => (
                      <div key={f.k}>
                        <label className="block text-[10px] text-slate-400 mb-0.5">{f.label}</label>
                        <input
                          type="number"
                          step="0.05"
                          defaultValue={localDemo.settings[f.k]}
                          onBlur={async (e) => {
                            await fetch("/api/gold-portal/demo", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                action: "update_settings",
                                settings: { [f.k]: Number(e.target.value) },
                              }),
                            });
                            refreshPortal(selectedTf);
                          }}
                          className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-white"
                        />
                      </div>
                    ))}
                  </div>
                  <button
                    onClick={async () => {
                      await fetch("/api/gold-portal/demo", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "reset", startingBalance: localDemo.settings.startingBalance }),
                      });
                      showToast("ok", "Local Demo Account reset.");
                      refreshPortal(selectedTf);
                    }}
                    className="w-full py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-rose-300 font-semibold"
                  >
                    Reset Local Demo Account
                  </button>
                </div>
              )}

              {newsState?.restrictions && (
                <div className="space-y-2.5 pt-2 border-t border-slate-800">
                  <div className="font-bold text-sky-300">News Lockout Windows (± mins, UTC+6)</div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { k: "veryHighMins", label: "Very High (FOMC/NFP/CPI)" },
                      { k: "highMins", label: "High Impact" },
                      { k: "mediumMins", label: "Medium Impact" },
                      { k: "lowMins", label: "Low Impact" },
                    ].map((f) => (
                      <div key={f.k}>
                        <label className="block text-[10px] text-slate-400 mb-0.5">{f.label}</label>
                        <input
                          type="number"
                          min="0"
                          defaultValue={newsState.restrictions[f.k]}
                          onBlur={async (e) => {
                            await fetch("/api/gold-portal/news", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ [f.k]: Number(e.target.value) }),
                            });
                            fetchFullNews();
                          }}
                          className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-white"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {config && (
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <div className="font-bold text-slate-300">Trading Sessions & Partial TP</div>
                  {[
                    { key: "allowAsianSession", label: "Trade Asian Session (00-07 UTC)" },
                    { key: "allowLondonSession", label: "Trade London Session (07-12 UTC)" },
                    { key: "allowNySession", label: "Trade New York Session (12-21 UTC)" },
                  ].map((s) => (
                    <label key={s.key} className="flex items-center justify-between cursor-pointer">
                      <span className="text-slate-300">{s.label}</span>
                      <input
                        type="checkbox"
                        checked={Boolean((config as any)[s.key])}
                        onChange={(e) => updateConfig({ [s.key]: e.target.checked } as any)}
                        className="accent-amber-500"
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>
          ) : (
            config && (
              <div className="p-4 space-y-4 overflow-y-auto max-h-[680px]">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Signal Frequency Mode
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(["AGGRESSIVE", "BALANCED", "CONSERVATIVE"] as SignalFrequencyMode[]).map((f) => (
                      <button
                        key={f}
                        onClick={() => updateConfig({ frequency: f })}
                        className={`py-1.5 rounded-lg text-[11px] font-mono font-semibold border transition ${
                          config.frequency === f
                            ? "bg-amber-500/20 border-amber-500 text-amber-300"
                            : "bg-slate-900 border-slate-800 text-slate-400"
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Gold Strategies ({config.enabledStrategies.length}/{ALL_GOLD_STRATEGIES.length} active)
                  </label>
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {ALL_GOLD_STRATEGIES.map((st) => {
                      const enabled = config.enabledStrategies.includes(st.id);
                      return (
                        <label
                          key={st.id}
                          className={`flex items-start gap-2.5 p-2 rounded-xl border cursor-pointer transition ${
                            enabled
                              ? "bg-amber-500/5 border-amber-500/30"
                              : "bg-slate-900/50 border-slate-800/80 opacity-60"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={() => {
                              const next = enabled
                                ? config.enabledStrategies.filter((x) => x !== st.id)
                                : [...config.enabledStrategies, st.id];
                              updateConfig({ enabledStrategies: next });
                            }}
                            className="mt-0.5 accent-amber-500"
                          />
                          <div className="flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-white">{st.name}</span>
                              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-amber-300">
                                {st.category}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-400">{st.desc}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Risk % / Trade</label>
                    <input
                      type="number"
                      step="0.25"
                      min="0.25"
                      max="10"
                      value={config.riskPerTradePct}
                      onChange={(e) =>
                        updateConfig({ riskPerTradePct: Number(e.target.value) || 1 })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Max Open Trades</label>
                    <input
                      type="number"
                      min="1"
                      max="10"
                      value={config.maxOpenPositions}
                      onChange={(e) =>
                        updateConfig({ maxOpenPositions: Number(e.target.value) || 2 })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Max Spread ($)</label>
                    <input
                      type="number"
                      step="0.05"
                      min="0.1"
                      value={config.maxSpreadUsd}
                      onChange={(e) =>
                        updateConfig({ maxSpreadUsd: Number(e.target.value) || 0.75 })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Target R:R Ratio</label>
                    <input
                      type="number"
                      step="0.1"
                      min="1"
                      max="5"
                      value={config.defaultRrRatio}
                      onChange={(e) =>
                        updateConfig({ defaultRrRatio: Number(e.target.value) || 1.8 })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                </div>

                <div className="space-y-2 pt-1 text-xs">
                  {[
                    { key: "autoBreakeven", label: "Auto-Breakeven SL at 1.0R" },
                    { key: "autoTrailingStop", label: "ATR Trailing Stop at 1.5R" },
                    { key: "skipIfMinLotExceedsRisk", label: "Block if 0.01 lot > 1.5x Risk Cap" },
                  ].map((item) => (
                    <label key={item.key} className="flex items-center justify-between cursor-pointer">
                      <span className="text-slate-300">{item.label}</span>
                      <input
                        type="checkbox"
                        checked={Boolean((config as any)[item.key])}
                        onChange={(e) => updateConfig({ [item.key]: e.target.checked } as any)}
                        className="accent-amber-500"
                      />
                    </label>
                  ))}
                </div>
              </div>
            )
          )}
        </div>
      </div>

      {/* Indicators & Overlays Modal */}
      {showIndicatorsModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0b101b] border border-amber-500/30 rounded-2xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-amber-300">Chart Indicators & Liquidity Overlays</h3>
                <p className="text-[11px] text-slate-400">
                  Toggle indicators and adjust parameters. Keep only what you need for a clean chart.
                </p>
              </div>
              <button
                onClick={() => setShowIndicatorsModal(false)}
                className="text-slate-400 hover:text-white text-sm px-2 py-1"
              >
                ✕
              </button>
            </div>
            <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {[
                { key: "ema9", label: "EMA 9", hasPeriod: true },
                { key: "ema21", label: "EMA 21", hasPeriod: true },
                { key: "ema50", label: "EMA 50", hasPeriod: true },
                { key: "ema200", label: "EMA 200", hasPeriod: true },
                { key: "vwap", label: "Session VWAP" },
                { key: "bollinger", label: "Bollinger Bands (20, 2)", hasPeriod: true },
                { key: "volume", label: "Volume Histogram" },
                { key: "rsi", label: "RSI Oscillator (Sub-pane)", hasPeriod: true },
                { key: "macd", label: "MACD (Sub-pane)" },
                { key: "atr", label: "ATR Volatility (Sub-pane)", hasPeriod: true },
                { key: "prevDayHL", label: "Previous Day High & Low (PDH/PDL)" },
                { key: "prevWeekHL", label: "Previous Week High & Low (PWH/PWL)" },
                { key: "sessionHL", label: "Asian / London / NY Session H & L" },
                { key: "supportResistance", label: "Support & Resistance Clusters" },
                { key: "equalHL", label: "Equal Highs & Lows (BSL/SSL)" },
                { key: "fvg", label: "Fair Value Gaps (FVG)" },
                { key: "orderBlocks", label: "Order Blocks (OB)" },
                { key: "liquiditySweeps", label: "Liquidity Sweep Markers" },
              ].map((item) => {
                const cfg: any = (indicators as any)[item.key];
                return (
                  <div
                    key={item.key}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                      cfg.enabled
                        ? "bg-amber-500/10 border-amber-500/30 text-white"
                        : "bg-slate-900/60 border-slate-800 text-slate-400"
                    }`}
                  >
                    <label className="flex items-center gap-2 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={cfg.enabled}
                        onChange={(e) =>
                          updateIndicators({
                            [item.key]: { ...cfg, enabled: e.target.checked },
                          } as any)
                        }
                        className="accent-amber-500"
                      />
                      <span>{item.label}</span>
                    </label>
                    {item.hasPeriod && (
                      <input
                        type="number"
                        min={2}
                        max={500}
                        value={cfg.period}
                        onChange={(e) =>
                          updateIndicators({
                            [item.key]: { ...cfg, period: Math.max(2, Number(e.target.value) || cfg.period) },
                          } as any)
                        }
                        className="w-14 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] font-mono text-amber-300"
                      />
                    )}
                  </div>
                );
              })}
            </div>
            <div className="px-5 py-3 border-t border-slate-800 flex items-center justify-between">
              <button
                onClick={() => updateIndicators(DEFAULT_INDICATOR_SETTINGS)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs text-slate-300"
              >
                Reset to Clean Defaults
              </button>
              <button
                onClick={() => setShowIndicatorsModal(false)}
                className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Gold Market Data Providers Modal */}
      {showProvidersModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0b101b] border border-sky-500/30 rounded-2xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-sky-300">Gold (XAUUSD) Data Providers & Free Limits</h3>
                <p className="text-[11px] text-slate-400">
                  Live diagnostics of historical & real-time data feeds without requiring cTrader approval.
                </p>
              </div>
              <button
                onClick={() => setShowProvidersModal(false)}
                className="text-slate-400 hover:text-white text-sm px-2 py-1"
              >
                ✕
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              {providersList.length === 0 ? (
                <div className="text-center py-6 text-slate-500">Checking live provider endpoints...</div>
              ) : (
                providersList.map((p) => (
                  <div key={p.id} className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white">{p.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                          p.status === "ACTIVE"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : p.status === "AVAILABLE"
                            ? "bg-sky-500/20 text-sky-300"
                            : p.status === "PENDING_APPROVAL" || p.status === "NEEDS_KEY"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                    <div className="text-slate-300">
                      <span className="text-slate-500">Limits:</span> {p.freeLimits}
                    </div>
                    <div className="text-slate-300">
                      <span className="text-slate-500">History:</span> {p.historicalDepth}
                    </div>
                    <div className="text-slate-300">
                      <span className="text-slate-500">Real-time:</span> {p.realtimeSupport}
                    </div>
                    <div className="text-[11px] text-slate-400 pt-0.5">{p.note}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
