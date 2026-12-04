"use client";

import React, { useState, useEffect, useCallback } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { Sidebar } from "@/components/layout/Sidebar";
import { BinaryLiveChart } from "@/components/binary/BinaryLiveChart";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  History,
  KeyRound,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Wallet,
  Zap,
  AlertTriangle,
} from "lucide-react";
import type { DerivCandle, DerivMarketSymbol } from "@/lib/derivClient";
import type { BinarySignalResult, BinaryStrategyId, BinaryStrategyMeta } from "@/lib/binaryStrategy";
import type {
  BinaryAccountMetrics,
  BinaryClosedTrade,
  BinaryOpenContract,
} from "@/lib/binaryDemoAccount";

interface BinaryConfigView {
  accountMode: "LOCAL" | "DERIV";
  derivAppId: string;
  derivApiToken: string;
  hasDerivToken: boolean;
  derivAccountInfo: {
    loginid: string;
    balance: number;
    currency: string;
    isVirtual: boolean;
    fullname?: string;
  } | null;
  autoTradeEnabled: boolean;
  symbol: string;
  expiryMinutes: 1 | 2 | 3 | 5;
  strategy: BinaryStrategyId;
  stakeUsd: number;
  stakeMode: "FIXED" | "CAPPED_MARTINGALE";
  martingaleMaxSteps: number;
  minConfidence: number;
  maxConcurrentTrades: number;
  cooldownSeconds: number;
  maxDailyLossUsd: number;
  maxDailyProfitUsd: number;
  maxConsecutiveLosses: number;
}

interface ActivityLogItem {
  id: string;
  timestamp: number;
  level: "INFO" | "TRADE" | "WARN" | "ERROR";
  message: string;
}

