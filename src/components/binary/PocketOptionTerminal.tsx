"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Flame,
  FlaskConical,
  HelpCircle,
  History,
  Keyboard,
  Loader2,
  Newspaper,
  Pause,
  Play,
  Plug,
  PowerOff,
  Radar,
  RefreshCw,
  Save,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
  Trash2,
  TrendingUp,
  Trophy,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from "lucide-react";
import { BinaryLiveChart } from "@/components/binary/BinaryLiveChart";
import { BinaryMarketPickerModal } from "@/components/binary/BinaryMarketPickerModal";
import { BinaryStrategyAnalytics } from "@/components/binary/BinaryStrategyAnalytics";
import { BinaryBacktestLab } from "@/components/binary/BinaryBacktestLab";
import { BinaryNewsPanel } from "@/components/binary/BinaryNewsPanel";
import { BinaryTradeCalendar } from "@/components/binary/BinaryTradeCalendar";
import { BinaryAccountMenu } from "@/components/binary/BinaryAccountMenu";
import { NumericInput } from "@/components/binary/NumericInput";
import { PocketOptionAutoScanPanel } from "@/components/binary/PocketOptionAutoScanPanel";
import type { PoPayoutItem } from "@/lib/binaryPocketOption";
import type { PoAutoScanReport } from "@/lib/pocketOptionAutoScan";
import { ALL_BINARY_STRATEGIES } from "@/lib/binaryStrategy";
import type { DerivCandle, DerivMarketSymbol } from "@/lib/derivClient";
import {
  ALL_TIMEFRAMES,
  type BinaryExecutionMode,
  type BinaryStrategyId,
  type BinaryTimeframe,
} from "@/lib/binaryStrategy";
import {
  computeCapitalMartingaleSchedule,
  type BinaryAccountMetrics,
  type BinaryClosedTrade,
  type BinaryOpenContract,
  type StrategyPerformanceRow,
} from "@/lib/binaryDemoMath";
import type {
  AiCoreState,
  BinaryActivityLogEntry,
  RadarOpportunity,
  SymbolBinaryConfig,
} from "@/lib/binaryEngineRunner";
import type { BinaryTradingPreset } from "@/lib/binaryPresets";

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
  hasSsidByMode?: Record<PocketOptionAccountMode, boolean>;
  maskedSsidByMode?: Record<PocketOptionAccountMode, string>;
  tournamentId: string;
  activeSymbol: string;
  defaultStakeUsd: number;
  defaultDurationSec: number;
}

interface BinaryConfigView {
  accountMode: string;
  autoTradeEnabled: boolean;
  executionMode: BinaryExecutionMode;
  activeSymbol: string;
  activeTimeframe: BinaryTimeframe;
  symbolConfigs: SymbolBinaryConfig[];
  disabledStrategies: BinaryStrategyId[];
  stakeMode: "FIXED" | "RISK_PCT" | "MTG_CAPITAL";
  stakeUsd: number;
  riskPct: number;
  minConfidence: number;
  maxConcurrentTrades: number;
  maxTradesPerSymbol: number;
  cooldownSeconds: number;
  martingaleEnabled: boolean;
  martingaleMultiplier: number;
  martingaleMaxSteps: number;
  martingaleScope: "GLOBAL" | "PER_SYMBOL";
  martingaleMinConfidence: number;
  martingaleCapitalMinPayoutPct?: number;
  maxSingleStakeUsd: number;
  dailyStopLossType: "USD" | "PCT";
  dailyStopLossValue: number;
  dailyTakeProfitType: "USD" | "PCT";
  dailyTakeProfitValue: number;
  trailingProfitLockEnabled?: boolean;
  trailingProfitTriggerUsd?: number;
  trailingProfitLockPct?: number;
  newsBlackoutEnabled?: boolean;
  newsBlackoutMins?: number;
  autoPruneEnabled: boolean;
  autoPruneMinWinRate: number;
  autoPruneWindow: number;
  calibrationMinWinRate?: number;
  minPayoutPct?: number;
  allowedTimeframes?: BinaryTimeframe[];
  tradeMarketScope?: "ALL" | "FOREX" | "OTC" | "CRYPTO" | "COMMODITIES";
  autoSessionScope?: boolean;
  tradingSessions?: Array<"ASIA" | "LONDON" | "NEW_YORK">;
  telegramEnabled: boolean;
  telegramBotToken: string;
  telegramChatId: string;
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
  { label: "30m", sec: 1800 },
  { label: "1h", sec: 3600 },
];

const STAKE_PRESETS = [1, 2, 5, 10, 25, 50];

function toTradingViewSymbol(asset: string): string {
  const clean = asset.replace(/_otc$/i, "").replace(/^#/, "").toUpperCase();
  if (clean === "XAUUSD") return "OANDA:XAUUSD";
  if (clean === "XAGUSD") return "OANDA:XAGUSD";
  return `FX:${clean}`;
}

function detectSsidMode(raw: string): PocketOptionAccountMode | null {
  const s = raw.trim();
  if (!s.startsWith('42["auth",') || !s.endsWith("]")) return null;
  try {
    const parsed = JSON.parse(s.slice('42["auth",'.length, -1));
    if (!parsed || typeof parsed !== "object") return null;
    if (
      Number(parsed.isTournament) === 1 ||
      parsed.tournamentId ||
      (typeof parsed.currentUrl === "string" && parsed.currentUrl.toLowerCase().includes("tournament"))
    ) {
      return "TOURNAMENT";
    }
    if (Number(parsed.isDemo) === 1) return "DEMO";
    if (Number(parsed.isDemo) === 0) return "REAL";
  } catch {
    // ignore malformed json
  }
  return null;
}

function formatCountdown(expiryTime: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((expiryTime - nowMs) / 1000));
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function playTradeSound(outcome: "WIN" | "LOSS" | "TIE") {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (outcome === "WIN") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.09);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
      osc.start();
      osc.stop(ctx.currentTime + 0.29);
    } else if (outcome === "LOSS") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(300, ctx.currentTime);
      osc.frequency.setValueAtTime(210, ctx.currentTime + 0.1);
      gain.gain.setValueAtTime(0.07, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.start();
      osc.stop(ctx.currentTime + 0.26);
    }
  } catch {
    // ignore audio errors
  }
}

