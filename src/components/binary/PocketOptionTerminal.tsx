"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Flame,
  HelpCircle,
  Keyboard,
  Loader2,
  Plug,
  PowerOff,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Trophy,
  Wifi,
  WifiOff,
  Zap,
} from "lucide-react";

export type PocketOptionAccountMode = "DEMO" | "REAL" | "TOURNAMENT";

interface BridgeOrder {
  orderId: string;
  asset: string;
  direction: "CALL" | "PUT";
  amount: number;
  durationSec: number;
  accountMode: PocketOptionAccountMode;
  status: string;
  profit: number;
  openedAt: string;
  expiresAt: string;
  closedAt?: string;
}

interface BridgeLog {
  ts: string;
  level: string;
  message: string;
}

interface BridgeSnapshot {
  bridgeOnline?: boolean;
  connected?: boolean;
  connecting?: boolean;
  accountMode?: PocketOptionAccountMode;
  tournamentId?: string | null;
  uid?: number;
  balance?: number;
  currency?: string;
  uptimeSec?: number;
  lastError?: string | null;
  orders?: BridgeOrder[];
  logs?: BridgeLog[];
  error?: string;
}

interface PoConfigView {
  accountMode: PocketOptionAccountMode;
  hasSsid: boolean;
  maskedSsid: string;
  tournamentId: string;
  activeSymbol: string;
  defaultStakeUsd: number;
  defaultDurationSec: number;
}

interface PocketOptionTerminalProps {
  onExitPocketOption: () => void;
}

const FOREX_PAIRS = [
  "EURUSD",
  "GBPUSD",
  "USDJPY",
  "EURJPY",
  "AUDUSD",
  "USDCAD",
  "USDCHF",
  "NZDUSD",
  "XAUUSD",
];

const EXPIRY_PRESETS = [
  { label: "5s", sec: 5 },
  { label: "15s", sec: 15 },
  { label: "30s", sec: 30 },
  { label: "1m", sec: 60 },
  { label: "2m", sec: 120 },
  { label: "3m", sec: 180 },
  { label: "5m", sec: 300 },
  { label: "15m", sec: 900 },
];

const STAKE_PRESETS = [1, 2, 5, 10, 25, 50];