function formatCountdown(expiryTime: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((expiryTime - nowMs) / 1000));
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function BinaryTradingPage() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [config, setConfig] = useState<BinaryConfigView | null>(null);
  const [metrics, setMetrics] = useState<BinaryAccountMetrics | null>(null);
  const [openContracts, setOpenContracts] = useState<BinaryOpenContract[]>([]);
  const [closedTrades, setClosedTrades] = useState<BinaryClosedTrade[]>([]);
  const [candles, setCandles] = useState<DerivCandle[]>([]);
  const [signal, setSignal] = useState<BinarySignalResult | null>(null);
  const [activityLog, setActivityLog] = useState<ActivityLogItem[]>([]);
  const [symbols, setSymbols] = useState<DerivMarketSymbol[]>([]);
  const [strategies, setStrategies] = useState<BinaryStrategyMeta[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // UI state
  const [activeTab, setActiveTab] = useState<"history" | "settings" | "logs">("history");
  const [manualStake, setManualStake] = useState<number>(10);
  const [manualExpiry, setManualExpiry] = useState<1 | 2 | 3 | 5>(2);
  const [placingSide, setPlacingSide] = useState<"CALL" | "PUT" | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Settings form state
  const [derivAppId, setDerivAppId] = useState("1089");
  const [derivTokenInput, setDerivTokenInput] = useState("");
  const [strategyInput, setStrategyInput] = useState<BinaryStrategyId>("AUTO_ENSEMBLE");
  const [stakeInput, setStakeInput] = useState(10);
  const [stakeModeInput, setStakeModeInput] = useState<"FIXED" | "CAPPED_MARTINGALE">("FIXED");
  const [minConfidenceInput, setMinConfidenceInput] = useState(65);
  const [maxDailyLossInput, setMaxDailyLossInput] = useState(100);
  const [maxDailyProfitInput, setMaxDailyProfitInput] = useState(250);
  const [maxConsecLossInput, setMaxConsecLossInput] = useState(4);
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingDeriv, setTestingDeriv] = useState(false);

  const showToast = useCallback((type: "success" | "error", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4500);
  }, []);

  const fetchStatus = useCallback(async (quiet = false, symbolOverride?: string) => {
    if (!quiet) setRefreshing(true);
    try {
      const qs = symbolOverride ? `?symbol=${encodeURIComponent(symbolOverride)}` : "";
      const res = await fetch(`/api/binary/status${qs}`);
      const data = await res.json();
      if (data.success) {
        setConfig(data.config);
        setMetrics(data.metrics);
        setOpenContracts(data.openContracts || []);
        setClosedTrades(data.closedTrades || []);
        setCandles(data.candles || []);
        setSignal(data.signal || null);
        setActivityLog(data.activityLog || []);
        setSymbols(data.symbols || []);
        setStrategies(data.strategies || []);

        // Sync form defaults on first load
        setDerivAppId((prev) => (loading ? data.config.derivAppId : prev));
        setDerivTokenInput((prev) => (loading ? data.config.derivApiToken : prev));
        setStrategyInput((prev) => (loading ? data.config.strategy : prev));
        setStakeInput((prev) => (loading ? data.config.stakeUsd : prev));
        setManualStake((prev) => (loading ? data.config.stakeUsd : prev));
        setManualExpiry((prev) => (loading ? data.config.expiryMinutes : prev));
        setStakeModeInput((prev) => (loading ? data.config.stakeMode : prev));
        setMinConfidenceInput((prev) => (loading ? data.config.minConfidence : prev));
        setMaxDailyLossInput((prev) => (loading ? data.config.maxDailyLossUsd : prev));
        setMaxDailyProfitInput((prev) => (loading ? data.config.maxDailyProfitUsd : prev));
        setMaxConsecLossInput((prev) => (loading ? data.config.maxConsecutiveLosses : prev));
      }
    } catch (err) {
      console.error("Failed to fetch binary status:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [loading]);

  useEffect(() => {
    fetchStatus(false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Live 1s countdown clock for open contracts
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Poll live market + contract status every 6 seconds
  useEffect(() => {
    const t = setInterval(() => {
      fetchStatus(true);
    }, 6000);
    return () => clearInterval(t);
  }, [fetchStatus]);

  const updateConfigPatch = async (patch: Record<string, any>, successMessage?: string) => {
    try {
      const res = await fetch("/api/binary/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!data.success) {
        showToast("error", data.error || "Failed to update settings");
        return false;
      }
      if (successMessage) showToast("success", successMessage);
      await fetchStatus(true);
      return true;
    } catch {
      showToast("error", "Network error updating binary configuration");
      return false;
    }
  };

  const handleToggleAutoBot = async () => {
    if (!config) return;
    if (config.accountMode === "DERIV" && !config.hasDerivToken) {
      setActiveTab("settings");
      showToast("error", "Please connect your Deriv Demo/Live API Token in Settings first.");
      return;
    }
    const next = !config.autoTradeEnabled;
    await updateConfigPatch(
      { autoTradeEnabled: next },
      next ? "Auto-Trading Bot started!" : "Auto-Trading Bot paused."
    );
  };

  const handleAccountSwitch = async (mode: "LOCAL" | "DERIV") => {
    if (mode === "DERIV" && !config?.hasDerivToken) {
      setActiveTab("settings");
      showToast("error", "Enter your Deriv API Token below to switch to Deriv Account.");
      return;
    }
    await updateConfigPatch({ accountMode: mode }, `Switched to ${mode === "LOCAL" ? "Local Demo" : "Deriv"} Account`);
  };

  const handleSymbolChange = async (newSymbol: string) => {
    await updateConfigPatch({ symbol: newSymbol });
    await fetchStatus(false, newSymbol);
  };

  const handleExpiryChange = async (exp: 1 | 2 | 3 | 5) => {
    setManualExpiry(exp);
    await updateConfigPatch({ expiryMinutes: exp });
  };

  const handlePlaceManualTrade = async (direction: "CALL" | "PUT") => {
    if (!config) return;
    setPlacingSide(direction);
    try {
      const res = await fetch("/api/binary/trade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "place_trade",
          direction,
          symbol: config.symbol,
          expiryMinutes: manualExpiry,
          stakeUsd: manualStake,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        showToast("error", data.error || "Order failed");
      } else {
        showToast("success", `${direction} ${config.symbol} ($${manualStake}, ${manualExpiry}m) opened!`);
        await fetchStatus(true);
      }
    } catch {
      showToast("error", "Network error placing order");
    } finally {
      setPlacingSide(null);
    }
  };

  const handleResetLocal = async () => {
    try {
      const res = await fetch("/api/binary/trade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset_local", startingBalance: 10000 }),
      });
      const data = await res.json();
      if (data.success) {
        showToast("success", "Local Binary Demo Account reset to $10,000.00");
        await fetchStatus(true);
      }
    } catch {
      showToast("error", "Failed to reset local account");
    }
  };

  const handleTestDerivConnection = async () => {
    setTestingDeriv(true);
    try {
      const res = await fetch("/api/binary/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test_connection",
          derivAppId: derivAppId.trim() || "1089",
          derivApiToken: derivTokenInput.trim(),
        }),
      });
      const data = await res.json();
      if (!data.success) {
        showToast("error", data.error || "Deriv connection failed");
      } else {
        const info = data.accountInfo;
        showToast(
          "success",
          `Connected Deriv ${info.isVirtual ? "Demo" : "Real"} (${info.loginid}) • ${info.currency} ${info.balance.toFixed(2)}`
        );
        await fetchStatus(true);
      }
    } catch {
      showToast("error", "Failed to reach Deriv API");
    } finally {
      setTestingDeriv(false);
    }
  };

  const handleSaveAllSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    await updateConfigPatch(
      {
        derivAppId: derivAppId.trim() || "1089",
        derivApiToken: derivTokenInput.trim(),
        strategy: strategyInput,
        stakeUsd: Number(stakeInput) || 10,
        stakeMode: stakeModeInput,
        minConfidence: Number(minConfidenceInput) || 65,
        maxDailyLossUsd: Number(maxDailyLossInput) || 100,
        maxDailyProfitUsd: Number(maxDailyProfitInput) || 250,
        maxConsecutiveLosses: Number(maxConsecLossInput) || 4,
      },
      "Binary Bot & Deriv API settings saved!"
    );
    setSavingSettings(false);
  };

  const latestPrice = candles.length > 0 ? candles[candles.length - 1].close : 0;
  const prevPrice = candles.length > 1 ? candles[candles.length - 2].close : latestPrice;
  const priceUp = latestPrice >= prevPrice;
  const activeContractForChart = openContracts.find((c) => c.symbol === config?.symbol);

  return (
    <div className="min-h-screen flex flex-col bg-[#070b14] text-slate-100">
      <Navbar
        onOpenTradeModal={() => {}}
        onOpenCashflowModal={() => {}}
        onOpenGoalModal={() => {}}
        onRefresh={() => fetchStatus(false)}
      />

      <div className="flex-1 flex">
        <Sidebar />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full space-y-6">
          {/* Toast Notification */}
          {toast && (
            <div
              className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-2xl border backdrop-blur-xl shadow-2xl flex items-center gap-2.5 text-sm font-medium transition-all ${
                toast.type === "success"
                  ? "bg-emerald-950/90 border-emerald-500/40 text-emerald-200"
                  : "bg-rose-950/90 border-rose-500/40 text-rose-200"
              }`}
            >
              {toast.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              )}
              <span>{toast.text}</span>
            </div>
          )}

          {/* Hero Header */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-gradient-to-r from-slate-900/90 via-slate-900/70 to-indigo-950/40 border border-white/10 rounded-3xl p-5 sm:p-6 backdrop-blur-xl shadow-xl">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-cyan-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-cyan-500/20">
                  <Zap className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2">
                    Binary Algorithmic Studio
                    <span className="text-[11px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                      1m – 5m Deriv
                    </span>
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-400">
                    Clean, automated 1–5 minute binary options trading on your Local Demo or Deriv Account.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Account Mode Switcher */}
              <div className="inline-flex p-1 rounded-2xl bg-slate-950/80 border border-white/10">
                <button
                  onClick={() => handleAccountSwitch("LOCAL")}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                    config?.accountMode !== "DERIV"
                      ? "bg-gradient-to-r from-cyan-500/20 to-indigo-500/20 text-cyan-200 border border-cyan-500/30 shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Local Demo
                </button>
                <button
                  onClick={() => handleAccountSwitch("DERIV")}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
                    config?.accountMode === "DERIV"
                      ? "bg-gradient-to-r from-emerald-500/20 to-teal-500/20 text-emerald-200 border border-emerald-500/30 shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      config?.hasDerivToken ? "bg-emerald-400" : "bg-slate-500"
                    }`}
                  />
                  Deriv {config?.derivAccountInfo?.isVirtual === false ? "Real" : "Demo"}
                </button>
              </div>

              {/* Master Auto-Bot Toggle */}
              <button
                onClick={handleToggleAutoBot}
                disabled={loading}
                className={`px-5 py-2.5 rounded-2xl text-xs sm:text-sm font-bold transition-all flex items-center gap-2 shadow-lg ${
                  config?.autoTradeEnabled
                    ? "bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 shadow-emerald-500/25 hover:brightness-110"
                    : "bg-white text-slate-950 hover:bg-slate-200 shadow-white/10"
                }`}
              >
                {config?.autoTradeEnabled ? (
                  <>
                    <Pause className="w-4 h-4 fill-current" />
                    Auto-Bot Running
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    Start Auto-Bot
                  </>
                )}
              </button>

              <button
                onClick={() => fetchStatus(false)}
                className="p-2.5 rounded-2xl bg-slate-800/70 hover:bg-slate-800 border border-white/10 text-slate-300 transition-colors"
                title="Refresh Market & Status"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin text-cyan-400" : ""}`} />
              </button>
            </div>
          </div>

          {/* 4 Clean KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Balance Card */}
            <div className="bg-slate-900/60 border border-white/10 rounded-2xl p-4 backdrop-blur-md">
              <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                <span className="flex items-center gap-1.5 font-medium">
                  <Wallet className="w-3.5 h-3.5 text-cyan-400" />
                  {config?.accountMode === "DERIV" ? "Deriv Balance" : "Local Demo Balance"}
                </span>
                {config?.accountMode !== "DERIV" ? (
                  <button
                    onClick={handleResetLocal}
                    className="text-[11px] text-slate-400 hover:text-cyan-300 flex items-center gap-1 transition-colors"
                    title="Reset Local Demo to $10,000"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset
                  </button>
                ) : (
                  <span className="text-[11px] text-emerald-400 font-mono">
                    {config?.derivAccountInfo?.loginid || "Not Connected"}
                  </span>
                )}
              </div>
              <div className="text-2xl font-bold text-white tracking-tight">
                ${(metrics?.balance ?? 10000).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Open Stake: ${(metrics?.openExposureUsd ?? 0).toFixed(2)}
              </div>
            </div>

            {/* Win Rate */}
            <div className="bg-slate-900/60 border border-white/10 rounded-2xl p-4 backdrop-blur-md">
              <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                <span className="flex items-center gap-1.5 font-medium">
                  <Activity className="w-3.5 h-3.5 text-emerald-400" />
                  Win Rate
                </span>
                <span className="text-[11px] text-slate-400">
                  {metrics?.wins ?? 0}W / {metrics?.losses ?? 0}L
                </span>
              </div>
              <div className="text-2xl font-bold text-white tracking-tight">
                {(metrics?.winRatePct ?? 0).toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Total Settled: {metrics?.totalTrades ?? 0} contracts
              </div>
            </div>

            {/* Today's PnL */}
            <div className="bg-slate-900/60 border border-white/10 rounded-2xl p-4 backdrop-blur-md">
              <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                <span className="flex items-center gap-1.5 font-medium">
                  <TrendingUp className="w-3.5 h-3.5 text-indigo-400" />
                  Today&apos;s Net PnL
                </span>
                <span className="text-[11px] text-slate-400">UTC Day</span>
              </div>
              <div
                className={`text-2xl font-bold tracking-tight ${
                  (metrics?.todayNetPnl ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {(metrics?.todayNetPnl ?? 0) >= 0 ? "+" : ""}${(metrics?.todayNetPnl ?? 0).toFixed(2)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                All-time: {(metrics?.totalNetPnl ?? 0) >= 0 ? "+" : ""}${(metrics?.totalNetPnl ?? 0).toFixed(2)}
              </div>
            </div>

            {/* Strategy Status */}
            <div className="bg-slate-900/60 border border-white/10 rounded-2xl p-4 backdrop-blur-md">
              <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                <span className="flex items-center gap-1.5 font-medium">
                  <Bot className="w-3.5 h-3.5 text-amber-400" />
                  Active Strategy
                </span>
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                    config?.autoTradeEnabled
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {config?.autoTradeEnabled ? "AUTO ON" : "MANUAL"}
                </span>
              </div>
              <div className="text-base font-bold text-white truncate">
                {strategies.find((s) => s.id === config?.strategy)?.name || "Auto Ensemble"}
              </div>
              <div className="text-[11px] text-slate-400 mt-1.5">
                Stake: ${config?.stakeUsd ?? 10} · Expiry: {config?.expiryMinutes ?? 2}m · Min Conf: {config?.minConfidence ?? 65}%
              </div>
            </div>
          </div>

          {/* Main Workspace: Chart (Left) + Signal & Quick Execution (Right) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Column: Chart + Active Contracts */}
            <div className="lg:col-span-8 space-y-4">
              <div className="bg-slate-900/60 border border-white/10 rounded-3xl p-4 sm:p-5 backdrop-blur-md space-y-4">
                {/* Market & Expiry Bar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 flex-wrap">
                    <select
                      value={config?.symbol || "R_100"}
                      onChange={(e) => handleSymbolChange(e.target.value)}
                      className="bg-slate-950/90 border border-white/15 rounded-xl px-3 py-2 text-sm font-semibold text-white focus:outline-none focus:border-cyan-400"
                    >
                      {symbols.map((s) => (
                        <option key={s.symbol} value={s.symbol}>
                          {s.label} ({s.symbol})
                        </option>
                      ))}
                    </select>

                    <div className="flex items-center gap-1.5 bg-slate-950/80 border border-white/10 rounded-xl p-1">
                      {([1, 2, 3, 5] as const).map((m) => (
                        <button
                          key={m}
                          onClick={() => handleExpiryChange(m)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                            manualExpiry === m
                              ? "bg-cyan-500 text-slate-950"
                              : "text-slate-400 hover:text-white"
                          }`}
                        >
                          {m}m
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-baseline gap-2">
                    <span className="text-xs text-slate-400">Live Spot</span>
                    <span
                      className={`text-xl font-mono font-bold ${
                        priceUp ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {latestPrice > 0 ? latestPrice.toFixed(4) : "—"}
                    </span>
                  </div>
                </div>

                {/* Live Candlestick Chart */}
                <BinaryLiveChart
                  candles={candles}
                  symbol={config?.symbol || "R_100"}
                  entrySpot={activeContractForChart?.entrySpot}
                  direction={activeContractForChart?.direction}
                />
              </div>

              {/* Active Open Contracts */}
              {openContracts.length > 0 && (
                <div className="bg-slate-900/60 border border-cyan-500/25 rounded-3xl p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Clock className="w-4 h-4 text-cyan-400 animate-pulse" />
                      Active Contracts ({openContracts.length})
                    </h3>
                    <span className="text-[11px] text-slate-400">Auto-settling at expiry</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {openContracts.map((c) => {
                      const spot = c.symbol === config?.symbol && latestPrice > 0 ? latestPrice : c.currentSpot;
                      const inMoney =
                        (c.direction === "CALL" && spot > c.entrySpot) ||
                        (c.direction === "PUT" && spot < c.entrySpot);
                      return (
                        <div
                          key={c.id}
                          className={`p-3.5 rounded-2xl border transition-all ${
                            inMoney
                              ? "bg-emerald-950/30 border-emerald-500/35"
                              : "bg-rose-950/25 border-rose-500/30"
                          }`}
                        >
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <span
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                                  c.direction === "CALL"
                                    ? "bg-emerald-500/20 text-emerald-300"
                                    : "bg-rose-500/20 text-rose-300"
                                }`}
                              >
                                {c.direction}
                              </span>
                              <span className="text-xs font-bold text-white">{c.symbol}</span>
                              <span className="text-[11px] text-slate-400">{c.durationMinutes}m</span>
                            </div>
                            <span className="font-mono text-sm font-bold text-cyan-300">
                              {formatCountdown(c.expiryTime, nowMs)}
                            </span>
                          </div>

                          <div className="flex items-center justify-between text-xs text-slate-300">
                            <span>
                              Entry: <strong className="font-mono">{c.entrySpot.toFixed(4)}</strong>
                            </span>
                            <span>
                              Now: <strong className="font-mono">{spot.toFixed(4)}</strong>
                            </span>
                          </div>

                          <div className="flex items-center justify-between mt-2 pt-2 border-t border-white/10 text-[11px]">
                            <span className="text-slate-400">
                              Stake ${c.stakeUsd.toFixed(2)} → Payout ${c.potentialPayoutUsd.toFixed(2)}
                            </span>
                            <span
                              className={`font-bold ${
                                inMoney ? "text-emerald-400" : "text-rose-400"
                              }`}
                            >
                              {inMoney ? "IN THE MONEY" : "OUT OF MONEY"}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Algorithmic Signal + Manual Quick Trade */}
            <div className="lg:col-span-4 space-y-4">
              {/* Algorithmic Signal Card */}
              <div className="bg-slate-900/60 border border-white/10 rounded-3xl p-5 backdrop-blur-md space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
                    Algorithmic Signal
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {signal?.strategyUsed?.replace("_", " ") || "SCANNING"}
                  </span>
                </div>

                {/* Big Direction Verdict */}
                <div
                  className={`p-4 rounded-2xl border flex items-center justify-between ${
                    signal?.direction === "CALL"
                      ? "bg-emerald-500/10 border-emerald-500/30"
                      : signal?.direction === "PUT"
                      ? "bg-rose-500/10 border-rose-500/30"
                      : "bg-slate-950/60 border-white/10"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-11 h-11 rounded-2xl flex items-center justify-center ${
                        signal?.direction === "CALL"
                          ? "bg-emerald-500 text-slate-950"
                          : signal?.direction === "PUT"
                          ? "bg-rose-500 text-white"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {signal?.direction === "CALL" ? (
                        <TrendingUp className="w-6 h-6" />
                      ) : signal?.direction === "PUT" ? (
                        <TrendingDown className="w-6 h-6" />
                      ) : (
                        <Cpu className="w-5 h-5" />
                      )}
                    </div>
                    <div>
                      <div className="text-lg font-extrabold text-white">
                        {signal?.direction === "CALL"
                          ? "RISE (CALL)"
                          : signal?.direction === "PUT"
                          ? "FALL (PUT)"
                          : "SCANNING"}
                      </div>
                      <div className="text-xs text-slate-400">
                        Recommended Expiry: {signal?.recommendedExpiryMinutes ?? manualExpiry}m
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-bold text-white">
                      {signal?.confidence ?? 0}%
                    </div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">
                      Confidence
                    </div>
                  </div>
                </div>

                {/* Indicator Pills */}
                {signal?.indicators && (
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-slate-950/70 border border-white/5 rounded-xl p-2">
                      <div className="text-[10px] text-slate-400">RSI(7)</div>
                      <div className="text-xs font-bold font-mono text-white">
                        {signal.indicators.rsi7}
                      </div>
                    </div>
                    <div className="bg-slate-950/70 border border-white/5 rounded-xl p-2">
                      <div className="text-[10px] text-slate-400">Stoch K</div>
                      <div className="text-xs font-bold font-mono text-white">
                        {signal.indicators.stochK}
                      </div>
                    </div>
                    <div className="bg-slate-950/70 border border-white/5 rounded-xl p-2">
                      <div className="text-[10px] text-slate-400">Trend</div>
                      <div className="text-xs font-bold text-cyan-300">
                        {signal.indicators.emaTrend}
                      </div>
                    </div>
                  </div>
                )}

                {/* Reasons */}
                <div className="space-y-1.5">
                  {(signal?.reasons || ["Analyzing 1m market structure..."]).slice(0, 3).map((r, i) => (
                    <div key={i} className="text-xs text-slate-300 flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 mt-1.5 shrink-0" />
                      <span>{r}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Quick Manual Trade Card */}
              <div className="bg-slate-900/60 border border-white/10 rounded-3xl p-5 backdrop-blur-md space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Quick Manual Execution
                  </span>
                  <span className="text-[11px] text-emerald-400 font-medium">
                    ~{symbols.find((s) => s.symbol === config?.symbol)?.defaultPayoutPct ?? 90}% Payout
                  </span>
                </div>

                <div>
                  <label className="text-xs text-slate-400 block mb-1.5">Stake Amount (USD)</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      value={manualStake}
                      onChange={(e) => setManualStake(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full bg-slate-950/90 border border-white/15 rounded-xl px-3 py-2 text-sm font-mono font-bold text-white focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 mt-2">
                    {[5, 10, 25, 50, 100].map((amt) => (
                      <button
                        key={amt}
                        onClick={() => setManualStake(amt)}
                        className={`flex-1 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                          manualStake === amt
                            ? "bg-cyan-500/20 border-cyan-500/40 text-cyan-200"
                            : "bg-slate-950/60 border-white/10 text-slate-400 hover:text-white"
                        }`}
                      >
                        ${amt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <button
                    onClick={() => handlePlaceManualTrade("CALL")}
                    disabled={placingSide !== null}
                    className="py-3.5 px-4 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 hover:brightness-110 text-slate-950 font-bold text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-500/20 transition-all disabled:opacity-50"
                  >
                    <ArrowUpRight className="w-4 h-4 stroke-[2.5]" />
                    {placingSide === "CALL" ? "Buying..." : "CALL / Rise"}
                  </button>
                  <button
                    onClick={() => handlePlaceManualTrade("PUT")}
                    disabled={placingSide !== null}
                    className="py-3.5 px-4 rounded-2xl bg-gradient-to-br from-rose-500 to-pink-600 hover:brightness-110 text-white font-bold text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-rose-500/20 transition-all disabled:opacity-50"
                  >
                    <ArrowDownRight className="w-4 h-4 stroke-[2.5]" />
                    {placingSide === "PUT" ? "Buying..." : "PUT / Fall"}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Clean Bottom Tabs: History | Deriv API & Bot Settings | Activity Log */}
          <div className="bg-slate-900/60 border border-white/10 rounded-3xl p-5 backdrop-blur-md space-y-4">
            <div className="flex items-center gap-2 border-b border-white/10 pb-3 overflow-x-auto">
              <button
                onClick={() => setActiveTab("history")}
                className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap ${
                  activeTab === "history"
                    ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <History className="w-3.5 h-3.5" />
                Trade History ({closedTrades.length})
              </button>
              <button
                onClick={() => setActiveTab("settings")}
                className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap ${
                  activeTab === "settings"
                    ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Settings className="w-3.5 h-3.5" />
                Deriv API & Bot Settings
              </button>
              <button
                onClick={() => setActiveTab("logs")}
                className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap ${
                  activeTab === "logs"
                    ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                Activity Log ({activityLog.length})
              </button>
            </div>

            {/* Tab 1: Trade History */}
            {activeTab === "history" && (
              <div className="overflow-x-auto">
                {closedTrades.length === 0 ? (
                  <div className="text-center py-10 text-sm text-slate-400">
                    No settled binary contracts yet. Start the Auto-Bot or place a quick manual CALL/PUT trade above!
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-slate-400 border-b border-white/10">
                        <th className="pb-2.5 font-medium">Time</th>
                        <th className="pb-2.5 font-medium">Symbol</th>
                        <th className="pb-2.5 font-medium">Type</th>
                        <th className="pb-2.5 font-medium">Expiry</th>
                        <th className="pb-2.5 font-medium">Entry → Exit</th>
                        <th className="pb-2.5 font-medium">Stake</th>
                        <th className="pb-2.5 font-medium">Strategy</th>
                        <th className="pb-2.5 font-medium text-right">Result / PnL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {closedTrades.map((t) => (
                        <tr key={t.id} className="hover:bg-white/[0.02]">
                          <td className="py-3 text-slate-400 whitespace-nowrap">
                            {new Date(t.settledTime).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                              second: "2-digit",
                            })}
                          </td>
                          <td className="py-3 font-semibold text-white">{t.symbol}</td>
                          <td className="py-3">
                            <span
                              className={`px-2 py-0.5 rounded-md font-bold text-[11px] ${
                                t.direction === "CALL"
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : "bg-rose-500/15 text-rose-300"
                              }`}
                            >
                              {t.direction}
                            </span>
                          </td>
                          <td className="py-3 text-slate-300">{t.durationMinutes}m</td>
                          <td className="py-3 font-mono text-slate-300">
                            {t.entrySpot.toFixed(4)} → {t.exitSpot.toFixed(4)}
                          </td>
                          <td className="py-3 font-mono text-slate-300">${t.stakeUsd.toFixed(2)}</td>
                          <td className="py-3 text-slate-400">{t.strategy}</td>
                          <td className="py-3 text-right font-mono font-bold">
                            <span
                              className={
                                t.result === "WIN"
                                  ? "text-emerald-400"
                                  : t.result === "LOSS"
                                  ? "text-rose-400"
                                  : "text-slate-300"
                              }
                            >
                              {t.result} ({t.netPnlUsd >= 0 ? "+" : ""}${t.netPnlUsd.toFixed(2)})
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {/* Tab 2: Deriv API & Bot Settings */}
            {activeTab === "settings" && (
              <form onSubmit={handleSaveAllSettings} className="space-y-6">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Deriv API Credentials */}
                  <div className="bg-slate-950/60 border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-bold text-white flex items-center gap-2">
                        <KeyRound className="w-4 h-4 text-cyan-400" />
                        Deriv API Credentials (Free Demo or Real)
                      </h4>
                      {config?.hasDerivToken && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          Token Saved
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400">
                      Create a free API token on <strong>app.deriv.com/account/api-token</strong> (enable Read + Trade scopes). You can use App ID <code className="text-cyan-300">1089</code> or your own registered Deriv App ID.
                    </p>

                    <div className="space-y-3">
                      <div>
                        <label className="text-xs text-slate-300 block mb-1">Deriv App ID</label>
                        <input
                          type="text"
                          value={derivAppId}
                          onChange={(e) => setDerivAppId(e.target.value)}
                          placeholder="1089"
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-400"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-slate-300 block mb-1">Deriv API Token</label>
                        <input
                          type="password"
                          value={derivTokenInput}
                          onChange={(e) => setDerivTokenInput(e.target.value)}
                          placeholder="Paste your Deriv Demo/Real API token"
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-400"
                        />
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleTestDerivConnection}
                          disabled={testingDeriv}
                          className="px-4 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 text-xs font-semibold transition-colors"
                        >
                          {testingDeriv ? "Testing..." : "Test & Connect Deriv"}
                        </button>
                        {config?.hasDerivToken && (
                          <button
                            type="button"
                            onClick={() => updateConfigPatch({ action: "disconnect_deriv" }, "Deriv account disconnected")}
                            className="px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/20 text-xs font-semibold transition-colors"
                          >
                            Disconnect
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Algorithmic Strategy & Risk Guards */}
                  <div className="bg-slate-950/60 border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
                    <h4 className="text-sm font-bold text-white flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-400" />
                      Algorithm & Risk Protection
                    </h4>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="sm:col-span-2">
                        <label className="text-xs text-slate-300 block mb-1">Binary Strategy</label>
                        <select
                          value={strategyInput}
                          onChange={(e) => setStrategyInput(e.target.value as BinaryStrategyId)}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-400"
                        >
                          {strategies.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.name} ({st.expiryRange})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-xs text-slate-300 block mb-1">Base Stake ($)</label>
                        <input
                          type="number"
                          min={1}
                          max={10000}
                          value={stakeInput}
                          onChange={(e) => setStakeInput(Number(e.target.value) || 10)}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-sm text-white"
                        />
                      </div>

                      <div>
                        <label className="text-xs text-slate-300 block mb-1">Stake Sizing</label>
                        <select
                          value={stakeModeInput}
                          onChange={(e) => setStakeModeInput(e.target.value as "FIXED" | "CAPPED_MARTINGALE")}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-sm text-white"
                        >
                          <option value="FIXED">Fixed Stake (Safest)</option>
                          <option value="CAPPED_MARTINGALE">Capped Recovery (Max 2 Steps)</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-xs text-slate-300 block mb-1">Min Signal Confidence (%)</label>
                        <input
                          type="number"
                          min={50}
                          max={95}
                          value={minConfidenceInput}
                          onChange={(e) => setMinConfidenceInput(Number(e.target.value) || 65)}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-sm text-white"
                        />
                      </div>

                      <div>
                        <label className="text-xs text-slate-300 block mb-1">Max Consecutive Losses</label>
                        <input
                          type="number"
                          min={1}
                          max={15}
                          value={maxConsecLossInput}
                          onChange={(e) => setMaxConsecLossInput(Number(e.target.value) || 4)}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-sm text-white"
                        />
                      </div>

                      <div>
                        <label className="text-xs text-slate-300 block mb-1">Daily Loss Limit ($)</label>
                        <input
                          type="number"
                          min={10}
                          value={maxDailyLossInput}
                          onChange={(e) => setMaxDailyLossInput(Number(e.target.value) || 100)}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-sm text-white"
                        />
                      </div>

                      <div>
                        <label className="text-xs text-slate-300 block mb-1">Daily Profit Target ($)</label>
                        <input
                          type="number"
                          min={10}
                          value={maxDailyProfitInput}
                          onChange={(e) => setMaxDailyProfitInput(Number(e.target.value) || 250)}
                          className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-sm text-white"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="px-6 py-2.5 rounded-2xl bg-gradient-to-r from-cyan-500 to-indigo-500 text-white text-sm font-bold hover:brightness-110 transition-all shadow-lg shadow-cyan-500/20 disabled:opacity-50"
                  >
                    {savingSettings ? "Saving..." : "Save Binary Settings"}
                  </button>
                </div>
              </form>
            )}

            {/* Tab 3: Activity Log */}
            {activeTab === "logs" && (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {activityLog.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-400">
                    No bot activity logged yet.
                  </div>
                ) : (
                  activityLog.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-start gap-3 text-xs p-2.5 rounded-xl bg-slate-950/60 border border-white/5"
                    >
                      <span className="text-slate-500 font-mono shrink-0">
                        {new Date(entry.timestamp).toLocaleTimeString()}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                          entry.level === "TRADE"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : entry.level === "WARN"
                            ? "bg-amber-500/15 text-amber-300"
                            : entry.level === "ERROR"
                            ? "bg-rose-500/15 text-rose-300"
                            : "bg-cyan-500/15 text-cyan-300"
                        }`}
                      >
                        {entry.level}
                      </span>
                      <span className="text-slate-300">{entry.message}</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
