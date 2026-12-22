"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crosshair,
  FlaskConical,
  History,
  LayoutGrid,
  Loader2,
  Plug,
  PowerOff,
  RefreshCw,
  Settings,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Wifi,
  WifiOff,
  Zap,
} from "lucide-react";
import { QuotexMiniChart } from "@/components/quotex/QuotexMiniChart";
import {
  DEFAULT_QX_SETTINGS,
  QX_STRATEGY_NAME,
  QX_TIMEFRAMES,
  sanitizeQxSettings,
  type QxStrategySettings,
} from "@/lib/quotexStrategy";
import type { QxAssetItem, QxOrder } from "@/lib/quotexClient";
import type { QxOptimizationReport, QxWalkForwardResult } from "@/lib/quotexBacktester";
import type { QxScanReport, QxScanRow } from "@/lib/quotexScanner";

// ---------------------------------------------------------------- local types
import { QX_ALL_PAIR_SYMBOLS } from "@/lib/quotexPairs";
const DEFAULT_PAIRS = QX_ALL_PAIR_SYMBOLS;
const QUICK_DURATIONS = [15, 30, 60, 120, 300, 900];
const QUOTEX_EXPIRIES = [5, 10, 15, 30, 60, 120, 180, 300, 600, 900, 1800, 3600];

interface QxConfigView {
  accountMode: "DEMO" | "REAL";
  hasSsid: boolean;
  maskedSsid: string;
  hasSsidByMode: Record<string, boolean>;
  maskedSsidByMode?: Record<string, string>;
  activeSymbol: string;
  defaultStakeUsd: number;
  defaultDurationSec: number;
  minPayoutPct: number;
  includeOtc: boolean;
  monitorPairs: string[];
}

interface QxBridgeState {
  bridgeOnline?: boolean;
  connected?: boolean;
  connecting?: boolean;
  accountMode?: string;
  balance?: number;
  currency?: string;
  uptimeSec?: number;
  lastError?: string | null;
  reconnectAttempts?: number;
  orders?: QxOrder[];
  logs?: Array<{ ts: string; level: string; message: string }>;
  error?: string;
}

interface BotConfig {
  enabled: boolean;
  pairs: string[];
  timeframes: string[];
  minPayoutPct: number;
  minConfidence: number;
  stakeUsd: number;
  maxTradesPerDay: number;
  dailyStopLossUsd: number;
  dailyTakeProfitUsd: number;
  cooldownSec: number;
  martingaleEnabled: boolean;
  martingaleMultiplier: number;
  martingaleMaxSteps: number;
  martingaleMaxStakeUsd: number;
  useOptimizedSettings: boolean;
  cycleSec: number;
}

const DEFAULT_BOT: BotConfig = {
  enabled: false,
  pairs: DEFAULT_PAIRS,
  timeframes: ["1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m", "10m", "11m", "12m", "13m", "14m", "15m"],
  minPayoutPct: 80,
  minConfidence: 72,
  stakeUsd: 1,
  maxTradesPerDay: 20,
  dailyStopLossUsd: 10,
  dailyTakeProfitUsd: 20,
  cooldownSec: 60,
  martingaleEnabled: false,
  martingaleMultiplier: 2,
  martingaleMaxSteps: 2,
  martingaleMaxStakeUsd: 10,
  useOptimizedSettings: true,
  cycleSec: 45,
};

interface RiskState {
  dayKey: string;
  trades: number;
  mtgStep: number;
  lastTradeAt: number;
}

interface ChartEntry {
  candles: Array<{ time: number; open: number; high: number; low: number; close: number }>;
  source: string;
  updatedAt: number;
  loading?: boolean;
  error?: string;
}

interface AppliedEntry {
  settings: QxStrategySettings;
  verdict: string;
  oosWinRatePct: number;
  oosExpectancyPct: number;
  oosTrades: number;
  payoutPct: number;
  savedAt: number;
}

interface OptimizerStoreView {
  reports: Array<{
    pair: string;
    lookbackDays: number;
    payoutPct: number;
    source: string;
    generatedAt: number;
    elapsedMs: number;
    timeframes: Array<{
      timeframe: string;
      bars: number;
      combosTested: number;
      best: {
        settings: QxStrategySettings;
        verdict: string;
        oosTrades: number;
        oosWinRatePct: number;
        oosExpectancyPct: number;
        oosProfitFactor: number;
        oosMaxDrawdownPct: number;
        overallTrades: number;
        overallWinRatePct: number;
        score: number;
      } | null;
    }>;
  }>;
  applied: Record<string, Record<string, AppliedEntry>>;
}

type QxTab = "radar" | "charts" | "payouts" | "strategy" | "calendar" | "backtest" | "history" | "settings";

const TAB_DEFS: Array<{ id: QxTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "radar", label: "Radar & 150 Scan", icon: Sparkles },
  { id: "charts", label: "10 Charts", icon: LayoutGrid },
  { id: "payouts", label: "Payouts", icon: TrendingUp },
  { id: "strategy", label: "Strategy", icon: Activity },
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "backtest", label: "Backtest & Optimizer", icon: FlaskConical },
  { id: "history", label: "History & Shadow MTG", icon: History },
  { id: "settings", label: "Settings & SSID", icon: Settings },
];

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function fmtUsd(v: number): string {
  const n = Number(v) || 0;
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;
}

function fmtTime(iso?: string): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return "—";
  }
}

function nearestQuotexExpiry(sec: number): number {
  let best = QUOTEX_EXPIRIES[0];
  for (const v of QUOTEX_EXPIRIES) {
    if (Math.abs(v - sec) < Math.abs(best - sec)) best = v;
  }
  return best;
}

function fmtPrice(v: number): string {
  if (!Number.isFinite(v)) return "—";
  if (v >= 1000) return v.toFixed(2);
  if (v >= 100) return v.toFixed(3);
  return v.toFixed(5);
}

const LEVEL_COLORS: Record<string, string> = {
  SUCCESS: "text-emerald-300",
  INFO: "text-sky-300",
  WARN: "text-amber-300",
  ERROR: "text-rose-300",
};