function toTradingViewSymbol(asset: string): string {
  const clean = asset.replace(/_otc$/i, "").replace(/^#/, "").toUpperCase();
  if (clean === "XAUUSD") return "OANDA:XAUUSD";
  if (clean === "XAGUSD") return "OANDA:XAGUSD";
  return `FX:${clean}`;
}

export function PocketOptionTerminal({ onExitPocketOption }: PocketOptionTerminalProps) {
  const [config, setConfig] = useState<PoConfigView | null>(null);
  const [bridge, setBridge] = useState<BridgeSnapshot | null>(null);
  const [accountMode, setAccountMode] = useState<PocketOptionAccountMode>("TOURNAMENT");
  const [ssidInput, setSsidInput] = useState("");
  const [showSsid, setShowSsid] = useState(false);
  const [tournamentIdInput, setTournamentIdInput] = useState("");
  const [showGuide, setShowGuide] = useState(false);

  const [otcEnabled, setOtcEnabled] = useState(false);
  const [basePair, setBasePair] = useState("EURUSD");
  const [customAsset, setCustomAsset] = useState("");
  const [stakeUsd, setStakeUsd] = useState(5);
  const [durationSec, setDurationSec] = useState(60);
  const [tvInterval, setTvInterval] = useState("1");
  const [hotkeysEnabled, setHotkeysEnabled] = useState(false);

  const [connecting, setConnecting] = useState(false);
  const [placingSide, setPlacingSide] = useState<"CALL" | "PUT" | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  // Shared strategy engine (same 14 strategies + risk guards as the Deriv desk), pointed at
  // Pocket Option through the bridge. null = not loaded yet.
  const [engine, setEngine] = useState<
    { autoTradeEnabled: boolean; aiState: string; accountMode: string; radar: Array<{ symbol: string; direction: string; confidence: number; strategyUsed: string; timeframe: string }> } | null
  >(null);
  const [engineBusy, setEngineBusy] = useState(false);
  const tvContainerRef = useRef<HTMLDivElement | null>(null);

  const activeAsset = useMemo(() => {
    if (customAsset.trim()) return customAsset.trim();
    return otcEnabled ? `${basePair}_otc` : basePair;
  }, [basePair, otcEnabled, customAsset]);

  const showToast = useCallback((type: "ok" | "err", msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 4500);
  }, []);

  // Shared engine status: only meaningful here when the engine is pointed at Pocket Option.
  const fetchEngine = useCallback(async () => {
    try {
      const res = await fetch("/api/binary/config", { cache: "no-store" });
      const data = await res.json();
      if (!data?.config) return;
      if (data.config.accountMode !== "POCKET_OPTION") {
        setEngine({ autoTradeEnabled: false, aiState: "DERIV DESK", accountMode: data.config.accountMode, radar: [] });
        return;
      }
      const st = await fetch("/api/binary/status?light=1", { cache: "no-store" });
      const sd = await st.json();
      setEngine({
        autoTradeEnabled: Boolean(data.config.autoTradeEnabled),
        aiState: sd?.aiState || (data.config.autoTradeEnabled ? "SCANNING" : "STANDBY"),
        accountMode: "POCKET_OPTION",
        radar: Array.isArray(sd?.radar) ? sd.radar.slice(0, 5) : [],
      });
    } catch {
      // transient poll error — the next tick retries
    }
  }, []);

  const toggleEngine = useCallback(async () => {
    setEngineBusy(true);
    try {
      const engage = !engine?.autoTradeEnabled;
      const res = await fetch("/api/binary/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountMode: "POCKET_OPTION",
          activeSymbol: activeAsset,
          autoTradeEnabled: engage,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data?.error || "Config update failed");
      showToast("ok", engage ? "AI Autopilot ENGAGED on Pocket Option" : "AI Autopilot disengaged");
      await fetchEngine();
    } catch (err: any) {
      showToast("err", err?.message || "Engine toggle failed");
    } finally {
      setEngineBusy(false);
    }
  }, [engine?.autoTradeEnabled, activeAsset, fetchEngine, showToast]);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/pocket-option/status", { cache: "no-store" });
      const data = await res.json();
      if (data.config) {
        setConfig(data.config);
        setAccountMode(data.config.accountMode);
        if (data.config.tournamentId && !tournamentIdInput) {
          setTournamentIdInput(data.config.tournamentId);
        }
      }
      if (data.bridge) {
        setBridge(data.bridge);
      }
    } catch {
      // ignore transient poll error
    }
  }, [tournamentIdInput]);

  useEffect(() => {
    fetchStatus();
    const poll = setInterval(fetchStatus, 2500);
    const clock = setInterval(() => setNowMs(Date.now()), 1000);
    const enginePoll = setInterval(fetchEngine, 15000);
    fetchEngine();
    return () => {
      clearInterval(poll);
      clearInterval(clock);
      clearInterval(enginePoll);
      clearInterval(clock);
    };
  }, [fetchStatus]);

  // Embed TradingView Advanced Chart for fast Forex analysis
  useEffect(() => {
    const container = tvContainerRef.current;
    if (!container) return;
    container.innerHTML = "";
    const script = document.createElement("script");
    script.src = "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
    script.type = "text/javascript";
    script.async = true;
    script.innerHTML = JSON.stringify({
      autosize: true,
      symbol: toTradingViewSymbol(activeAsset),
      interval: tvInterval,
      timezone: "Etc/UTC",
      theme: "dark",
      style: "1",
      locale: "en",
      backgroundColor: "rgba(7, 9, 14, 1)",
      gridColor: "rgba(56, 189, 248, 0.06)",
      allow_symbol_change: true,
      hide_top_toolbar: false,
      hide_legend: false,
      save_image: false,
      calendar: false,
      support_host: "https://www.tradingview.com",
    });
    container.appendChild(script);
  }, [activeAsset, tvInterval]);

  const handleConnect = async (modeOverride?: PocketOptionAccountMode, isSwitch = false) => {
    const targetMode = modeOverride ?? accountMode;
    setConnecting(true);
    try {
      const res = await fetch("/api/pocket-option/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: isSwitch ? "switch_mode" : "connect",
          ssid: ssidInput.trim() || undefined,
          accountMode: targetMode,
          tournamentId: tournamentIdInput.trim() || undefined,
          activeSymbol: activeAsset,
          defaultStakeUsd: stakeUsd,
          defaultDurationSec: durationSec,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("err", data.error || "Failed to connect to Pocket Option");
      } else {
        setConfig(data.config);
        setBridge(data.bridge);
        setAccountMode(targetMode);
        setSsidInput("");
        showToast("ok", `Connected to Pocket Option (${targetMode})`);
      }
    } catch {
      showToast("err", "Network error connecting to Pocket Option bridge");
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      const res = await fetch("/api/pocket-option/disconnect", { method: "POST" });
      const data = await res.json();
      if (data.bridge) setBridge(data.bridge);
      showToast("ok", "Disconnected from Pocket Option");
    } catch {
      showToast("err", "Failed to disconnect");
    }
  };

  const handleSwitchMode = async (mode: PocketOptionAccountMode) => {
    setAccountMode(mode);
    if (bridge?.connected || config?.hasSsid) {
      await handleConnect(mode, true);
    } else {
      await fetch("/api/pocket-option/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_prefs", accountMode: mode }),
      });
    }
  };

  const handleTrade = useCallback(
    async (direction: "CALL" | "PUT") => {
      if (!bridge?.connected) {
        showToast("err", "Connect your Pocket Option SSID first.");
        return;
      }
      if (placingSide) return;
      setPlacingSide(direction);
      try {
        const res = await fetch("/api/pocket-option/trade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            asset: activeAsset,
            direction,
            amount: Number(stakeUsd),
            durationSec: Number(durationSec),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          showToast("err", data.error || "Order rejected");
        } else {
          showToast("ok", `${direction} $${stakeUsd} on ${activeAsset} (${durationSec}s) executed`);
          await fetchStatus();
        }
      } catch {
        showToast("err", "Trade execution request failed");
      } finally {
        setPlacingSide(null);
      }
    },
    [activeAsset, bridge?.connected, durationSec, fetchStatus, placingSide, showToast, stakeUsd]
  );

  // Optional Shift+Up / Shift+Down hotkeys for instant execution
  useEffect(() => {
    if (!hotkeysEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.shiftKey) return;
      if (e.key === "ArrowUp") {
        e.preventDefault();
        handleTrade("CALL");
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        handleTrade("PUT");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleTrade, hotkeysEnabled]);

  const orders = bridge?.orders || [];
  const activeOrders = orders.filter((o) => o.status === "ACTIVE");
  const closedOrders = orders.filter((o) => o.status !== "ACTIVE");
  const wonCount = closedOrders.filter((o) => o.status === "WON").length;
  const settledCount = closedOrders.filter((o) => o.status === "WON" || o.status === "LOST").length;
  const winRate = settledCount > 0 ? Math.round((wonCount / settledCount) * 100) : 0;
  const netPnl = closedOrders.reduce((acc, o) => acc + (Number(o.profit) || 0), 0);
  const balance = Number(bridge?.balance ?? 0);

  return (
    <div className="min-h-screen bg-[#06080D] text-slate-100">
      <main className="p-4 sm:p-6 max-w-[1640px] mx-auto space-y-5">
        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl border text-xs font-semibold shadow-2xl backdrop-blur-xl flex items-center gap-2 ${
              toast.type === "ok"
                ? "bg-emerald-950/90 border-emerald-500/50 text-emerald-200"
                : "bg-rose-950/90 border-rose-500/50 text-rose-200"
            }`}
          >
            {toast.type === "ok" ? <CheckCircle2 className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
            {toast.msg}
          </div>
        )}

        {/* POCKET OPTION DEDICATED HEADER */}
        <header className="bg-[#0D111A]/95 border border-amber-500/30 rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-[0_0_50px_rgba(245,158,11,0.08)] flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <button
              onClick={onExitPocketOption}
              className="px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-slate-300 hover:text-[#00F0FF] hover:border-[#00F0FF]/40 transition-colors flex items-center gap-1.5 text-xs font-semibold"
              title="Return to Deriv Binary Desk"
            >
              <ArrowLeft className="w-4 h-4" />
              Deriv Desk
            </button>

            <div className="w-11 h-11 rounded-2xl bg-amber-500/10 border border-amber-400/40 flex items-center justify-center shadow-[0_0_25px_rgba(245,158,11,0.2)] shrink-0">
              <Trophy className="w-5 h-5 text-amber-400" />
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                  POCKET OPTION TOURNAMENT DESK
                </h1>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                    accountMode === "TOURNAMENT"
                      ? "bg-amber-500/15 border-amber-400/40 text-amber-300"
                      : accountMode === "REAL"
                        ? "bg-rose-500/15 border-rose-400/40 text-rose-300"
                        : "bg-cyan-500/15 border-cyan-400/40 text-cyan-300"
                  }`}
                >
                  {accountMode === "TOURNAMENT"
                    ? "TOURNAMENT MODE"
                    : accountMode === "REAL"
                      ? "REAL ACCOUNT"
                      : "DEMO ACCOUNT"}
                </span>
                <span
                  className={`flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                    bridge?.connected
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-rose-500/30 bg-rose-500/10 text-rose-300"
                  }`}
                >
                  {bridge?.connected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                  {bridge?.connected ? `PO LIVE (${bridge.uptimeSec || 0}s)` : "PO DISCONNECTED"}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Dedicated Pocket Option WebSocket Execution • Tournament, Demo & Real Account Support • TradingView Forex Desk
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* 3-Way Pocket Option Account Switcher */}
            <div className="inline-flex p-1 rounded-xl bg-[#07090E] border border-amber-500/20">
              {(
                [
                  { id: "TOURNAMENT", label: "Tournament" },
                  { id: "DEMO", label: "Demo" },
                  { id: "REAL", label: "Real (Normal)" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  onClick={() => handleSwitchMode(m.id)}
                  disabled={connecting}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all ${
                    accountMode === m.id
                      ? m.id === "TOURNAMENT"
                        ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                        : m.id === "REAL"
                          ? "bg-rose-500/20 text-rose-300 border border-rose-400/40"
                          : "bg-cyan-500/20 text-cyan-300 border border-cyan-400/40"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              onClick={fetchStatus}
              className="p-2 rounded-xl bg-[#07090E] border border-white/10 text-slate-300 hover:text-amber-300"
              title="Refresh Pocket Option Status"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* AI AUTOPILOT — the shared strategy engine, pointed at Pocket Option */}
        <section className="bg-[#0D111A]/95 border border-amber-500/25 rounded-2xl p-4 backdrop-blur-xl">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Flame className="w-4 h-4 text-amber-400" />
                <h2 className="text-sm font-bold text-white">AI AUTOPILOT</h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                    engine?.accountMode === "POCKET_OPTION" && engine?.autoTradeEnabled
                      ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                      : "bg-slate-500/15 border-slate-500/30 text-slate-300"
                  }`}
                >
                  {engine?.accountMode === "POCKET_OPTION" ? engine?.aiState || "STANDBY" : "NOT POINTED AT PO"}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Same engine as the Deriv desk: all 14 strategies, martingale recovery, news blackout,
                daily SL/TP & Telegram alerts — executing on {activeAsset} through your Pocket Option session.
              </p>
            </div>
            <button
              onClick={toggleEngine}
              disabled={engineBusy}
              className={`px-5 py-2 rounded-xl text-xs font-bold tracking-wide transition-all disabled:opacity-50 ${
                engine?.accountMode === "POCKET_OPTION" && engine?.autoTradeEnabled
                  ? "bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30"
                  : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30"
              }`}
            >
              {engineBusy ? "..." : engine?.accountMode === "POCKET_OPTION" && engine?.autoTradeEnabled ? "DISENGAGE" : "ENGAGE AI ON PO"}
            </button>
          </div>
          {engine?.accountMode === "POCKET_OPTION" && engine.radar.length > 0 && (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2">
              {engine.radar.map((r) => (
                <div
                  key={`${r.symbol}:${r.timeframe}:${r.strategyUsed}`}
                  className="rounded-xl bg-[#07090E] border border-white/10 px-3 py-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-white">{r.symbol}</span>
                    <span
                      className={`text-[10px] font-mono font-bold ${
                        r.direction === "CALL" ? "text-emerald-400" : r.direction === "PUT" ? "text-rose-400" : "text-slate-500"
                      }`}
                    >
                      {r.direction}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                    {r.strategyUsed} · {r.confidence}% · {r.timeframe}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* KPI STRIP */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-[#0D111A]/90 border border-amber-500/20 rounded-xl p-3.5">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">
              {accountMode} Balance
            </div>
            <div className="text-2xl font-bold font-mono text-white mt-1">
              ${balance.toFixed(2)}
              <span className="text-xs text-slate-400 ml-1.5">{bridge?.currency || "USD"}</span>
            </div>
          </div>

          <div className="bg-[#0D111A]/90 border border-white/10 rounded-xl p-3.5">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Session Net P&amp;L</div>
            <div
              className={`text-2xl font-bold font-mono mt-1 ${
                netPnl >= 0 ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              {netPnl >= 0 ? "+" : ""}${netPnl.toFixed(2)}
            </div>
          </div>

          <div className="bg-[#0D111A]/90 border border-white/10 rounded-xl p-3.5">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Session Win Rate</div>
            <div className="text-2xl font-bold font-mono text-cyan-300 mt-1">
              {winRate}%
              <span className="text-xs text-slate-400 ml-2">
                ({wonCount}/{settledCount})
              </span>
            </div>
          </div>

          <div className="bg-[#0D111A]/90 border border-white/10 rounded-xl p-3.5">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Active Contracts</div>
            <div className="text-2xl font-bold font-mono text-amber-300 mt-1">
              {activeOrders.length}
              <span className="text-xs text-slate-400 ml-2">Open</span>
            </div>
          </div>
        </section>

        {/* MAIN WORKSPACE */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* LEFT: PAIR PICKER + TRADINGVIEW CHART + ORDERS */}
          <div className="xl:col-span-8 space-y-4">
            {/* PAIR SELECTOR */}
            <div className="bg-[#0D111A]/90 border border-white/10 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {FOREX_PAIRS.map((p) => {
                  const selected = !customAsset.trim() && basePair === p;
                  return (
                    <button
                      key={p}
                      onClick={() => {
                        setCustomAsset("");
                        setBasePair(p);
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold transition-all ${
                        selected
                          ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                          : "bg-[#07090E] text-slate-400 border border-white/5 hover:text-white"
                      }`}
                    >
                      {p}
                      {otcEnabled ? "_otc" : ""}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setOtcEnabled((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                    otcEnabled
                      ? "bg-purple-500/20 border-purple-400/40 text-purple-300"
                      : "bg-[#07090E] border-white/10 text-slate-400"
                  }`}
                >
                  OTC {otcEnabled ? "ON" : "OFF"}
                </button>
                <input
                  type="text"
                  value={customAsset}
                  onChange={(e) => setCustomAsset(e.target.value)}
                  placeholder="Custom (e.g. EURGBP_otc)"
                  className="w-40 px-2.5 py-1.5 rounded-lg bg-[#07090E] border border-white/10 text-xs font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-400/50"
                />
              </div>
            </div>

            {/* TRADINGVIEW CHART */}
            <div className="bg-[#0D111A]/90 border border-white/10 rounded-2xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 bg-[#07090E]/80">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Activity className="w-4 h-4 text-amber-400" />
                  <span>TradingView Forex Chart — {toTradingViewSymbol(activeAsset)}</span>
                  <span className="text-[11px] font-mono text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded">
                    Executes on: {activeAsset}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {["1", "3", "5", "15"].map((tf) => (
                    <button
                      key={tf}
                      onClick={() => setTvInterval(tf)}
                      className={`px-2 py-1 rounded text-[11px] font-mono ${
                        tvInterval === tf
                          ? "bg-amber-500/20 text-amber-300"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      {tf}m
                    </button>
                  ))}
                </div>
              </div>
              <div ref={tvContainerRef} className="w-full h-[460px] bg-[#07090E]" />
            </div>

            {/* ACTIVE & RECENT ORDERS + BRIDGE LOGS */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-[#0D111A]/90 border border-white/10 rounded-2xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-400" />
                    Pocket Option Trades ({orders.length})
                  </h3>
                </div>
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {orders.length === 0 ? (
                    <div className="text-xs text-slate-500 py-8 text-center">
                      No Pocket Option trades executed in this session yet.
                    </div>
                  ) : (
                    orders.map((o) => {
                      const remSec = Math.max(
                        0,
                        Math.ceil((new Date(o.expiresAt).getTime() - nowMs) / 1000)
                      );
                      return (
                        <div
                          key={o.orderId}
                          className="p-2.5 rounded-xl bg-[#07090E] border border-white/5 flex items-center justify-between text-xs"
                        >
                          <div>
                            <div className="flex items-center gap-2 font-mono font-bold">
                              <span
                                className={
                                  o.direction === "CALL" ? "text-emerald-400" : "text-rose-400"
                                }
                              >
                                {o.direction}
                              </span>
                              <span className="text-white">{o.asset}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-slate-400">
                                {o.accountMode}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              ${o.amount.toFixed(2)} • {o.durationSec}s
                            </div>
                          </div>
                          <div className="text-right font-mono">
                            {o.status === "ACTIVE" ? (
                              <span className="text-amber-300 font-bold">{remSec}s left</span>
                            ) : (
                              <span
                                className={`font-bold ${
                                  o.status === "WON"
                                    ? "text-emerald-400"
                                    : o.status === "LOST"
                                      ? "text-rose-400"
                                      : "text-slate-400"
                                }`}
                              >
                                {o.status} {o.profit ? `(${o.profit >= 0 ? "+" : ""}${o.profit.toFixed(2)})` : ""}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="bg-[#0D111A]/90 border border-white/10 rounded-2xl p-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 mb-3">
                  <Terminal className="w-3.5 h-3.5 text-cyan-400" />
                  Bridge Execution Logs
                </h3>
                <div className="space-y-1.5 max-h-64 overflow-y-auto font-mono text-[11px]">
                  {(bridge?.logs || []).length === 0 ? (
                    <div className="text-slate-500 py-8 text-center">Waiting for bridge activity...</div>
                  ) : (
                    (bridge?.logs || []).map((l, idx) => (
                      <div key={idx} className="p-2 rounded-lg bg-[#07090E] border border-white/5">
                        <span
                          className={
                            l.level === "ERROR"
                              ? "text-rose-400"
                              : l.level === "SUCCESS"
                                ? "text-emerald-400"
                                : l.level === "WARN"
                                  ? "text-amber-400"
                                  : "text-cyan-400"
                          }
                        >
                          [{l.level}]
                        </span>{" "}
                        <span className="text-slate-300">{l.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT: 1-CLICK EXECUTION DESK + SSID AUTH */}
          <div className="xl:col-span-4 space-y-4">
            {/* FAST EXECUTION PANEL */}
            <div className="bg-[#0D111A]/95 border border-amber-500/25 rounded-2xl p-4 space-y-4 shadow-[0_0_35px_rgba(245,158,11,0.06)]">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Zap className="w-4 h-4 text-amber-400" />
                  Quick Trade Execution
                </h2>
                <button
                  onClick={() => setHotkeysEnabled((v) => !v)}
                  className={`px-2 py-1 rounded-lg text-[10px] font-mono border flex items-center gap-1 ${
                    hotkeysEnabled
                      ? "bg-amber-500/20 border-amber-400/40 text-amber-300"
                      : "bg-[#07090E] border-white/10 text-slate-400"
                  }`}
                  title="Shift + ArrowUp = CALL, Shift + ArrowDown = PUT"
                >
                  <Keyboard className="w-3 h-3" />
                  Hotkeys {hotkeysEnabled ? "ON" : "OFF"}
                </button>
              </div>

              {/* EXPIRY */}
              <div>
                <div className="flex justify-between text-[11px] text-slate-400 mb-1.5">
                  <span>Expiry Duration</span>
                  <span className="font-mono text-white">{durationSec}s</span>
                </div>
                <div className="grid grid-cols-4 gap-1.5 mb-2">
                  {EXPIRY_PRESETS.map((p) => (
                    <button
                      key={p.sec}
                      onClick={() => setDurationSec(p.sec)}
                      className={`py-1.5 rounded-lg text-xs font-mono font-semibold border ${
                        durationSec === p.sec
                          ? "bg-amber-500/20 border-amber-400/50 text-amber-300"
                          : "bg-[#07090E] border-white/10 text-slate-400 hover:text-white"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={5}
                  max={14400}
                  value={durationSec}
                  onChange={(e) => setDurationSec(Math.max(5, Number(e.target.value) || 60))}
                  className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                />
              </div>

              {/* STAKE */}
              <div>
                <div className="flex justify-between text-[11px] text-slate-400 mb-1.5">
                  <span>Stake Amount (USD)</span>
                  <span className="font-mono text-white">${stakeUsd}</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 mb-2">
                  {STAKE_PRESETS.map((amt) => (
                    <button
                      key={amt}
                      onClick={() => setStakeUsd(amt)}
                      className={`py-1.5 rounded-lg text-xs font-mono font-semibold border ${
                        stakeUsd === amt
                          ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-300"
                          : "bg-[#07090E] border-white/10 text-slate-400 hover:text-white"
                      }`}
                    >
                      ${amt}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={1}
                  max={20000}
                  step="1"
                  value={stakeUsd}
                  onChange={(e) => setStakeUsd(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                />
              </div>

              {/* CALL / PUT BUTTONS */}
              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  onClick={() => handleTrade("CALL")}
                  disabled={Boolean(placingSide) || !bridge?.connected}
                  className="py-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold text-sm flex flex-col items-center justify-center gap-1 shadow-[0_0_25px_rgba(16,185,129,0.3)] transition-all"
                >
                  {placingSide === "CALL" ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <ArrowUpRight className="w-5 h-5" />
                  )}
                  HIGHER (CALL)
                </button>
                <button
                  onClick={() => handleTrade("PUT")}
                  disabled={Boolean(placingSide) || !bridge?.connected}
                  className="py-4 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-40 text-white font-bold text-sm flex flex-col items-center justify-center gap-1 shadow-[0_0_25px_rgba(244,63,94,0.3)] transition-all"
                >
                  {placingSide === "PUT" ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <ArrowDownRight className="w-5 h-5" />
                  )}
                  LOWER (PUT)
                </button>
              </div>
              {!bridge?.connected && (
                <p className="text-[11px] text-amber-300/90 text-center">
                  Paste your Pocket Option SSID below and click Connect to enable 1-click trading.
                </p>
              )}
            </div>

            {/* SSID & TOURNAMENT CONNECTION PANEL */}
            <div className="bg-[#0D111A]/95 border border-white/10 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-1.5">
                  <Plug className="w-3.5 h-3.5 text-amber-400" />
                  Pocket Option Session (SSID)
                </h3>
                <button
                  onClick={() => setShowGuide((v) => !v)}
                  className="text-[11px] text-cyan-300 hover:underline flex items-center gap-1"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  How to get SSID
                </button>
              </div>

              {showGuide && (
                <div className="p-3 rounded-xl bg-[#07090E] border border-cyan-500/20 text-[11px] text-slate-300 space-y-1.5">
                  <div className="font-semibold text-cyan-300">3-Step SSID Copy:</div>
                  <p>1. Open Pocket Option in Chrome and switch to your Tournament, Demo, or Real tab.</p>
                  <p>2. Press <code className="text-amber-300">F12</code> → <b>Network</b> → filter by <b>WS</b> → refresh page.</p>
                  <p>
                    3. Click the WebSocket connection → <b>Messages</b> → copy the frame starting with{" "}
                    <code className="text-amber-300">42[&quot;auth&quot;,&#123;...&#125;]</code> and paste below.
                  </p>
                </div>
              )}

              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  SSID String {config?.hasSsid ? `(Saved: ${config.maskedSsid})` : ""}
                </label>
                <div className="relative">
                  <input
                    type={showSsid ? "text" : "password"}
                    value={ssidInput}
                    onChange={(e) => setSsidInput(e.target.value)}
                    placeholder='42["auth",{"session":"...","isDemo":1,"uid":...}]'
                    className="w-full pr-9 pl-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white placeholder:text-slate-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSsid((v) => !v)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white"
                  >
                    {showSsid ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {accountMode === "TOURNAMENT" && (
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Tournament ID (optional, if your auth frame needs it)
                  </label>
                  <input
                    type="text"
                    value={tournamentIdInput}
                    onChange={(e) => setTournamentIdInput(e.target.value)}
                    placeholder="Leave blank if copied from Tournament tab"
                    className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white placeholder:text-slate-600"
                  />
                </div>
              )}

              <div className="flex gap-2">
                <button
                  onClick={() => handleConnect(accountMode, false)}
                  disabled={connecting}
                  className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5"
                >
                  {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Flame className="w-4 h-4" />}
                  {bridge?.connected ? "Reconnect" : "Connect Pocket Option"}
                </button>
                {bridge?.connected && (
                  <button
                    onClick={handleDisconnect}
                    className="px-3 py-2.5 rounded-xl bg-[#07090E] border border-rose-500/30 text-rose-300 hover:bg-rose-500/10 text-xs font-semibold flex items-center gap-1"
                  >
                    <PowerOff className="w-3.5 h-3.5" />
                    Disconnect
                  </button>
                )}
              </div>

              {bridge?.lastError && (
                <div className="p-2.5 rounded-xl bg-rose-950/50 border border-rose-500/30 text-[11px] text-rose-200">
                  {bridge.lastError}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