export function PocketOptionTerminal({ onExitPocketOption }: PocketOptionTerminalProps) {
  // Bridge & PO auth state
  const [config, setConfig] = useState<PoConfigView | null>(null);
  const [bridge, setBridge] = useState<BridgeSnapshot | null>(null);
  const [accountMode, setAccountMode] = useState<PocketOptionAccountMode>("DEMO");
  const [ssidInput, setSsidInput] = useState("");
  const [showSsid, setShowSsid] = useState(false);
  const [tournamentIdInput, setTournamentIdInput] = useState("");
  const [showGuide, setShowGuide] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [savingSsidOnly, setSavingSsidOnly] = useState(false);

  // Pair, chart & quick trade state
  const [otcEnabled, setOtcEnabled] = useState(false);
  const [basePair, setBasePair] = useState("EURUSD");
  const [customAsset, setCustomAsset] = useState("");
  const [stakeUsd, setStakeUsd] = useState(5);
  const [durationSec, setDurationSec] = useState(900); // Default 15m for Forex!
  const [activeTimeframe, setActiveTimeframe] = useState<BinaryTimeframe>("15m");
  const [chartMode, setChartMode] = useState<"ai" | "tv">("tv");
  const [hotkeysEnabled, setHotkeysEnabled] = useState(false);
  const [placingSide, setPlacingSide] = useState<"CALL" | "PUT" | null>(null);
  const [confirmRealSide, setConfirmRealSide] = useState<"CALL" | "PUT" | null>(null);

  // Shared Binary Engine (Deriv-parity features)
  const [botConfig, setBotConfig] = useState<BinaryConfigView | null>(null);
  const [aiState, setAiState] = useState<AiCoreState>("STANDBY");
  const [metrics, setMetrics] = useState<BinaryAccountMetrics | null>(null);
  const [openContracts, setOpenContracts] = useState<BinaryOpenContract[]>([]);
  const [closedTrades, setClosedTrades] = useState<BinaryClosedTrade[]>([]);
  const [strategyAnalytics, setStrategyAnalytics] = useState<StrategyPerformanceRow[]>([]);
  const [radar, setRadar] = useState<RadarOpportunity[]>([]);
  const [candles, setCandles] = useState<DerivCandle[]>([]);
  const [activityLog, setActivityLog] = useState<BinaryActivityLogEntry[]>([]);
  const [whyNotTrading, setWhyNotTrading] = useState<string[]>([]);
  const [symbols, setSymbols] = useState<DerivMarketSymbol[]>([]);
  const [presets, setPresets] = useState<BinaryTradingPreset[]>([]);

  // Tabs & modals
  const [activeTab, setActiveTab] = useState<
    "radar" | "autoscan" | "analytics" | "news" | "calendar" | "backtest" | "settings" | "history"
  >("radar");
  const [settingsSubTab, setSettingsSubTab] = useState<"accounts" | "risk" | "notifications">("risk");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [fxModalOpen, setFxModalOpen] = useState(false);
  const [fxPayouts, setFxPayouts] = useState<PoPayoutItem[]>([]);
  const [fxScanReport, setFxScanReport] = useState<PoAutoScanReport | null>(null);
  const [fxLoading, setFxLoading] = useState(false);
  const [fxSelected, setFxSelected] = useState<Set<string>>(new Set());
  const [fxAdding, setFxAdding] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [scanningNow, setScanningNow] = useState(false);
  const [engineBusy, setEngineBusy] = useState(false);

  // History & What-If Martingale
  const [historyFilterResult, setHistoryFilterResult] = useState<"ALL" | "WIN" | "LOSS">("ALL");
  const [historyFilterSymbol, setHistoryFilterSymbol] = useState<string>("ALL");
  const [historyPage, setHistoryPage] = useState(1);
  const [showMtgShadow, setShowMtgShadow] = useState(true);
  const [selectedTradeIds, setSelectedTradeIds] = useState<string[]>([]);
  const [deletingTrades, setDeletingTrades] = useState(false);

  // Telegram & Preset form
  const [tgEnabledIn, setTgEnabledIn] = useState(true);
  const [tgTokenIn, setTgTokenIn] = useState("");
  const [tgChatIdIn, setTgChatIdIn] = useState("");
  const [newPresetName, setNewPresetName] = useState("");

  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const tvContainerRef = useRef<HTMLDivElement | null>(null);
  const prevOpenIdsRef = useRef<Set<string> | null>(null);
  const initializedModeRef = useRef(false);

  const activeAsset = useMemo(() => {
    if (customAsset.trim()) return customAsset.trim();
    return otcEnabled ? `${basePair}_otc` : basePair;
  }, [basePair, otcEnabled, customAsset]);

  const showToast = useCallback((type: "ok" | "err", msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 5000);
  }, []);

  const detectedSsidMode = useMemo(() => detectSsidMode(ssidInput), [ssidInput]);

  // Poll Pocket Option bridge status (never overwrite user's active mode tab after initial load)
  const fetchPoStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/pocket-option/status", { cache: "no-store" });
      const data = await res.json();
      if (data.config) {
        setConfig(data.config);
        if (!initializedModeRef.current) {
          initializedModeRef.current = true;
          setAccountMode(data.config.accountMode);
        }
        if (data.config.tournamentId && !tournamentIdInput) {
          setTournamentIdInput(data.config.tournamentId);
        }
      }
      if (data.bridge) {
        setBridge(data.bridge);
      }
    } catch {
      // transient poll error
    }
  }, [tournamentIdInput]);

  // Poll shared Binary Engine status (reads config, metrics, radar, candles, analytics from /api/binary/status)
  const fetchEngineStatus = useCallback(
    async (light = false) => {
      try {
        const qs = new URLSearchParams({
          desk: "pocket_option",
          symbol: activeAsset,
          timeframe: activeTimeframe,
          ...(light ? { light: "1" } : {}),
        });
        const stRes = await fetch(`/api/binary/status?${qs.toString()}`, { cache: "no-store" });
        if (!stRes.ok) return;
        const sd = await stRes.json();
        if (sd?.success) {
          if (sd.config) {
            setBotConfig(sd.config);
            setTgEnabledIn(Boolean(sd.config.telegramEnabled));
            setTgChatIdIn(sd.config.telegramChatId || "");
          }
          setAiState(sd.aiState || "STANDBY");
          if (sd.metrics) setMetrics(sd.metrics);
          if (Array.isArray(sd.openContracts)) {
            const nextOpen: BinaryOpenContract[] = sd.openContracts;
            if (soundEnabled && prevOpenIdsRef.current) {
              const prevIds = prevOpenIdsRef.current;
              const nowIds = new Set(nextOpen.map((o) => o.id));
              prevIds.forEach((id) => {
                if (!nowIds.has(id)) {
                  const settled = (sd.closedTrades || []).find((t: BinaryClosedTrade) => t.id === id);
                  if (settled) playTradeSound(settled.result);
                }
              });
            }
            prevOpenIdsRef.current = new Set(nextOpen.map((o) => o.id));
            setOpenContracts(nextOpen);
          }
          if (Array.isArray(sd.closedTrades)) setClosedTrades(sd.closedTrades);
          if (Array.isArray(sd.strategyAnalytics)) setStrategyAnalytics(sd.strategyAnalytics);
          if (Array.isArray(sd.radar)) setRadar(sd.radar);
          if (Array.isArray(sd.candles) && sd.candles.length > 0) setCandles(sd.candles);
          if (Array.isArray(sd.activityLog)) setActivityLog(sd.activityLog);
          if (Array.isArray(sd.whyNotTrading)) setWhyNotTrading(sd.whyNotTrading);
        }
      } catch {
        // transient poll error
      }
    },
    [activeAsset, activeTimeframe, soundEnabled]
  );

  const fetchSymbols = useCallback(async (refresh = false) => {
    try {
      const res = await fetch(
        `/api/binary/symbols?desk=pocket_option&provider=pocket_option${refresh ? "&refresh=1" : ""}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (data?.success && Array.isArray(data.symbols)) {
        setSymbols(data.symbols);
      }
    } catch {
      // ignore
    }
  }, []);

  const fetchPresets = useCallback(async () => {
    try {
      const res = await fetch("/api/binary/presets?desk=pocket_option", { cache: "no-store" });
      const data = await res.json();
      if (data?.success && Array.isArray(data.presets)) setPresets(data.presets);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchPoStatus();
    fetchEngineStatus(false);
    fetchSymbols(false);
    fetchPresets();

    const poPoll = setInterval(fetchPoStatus, 3000);
    const enginePoll = setInterval(() => fetchEngineStatus(true), 5000);
    const clock = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      clearInterval(poPoll);
      clearInterval(enginePoll);
      clearInterval(clock);
    };
  }, [fetchPoStatus, fetchEngineStatus, fetchSymbols, fetchPresets]);

  // Refetch chart candles when activeAsset or activeTimeframe changes
  useEffect(() => {
    fetchEngineStatus(false);
  }, [activeAsset, activeTimeframe, fetchEngineStatus]);

  // TradingView Advanced Chart embed when chartMode === "tv"
  useEffect(() => {
    if (chartMode !== "tv") return;
    const container = tvContainerRef.current;
    if (!container) return;
    container.innerHTML = "";
    const tvTf =
      activeTimeframe === "15m"
        ? "15"
        : activeTimeframe === "5m"
          ? "5"
          : activeTimeframe === "3m"
            ? "3"
            : activeTimeframe === "1h"
              ? "60"
              : "1";
    const script = document.createElement("script");
    script.src = "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
    script.type = "text/javascript";
    script.async = true;
    script.innerHTML = JSON.stringify({
      autosize: true,
      symbol: toTradingViewSymbol(activeAsset),
      interval: tvTf,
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
    return () => {
      container.innerHTML = "";
    };
  }, [activeAsset, activeTimeframe, chartMode]);

  const updateBotConfig = useCallback(
    async (patch: Record<string, unknown>, successMsg?: string) => {
      try {
        const res = await fetch("/api/binary/config?desk=pocket_option", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data?.error || "Failed to update settings");
        }
        if (data.config) setBotConfig(data.config);
        if (successMsg) showToast("ok", successMsg);
        await fetchEngineStatus(true);
      } catch (err: any) {
        showToast("err", err?.message || "Settings update failed");
      }
    },
    [fetchEngineStatus, showToast]
  );

  const toggleEngine = useCallback(async () => {
    setEngineBusy(true);
    try {
      const engage = !(botConfig?.accountMode === "POCKET_OPTION" && botConfig?.autoTradeEnabled);
      await updateBotConfig(
        {
          accountMode: "POCKET_OPTION",
          activeSymbol: activeAsset,
          activeTimeframe,
          autoTradeEnabled: engage,
        },
        engage
          ? `AI Autopilot ENGAGED on Pocket Option (${activeTimeframe})`
          : "AI Autopilot disengaged"
      );
    } finally {
      setEngineBusy(false);
    }
  }, [botConfig?.accountMode, botConfig?.autoTradeEnabled, activeAsset, activeTimeframe, updateBotConfig]);

  const handleSaveSsidOnly = async () => {
    if (!ssidInput.trim() && !config?.hasSsid) {
      showToast("err", "Paste your Pocket Option SSID string first.");
      return;
    }
    setSavingSsidOnly(true);
    try {
      const effectiveMode = detectedSsidMode ?? accountMode;
      const res = await fetch("/api/pocket-option/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_prefs",
          ssid: ssidInput.trim() || undefined,
          accountMode: effectiveMode,
          tournamentId: tournamentIdInput.trim() || undefined,
          activeSymbol: activeAsset,
          defaultStakeUsd: stakeUsd,
          defaultDurationSec: durationSec,
        }),
      });
      const text = await res.text();
      const data = text ? JSON.parse(text) : {};
      if (!res.ok) {
        showToast("err", data?.error || `Save failed (HTTP ${res.status})`);
      } else {
        setConfig(data.config);
        setAccountMode(data.config?.accountMode ?? effectiveMode);
        setSsidInput("");
        showToast("ok", `SSID saved (${data.config?.accountMode ?? effectiveMode})`);
      }
    } catch (err: any) {
      showToast("err", err?.message || "Failed to save SSID");
    } finally {
      setSavingSsidOnly(false);
    }
  };

  const handleConnect = async (modeOverride?: PocketOptionAccountMode, isSwitch = false) => {
    const effectiveMode =
      modeOverride ?? (ssidInput.trim() ? detectedSsidMode ?? accountMode : accountMode);
    setConnecting(true);
    try {
      const res = await fetch("/api/pocket-option/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: isSwitch ? "switch_mode" : "connect",
          ssid: ssidInput.trim() || undefined,
          accountMode: effectiveMode,
          autoDetectMode: !modeOverride,
          tournamentId: tournamentIdInput.trim() || undefined,
          activeSymbol: activeAsset,
          defaultStakeUsd: stakeUsd,
          defaultDurationSec: durationSec,
        }),
      });
      const text = await res.text();
      let data: any = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: `Server returned HTTP ${res.status} (non-JSON)` };
      }

      if (data.config) {
        setConfig(data.config);
        setAccountMode(data.config.accountMode || effectiveMode);
      }
      if (data.bridge) {
        setBridge(data.bridge);
      }

      if (!res.ok) {
        const msg =
          data?.error ||
          data?.bridge?.error ||
          data?.bridge?.lastError ||
          `Connection failed (HTTP ${res.status})`;
        showToast("err", data?.saved ? `SSID saved, but bridge failed: ${msg}` : msg);
      } else if (data?.switchedOnly) {
        showToast("ok", `Switched to ${effectiveMode} mode — paste your ${effectiveMode} SSID to connect`);
      } else {
        setSsidInput("");
        showToast("ok", `Connected to Pocket Option (${data.config?.accountMode || effectiveMode})`);
        // Point binary engine at POCKET_OPTION so charts/radar/trades align
        if (botConfig?.accountMode !== "POCKET_OPTION") {
          void updateBotConfig({ accountMode: "POCKET_OPTION" });
        }
      }
    } catch (err: any) {
      showToast("err", err?.message || "Network error connecting to Pocket Option bridge");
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
    initializedModeRef.current = true;
    setAccountMode(mode);
    setSsidInput("");
    const hasSavedForMode = config?.hasSsidByMode?.[mode] ?? (config?.accountMode === mode && config?.hasSsid);
    if (hasSavedForMode) {
      await handleConnect(mode, true);
    } else {
      try {
        const res = await fetch("/api/pocket-option/connect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "switch_mode", accountMode: mode }),
        });
        const data = await res.json().catch(() => ({}));
        if (data?.config) setConfig(data.config);
        showToast("ok", `Switched to ${mode} — paste your ${mode} SSID to connect`);
      } catch {
        // ignore transient switch error
      }
    }
  };

  const handleTrade = useCallback(
    async (direction: "CALL" | "PUT", overrideSymbol?: string, overrideSec?: number) => {
      if (!bridge?.connected) {
        showToast("err", "Connect your Pocket Option SSID first.");
        return;
      }
      if (accountMode === "REAL" && confirmRealSide !== direction && !overrideSymbol) {
        setConfirmRealSide(direction);
        return;
      }
      setConfirmRealSide(null);
      if (placingSide) return;
      setPlacingSide(direction);
      const targetAsset = overrideSymbol || activeAsset;
      const targetDuration = overrideSec || durationSec;
      try {
        const res = await fetch("/api/pocket-option/trade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            asset: targetAsset,
            direction,
            amount: Number(stakeUsd),
            durationSec: Number(targetDuration),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          showToast("err", data.error || "Order rejected");
        } else {
          showToast("ok", `${direction} $${stakeUsd} on ${targetAsset} (${targetDuration}s) executed`);
          await Promise.all([fetchPoStatus(), fetchEngineStatus(true)]);
        }
      } catch {
        showToast("err", "Trade execution request failed");
      } finally {
        setPlacingSide(null);
      }
    },
    [
      accountMode,
      activeAsset,
      bridge?.connected,
      confirmRealSide,
      durationSec,
      fetchEngineStatus,
      fetchPoStatus,
      placingSide,
      showToast,
      stakeUsd,
    ]
  );

  const handleScanNow = async () => {
    setScanningNow(true);
    try {
      await fetch("/api/binary/trade?desk=pocket_option", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run_cycle", symbol: activeAsset, timeframe: activeTimeframe }),
      });
      await fetchEngineStatus(false);
      showToast("ok", `Scanned ${activeAsset} (${activeTimeframe})`);
    } catch {
      showToast("err", "Scan failed");
    } finally {
      setScanningNow(false);
    }
  };

  const handleRefreshAll = async () => {
    setRefreshing(true);
    try {
      await Promise.all([fetchPoStatus(), fetchEngineStatus(false)]);
    } finally {
      setRefreshing(false);
    }
  };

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

  const bridgeOrders = bridge?.orders || [];
  const activeBridgeOrders = bridgeOrders.filter((o) => o.status === "ACTIVE");
  const closedBridgeOrders = bridgeOrders.filter((o) => o.status !== "ACTIVE");
  const wonBridge = closedBridgeOrders.filter((o) => o.status === "WON").length;
  const settledBridge = closedBridgeOrders.filter((o) => o.status === "WON" || o.status === "LOST").length;

  const displayTrades = useMemo<BinaryClosedTrade[]>(() => {
    const knownIds = new Set(closedTrades.map((t) => t.id.replace(/^po_/, "")));
    const manualSettled: BinaryClosedTrade[] = closedBridgeOrders
      .filter((o) => (o.status === "WON" || o.status === "LOST" || o.status === "DRAW") && !knownIds.has(o.orderId))
      .map((o) => {
        const result: BinaryClosedTrade["result"] =
          o.status === "WON" ? "WIN" : o.status === "LOST" ? "LOSS" : "TIE";
        const netPnlUsd = result === "WIN" ? Number(o.profit || 0) : result === "LOSS" ? -Math.abs(o.amount) : 0;
        const openMs = Date.parse(o.openedAt) || Date.now();
        const closeMs = o.closedAt ? Date.parse(o.closedAt) || openMs + o.durationSec * 1000 : openMs + o.durationSec * 1000;
        return {
          id: `po_${o.orderId}`,
          accountMode: "POCKET_OPTION",
          symbol: o.asset,
          timeframe: (o.durationSec >= 900 ? "15m" : o.durationSec >= 300 ? "5m" : o.durationSec >= 180 ? "3m" : o.durationSec >= 120 ? "2m" : "1m") as BinaryTimeframe,
          direction: o.direction,
          stakeUsd: o.amount,
          payoutPct: 85,
          entrySpot: 0,
          exitSpot: 0,
          durationMinutes: Math.max(1, Math.round(o.durationSec / 60)),
          openTime: openMs,
          expiryTime: Date.parse(o.expiresAt) || closeMs,
          settledTime: closeMs,
          result,
          netPnlUsd,
          strategy: "MANUAL_PO",
          confidence: 100,
          reasons: ["Manual Quick Trade"],
          reconciled: true,
        };
      });
    return [...closedTrades, ...manualSettled].sort((a, b) => (b.settledTime || b.openTime) - (a.settledTime || a.openTime));
  }, [closedTrades, closedBridgeOrders]);
  const wonCount = metrics?.wins ?? wonBridge;
  const settledCount = metrics ? metrics.wins + metrics.losses : settledBridge;
  const winRate =
    metrics?.winRatePct !== undefined
      ? Math.round(metrics.winRatePct)
      : settledCount > 0
        ? Math.round((wonCount / settledCount) * 100)
        : 0;
  const netPnl =
    metrics?.totalNetPnl !== undefined
      ? metrics.totalNetPnl
      : closedBridgeOrders.reduce((acc, o) => acc + (Number(o.profit) || 0), 0);
  const balance = Number(bridge?.balance ?? metrics?.balance ?? 0);
  const isAutopilotOn = Boolean(botConfig?.accountMode === "POCKET_OPTION" && botConfig?.autoTradeEnabled);

  const exportHistoryCsv = () => {
    const rows = [
      ["Time", "Symbol", "Timeframe", "Direction", "Stake", "Result", "NetPnL", "Strategy", "Confidence"].join(","),
      ...displayTrades.map((t) =>
        [
          new Date(t.openTime).toISOString(),
          t.symbol,
          t.timeframe,
          t.direction,
          t.stakeUsd.toFixed(2),
          t.result,
          t.netPnlUsd.toFixed(2),
          t.strategy,
          t.confidence,
        ].join(",")
      ),
    ].join("\n");
    const blob = new Blob([rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pocket-option-trades-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#06080D] text-slate-100">
      <main className="p-4 sm:p-6 max-w-[1680px] mx-auto space-y-5">
        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl border text-xs font-semibold shadow-2xl backdrop-blur-xl flex items-center gap-2 max-w-md ${
              toast.type === "ok"
                ? "bg-emerald-950/95 border-emerald-500/50 text-emerald-200"
                : "bg-rose-950/95 border-rose-500/50 text-rose-200"
            }`}
          >
            {toast.type === "ok" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <ShieldAlert className="w-4 h-4 shrink-0" />}
            <span>{toast.msg}</span>
          </div>
        )}

        {/* HEADER */}
        <header className="bg-[#0D111A]/95 border border-amber-500/30 rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-[0_0_50px_rgba(245,158,11,0.08)] flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <button
              onClick={onExitPocketOption}
              className="px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-slate-300 hover:text-[#00F0FF] hover:border-[#00F0FF]/40 transition-colors flex items-center gap-1.5 text-xs font-semibold"
              title="Return to Binary Desk"
            >
              <ArrowLeft className="w-4 h-4" />
              Binary Desk
            </button>

            <Link
              href="/"
              className="px-2.5 py-2 rounded-xl bg-[#07090E] border border-white/10 text-slate-400 hover:text-white text-xs font-semibold hidden sm:inline-flex items-center"
            >
              Journal
            </Link>

            <div className="w-11 h-11 rounded-2xl bg-amber-500/10 border border-amber-400/40 flex items-center justify-center shadow-[0_0_25px_rgba(245,158,11,0.2)] shrink-0">
              <Trophy className="w-5 h-5 text-amber-400" />
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                  POCKET OPTION FOREX &amp; BINARY DESK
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
                  {accountMode}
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
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                    isAutopilotOn
                      ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                      : "bg-slate-500/15 border-slate-500/30 text-slate-300"
                  }`}
                >
                  AI: {botConfig?.accountMode === "POCKET_OPTION" ? aiState : "STANDBY"}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                15m Forex &amp; Binary Execution • 14+ AI Strategies, Backtest Lab, News Guard, Martingale &amp; Telegram Alerts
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
                  { id: "REAL", label: "Real" },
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
              onClick={() => setPickerOpen(true)}
              className="px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-semibold text-slate-200 hover:border-amber-400/40 hover:text-amber-300 flex items-center gap-1.5"
            >
              <Sliders className="w-3.5 h-3.5" />
              Markets ({botConfig?.symbolConfigs?.length || 0})
            </button>

            <button
              onClick={() => setSoundEnabled((v) => !v)}
              className="p-2 rounded-xl bg-[#07090E] border border-white/10 text-slate-300 hover:text-white"
              title={soundEnabled ? "Mute Trade Sounds" : "Enable Trade Sounds"}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              onClick={handleRefreshAll}
              className="p-2 rounded-xl bg-[#07090E] border border-white/10 text-slate-300 hover:text-amber-300"
              title="Refresh Status"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
            </button>

            <BinaryAccountMenu
              onOpenSettings={() => {
                setActiveTab("settings");
                setSettingsSubTab("accounts");
              }}
            />
          </div>
        </header>

        {/* AI AUTOPILOT BAR */}
        <section className="bg-[#0D111A]/95 border border-amber-500/25 rounded-2xl p-4 backdrop-blur-xl">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Flame className="w-4 h-4 text-amber-400" />
                <h2 className="text-sm font-bold text-white">AI AUTOPILOT ENGINE</h2>
                <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-[10px] font-mono text-amber-300">
                  {activeAsset} · {activeTimeframe}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-white/5 text-[10px] font-mono text-slate-300">
                  {botConfig?.executionMode || "OR_MODE"} · Min {botConfig?.minConfidence || 68}%
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Runs all 14+ strategies, 15m Forex &amp; multi-TF scanning, Martingale recovery, News Blackout, Daily SL/TP &amp; Telegram alerts directly on Pocket Option.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex p-1 rounded-xl bg-[#07090E] border border-white/10">
                {(["1m", "2m", "3m", "5m", "15m", "1h"] as BinaryTimeframe[]).map((tf) => (
                  <button
                    key={tf}
                    onClick={() => {
                      setActiveTimeframe(tf);
                      if (tf === "15m") setDurationSec(900);
                      else if (tf === "5m") setDurationSec(300);
                      else if (tf === "3m") setDurationSec(180);
                      else if (tf === "2m") setDurationSec(120);
                      else if (tf === "1m") setDurationSec(60);
                      else if (tf === "1h") setDurationSec(3600);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold transition-all ${
                      activeTimeframe === tf
                        ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={async () => {
                  setFxModalOpen(true);
                  setFxLoading(true);
                  try {
                    const [pRes, sRes] = await Promise.all([
                      fetch("/api/pocket-option/payouts?desk=pocket_option&minPayout=0&includeOtc=0", { cache: "no-store" }),
                      fetch("/api/pocket-option/auto-scan?desk=pocket_option", { cache: "no-store" }),
                    ]);
                    const [pData, sData] = await Promise.all([pRes.json(), sRes.json()]);
                    if (pData?.success && Array.isArray(pData.payouts)) {
                      const onlyFx = (pData.payouts as PoPayoutItem[])
                        .filter((p) => !p.isOtc && p.category === "FOREX" && /^[A-Z]{6}$/i.test(p.symbol))
                        .sort((a, b) => b.payoutPct - a.payoutPct);
                      setFxPayouts(onlyFx);
                    }
                    if (sData?.success && sData.report) {
                      setFxScanReport(sData.report as PoAutoScanReport);
                    }
                  } catch {
                    showToast("err", "Failed to load live Forex payouts");
                  } finally {
                    setFxLoading(false);
                  }
                }}
                className="px-3 py-2 rounded-xl bg-[#07090E] border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/10 text-xs font-semibold flex items-center gap-1.5"
              >
                <Zap className="w-3.5 h-3.5" />
                Live Forex Payouts &amp; Add
              </button>

              <button
                onClick={handleScanNow}
                disabled={scanningNow}
                className="px-3 py-2 rounded-xl bg-[#07090E] border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/10 text-xs font-semibold flex items-center gap-1.5"
              >
                {scanningNow ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radar className="w-3.5 h-3.5" />}
                Scan Now
              </button>

              <button
                onClick={toggleEngine}
                disabled={engineBusy}
                className={`px-5 py-2 rounded-xl text-xs font-bold tracking-wide transition-all disabled:opacity-50 flex items-center gap-1.5 ${
                  isAutopilotOn
                    ? "bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30"
                    : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30"
                }`}
              >
                {isAutopilotOn ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {engineBusy ? "..." : isAutopilotOn ? "DISENGAGE AI" : "ENGAGE AI ON PO"}
              </button>
            </div>
          </div>

          {whyNotTrading.length > 0 && (
            <div className="mt-3 px-3 py-2 rounded-xl bg-amber-950/30 border border-amber-500/25 flex flex-col gap-1 text-[11px] text-amber-200">
              {whyNotTrading.map((reason, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>{reason}</span>
                </div>
              ))}
            </div>
          )}

          {botConfig && botConfig.symbolConfigs.length > 0 && (
            <div className="mt-3 pt-3 border-t border-white/10 flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-mono uppercase text-slate-400 mr-1">AI Watchlist:</span>
              {botConfig.symbolConfigs.map((sc) => {
                const isFocused = sc.symbol === activeAsset;
                return (
                  <button
                    key={sc.symbol}
                    type="button"
                    onClick={() => {
                      setCustomAsset(sc.symbol);
                      if (sc.timeframes?.includes("15m")) setActiveTimeframe("15m");
                    }}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-mono border transition-all ${
                      isFocused
                        ? "bg-amber-500/20 border-amber-400/40 text-amber-300 font-bold"
                        : "bg-[#07090E] border-white/10 text-slate-400 hover:text-white"
                    }`}
                  >
                    {sc.symbol} ({sc.timeframes.join("/")})
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* KPI STRIP */}
        <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-[#0D111A]/90 border border-amber-500/20 rounded-xl p-3.5">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">{accountMode} Balance</div>
            <div className="text-2xl font-bold font-mono text-white mt-1">
              ${balance.toFixed(2)}
              <span className="text-xs text-slate-400 ml-1.5">{bridge?.currency || "USD"}</span>
            </div>
          </div>

          <div className="bg-[#0D111A]/90 border border-white/10 rounded-xl p-3.5">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Net P&amp;L</div>
            <div className={`text-2xl font-bold font-mono mt-1 ${netPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
              {netPnl >= 0 ? "+" : ""}${netPnl.toFixed(2)}
            </div>
          </div>

          <div className="bg-[#0D111A]/90 border border-white/10 rounded-xl p-3.5">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Win Rate</div>
            <div className="text-2xl font-bold font-mono text-cyan-300 mt-1">
              {winRate}%
              <span className="text-xs text-slate-400 ml-2">({wonCount}/{settledCount})</span>
            </div>
          </div>

          <div className="bg-[#0D111A]/90 border border-white/10 rounded-xl p-3.5">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Active Contracts</div>
            <div className="text-2xl font-bold font-mono text-amber-300 mt-1">
              {openContracts.length + activeBridgeOrders.length}
              <span className="text-xs text-slate-400 ml-2">Open</span>
            </div>
          </div>

          <div className="bg-[#0D111A]/90 border border-white/10 rounded-xl p-3.5 col-span-2 lg:col-span-1">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Today P&amp;L / Martingale</div>
            <div className="text-xl font-bold font-mono text-purple-300 mt-1">
              {(metrics?.todayNetPnl ?? 0) >= 0 ? "+" : ""}${(metrics?.todayNetPnl ?? 0).toFixed(2)}
              <span className="text-xs text-slate-400 ml-2">
                {botConfig?.martingaleEnabled ? `${botConfig.martingaleMultiplier}x` : "MTG OFF"}
              </span>
            </div>
          </div>
        </section>

        {/* NAVIGATION TABS (Full Deriv Feature Parity) */}
        <nav className="flex flex-wrap items-center gap-1.5 bg-[#0D111A]/90 border border-white/10 rounded-2xl p-1.5">
          {(
            [
              { id: "radar", label: "Radar & Desk", icon: Radar },
              { id: "autoscan", label: "Auto Scan (1m–10m)", icon: Sparkles },
              { id: "analytics", label: "Strategy Analytics", icon: TrendingUp },
              { id: "news", label: "News Guard", icon: Newspaper },
              { id: "calendar", label: "Trade Calendar", icon: CalendarDays },
              { id: "backtest", label: "Backtest Lab", icon: FlaskConical },
              { id: "settings", label: "Settings & SSID", icon: Settings },
              { id: "history", label: "Trade History", icon: History },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  active
                    ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                    : "text-slate-400 hover:text-white hover:bg-white/5"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </nav>

        {/* TAB 1: RADAR & EXECUTION DESK */}
        {activeTab === "radar" && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* LEFT 8 COLS */}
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

              {/* CHART (TradingView OR AI Signal Chart) */}
              <div className="bg-[#0D111A]/90 border border-white/10 rounded-2xl overflow-hidden">
                <div className="px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 bg-[#07090E]/80">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Activity className="w-4 h-4 text-amber-400" />
                    <span>
                      {chartMode === "tv"
                        ? `TradingView Forex Chart — ${toTradingViewSymbol(activeAsset)}`
                        : `AI Live Chart — ${activeAsset} (${activeTimeframe})`}
                    </span>
                    <span className="text-[11px] font-mono text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded">
                      {activeAsset}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="inline-flex p-0.5 rounded-lg bg-[#0D111A] border border-white/10">
                      <button
                        onClick={() => setChartMode("tv")}
                        className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                          chartMode === "tv" ? "bg-amber-500/20 text-amber-300" : "text-slate-400"
                        }`}
                      >
                        TradingView
                      </button>
                      <button
                        onClick={() => setChartMode("ai")}
                        className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                          chartMode === "ai" ? "bg-cyan-500/20 text-cyan-300" : "text-slate-400"
                        }`}
                      >
                        AI Chart
                      </button>
                    </div>
                  </div>
                </div>

                {chartMode === "tv" ? (
                  <div key="tv-chart-box" ref={tvContainerRef} className="w-full h-[460px] bg-[#07090E]" />
                ) : (() => {
                  const activeSig = radar.find(
                    (r) => r.symbol === activeAsset && r.timeframe === activeTimeframe
                  ) || radar.find((r) => r.symbol === activeAsset);
                  return (
                    <div key="ai-chart-box" className="p-2 bg-[#07090E] min-h-[460px]">
                      <BinaryLiveChart
                        candles={candles}
                        symbol={activeAsset}
                        timeframe={activeTimeframe}
                        signalDirection={(activeSig?.direction as "CALL" | "PUT" | "NEUTRAL") || "NEUTRAL"}
                        signalReason={
                          activeSig
                            ? `${activeSig.strategyUsed} (${activeSig.confidence}%)`
                            : undefined
                        }
                        openPositions={openContracts.map((o) => ({
                          id: o.id,
                          entrySpot: o.entrySpot,
                          direction: o.direction,
                          stakeUsd: o.stakeUsd,
                        }))}
                        closedTrades={displayTrades.slice(0, 30).map((t) => ({
                          id: t.id,
                          openTime: t.openTime,
                          direction: t.direction,
                          result: t.result,
                        }))}
                      />
                    </div>
                  );
                })()}
              </div>

              {/* AI OPPORTUNITY RADAR */}
              {(() => {
                const totalCharts = (botConfig?.symbolConfigs || []).reduce(
                  (sum, sc) => sum + (sc.timeframes?.length || 0),
                  0
                );
                const sortedRadar = [...radar].sort((a, b) => {
                  const aAct = a.direction !== "NEUTRAL" ? 1 : 0;
                  const bAct = b.direction !== "NEUTRAL" ? 1 : 0;
                  if (aAct !== bAct) return bAct - aAct;
                  return b.confidence - a.confidence;
                });
                return (
              <div className="bg-[#0D111A]/90 border border-white/10 rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    AI Signal Radar ({sortedRadar.length} signals • {totalCharts} simultaneous charts)
                  </h3>
                  <span className="text-[11px] text-slate-400 font-mono">Sorted by signal probability • Click CALL/PUT to execute</span>
                </div>
                {sortedRadar.length === 0 ? (
                  <div className="text-xs text-slate-500 py-6 text-center">
                    No radar signals yet — add Forex pairs or click <b>Scan Now</b> / engage AI Autopilot.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[420px] overflow-y-auto pr-1">
                    {sortedRadar.map((r) => (
                      <div
                        key={`${r.symbol}:${r.timeframe}:${r.strategyUsed}`}
                        className="p-3 rounded-xl bg-[#07090E] border border-white/10 flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-white">{r.symbol}</span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/5 text-amber-300">
                              {r.timeframe}
                            </span>
                            <span
                              className={`text-[10px] font-mono font-bold ${
                                r.direction === "CALL"
                                  ? "text-emerald-400"
                                  : r.direction === "PUT"
                                    ? "text-rose-400"
                                    : "text-slate-400"
                              }`}
                            >
                              {r.direction} {r.confidence}%
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">{r.strategyUsed}</div>
                        </div>

                        {r.direction !== "NEUTRAL" && (
                          <button
                            onClick={() => handleTrade(r.direction as "CALL" | "PUT", r.symbol)}
                            disabled={!bridge?.connected || Boolean(placingSide)}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold disabled:opacity-40 ${
                              r.direction === "CALL"
                                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                                : "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                            }`}
                          >
                            Trade {r.direction}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
                );
              })()}

              {/* ORDERS & LOGS */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-[#0D111A]/90 border border-white/10 rounded-2xl p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 mb-3">
                    <Clock className="w-3.5 h-3.5 text-amber-400" />
                    Open Contracts &amp; Bridge Orders ({openContracts.length + bridgeOrders.length})
                  </h3>
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {openContracts.map((oc) => (
                      <div
                        key={oc.id}
                        className="p-2.5 rounded-xl bg-[#07090E] border border-cyan-500/25 flex items-center justify-between text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2 font-mono font-bold">
                            <span className={oc.direction === "CALL" ? "text-emerald-400" : "text-rose-400"}>
                              {oc.direction}
                            </span>
                            <span className="text-white">{oc.symbol}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300">
                              AI {oc.timeframe}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            ${oc.stakeUsd.toFixed(2)} • {oc.strategy} ({oc.confidence}%)
                          </div>
                        </div>
                        <div className="text-right font-mono">
                          <div className="text-amber-300 font-bold">{formatCountdown(oc.expiryTime, nowMs)}</div>
                          <div className="text-[10px] text-slate-400">
                            {oc.entrySpot.toFixed(4)} → {(oc.currentSpot || oc.entrySpot).toFixed(4)}
                          </div>
                        </div>
                      </div>
                    ))}
                    {openContracts.length === 0 && bridgeOrders.length === 0 ? (
                      <div className="text-xs text-slate-500 py-8 text-center">
                        No open contracts or Pocket Option orders in this session yet.
                      </div>
                    ) : (
                      bridgeOrders.map((o) => {
                        const remSec = Math.max(0, Math.ceil((new Date(o.expiresAt).getTime() - nowMs) / 1000));
                        return (
                          <div
                            key={o.orderId}
                            className="p-2.5 rounded-xl bg-[#07090E] border border-white/5 flex items-center justify-between text-xs"
                          >
                            <div>
                              <div className="flex items-center gap-2 font-mono font-bold">
                                <span className={o.direction === "CALL" ? "text-emerald-400" : "text-rose-400"}>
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
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5 text-cyan-400" />
                      AI &amp; Bridge Logs
                    </h3>
                    {activityLog.length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch("/api/binary/trade?desk=pocket_option", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "clear_logs" }),
                          });
                          await fetchEngineStatus(true);
                        }}
                        className="text-[10px] text-slate-400 hover:text-white underline"
                      >
                        Clear AI Logs
                      </button>
                    )}
                  </div>
                  <div className="space-y-1.5 max-h-64 overflow-y-auto font-mono text-[11px]">
                    {(bridge?.logs || []).map((l, idx) => (
                      <div key={`b-${idx}`} className="p-2 rounded-lg bg-[#07090E] border border-white/5">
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
                    ))}
                    {activityLog.slice(0, 20).map((l, idx) => (
                      <div key={`a-${idx}`} className="p-2 rounded-lg bg-[#07090E] border border-white/5">
                        <span className="text-purple-400">[{l.level}]</span>{" "}
                        <span className="text-slate-300">{l.message}</span>
                      </div>
                    ))}
                    {(bridge?.logs || []).length === 0 && activityLog.length === 0 && (
                      <div className="text-slate-500 py-8 text-center">Waiting for activity...</div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* RIGHT 4 COLS */}
            <div className="xl:col-span-4 space-y-4">
              {/* QUICK TRADE EXECUTION */}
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
                    <span>Expiry Duration (15m = 900s)</span>
                    <span className="font-mono text-white">
                      {durationSec >= 60 ? `${Math.round(durationSec / 60)}m (${durationSec}s)` : `${durationSec}s`}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5 mb-2">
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
                  <NumericInput
                    value={durationSec}
                    min={5}
                    max={14400}
                    allowDecimal={false}
                    onChangeValue={(v) => setDurationSec(Math.max(5, Math.round(v)))}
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
                  <NumericInput
                    value={stakeUsd}
                    min={1}
                    max={20000}
                    onChangeValue={(v) => setStakeUsd(Math.max(1, v))}
                    className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                  />
                </div>

                {confirmRealSide && (
                  <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 flex items-center justify-between">
                    <span>Confirm REAL {confirmRealSide} ${stakeUsd}?</span>
                    <button
                      onClick={() => setConfirmRealSide(null)}
                      className="text-[11px] underline text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {/* CALL / PUT BUTTONS */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <button
                    onClick={() => handleTrade("CALL")}
                    disabled={Boolean(placingSide) || !bridge?.connected}
                    className="py-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold text-sm flex flex-col items-center justify-center gap-1 shadow-[0_0_25px_rgba(16,185,129,0.3)] transition-all"
                  >
                    {placingSide === "CALL" ? <Loader2 className="w-5 h-5 animate-spin" /> : <ArrowUpRight className="w-5 h-5" />}
                    HIGHER (CALL)
                  </button>
                  <button
                    onClick={() => handleTrade("PUT")}
                    disabled={Boolean(placingSide) || !bridge?.connected}
                    className="py-4 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-40 text-white font-bold text-sm flex flex-col items-center justify-center gap-1 shadow-[0_0_25px_rgba(244,63,94,0.3)] transition-all"
                  >
                    {placingSide === "PUT" ? <Loader2 className="w-5 h-5 animate-spin" /> : <ArrowDownRight className="w-5 h-5" />}
                    LOWER (PUT)
                  </button>
                </div>
              </div>

              {/* SSID & CONNECTION PANEL */}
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
                    <p>1. Open Pocket Option in Chrome and switch to Tournament, Demo, or Real.</p>
                    <p>2. Press <code className="text-amber-300">F12</code> → <b>Network</b> → filter by <b>WS</b> → refresh page.</p>
                    <p>
                      3. Click the WebSocket → <b>Messages</b> → copy the frame starting with{" "}
                      <code className="text-amber-300">42[&quot;auth&quot;,&#123;...&#125;]</code>.
                    </p>
                  </div>
                )}

                <div>
                  <div className="grid grid-cols-3 gap-1.5 mb-2">
                    {(["DEMO", "TOURNAMENT", "REAL"] as const).map((m) => {
                      const savedForMode = config?.hasSsidByMode?.[m] ?? (config?.accountMode === m && config?.hasSsid);
                      const active = accountMode === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => handleSwitchMode(m)}
                          className={`px-2 py-1.5 rounded-lg text-[10px] font-mono border text-left transition-all ${
                            active
                              ? "bg-amber-500/20 border-amber-400/50 text-amber-200"
                              : "bg-[#07090E] border-white/10 text-slate-400 hover:text-white"
                          }`}
                        >
                          <div className="font-bold">{m}</div>
                          <div className={savedForMode ? "text-emerald-400" : "text-slate-500"}>
                            {savedForMode ? "Saved" : "Not Set"}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] text-slate-400">
                      {accountMode} SSID{" "}
                      {config?.maskedSsidByMode?.[accountMode]
                        ? `(Saved: ${config.maskedSsidByMode[accountMode]})`
                        : config?.hasSsid && config.accountMode === accountMode
                          ? `(Saved: ${config.maskedSsid})`
                          : "(Not saved yet)"}
                    </label>
                    {detectedSsidMode && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                        Detected: {detectedSsidMode}
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showSsid ? "text" : "password"}
                      value={ssidInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSsidInput(val);
                        const det = detectSsidMode(val);
                        if (det) setAccountMode(det);
                      }}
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
                      Tournament ID (optional)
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

                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={handleSaveSsidOnly}
                    disabled={savingSsidOnly || connecting}
                    className="px-3 py-2.5 rounded-xl bg-[#07090E] border border-white/15 hover:border-cyan-400/40 text-slate-200 font-semibold text-xs flex items-center gap-1.5"
                    title="Save SSID to config without waiting for WebSocket"
                  >
                    {savingSsidOnly ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    Save
                  </button>
                  <button
                    onClick={() => handleConnect(undefined, false)}
                    disabled={connecting}
                    className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5"
                  >
                    {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Flame className="w-4 h-4" />}
                    {bridge?.connected ? "Reconnect" : "Save & Connect"}
                  </button>
                  {bridge?.connected && (
                    <button
                      onClick={handleDisconnect}
                      className="px-3 py-2.5 rounded-xl bg-[#07090E] border border-rose-500/30 text-rose-300 hover:bg-rose-500/10 text-xs font-semibold flex items-center gap-1"
                    >
                      <PowerOff className="w-3.5 h-3.5" />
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
        )}

        {/* TAB: AUTO SCAN (PAYOUT FILTER + 1m-10m + AUTO-SELECT) */}
        {activeTab === "autoscan" && (
          <PocketOptionAutoScanPanel
            stakeUsd={botConfig?.stakeUsd || stakeUsd}
            minConfidence={botConfig?.minConfidence || 68}
            onApplied={async () => {
              await fetchEngineStatus(false);
            }}
            onToast={showToast}
          />
        )}

        {/* TAB 3: STRATEGY ANALYTICS */}
        {activeTab === "analytics" && (
          botConfig ? (
          <div className="space-y-5">
            <BinaryStrategyAnalytics
              analytics={strategyAnalytics}
              disabledStrategies={botConfig.disabledStrategies}
              onToggleStrategy={async (id) => {
                const disabled = botConfig.disabledStrategies.includes(id)
                  ? botConfig.disabledStrategies.filter((x) => x !== id)
                  : [...botConfig.disabledStrategies, id];
                await updateBotConfig({ disabledStrategies: disabled }, "Strategy updated");
              }}
              autoPruneEnabled={botConfig.autoPruneEnabled}
              autoPruneMinWinRate={botConfig.autoPruneMinWinRate}
              autoPruneWindow={botConfig.autoPruneWindow}
              onUpdateAutoPrune={async (patch) => {
                await updateBotConfig(patch, "Auto-Prune updated");
              }}
            />
          </div>
          ) : (
            <div className="bg-[#0D111A]/90 border border-white/10 rounded-2xl p-10 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              Loading Strategy Analytics...
            </div>
          )
        )}

        {/* TAB 4: NEWS GUARD */}
        {activeTab === "news" && <BinaryNewsPanel />}

        {/* TAB 5: TRADE CALENDAR */}
        {activeTab === "calendar" && <BinaryTradeCalendar trades={displayTrades} />}

        {/* TAB 6: BACKTEST LAB */}
        {activeTab === "backtest" && (
          <BinaryBacktestLab
            desk="pocket_option"
            symbols={
              symbols.length > 0
                ? symbols
                : [
                    {
                      symbol: activeAsset,
                      label: activeAsset,
                      category: "Forex",
                      market: "forex",
                      submarket: "forex",
                      isOpen: true,
                      defaultPayoutPct: 85,
                      pip: 0.00001,
                    },
                  ]
            }
            defaultSymbol={activeAsset}
          />
        )}

        {/* TAB 7: SETTINGS */}
        {activeTab === "settings" && (
          botConfig ? (
          <div className="bg-[#0D111A]/95 border border-white/10 rounded-2xl p-5 space-y-5">
            <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
              {(
                [
                  { id: "risk", label: "Risk, Capital Martingale & 15m Scope" },
                  { id: "accounts", label: "Pocket Option SSID & Markets" },
                  { id: "notifications", label: "Telegram Alerts" },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  onClick={() => setSettingsSubTab(st.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold ${
                    settingsSubTab === st.id
                      ? "bg-amber-500/20 text-amber-300 border border-amber-400/40"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            {settingsSubTab === "accounts" && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-white">Pocket Option Connections ({accountMode} selected)</h3>
                  <div className="grid grid-cols-3 gap-2">
                    {(["DEMO", "TOURNAMENT", "REAL"] as const).map((m) => {
                      const savedForMode = config?.hasSsidByMode?.[m] ?? (config?.accountMode === m && config?.hasSsid);
                      const active = accountMode === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => handleSwitchMode(m)}
                          className={`px-3 py-2 rounded-xl text-xs font-mono border text-left transition-all ${
                            active
                              ? "bg-amber-500/20 border-amber-400/50 text-amber-200"
                              : "bg-[#07090E] border-white/10 text-slate-400 hover:text-white"
                          }`}
                        >
                          <div className="font-bold">{m}</div>
                          <div className={savedForMode ? "text-emerald-400 text-[11px]" : "text-slate-500 text-[11px]"}>
                            {savedForMode ? (config?.maskedSsidByMode?.[m] || "Saved") : "Not Set"}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="relative">
                    <input
                      type={showSsid ? "text" : "password"}
                      value={ssidInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSsidInput(val);
                        const det = detectSsidMode(val);
                        if (det) setAccountMode(det);
                      }}
                      placeholder='42["auth",{"session":"...","isDemo":1,"uid":...}]'
                      className="w-full pr-9 pl-3 py-2.5 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSsid((v) => !v)}
                      className="absolute right-2.5 top-3 text-slate-400 hover:text-white"
                    >
                      {showSsid ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={handleSaveSsidOnly}
                      disabled={savingSsidOnly}
                      className="px-4 py-2 rounded-xl bg-[#07090E] border border-white/15 text-xs font-semibold text-white"
                    >
                      Save SSID
                    </button>
                    <button
                      onClick={() => handleConnect(undefined, false)}
                      disabled={connecting}
                      className="px-5 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold"
                    >
                      {connecting ? "Connecting..." : "Save & Connect"}
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-white">Configured Markets ({botConfig.symbolConfigs.length})</h3>
                  <p className="text-xs text-slate-400">
                    Select which Forex / OTC pairs and timeframes (including 15m) the AI scans on Pocket Option.
                  </p>
                  <button
                    onClick={() => setPickerOpen(true)}
                    className="px-4 py-2.5 rounded-xl bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 text-xs font-bold"
                  >
                    Open Market &amp; Strategy Picker
                  </button>
                </div>
              </div>
            )}

            {settingsSubTab === "risk" && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Stake / Capital Mode</label>
                    <select
                      value={botConfig.stakeMode}
                      onChange={(e) => updateBotConfig({ stakeMode: e.target.value }, "Stake mode updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs text-white"
                    >
                      <option value="FIXED">Fixed USD ($1+)</option>
                      <option value="RISK_PCT">Dynamic Risk % ($1 Min Floor)</option>
                      <option value="MTG_CAPITAL">Capital-All-In Martingale (N Steps)</option>
                    </select>
                  </div>
                  {botConfig.stakeMode === "FIXED" && (
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">AI Base Stake (USD)</label>
                      <NumericInput
                        value={botConfig.stakeUsd}
                        min={1}
                        max={10000}
                        onChangeValue={(v) => updateBotConfig({ stakeUsd: v }, "Stake updated")}
                        className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                      />
                    </div>
                  )}
                  {botConfig.stakeMode === "RISK_PCT" && (
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">
                        Risk % of Balance (Next: ${Math.max(1, Number(((balance * botConfig.riskPct) / 100).toFixed(2))).toFixed(2)})
                      </label>
                      <NumericInput
                        value={botConfig.riskPct}
                        min={0.2}
                        max={25}
                        onChangeValue={(v) => updateBotConfig({ riskPct: v }, "Risk % updated")}
                        className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                      />
                    </div>
                  )}
                  {botConfig.stakeMode === "MTG_CAPITAL" && (
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">Lowest Payout % Assumed (e.g. 80%)</label>
                      <NumericInput
                        value={botConfig.martingaleCapitalMinPayoutPct ?? 80}
                        min={50}
                        max={95}
                        allowDecimal={false}
                        onChangeValue={(v) => updateBotConfig({ martingaleCapitalMinPayoutPct: Math.round(v) }, "Assumed payout % updated")}
                        className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                      />
                    </div>
                  )}
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Min Confidence (%)</label>
                    <NumericInput
                      value={botConfig.minConfidence}
                      min={50}
                      max={98}
                      allowDecimal={false}
                      onChangeValue={(v) => updateBotConfig({ minConfidence: Math.round(v) }, "Confidence updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Execution Mode</label>
                    <select
                      value={botConfig.executionMode}
                      onChange={(e) => updateBotConfig({ executionMode: e.target.value }, "Execution mode updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs text-white"
                    >
                      <option value="OR_MODE">OR Mode (Fastest Signal)</option>
                      <option value="CONFLUENCE_MODE">Confluence Mode (2+ Agree)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Market Scope</label>
                    <select
                      value={botConfig.tradeMarketScope || "FOREX"}
                      onChange={(e) => updateBotConfig({ tradeMarketScope: e.target.value }, "Market scope updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs text-white"
                    >
                      <option value="ALL">All Markets</option>
                      <option value="FOREX">Forex Only</option>
                      <option value="OTC">OTC Only</option>
                      <option value="CRYPTO">Crypto Only</option>
                      <option value="COMMODITIES">Commodities</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Max Concurrent Trades</label>
                    <NumericInput
                      value={botConfig.maxConcurrentTrades}
                      min={1}
                      max={10}
                      allowDecimal={false}
                      onChangeValue={(v) => updateBotConfig({ maxConcurrentTrades: Math.round(v) }, "Concurrency updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Min Live Trade Payout (%)</label>
                    <NumericInput
                      value={botConfig.minPayoutPct ?? 80}
                      min={50}
                      max={95}
                      allowDecimal={false}
                      onChangeValue={(v) => updateBotConfig({ minPayoutPct: Math.round(v) }, "Min live payout % updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                    <p className="text-[10px] text-slate-500 mt-1">
                      Live trades only execute when broker payout is ≥ this %. Auto-Scan tests all pairs regardless.
                    </p>
                  </div>
                </div>

                {/* Allowed Timeframes (15m Forex!) */}
                <div>
                  <label className="text-xs text-slate-400 block mb-2">Allowed AI Timeframes (enable 15m for Forex)</label>
                  <div className="flex flex-wrap gap-2">
                    {ALL_TIMEFRAMES.map((tf) => {
                      const active = (botConfig.allowedTimeframes || ["1m", "2m", "3m", "5m", "15m"]).includes(tf.id);
                      return (
                        <button
                          key={tf.id}
                          onClick={() => {
                            const curr = botConfig.allowedTimeframes || ["1m", "2m", "3m", "5m", "15m"];
                            const next = active ? curr.filter((x) => x !== tf.id) : [...curr, tf.id];
                            if (next.length > 0) updateBotConfig({ allowedTimeframes: next }, "Timeframes updated");
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border ${
                            active
                              ? "bg-amber-500/20 border-amber-400/50 text-amber-300"
                              : "bg-[#07090E] border-white/10 text-slate-400"
                          }`}
                        >
                          {tf.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Martingale, Daily SL/TP & Protection */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 border-t border-white/10 pt-4">
                  <label className="flex items-center gap-2 text-xs text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={botConfig.martingaleEnabled}
                      onChange={(e) => updateBotConfig({ martingaleEnabled: e.target.checked }, "Martingale toggled")}
                    />
                    Enable Martingale Recovery
                  </label>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Martingale Multiplier</label>
                    <NumericInput
                      value={botConfig.martingaleMultiplier}
                      min={1.1}
                      max={4}
                      onChangeValue={(v) => updateBotConfig({ martingaleMultiplier: v }, "Multiplier updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Martingale Max Steps (1–8)</label>
                    <NumericInput
                      value={botConfig.martingaleMaxSteps}
                      min={1}
                      max={8}
                      allowDecimal={false}
                      onChangeValue={(v) => updateBotConfig({ martingaleMaxSteps: Math.round(v) }, "Max steps updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Martingale Scope</label>
                    <select
                      value={botConfig.martingaleScope}
                      onChange={(e) => updateBotConfig({ martingaleScope: e.target.value }, "MTG scope updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs text-white"
                    >
                      <option value="GLOBAL">Global</option>
                      <option value="PER_SYMBOL">Per Symbol</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Max Single Stake ($)</label>
                    <NumericInput
                      value={botConfig.maxSingleStakeUsd}
                      min={1}
                      max={50000}
                      onChangeValue={(v) => updateBotConfig({ maxSingleStakeUsd: v }, "Max stake updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Cooldown (seconds)</label>
                    <NumericInput
                      value={botConfig.cooldownSeconds}
                      min={0}
                      max={3600}
                      allowDecimal={false}
                      onChangeValue={(v) => updateBotConfig({ cooldownSeconds: Math.round(v) }, "Cooldown updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Daily Stop Loss ($)</label>
                    <NumericInput
                      value={botConfig.dailyStopLossValue}
                      min={1}
                      max={100000}
                      onChangeValue={(v) => updateBotConfig({ dailyStopLossValue: v }, "Daily SL updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Daily Take Profit ($)</label>
                    <NumericInput
                      value={botConfig.dailyTakeProfitValue}
                      min={1}
                      max={100000}
                      onChangeValue={(v) => updateBotConfig({ dailyTakeProfitValue: v }, "Daily TP updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                  </div>
                </div>

                {/* Capital-All-In Martingale Live Schedule Preview */}
                {botConfig.stakeMode === "MTG_CAPITAL" && (() => {
                  const sched = computeCapitalMartingaleSchedule(
                    balance > 0 ? balance : 100,
                    botConfig.martingaleMaxSteps || 5,
                    botConfig.martingaleCapitalMinPayoutPct ?? 80,
                    1.0
                  );
                  return (
                    <div className="p-4 rounded-xl bg-[#07090E] border border-amber-500/30 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-amber-300">
                          Capital-All-In {sched.steps}-Step Schedule (@ {sched.minPayoutPct}% payout on ${sched.balanceUsd.toFixed(2)})
                        </span>
                        <span className={sched.fitsBalance ? "text-emerald-400 font-mono" : "text-rose-400 font-mono"}>
                          Total Needed: ${sched.totalRequiredUsd.toFixed(2)} {sched.fitsBalance ? "✓ Fits Balance" : "⚠ Balance too low for $1 floor"}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono text-[11px]">
                        {sched.levels.map((lv) => (
                          <div key={lv.step} className="p-2 rounded-lg bg-[#0D111A] border border-white/10">
                            <div className="text-slate-400">Step {lv.step}</div>
                            <div className="text-white font-bold">${lv.stakeUsd.toFixed(2)}</div>
                            <div className="text-emerald-400 text-[10px]">Net +${lv.netIfWonUsd.toFixed(2)}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* News Blackout & Trailing Profit Lock */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 border-t border-white/10 pt-4">
                  <label className="flex items-center gap-2 text-xs text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(botConfig.newsBlackoutEnabled)}
                      onChange={(e) => updateBotConfig({ newsBlackoutEnabled: e.target.checked }, "News blackout updated")}
                    />
                    News Blackout Guard
                  </label>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Blackout Window (mins)</label>
                    <NumericInput
                      value={botConfig.newsBlackoutMins ?? 15}
                      min={5}
                      max={120}
                      allowDecimal={false}
                      onChangeValue={(v) => updateBotConfig({ newsBlackoutMins: Math.round(v) }, "Blackout window updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(botConfig.trailingProfitLockEnabled)}
                      onChange={(e) => updateBotConfig({ trailingProfitLockEnabled: e.target.checked }, "Trailing profit lock updated")}
                    />
                    Trailing Profit Lock
                  </label>
                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Lock Trigger ($)</label>
                    <NumericInput
                      value={botConfig.trailingProfitTriggerUsd ?? 25}
                      min={1}
                      max={50000}
                      onChangeValue={(v) => updateBotConfig({ trailingProfitTriggerUsd: v }, "Profit lock trigger updated")}
                      className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                    />
                  </div>
                </div>

                {/* Presets */}
                <div className="border-t border-white/10 pt-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                      <Bookmark className="w-3.5 h-3.5 text-amber-400" />
                      Strategy Presets
                    </h4>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newPresetName}
                        onChange={(e) => setNewPresetName(e.target.value)}
                        placeholder="Preset name..."
                        className="px-3 py-1.5 rounded-lg bg-[#07090E] border border-white/10 text-xs text-white"
                      />
                      <button
                        onClick={async () => {
                          if (!newPresetName.trim()) return;
                          await fetch("/api/binary/presets?desk=pocket_option", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "save", name: newPresetName.trim() }),
                          });
                          setNewPresetName("");
                          await fetchPresets();
                          showToast("ok", "Preset saved");
                        }}
                        className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs font-semibold"
                      >
                        Save Current
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {presets.map((p) => (
                      <button
                        key={p.id}
                        onClick={async () => {
                          await fetch("/api/binary/presets?desk=pocket_option", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "apply", presetId: p.id }),
                          });
                          await fetchEngineStatus(false);
                          showToast("ok", `Applied preset: ${p.name}`);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-[#07090E] border border-white/10 hover:border-amber-400/40 text-xs text-slate-200"
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {settingsSubTab === "notifications" && (
              <div className="max-w-lg space-y-4">
                <label className="flex items-center gap-2 text-xs text-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tgEnabledIn}
                    onChange={(e) => setTgEnabledIn(e.target.checked)}
                  />
                  Enable Telegram Trade Alerts
                </label>
                <div>
                  <label className="text-xs text-slate-400 block mb-1">Bot Token (leave blank to keep existing)</label>
                  <input
                    type="password"
                    value={tgTokenIn}
                    onChange={(e) => setTgTokenIn(e.target.value)}
                    placeholder="123456:ABC-DEF..."
                    className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400 block mb-1">Chat ID</label>
                  <input
                    type="text"
                    value={tgChatIdIn}
                    onChange={(e) => setTgChatIdIn(e.target.value)}
                    placeholder="-100123456789"
                    className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    onClick={() =>
                      updateBotConfig(
                        {
                          telegramEnabled: tgEnabledIn,
                          ...(tgTokenIn.trim() ? { telegramBotToken: tgTokenIn.trim() } : {}),
                          telegramChatId: tgChatIdIn.trim(),
                        },
                        "Telegram settings saved"
                      )
                    }
                    className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold"
                  >
                    Save Telegram Settings
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await fetch("/api/binary/config?desk=pocket_option", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "test_telegram" }),
                        });
                        const d = await res.json();
                        if (res.ok && d.success) {
                          showToast("ok", "Test Telegram alert sent");
                        } else {
                          showToast("err", d.error || "Test Telegram alert failed");
                        }
                      } catch {
                        showToast("err", "Failed to send test Telegram alert");
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-xs font-bold"
                  >
                    Test Telegram Alert
                  </button>
                </div>
              </div>
            )}
          </div>
          ) : (
            <div className="bg-[#0D111A]/90 border border-white/10 rounded-2xl p-10 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              Loading Settings...
            </div>
          )
        )}

        {/* TAB 8: TRADE HISTORY (WITH 3-STEP PAYOUT-BASED MARTINGALE SHADOW) */}
        {activeTab === "history" && (() => {
          const mtgVisible = showMtgShadow || Boolean(botConfig?.martingaleEnabled);
          const lossTrades = displayTrades.filter((t) => t.result === "LOSS");
          const s1Wins = lossTrades.filter((t) => t.mtgRecovery?.status === "S1_WIN");
          const s2Wins = lossTrades.filter((t) => t.mtgRecovery?.status === "S2_WIN");
          const s3Wins = lossTrades.filter((t) => t.mtgRecovery?.status === "S3_WIN");
          const mtgFailed = lossTrades.filter((t) => t.mtgRecovery?.status === "FAILED");
          const s1Net = s1Wins.reduce((sum, t) => sum + (t.mtgRecovery?.netAfterRecoveryUsd ?? 0), 0);
          const s2Net = s2Wins.reduce((sum, t) => sum + (t.mtgRecovery?.netAfterRecoveryUsd ?? 0), 0);
          const s3Net = s3Wins.reduce((sum, t) => sum + (t.mtgRecovery?.netAfterRecoveryUsd ?? 0), 0);
          const failNet = mtgFailed.reduce((sum, t) => sum + (t.mtgRecovery?.netAfterRecoveryUsd ?? 0), 0);
          const uniqueSymbols = Array.from(new Set(displayTrades.map((t) => t.symbol))).sort();
          const filtered = displayTrades.filter((t) => {
            if (historyFilterResult !== "ALL" && t.result !== historyFilterResult) return false;
            if (historyFilterSymbol !== "ALL" && t.symbol !== historyFilterSymbol) return false;
            return true;
          });
          const perPage = 20;
          const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
          const safePage = Math.min(historyPage, totalPages);
          const pageRows = filtered.slice((safePage - 1) * perPage, safePage * perPage);

          return (
            <div className="space-y-4">
              {mtgVisible && (
                <div className="bg-[#0D111A] border border-amber-500/25 rounded-2xl p-4 space-y-3">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                      3-Step Payout-Based Martingale Shadow (Maximum: 3-step martingale)
                    </h4>
                    <p className="text-[11px] text-slate-400">
                      Automatically waits for the next AI signal on the same pair and calculates S1/S2/S3 recovery stakes from the pair&apos;s payout % — even while Martingale is OFF.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
                    <div className="bg-[#07090E] border border-emerald-500/20 rounded-xl p-2.5">
                      <div className="text-[10px] text-slate-400">S1 Recoveries</div>
                      <div className="text-sm font-bold text-emerald-400">
                        {s1Wins.length} ({s1Net >= 0 ? "+" : ""}${s1Net.toFixed(2)})
                      </div>
                    </div>
                    <div className="bg-[#07090E] border border-emerald-500/20 rounded-xl p-2.5">
                      <div className="text-[10px] text-slate-400">S2 Recoveries</div>
                      <div className="text-sm font-bold text-emerald-400">
                        {s2Wins.length} ({s2Net >= 0 ? "+" : ""}${s2Net.toFixed(2)})
                      </div>
                    </div>
                    <div className="bg-[#07090E] border border-cyan-500/20 rounded-xl p-2.5">
                      <div className="text-[10px] text-slate-400">S3 Recoveries</div>
                      <div className="text-sm font-bold text-cyan-300">
                        {s3Wins.length} ({s3Net >= 0 ? "+" : ""}${s3Net.toFixed(2)})
                      </div>
                    </div>
                    <div className="bg-[#07090E] border border-rose-500/20 rounded-xl p-2.5">
                      <div className="text-[10px] text-slate-400">S1–S3 Failed</div>
                      <div className="text-sm font-bold text-rose-400">
                        {mtgFailed.length} (${failNet.toFixed(2)})
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="bg-[#0D111A]/90 border border-white/10 rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex p-0.5 rounded-lg bg-[#07090E] border border-white/10">
                      {(["ALL", "WIN", "LOSS"] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            setHistoryFilterResult(r);
                            setHistoryPage(1);
                          }}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                            historyFilterResult === r
                              ? "bg-amber-500/20 text-amber-300"
                              : "text-slate-400 hover:text-white"
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                    <select
                      value={historyFilterSymbol}
                      onChange={(e) => {
                        setHistoryFilterSymbol(e.target.value);
                        setHistoryPage(1);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#07090E] border border-white/10 text-xs text-white font-mono"
                    >
                      <option value="ALL">All Pairs</option>
                      {uniqueSymbols.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setShowMtgShadow((v) => !v)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                        mtgVisible
                          ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                          : "border-white/10 bg-[#07090E] text-slate-400 hover:text-white"
                      }`}
                    >
                      {mtgVisible ? "Hide MTG Shadow" : "Show MTG Shadow"}
                    </button>
                    <span className="text-xs font-mono text-slate-400">
                      {filtered.length} trade(s)
                      {selectedTradeIds.length > 0 ? ` · ${selectedTradeIds.length} selected` : ""}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={exportHistoryCsv}
                      className="px-3 py-1.5 rounded-lg bg-[#07090E] border border-white/10 text-xs text-slate-200 flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export CSV
                    </button>
                    {selectedTradeIds.length > 0 && (
                      <button
                        type="button"
                        disabled={deletingTrades}
                        onClick={async () => {
                          setDeletingTrades(true);
                          try {
                            const res = await fetch("/api/binary/trade?desk=pocket_option", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ action: "delete_trades", tradeIds: selectedTradeIds }),
                            });
                            const data = await res.json();
                            if (data.success) {
                              showToast("ok", `Deleted ${selectedTradeIds.length} trade(s)`);
                              setSelectedTradeIds([]);
                              await fetchEngineStatus(true);
                            }
                          } finally {
                            setDeletingTrades(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-xs font-bold text-rose-300 flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete ({selectedTradeIds.length})
                      </button>
                    )}
                    <button
                      onClick={async () => {
                        setDeletingTrades(true);
                        try {
                          await fetch("/api/binary/trade?desk=pocket_option", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "delete_trades", deleteAll: true }),
                          });
                          setSelectedTradeIds([]);
                          await fetchEngineStatus(true);
                          showToast("ok", "Trade history cleared");
                        } finally {
                          setDeletingTrades(false);
                        }
                      }}
                      disabled={deletingTrades}
                      className="px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear All
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="text-[11px] uppercase text-slate-400 border-b border-white/10">
                      <tr>
                        <th className="py-2 pr-2 w-8">
                          <input
                            type="checkbox"
                            checked={pageRows.length > 0 && pageRows.every((t) => selectedTradeIds.includes(t.id))}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedTradeIds((prev) => Array.from(new Set([...prev, ...pageRows.map((t) => t.id)])));
                              } else {
                                const pageIds = new Set(pageRows.map((t) => t.id));
                                setSelectedTradeIds((prev) => prev.filter((id) => !pageIds.has(id)));
                              }
                            }}
                          />
                        </th>
                        <th className="py-2 pr-3">Time</th>
                        <th className="py-2 pr-3">Symbol</th>
                        <th className="py-2 pr-3">TF</th>
                        <th className="py-2 pr-3">Side</th>
                        <th className="py-2 pr-3">Entry → Exit</th>
                        <th className="py-2 pr-3">Stake / PnL</th>
                        {mtgVisible && <th className="py-2 pr-3 text-amber-300">MTG Recovery (S1–S3)</th>}
                        <th className="py-2">Strategy</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 font-mono">
                      {pageRows.length === 0 ? (
                        <tr>
                          <td colSpan={mtgVisible ? 9 : 8} className="py-8 text-center text-slate-500">
                            No settled Pocket Option trades recorded yet.
                          </td>
                        </tr>
                      ) : (
                        pageRows.map((t) => {
                          const checked = selectedTradeIds.includes(t.id);
                          return (
                            <tr key={t.id} className={`hover:bg-white/[0.02] ${checked ? "bg-amber-500/[0.04]" : ""}`}>
                              <td className="py-2 pr-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    if (e.target.checked) setSelectedTradeIds((prev) => [...prev, t.id]);
                                    else setSelectedTradeIds((prev) => prev.filter((id) => id !== t.id));
                                  }}
                                />
                              </td>
                              <td className="py-2 pr-3 text-slate-400 whitespace-nowrap">
                                {new Date(t.settledTime || t.openTime).toLocaleString()}
                              </td>
                              <td className="py-2 pr-3">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveTab("radar");
                                    setCustomAsset(t.symbol);
                                    if (t.timeframe) setActiveTimeframe(t.timeframe as BinaryTimeframe);
                                  }}
                                  className="text-white font-bold hover:text-amber-300 underline underline-offset-2 decoration-amber-500/40"
                                >
                                  {t.symbol}
                                </button>
                              </td>
                              <td className="py-2 pr-3 text-amber-300">{t.timeframe}</td>
                              <td className={`py-2 pr-3 font-bold ${t.direction === "CALL" ? "text-emerald-400" : "text-rose-400"}`}>
                                {t.direction}
                              </td>
                              <td className="py-2 pr-3 text-slate-300">
                                {t.entrySpot.toFixed(4)} → {t.exitSpot.toFixed(4)}
                              </td>
                              <td className="py-2 pr-3">
                                <span className="text-slate-400 mr-1.5">${t.stakeUsd.toFixed(2)}</span>
                                <span className={`font-bold ${t.result === "WIN" ? "text-emerald-400" : t.result === "LOSS" ? "text-rose-400" : "text-slate-400"}`}>
                                  {t.result} ({t.netPnlUsd >= 0 ? "+" : ""}${t.netPnlUsd.toFixed(2)})
                                </span>
                              </td>
                              {mtgVisible && (
                                <td className="py-2 pr-3">
                                  {t.result !== "LOSS" ? (
                                    <span className="text-[11px] text-slate-500">
                                      — ({t.result === "WIN" ? "Direct Win" : "Tie"})
                                    </span>
                                  ) : t.mtgRecovery?.steps && t.mtgRecovery.steps.length > 0 ? (
                                    <div className="flex flex-wrap items-center gap-1">
                                      {t.mtgRecovery.steps.map((st) => (
                                        <span
                                          key={st.step}
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                            st.outcome === "WIN"
                                              ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-400"
                                              : st.outcome === "LOSS"
                                                ? "bg-rose-500/15 border-rose-500/35 text-rose-400"
                                                : "bg-amber-500/15 border-amber-500/35 text-amber-300"
                                          }`}
                                        >
                                          S{st.step}: ${st.stakeUsd.toFixed(2)} {st.outcome}
                                          {st.outcome === "WIN" ? ` (${st.netAfterUsd >= 0 ? "+" : ""}$${st.netAfterUsd.toFixed(2)})` : ""}
                                        </span>
                                      ))}
                                    </div>
                                  ) : t.mtgRecovery?.status === "S1_WIN" ||
                                    t.mtgRecovery?.status === "S2_WIN" ||
                                    t.mtgRecovery?.status === "S3_WIN" ? (
                                    <span className="inline-flex items-center gap-1.5">
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 text-[10px] font-bold">
                                        S{t.mtgRecovery.step} WIN{t.mtgRecovery.stepDirection ? ` (${t.mtgRecovery.stepDirection})` : ""}
                                      </span>
                                      <span className="text-slate-300">Need ${t.mtgRecovery.stepStakeUsd.toFixed(2)}</span>
                                      <span className={`font-bold ${t.mtgRecovery.netAfterRecoveryUsd >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                        ({t.mtgRecovery.netAfterRecoveryUsd >= 0 ? "+" : ""}${t.mtgRecovery.netAfterRecoveryUsd.toFixed(2)})
                                      </span>
                                    </span>
                                  ) : t.mtgRecovery?.status === "FAILED" ? (
                                    <span className="inline-flex items-center gap-1.5">
                                      <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/35 text-rose-400 text-[10px] font-bold">
                                        S1–S3 FAILED
                                      </span>
                                      <span className="text-slate-400">Risked ${t.mtgRecovery.totalMtgStakeUsd.toFixed(2)}</span>
                                    </span>
                                  ) : (
                                    <span className="text-[11px] text-slate-500">Waiting next signal (S1–S3)...</span>
                                  )}
                                </td>
                              )}
                              <td className="py-2 text-slate-300">{t.strategy} ({t.confidence}%)</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-end gap-2 text-xs">
                    <button
                      onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                      disabled={safePage <= 1}
                      className="p-1.5 rounded-lg bg-[#07090E] border border-white/10 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="font-mono text-slate-300">
                      Page {safePage} / {totalPages}
                    </span>
                    <button
                      onClick={() => setHistoryPage((p) => Math.min(totalPages, p + 1))}
                      disabled={safePage >= totalPages}
                      className="p-1.5 rounded-lg bg-[#07090E] border border-white/10 disabled:opacity-40"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </main>

      {/* LIVE FOREX PAYOUTS & MANUAL ADD MODAL */}
      {fxModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-[#0D111A] border border-emerald-500/30 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="p-4 border-b border-white/10 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Zap className="w-4 h-4 text-emerald-400" />
                  Live Pocket Option Forex Pairs &amp; Payout Ratios
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Shows real Forex pairs only with live broker payout %. Select pairs manually to scan all their profitable timeframes simultaneously — even if payout is below {botConfig?.minPayoutPct ?? 80}%.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFxModalOpen(false)}
                className="px-2.5 py-1 rounded-lg bg-white/5 text-slate-300 text-xs hover:bg-white/10"
              >
                Close
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-2 flex-1">
              {fxLoading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                  Loading live Forex payouts...
                </div>
              ) : fxPayouts.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No Forex payout data available yet — connect your Pocket Option SSID first.
                </div>
              ) : (
                fxPayouts.map((p) => {
                  const profCells = (fxScanReport?.cells || []).filter(
                    (c) => c.symbol === p.symbol && c.profitable
                  );
                  const profTfs = Array.from(new Set(profCells.map((c) => c.timeframe)));
                  const isAlreadyActive = Boolean(
                    botConfig?.symbolConfigs.some((sc) => sc.symbol === p.symbol)
                  );
                  const isChecked = fxSelected.has(p.symbol);
                  const minRequired = botConfig?.minPayoutPct ?? 80;
                  return (
                    <div
                      key={p.symbol}
                      onClick={() =>
                        setFxSelected((prev) => {
                          const next = new Set(prev);
                          if (next.has(p.symbol)) next.delete(p.symbol);
                          else next.add(p.symbol);
                          return next;
                        })
                      }
                      className={`p-3 rounded-xl border cursor-pointer flex flex-wrap items-center justify-between gap-3 transition-all ${
                        isChecked
                          ? "bg-emerald-500/10 border-emerald-400/50"
                          : "bg-[#07090E] border-white/10 hover:border-white/25"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {}}
                          className="accent-emerald-400"
                        />
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-mono font-bold text-white">{p.symbol}</span>
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold ${
                                !p.livePayoutKnown
                                  ? "bg-white/5 text-slate-400"
                                  : p.payoutPct >= minRequired
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : "bg-amber-500/20 text-amber-300"
                              }`}
                            >
                              {p.livePayoutKnown && p.payoutPct > 0 ? `${p.payoutPct}%` : "N/A"}
                            </span>
                            {!p.isOpen && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 font-mono">
                                Closed
                              </span>
                            )}
                            {isAlreadyActive && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-mono">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
                            {profTfs.length > 0
                              ? `${profTfs.length} profitable TF(s): ${profTfs.join(", ")}`
                              : `Uses active TFs (${(botConfig?.allowedTimeframes || ["1m", "2m", "3m", "5m"]).join(", ")})`}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 bg-[#07090E]">
              <span className="text-xs text-slate-400 font-mono">
                {fxSelected.size} pair(s) selected
              </span>
              <button
                type="button"
                disabled={fxAdding || fxSelected.size === 0 || !botConfig}
                onClick={async () => {
                  if (!botConfig || fxSelected.size === 0) return;
                  setFxAdding(true);
                  try {
                    const existingMap = new Map(
                      botConfig.symbolConfigs.map((sc) => [sc.symbol, sc])
                    );
                    const allStratIds = ALL_BINARY_STRATEGIES.map((s) => s.id);
                    const fallbackTfs: BinaryTimeframe[] =
                      botConfig.allowedTimeframes && botConfig.allowedTimeframes.length > 0
                        ? botConfig.allowedTimeframes
                        : ["1m", "2m", "3m", "5m"];
                    const unionTfs = new Set<BinaryTimeframe>(fallbackTfs);

                    fxSelected.forEach((sym) => {
                      const profCells = (fxScanReport?.cells || []).filter(
                        (c) => c.symbol === sym && c.profitable
                      );
                      if (profCells.length > 0) {
                        const byTf: Partial<Record<BinaryTimeframe, BinaryStrategyId[]>> = {};
                        const tfSet = new Set<BinaryTimeframe>();
                        const stratSet = new Set<BinaryStrategyId>();
                        for (const c of profCells) {
                          tfSet.add(c.timeframe);
                          unionTfs.add(c.timeframe);
                          stratSet.add(c.strategyId);
                          byTf[c.timeframe] = byTf[c.timeframe] || [];
                          if (!byTf[c.timeframe]!.includes(c.strategyId)) {
                            byTf[c.timeframe]!.push(c.strategyId);
                          }
                        }
                        existingMap.set(sym, {
                          symbol: sym,
                          label: sym,
                          timeframes: Array.from(tfSet),
                          enabledStrategies: Array.from(stratSet),
                          strategiesByTimeframe: byTf,
                          bypassPayoutFilter: true,
                        });
                      } else {
                        existingMap.set(sym, {
                          symbol: sym,
                          label: sym,
                          timeframes: fallbackTfs,
                          enabledStrategies: allStratIds,
                          bypassPayoutFilter: true,
                        });
                      }
                    });

                    const nextConfigs = Array.from(existingMap.values());
                    const totalCharts = nextConfigs.reduce(
                      (s, c) => s + (c.timeframes?.length || 0),
                      0
                    );
                    await updateBotConfig(
                      {
                        accountMode: "POCKET_OPTION",
                        symbolConfigs: nextConfigs,
                        allowedTimeframes: Array.from(unionTfs),
                        tradeMarketScope: "FOREX",
                      },
                      `Added ${fxSelected.size} Forex pair(s) (${totalCharts} simultaneous charts)`
                    );
                    setFxSelected(new Set());
                    setFxModalOpen(false);
                    await handleScanNow();
                  } finally {
                    setFxAdding(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold text-xs flex items-center gap-1.5"
              >
                {fxAdding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                Add &amp; Scan All Charts Simultaneously
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MARKET PICKER MODAL */}
      {botConfig && (
        <BinaryMarketPickerModal
          isOpen={pickerOpen}
          onClose={() => setPickerOpen(false)}
          allSymbols={symbols}
          symbolConfigs={botConfig.symbolConfigs}
          onSave={async (updated) => {
            await updateBotConfig({ symbolConfigs: updated }, "Pocket Option markets updated");
          }}
          onRefreshSymbols={async () => {
            await fetchSymbols(true);
          }}
        />
      )}
    </div>
  );
}