// ============================================================================
// Main terminal
// ============================================================================
export function QuotexTerminal({ onExit }: { onExit?: () => void }) {
  const [tab, setTab] = useState<QxTab>("radar");
  const [config, setConfig] = useState<QxConfigView | null>(null);
  const [bridge, setBridge] = useState<QxBridgeState | null>(null);
  const [orders, setOrders] = useState<QxOrder[]>([]);
  const [report, setReport] = useState<QxScanReport | null>(null);
  const [optStore, setOptStore] = useState<OptimizerStoreView>({ reports: [], applied: {} });
  const [settings, setSettings] = useState<QxStrategySettings>(DEFAULT_QX_SETTINGS);
  const [botConfig, setBotConfig] = useState<BotConfig>(DEFAULT_BOT);
  const [risk, setRisk] = useState<RiskState>({ dayKey: "", trades: 0, mtgStep: 0, lastTradeAt: 0 });
  const [payouts, setPayouts] = useState<QxAssetItem[]>([]);
  const [payoutMeta, setPayoutMeta] = useState<{ connected: boolean; isWeekend: boolean; count: number }>({
    connected: false,
    isWeekend: false,
    count: 0,
  });
  const [payoutFilter, setPayoutFilter] = useState(0);
  const [includeOtc, setIncludeOtc] = useState(false);
  const [scanMinPayout, setScanMinPayout] = useState(80);
  const [scanning, setScanning] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [connected, setConnected] = useState(false);

  // quick trade
  const [quickAsset, setQuickAsset] = useState("EURUSD");
  const [quickStake, setQuickStake] = useState(5);
  const [quickDuration, setQuickDuration] = useState(60);
  const [placing, setPlacing] = useState<"CALL" | "PUT" | null>(null);

  // charts
  const [chartTf, setChartTf] = useState<Record<string, string>>({});
  const [chartFocusPair, setChartFocusPair] = useState<string>(DEFAULT_PAIRS[0] || "EURUSD");
  const [chartData, setChartData] = useState<Record<string, ChartEntry>>({});

  // selected heat cell
  const [selected, setSelected] = useState<{ pair: string; tf: string }>({ pair: "EURUSD", tf: "5m" });

  // connect form
  const [ssidInput, setSsidInput] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [pairsDraft, setPairsDraft] = useState(DEFAULT_PAIRS.join(", "));

  // bot log
  const [botLogs, setBotLogs] = useState<Array<{ ts: string; level: string; msg: string }>>([]);
  const [botBusy, setBotBusy] = useState(false);

  // calendar month "YYYY-MM"
  const [calMonth, setCalMonth] = useState(() => new Date().toISOString().slice(0, 7));

  // backtest / optimizer
  const [btPair, setBtPair] = useState("EURUSD");
  const [btTf, setBtTf] = useState("5m");
  const [btDays, setBtDays] = useState(7);
  const [btPayout, setBtPayout] = useState(80);
  const [btLoading, setBtLoading] = useState(false);
  const [btResult, setBtResult] = useState<{
    pair: string;
    timeframe: string;
    source: string;
    candles1m: number;
    bars: number;
    payoutPct: number;
    result: QxWalkForwardResult;
  } | null>(null);
  const [optPair, setOptPair] = useState("EURUSD");
  const [optDays, setOptDays] = useState(7);
  const [optPayout, setOptPayout] = useState(80);
  const [optCombos, setOptCombos] = useState(300);
  const [optLoading, setOptLoading] = useState(false);
  const [optReport, setOptReport] = useState<QxOptimizationReport | null>(null);

  // shadow martingale controls
  const [showShadow, setShowShadow] = useState(true);
  const [mtgBase, setMtgBase] = useState(1);
  const [mtgMult, setMtgMult] = useState(2);
  const [mtgSteps, setMtgSteps] = useState(3);

  const showToast = useCallback((kind: "ok" | "err", msg: string) => {
    setToast({ kind, msg });
    window.setTimeout(() => {
      setToast((cur) => (cur && cur.msg === msg ? null : cur));
    }, 5000);
  }, []);

  const pairsList = useMemo(() => {
    const p = config?.monitorPairs && config.monitorPairs.length > 0 ? config.monitorPairs : DEFAULT_PAIRS;
    return p.slice(0, 12);
  }, [config?.monitorPairs]);

  const allPairs = useMemo(() => {
    const set = new Set<string>([...pairsList, ...DEFAULT_PAIRS]);
    return Array.from(set);
  }, [pairsList]);

  // ---------------------------------------------------------------- fetchers
  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/quotex/status", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.config) {
        setConfig(data.config);
        setIncludeOtc(Boolean(data.config.includeOtc));
        if (data.config.activeSymbol) setQuickAsset((cur) => (cur === "EURUSD" && data.config.activeSymbol ? data.config.activeSymbol : cur));
      }
      if (data.bridge) {
        setBridge(data.bridge);
        setConnected(Boolean(data.bridge.connected));
      }
      if (data.botConfig) {
        setBotConfig((prev) => ({ ...DEFAULT_BOT, ...data.botConfig, pairs: data.botConfig.pairs?.length ? data.botConfig.pairs : prev.pairs }));
      }
    } catch {
      // network hiccup, next poll will retry
    }
  }, []);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await fetch("/api/quotex/orders", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.orders)) setOrders(data.orders);
      if (typeof data.connected === "boolean") setConnected(data.connected);
    } catch {
      // ignore
    }
  }, []);

  const fetchPayouts = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/quotex/payouts?minPayout=${payoutFilter}&includeOtc=${includeOtc ? 1 : 0}&category=FOREX`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (data.success) {
        setPayouts(Array.isArray(data.payouts) ? data.payouts : []);
        setPayoutMeta({
          connected: Boolean(data.connected),
          isWeekend: Boolean(data.isWeekend),
          count: Number(data.count) || 0,
        });
      }
    } catch {
      // ignore
    }
  }, [payoutFilter, includeOtc]);

  const fetchOptimizerStore = useCallback(async () => {
    try {
      const res = await fetch("/api/quotex/optimizer", { cache: "no-store" });
      const data = await res.json();
      if (data.success && data.store) setOptStore(data.store);
    } catch {
      // ignore
    }
  }, []);

  // ------------------------------------------------------------ initial load
  useEffect(() => {
    void fetchStatus();
    void fetchOrders();
    void fetchOptimizerStore();
    try {
      const saved = JSON.parse(localStorage.getItem("qx_bot_risk_v1") || "null");
      if (saved && saved.dayKey === todayKey()) setRisk(saved);
      else setRisk({ dayKey: todayKey(), trades: 0, mtgStep: 0, lastTradeAt: 0 });
    } catch {
      // ignore
    }
    (async () => {
      try {
        const res = await fetch("/api/quotex/scan", { cache: "no-store" });
        const data = await res.json();
        if (data.report) setReport(data.report);
      } catch {
        // ignore
      }
    })();
  }, [fetchStatus, fetchOrders, fetchOptimizerStore]);

  useEffect(() => {
    const id = window.setInterval(() => {
      void fetchStatus();
      void fetchOrders();
    }, 6000);
    return () => window.clearInterval(id);
  }, [fetchStatus, fetchOrders]);

  useEffect(() => {
    setPairsDraft(pairsList.join(", "));
  }, [pairsList]);

  useEffect(() => {
    void fetchPayouts();
  }, [fetchPayouts, connected]);

  // ------------------------------------------------------------------- scan
  const handleScan = useCallback(async () => {
    if (scanning) return;
    setScanning(true);
    try {
      const res = await fetch("/api/quotex/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pairs: pairsList,
          timeframes: QX_TIMEFRAMES.map((t) => t.id),
          settings,
          minPayoutPct: scanMinPayout,
          includeOtc,
          useApplied: botConfig.useOptimizedSettings,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast("err", data.error || "Scan failed");
        return;
      }
      setReport(data.report);
      showToast("ok", `Scanned ${data.report.chartsScanned}/${data.report.expectedCharts} charts in ${(data.report.elapsedMs / 1000).toFixed(1)}s`);
    } catch (err: any) {
      showToast("err", err?.message || "Scan request failed");
    } finally {
      setScanning(false);
    }
  }, [scanning, pairsList, settings, scanMinPayout, includeOtc, botConfig.useOptimizedSettings, showToast]);

  // ------------------------------------------------------------------ trade
  const placeTrade = useCallback(
    async (direction: "CALL" | "PUT", asset?: string, amount?: number, durationSec?: number) => {
      const targetAsset = asset || quickAsset;
      if (!connected) {
        showToast("err", "Connect your Quotex SSID first (Settings & SSID).");
        return false;
      }
      const mode = bridge?.accountMode || config?.accountMode || "DEMO";
      if (mode === "REAL") {
        const ok = window.confirm(`REAL ACCOUNT: Place ${direction} on ${targetAsset} for ${fmtUsd(amount ?? quickStake)}?`);
        if (!ok) return false;
      }
      setPlacing(direction);
      try {
        const res = await fetch("/api/quotex/trade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            asset: targetAsset,
            direction,
            amount: Number(amount ?? quickStake),
            durationSec: Number(durationSec ?? quickDuration),
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showToast("err", data.error || "Order rejected");
          return false;
        }
        showToast("ok", `${direction} ${fmtUsd(amount ?? quickStake)} on ${targetAsset} (${durationSec ?? quickDuration}s) placed`);
        await Promise.all([fetchOrders(), fetchStatus()]);
        return true;
      } catch (err: any) {
        showToast("err", err?.message || "Trade request failed");
        return false;
      } finally {
        setPlacing(null);
      }
    },
    [connected, quickAsset, quickStake, quickDuration, bridge?.accountMode, config?.accountMode, showToast, fetchOrders, fetchStatus]
  );

  // --------------------------------------------------------------- connection
  const handleConnect = useCallback(
    async (modeOverride?: "DEMO" | "REAL") => {
      if (connecting) return;
      const mode = modeOverride || config?.accountMode || "DEMO";
      setConnecting(true);
      try {
        const res = await fetch("/api/quotex/connect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "connect", accountMode: mode, ssid: ssidInput.trim() || undefined }),
        });
        const data = await res.json();
        if (data.config) setConfig(data.config);
        if (data.bridge) setBridge(data.bridge);
        if (!res.ok || !data.ok) {
          showToast("err", data.error || "Connection failed");
        } else {
          setSsidInput("");
          setConnected(Boolean(data.bridge?.connected));
          showToast("ok", `Connected to Quotex (${data.config?.accountMode || mode})`);
          void fetchPayouts();
        }
      } catch (err: any) {
        showToast("err", err?.message || "Network error");
      } finally {
        setConnecting(false);
      }
    },
    [config?.accountMode, connecting, ssidInput, showToast, fetchPayouts]
  );

  const handleDisconnect = useCallback(async () => {
    try {
      const res = await fetch("/api/quotex/disconnect", { method: "POST" });
      const data = await res.json();
      if (data.bridge) setBridge(data.bridge);
      setConnected(false);
      showToast("ok", "Disconnected from Quotex");
    } catch {
      showToast("err", "Failed to disconnect");
    }
  }, [showToast]);

  const handleSavePrefs = useCallback(
    async (patch: Record<string, unknown>, silent = false) => {
      try {
        const res = await fetch("/api/quotex/connect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "save_prefs", ...patch }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showToast("err", data.error || "Save failed");
          return;
        }
        if (data.config) setConfig(data.config);
        if (!silent) showToast("ok", "Settings saved");
      } catch (err: any) {
        showToast("err", err?.message || "Save request failed");
      }
    },
    [showToast]
  );

  const handleSavePairs = useCallback(async () => {
    const pairs = pairsDraft
      .split(/[\s,]+/)
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^[A-Z0-9_]{3,20}$/.test(s))
      .slice(0, 12);
    if (pairs.length === 0) {
      showToast("err", "Enter at least one pair (e.g. EURUSD)");
      return;
    }
    await handleSavePrefs({ monitorPairs: pairs });
  }, [pairsDraft, handleSavePrefs, showToast]);

  // -------------------------------------------------------------- bot config
  const updateBotConfig = useCallback(
    async (patch: Partial<BotConfig>, silent = true) => {
      setBotConfig((prev) => ({ ...prev, ...patch }));
      try {
        const res = await fetch("/api/quotex/bot-config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (data.success && data.config) {
          setBotConfig((prev) => ({ ...prev, ...data.config }));
          if (!silent) showToast("ok", "Auto-trader settings saved");
        } else if (!silent) {
          showToast("err", data.error || "Could not save auto-trader settings");
        }
      } catch {
        // keep local state
      }
    },
    [showToast]
  );

  const addBotLog = useCallback((level: string, msg: string) => {
    setBotLogs((prev) => [{ ts: new Date().toLocaleTimeString(), level, msg }, ...prev].slice(0, 80));
  }, []);

  // ---------------------------------------------------------------- bot loop
  const stateRef = useRef({ botConfig, bridge, config, orders, settings, risk, report, connected });
  useEffect(() => {
    stateRef.current = { botConfig, bridge, config, orders, settings, risk, report, connected };
  });

  const runBotCycle = useCallback(async () => {
    const s = stateRef.current;
    const bot = s.botConfig;
    if (!bot.enabled) return;
    if (!s.connected || !s.bridge?.connected) {
      addBotLog("SKIP", "Not connected to Quotex");
      return;
    }
    const today = todayKey();
    let r: RiskState = s.risk.dayKey === today ? { ...s.risk } : { dayKey: today, trades: 0, mtgStep: 0, lastTradeAt: 0 };

    const closedToday = (s.orders || []).filter(
      (o) => ["WON", "LOST", "DRAW"].includes(o.status) && String(o.closedAt || o.openedAt || "").slice(0, 10) === today
    );
    const realized = closedToday.reduce((a, o) => a + Number(o.profit || 0), 0);
    if (bot.dailyStopLossUsd > 0 && realized <= -bot.dailyStopLossUsd) {
      addBotLog("GUARD", `Daily stop-loss hit (${fmtUsd(realized)}). Cycle paused.`);
      return;
    }
    if (bot.dailyTakeProfitUsd > 0 && realized >= bot.dailyTakeProfitUsd) {
      addBotLog("GUARD", `Daily take-profit hit (${fmtUsd(realized)}). Cycle paused.`);
      return;
    }
    if (r.trades >= bot.maxTradesPerDay) {
      addBotLog("GUARD", `Max trades per day reached (${r.trades}/${bot.maxTradesPerDay}).`);
      return;
    }
    if (Date.now() - r.lastTradeAt < bot.cooldownSec * 1000) return;

    setBotBusy(true);
    try {
      const res = await fetch("/api/quotex/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pairs: bot.pairs,
          timeframes: bot.timeframes,
          settings: s.settings,
          minPayoutPct: bot.minPayoutPct,
          includeOtc: false,
          useApplied: bot.useOptimizedSettings,
        }),
      });
      const data = await res.json();
      if (data?.report) setReport(data.report);
      if (!res.ok || !data?.success) {
        addBotLog("ERR", data?.error || "Scan failed");
        return;
      }
      const rep = data.report as QxScanReport;
      const openAssets = new Set(
        (stateRef.current.orders || []).filter((o) => o.status === "ACTIVE").map((o) => o.asset.toUpperCase())
      );
      const candidates = (rep.topSignals || []).filter(
        (row) =>
          row.direction !== "NEUTRAL" &&
          row.confidence >= bot.minConfidence &&
          row.payoutPct >= bot.minPayoutPct &&
          row.isOpen &&
          !row.blockedByPayout &&
          (bot.timeframes.includes(row.timeframe) || !rep.timeframes?.length) &&
          !openAssets.has(row.pair.toUpperCase())
      );
      if (candidates.length === 0) {
        addBotLog("SCAN", `No setup ≥ ${bot.minConfidence}% / payout ≥ ${bot.minPayoutPct}% on ${rep.chartsScanned} charts`);
        return;
      }
      const best = candidates[0] as QxScanRow;

      // Martingale step from the most recent settled trades.
      const closedRecent = [...(stateRef.current.orders || [])]
        .filter((o) => ["WON", "LOST", "DRAW"].includes(o.status))
        .sort((a, b) => String(b.closedAt || "").localeCompare(String(a.closedAt || "")));
      let step = 0;
      for (const o of closedRecent) {
        if (o.status === "LOST") step = Math.min(bot.martingaleMaxSteps, step + 1);
        else break;
      }
      const mult = bot.martingaleEnabled && step > 0 ? Math.pow(bot.martingaleMultiplier, step) : 1;
      const stake = Math.min(bot.martingaleMaxStakeUsd, Math.max(1, Number((bot.stakeUsd * mult).toFixed(2))));
      const durationSec = nearestQuotexExpiry(best.expirySec);

      const tRes = await fetch("/api/quotex/trade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ asset: best.pair, direction: best.direction, amount: stake, durationSec }),
      });
      const tData = await tRes.json();
      if (!tRes.ok || !tData.ok) {
        addBotLog("ERR", `Order rejected: ${tData.error || tRes.status}`);
        return;
      }
      addBotLog(
        "TRADE",
        `#${tData.orderId} ${best.pair} ${best.direction} ${fmtUsd(stake)} ${durationSec}s · ${best.timeframe} · conf ${best.confidence}% · payout ${best.payoutPct}%`
      );
      r = { dayKey: today, trades: r.trades + 1, mtgStep: step, lastTradeAt: Date.now() };
      setRisk(r);
      try {
        localStorage.setItem("qx_bot_risk_v1", JSON.stringify(r));
      } catch {
        // ignore
      }
      await Promise.all([fetchOrders(), fetchStatus()]);
    } catch (err: any) {
      addBotLog("ERR", err?.message || "Auto-trader cycle failed");
    } finally {
      setBotBusy(false);
    }
  }, [addBotLog, fetchOrders, fetchStatus]);

  const runCycleRef = useRef(runBotCycle);
  useEffect(() => {
    runCycleRef.current = runBotCycle;
  }, [runBotCycle]);

  useEffect(() => {
    if (!botConfig.enabled) return;
    const ms = Math.max(15, botConfig.cycleSec) * 1000;
    const boot = window.setTimeout(() => {
      void runCycleRef.current();
    }, 1500);
    const id = window.setInterval(() => {
      void runCycleRef.current();
    }, ms);
    return () => {
      window.clearTimeout(boot);
      window.clearInterval(id);
    };
  }, [botConfig.enabled, botConfig.cycleSec]);

  // ----------------------------------------------------------------- charts
  const loadChart = useCallback(async (pair: string, tf: string) => {
    const key = `${pair}:${tf}`;
    setChartData((prev) => ({ ...prev, [key]: { ...(prev[key] || { candles: [], source: "", updatedAt: 0 }), loading: true } }));
    try {
      const res = await fetch(`/api/quotex/candles?asset=${encodeURIComponent(pair)}&tf=${encodeURIComponent(tf)}&count=140`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setChartData((prev) => ({
          ...prev,
          [key]: { candles: prev[key]?.candles || [], source: prev[key]?.source || "", updatedAt: Date.now(), loading: false, error: data.error || "No data" },
        }));
        return;
      }
      setChartData((prev) => ({
        ...prev,
        [key]: { candles: data.candles || [], source: data.source || "", updatedAt: Date.now(), loading: false },
      }));
    } catch (err: any) {
      setChartData((prev) => ({
        ...prev,
        [key]: { candles: prev[key]?.candles || [], source: prev[key]?.source || "", updatedAt: Date.now(), loading: false, error: err?.message || "Chart failed" },
      }));
    }
  }, []);

  const pairsKey = pairsList.join(",");
  useEffect(() => {
    if (tab !== "charts") return;
    const pairs = pairsKey.split(",").filter(Boolean);
    const loadAll = () => {
      for (const pair of pairs) {
        const tf = chartTf[pair] || "5m";
        void loadChart(pair, tf);
      }
    };
    loadAll();
    const id = window.setInterval(loadAll, 30000);
    return () => window.clearInterval(id);
  }, [tab, pairsKey, chartTf, loadChart]);

  // ---------------------------------------------------------------- backtest
  const runBacktest = useCallback(async () => {
    if (btLoading) return;
    setBtLoading(true);
    setBtResult(null);
    try {
      const res = await fetch("/api/quotex/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pair: btPair, timeframe: btTf, lookbackDays: btDays, payoutPct: btPayout, settings }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast("err", data.error || "Backtest failed");
        return;
      }
      setBtResult(data);
      showToast("ok", `Backtest done: ${data.bars} ${btTf} bars from ${data.source}`);
    } catch (err: any) {
      showToast("err", err?.message || "Backtest request failed");
    } finally {
      setBtLoading(false);
    }
  }, [btLoading, btPair, btTf, btDays, btPayout, settings, showToast]);

  const runOptimizer = useCallback(async () => {
    if (optLoading) return;
    if (optCombos > 800 && !window.confirm(`${optCombos} combos × 15 timeframes can take a few minutes. Continue?`)) return;
    setOptLoading(true);
    setOptReport(null);
    try {
      const res = await fetch("/api/quotex/optimizer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "optimize",
          pair: optPair,
          lookbackDays: optDays,
          payoutPct: optPayout,
          maxCombos: optCombos,
        }),
        signal: AbortSignal.timeout(290000),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast("err", data.error || "Optimizer failed");
        return;
      }
      setOptReport(data.report);
      if (data.store) setOptStore(data.store);
      showToast("ok", `Optimizer done in ${(data.report.elapsedMs / 1000).toFixed(1)}s (${data.report.candles1m} 1m bars from ${data.report.source})`);
    } catch (err: any) {
      showToast("err", err?.message || "Optimizer request failed");
    } finally {
      setOptLoading(false);
    }
  }, [optLoading, optCombos, optPair, optDays, optPayout, showToast]);

  const applyOptimized = useCallback(
    async (pair: string, timeframes?: string[]) => {
      try {
        const res = await fetch("/api/quotex/optimizer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "apply", pair, timeframes }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          showToast("err", data.error || "Apply failed");
          return;
        }
        if (data.store) setOptStore(data.store);
        showToast("ok", `Applied ${data.appliedCount} timeframe setting(s) for ${pair}`);
      } catch (err: any) {
        showToast("err", err?.message || "Apply request failed");
      }
    },
    [showToast]
  );

  const clearApplied = useCallback(
    async (pair?: string) => {
      try {
        const res = await fetch("/api/quotex/optimizer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "clear", pair }),
        });
        const data = await res.json();
        if (data.store) setOptStore(data.store);
        showToast("ok", pair ? `Cleared applied settings for ${pair}` : "Cleared all applied settings");
      } catch {
        showToast("err", "Clear failed");
      }
    },
    [showToast]
  );

  // ---------------------------------------------------------- derived values
  const closedOrders = useMemo(() => orders.filter((o) => o.status !== "ACTIVE"), [orders]);
  const activeOrders = useMemo(() => orders.filter((o) => o.status === "ACTIVE"), [orders]);
  const today = todayKey();
  const todayClosed = useMemo(
    () => closedOrders.filter((o) => String(o.closedAt || o.openedAt || "").slice(0, 10) === today),
    [closedOrders, today]
  );
  const todayPnl = useMemo(() => todayClosed.reduce((a, o) => a + Number(o.profit || 0), 0), [todayClosed]);
  const todayWins = useMemo(() => todayClosed.filter((o) => o.status === "WON").length, [todayClosed]);
  const todayLost = useMemo(() => todayClosed.filter((o) => o.status === "LOST").length, [todayClosed]);
  const todayWinRate = todayWins + todayLost > 0 ? (todayWins / (todayWins + todayLost)) * 100 : 0;

  const mode = (bridge?.accountMode || config?.accountMode || "DEMO") as "DEMO" | "REAL";
  const isConnected = Boolean(bridge?.connected);
  const balance = Number(bridge?.balance ?? 0);

  const selectedRow = useMemo(() => {
    if (!report) return null;
    const p = report.pairs.find((x) => x.pair === selected.pair);
    return p?.rows.find((r) => r.timeframe === selected.tf) || null;
  }, [report, selected]);

  const tfStats = useMemo(() => {
    const map: Record<string, { signals: number; neutral: number; avgConf: number; bestEv: number; topPair: string }> = {};
    if (!report) return map;
    for (const tf of QX_TIMEFRAMES) {
      let signals = 0;
      let neutral = 0;
      let confSum = 0;
      let bestEv = -999;
      let topPair = "—";
      for (const p of report.pairs) {
        const r = p.rows.find((x) => x.timeframe === tf.id);
        if (!r) continue;
        if (r.direction === "NEUTRAL") neutral += 1;
        else {
          signals += 1;
          confSum += r.confidence;
          if (r.expectedValuePct > bestEv) {
            bestEv = r.expectedValuePct;
            topPair = `${r.pair} ${r.direction}`;
          }
        }
      }
      map[tf.id] = { signals, neutral, avgConf: signals > 0 ? confSum / signals : 0, bestEv: bestEv === -999 ? 0 : bestEv, topPair };
    }
    return map;
  }, [report]);

  const shadowMtg = useMemo(() => {
    const chronological = [...closedOrders]
      .filter((o) => ["WON", "LOST", "DRAW"].includes(o.status))
      .sort((a, b) => String(a.closedAt || a.openedAt).localeCompare(String(b.closedAt || b.openedAt)));
    let step = 0;
    let actualTotal = 0;
    let mtgTotal = 0;
    let peak = 0;
    let maxStep = 0;
    const rows: Record<string, { step: number; stake: number; pnl: number }> = {};
    for (const t of chronological) {
      const stake = Math.max(1, Number((mtgBase * Math.pow(Math.max(1, mtgMult), step)).toFixed(2)));
      const payout = Number(t.payoutPct || 80) / 100;
      let mtgPnl = 0;
      if (t.status === "WON") mtgPnl = Number((stake * payout).toFixed(2));
      else if (t.status === "LOST") mtgPnl = -stake;
      actualTotal += Number(t.profit || 0);
      mtgTotal += mtgPnl;
      if (stake > peak) peak = stake;
      if (step > maxStep) maxStep = step;
      rows[t.orderId] = { step, stake, pnl: Number(mtgPnl.toFixed(2)) };
      if (t.status === "WON" || t.status === "DRAW") step = 0;
      else if (t.status === "LOST") step = step >= mtgSteps ? 0 : step + 1;
    }
    return {
      rows,
      actualTotal: Number(actualTotal.toFixed(2)),
      mtgTotal: Number(mtgTotal.toFixed(2)),
      delta: Number((mtgTotal - actualTotal).toFixed(2)),
      peak: Number(peak.toFixed(2)),
      maxStep,
      count: chronological.length,
    };
  }, [closedOrders, mtgBase, mtgMult, mtgSteps]);

  const calendar = useMemo(() => {
    const [y, m] = calMonth.split("-").map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1));
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const startWd = first.getUTCDay();
    const byDay: Record<number, { pnl: number; trades: number; wins: number; losses: number }> = {};
    for (const o of closedOrders) {
      const ts = String(o.closedAt || o.openedAt || "");
      if (!ts.startsWith(calMonth)) continue;
      const d = Number(ts.slice(8, 10));
      if (!d) continue;
      const cur = byDay[d] || { pnl: 0, trades: 0, wins: 0, losses: 0 };
      cur.pnl += Number(o.profit || 0);
      cur.trades += 1;
      if (o.status === "WON") cur.wins += 1;
      if (o.status === "LOST") cur.losses += 1;
      byDay[d] = cur;
    }
    const totalPnl = Object.values(byDay).reduce((a, d) => a + d.pnl, 0);
    return { y, m, daysInMonth, startWd, byDay, totalPnl };
  }, [calMonth, closedOrders]);

  const shiftMonth = (delta: number) => {
    const [y, m] = calMonth.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    setCalMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  };

  const updateSetting = <K extends keyof QxStrategySettings>(key: K, value: number) => {
    setSettings((prev) => sanitizeQxSettings({ ...prev, [key]: value }));
  };

  // ==========================================================================
  // Render
  // ==========================================================================
  return (
    <div className="min-h-screen bg-[#050A0F] text-slate-100 p-3 sm:p-5 space-y-4" style={{ fontFamily: "ui-sans-serif, system-ui, sans-serif" }}>
      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl border text-xs font-semibold shadow-2xl backdrop-blur-xl flex items-center gap-2 max-w-md ${
            toast.kind === "ok"
              ? "bg-emerald-950/90 border-emerald-500/40 text-emerald-200"
              : "bg-rose-950/90 border-rose-500/40 text-rose-200"
          }`}
        >
          {toast.kind === "ok" ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
          {toast.msg}
        </div>
      )}

      {/* Header */}
      <header className="bg-[#0A121A]/95 border border-emerald-500/25 rounded-2xl p-4 sm:p-5 backdrop-blur-xl flex flex-col xl:flex-row xl:items-center justify-between gap-4 shadow-[0_0_50px_rgba(16,185,129,0.07)]">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 border border-emerald-400/40 flex items-center justify-center shadow-[0_0_25px_rgba(16,185,129,0.2)] shrink-0">
            <Zap className="w-5 h-5 text-emerald-300" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-bold tracking-wide text-white">QUOTEX FOREX &amp; BINARY DESK</h1>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border bg-emerald-500/10 border-emerald-500/30 text-emerald-300">QX</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                  mode === "REAL" ? "bg-rose-500/15 border-rose-500/40 text-rose-300" : "bg-cyan-500/15 border-cyan-500/40 text-cyan-300"
                }`}
              >
                {mode}
              </span>
              <span
                className={`flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                  isConnected ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" : "border-rose-500/30 bg-rose-500/10 text-rose-300"
                }`}
              >
                {isConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                {isConnected ? `QX LIVE (${bridge?.uptimeSec || 0}s)` : "QX DISCONNECTED"}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border bg-slate-500/15 border-slate-500/30 text-slate-300">
                BOT: {botConfig.enabled ? (botBusy ? "SCANNING" : "ENGAGED") : "STANDBY"}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              150-Chart Scanner (10 pairs × 1m–15m) • {QX_STRATEGY_NAME} • Backtest Optimizer • Shadow Martingale • Free chart feed (no Deriv)
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-[#050A0F] border border-emerald-500/20">
            {(["DEMO", "REAL"] as const).map((m) => (
              <button
                key={m}
                onClick={async () => {
                  setConfig((prev) => (prev ? { ...prev, accountMode: m } : prev));
                  const res = await fetch("/api/quotex/connect", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "switch_mode", accountMode: m }),
                  });
                  const data = await res.json().catch(() => ({}));
                  if (data.config) setConfig(data.config);
                  if (data.bridge) setBridge(data.bridge);
                  if (data.switchedOnly) showToast("ok", `Switched to ${m} — paste your ${m} SSID to connect`);
                  else if (data.ok) {
                    setConnected(Boolean(data.bridge?.connected));
                    showToast("ok", `Connected to Quotex (${m})`);
                  } else if (data.error) showToast("err", data.error);
                }}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all ${
                  mode === m
                    ? m === "REAL"
                      ? "bg-rose-500/20 text-rose-300 border border-rose-400/40"
                      : "bg-cyan-500/20 text-cyan-300 border border-cyan-400/40"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {m === "DEMO" ? "Demo" : "Real"}
              </button>
            ))}
          </div>
          <div className="px-3 py-2 rounded-xl bg-[#050A0F] border border-emerald-500/20 text-xs font-mono">
            <span className="text-slate-500">BAL</span>{" "}
            <span className="text-emerald-300 font-bold">{isConnected ? `${fmtUsd(balance)} ${bridge?.currency || "USD"}` : "—"}</span>
          </div>
          <button
            onClick={() => {
              void fetchStatus();
              void fetchOrders();
              void fetchPayouts();
              void fetchOptimizerStore();
            }}
            className="p-2 rounded-xl bg-[#050A0F] border border-white/10 text-slate-300 hover:text-emerald-300"
            title="Refresh status"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <Link href="/binary-trading" className="px-3 py-2 rounded-xl bg-[#050A0F] border border-white/10 text-xs font-semibold text-slate-200 hover:border-emerald-400/40 hover:text-emerald-300">
            Deriv Desk
          </Link>
          <Link href="/pocket-option" className="px-3 py-2 rounded-xl bg-[#050A0F] border border-white/10 text-xs font-semibold text-slate-200 hover:border-amber-400/40 hover:text-amber-300">
            Pocket Option
          </Link>
          {onExit && (
            <button onClick={onExit} className="px-3 py-2 rounded-xl bg-[#050A0F] border border-white/10 text-xs font-semibold text-slate-300 hover:text-white">
              Back
            </button>
          )}
        </div>
      </header>

      {/* Stats row */}
      <section className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { label: "Quotex Balance", value: isConnected ? `${fmtUsd(balance)}` : "Not connected", sub: `${mode} account`, tone: "emerald" },
          { label: "Today P&L", value: fmtUsd(todayPnl), sub: `${todayClosed.length} settled today`, tone: todayPnl >= 0 ? "emerald" : "rose" },
          { label: "Today Win Rate", value: `${todayWinRate.toFixed(0)}%`, sub: `${todayWins}W / ${todayLost}L`, tone: "cyan" },
          { label: "Active Contracts", value: `${activeOrders.length}`, sub: "open on Quotex", tone: "sky" },
          {
            label: "Last 150-Scan",
            value: report ? `${report.chartsScanned}/${report.expectedCharts}` : "—",
            sub: report ? `${(report.elapsedMs / 1000).toFixed(1)}s · ${new Date(report.generatedAt).toLocaleTimeString()}` : "run a scan",
            tone: "violet",
          },
        ].map((card) => (
          <div key={card.label} className="bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">{card.label}</div>
            <div
              className={`text-xl font-bold mt-1 font-mono ${
                card.tone === "emerald"
                  ? "text-emerald-300"
                  : card.tone === "rose"
                    ? "text-rose-300"
                    : card.tone === "cyan"
                      ? "text-cyan-300"
                      : card.tone === "sky"
                        ? "text-sky-300"
                        : "text-violet-300"
              }`}
            >
              {card.value}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">{card.sub}</div>
          </div>
        ))}
      </section>

      {/* Tabs */}
      <nav className="flex flex-wrap gap-1.5 bg-[#0A121A]/95 border border-white/10 rounded-2xl p-1.5">
        {TAB_DEFS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all ${
                tab === t.id ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/40" : "text-slate-400 hover:text-white border border-transparent"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </nav>

      {/* ================================================================ RADAR */}
      {tab === "radar" && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2 space-y-4">
            {/* Scan control */}
            <section className="bg-[#0A121A]/95 border border-emerald-500/25 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-300" />
                    <h2 className="text-sm font-bold text-white">150-CHART RADAR</h2>
                    <span className="px-2 py-0.5 rounded-md bg-white/5 text-[10px] font-mono text-slate-300">
                      {pairsList.length} pairs × {QX_TIMEFRAMES.length} timeframes
                    </span>
                    {report && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-mono text-emerald-300">
                        {report.chartsScanned} charts · {report.topSignals.length} setups
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    Charts from free feed (Yahoo/TradingView/HistData — never Deriv). Payouts from your live Quotex session. OTC is off by default.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-slate-400">Min payout</span>
                  {[75, 80, 85].map((v) => (
                    <button
                      key={v}
                      onClick={() => {
                        setScanMinPayout(v);
                        updateBotConfig({ minPayoutPct: v });
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border ${
                        scanMinPayout === v ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40" : "text-slate-400 border-white/10 hover:text-white"
                      }`}
                    >
                      {v}%+
                    </button>
                  ))}
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-400 ml-1">
                    <input type="checkbox" checked={includeOtc} onChange={(e) => setIncludeOtc(e.target.checked)} className="accent-emerald-500" />
                    Include OTC
                  </label>
                  <button
                    onClick={handleScan}
                    disabled={scanning}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center gap-2"
                  >
                    {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                    {scanning ? "Scanning 150 charts…" : "Scan 150 Charts"}
                  </button>
                </div>
              </div>

              {!report ? (
                <div className="rounded-xl border border-white/10 bg-[#050A0F] p-6 text-center text-xs text-slate-400">
                  No scan yet. Press <span className="text-emerald-300 font-semibold">Scan 150 Charts</span> to evaluate every monitored pair on 1m–15m with{" "}
                  {QX_STRATEGY_NAME}.
                </div>
              ) : (
                <>
                  {/* Heat grid */}
                  <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#050A0F]">
                    <table className="w-full text-[10px] font-mono border-collapse">
                      <thead>
                        <tr>
                          <th className="sticky left-0 bg-[#050A0F] text-left px-2 py-2 text-slate-500 font-semibold">PAIR</th>
                          {QX_TIMEFRAMES.map((tf) => (
                            <th key={tf.id} className="px-1 py-2 text-slate-500 font-semibold text-center min-w-[42px]">
                              {tf.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {[chartFocusPair].map((pair) => {
                          const ps = report.pairs.find((p) => p.pair === pair);
                          return (
                            <tr key={pair}>
                              <td className="sticky left-0 bg-[#050A0F] px-2 py-1.5 text-slate-200 font-bold whitespace-nowrap">
                                {pair}
                                {ps && !ps.payoutKnown && <span className="text-slate-600 ml-1">~</span>}
                              </td>
                              {QX_TIMEFRAMES.map((tf) => {
                                const row = ps?.rows.find((r) => r.timeframe === tf.id);
                                const isSel = selected.pair === pair && selected.tf === tf.id;
                                if (!row) {
                                  return (
                                    <td key={tf.id} className="px-1 py-1.5 text-center text-slate-700">
                                      —
                                    </td>
                                  );
                                }
                                const isCall = row.direction === "CALL";
                                const isPut = row.direction === "PUT";
                                const big = ps && ps.best && ps.best.timeframe === tf.id;
                                return (
                                  <td key={tf.id} className="px-0.5 py-1">
                                    <button
                                      onClick={() => setSelected({ pair, tf: tf.id })}
                                      title={`${pair} ${tf.id} · ${row.direction} ${row.confidence}% · payout ${row.payoutPct}%${row.payoutKnown ? "" : " (assumed)"} · ${row.reasons.join("; ") || row.indicatorSummary}`}
                                      className={`w-full rounded-md px-1 py-1.5 border text-center transition-all ${
                                        isCall
                                          ? "border-emerald-500/40 text-emerald-100"
                                          : isPut
                                            ? "border-rose-500/40 text-rose-100"
                                            : "border-white/5 text-slate-600"
                                      } ${isSel ? "ring-2 ring-cyan-400" : ""}`}
                                      style={
                                        isCall
                                          ? { backgroundColor: `rgba(16,185,129,${Math.min(0.55, 0.12 + row.confidence / 180)})` }
                                          : isPut
                                            ? { backgroundColor: `rgba(244,63,94,${Math.min(0.55, 0.12 + row.confidence / 180)})` }
                                            : undefined
                                      }
                                    >
                                      {isCall ? "▲" : isPut ? "▼" : "·"} {row.direction === "NEUTRAL" ? "—" : row.confidence}
                                      {big && <span className="block text-[8px] text-amber-300">BEST</span>}
                                    </button>
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                    <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-emerald-500 inline-block" /> CALL</span>
                    <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-rose-500 inline-block" /> PUT</span>
                    <span>· Click any cell for the full signal explanation</span>
                    <span>· &quot;~&quot; = payout not live (assumed 80%)</span>
                    <span>· Pairs: {report.pairs.filter((p) => p.timeframesScanned > 0).length}/{pairsList.length} loaded</span>
                  </div>
                </>
              )}
            </section>

            {/* Selected signal detail */}
            <section className="bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-white flex items-center gap-2">
                  <Crosshair className="w-3.5 h-3.5 text-emerald-300" />
                  SIGNAL DETAIL · {selected.pair} · {selected.tf}
                </h3>
                {selectedRow && selectedRow.direction !== "NEUTRAL" && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        setQuickAsset(selected.pair);
                        void placeTrade(selectedRow.direction as "CALL" | "PUT", selected.pair, quickStake, nearestQuotexExpiry(selectedRow.expirySec));
                      }}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-bold ${
                        selectedRow.direction === "CALL" ? "bg-emerald-500 hover:bg-emerald-400 text-slate-950" : "bg-rose-500 hover:bg-rose-400 text-white"
                      }`}
                    >
                      Trade {selectedRow.direction} {selected.pair}
                    </button>
                  </div>
                )}
              </div>
              {!selectedRow ? (
                <p className="text-xs text-slate-400 mt-2">Run a scan, then click a cell in the heat map.</p>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3 text-xs">
                  <div className="bg-[#050A0F] rounded-xl border border-white/10 p-3">
                    <div className="text-[10px] text-slate-500 uppercase">Signal</div>
                    <div className={`text-lg font-bold ${selectedRow.direction === "CALL" ? "text-emerald-300" : selectedRow.direction === "PUT" ? "text-rose-300" : "text-slate-400"}`}>
                      {selectedRow.direction} · {selectedRow.confidence}%
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">{selectedRow.regime}</div>
                  </div>
                  <div className="bg-[#050A0F] rounded-xl border border-white/10 p-3">
                    <div className="text-[10px] text-slate-500 uppercase">Payout / EV</div>
                    <div className="text-lg font-bold text-amber-300">
                      {selectedRow.payoutPct}% {selectedRow.payoutKnown ? "" : "(assumed)"}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      EV {selectedRow.expectedValuePct >= 0 ? "+" : ""}
                      {selectedRow.expectedValuePct}% · BE {selectedRow.breakEvenWinRatePct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="bg-[#050A0F] rounded-xl border border-white/10 p-3">
                    <div className="text-[10px] text-slate-500 uppercase">Expiry</div>
                    <div className="text-lg font-bold text-cyan-300">{nearestQuotexExpiry(selectedRow.expirySec)}s</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {selectedRow.expiryBars} × {selectedRow.timeframe} · MTF {selectedRow.mtfAgreeCount}/{selectedRow.mtfActiveCount} agree
                    </div>
                  </div>
                  <div className="bg-[#050A0F] rounded-xl border border-white/10 p-3">
                    <div className="text-[10px] text-slate-500 uppercase">Chart source</div>
                    <div className="text-lg font-bold text-violet-300">{selectedRow.source}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {selectedRow.bars} bars · close {fmtPrice(selectedRow.close)}
                    </div>
                  </div>
                  <div className="col-span-2 md:col-span-4 bg-[#050A0F] rounded-xl border border-white/10 p-3">
                    <div className="text-[10px] text-slate-500 uppercase mb-1">Why</div>
                    <div className="flex flex-wrap gap-1.5">
                      {(selectedRow.reasons.length > 0 ? selectedRow.reasons : [selectedRow.indicatorSummary]).map((r, i) => (
                        <span key={i} className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[10px] text-slate-300 font-mono">
                          {r}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* Top signals */}
            <section className="bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4">
              <h3 className="text-xs font-bold text-white flex items-center gap-2 mb-3">
                <TrendingUp className="w-3.5 h-3.5 text-emerald-300" />
                TOP SETUPS (payout ≥ {report?.minPayoutPct ?? scanMinPayout}% · OTC {includeOtc ? "on" : "off"})
              </h3>
              {!report || report.topSignals.length === 0 ? (
                <p className="text-xs text-slate-400">No directional setup passed the payout filter right now. Try 75%+ or scan again later.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] font-mono">
                    <thead>
                      <tr className="text-left text-slate-500 border-b border-white/10">
                        <th className="py-1.5 pr-2">#</th>
                        <th className="py-1.5 pr-2">PAIR</th>
                        <th className="py-1.5 pr-2">TF</th>
                        <th className="py-1.5 pr-2">SIDE</th>
                        <th className="py-1.5 pr-2">CONF</th>
                        <th className="py-1.5 pr-2">PAYOUT</th>
                        <th className="py-1.5 pr-2">EV</th>
                        <th className="py-1.5 pr-2">EXP</th>
                        <th className="py-1.5 pr-2">MTF</th>
                        <th className="py-1.5 pr-2">ACTION</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.topSignals.slice(0, 20).map((r, idx) => (
                        <tr key={`${r.pair}-${r.timeframe}`} className="border-b border-white/5 hover:bg-white/[0.02]">
                          <td className="py-1.5 pr-2 text-slate-500">{idx + 1}</td>
                          <td className="py-1.5 pr-2 text-white font-bold">{r.pair}</td>
                          <td className="py-1.5 pr-2 text-slate-300">{r.timeframe}</td>
                          <td className={`py-1.5 pr-2 font-bold ${r.direction === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{r.direction}</td>
                          <td className="py-1.5 pr-2 text-cyan-300">{r.confidence}%</td>
                          <td className={`py-1.5 pr-2 ${r.blockedByPayout ? "text-slate-500" : "text-amber-300"}`}>{r.payoutPct}%</td>
                          <td className={`py-1.5 pr-2 ${r.expectedValuePct >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                            {r.expectedValuePct >= 0 ? "+" : ""}
                            {r.expectedValuePct}%
                          </td>
                          <td className="py-1.5 pr-2 text-slate-300">{nearestQuotexExpiry(r.expirySec)}s</td>
                          <td className="py-1.5 pr-2 text-slate-400">{r.mtfAgreeCount}/{r.mtfActiveCount}</td>
                          <td className="py-1.5 pr-2">
                            <button
                              onClick={() => {
                                setQuickAsset(r.pair);
                                void placeTrade(r.direction as "CALL" | "PUT", r.pair, quickStake, nearestQuotexExpiry(r.expirySec));
                              }}
                              className={`px-2 py-1 rounded-md text-[10px] font-bold ${
                                r.direction === "CALL" ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/35" : "bg-rose-500/20 text-rose-300 hover:bg-rose-500/35"
                              }`}
                            >
                              TRADE
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {report && report.errors.length > 0 && (
                <p className="text-[10px] text-amber-400/80 mt-2">Feed notes: {report.errors.slice(0, 3).join(" · ")}</p>
              )}
            </section>
          </div>

          {/* Right column: quick trade + auto trader */}
          <div className="space-y-4">
            {/* Quick trade */}
            <section className="bg-[#0A121A]/95 border border-emerald-500/25 rounded-2xl p-4 space-y-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Zap className="w-4 h-4 text-emerald-300" /> QUICK TRADE EXECUTION
              </h3>
              <div>
                <label className="text-[10px] uppercase text-slate-500">Asset</label>
                <select
                  value={quickAsset}
                  onChange={(e) => setQuickAsset(e.target.value)}
                  className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-2 text-xs font-mono text-white"
                >
                  {Array.from(new Set([quickAsset, ...allPairs])).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] uppercase text-slate-500">Expiry</label>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {QUICK_DURATIONS.map((sec) => (
                    <button
                      key={sec}
                      onClick={() => setQuickDuration(sec)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border ${
                        quickDuration === sec ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40" : "text-slate-400 border-white/10 hover:text-white"
                      }`}
                    >
                      {sec < 60 ? `${sec}s` : `${sec / 60}m`}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-[10px] uppercase text-slate-500">Stake (USD)</label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={quickStake}
                  onChange={(e) => setQuickStake(Math.max(1, Number(e.target.value) || 1))}
                  className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-2 text-xs font-mono text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => placeTrade("CALL")}
                  disabled={placing !== null || !isConnected}
                  className="py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold text-sm flex flex-col items-center gap-0.5"
                >
                  <ArrowUpRight className="w-4 h-4" /> HIGHER (CALL)
                </button>
                <button
                  onClick={() => placeTrade("PUT")}
                  disabled={placing !== null || !isConnected}
                  className="py-3 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-40 text-white font-bold text-sm flex flex-col items-center gap-0.5"
                >
                  <ArrowDownRight className="w-4 h-4" /> LOWER (PUT)
                </button>
              </div>
              {!isConnected && (
                <p className="text-[11px] text-amber-300/90 flex items-start gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  Connect your Quotex SSID in Settings &amp; SSID to trade.
                </p>
              )}
            </section>

            {/* Auto trader */}
            <section className="bg-[#0A121A]/95 border border-cyan-500/25 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-cyan-300" /> AI AUTO-TRADER (API)
                </h3>
                <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-300">
                  <input
                    type="checkbox"
                    checked={botConfig.enabled}
                    onChange={(e) => {
                      void updateBotConfig({ enabled: e.target.checked });
                      addBotLog("INFO", e.target.checked ? "Auto-trader ENGAGED" : "Auto-trader paused");
                    }}
                    className="accent-cyan-500 w-4 h-4"
                  />
                  {botConfig.enabled ? "ENGAGED" : "OFF"}
                </label>
              </div>
              <p className="text-[11px] text-slate-400">
                Runs the 150-chart scan every {botConfig.cycleSec}s and trades the best setup through the Quotex API. Risk guards are enforced on every cycle. Keep this tab open while it runs.
              </p>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <label className="block">
                  <span className="text-slate-500">Min confidence %</span>
                  <input
                    type="number"
                    min={50}
                    max={98}
                    value={botConfig.minConfidence}
                    onChange={(e) => updateBotConfig({ minConfidence: Number(e.target.value) || 72 })}
                    className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-500">Min payout %</span>
                  <input
                    type="number"
                    min={50}
                    max={100}
                    value={botConfig.minPayoutPct}
                    onChange={(e) => updateBotConfig({ minPayoutPct: Number(e.target.value) || 80 })}
                    className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-500">Stake USD</span>
                  <input
                    type="number"
                    min={1}
                    value={botConfig.stakeUsd}
                    onChange={(e) => updateBotConfig({ stakeUsd: Number(e.target.value) || 1 })}
                    className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-500">Cycle seconds</span>
                  <input
                    type="number"
                    min={15}
                    max={600}
                    value={botConfig.cycleSec}
                    onChange={(e) => updateBotConfig({ cycleSec: Number(e.target.value) || 45 })}
                    className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-500">Daily stop-loss $</span>
                  <input
                    type="number"
                    min={0}
                    value={botConfig.dailyStopLossUsd}
                    onChange={(e) => updateBotConfig({ dailyStopLossUsd: Number(e.target.value) || 0 })}
                    className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-500">Daily take-profit $</span>
                  <input
                    type="number"
                    min={0}
                    value={botConfig.dailyTakeProfitUsd}
                    onChange={(e) => updateBotConfig({ dailyTakeProfitUsd: Number(e.target.value) || 0 })}
                    className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-500">Max trades / day</span>
                  <input
                    type="number"
                    min={1}
                    value={botConfig.maxTradesPerDay}
                    onChange={(e) => updateBotConfig({ maxTradesPerDay: Number(e.target.value) || 20 })}
                    className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-500">Cooldown sec</span>
                  <input
                    type="number"
                    min={5}
                    max={3600}
                    value={botConfig.cooldownSec}
                    onChange={(e) => updateBotConfig({ cooldownSec: Number(e.target.value) || 60 })}
                    className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={botConfig.useOptimizedSettings}
                    onChange={(e) => updateBotConfig({ useOptimizedSettings: e.target.checked })}
                    className="accent-emerald-500"
                  />
                  Use optimizer settings
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={botConfig.martingaleEnabled}
                    onChange={(e) => updateBotConfig({ martingaleEnabled: e.target.checked })}
                    className="accent-amber-500"
                  />
                  Martingale
                </label>
                <span className="text-slate-500">x</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  step={0.1}
                  value={botConfig.martingaleMultiplier}
                  onChange={(e) => updateBotConfig({ martingaleMultiplier: Number(e.target.value) || 2 })}
                  className="w-16 bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1 font-mono text-white"
                />
                <span className="text-slate-500">steps</span>
                <input
                  type="number"
                  min={0}
                  max={8}
                  value={botConfig.martingaleMaxSteps}
                  onChange={(e) => updateBotConfig({ martingaleMaxSteps: Number(e.target.value) || 0 })}
                  className="w-14 bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1 font-mono text-white"
                />
                <span className="text-slate-500">max $</span>
                <input
                  type="number"
                  min={1}
                  value={botConfig.martingaleMaxStakeUsd}
                  onChange={(e) => updateBotConfig({ martingaleMaxStakeUsd: Number(e.target.value) || 10 })}
                  className="w-20 bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1 font-mono text-white"
                />
              </div>
              <div className="text-[11px] text-slate-400 flex flex-wrap gap-3">
                <span>Today: {risk.dayKey === today ? risk.trades : 0}/{botConfig.maxTradesPerDay} bot trades</span>
                <span>Realized today: {fmtUsd(todayPnl)}</span>
                <span>Mode: {mode}</span>
              </div>
              <div className="max-h-40 overflow-y-auto rounded-lg border border-white/10 bg-[#050A0F] p-2 font-mono text-[10px] space-y-1">
                {botLogs.length === 0 ? (
                  <div className="text-slate-600">Auto-trader log will appear here.</div>
                ) : (
                  botLogs.slice(0, 30).map((l, i) => (
                    <div key={i} className="flex gap-2">
                      <span className="text-slate-600">{l.ts}</span>
                      <span className={l.level === "ERR" ? "text-rose-300" : l.level === "TRADE" ? "text-emerald-300" : l.level === "GUARD" ? "text-amber-300" : "text-slate-400"}>
                        [{l.level}]
                      </span>
                      <span className="text-slate-300">{l.msg}</span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* =============================================================== CHARTS */}
      {tab === "charts" && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <LayoutGrid className="w-4 h-4 text-emerald-300" /> SINGLE CHART VIEW
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Each chart has 15 timeframes (1m–15m). Data comes from the free feed (Yahoo Finance / TradingView / HistData) — never Deriv. Auto-refresh 30s.
              </p>
            </div>
            <button
              onClick={() => {
                for (const p of pairsList) void loadChart(p, chartTf[p] || "5m");
              }}
              className="px-3 py-2 rounded-xl bg-[#050A0F] border border-white/10 text-xs font-semibold text-slate-200 hover:text-emerald-300 flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh charts
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <select
              value={chartFocusPair}
              onChange={(e) => setChartFocusPair(e.target.value)}
              className="bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1 text-xs font-mono text-emerald-300"
            >
              {pairsList.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-3">
            {[chartFocusPair].map((pair) => {
              const tf = chartTf[pair] || "5m";
              const entry = chartData[`${pair}:${tf}`];
              const candles = entry?.candles || [];
              const last = candles.length > 0 ? candles[candles.length - 1].close : 0;
              const first = candles.length > 0 ? candles[0].open : 0;
              const chg = first > 0 ? ((last - first) / first) * 100 : 0;
              return (
                <div key={pair} className="bg-[#0A121A]/95 border border-white/10 rounded-2xl p-3">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div>
                      <div className="text-sm font-bold text-white flex items-center gap-2">
                        {pair}
                        {last > 0 && (
                          <span className={`text-[11px] font-mono ${chg >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                            {fmtPrice(last)} ({chg >= 0 ? "+" : ""}
                            {chg.toFixed(2)}%)
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        {entry?.source ? `source: ${entry.source}` : entry?.loading ? "loading…" : entry?.error || "—"}
                        {entry?.updatedAt ? ` · ${new Date(entry.updatedAt).toLocaleTimeString()}` : ""}
                      </div>
                    </div>
                    <select
                      value={tf}
                      onChange={(e) => setChartTf((prev) => ({ ...prev, [pair]: e.target.value }))}
                      className="bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1 text-[11px] font-mono text-emerald-300"
                    >
                      {QX_TIMEFRAMES.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  {entry?.loading && candles.length === 0 ? (
                    <div className="h-[150px] flex items-center justify-center text-xs text-slate-500">
                      <Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading…
                    </div>
                  ) : candles.length === 0 ? (
                    <div className="h-[150px] flex items-center justify-center text-xs text-slate-500 px-2 text-center">
                      {entry?.error || "No data yet"}
                    </div>
                  ) : (
                    <QuotexMiniChart candles={candles} height={150} />
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ============================================================== PAYOUTS */}
      {tab === "payouts" && (
        <section className="bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-300" /> FOREX PAYOUTS (live from Quotex)
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Payout % comes from your connected Quotex account. OTC is hidden by default. {payoutMeta.isWeekend && <span className="text-amber-300">Weekend: forex market is closed.</span>}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {[0, 70, 75, 80, 85].map((v) => (
                <button
                  key={v}
                  onClick={() => setPayoutFilter(v)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border ${
                    payoutFilter === v ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40" : "text-slate-400 border-white/10 hover:text-white"
                  }`}
                >
                  {v === 0 ? "All" : `${v}%+`}
                </button>
              ))}
              <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <input type="checkbox" checked={includeOtc} onChange={(e) => setIncludeOtc(e.target.checked)} className="accent-emerald-500" />
                Show OTC
              </label>
              <button onClick={() => fetchPayouts()} className="p-2 rounded-lg bg-[#050A0F] border border-white/10 text-slate-300 hover:text-emerald-300">
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          {!payoutMeta.connected ? (
            <div className="rounded-xl border border-white/10 bg-[#050A0F] p-6 text-center text-xs text-slate-400">
              No live payouts yet. Connect your Quotex SSID in <button className="text-emerald-300 underline" onClick={() => setTab("settings")}>Settings &amp; SSID</button> to load every forex pair with its payout %.
            </div>
          ) : payouts.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-[#050A0F] p-6 text-center text-xs text-slate-400">
              No forex pair meets this filter right now{payoutFilter > 0 ? ` (min ${payoutFilter}%)` : ""}.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
              {payouts.map((p) => (
                <div key={p.symbol} className="bg-[#050A0F] border border-white/10 rounded-xl p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate font-mono">{p.symbol}</div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {p.name} · {p.isOtc ? "OTC" : "Forex"} · {p.isOpen ? "open" : "closed"}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`text-base font-bold font-mono ${p.payoutPct >= 80 ? "text-emerald-300" : p.payoutPct >= 75 ? "text-amber-300" : "text-slate-300"}`}>
                      {p.payoutPct}%
                    </div>
                    <div className="flex gap-1 mt-1">
                      <button
                        onClick={() => {
                          setQuickAsset(p.symbol);
                          setTab("radar");
                        }}
                        className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 text-[10px] font-bold"
                      >
                        Trade
                      </button>
                      <button
                        onClick={() => {
                          setChartTf((prev) => ({ ...prev, [p.symbol]: prev[p.symbol] || "5m" }));
                          setSelected({ pair: p.symbol, tf: "5m" });
                          setTab("charts");
                        }}
                        className="px-2 py-0.5 rounded-md bg-white/5 text-slate-300 text-[10px] font-bold"
                      >
                        Chart
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ============================================================= STRATEGY */}
      {tab === "strategy" && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <section className="xl:col-span-2 bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4 space-y-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-300" /> STRATEGY ANALYTICS BY TIMEFRAME
            </h2>
            <p className="text-xs text-slate-400">
              {QX_STRATEGY_NAME}: EMA ribbon trend, RSI + MACD momentum, Bollinger stretch and a liquidity-sweep rejection wick, cross-checked across all 15 timeframes. Bands and thresholds are adjusted per timeframe by the optimizer.
            </p>
            {!report ? (
              <p className="text-xs text-slate-400">Run a 150-chart scan to see timeframe statistics.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] font-mono">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-white/10">
                      <th className="py-1.5 pr-2">TF</th>
                      <th className="py-1.5 pr-2">SIGNALS</th>
                      <th className="py-1.5 pr-2">NEUTRAL</th>
                      <th className="py-1.5 pr-2">AVG CONF</th>
                      <th className="py-1.5 pr-2">BEST EV</th>
                      <th className="py-1.5 pr-2">TOP SIGNAL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {QX_TIMEFRAMES.map((tf) => {
                      const st = tfStats[tf.id];
                      if (!st) return null;
                      return (
                        <tr key={tf.id} className="border-b border-white/5">
                          <td className="py-1.5 pr-2 text-white font-bold">{tf.id}</td>
                          <td className="py-1.5 pr-2 text-emerald-300">{st.signals}</td>
                          <td className="py-1.5 pr-2 text-slate-500">{st.neutral}</td>
                          <td className="py-1.5 pr-2 text-cyan-300">{st.signals > 0 ? `${st.avgConf.toFixed(0)}%` : "—"}</td>
                          <td className={`py-1.5 pr-2 ${st.bestEv >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                            {st.signals > 0 ? `${st.bestEv >= 0 ? "+" : ""}${st.bestEv.toFixed(2)}%` : "—"}
                          </td>
                          <td className="py-1.5 pr-2 text-slate-300">{st.topPair}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {report && (
              <div className="text-[10px] text-slate-500 font-mono">
                Scan time {(report.elapsedMs / 1000).toFixed(1)}s · settings: EMA {report.settings.emaFast}/{report.settings.emaSlow}/{report.settings.emaTrend} · RSI {report.settings.rsiPeriod} ({report.settings.rsiCallMin}/{report.settings.rsiPutMax}) · BB {report.settings.bbPeriod}/{report.settings.bbStd} · wick {report.settings.wickMinPct} · sweep {report.settings.sweepLookback} · expiry {report.settings.expiryBars} bar(s) · min conf {report.settings.minConfidence}%
                {Object.keys(optStore.applied).length > 0 && ` · optimizer overrides applied for ${Object.keys(optStore.applied).join(", ")}`}
              </div>
            )}
          </section>
          <section className="bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">STRATEGY SETTINGS</h2>
              <button onClick={() => setSettings(DEFAULT_QX_SETTINGS)} className="text-[11px] text-slate-400 hover:text-white">
                Reset
              </button>
            </div>
            <p className="text-[11px] text-slate-400">These settings are used for the next scan (unless optimizer settings are applied for a pair/timeframe).</p>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              {(
                [
                  ["emaFast", "EMA fast", 2, 40, 1],
                  ["emaSlow", "EMA slow", 3, 80, 1],
                  ["emaTrend", "EMA trend", 5, 150, 1],
                  ["rsiPeriod", "RSI period", 5, 30, 1],
                  ["rsiCallMin", "RSI CALL min", 50, 80, 1],
                  ["rsiPutMax", "RSI PUT max", 20, 50, 1],
                  ["bbPeriod", "Bollinger period", 8, 40, 1],
                  ["bbStd", "Bollinger std", 1.2, 3.5, 0.1],
                  ["atrPeriod", "ATR period", 5, 30, 1],
                  ["wickMinPct", "Rejection wick min", 0.15, 0.85, 0.05],
                  ["sweepLookback", "Sweep lookback", 6, 60, 1],
                  ["minConfidence", "Min confidence %", 50, 98, 1],
                  ["expiryBars", "Expiry bars", 1, 4, 1],
                  ["sessionStartUtc", "Session start UTC", 0, 23, 1],
                  ["sessionEndUtc", "Session end UTC", 0, 24, 1],
                ] as Array<[keyof QxStrategySettings, string, number, number, number]>
              ).map(([key, label, min, max, step]) => (
                <label key={key} className="block">
                  <span className="text-slate-500">{label}</span>
                  <input
                    type="number"
                    min={min}
                    max={max}
                    step={step}
                    value={settings[key]}
                    onChange={(e) => updateSetting(key, Number(e.target.value))}
                    className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white"
                  />
                </label>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* ============================================================= CALENDAR */}
      {tab === "calendar" && (
        <section className="bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-emerald-300" /> TRADE CALENDAR
            </h2>
            <div className="flex items-center gap-2">
              <button onClick={() => shiftMonth(-1)} className="p-1.5 rounded-lg bg-[#050A0F] border border-white/10 text-slate-300 hover:text-white">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono text-white min-w-[80px] text-center">{calMonth}</span>
              <button onClick={() => shiftMonth(1)} className="p-1.5 rounded-lg bg-[#050A0F] border border-white/10 text-slate-300 hover:text-white">
                <ChevronRight className="w-4 h-4" />
              </button>
              <span className={`text-xs font-mono ml-2 ${calendar.totalPnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                Month P&amp;L: {fmtUsd(calendar.totalPnl)}
              </span>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1.5 text-center text-[10px] text-slate-500">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div key={d}>{d}</div>
            ))}
            {Array.from({ length: calendar.startWd }, (_, i) => (
              <div key={`empty-${i}`} />
            ))}
            {Array.from({ length: calendar.daysInMonth }, (_, i) => {
              const day = i + 1;
              const d = calendar.byDay[day];
              return (
                <div
                  key={day}
                  className={`rounded-lg border p-2 min-h-[62px] text-left ${
                    d
                      ? d.pnl > 0
                        ? "border-emerald-500/40 bg-emerald-500/10"
                        : d.pnl < 0
                          ? "border-rose-500/40 bg-rose-500/10"
                          : "border-white/10 bg-white/5"
                      : "border-white/5 bg-[#050A0F]"
                  }`}
                >
                  <div className="text-[11px] text-slate-400 font-mono">{day}</div>
                  {d && (
                    <>
                      <div className={`text-[11px] font-bold font-mono ${d.pnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{fmtUsd(d.pnl)}</div>
                      <div className="text-[9px] text-slate-500">
                        {d.trades} trade{d.trades === 1 ? "" : "s"} · {d.wins}W/{d.losses}L
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          {closedOrders.length === 0 && <p className="text-xs text-slate-500">Closed trades from your Quotex account will fill this calendar.</p>}
        </section>
      )}

      {/* ============================================================= BACKTEST */}
      {tab === "backtest" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Single backtest */}
            <section className="bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4 space-y-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-emerald-300" /> WALK-FORWARD BACKTEST
              </h2>
              <p className="text-xs text-slate-400">
                Tests the strategy on history: first 60% in-sample, last 40% out-of-sample. Score is payout-adjusted expectancy. History comes from Quotex (if connected), HistData or Yahoo — never Deriv.
              </p>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <label className="block">
                  <span className="text-slate-500">Pair</span>
                  <select value={btPair} onChange={(e) => setBtPair(e.target.value)} className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white">
                    {allPairs.map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-slate-500">Timeframe</span>
                  <select value={btTf} onChange={(e) => setBtTf(e.target.value)} className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white">
                    {QX_TIMEFRAMES.map((t) => (
                      <option key={t.id} value={t.id}>{t.label}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-slate-500">Lookback days (1–30)</span>
                  <input type="number" min={1} max={30} value={btDays} onChange={(e) => setBtDays(Math.min(30, Math.max(1, Number(e.target.value) || 7)))} className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white" />
                </label>
                <label className="block">
                  <span className="text-slate-500">Payout %</span>
                  <input type="number" min={50} max={100} value={btPayout} onChange={(e) => setBtPayout(Math.min(100, Math.max(50, Number(e.target.value) || 80)))} className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white" />
                </label>
              </div>
              <button
                onClick={runBacktest}
                disabled={btLoading}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center justify-center gap-2"
              >
                {btLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FlaskConical className="w-4 h-4" />}
                {btLoading ? "Running backtest…" : "Run Backtest"}
              </button>
              {btResult && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                    <span className="text-white font-bold">{btResult.pair} · {btResult.timeframe}</span>
                    <span className={`px-2 py-0.5 rounded-md border font-bold ${
                      btResult.result.verdict === "VALIDATED"
                        ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                        : btResult.result.verdict === "OVERFIT"
                          ? "bg-rose-500/15 border-rose-500/40 text-rose-300"
                          : "bg-amber-500/15 border-amber-500/40 text-amber-300"
                    }`}>
                      {btResult.result.verdict}
                    </span>
                    <span className="text-slate-500">{btResult.bars} bars · {btResult.candles1m} 1m bars · {btResult.source} · BE {btResult.result.breakEvenWinRatePct.toFixed(1)}%</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px] font-mono">
                      <thead>
                        <tr className="text-left text-slate-500 border-b border-white/10">
                          <th className="py-1.5 pr-2">SEGMENT</th>
                          <th className="py-1.5 pr-2">TRADES</th>
                          <th className="py-1.5 pr-2">WIN %</th>
                          <th className="py-1.5 pr-2">EXPECT.</th>
                          <th className="py-1.5 pr-2">PF</th>
                          <th className="py-1.5 pr-2">MAX DD</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[
                          ["In-sample", btResult.result.inSample],
                          ["Out-of-sample", btResult.result.outOfSample],
                          ["Overall", btResult.result.overall],
                        ].map(([label, m]: any) => (
                          <tr key={label} className="border-b border-white/5">
                            <td className="py-1.5 pr-2 text-slate-300">{label}</td>
                            <td className="py-1.5 pr-2 text-white">{m.trades}</td>
                            <td className="py-1.5 pr-2 text-cyan-300">{m.winRatePct}%</td>
                            <td className={`py-1.5 pr-2 ${m.expectancyPct >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{m.expectancyPct >= 0 ? "+" : ""}{m.expectancyPct}%</td>
                            <td className="py-1.5 pr-2 text-slate-300">{m.profitFactor}</td>
                            <td className="py-1.5 pr-2 text-amber-300">{m.maxDrawdownPct}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {btResult.result.trades.length > 0 && (
                    <div className="max-h-40 overflow-y-auto rounded-lg border border-white/10 bg-[#050A0F]">
                      <table className="w-full text-[10px] font-mono">
                        <thead>
                          <tr className="text-left text-slate-500 border-b border-white/10">
                            <th className="px-2 py-1">TIME</th>
                            <th className="px-2 py-1">SIDE</th>
                            <th className="px-2 py-1">CONF</th>
                            <th className="px-2 py-1">RESULT</th>
                            <th className="px-2 py-1">P/L</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...btResult.result.trades].reverse().slice(0, 30).map((t, i) => (
                            <tr key={i} className="border-b border-white/5">
                              <td className="px-2 py-1 text-slate-500">{new Date(t.time * 1000).toLocaleString()}</td>
                              <td className={`px-2 py-1 ${t.direction === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{t.direction}</td>
                              <td className="px-2 py-1 text-cyan-300">{t.confidence}%</td>
                              <td className={`px-2 py-1 ${t.result === "WIN" ? "text-emerald-300" : t.result === "LOSS" ? "text-rose-300" : "text-slate-400"}`}>{t.result}</td>
                              <td className={`px-2 py-1 ${t.profitUnits >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{t.profitUnits >= 0 ? "+" : ""}{t.profitUnits.toFixed(2)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Optimizer */}
            <section className="bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4 space-y-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-cyan-300" /> PER-TIMEFRAME OPTIMIZER
              </h2>
              <p className="text-xs text-slate-400">
                Sweeps strategy settings across all 15 timeframes (1m–15m) for one pair. Finds the best settings per timeframe on out-of-sample data after payout, then applies them to the live scanner and auto-trader.
              </p>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <label className="block">
                  <span className="text-slate-500">Pair</span>
                  <select value={optPair} onChange={(e) => setOptPair(e.target.value)} className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white">
                    {allPairs.map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-slate-500">Lookback days (1–30)</span>
                  <input type="number" min={1} max={30} value={optDays} onChange={(e) => setOptDays(Math.min(30, Math.max(1, Number(e.target.value) || 7)))} className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white" />
                </label>
                <label className="block">
                  <span className="text-slate-500">Payout %</span>
                  <input type="number" min={50} max={100} value={optPayout} onChange={(e) => setOptPayout(Math.min(100, Math.max(50, Number(e.target.value) || 80)))} className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white" />
                </label>
                <label className="block">
                  <span className="text-slate-500">Setups per timeframe</span>
                  <input type="number" min={10} max={5000} step={10} value={optCombos} onChange={(e) => setOptCombos(Math.min(5000, Math.max(10, Number(e.target.value) || 300)))} className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white" />
                </label>
              </div>
              <button
                onClick={runOptimizer}
                disabled={optLoading}
                className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center justify-center gap-2"
              >
                {optLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {optLoading ? `Optimizing ${optCombos} setups × 15 timeframes…` : `Optimize ${optPair} (${optCombos} setups × 15 TFs)`}
              </button>
              {optReport && (
                <div className="space-y-2">
                  <div className="text-[11px] font-mono text-slate-400">
                    {optReport.pair} · {optReport.candles1m} 1m bars · source {optReport.source} · {optReport.elapsedMs}ms · payout {optReport.payoutPct}%
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[10px] font-mono">
                      <thead>
                        <tr className="text-left text-slate-500 border-b border-white/10">
                          <th className="py-1.5 pr-2">TF</th>
                          <th className="py-1.5 pr-2">OOS TR</th>
                          <th className="py-1.5 pr-2">OOS WIN%</th>
                          <th className="py-1.5 pr-2">EXPECT.</th>
                          <th className="py-1.5 pr-2">PF</th>
                          <th className="py-1.5 pr-2">DD</th>
                          <th className="py-1.5 pr-2">VERDICT</th>
                        </tr>
                      </thead>
                      <tbody>
                        {optReport.timeframes.map((t) => (
                          <tr key={t.timeframe} className="border-b border-white/5">
                            <td className="py-1.5 pr-2 text-white font-bold">{t.timeframe}</td>
                            <td className="py-1.5 pr-2 text-slate-300">{t.best?.oosTrades ?? 0}</td>
                            <td className="py-1.5 pr-2 text-cyan-300">{t.best?.oosWinRatePct ?? 0}%</td>
                            <td className={`py-1.5 pr-2 ${(t.best?.oosExpectancyPct ?? 0) >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                              {(t.best?.oosExpectancyPct ?? 0) >= 0 ? "+" : ""}{t.best?.oosExpectancyPct ?? 0}%
                            </td>
                            <td className="py-1.5 pr-2 text-slate-300">{t.best?.oosProfitFactor ?? 0}</td>
                            <td className="py-1.5 pr-2 text-amber-300">{t.best?.oosMaxDrawdownPct ?? 0}%</td>
                            <td className="py-1.5 pr-2">
                              <span className={`px-1.5 py-0.5 rounded ${
                                t.best?.verdict === "VALIDATED"
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : t.best?.verdict === "OVERFIT"
                                    ? "bg-rose-500/15 text-rose-300"
                                    : "bg-amber-500/15 text-amber-300"
                              }`}>
                                {t.best?.verdict || "—"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button
                    onClick={() => applyOptimized(optReport.pair)}
                    className="w-full py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-bold text-xs"
                  >
                    Apply best settings for {optReport.pair} (all 15 timeframes)
                  </button>
                </div>
              )}
              {optStore.reports.length > 0 && (
                <div className="border-t border-white/10 pt-3 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-300">SAVED OPTIMIZER REPORTS</div>
                  {optStore.reports.map((r) => (
                    <div key={r.pair} className="flex flex-wrap items-center justify-between gap-2 bg-[#050A0F] border border-white/10 rounded-lg px-2.5 py-2 text-[11px] font-mono">
                      <span className="text-white font-bold">{r.pair}</span>
                      <span className="text-slate-500">{r.lookbackDays}d · payout {r.payoutPct}% · {new Date(r.generatedAt).toLocaleString()}</span>
                      <span className="flex gap-1.5">
                        <button onClick={() => applyOptimized(r.pair)} className="px-2 py-1 rounded-md bg-emerald-500/15 text-emerald-300 text-[10px] font-bold">Apply</button>
                        <button onClick={() => clearApplied(r.pair)} className="px-2 py-1 rounded-md bg-white/5 text-slate-300 text-[10px] font-bold">Clear</button>
                      </span>
                    </div>
                  ))}
                  <button onClick={() => clearApplied()} className="text-[10px] text-slate-400 hover:text-rose-300">
                    Clear all applied optimizer settings
                  </button>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ============================================================== HISTORY */}
      {tab === "history" && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <section className="xl:col-span-2 bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <History className="w-4 h-4 text-emerald-300" /> QUOTEX TRADE HISTORY
              </h2>
              <button onClick={() => fetchOrders()} className="p-2 rounded-lg bg-[#050A0F] border border-white/10 text-slate-300 hover:text-emerald-300">
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
            {orders.length === 0 ? (
              <p className="text-xs text-slate-400">No orders yet. Trades placed from this desk (manual or auto-trader) appear here and settle automatically.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] font-mono">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-white/10">
                      <th className="py-1.5 pr-2">TIME</th>
                      <th className="py-1.5 pr-2">ASSET</th>
                      <th className="py-1.5 pr-2">SIDE</th>
                      <th className="py-1.5 pr-2">STAKE</th>
                      <th className="py-1.5 pr-2">PAYOUT</th>
                      <th className="py-1.5 pr-2">DUR</th>
                      <th className="py-1.5 pr-2">STATUS</th>
                      <th className="py-1.5 pr-2">P/L</th>
                      {showShadow && <th className="py-1.5 pr-2">MTG STEP</th>}
                      {showShadow && <th className="py-1.5 pr-2">SHADOW STAKE</th>}
                      {showShadow && <th className="py-1.5 pr-2">SHADOW P/L</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {closedOrders.slice(0, 100).map((o) => {
                      const sh = shadowMtg.rows[o.orderId];
                      return (
                        <tr key={o.orderId} className="border-b border-white/5">
                          <td className="py-1.5 pr-2 text-slate-500">{new Date(o.openedAt).toLocaleString()}</td>
                          <td className="py-1.5 pr-2 text-white font-bold">{o.asset}</td>
                          <td className={`py-1.5 pr-2 font-bold ${o.direction === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{o.direction}</td>
                          <td className="py-1.5 pr-2 text-slate-300">{fmtUsd(o.amount)}</td>
                          <td className="py-1.5 pr-2 text-amber-300">{o.payoutPct || "—"}%</td>
                          <td className="py-1.5 pr-2 text-slate-300">{o.durationSec}s</td>
                          <td className={`py-1.5 pr-2 font-bold ${o.status === "WON" ? "text-emerald-300" : o.status === "LOST" ? "text-rose-300" : "text-slate-400"}`}>{o.status}</td>
                          <td className={`py-1.5 pr-2 ${Number(o.profit) >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{fmtUsd(Number(o.profit || 0))}</td>
                          {showShadow && (
                            <>
                              <td className="py-1.5 pr-2 text-violet-300">S{sh ? sh.step + 1 : 1}</td>
                              <td className="py-1.5 pr-2 text-violet-300">{sh ? fmtUsd(sh.stake) : "—"}</td>
                              <td className={`py-1.5 pr-2 ${sh && sh.pnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{sh ? fmtUsd(sh.pnl) : "—"}</td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {activeOrders.length > 0 && (
              <div className="text-[11px] font-mono text-cyan-300">
                Open: {activeOrders.map((o) => `${o.asset} ${o.direction} ${fmtUsd(o.amount)} (${o.durationSec}s)`).join(" · ")}
              </div>
            )}
          </section>

          {/* Shadow martingale */}
          <section className="bg-[#0A121A]/95 border border-violet-500/25 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-violet-300" /> SHADOW MARTINGALE
              </h2>
              <button onClick={() => setShowShadow((v) => !v)} className="text-[11px] text-slate-400 hover:text-white">
                {showShadow ? "Hide columns" : "Show columns"}
              </button>
            </div>
            <p className="text-[11px] text-slate-400">
              Replays your real closed trades with a hypothetical recovery stake schedule. Nothing is traded here — it only measures whether martingale would have helped or hurt.
            </p>
            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <label className="block">
                <span className="text-slate-500">Base stake $</span>
                <input type="number" min={1} value={mtgBase} onChange={(e) => setMtgBase(Math.max(1, Number(e.target.value) || 1))} className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white" />
              </label>
              <label className="block">
                <span className="text-slate-500">Multiplier</span>
                <input type="number" min={1} max={10} step={0.1} value={mtgMult} onChange={(e) => setMtgMult(Math.min(10, Math.max(1, Number(e.target.value) || 2)))} className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white" />
              </label>
              <label className="block">
                <span className="text-slate-500">Max steps</span>
                <input type="number" min={1} max={8} value={mtgSteps} onChange={(e) => setMtgSteps(Math.min(8, Math.max(1, Number(e.target.value) || 3)))} className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2 py-1.5 font-mono text-white" />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
              <div className="bg-[#050A0F] border border-white/10 rounded-xl p-2.5">
                <div className="text-slate-500">Actual P&amp;L</div>
                <div className={`text-lg font-bold ${shadowMtg.actualTotal >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{fmtUsd(shadowMtg.actualTotal)}</div>
              </div>
              <div className="bg-[#050A0F] border border-white/10 rounded-xl p-2.5">
                <div className="text-slate-500">Shadow MTG P&amp;L</div>
                <div className={`text-lg font-bold ${shadowMtg.mtgTotal >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{fmtUsd(shadowMtg.mtgTotal)}</div>
              </div>
              <div className="bg-[#050A0F] border border-white/10 rounded-xl p-2.5">
                <div className="text-slate-500">Difference</div>
                <div className={`text-lg font-bold ${shadowMtg.delta >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{shadowMtg.delta >= 0 ? "+" : ""}{fmtUsd(shadowMtg.delta)}</div>
              </div>
              <div className="bg-[#050A0F] border border-white/10 rounded-xl p-2.5">
                <div className="text-slate-500">Peak stake / step</div>
                <div className="text-lg font-bold text-violet-300">{fmtUsd(shadowMtg.peak)} / S{shadowMtg.maxStep + 1}</div>
              </div>
            </div>
            <div className="text-[10px] text-slate-500">{shadowMtg.count} settled trade(s) replayed in chronological order. A win or draw resets the step; a loss moves one step up (capped at {mtgSteps}).</div>
          </section>
        </div>
      )}

      {/* ============================================================= SETTINGS */}
      {tab === "settings" && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <section className="bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4 space-y-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Plug className="w-4 h-4 text-emerald-300" /> CONNECT QUOTEX (SSID)
            </h2>
            <p className="text-xs text-slate-400">
              Open Quotex in your browser → F12 → Application → Cookies → copy the <span className="font-mono text-slate-300">ssid</span> value. You can also paste the WebSocket line <span className="font-mono text-slate-300">{`42["authorization",{...}]`}</span> or the session JSON. The bridge picks out the session token. Demo and Real SSIDs are stored separately. Demo is the default.
            </p>
            <div className="inline-flex p-1 rounded-xl bg-[#050A0F] border border-emerald-500/20">
              {(["DEMO", "REAL"] as const).map((m) => (
                <button
                  key={m}
                  onClick={async () => {
                    const res = await fetch("/api/quotex/connect", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "switch_mode", accountMode: m }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (data.config) setConfig(data.config);
                    if (data.bridge) setBridge(data.bridge);
                    if (data.switchedOnly) showToast("ok", `Switched to ${m} — paste your ${m} SSID`);
                    else if (data.ok) {
                      setConnected(Boolean(data.bridge?.connected));
                      showToast("ok", `Connected to Quotex (${m})`);
                    } else if (data.error) showToast("err", data.error);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold ${
                    mode === m ? (m === "REAL" ? "bg-rose-500/20 text-rose-300 border border-rose-400/40" : "bg-cyan-500/20 text-cyan-300 border border-cyan-400/40") : "text-slate-400 hover:text-white"
                  }`}
                >
                  {m === "DEMO" ? "Demo account" : "Real account"}
                </button>
              ))}
            </div>
            <div className="text-[11px] font-mono text-slate-500">
              Saved SSIDs: DEMO {config?.hasSsidByMode?.DEMO ? `✓ ${config.maskedSsidByMode?.DEMO}` : "—"} · REAL{" "}
              {config?.hasSsidByMode?.REAL ? `✓ ${config.maskedSsidByMode?.REAL}` : "—"}
            </div>
            <label className="block text-[11px]">
              <span className="text-slate-500">Paste {mode} SSID</span>
              <textarea
                value={ssidInput}
                onChange={(e) => setSsidInput(e.target.value)}
                rows={3}
                placeholder={config?.hasSsid ? "Leave empty to reconnect with the saved SSID" : "Paste ssid, session token, or the 42[\"authorization\",...] line here"}
                className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2.5 py-2 font-mono text-[11px] text-white resize-none"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => handleConnect(mode)}
                disabled={connecting}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center gap-2"
              >
                {connecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" />}
                {config?.hasSsidByMode?.[mode] || ssidInput.trim() ? "Connect / Reconnect" : "Connect"}
              </button>
              <button
                onClick={handleDisconnect}
                disabled={!isConnected}
                className="px-4 py-2 rounded-xl bg-[#050A0F] border border-rose-500/30 text-rose-300 hover:bg-rose-500/10 disabled:opacity-40 text-xs font-semibold flex items-center gap-2"
              >
                <PowerOff className="w-3.5 h-3.5" /> Disconnect
              </button>
              <button
                onClick={() => {
                  void fetchStatus();
                  void fetchOrders();
                }}
                className="px-3 py-2 rounded-xl bg-[#050A0F] border border-white/10 text-xs text-slate-300 hover:text-white"
              >
                Refresh
              </button>
            </div>
            <div className="text-[11px] font-mono text-slate-400">
              Bridge: {bridge?.bridgeOnline ? "online" : "starting/offline"} · {isConnected ? `connected (${mode}, ${bridge?.uptimeSec || 0}s)` : "disconnected"}
              {bridge?.lastError && <span className="text-rose-300"> · {bridge.lastError}</span>}
            </div>
          </section>

          <section className="bg-[#0A121A]/95 border border-white/10 rounded-2xl p-4 space-y-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Settings className="w-4 h-4 text-emerald-300" /> DESK PREFERENCES
            </h2>
            <label className="block text-[11px]">
              <span className="text-slate-500">Monitored pairs (up to 10–12, comma separated) — these feed the 150-chart scan and multi-chart monitor</span>
              <textarea
                value={pairsDraft}
                onChange={(e) => setPairsDraft(e.target.value)}
                rows={2}
                className="mt-1 w-full bg-[#050A0F] border border-white/10 rounded-lg px-2.5 py-2 font-mono text-[11px] text-white resize-none"
              />
            </label>
            <button onClick={handleSavePairs} className="px-4 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-bold text-xs">
              Save pairs
            </button>
            <div className="text-[11px] text-slate-400">
              Default min payout:{" "}
              <span className="text-amber-300 font-mono">{config?.minPayoutPct ?? 80}%</span> · OTC default:{" "}
              <span className="font-mono">{config?.includeOtc ? "on" : "off"}</span> · Active asset: <span className="font-mono text-slate-200">{config?.activeSymbol || "EURUSD"}</span>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px]">
              {[75, 80, 85].map((v) => (
                <button
                  key={v}
                  onClick={() => {
                    void handleSavePrefs({ minPayoutPct: v });
                    setScanMinPayout(v);
                    void updateBotConfig({ minPayoutPct: v });
                  }}
                  className={`px-2.5 py-1 rounded-lg border font-mono ${
                    (config?.minPayoutPct ?? 80) === v ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40" : "text-slate-400 border-white/10"
                  }`}
                >
                  min {v}%
                </button>
              ))}
              <label className="flex items-center gap-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={includeOtc}
                  onChange={(e) => {
                    setIncludeOtc(e.target.checked);
                    void handleSavePrefs({ includeOtc: e.target.checked });
                  }}
                  className="accent-emerald-500"
                />
                Include OTC by default
              </label>
            </div>
            <div className="border-t border-white/10 pt-3">
              <div className="text-[11px] font-semibold text-slate-300 mb-1.5">BRIDGE LOG</div>
              <div className="max-h-56 overflow-y-auto rounded-lg border border-white/10 bg-[#050A0F] p-2 font-mono text-[10px] space-y-1">
                {(bridge?.logs || []).length === 0 ? (
                  <div className="text-slate-600">No bridge logs yet.</div>
                ) : (
                  (bridge?.logs || []).map((l, i) => (
                    <div key={i} className="flex gap-2">
                      <span className="text-slate-600">{new Date(l.ts).toLocaleTimeString()}</span>
                      <span className={LEVEL_COLORS[l.level] || "text-slate-400"}>[{l.level}]</span>
                      <span className="text-slate-300">{l.message}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="text-[10px] text-slate-500 leading-relaxed">
              Quotex has no official API. This desk uses the open-source <span className="font-mono">pyquotex</span> library through a local Python bridge and keeps the session alive with automatic reconnects. Start on demo. Quotex is not licensed in many countries — trade only what you can afford to lose.
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
