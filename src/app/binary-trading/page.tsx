"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { BinaryLiveChart } from "@/components/binary/BinaryLiveChart";
import { BinaryMarketPickerModal } from "@/components/binary/BinaryMarketPickerModal";
import { BinaryStrategyAnalytics } from "@/components/binary/BinaryStrategyAnalytics";
import { BinaryBacktestLab } from "@/components/binary/BinaryBacktestLab";
import { BinaryMarketMatrixStats } from "@/components/binary/BinaryMarketMatrixStats";
import { NumericInput } from "@/components/binary/NumericInput";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Award,
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  FlaskConical,
  History,
  KeyRound,
  Loader2,
  Pause,
  Play,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
  Trash2,
  Wallet,
  Wifi,
  X,
} from "lucide-react";
import type { DerivCandle, DerivMarketSymbol } from "@/lib/derivClient";
import type {
  BinaryExecutionMode,
  BinaryStrategyId,
  BinaryTimeframe,
} from "@/lib/binaryStrategy";
import {
  simulateWhatIfMartingale,
  type BinaryAccountMetrics,
  type BinaryAccountProfile,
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

interface BinaryConfigView {
  accountMode: BinaryAccountProfile;
  derivAppId: string;
  derivDemoToken: string;
  derivRealToken: string;
  hasDemoToken: boolean;
  hasRealToken: boolean;
  derivDemoAccountInfo: { loginid: string; balance: number; currency: string; isVirtual: boolean } | null;
  derivRealAccountInfo: { loginid: string; balance: number; currency: string; isVirtual: boolean } | null;
  virtualBankrollCapUsd: number;
  autoTradeEnabled: boolean;
  executionMode: BinaryExecutionMode;
  activeSymbol: string;
  activeTimeframe: BinaryTimeframe;
  symbolConfigs: SymbolBinaryConfig[];
  disabledStrategies: BinaryStrategyId[];
  stakeMode: "FIXED" | "RISK_PCT";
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
  telegramEnabled: boolean;
  telegramBotToken: string;
  telegramChatId: string;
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
  const [aiState, setAiState] = useState<AiCoreState>("STANDBY");
  const [wsLatencyMs, setWsLatencyMs] = useState(0);
  const [metrics, setMetrics] = useState<BinaryAccountMetrics | null>(null);
  const [rawDerivBalance, setRawDerivBalance] = useState(0);
  const [openContracts, setOpenContracts] = useState<BinaryOpenContract[]>([]);
  const [closedTrades, setClosedTrades] = useState<BinaryClosedTrade[]>([]);
  const [strategyAnalytics, setStrategyAnalytics] = useState<StrategyPerformanceRow[]>([]);
  const [radar, setRadar] = useState<RadarOpportunity[]>([]);
  const [candles, setCandles] = useState<DerivCandle[]>([]);
  const [activityLog, setActivityLog] = useState<BinaryActivityLogEntry[]>([]);
  const [symbols, setSymbols] = useState<DerivMarketSymbol[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [activeTab, setActiveTab] = useState<
    "radar" | "matrix" | "analytics" | "backtest" | "settings" | "history"
  >("radar");
  const [pickerOpen, setPickerOpen] = useState(false);

  // Manual trade controls
  const [manualStake, setManualStake] = useState(1.0);
  const [manualDurationMin, setManualDurationMin] = useState(1);
  const [placingSide, setPlacingSide] = useState<"CALL" | "PUT" | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Settings form state
  const [appIdIn, setAppIdIn] = useState("1089");
  const [demoTokenIn, setDemoTokenIn] = useState("");
  const [realTokenIn, setRealTokenIn] = useState("");
  const [virtualCapIn, setVirtualCapIn] = useState(0);
  const [localInitBalIn, setLocalInitBalIn] = useState(100);
  const [editingLocalBal, setEditingLocalBal] = useState(false);
  const [whatIfMult, setWhatIfMult] = useState(2.1);
  const [whatIfSteps, setWhatIfSteps] = useState(3);
  const [tgEnabledIn, setTgEnabledIn] = useState(true);
  const [tgTokenIn, setTgTokenIn] = useState("");
  const [tgChatIdIn, setTgChatIdIn] = useState("");
  const [testingTg, setTestingTg] = useState(false);
  const [selectedTradeIds, setSelectedTradeIds] = useState<string[]>([]);
  const [deletingTrades, setDeletingTrades] = useState(false);
  const [marketSearch, setMarketSearch] = useState("");
  const [marketCategory, setMarketCategory] = useState<
    "All" | "Active" | "Synthetic" | "Forex" | "Commodities" | "Crypto"
  >("All");
  const [calibratingSyms, setCalibratingSyms] = useState<string[]>([]);
  const [bulkAdding, setBulkAdding] = useState(false);
  const [chartResetTrigger, setChartResetTrigger] = useState(0);
  const [refreshingChart, setRefreshingChart] = useState(false);

  const filteredExplorerSymbols = useMemo(() => {
    const q = marketSearch.trim().toLowerCase();
    const activeSet = new Set((config?.symbolConfigs || []).map((s) => s.symbol));
    const list = symbols.filter((s) => {
      if (marketCategory === "Active") {
        if (!activeSet.has(s.symbol)) return false;
      } else if (marketCategory !== "All" && s.category !== marketCategory) {
        return false;
      }
      if (q && !s.symbol.toLowerCase().includes(q) && !s.label.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    // Stable alphabetical order so adding/removing a market NEVER jumps your scroll position
    return [...list].sort((a, b) => a.label.localeCompare(b.label));
  }, [symbols, marketSearch, marketCategory, config?.symbolConfigs]);
  const [execModeIn, setExecModeIn] = useState<BinaryExecutionMode>("OR_MODE");
  const [stakeModeIn, setStakeModeIn] = useState<"FIXED" | "RISK_PCT">("FIXED");
  const [stakeUsdIn, setStakeUsdIn] = useState(1.0);
  const [riskPctIn, setRiskPctIn] = useState(2.0);
  const [minConfIn, setMinConfIn] = useState(68);
  const [maxConcIn, setMaxConcIn] = useState(3);
  const [maxPerSymIn, setMaxPerSymIn] = useState(1);
  const [cooldownIn, setCooldownIn] = useState(45);
  const [martEnabledIn, setMartEnabledIn] = useState(false);
  const [martMultIn, setMartMultIn] = useState(2.1);
  const [martStepsIn, setMartStepsIn] = useState(3);
  const [martScopeIn, setMartScopeIn] = useState<"GLOBAL" | "PER_SYMBOL">("GLOBAL");
  const [maxSingleStakeIn, setMaxSingleStakeIn] = useState(25);
  const [slTypeIn, setSlTypeIn] = useState<"USD" | "PCT">("USD");
  const [slValIn, setSlValIn] = useState(50);
  const [tpTypeIn, setTpTypeIn] = useState<"USD" | "PCT">("USD");
  const [tpValIn, setTpValIn] = useState(100);
  const [trailLockEnabledIn, setTrailLockEnabledIn] = useState(true);
  const [trailTriggerIn, setTrailTriggerIn] = useState(15);
  const [trailLockPctIn, setTrailLockPctIn] = useState(60);
  const [newsBlackoutEnabledIn, setNewsBlackoutEnabledIn] = useState(true);
  const [newsBlackoutMinsIn, setNewsBlackoutMinsIn] = useState(20);
  const [calMinWinRateIn, setCalMinWinRateIn] = useState(60);
  const [minPayoutIn, setMinPayoutIn] = useState(80);
  const [allowedTfsIn, setAllowedTfsIn] = useState<BinaryTimeframe[]>(["1m", "2m", "3m", "5m"]);
  const [tradeScopeIn, setTradeScopeIn] = useState<"ALL" | "FOREX" | "OTC" | "CRYPTO" | "COMMODITIES">("ALL");
  const [autoSessionScopeIn, setAutoSessionScopeIn] = useState(false);
  const [presets, setPresets] = useState<BinaryTradingPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState("winning_preset_80_100");
  const [newPresetName, setNewPresetName] = useState("");
  const [showSavePresetBox, setShowSavePresetBox] = useState(false);
  const [presetBusy, setPresetBusy] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingAccount, setTestingAccount] = useState<"demo" | "real" | null>(null);

  const showToast = useCallback((type: "success" | "error", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4500);
  }, []);

  const fetchStatus = useCallback(
    async (quiet = false, sym?: string, tf?: BinaryTimeframe, focusOnly = false) => {
      if (!quiet) setRefreshing(true);
      try {
        const params = new URLSearchParams();
        if (sym) params.set("symbol", sym);
        if (tf) params.set("timeframe", tf);
        if (focusOnly) params.set("focusOnly", "1");
        const qs = params.toString() ? `?${params.toString()}` : "";
        const res = await fetch(`/api/binary/status${qs}`);
        const data = await res.json();
        if (data.success) {
          setConfig(data.config);
          setAiState(data.aiState || "STANDBY");
          setWsLatencyMs(data.wsLatencyMs || 0);
          setMetrics(data.metrics);
          setRawDerivBalance(data.rawDerivBalance || 0);
          setOpenContracts(data.openContracts || []);
          setClosedTrades(data.closedTrades || []);
          setStrategyAnalytics(data.strategyAnalytics || []);
          setRadar(data.radar || []);
          setCandles(data.candles || []);
          setActivityLog(data.activityLog || []);
          setSymbols(data.symbols || []);

          if (loading) {
            const c: BinaryConfigView = data.config;
            setAppIdIn(c.derivAppId);
            setDemoTokenIn(c.derivDemoToken);
            setRealTokenIn(c.derivRealToken);
            setVirtualCapIn(c.virtualBankrollCapUsd);
            setExecModeIn(c.executionMode);
            setStakeModeIn(c.stakeMode);
            setStakeUsdIn(c.stakeUsd);
            setManualStake(c.stakeUsd);
            setRiskPctIn(c.riskPct);
            setMinConfIn(c.minConfidence);
            setMaxConcIn(c.maxConcurrentTrades);
            setMaxPerSymIn(c.maxTradesPerSymbol);
            setCooldownIn(c.cooldownSeconds);
            setMartEnabledIn(c.martingaleEnabled);
            setMartMultIn(c.martingaleMultiplier);
            setMartStepsIn(c.martingaleMaxSteps);
            setMartScopeIn(c.martingaleScope);
            setMaxSingleStakeIn(c.maxSingleStakeUsd);
            setSlTypeIn(c.dailyStopLossType);
            setSlValIn(c.dailyStopLossValue);
            setTpTypeIn(c.dailyTakeProfitType);
            setTpValIn(c.dailyTakeProfitValue);
            setTrailLockEnabledIn(c.trailingProfitLockEnabled ?? true);
            setTrailTriggerIn(c.trailingProfitTriggerUsd ?? 15);
            setTrailLockPctIn(c.trailingProfitLockPct ?? 60);
            setNewsBlackoutEnabledIn(c.newsBlackoutEnabled ?? true);
            setNewsBlackoutMinsIn(c.newsBlackoutMins ?? 20);
            setCalMinWinRateIn(c.calibrationMinWinRate ?? 60);
            setMinPayoutIn(c.minPayoutPct ?? 80);
            setAllowedTfsIn(
              c.allowedTimeframes && c.allowedTimeframes.length > 0
                ? c.allowedTimeframes
                : ["1m", "2m", "3m", "5m"]
            );
            setTradeScopeIn(c.tradeMarketScope || "ALL");
            setAutoSessionScopeIn(Boolean(c.autoSessionScope));
            setTgEnabledIn(c.telegramEnabled ?? true);
            setTgTokenIn(c.telegramBotToken || "");
            setTgChatIdIn(c.telegramChatId || "");
          }
        }
      } catch (err) {
        console.error("Status fetch error:", err);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [loading]
  );

  const fetchPresets = useCallback(async () => {
    try {
      const res = await fetch("/api/binary/presets");
      const data = await res.json();
      if (data.success && Array.isArray(data.presets)) {
        setPresets(data.presets);
      }
    } catch {}
  }, []);

  useEffect(() => {
    fetchStatus(false);
    fetchPresets();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const t = setInterval(() => fetchStatus(true), 7000);
    return () => clearInterval(t);
  }, [fetchStatus]);

  // Immediately refresh status right when any live running trade hits 00:00 expiry
  useEffect(() => {
    if (openContracts.length === 0) return;
    const earliest = Math.min(...openContracts.map((c) => c.expiryTime));
    const delayMs = Math.max(1500, earliest - Date.now() + 1500);
    const t = setTimeout(() => {
      void fetchStatus(true);
    }, delayMs);
    return () => clearTimeout(t);
  }, [openContracts, fetchStatus]);

  const patchConfig = async (patch: Record<string, any>, successMsg?: string) => {
    try {
      const res = await fetch("/api/binary/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!data.success) {
        showToast("error", data.error || "Update failed");
        return false;
      }
      if (data.config) setConfig(data.config);
      if (successMsg) showToast("success", successMsg);
      void fetchStatus(true);
      return true;
    } catch {
      showToast("error", "Network error updating config");
      return false;
    }
  };

  const handleToggleBot = async () => {
    if (!config) return;
    if (config.accountMode === "DERIV_DEMO" && !config.hasDemoToken) {
      setActiveTab("settings");
      showToast("error", "Connect your Deriv Demo (VRTC) token in Settings first.");
      return;
    }
    if (config.accountMode === "DERIV_REAL" && !config.hasRealToken) {
      setActiveTab("settings");
      showToast("error", "Connect your Deriv Real (CR) token in Settings first.");
      return;
    }
    const next = !config.autoTradeEnabled;
    await patchConfig(
      { autoTradeEnabled: next },
      next ? "AI Neural Bot ENGAGED" : "AI Neural Bot DISENGAGED"
    );
  };

  const handleSwitchAccount = async (mode: BinaryAccountProfile) => {
    if (mode === "DERIV_DEMO" && !config?.hasDemoToken) {
      setActiveTab("settings");
      showToast("error", "Enter your Deriv Demo (VRTC) API Token in Settings first.");
      return;
    }
    if (mode === "DERIV_REAL" && !config?.hasRealToken) {
      setActiveTab("settings");
      showToast("error", "Enter your Deriv Real (CR) API Token in Settings first.");
      return;
    }
    await patchConfig({ accountMode: mode }, `Switched to ${mode.replace("_", " ")}`);
  };

  const handleFocusChart = async (sym: string, tf: BinaryTimeframe) => {
    if (config && config.activeSymbol !== sym) {
      setCandles([]);
    }
    setConfig((prev) => (prev ? { ...prev, activeSymbol: sym, activeTimeframe: tf } : prev));
    void fetch("/api/binary/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ activeSymbol: sym, activeTimeframe: tf }),
    });
    await fetchStatus(false, sym, tf, true);
    setChartResetTrigger((n) => n + 1);
  };

  const handleRefreshChart = async () => {
    if (!config || refreshingChart) return;
    setRefreshingChart(true);
    try {
      await fetchStatus(true, config.activeSymbol, config.activeTimeframe, true);
      setChartResetTrigger((n) => n + 1);
      showToast("success", `Refreshed ${config.activeSymbol} (${config.activeTimeframe}) chart`);
    } finally {
      setRefreshingChart(false);
    }
  };

  const handleQuickAddMarket = async (sym: string) => {
    if (!config || !sym) return;
    if (config.symbolConfigs.some((s) => s.symbol === sym)) {
      await handleFocusChart(sym, config.activeTimeframe);
      return;
    }
    if (config.symbolConfigs.length >= 150) {
      showToast("error", "Max 150 markets allowed");
      return;
    }
    const meta = symbols.find((s) => s.symbol === sym);
    const next = [
      ...config.symbolConfigs,
      {
        symbol: sym,
        label: meta?.label || sym,
        timeframes: allowedTfsIn,
        enabledStrategies: [
          "LIQUIDITY_SWEEP",
          "SQUEEZE_POP",
          "TRIPLE_EXHAUSTION",
          "VWAP_EMA_PULLBACK",
          "FVG_ENGULFING",
          "MICRO_BOX_RETEST",
          "STOCH_RSI_SNAP",
          "MACD_ZERO_CROSS",
          "PINBAR_REJECTION",
          "RSI_DIVERGENCE",
          "ORDER_BLOCK_SWEEP",
          "BB_EXTREME_SNAPBACK",
          "EMA_RIBBON_SNIPER",
          "DOUBLE_WICK_REVERSAL",
        ] as BinaryStrategyId[],
      },
    ];
    await patchConfig(
      { symbolConfigs: next },
      `Added ${sym} — auto-calibrating 5,000 candles (${calMinWinRateIn}%+ only)...`
    );

    // Automatically run 5,000-candle backtest & assign best strategies per timeframe
    setCalibratingSyms((prev) => (prev.includes(sym) ? prev : [...prev, sym]));
    try {
      const res = await fetch("/api/binary/matrix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "calibrate",
          symbol: sym,
          candleCount: 5000,
          minWinRate: calMinWinRateIn,
          autoApply: true,
        }),
      });
      const data = await res.json();
      if (data.success && data.matrix?.markets?.[sym]) {
        const rec = data.matrix.markets[sym];
        showToast(
          "success",
          rec.recommendedStrategies.length > 0
            ? `${sym} calibrated: Best ${rec.bestExpiryMinutes}m (${rec.recommendedStrategies.length} winning 60%+ strategies)`
            : `${sym}: No 60%+ setup found — skipped by scanner`
        );
        await fetchStatus(true);
      }
    } catch {
      // keep added market even if background calibration fails
    } finally {
      setCalibratingSyms((prev) => prev.filter((s) => s !== sym));
    }
  };

  const handleBulkAddMarkets = async (candidates: DerivMarketSymbol[]) => {
    if (!config || bulkAdding) return;
    const activeSet = new Set(config.symbolConfigs.map((s) => s.symbol));
    const availableSlots = Math.max(0, 150 - config.symbolConfigs.length);
    if (availableSlots === 0) {
      showToast("error", "Max 150 markets already active");
      return;
    }
    const toAdd = candidates
      // Client-side mirror of isStructurallyNonBinarySymbol(): Boom/Crash/crypto have no
      // intraday Rise/Fall, but Range Break (RB*) does and stays eligible.
      .filter((c) => !activeSet.has(c.symbol) && !/^(BOOM|CRASH|cry)/i.test(c.symbol))
      .slice(0, Math.min(20, availableSlots));
    if (toAdd.length === 0) {
      showToast("success", "All filtered Rise/Fall markets are already active");
      return;
    }
    setBulkAdding(true);
    const addedSyms = toAdd.map((s) => s.symbol);
    const next = [
      ...config.symbolConfigs,
      ...toAdd.map((meta) => ({
        symbol: meta.symbol,
        label: meta.label || meta.symbol,
        timeframes: allowedTfsIn,
        enabledStrategies: [
          "LIQUIDITY_SWEEP",
          "SQUEEZE_POP",
          "TRIPLE_EXHAUSTION",
          "VWAP_EMA_PULLBACK",
          "FVG_ENGULFING",
          "MICRO_BOX_RETEST",
          "STOCH_RSI_SNAP",
          "MACD_ZERO_CROSS",
          "PINBAR_REJECTION",
          "RSI_DIVERGENCE",
          "ORDER_BLOCK_SWEEP",
          "BB_EXTREME_SNAPBACK",
          "EMA_RIBBON_SNIPER",
          "DOUBLE_WICK_REVERSAL",
        ] as BinaryStrategyId[],
      })),
    ];
    await patchConfig(
      { symbolConfigs: next },
      `Added ${toAdd.length} markets — calibrating ${calMinWinRateIn}%+ winning strategies...`
    );
    setCalibratingSyms((prev) => Array.from(new Set([...prev, ...addedSyms])));
    try {
      const res = await fetch("/api/binary/matrix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "calibrate_all",
          symbols: addedSyms,
          candleCount: 5000,
          minWinRate: calMinWinRateIn,
          autoApply: true,
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(
          "success",
          `Calibrated ${addedSyms.length} markets — kept only ${calMinWinRateIn}%+ setups`
        );
        await fetchStatus(true);
      }
    } catch {
      // ignore
    } finally {
      setCalibratingSyms((prev) => prev.filter((s) => !addedSyms.includes(s)));
      setBulkAdding(false);
    }
  };

  const handleSyncAndCalibrateAll = async () => {
    if (bulkAdding) return;
    setBulkAdding(true);
    showToast(
      "success",
      `Loading all Deriv Rise/Fall markets & testing 14 strategies (keeping ${calMinWinRateIn}%+ only)...`
    );
    try {
      const res = await fetch("/api/binary/matrix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync_and_calibrate_all",
          candleCount: 2500,
          minWinRate: calMinWinRateIn,
          autoApply: true,
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(
          "success",
          `Synced ${data.totalMarkets} markets: ${data.qualifiedMarkets} high-accuracy (${calMinWinRateIn}%+) active, ${data.skippedWeakMarkets} weak skipped`
        );
        await fetchStatus(true);
      } else {
        showToast("error", data.error || "All-market calibration failed");
      }
    } catch {
      showToast("error", "Network error during all-market calibration");
    } finally {
      setBulkAdding(false);
    }
  };

  const handleQuickRemoveMarket = async (sym: string) => {
    if (!config) return;
    if (config.symbolConfigs.length <= 1) {
      showToast("error", "Keep at least 1 active market");
      return;
    }
    const next = config.symbolConfigs.filter((s) => s.symbol !== sym);
    const nextActive = config.activeSymbol === sym ? next[0].symbol : config.activeSymbol;
    await patchConfig({ symbolConfigs: next, activeSymbol: nextActive }, `Removed ${sym}`);
  };

  const handleManualTrade = async (direction: "CALL" | "PUT") => {
    if (!config) return;
    setPlacingSide(direction);
    try {
      const res = await fetch("/api/binary/trade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "place_trade",
          direction,
          symbol: config.activeSymbol,
          timeframe: config.activeTimeframe,
          durationMinutes: manualDurationMin,
          stakeUsd: manualStake,
        }),
      });
      const data = await res.json();
      if (!data.success) showToast("error", data.error || "Order failed");
      else {
        showToast("success", `${direction} ${config.activeSymbol} ($${manualStake.toFixed(2)}, ${manualDurationMin}m) executed`);
        await fetchStatus(true);
      }
    } catch {
      showToast("error", "Network error placing trade");
    } finally {
      setPlacingSide(null);
    }
  };

  const handleTestAccount = async (which: "demo" | "real") => {
    setTestingAccount(which);
    try {
      const res = await fetch("/api/binary/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: which === "demo" ? "test_demo" : "test_real",
          derivAppId: appIdIn.trim() || "1089",
          derivDemoToken: demoTokenIn.trim(),
          derivRealToken: realTokenIn.trim(),
        }),
      });
      const data = await res.json();
      if (!data.success) {
        showToast("error", data.error || "Connection failed");
      } else {
        const i = data.accountInfo;
        showToast(
          "success",
          `Verified ${i.isVirtual ? "Demo" : "Real"} (${i.loginid}) • ${i.currency} ${i.balance.toFixed(2)}`
        );
        await fetchStatus(true);
      }
    } catch {
      showToast("error", "Failed to verify Deriv credentials");
    } finally {
      setTestingAccount(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    await patchConfig(
      {
        derivAppId: appIdIn.trim() || "1089",
        derivDemoToken: demoTokenIn.trim(),
        derivRealToken: realTokenIn.trim(),
        virtualBankrollCapUsd: Number(virtualCapIn) || 0,
        executionMode: execModeIn,
        stakeMode: stakeModeIn,
        stakeUsd: Number(stakeUsdIn) || 1,
        riskPct: Number(riskPctIn) || 2,
        minConfidence: Number(minConfIn) || 68,
        maxConcurrentTrades: Number(maxConcIn) || 3,
        maxTradesPerSymbol: Number(maxPerSymIn) || 1,
        cooldownSeconds: Number(cooldownIn) || 45,
        martingaleEnabled: martEnabledIn,
        martingaleMultiplier: Number(martMultIn) || 2.1,
        martingaleMaxSteps: Number(martStepsIn) || 3,
        martingaleScope: martScopeIn,
        maxSingleStakeUsd: Number(maxSingleStakeIn) || 25,
        dailyStopLossType: slTypeIn,
        dailyStopLossValue: Number(slValIn) || 50,
        dailyTakeProfitType: tpTypeIn,
        dailyTakeProfitValue: Number(tpValIn) || 100,
        trailingProfitLockEnabled: trailLockEnabledIn,
        trailingProfitTriggerUsd: Math.max(1, Number(trailTriggerIn) || 15),
        trailingProfitLockPct: Math.min(Math.max(Number(trailLockPctIn) || 60, 10), 95),
        newsBlackoutEnabled: newsBlackoutEnabledIn,
        newsBlackoutMins: Math.min(Math.max(Number(newsBlackoutMinsIn) || 20, 5), 60),
        calibrationMinWinRate: Math.min(Math.max(Number(calMinWinRateIn) || 60, 45), 85),
        minPayoutPct: Math.min(Math.max(Number(minPayoutIn) || 80, 50), 95),
        allowedTimeframes: allowedTfsIn.length > 0 ? allowedTfsIn : ["1m", "2m", "3m", "5m"],
        tradeMarketScope: tradeScopeIn,
        autoSessionScope: autoSessionScopeIn,
        telegramEnabled: tgEnabledIn,
        telegramBotToken: tgTokenIn.trim(),
        telegramChatId: tgChatIdIn.trim(),
      },
      "All AI & Risk Control settings saved!"
    );
    setSavingSettings(false);
  };

  const handleApplyPreset = async (presetId: string) => {
    if (presetBusy) return;
    setPresetBusy(true);
    try {
      const res = await fetch("/api/binary/presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "apply", presetId }),
      });
      const data = await res.json();
      if (data.success && data.applied) {
        const p: BinaryTradingPreset = data.applied;
        setSelectedPresetId(p.id);
        setExecModeIn(p.executionMode);
        setMinConfIn(p.minConfidence);
        setCalMinWinRateIn(p.calibrationMinWinRate);
        setMinPayoutIn(p.minPayoutPct);
        setAllowedTfsIn(p.allowedTimeframes);
        setTradeScopeIn(p.tradeMarketScope);
        setAutoSessionScopeIn(p.autoSessionScope);
        showToast("success", `Loaded preset: ${p.name} (${p.symbolConfigs.length} pairs)`);
        await fetchStatus(false, p.activeSymbol, p.activeTimeframe, true);
      } else {
        showToast("error", data.error || "Failed to apply preset");
      }
    } catch {
      showToast("error", "Network error applying preset");
    } finally {
      setPresetBusy(false);
    }
  };

  const handleSavePreset = async () => {
    if (presetBusy || !newPresetName.trim()) return;
    setPresetBusy(true);
    try {
      const res = await fetch("/api/binary/presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", name: newPresetName.trim() }),
      });
      const data = await res.json();
      if (data.success && data.preset) {
        setPresets(data.presets || []);
        setSelectedPresetId(data.preset.id);
        setNewPresetName("");
        setShowSavePresetBox(false);
        showToast("success", `Saved preset "${data.preset.name}"`);
      } else {
        showToast("error", data.error || "Failed to save preset");
      }
    } catch {
      showToast("error", "Network error saving preset");
    } finally {
      setPresetBusy(false);
    }
  };

  const handleDeletePreset = async (presetId: string) => {
    if (presetBusy || presetId === "winning_preset_80_100") return;
    setPresetBusy(true);
    try {
      const res = await fetch("/api/binary/presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", presetId }),
      });
      const data = await res.json();
      if (data.success) {
        setPresets(data.presets || []);
        setSelectedPresetId("winning_preset_80_100");
        showToast("success", "Preset deleted");
      } else {
        showToast("error", data.error || "Failed to delete preset");
      }
    } catch {
      showToast("error", "Network error deleting preset");
    } finally {
      setPresetBusy(false);
    }
  };

  const activeOpp = radar.find(
    (r) => r.symbol === config?.activeSymbol && r.timeframe === config?.activeTimeframe
  );
  const latestPrice = candles.length > 0 ? candles[candles.length - 1].close : activeOpp?.price ?? 0;
  const activeOpenOnChart = openContracts.find((c) => c.symbol === config?.activeSymbol);

  const aiStateLabel = !config?.autoTradeEnabled
    ? "STANDBY"
    : aiState === "SCANNING"
    ? `SCANNING ${radar.length} CHARTS`
    : aiState.replace("_", " ");

  return (
    <div className="min-h-screen relative overflow-x-hidden bg-[#07090E] text-slate-100">
      {/* Cyber-AI Neural Grid & Ambient Glow */}
      <div
        className="pointer-events-none fixed inset-0 opacity-25"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(0, 240, 255, 0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(0, 240, 255, 0.06) 1px, transparent 1px)",
          backgroundSize: "42px 42px",
        }}
      />
      <div className="pointer-events-none fixed -top-40 left-1/4 w-[520px] h-[520px] rounded-full bg-[#00F0FF]/10 blur-[140px]" />
      <div className="pointer-events-none fixed -bottom-40 right-1/4 w-[480px] h-[480px] rounded-full bg-[#10B981]/10 blur-[140px]" />

      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl border backdrop-blur-xl shadow-2xl flex items-center gap-2 text-xs font-medium pointer-events-none ${
            toast.type === "success"
              ? "bg-emerald-950/90 border-emerald-500/40 text-emerald-200"
              : "bg-rose-950/90 border-rose-500/40 text-rose-200"
          }`}
        >
          {toast.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-[#EF4444]" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      <main className="relative z-10 p-4 sm:p-6 max-w-[1640px] mx-auto w-full space-y-5">
        {/* AI CORE STATUS HEADER (Standalone with Back Button) */}
        <header className="relative overflow-hidden bg-[#0D111A]/95 border border-[rgba(56,189,248,0.22)] rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-[0_0_50px_rgba(0,240,255,0.08)] flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          {config?.autoTradeEnabled && (
            <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#00F0FF] to-transparent animate-pulse" />
          )}
          <div className="flex items-center gap-3.5">
            <Link
              href="/"
              className="px-3 py-2 rounded-xl bg-[#07090E] border border-cyan-500/25 hover:border-[#00F0FF] text-slate-300 hover:text-[#00F0FF] text-xs font-mono font-semibold flex items-center gap-1.5 transition-all shrink-0"
              title="Back to Trading Journal"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </Link>
            <div className="relative w-11 h-11 rounded-2xl bg-[#07090E] border border-[#00F0FF]/45 flex items-center justify-center shadow-[0_0_25px_rgba(0,240,255,0.25)] shrink-0">
              <Cpu className={`w-5 h-5 text-[#00F0FF] ${config?.autoTradeEnabled ? "animate-pulse" : ""}`} />
              {config?.autoTradeEnabled && (
                <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-[#10B981] animate-ping" />
              )}
              {config?.autoTradeEnabled && (
                <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-[#10B981]" />
              )}
            </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                    BINARY AI NEURAL COMMAND
                  </h1>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold tracking-wider border ${
                      config?.autoTradeEnabled
                        ? "bg-emerald-500/15 border-emerald-500/40 text-[#10B981]"
                        : "bg-slate-800/80 border-white/10 text-slate-400"
                    }`}
                  >
                    {aiStateLabel}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#07090E] border border-cyan-500/20 text-[#00F0FF] flex items-center gap-1">
                    <Wifi className="w-3 h-3" />
                    {wsLatencyMs > 0 ? `${wsLatencyMs}ms` : "WS READY"}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Deriv WebSocket Binary Engine • 6 Short-Expiry Strategies • Market Regime Detection
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* 3-Way Account Switcher */}
              <div className="inline-flex p-1 rounded-xl bg-[#07090E] border border-[rgba(56,189,248,0.14)]">
                {(
                  [
                    { id: "LOCAL", label: "Local Virtual" },
                    { id: "DERIV_DEMO", label: "Deriv Demo (VRTC)" },
                    { id: "DERIV_REAL", label: "Deriv Real (CR)" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => handleSwitchAccount(m.id)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all ${
                      config?.accountMode === m.id
                        ? m.id === "DERIV_REAL"
                          ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                          : "bg-[#00F0FF]/15 text-[#00F0FF] border border-[#00F0FF]/35"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {/* Master Engage Toggle */}
              <button
                onClick={handleToggleBot}
                disabled={loading}
                className={`px-5 py-2 rounded-xl text-xs font-bold tracking-wide transition-all flex items-center gap-2 ${
                  config?.autoTradeEnabled
                    ? "bg-[#10B981] text-slate-950 shadow-[0_0_25px_rgba(16,185,129,0.4)] hover:brightness-110"
                    : "bg-gradient-to-r from-[#00F0FF] to-[#10B981] text-slate-950 shadow-[0_0_20px_rgba(0,240,255,0.25)] hover:brightness-110"
                }`}
              >
                {config?.autoTradeEnabled ? (
                  <>
                    <Pause className="w-4 h-4 fill-current" />
                    DISENGAGE AI BOT
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    ENGAGE AI BOT
                  </>
                )}
              </button>

              <button
                onClick={() => fetchStatus(false)}
                className="p-2 rounded-xl bg-[#07090E] border border-[rgba(56,189,248,0.18)] text-cyan-300 hover:bg-cyan-500/10"
                title="Scan Now"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
              </button>
            </div>
          </header>

          {/* 4 KPI CARDS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-4">
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                <span className="flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-[#00F0FF]" />
                  Active Bankroll ({config?.accountMode.replace("_", " ")})
                </span>
                {config?.accountMode === "LOCAL" && (
                  <button
                    onClick={() => setEditingLocalBal(!editingLocalBal)}
                    className="text-[10px] text-cyan-400 hover:underline flex items-center gap-1"
                  >
                    <RotateCcw className="w-2.5 h-2.5" /> Set / Reset
                  </button>
                )}
              </div>
              <div className="text-2xl font-mono tabular-nums font-bold text-white">
                ${(metrics?.balance ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              {editingLocalBal && config?.accountMode === "LOCAL" ? (
                <div className="flex items-center gap-1.5 mt-2">
                  <NumericInput
                    min={1}
                    max={1000000}
                    value={localInitBalIn}
                    onChangeValue={setLocalInitBalIn}
                    className="w-24 bg-[#07090E] border border-cyan-500/40 rounded-lg px-2 py-1 text-xs font-mono text-white"
                    placeholder="100"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch("/api/binary/trade", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "reset_local", startingBalance: localInitBalIn }),
                      });
                      setEditingLocalBal(false);
                      showToast("success", `Local Virtual Balance set to $${localInitBalIn.toFixed(2)}`);
                      await fetchStatus(true);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#00F0FF] text-slate-950 text-[11px] font-bold"
                  >
                    Apply
                  </button>
                </div>
              ) : (
                <div className="text-[11px] font-mono text-slate-400 mt-1">
                  {config?.accountMode === "DERIV_DEMO" && config.virtualBankrollCapUsd > 0
                    ? `Virtual Cap Active (Raw: $${rawDerivBalance.toFixed(2)})`
                    : `Open Exposure: $${(metrics?.openExposureUsd ?? 0).toFixed(2)}`}
                </div>
              )}
            </div>

            <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-4">
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                <span className="flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-[#10B981]" />
                  AI Win Rate
                </span>
                <span className="font-mono">{metrics?.wins ?? 0}W / {metrics?.losses ?? 0}L</span>
              </div>
              <div className="text-2xl font-mono tabular-nums font-bold text-[#10B981]">
                {(metrics?.winRatePct ?? 0).toFixed(1)}%
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-1">
                Settled Contracts: {metrics?.totalTrades ?? 0}
              </div>
            </div>

            <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-4">
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                <span>Today&apos;s Net PnL</span>
                <span className="font-mono text-[10px]">UTC DAY</span>
              </div>
              <div
                className={`text-2xl font-mono tabular-nums font-bold ${
                  (metrics?.todayNetPnl ?? 0) >= 0 ? "text-[#10B981]" : "text-[#EF4444]"
                }`}
              >
                {(metrics?.todayNetPnl ?? 0) >= 0 ? "+" : ""}${(metrics?.todayNetPnl ?? 0).toFixed(2)}
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-1">
                All-Time: {(metrics?.totalNetPnl ?? 0) >= 0 ? "+" : ""}${(metrics?.totalNetPnl ?? 0).toFixed(2)}
              </div>
            </div>

            <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-4">
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                <span>Scanner &amp; Risk Mode</span>
                <span className="font-mono text-[#00F0FF]">{config?.executionMode === "OR_MODE" ? "OR MODE" : "CONFLUENCE"}</span>
              </div>
              <div className="text-lg font-mono font-bold text-white">
                {config?.symbolConfigs.length ?? 0} Markets · {radar.length} Charts
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-1">
                Martingale: {config?.martingaleEnabled ? `ON (${config.martingaleMultiplier}x)` : "OFF"} • Min {config?.minConfidence ?? 68}%
              </div>
            </div>
          </div>

          {/* NAVIGATION TABS */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {(
              [
                { id: "radar", label: "AI Radar & Charts", icon: Radar },
                { id: "matrix", label: "Market Matrix & Grades", icon: Cpu },
                { id: "analytics", label: "Strategy Analytics", icon: Award },
                { id: "backtest", label: "Backtest Lab", icon: FlaskConical },
                { id: "settings", label: "Settings & Risk Control", icon: Settings },
                { id: "history", label: `Trade History (${closedTrades.length})`, icon: History },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border whitespace-nowrap transition-all ${
                    activeTab === t.id
                      ? "bg-[#00F0FF]/15 border-[#00F0FF]/40 text-[#00F0FF] shadow-[0_0_15px_rgba(0,240,255,0.12)]"
                      : "bg-[#0D111A] border-[rgba(56,189,248,0.1)] text-slate-400 hover:text-white"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* TAB 1: AI RADAR & CHARTS */}
          {activeTab === "radar" && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                {/* Left: Chart + Open Contracts */}
                <div className="xl:col-span-8 space-y-4">
                  <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-4 space-y-3">
                    {/* Quick Market Chips (single-line scrollable so 100 markets never push the chart down) */}
                    <div className="flex items-center gap-1.5 pb-2 border-b border-white/5 overflow-x-auto">
                      {(config?.symbolConfigs || []).map((sc) => {
                        const isFocused = sc.symbol === config?.activeSymbol;
                        return (
                          <div
                            key={sc.symbol}
                            className={`shrink-0 inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition-all ${
                              isFocused
                                ? "bg-[#00F0FF]/15 border-[#00F0FF]/45 text-[#00F0FF]"
                                : "bg-[#07090E] border-white/10 text-slate-300 hover:border-cyan-500/30"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleFocusChart(sc.symbol, config?.activeTimeframe || "1m")}
                            >
                              {sc.symbol}
                            </button>
                            {(config?.symbolConfigs.length || 0) > 1 && (
                              <button
                                type="button"
                                onClick={() => handleQuickRemoveMarket(sc.symbol)}
                                className="text-slate-500 hover:text-[#EF4444] px-0.5"
                                title={`Remove ${sc.symbol}`}
                              >
                                ×
                              </button>
                            )}
                          </div>
                        );
                      })}

                      <button
                        type="button"
                        onClick={() => setPickerOpen(true)}
                        className="shrink-0 ml-auto px-2.5 py-1 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-[11px] font-semibold text-[#00F0FF] flex items-center gap-1"
                      >
                        <Sliders className="w-3 h-3" />
                        Matrix ({config?.symbolConfigs.length ?? 0}/100)
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <div className="flex items-center gap-1 bg-[#07090E] border border-white/10 rounded-xl p-1">
                          {(["1m", "2m", "3m", "5m", "15m", "1h"] as const).map((tf) => (
                            <button
                              key={tf}
                              onClick={() => handleFocusChart(config?.activeSymbol || "R_100", tf)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold ${
                                config?.activeTimeframe === tf
                                  ? "bg-[#00F0FF] text-slate-950"
                                  : "text-slate-400 hover:text-white"
                              }`}
                            >
                              {tf}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        {activeOpp && (
                          <span className="px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold bg-[#07090E] border border-cyan-500/20 text-cyan-300">
                            REGIME: {activeOpp.regime.replace("_", " ")}
                          </span>
                        )}
                        <span className="text-lg font-mono tabular-nums font-bold text-[#00F0FF]">
                          {latestPrice > 0 ? latestPrice.toFixed(4) : "—"}
                        </span>
                        <button
                          type="button"
                          onClick={handleRefreshChart}
                          disabled={refreshingChart}
                          title="Refresh chart candles & reset price scale"
                          className="p-1.5 rounded-lg bg-[#07090E] border border-white/10 hover:border-cyan-500/40 text-slate-300 hover:text-[#00F0FF] transition-all disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${refreshingChart ? "animate-spin" : ""}`} />
                        </button>
                      </div>
                    </div>

                    {/* Clear Live Signal Banner */}
                    {activeOpp && (
                      <div
                        className={`px-3.5 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                          activeOpp.direction === "CALL"
                            ? "bg-emerald-500/10 border-emerald-500/35"
                            : activeOpp.direction === "PUT"
                            ? "bg-rose-500/10 border-rose-500/35"
                            : "bg-[#07090E] border-white/10"
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`px-2.5 py-0.5 rounded-md font-mono font-extrabold text-[11px] ${
                              activeOpp.direction === "CALL"
                                ? "bg-[#10B981] text-slate-950"
                                : activeOpp.direction === "PUT"
                                ? "bg-[#EF4444] text-white"
                                : "bg-slate-800 text-slate-300"
                            }`}
                          >
                            {activeOpp.direction === "CALL"
                              ? "SIGNAL: CALL ↑"
                              : activeOpp.direction === "PUT"
                              ? "SIGNAL: PUT ↓"
                              : "SCANNING"}
                          </span>
                          <span className="font-mono font-bold text-white">
                            {activeOpp.confidence}% Conf
                          </span>
                          <span className="text-slate-300 truncate max-w-md">
                            {activeOpp.reasons[0]}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-cyan-300">
                          Expiry: {activeOpp.recommendedExpiryMinutes}m · {activeOpp.strategyUsed}
                        </span>
                      </div>
                    )}

                    <BinaryLiveChart
                      candles={candles}
                      symbol={config?.activeSymbol || "R_100"}
                      timeframe={config?.activeTimeframe || "1m"}
                      entrySpot={activeOpenOnChart?.entrySpot}
                      direction={activeOpenOnChart?.direction}
                      signalDirection={activeOpp?.direction}
                      resetTrigger={chartResetTrigger}
                    />
                  </div>

                  {/* Live Running Trades / Active Open Contracts (Always visible) */}
                  <div className="bg-[#0D111A] border border-cyan-500/25 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-bold text-white flex items-center gap-2">
                        <Clock
                          className={`w-4 h-4 text-[#00F0FF] ${
                            openContracts.length > 0 ? "animate-pulse" : ""
                          }`}
                        />
                        LIVE RUNNING TRADES ({openContracts.length})
                      </div>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                          openContracts.length > 0
                            ? "bg-emerald-500/15 border-emerald-500/35 text-[#10B981]"
                            : "bg-slate-800/70 border-white/10 text-slate-400"
                        }`}
                      >
                        {openContracts.length > 0 ? `${openContracts.length} ACTIVE` : "0 RUNNING"}
                      </span>
                    </div>

                    {openContracts.length === 0 ? (
                      <div className="py-4 text-center text-xs text-slate-500 border border-dashed border-white/10 rounded-xl bg-[#07090E]/60">
                        No live running trades right now — active trades will appear here with real-time countdown &amp; ITM/OTM status.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {openContracts.map((c) => {
                          const spot =
                            c.symbol === config?.activeSymbol && latestPrice > 0
                              ? latestPrice
                              : c.currentSpot;
                          const inMoney =
                            (c.direction === "CALL" && spot > c.entrySpot) ||
                            (c.direction === "PUT" && spot < c.entrySpot);
                          return (
                            <div
                              key={c.id}
                              className={`p-3 rounded-xl border ${
                                inMoney
                                  ? "bg-emerald-950/25 border-emerald-500/35"
                                  : "bg-rose-950/25 border-rose-500/35"
                              }`}
                            >
                              <div className="flex items-center justify-between mb-1.5">
                                <div className="flex items-center gap-2 font-mono text-xs">
                                  <span
                                    className={`px-2 py-0.5 rounded font-bold ${
                                      c.direction === "CALL"
                                        ? "bg-emerald-500/20 text-[#10B981]"
                                        : "bg-rose-500/20 text-[#EF4444]"
                                    }`}
                                  >
                                    {c.direction}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveTab("radar");
                                      void handleFocusChart(c.symbol, (c.timeframe as BinaryTimeframe) || "1m");
                                      window.scrollTo({ top: 0, behavior: "smooth" });
                                    }}
                                    className="font-bold text-white hover:text-[#00F0FF] underline underline-offset-2 decoration-cyan-500/40 cursor-pointer"
                                    title={`Open ${c.symbol} chart`}
                                  >
                                    {c.symbol}
                                  </button>
                                  <span className="text-slate-400">{c.durationMinutes}m</span>
                                </div>
                                <span className="font-mono tabular-nums text-sm font-bold text-[#00F0FF]">
                                  {formatCountdown(c.expiryTime, nowMs)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                                <span>Entry: {c.entrySpot.toFixed(4)}</span>
                                <span>Spot: {spot.toFixed(4)}</span>
                                <span className={inMoney ? "text-[#10B981] font-bold" : "text-[#EF4444] font-bold"}>
                                  {inMoney ? "ITM" : "OTM"} (${c.stakeUsd.toFixed(2)})
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: 1-Click Market Explorer & Manual Execution */}
                <div className="xl:col-span-4 space-y-4">
                  {/* 1-Click Live Market Explorer & Auto-Calibrator */}
                  <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[#00F0FF] flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4" />
                        Market Explorer
                      </h3>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-mono text-slate-400">
                          {config?.symbolConfigs.length ?? 0}/150
                        </span>
                        <button
                          type="button"
                          onClick={handleSyncAndCalibrateAll}
                          disabled={bulkAdding}
                          title={`Add all Rise/Fall Deriv markets & keep only ${calMinWinRateIn}%+ win-rate setups`}
                          className="px-2 py-1 rounded-lg text-[10px] font-bold bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[#10B981] disabled:opacity-40 transition-all flex items-center gap-1"
                        >
                          {bulkAdding ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          Scan All ({calMinWinRateIn}%+)
                        </button>
                        {(config?.symbolConfigs.length ?? 0) > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!config) return;
                              const kept =
                                config.symbolConfigs.find((s) => s.symbol === config.activeSymbol) ||
                                config.symbolConfigs[0];
                              if (kept) {
                                void patchConfig(
                                  { symbolConfigs: [kept], activeSymbol: kept.symbol },
                                  `Cleared extra markets (kept ${kept.symbol})`
                                );
                              }
                            }}
                            title="Keep only the current chart market"
                            className="px-2 py-1 rounded-lg text-[10px] font-bold bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 transition-all"
                          >
                            Clear
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleBulkAddMarkets(filteredExplorerSymbols)}
                          disabled={bulkAdding || (config?.symbolConfigs.length ?? 0) >= 150}
                          title="Add up to 20 filtered markets & auto-calibrate winning strategies"
                          className="px-2 py-1 rounded-lg text-[10px] font-bold bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[#00F0FF] disabled:opacity-40 transition-all flex items-center gap-1"
                        >
                          {bulkAdding ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Plus className="w-3 h-3" />
                          )}
                          +20
                        </button>
                      </div>
                    </div>

                    {/* Trading Presets Bar (1-click Winning Preset & Custom Presets) */}
                    <div className="bg-[#07090E] border border-emerald-500/25 rounded-xl p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1">
                          <Bookmark className="w-3 h-3" />
                          Trading Presets
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={presetBusy}
                            onClick={() => void handleApplyPreset("winning_preset_80_100")}
                            className="px-2 py-0.5 rounded bg-gradient-to-r from-emerald-500/25 to-cyan-500/20 border border-emerald-400/40 text-emerald-300 hover:text-white text-[10px] font-bold flex items-center gap-1 transition-all disabled:opacity-50"
                            title="Load 14 live-verified 80-100% setups across Synthetics, OTC, Crypto & 15m Forex"
                          >
                            <Sparkles className="w-2.5 h-2.5" />
                            Winning Preset (80–100%)
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowSavePresetBox((v) => !v)}
                            className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300 hover:text-white text-[10px] font-semibold flex items-center gap-1"
                          >
                            <Save className="w-2.5 h-2.5" />
                            Save
                          </button>
                        </div>
                      </div>

                      {presets.length > 0 && (
                        <div className="flex items-center gap-1.5">
                          <select
                            value={selectedPresetId}
                            onChange={(e) => setSelectedPresetId(e.target.value)}
                            className="flex-1 bg-[#0D111A] border border-white/10 rounded-lg px-2 py-1 text-[11px] text-white outline-none"
                          >
                            {presets.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.symbolConfigs.length} pairs)
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={presetBusy}
                            onClick={() => void handleApplyPreset(selectedPresetId)}
                            className="px-2.5 py-1 rounded-lg bg-[#00F0FF]/15 border border-[#00F0FF]/35 text-[#00F0FF] hover:bg-[#00F0FF]/25 text-[10px] font-bold disabled:opacity-50"
                          >
                            Load
                          </button>
                          {selectedPresetId !== "winning_preset_80_100" && (
                            <button
                              type="button"
                              disabled={presetBusy}
                              onClick={() => void handleDeletePreset(selectedPresetId)}
                              className="p-1 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-400 hover:bg-rose-500/20 disabled:opacity-50"
                              title="Delete selected custom preset"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}

                      {showSavePresetBox && (
                        <div className="flex items-center gap-1.5 pt-1">
                          <input
                            type="text"
                            value={newPresetName}
                            onChange={(e) => setNewPresetName(e.target.value)}
                            placeholder="Preset name (e.g. London Forex 15m)"
                            className="flex-1 bg-[#0D111A] border border-white/15 rounded-lg px-2.5 py-1 text-[11px] text-white placeholder-slate-500 outline-none focus:border-[#00F0FF]"
                          />
                          <button
                            type="button"
                            disabled={presetBusy || !newPresetName.trim()}
                            onClick={() => void handleSavePreset()}
                            className="px-2.5 py-1 rounded-lg bg-emerald-500 text-black text-[10px] font-bold hover:bg-emerald-400 disabled:opacity-50"
                          >
                            Save
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Scanner Filter Bar: Min Win % & Allowed Timeframes (persisted to Settings) */}
                    <div className="bg-[#07090E] border border-white/10 rounded-xl p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Min Win % Filter
                        </span>
                        <div className="flex items-center gap-1">
                          {[55, 60, 65, 70, 75].map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => {
                                setCalMinWinRateIn(pct);
                                void patchConfig(
                                  { calibrationMinWinRate: pct },
                                  `Min Win Rate set to ${pct}%`
                                );
                              }}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold transition-all ${
                                calMinWinRateIn === pct
                                  ? "bg-[#00F0FF]/20 text-[#00F0FF] border border-[#00F0FF]/40"
                                  : "bg-[#0D111A] text-slate-400 border border-white/5 hover:text-white"
                              }`}
                            >
                              {pct}%
                            </button>
                          ))}
                          <NumericInput
                            min={45}
                            max={85}
                            allowDecimal={false}
                            value={calMinWinRateIn}
                            onChangeValue={(v) => {
                              const clamped = Math.min(Math.max(Math.round(v || 60), 45), 85);
                              setCalMinWinRateIn(clamped);
                              void patchConfig(
                                { calibrationMinWinRate: clamped },
                                `Min Win Rate set to ${clamped}%`
                              );
                            }}
                            className="w-11 bg-[#0D111A] border border-white/15 rounded px-1.5 py-0.5 text-[10px] font-mono text-white text-center"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Trade Timeframes
                        </span>
                        <div className="flex flex-wrap items-center gap-1 justify-end">
                          {(["1m", "2m", "3m", "5m", "15m", "1h"] as BinaryTimeframe[]).map((tf) => {
                            const active = allowedTfsIn.includes(tf);
                            return (
                              <button
                                key={tf}
                                type="button"
                                onClick={() => {
                                  const next = active
                                    ? allowedTfsIn.filter((t) => t !== tf)
                                    : [...allowedTfsIn, tf];
                                  if (next.length === 0) {
                                    showToast("error", "Keep at least 1 trading timeframe");
                                    return;
                                  }
                                  setAllowedTfsIn(next);
                                  void patchConfig(
                                    { allowedTimeframes: next },
                                    `Trading Timeframes: ${next.join(", ")}`
                                  );
                                }}
                                className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold transition-all ${
                                  active
                                    ? "bg-emerald-500/20 text-[#10B981] border border-emerald-500/40"
                                    : "bg-[#0D111A] text-slate-500 border border-white/5 hover:text-white"
                                }`}
                              >
                                {tf}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Trade Markets
                        </span>
                        <div className="flex flex-wrap items-center gap-1 justify-end">
                          {(
                            [
                              { id: "ALL", label: "All" },
                              { id: "FOREX", label: "Forex" },
                              { id: "OTC", label: "OTC / Synth" },
                              { id: "CRYPTO", label: "Crypto" },
                              { id: "COMMODITIES", label: "Metals" },
                            ] as const
                          ).map((sc) => (
                            <button
                              key={sc.id}
                              type="button"
                              onClick={() => {
                                setTradeScopeIn(sc.id);
                                if (sc.id === "FOREX") setMarketCategory("Forex");
                                else if (sc.id === "OTC") setMarketCategory("Synthetic");
                                else if (sc.id === "CRYPTO") setMarketCategory("Crypto");
                                else if (sc.id === "COMMODITIES") setMarketCategory("Commodities");
                                else setMarketCategory("All");
                                // Forex requires 15m+ minimum expiry on Deriv; auto-enable 15m if needed
                                const nextTfs =
                                  (sc.id === "FOREX" || sc.id === "COMMODITIES") &&
                                  !allowedTfsIn.includes("15m") &&
                                  !allowedTfsIn.includes("1h")
                                    ? ([...allowedTfsIn, "15m"] as BinaryTimeframe[])
                                    : allowedTfsIn;
                                if (nextTfs !== allowedTfsIn) setAllowedTfsIn(nextTfs);
                                void patchConfig(
                                  { tradeMarketScope: sc.id, allowedTimeframes: nextTfs },
                                  `Trading Scope: ${sc.label} markets${nextTfs !== allowedTfsIn ? " (15m auto-enabled)" : ""}`
                                );
                              }}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
                                tradeScopeIn === sc.id
                                  ? "bg-[#00F0FF]/20 text-[#00F0FF] border border-[#00F0FF]/45"
                                  : "bg-[#0D111A] text-slate-400 border border-white/5 hover:text-white"
                              }`}
                            >
                              {sc.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Search & Category Filters */}
                    <div className="space-y-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={marketSearch}
                          onChange={(e) => setMarketSearch(e.target.value)}
                          placeholder="Search Deriv markets (R_100, EURUSD, Gold...)"
                          className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#07090E] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/40"
                        />
                        {marketSearch && (
                          <button
                            type="button"
                            onClick={() => setMarketSearch("")}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {(["All", "Active", "Synthetic", "Forex", "Commodities", "Crypto"] as const).map(
                          (cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setMarketCategory(cat)}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-all ${
                                marketCategory === cat
                                  ? "bg-cyan-500/20 text-[#00F0FF] border border-cyan-500/40"
                                  : "bg-[#07090E] text-slate-400 border border-white/5 hover:text-white"
                              }`}
                            >
                              {cat === "Active"
                                ? `Active (${config?.symbolConfigs.length ?? 0})`
                                : cat}
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    {/* Scrollable Market List with 1-Click Add / Auto-Calibrate */}
                    <div className="space-y-1.5 max-h-[270px] overflow-y-auto pr-1">
                      {filteredExplorerSymbols.length === 0 ? (
                        <div className="text-center py-6 text-xs text-slate-500">
                          No markets match &ldquo;{marketSearch}&rdquo;
                        </div>
                      ) : (
                        filteredExplorerSymbols.map((symObj) => {
                          const activeCfg = config?.symbolConfigs.find(
                            (s) => s.symbol === symObj.symbol
                          );
                          const isAdded = Boolean(activeCfg);
                          const isFocused = config?.activeSymbol === symObj.symbol;
                          const isCalibrating = calibratingSyms.includes(symObj.symbol);

                          return (
                            <div
                              key={symObj.symbol}
                              className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border transition-all ${
                                isFocused
                                  ? "bg-cyan-500/10 border-[#00F0FF]/45"
                                  : isAdded
                                  ? "bg-emerald-500/[0.04] border-emerald-500/20 hover:border-emerald-500/40"
                                  : "bg-[#07090E] border-white/5 hover:border-cyan-500/25"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  isAdded
                                    ? handleFocusChart(
                                        symObj.symbol,
                                        config?.activeTimeframe || "1m"
                                      )
                                    : handleQuickAddMarket(symObj.symbol)
                                }
                                className="flex-1 min-w-0 text-left"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono text-xs font-bold text-white truncate">
                                    {symObj.symbol}
                                  </span>
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800/80 text-slate-400 font-mono">
                                    {symObj.category}
                                  </span>
                                </div>
                                <div className="text-[10px] text-slate-400 truncate">
                                  {symObj.label}
                                </div>
                              </button>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {isCalibrating ? (
                                  <span className="px-2 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-[10px] font-mono text-[#00F0FF] flex items-center gap-1">
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    Calibrating
                                  </span>
                                ) : isAdded ? (
                                  <>
                                    <span
                                      title="Active & calibrated strategies"
                                      className="px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono font-bold text-[#10B981] flex items-center gap-1"
                                    >
                                      <Check className="w-3 h-3" />
                                      {activeCfg?.enabledStrategies.length ?? 0} strats
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleQuickRemoveMarket(symObj.symbol)}
                                      title={`Remove ${symObj.symbol}`}
                                      className="p-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 border border-rose-500/20 text-rose-400 transition-all"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleQuickAddMarket(symObj.symbol)}
                                    className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[10px] font-bold text-[#00F0FF] transition-all flex items-center gap-1"
                                  >
                                    <Plus className="w-3 h-3" />
                                    Add
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Quick Manual Binary Order */}
                  <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-300">MANUAL BINARY ORDER</span>
                      <span className="font-mono text-[#10B981]">
                        ~{activeOpp?.payoutPct ?? 90}% PAYOUT
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-1">Stake ($0.35+)</label>
                        <NumericInput
                          min={0.35}
                          value={manualStake}
                          onChangeValue={setManualStake}
                          className="w-full bg-[#07090E] border border-white/15 rounded-xl px-3 py-2 text-xs font-mono font-bold text-white"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-1">Duration (Min)</label>
                        <select
                          value={manualDurationMin}
                          onChange={(e) => setManualDurationMin(Number(e.target.value))}
                          className="w-full bg-[#07090E] border border-white/15 rounded-xl px-3 py-2 text-xs font-mono font-bold text-white"
                        >
                          <option value={1}>1 Min</option>
                          <option value={2}>2 Min</option>
                          <option value={3}>3 Min</option>
                          <option value={5}>5 Min</option>
                          <option value={15}>15 Min</option>
                          <option value={60}>60 Min</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        onClick={() => handleManualTrade("CALL")}
                        disabled={placingSide !== null}
                        className="py-3 rounded-xl bg-[#10B981] hover:brightness-110 text-slate-950 font-bold text-xs flex items-center justify-center gap-1 shadow-[0_0_20px_rgba(16,185,129,0.25)] disabled:opacity-50"
                      >
                        <ArrowUpRight className="w-4 h-4 stroke-[2.5]" />
                        CALL / RISE
                      </button>
                      <button
                        onClick={() => handleManualTrade("PUT")}
                        disabled={placingSide !== null}
                        className="py-3 rounded-xl bg-[#EF4444] hover:brightness-110 text-white font-bold text-xs flex items-center justify-center gap-1 shadow-[0_0_20px_rgba(239,68,68,0.25)] disabled:opacity-50"
                      >
                        <ArrowDownRight className="w-4 h-4 stroke-[2.5]" />
                        PUT / FALL
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* AI OPPORTUNITY MATRIX (Moved below Chart & Market Explorer) */}
              <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#00F0FF] flex items-center gap-1.5">
                    <Radar className="w-4 h-4" />
                    AI Opportunity Matrix
                  </h3>
                  <span className="text-[10px] font-mono text-slate-400">
                    {radar.length} LIVE CHARTS
                  </span>
                </div>

                {radar.length === 0 ? (
                  <div className="text-center py-4 text-xs text-slate-500">
                    Scanning active markets for setups...
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 max-h-[280px] overflow-y-auto pr-1">
                    {radar.map((opp) => (
                      <div
                        key={opp.key}
                        onClick={() => handleFocusChart(opp.symbol, opp.timeframe)}
                        className={`p-2.5 rounded-xl border cursor-pointer transition-all ${
                          opp.symbol === config?.activeSymbol &&
                          opp.timeframe === config?.activeTimeframe
                            ? "bg-cyan-500/10 border-[#00F0FF]/45"
                            : "bg-[#07090E] border-white/5 hover:border-cyan-500/25"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono text-xs font-bold text-white truncate">
                              {opp.symbol}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-300">
                              {opp.timeframe}
                            </span>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 ${
                              opp.direction === "CALL"
                                ? "bg-emerald-500/20 text-[#10B981]"
                                : opp.direction === "PUT"
                                ? "bg-rose-500/20 text-[#EF4444]"
                                : "bg-slate-800 text-slate-400"
                            }`}
                          >
                            {opp.direction} {opp.confidence}%
                          </span>
                        </div>
                        <div className="mt-1 text-[10px] font-mono text-slate-400 truncate">
                          {opp.regime.replace("_", " ")}
                        </div>
                        <div className="mt-1.5 h-1 w-full bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all ${
                              opp.direction === "CALL"
                                ? "bg-[#10B981]"
                                : opp.direction === "PUT"
                                ? "bg-[#EF4444]"
                                : "bg-cyan-500/40"
                            }`}
                            style={{ width: `${opp.confidence}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* LIVE AI DECISION STREAM ("Neural Thought Feed") */}
              <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#00F0FF] flex items-center gap-2">
                    <Terminal className="w-4 h-4" />
                    Neural Thought Feed (Live AI Decision Stream)
                  </h3>
                  <button
                    onClick={() =>
                      fetch("/api/binary/trade", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "clear_logs" }),
                      }).then(() => fetchStatus(true))
                    }
                    className="text-[11px] text-slate-400 hover:text-white"
                  >
                    Clear Feed
                  </button>
                </div>
                <div className="bg-[#07090E] border border-white/5 rounded-xl p-3 max-h-52 overflow-y-auto space-y-1.5 font-mono text-[11px]">
                  {activityLog.length === 0 ? (
                    <div className="text-slate-500">
                      [{new Date().toLocaleTimeString()}] Neural engine standing by. Engage AI Bot or run a scan.
                    </div>
                  ) : (
                    activityLog.map((entry) => (
                      <div key={entry.id} className="flex items-start gap-2.5">
                        <span className="text-slate-500 shrink-0">
                          [{new Date(entry.timestamp).toLocaleTimeString()}]
                        </span>
                        <span
                          className={`shrink-0 font-bold ${
                            entry.level === "AI"
                              ? "text-[#00F0FF]"
                              : entry.level === "TRADE"
                              ? "text-[#10B981]"
                              : entry.level === "WARN"
                              ? "text-amber-400"
                              : entry.level === "ERROR"
                              ? "text-[#EF4444]"
                              : "text-slate-400"
                          }`}
                        >
                          [{entry.level}]
                        </span>
                        <span className="text-slate-200">{entry.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 1.5: DATABASE MARKET MATRIX & GRADES */}
          {activeTab === "matrix" && config && (
            <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-5">
              <BinaryMarketMatrixStats
                symbolConfigs={config.symbolConfigs}
                onApplied={async () => {
                  await fetchStatus(true);
                }}
              />
            </div>
          )}

          {/* TAB 2: STRATEGY ANALYTICS */}
          {activeTab === "analytics" && config && (
            <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-5">
              <BinaryStrategyAnalytics
                analytics={strategyAnalytics}
                disabledStrategies={config.disabledStrategies}
                onToggleStrategy={async (sid) => {
                  const exists = config.disabledStrategies.includes(sid);
                  const next = exists
                    ? config.disabledStrategies.filter((s) => s !== sid)
                    : [...config.disabledStrategies, sid];
                  await patchConfig({ disabledStrategies: next }, `${sid} ${exists ? "enabled" : "disabled"}`);
                }}
                autoPruneEnabled={config.autoPruneEnabled}
                autoPruneMinWinRate={config.autoPruneMinWinRate}
                autoPruneWindow={config.autoPruneWindow}
                onUpdateAutoPrune={async (patch) => {
                  await patchConfig(patch, "Auto-Prune rule updated");
                }}
              />
            </div>
          )}

          {/* TAB 3: BACKTEST LAB */}
          {activeTab === "backtest" && (
            <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-5">
              <BinaryBacktestLab
                symbols={symbols}
                defaultSymbol={config?.activeSymbol || "R_100"}
              />
            </div>
          )}

          {/* TAB 4: SETTINGS & RISK CONTROL */}
          {activeTab === "settings" && (
            <form
              onSubmit={handleSaveSettings}
              className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-5 space-y-6"
            >
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Dual Deriv Credentials */}
                <div className="bg-[#07090E] border border-cyan-500/15 rounded-2xl p-4 space-y-4">
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-[#00F0FF]" />
                    Dual Deriv Account Credentials (Demo VRTC &amp; Real CR)
                  </h4>

                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Deriv App ID</label>
                    <input
                      type="text"
                      value={appIdIn}
                      onChange={(e) => setAppIdIn(e.target.value)}
                      className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-3 py-2 text-xs font-mono text-white"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      If using a <code className="text-cyan-400">pat_...</code> token from API Management, register a free App ID at <span className="text-slate-300">developers.deriv.com</span> (Dashboard → Create App → PAT).
                    </p>
                  </div>

                  {/* Demo Token */}
                  <div className="p-3 rounded-xl bg-[#0D111A] border border-white/10 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#00F0FF]">Deriv Demo Token (VRTC)</span>
                      {config?.derivDemoAccountInfo && (
                        <span className="text-[11px] font-mono text-[#10B981]">
                          {config.derivDemoAccountInfo.loginid} • ${config.derivDemoAccountInfo.balance.toFixed(2)}
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={demoTokenIn}
                        onChange={(e) => setDemoTokenIn(e.target.value)}
                        placeholder="Paste VRTC Demo API Token"
                        className="flex-1 bg-[#07090E] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                      />
                      <button
                        type="button"
                        onClick={() => handleTestAccount("demo")}
                        disabled={testingAccount === "demo"}
                        className="px-3 py-2 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-xs font-bold text-[#00F0FF]"
                      >
                        {testingAccount === "demo" ? "..." : "Connect"}
                      </button>
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">
                        Simulated Virtual Bankroll Cap for Demo ($ — 0 = full balance)
                      </label>
                      <NumericInput
                        min={0}
                        value={virtualCapIn}
                        onChangeValue={setVirtualCapIn}
                        className="w-full bg-[#07090E] border border-white/15 rounded-xl px-3 py-1.5 text-xs font-mono text-white"
                      />
                    </div>
                  </div>

                  {/* Local Virtual Initial Balance */}
                  <div className="p-3 rounded-xl bg-[#0D111A] border border-cyan-500/20 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white">Local Virtual Account Initial Balance ($)</span>
                      <span className="text-[11px] font-mono text-slate-400">Default: $100</span>
                    </div>
                    <div className="flex gap-2">
                      <NumericInput
                        min={1}
                        max={1000000}
                        value={localInitBalIn}
                        onChangeValue={setLocalInitBalIn}
                        className="flex-1 bg-[#07090E] border border-white/15 rounded-xl px-3 py-2 text-xs font-mono text-white"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch("/api/binary/trade", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "reset_local", startingBalance: localInitBalIn }),
                          });
                          showToast("success", `Local Virtual Balance reset to $${localInitBalIn.toFixed(2)}`);
                          await fetchStatus(true);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-xs font-bold text-[#00F0FF]"
                      >
                        Set / Reset
                      </button>
                    </div>
                    <div className="flex gap-1.5">
                      {[10, 25, 50, 100, 500].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setLocalInitBalIn(amt)}
                          className={`flex-1 py-1 rounded-lg text-[10px] font-mono font-bold border ${
                            localInitBalIn === amt
                              ? "bg-[#00F0FF]/20 border-[#00F0FF]/40 text-[#00F0FF]"
                              : "bg-[#07090E] border-white/10 text-slate-400"
                          }`}
                        >
                          ${amt}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Real Token */}
                  <div className="p-3 rounded-xl bg-[#0D111A] border border-rose-500/20 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-rose-400">Deriv Real Token (CR)</span>
                      {config?.derivRealAccountInfo && (
                        <span className="text-[11px] font-mono text-rose-300">
                          {config.derivRealAccountInfo.loginid} • ${config.derivRealAccountInfo.balance.toFixed(2)}
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={realTokenIn}
                        onChange={(e) => setRealTokenIn(e.target.value)}
                        placeholder="Paste CR Real API Token"
                        className="flex-1 bg-[#07090E] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                      />
                      <button
                        type="button"
                        onClick={() => handleTestAccount("real")}
                        disabled={testingAccount === "real"}
                        className="px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs font-bold text-rose-300"
                      >
                        {testingAccount === "real" ? "..." : "Connect"}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Risk, Part-Trade & Martingale Engine */}
                <div className="bg-[#07090E] border border-cyan-500/15 rounded-2xl p-4 space-y-4">
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#10B981]" />
                    Position Sizing, Part-Trade &amp; Martingale Engine
                  </h4>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="text-slate-400 block mb-1">Execution Mode</label>
                      <select
                        value={execModeIn}
                        onChange={(e) => setExecModeIn(e.target.value as BinaryExecutionMode)}
                        className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-3 py-2 text-white"
                      >
                        <option value="OR_MODE">High-Frequency OR Mode</option>
                        <option value="CONFLUENCE_MODE">AI Confluence Mode (2+ / High Conf)</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Min AI Confidence (%)</label>
                      <NumericInput
                        min={50}
                        max={98}
                        allowDecimal={false}
                        value={minConfIn}
                        onChangeValue={setMinConfIn}
                        className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-3 py-2 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Position Sizing</label>
                      <select
                        value={stakeModeIn}
                        onChange={(e) => setStakeModeIn(e.target.value as "FIXED" | "RISK_PCT")}
                        className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-3 py-2 text-white"
                      >
                        <option value="FIXED">Fixed Stake ($)</option>
                        <option value="RISK_PCT">Risk % of Bankroll</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">
                        {stakeModeIn === "FIXED" ? "Base Stake ($0.35+)" : "Risk Per Trade (%)"}
                      </label>
                      <NumericInput
                        min={stakeModeIn === "FIXED" ? 0.35 : 0.2}
                        value={stakeModeIn === "FIXED" ? stakeUsdIn : riskPctIn}
                        onChangeValue={(v) =>
                          stakeModeIn === "FIXED" ? setStakeUsdIn(v) : setRiskPctIn(v)
                        }
                        className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-3 py-2 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Max Concurrent (Part-Trade)</label>
                      <NumericInput
                        min={1}
                        max={15}
                        allowDecimal={false}
                        value={maxConcIn}
                        onChangeValue={setMaxConcIn}
                        className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-3 py-2 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Max Per Symbol / Cooldown (s)</label>
                      <div className="flex gap-1.5">
                        <NumericInput
                          min={1}
                          max={5}
                          allowDecimal={false}
                          value={maxPerSymIn}
                          onChangeValue={setMaxPerSymIn}
                          className="w-1/2 bg-[#0D111A] border border-white/15 rounded-xl px-2 py-2 font-mono text-white"
                        />
                        <NumericInput
                          min={5}
                          max={600}
                          allowDecimal={false}
                          value={cooldownIn}
                          onChangeValue={setCooldownIn}
                          className="w-1/2 bg-[#0D111A] border border-white/15 rounded-xl px-2 py-2 font-mono text-white"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Martingale Recovery Module */}
                  <div className="p-3 rounded-xl bg-[#0D111A] border border-amber-500/20 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-300">Martingale Recovery Module</span>
                      <button
                        type="button"
                        onClick={() => setMartEnabledIn(!martEnabledIn)}
                        className={`px-3 py-1 rounded-lg text-[11px] font-bold border ${
                          martEnabledIn
                            ? "bg-amber-500/20 border-amber-500/40 text-amber-300"
                            : "bg-slate-800 border-white/10 text-slate-400"
                        }`}
                      >
                        {martEnabledIn ? "ENABLED" : "DISABLED"}
                      </button>
                    </div>
                    {martEnabledIn && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-1">Multiplier</label>
                          <NumericInput
                            min={1.1}
                            max={5}
                            value={martMultIn}
                            onChangeValue={setMartMultIn}
                            className="w-full bg-[#07090E] border border-white/15 rounded-lg px-2 py-1.5 font-mono text-white"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-1">Max Steps</label>
                          <NumericInput
                            min={1}
                            max={5}
                            allowDecimal={false}
                            value={martStepsIn}
                            onChangeValue={setMartStepsIn}
                            className="w-full bg-[#07090E] border border-white/15 rounded-lg px-2 py-1.5 font-mono text-white"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-1">Scope</label>
                          <select
                            value={martScopeIn}
                            onChange={(e) => setMartScopeIn(e.target.value as "GLOBAL" | "PER_SYMBOL")}
                            className="w-full bg-[#07090E] border border-white/15 rounded-lg px-2 py-1.5 text-white"
                          >
                            <option value="GLOBAL">Global</option>
                            <option value="PER_SYMBOL">Per Symbol</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-1">Max Stake ($)</label>
                          <NumericInput
                            min={0.35}
                            value={maxSingleStakeIn}
                            onChangeValue={setMaxSingleStakeIn}
                            className="w-full bg-[#07090E] border border-white/15 rounded-lg px-2 py-1.5 font-mono text-white"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Hard Circuit Breakers */}
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="text-slate-400 block mb-1">Daily Stop-Loss</label>
                      <div className="flex gap-1.5">
                        <select
                          value={slTypeIn}
                          onChange={(e) => setSlTypeIn(e.target.value as "USD" | "PCT")}
                          className="bg-[#0D111A] border border-white/15 rounded-xl px-2 py-2 text-white"
                        >
                          <option value="USD">$</option>
                          <option value="PCT">%</option>
                        </select>
                        <NumericInput
                          min={1}
                          value={slValIn}
                          onChangeValue={setSlValIn}
                          className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-3 py-2 font-mono text-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-slate-400 block mb-1">Daily Take-Profit</label>
                      <div className="flex gap-1.5">
                        <select
                          value={tpTypeIn}
                          onChange={(e) => setTpTypeIn(e.target.value as "USD" | "PCT")}
                          className="bg-[#0D111A] border border-white/15 rounded-xl px-2 py-2 text-white"
                        >
                          <option value="USD">$</option>
                          <option value="PCT">%</option>
                        </select>
                        <NumericInput
                          min={1}
                          value={tpValIn}
                          onChangeValue={setTpValIn}
                          className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-3 py-2 font-mono text-white"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Allowed Trading Timeframes & Calibration Min Win Rate */}
                  <div className="bg-[#0D111A] border border-white/10 rounded-xl p-3 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-white">Allowed Trading Timeframes</div>
                        <div className="text-[11px] text-slate-400">
                          Bot will only scan &amp; trade these selected timeframes (e.g. select only 1m for 1-minute trades).
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(["1m", "2m", "3m", "5m", "15m", "1h"] as BinaryTimeframe[]).map((tf) => {
                          const active = allowedTfsIn.includes(tf);
                          return (
                            <button
                              key={tf}
                              type="button"
                              onClick={() => {
                                const next = active
                                  ? allowedTfsIn.filter((t) => t !== tf)
                                  : [...allowedTfsIn, tf];
                                if (next.length === 0) {
                                  showToast("error", "Keep at least 1 trading timeframe");
                                  return;
                                }
                                setAllowedTfsIn(next);
                              }}
                              className={`px-2.5 py-1 rounded-lg font-mono font-bold text-xs transition-all border ${
                                active
                                  ? "bg-emerald-500/20 border-emerald-500/45 text-[#10B981]"
                                  : "bg-[#07090E] border-white/10 text-slate-400 hover:text-white"
                              }`}
                            >
                              {tf}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/5">
                      <div>
                        <div className="font-semibold text-white">Calibration Min Win Rate (%)</div>
                        <div className="text-[11px] text-slate-400">
                          Only strategies passing this win rate on 5,000-candle backtest stay active; weaker charts are skipped.
                        </div>
                      </div>
                      <NumericInput
                        min={45}
                        max={85}
                        allowDecimal={false}
                        value={calMinWinRateIn}
                        onChangeValue={(v) =>
                          setCalMinWinRateIn(Math.min(Math.max(Math.round(v || 60), 45), 85))
                        }
                        className="w-20 bg-[#07090E] border border-white/15 rounded-xl px-3 py-1.5 font-mono text-white text-center"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/5">
                      <div>
                        <div className="font-semibold text-white">Min Deriv Live Payout (%)</div>
                        <div className="text-[11px] text-slate-400">
                          Aborts trade if Deriv live proposal payout drops below this % (protects expectancy).
                        </div>
                      </div>
                      <NumericInput
                        min={50}
                        max={95}
                        allowDecimal={false}
                        value={minPayoutIn}
                        onChangeValue={(v) =>
                          setMinPayoutIn(Math.min(Math.max(Math.round(v || 80), 50), 95))
                        }
                        className="w-20 bg-[#07090E] border border-white/15 rounded-xl px-3 py-1.5 font-mono text-white text-center"
                      />
                    </div>

                    {/* Trailing Daily Profit Lock & News Blackout */}
                    <div className="pt-2 border-t border-white/5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-white">Trailing Daily Profit Lock</div>
                          <div className="text-[11px] text-slate-400">
                            Locks {trailLockPctIn}% of peak daily profit once up +${trailTriggerIn}+.
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setTrailLockEnabledIn(!trailLockEnabledIn)}
                          className={`px-3 py-1 rounded-lg text-[11px] font-bold border ${
                            trailLockEnabledIn
                              ? "bg-emerald-500/20 border-emerald-500/40 text-[#10B981]"
                              : "bg-[#07090E] border-white/10 text-slate-400"
                          }`}
                        >
                          {trailLockEnabledIn ? "ENABLED" : "OFF"}
                        </button>
                      </div>
                      {trailLockEnabledIn && (
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[11px] text-slate-400 block mb-1">Trigger Profit ($)</label>
                            <NumericInput
                              min={1}
                              value={trailTriggerIn}
                              onChangeValue={setTrailTriggerIn}
                              className="w-full bg-[#07090E] border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] text-slate-400 block mb-1">Lock Peak (%)</label>
                            <NumericInput
                              min={10}
                              max={95}
                              allowDecimal={false}
                              value={trailLockPctIn}
                              onChangeValue={setTrailLockPctIn}
                              className="w-full bg-[#07090E] border border-white/15 rounded-lg px-2.5 py-1.5 font-mono text-white"
                            />
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/5">
                        <div>
                          <div className="font-semibold text-white">Forex/Metals News Blackout</div>
                          <div className="text-[11px] text-slate-400">
                            Pauses frx*/Gold ±{newsBlackoutMinsIn}m around High-Impact releases.
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <NumericInput
                            min={5}
                            max={60}
                            allowDecimal={false}
                            value={newsBlackoutMinsIn}
                            onChangeValue={setNewsBlackoutMinsIn}
                            className="w-14 bg-[#07090E] border border-white/15 rounded-lg px-2 py-1 font-mono text-white text-center"
                          />
                          <button
                            type="button"
                            onClick={() => setNewsBlackoutEnabledIn(!newsBlackoutEnabledIn)}
                            className={`px-3 py-1 rounded-lg text-[11px] font-bold border ${
                              newsBlackoutEnabledIn
                                ? "bg-emerald-500/20 border-emerald-500/40 text-[#10B981]"
                                : "bg-[#07090E] border-white/10 text-slate-400"
                            }`}
                          >
                            {newsBlackoutEnabledIn ? "ON" : "OFF"}
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/5">
                        <div>
                          <div className="font-semibold text-white">Auto Session Schedule (FX / OTC)</div>
                          <div className="text-[11px] text-slate-400">
                            Mon–Fri 12:00–20:00 UTC trades Forex (15m); weekends/off-hours auto-switches to OTC/Synthetics.
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAutoSessionScopeIn(!autoSessionScopeIn)}
                          className={`px-3 py-1 rounded-lg text-[11px] font-bold border ${
                            autoSessionScopeIn
                              ? "bg-[#00F0FF]/20 border-[#00F0FF]/45 text-[#00F0FF]"
                              : "bg-[#07090E] border-white/10 text-slate-400"
                          }`}
                        >
                          {autoSessionScopeIn ? "AUTO" : "MANUAL"}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Telegram Error Notifications */}
              <div className="bg-[#07090E] border border-cyan-500/15 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-white">Telegram Error &amp; Alert Notifications</h4>
                    <p className="text-[11px] text-slate-400">
                      Automatically sends all Deriv order, WebSocket, and bot errors directly to your Telegram channel/chat.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        setTestingTg(true);
                        try {
                          const res = await fetch("/api/binary/config", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              action: "test_telegram",
                              telegramBotToken: tgTokenIn.trim(),
                              telegramChatId: tgChatIdIn.trim(),
                            }),
                          });
                          const data = await res.json();
                          if (data.success) showToast("success", "Test alert sent to Telegram!");
                          else showToast("error", data.error || "Telegram test failed");
                        } catch {
                          showToast("error", "Telegram test request failed");
                        } finally {
                          setTestingTg(false);
                        }
                      }}
                      disabled={testingTg}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-[11px] font-bold text-[#00F0FF]"
                    >
                      {testingTg ? "Sending..." : "Test Telegram"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTgEnabledIn(!tgEnabledIn)}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border ${
                        tgEnabledIn
                          ? "bg-emerald-500/20 border-emerald-500/40 text-[#10B981]"
                          : "bg-slate-800 border-white/10 text-slate-400"
                      }`}
                    >
                      {tgEnabledIn ? "ALERTS ON" : "ALERTS OFF"}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="text-slate-400 block mb-1">Telegram Bot Token</label>
                    <input
                      type="password"
                      value={tgTokenIn}
                      onChange={(e) => setTgTokenIn(e.target.value)}
                      className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-3 py-2 font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-slate-400 block mb-1">Telegram Chat / Channel ID</label>
                    <input
                      type="text"
                      value={tgChatIdIn}
                      onChange={(e) => setTgChatIdIn(e.target.value)}
                      className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-3 py-2 font-mono text-white"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-[#00F0FF] to-[#10B981] text-slate-950 text-xs font-bold hover:brightness-110 disabled:opacity-50"
                >
                  {savingSettings ? "Saving..." : "Save All Neural & Risk Settings"}
                </button>
              </div>
            </form>
          )}

          {/* TAB 5: TRADE HISTORY + WHAT-IF MTG SHADOW SIMULATOR */}
          {activeTab === "history" && (() => {
            const mtgSim = simulateWhatIfMartingale(closedTrades, {
              baseStakeUsd: config?.stakeUsd || 1,
              multiplier: whatIfMult,
              maxSteps: whatIfSteps,
              scope: config?.martingaleScope || "GLOBAL",
              maxSingleStakeUsd: config?.maxSingleStakeUsd || 25,
            });
            return (
              <div className="space-y-4">
                {/* What-If Martingale Shadow Simulator */}
                <div className="bg-[#0D111A] border border-amber-500/25 rounded-2xl p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                        What-If Martingale (MTG) Shadow Simulator
                      </h4>
                      <p className="text-[11px] text-slate-400">
                        Preview what your PnL would be if Martingale were ON (even while MTG is disabled on your bot).
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="flex items-center gap-1.5 text-slate-300">
                        Mult:
                        <NumericInput
                          min={1.1}
                          max={5}
                          value={whatIfMult}
                          onChangeValue={setWhatIfMult}
                          className="w-14 bg-[#07090E] border border-white/15 rounded-lg px-2 py-1 font-mono text-white text-center"
                        />
                      </span>
                      <span className="flex items-center gap-1.5 text-slate-300">
                        Steps:
                        <NumericInput
                          min={1}
                          max={5}
                          allowDecimal={false}
                          value={whatIfSteps}
                          onChangeValue={setWhatIfSteps}
                          className="w-12 bg-[#07090E] border border-white/15 rounded-lg px-2 py-1 font-mono text-white text-center"
                        />
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
                    <div className="bg-[#07090E] border border-white/10 rounded-xl p-2.5">
                      <div className="text-[10px] text-slate-400">Actual PnL</div>
                      <div className={`text-sm font-bold ${mtgSim.actualTotalPnl >= 0 ? "text-[#10B981]" : "text-[#EF4444]"}`}>
                        {mtgSim.actualTotalPnl >= 0 ? "+" : ""}${mtgSim.actualTotalPnl.toFixed(2)}
                      </div>
                    </div>
                    <div className="bg-[#07090E] border border-amber-500/20 rounded-xl p-2.5">
                      <div className="text-[10px] text-amber-300">With MTG PnL</div>
                      <div className={`text-sm font-bold ${mtgSim.mtgTotalPnl >= 0 ? "text-[#10B981]" : "text-[#EF4444]"}`}>
                        {mtgSim.mtgTotalPnl >= 0 ? "+" : ""}${mtgSim.mtgTotalPnl.toFixed(2)}
                      </div>
                    </div>
                    <div className="bg-[#07090E] border border-white/10 rounded-xl p-2.5">
                      <div className="text-[10px] text-slate-400">MTG Difference</div>
                      <div className={`text-sm font-bold ${mtgSim.pnlDelta >= 0 ? "text-[#00F0FF]" : "text-[#EF4444]"}`}>
                        {mtgSim.pnlDelta >= 0 ? "+" : ""}${mtgSim.pnlDelta.toFixed(2)}
                      </div>
                    </div>
                    <div className="bg-[#07090E] border border-white/10 rounded-xl p-2.5">
                      <div className="text-[10px] text-slate-400">Peak MTG Stake / Step</div>
                      <div className="text-sm font-bold text-white">
                        ${mtgSim.peakMtgStake.toFixed(2)} (Step {mtgSim.maxStepReached})
                      </div>
                    </div>
                  </div>
                </div>

                {/* Trade History Table */}
                <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-5 overflow-x-auto space-y-3">
                  {closedTrades.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
                      <div className="flex items-center gap-2 text-xs text-slate-300">
                        <span className="font-mono">
                          {selectedTradeIds.length} of {closedTrades.length} selected
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {selectedTradeIds.length > 0 && (
                          <button
                            type="button"
                            disabled={deletingTrades}
                            onClick={async () => {
                              setDeletingTrades(true);
                              try {
                                const res = await fetch("/api/binary/trade", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ action: "delete_trades", tradeIds: selectedTradeIds }),
                                });
                                const data = await res.json();
                                if (data.success) {
                                  showToast("success", `Deleted ${selectedTradeIds.length} trade(s)`);
                                  setSelectedTradeIds([]);
                                  await fetchStatus(true);
                                }
                              } finally {
                                setDeletingTrades(false);
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-xs font-bold text-rose-300 flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete Selected ({selectedTradeIds.length})
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={deletingTrades}
                          onClick={async () => {
                            setDeletingTrades(true);
                            try {
                              const res = await fetch("/api/binary/trade", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ action: "delete_trades", deleteAll: true }),
                              });
                              const data = await res.json();
                              if (data.success) {
                                showToast("success", "Cleared all trade history");
                                setSelectedTradeIds([]);
                                await fetchStatus(true);
                              }
                            } finally {
                              setDeletingTrades(false);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 border border-white/10 hover:border-rose-500/30 text-xs font-semibold text-slate-300 hover:text-rose-300 flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clear All History
                        </button>
                      </div>
                    </div>
                  )}

                  {closedTrades.length === 0 ? (
                    <div className="text-center py-10 text-xs text-slate-400">
                      No settled binary contracts yet.
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-slate-400 border-b border-white/10">
                          <th className="pb-2.5 pr-2 w-8">
                            <input
                              type="checkbox"
                              checked={
                                closedTrades.length > 0 &&
                                selectedTradeIds.length === closedTrades.length
                              }
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedTradeIds(closedTrades.map((t) => t.id));
                                } else {
                                  setSelectedTradeIds([]);
                                }
                              }}
                              className="rounded border-slate-700 bg-slate-900 text-cyan-400 cursor-pointer"
                              title="Select All"
                            />
                          </th>
                          <th className="pb-2.5">Time</th>
                          <th className="pb-2.5">Symbol</th>
                          <th className="pb-2.5">TF</th>
                          <th className="pb-2.5">Side</th>
                          <th className="pb-2.5">Entry → Exit</th>
                          <th className="pb-2.5">Actual Stake / PnL</th>
                          <th className="pb-2.5 text-amber-300">MTG Recovery (Max S1–S3 on Loss)</th>
                          <th className="pb-2.5">Strategy</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                        {closedTrades.map((t) => {
                          const sim = mtgSim.byTradeId[t.id];
                          const checked = selectedTradeIds.includes(t.id);
                          return (
                            <tr key={t.id} className={`hover:bg-white/[0.02] ${checked ? "bg-cyan-500/[0.05]" : ""}`}>
                              <td className="py-2.5 pr-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedTradeIds((prev) => [...prev, t.id]);
                                    } else {
                                      setSelectedTradeIds((prev) => prev.filter((id) => id !== t.id));
                                    }
                                  }}
                                  className="rounded border-slate-700 bg-slate-900 text-cyan-400 cursor-pointer"
                                />
                              </td>
                              <td className="py-2.5 text-slate-400">
                                {new Date(t.settledTime).toLocaleTimeString()}
                              </td>
                              <td className="py-2.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveTab("radar");
                                    void handleFocusChart(t.symbol, (t.timeframe as BinaryTimeframe) || "1m");
                                    window.scrollTo({ top: 0, behavior: "smooth" });
                                  }}
                                  className="font-bold text-white hover:text-[#00F0FF] underline underline-offset-2 decoration-cyan-500/40 cursor-pointer"
                                  title={`Open ${t.symbol} chart`}
                                >
                                  {t.symbol}
                                </button>
                              </td>
                              <td className="py-2.5 text-slate-300">{t.timeframe || "1m"}</td>
                              <td className="py-2.5">
                                <span
                                  className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                                    t.direction === "CALL"
                                      ? "bg-emerald-500/20 text-[#10B981]"
                                      : "bg-rose-500/20 text-[#EF4444]"
                                  }`}
                                >
                                  {t.direction}
                                </span>
                              </td>
                              <td className="py-2.5 text-slate-300">
                                {t.entrySpot.toFixed(4)} → {t.exitSpot.toFixed(4)}
                              </td>
                              <td className="py-2.5">
                                <span className="text-slate-400 mr-1.5">${t.stakeUsd.toFixed(2)}</span>
                                <span
                                  className={`font-bold ${
                                    t.result === "WIN"
                                      ? "text-[#10B981]"
                                      : t.result === "LOSS"
                                      ? "text-[#EF4444]"
                                      : "text-slate-300"
                                  }`}
                                >
                                  {t.result} ({t.netPnlUsd >= 0 ? "+" : ""}${t.netPnlUsd.toFixed(2)})
                                </span>
                              </td>
                              <td className="py-2.5">
                                {t.result !== "LOSS" ? (
                                  <span className="text-[11px] text-slate-500 font-mono">
                                    — ({t.result === "WIN" ? "Direct Win" : "Tie"})
                                  </span>
                                ) : t.mtgRecovery?.status === "S1_WIN" ||
                                  t.mtgRecovery?.status === "S2_WIN" ||
                                  t.mtgRecovery?.status === "S3_WIN" ? (
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[#10B981] text-[10px] font-bold">
                                      S{t.mtgRecovery.step} WIN{t.mtgRecovery.stepDirection ? ` (${t.mtgRecovery.stepDirection})` : ""}
                                    </span>
                                    <span className="text-slate-300">
                                      Need ${t.mtgRecovery.stepStakeUsd.toFixed(2)}
                                    </span>
                                    <span
                                      className={`font-bold ${
                                        t.mtgRecovery.netAfterRecoveryUsd >= 0
                                          ? "text-[#10B981]"
                                          : "text-[#EF4444]"
                                      }`}
                                    >
                                      ({t.mtgRecovery.netAfterRecoveryUsd >= 0 ? "+" : ""}$
                                      {t.mtgRecovery.netAfterRecoveryUsd.toFixed(2)})
                                    </span>
                                  </span>
                                ) : t.mtgRecovery?.status === "FAILED" ? (
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/35 text-[#EF4444] text-[10px] font-bold">
                                      S1–S3 FAILED
                                    </span>
                                    <span className="text-slate-400">
                                      Risked ${t.mtgRecovery.totalMtgStakeUsd.toFixed(2)}
                                    </span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-bold">
                                      Waiting S{t.mtgRecovery?.step ?? 1} Signal...
                                    </span>
                                    <span className="text-slate-400 text-[10px]">
                                      Next: ${(t.mtgRecovery?.stepStakeUsd ?? t.stakeUsd * whatIfMult).toFixed(2)}
                                    </span>
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 font-sans text-slate-300">{t.strategy}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            );
          })()}
        </main>

      {/* Multi-Market & Timeframe Matrix Modal */}
      <BinaryMarketPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        allSymbols={symbols}
        symbolConfigs={config?.symbolConfigs || []}
        onSave={async (updated) => {
          await patchConfig({ symbolConfigs: updated }, "Multi-Market Scanner Matrix updated!");
        }}
        onRefreshSymbols={async () => {
          const res = await fetch("/api/binary/symbols?refresh=1");
          const data = await res.json();
          if (data.success && data.symbols) setSymbols(data.symbols);
        }}
      />
    </div>
  );
}
