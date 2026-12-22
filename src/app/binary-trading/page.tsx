"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { BinaryLiveChart } from "@/components/binary/BinaryLiveChart";
import { BinaryMarketPickerModal } from "@/components/binary/BinaryMarketPickerModal";
import { BinaryStrategyAnalytics } from "@/components/binary/BinaryStrategyAnalytics";
import { BinaryBacktestLab } from "@/components/binary/BinaryBacktestLab";
import { BinaryMarketMatrixStats } from "@/components/binary/BinaryMarketMatrixStats";
import { BinaryNewsPanel } from "@/components/binary/BinaryNewsPanel";
import { BinaryTradeCalendar } from "@/components/binary/BinaryTradeCalendar";
import { BinaryAccountMenu } from "@/components/binary/BinaryAccountMenu";
import { useRouter } from "next/navigation";
import { NumericInput } from "@/components/binary/NumericInput";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Award,
  Bookmark,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Target,
  TrendingUp,
  Volume2,
  VolumeX,
  WifiOff,
  Zap,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  FlaskConical,
  History,
  KeyRound,
  Loader2,
  Newspaper,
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
  Trophy,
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
  getSymbolDefaultPayoutPct,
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
  martingaleMinConfidence: number;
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

export default function BinaryTradingPage() {
  const [pocketOptionMode, setPocketOptionMode] = useState(false);

  // Legacy in-app flag support: any code path that still flips the old flag lands the user on
  // the real /pocket-option route so the URL always matches the workspace on screen.
  const router = useRouter();
  useEffect(() => {
    if (pocketOptionMode) router.replace("/pocket-option");
  }, [pocketOptionMode, router]);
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
    "radar" | "matrix" | "analytics" | "news" | "calendar" | "backtest" | "settings" | "history"
  >("radar");
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get("tab");
    if (
      tab === "radar" ||
      tab === "matrix" ||
      tab === "analytics" ||
      tab === "news" ||
      tab === "calendar" ||
      tab === "backtest" ||
      tab === "settings" ||
      tab === "history"
    ) {
      setActiveTab(tab);
    }
  }, []);

  // Manual trade controls
  const [manualStake, setManualStake] = useState(1.0);
  const [manualDurationMin, setManualDurationMin] = useState(1);
  const [placingSide, setPlacingSide] = useState<"CALL" | "PUT" | null>(null);
  const [confirmRealSide, setConfirmRealSide] = useState<"CALL" | "PUT" | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [liveSpots, setLiveSpots] = useState<Record<string, number>>({});
  const [historyFilterResult, setHistoryFilterResult] = useState<"ALL" | "WIN" | "LOSS">("ALL");
  const [historyFilterSymbol, setHistoryFilterSymbol] = useState<string>("ALL");
  const [historyPage, setHistoryPage] = useState(1);
  const [showMtgShadow, setShowMtgShadow] = useState(false);
  const [settingsSubTab, setSettingsSubTab] = useState<"accounts" | "risk" | "notifications">("accounts");
  const [liveProposal, setLiveProposal] = useState<{ symbol: string; duration: number; payoutPct: number; live: boolean } | null>(null);
  const prevOpenIdsRef = useRef<Set<string> | null>(null);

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
  const [derivHealth, setDerivHealth] = useState<{
    connected: boolean;
    latencyMs: number;
    pendingRequests: number;
    reconnects: number;
    lastError: string;
    connectedForSec: number;
  } | null>(null);
  const [riskHalt, setRiskHalt] = useState<{ reason: string; until: number; kind: string } | null>(null);
  const [whyNotTrading, setWhyNotTrading] = useState<string[]>([]);
  const [marketSupport, setMarketSupport] = useState<
    Record<string, { supported: boolean | null; minMinutes: number; maxMinutes: number; error: string | null }>
  >({});
  const [showAllMarkets, setShowAllMarkets] = useState(false);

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

  // Deriv's per-market minimum contract duration decides whether the chart on screen can be
  // traded on its own timeframe (forex Rise/Fall starts at 15m).
  const TF_MINUTES: Record<string, number> = { "1m": 1, "2m": 2, "3m": 3, "5m": 5, "15m": 15, "1h": 60 };
  const activeSupport = config ? marketSupport[config.activeSymbol] : undefined;
  const activeTfMinutes = config ? TF_MINUTES[config.activeTimeframe] ?? 1 : 1;
  const activeMinExpiry = activeSupport?.supported ? activeSupport.minMinutes || 0 : 0;
  const activeChartTradable = activeMinExpiry === 0 || activeTfMinutes >= activeMinExpiry;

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
  const [martMinConfIn, setMartMinConfIn] = useState(86);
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
  const [allowedTfsIn, setAllowedTfsIn] = useState<BinaryTimeframe[]>(["1m", "2m", "3m", "5m", "15m"]);
  const [tradeScopeIn, setTradeScopeIn] = useState<"ALL" | "FOREX" | "OTC" | "CRYPTO" | "COMMODITIES">("ALL");
  const [autoSessionScopeIn, setAutoSessionScopeIn] = useState(false);
  const [sessionsIn, setSessionsIn] = useState<Array<"ASIA" | "LONDON" | "NEW_YORK">>([
    "ASIA",
    "LONDON",
    "NEW_YORK",
  ]);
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
          setDerivHealth(data.derivHealth || null);
          setRiskHalt(data.riskHalt || null);
          setWhyNotTrading(Array.isArray(data.whyNotTrading) ? data.whyNotTrading : []);
          if (Array.isArray(data.marketSupport)) {
            setMarketSupport(
              Object.fromEntries(
                data.marketSupport.map((m: { symbol: string; supported: boolean | null; minMinutes: number; maxMinutes: number; error: string | null }) => [
                  m.symbol,
                  m,
                ])
              )
            );
          }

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
            setMartMinConfIn(c.martingaleMinConfidence ?? 86);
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
            setSessionsIn(
              Array.isArray(c.tradingSessions) && c.tradingSessions.length
                ? c.tradingSessions
                : ["ASIA", "LONDON", "NEW_YORK"]
            );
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

  // Live 1.8s tick stream: updates active chart candle + live ITM/OTM spot prices
  useEffect(() => {
    if (!config?.activeSymbol) return;
    if (activeTab !== "radar" && openContracts.length === 0) return;

    let cancelled = false;
    const granSec = TF_MINUTES[config.activeTimeframe] ? TF_MINUTES[config.activeTimeframe] * 60 : 60;

    const pollTick = async () => {
      try {
        const res = await fetch(
          `/api/binary/tick?symbol=${encodeURIComponent(config.activeSymbol)}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (cancelled || !data?.success) return;

        if (data.spots && typeof data.spots === "object") {
          setLiveSpots((prev) => ({ ...prev, ...data.spots }));
        }

        if (typeof data.price === "number" && data.price > 0 && typeof data.epoch === "number") {
          const tickPrice = data.price;
          const bucketEpoch = Math.floor(data.epoch / granSec) * granSec;
          setCandles((prev) => {
            if (prev.length === 0) return prev;
            const last = prev[prev.length - 1];
            if (bucketEpoch === last.time) {
              const updated = {
                ...last,
                close: tickPrice,
                high: Math.max(last.high, tickPrice),
                low: Math.min(last.low, tickPrice),
              };
              return [...prev.slice(0, -1), updated];
            }
            if (bucketEpoch > last.time) {
              return [
                ...prev,
                {
                  time: bucketEpoch,
                  open: last.close,
                  high: Math.max(last.close, tickPrice),
                  low: Math.min(last.close, tickPrice),
                  close: tickPrice,
                },
              ];
            }
            return prev;
          });
        }

        if (data.settledNow) {
          void fetchStatus(true);
        }
      } catch {
        // ignore transient tick errors
      }
    };

    const id = setInterval(pollTick, 1800);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [config?.activeSymbol, config?.activeTimeframe, activeTab, openContracts.length, fetchStatus]);

  // Detect newly settled contracts and trigger crisp toast + optional sound
  useEffect(() => {
    const currentIds = new Set(openContracts.map((c) => c.id));
    if (prevOpenIdsRef.current !== null) {
      for (const prevId of Array.from(prevOpenIdsRef.current)) {
        if (!currentIds.has(prevId)) {
          const settled = closedTrades.find((t) => t.id === prevId);
          if (settled) {
            const sign = settled.netPnlUsd >= 0 ? "+" : "-";
            const msg = `${settled.result} ${settled.symbol} (${sign}$${Math.abs(settled.netPnlUsd).toFixed(2)})`;
            showToast(settled.result === "LOSS" ? "error" : "success", msg);
            if (soundEnabled) playTradeSound(settled.result);
          }
        }
      }
    }
    prevOpenIdsRef.current = currentIds;
  }, [openContracts, closedTrades, soundEnabled, showToast]);

  // Auto-clamp manual duration when switching to a market with a higher minimum expiry (e.g. 15m forex)
  useEffect(() => {
    if (activeMinExpiry > 0 && manualDurationMin < activeMinExpiry) {
      const valid = [1, 2, 3, 5, 15, 60].find((m) => m >= activeMinExpiry);
      if (valid) setManualDurationMin(valid);
    }
  }, [activeMinExpiry, manualDurationMin]);

  // Auto-clear real-account trade confirmation after 4 seconds
  useEffect(() => {
    if (!confirmRealSide) return;
    const t = setTimeout(() => setConfirmRealSide(null), 4000);
    return () => clearTimeout(t);
  }, [confirmRealSide]);

  // Fetch live Deriv proposal payout when active symbol or manual duration changes
  useEffect(() => {
    if (!config?.activeSymbol) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/binary/proposal?symbol=${encodeURIComponent(config.activeSymbol)}&duration=${manualDurationMin}&stake=${manualStake}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (!cancelled && data?.success && typeof data.payoutPct === "number") {
          setLiveProposal({
            symbol: config.activeSymbol,
            duration: manualDurationMin,
            payoutPct: data.payoutPct,
            live: Boolean(data.live),
          });
        }
      } catch {
        // fallback to default payout
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [config?.activeSymbol, manualDurationMin, manualStake]);

  // Keyboard hotkeys on Live Desk: Shift+ArrowUp = Buy Rise, Shift+ArrowDown = Buy Fall
  useEffect(() => {
    if (activeTab !== "radar") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.shiftKey || placingSide !== null) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowUp") {
        e.preventDefault();
        void handleManualTrade("CALL");
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        void handleManualTrade("PUT");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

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
    if (config && (config.activeSymbol !== sym || config.activeTimeframe !== tf)) {
      // Clear the previous series immediately. Keeping the old bars under a new pair/timeframe
      // label for the few seconds the new candle fetch takes reads as "the chart is showing the
      // wrong interval", which is exactly what made pair switches look broken.
      setCandles([]);
      setChartResetTrigger((n) => n + 1);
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
    if (config.accountMode === "DERIV_REAL" && confirmRealSide !== direction) {
      setConfirmRealSide(direction);
      return;
    }
    setConfirmRealSide(null);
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
        martingaleMinConfidence: Math.min(Math.max(Number(martMinConfIn) || 86, 50), 98),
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
        allowedTimeframes: allowedTfsIn.length > 0 ? allowedTfsIn : ["1m", "2m", "3m", "5m", "15m"],
        tradeMarketScope: tradeScopeIn,
        autoSessionScope: autoSessionScopeIn,
        tradingSessions: sessionsIn,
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
        const presetSessions = (p as any).tradingSessions;
        if (Array.isArray(presetSessions) && presetSessions.length) {
          setSessionsIn(presetSessions);
        }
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

  if (pocketOptionMode) {
    // Redirecting to /pocket-option (the permanent route) — brief blank frame during navigation.
    return null;
  }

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
        {/* AI CORE STATUS HEADER */}
        <header className="relative z-30 overflow-visible bg-[#0D111A]/95 border border-[rgba(56,189,248,0.22)] rounded-2xl p-4 sm:p-5 backdrop-blur-xl shadow-[0_0_50px_rgba(0,240,255,0.08)] flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          {config?.autoTradeEnabled && (
            <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden rounded-t-2xl">
              <div className="h-full w-full bg-gradient-to-r from-transparent via-[#00F0FF] to-transparent animate-pulse" />
            </div>
          )}
          <div className="flex items-center gap-3.5">
            <Link
              href="/"
              title="Back to Main Workspace"
              className="p-2.5 rounded-xl bg-[#07090E] border border-[rgba(56,189,248,0.18)] text-slate-400 hover:text-[#00F0FF] hover:border-[#00F0FF]/45 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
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
                    BINARY TRADING DESK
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
                  <span
                    title={
                      derivHealth
                        ? `Deriv socket up ${derivHealth.connectedForSec}s · ${derivHealth.reconnects} connects · ${derivHealth.pendingRequests} pending`
                        : undefined
                    }
                    className={`flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                      !derivHealth || derivHealth.connected
                        ? "border-emerald-500/25 bg-emerald-500/10 text-[#10B981]"
                        : "border-rose-500/30 bg-rose-500/10 text-rose-300"
                    }`}
                  >
                    {!derivHealth || derivHealth.connected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                    {!derivHealth || derivHealth.connected
                      ? `WS ${derivHealth?.latencyMs || wsLatencyMs || 0}ms`
                      : "WS RECONNECTING"}
                  </span>
                  {riskHalt && (
                    <span className="flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                      <Clock className="w-3 h-3" />
                      RISK PAUSE
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Deriv WebSocket Binary Engine • 14 Short-Expiry Strategies • Market Regime Detection
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* Pocket Option Tournament Mode Switch */}
              <button
                onClick={() => router.push("/pocket-option")}
                className="px-3.5 py-2 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-300 hover:bg-amber-500/25 transition-all text-xs font-bold flex items-center gap-1.5 shadow-[0_0_20px_rgba(245,158,11,0.15)]"
                title="Switch entire workspace to Pocket Option Tournament & Trading Desk"
              >
                <Trophy className="w-3.5 h-3.5 text-amber-400" />
                Pocket Option
              </button>

              {/* Quotex Desk (separate workspace) */}
              <button
                onClick={() => router.push("/quotex")}
                className="px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/25 transition-all text-xs font-bold flex items-center gap-1.5 shadow-[0_0_20px_rgba(16,185,129,0.15)]"
                title="Open the separate Quotex trading desk"
              >
                <Zap className="w-3.5 h-3.5 text-emerald-400" />
                Quotex
              </button>

              {/* 3-Way Account Switcher */}
              <div className="inline-flex p-1 rounded-xl bg-[#07090E] border border-[rgba(56,189,248,0.14)]">
                {(
                  [
                    { id: "LOCAL", label: "Local Virtual" },
                    { id: "DERIV_DEMO", label: "Deriv Demo (VRTC)" },
                    { id: "DERIV_REAL", label: "Deriv Real (CR)" },
                    { id: "POCKET_OPTION", label: "Pocket Option" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => handleSwitchAccount(m.id)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all ${
                      config?.accountMode === m.id
                        ? m.id === "DERIV_REAL"
                          ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                          : m.id === "POCKET_OPTION"
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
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
                onClick={() => setSoundEnabled((v) => !v)}
                className={`p-2 rounded-xl bg-[#07090E] border transition-colors ${
                  soundEnabled
                    ? "border-[rgba(56,189,248,0.18)] text-cyan-300 hover:bg-cyan-500/10"
                    : "border-white/10 text-slate-500 hover:text-slate-300"
                }`}
                title={soundEnabled ? "Trade settlement sound ON" : "Trade settlement sound OFF"}
              >
                {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>

              <button
                onClick={() => fetchStatus(false)}
                className="p-2 rounded-xl bg-[#07090E] border border-[rgba(56,189,248,0.18)] text-cyan-300 hover:bg-cyan-500/10"
                title="Scan Now"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
              </button>

              <BinaryAccountMenu
                onOpenSettings={() => {
                  setActiveTab("settings");
                  setTimeout(() => {
                    document.getElementById("binary-desk-settings")?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }, 50);
                }}
              />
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
                { id: "radar", label: "Live Desk", icon: Radar },
                { id: "matrix", label: "Market Matrix", icon: Cpu },
                { id: "analytics", label: "Analytics", icon: Award },
                { id: "news", label: "News", icon: Newspaper },
                { id: "calendar", label: "Calendar", icon: CalendarDays },
                { id: "backtest", label: "Backtest Lab", icon: FlaskConical },
                { id: "settings", label: "Risk & Settings", icon: Settings },
                { id: "history", label: `History (${closedTrades.length})`, icon: History },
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

          {!config && (
            // The desk used to render as an empty page while the first status call was in flight.
            <div className="rounded-2xl border border-[rgba(56,189,248,0.14)] bg-[#0D111A] p-6">
              <div className="flex items-center gap-2 text-[12px] font-mono text-cyan-300">
                <Loader2 className="h-4 w-4 animate-spin" />
                Connecting to the binary engine — loading markets, chart and account state…
              </div>
              <div className="mt-4 grid animate-pulse grid-cols-1 gap-3 lg:grid-cols-3">
                <div className="h-48 rounded-xl bg-white/[0.03]" />
                <div className="h-48 rounded-xl bg-white/[0.03]" />
                <div className="h-48 rounded-xl bg-white/[0.03]" />
              </div>
            </div>
          )}

                    {/* TAB 1: AI RADAR & LIVE DESK */}
          {activeTab === "radar" && config && (
            <div className="space-y-4">
              {(whyNotTrading.length > 0 || riskHalt) && (
                <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] px-4 py-3">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-amber-300">
                        Bot is not opening new trades
                      </div>
                      <ul className="mt-1.5 grid gap-1 sm:grid-cols-2">
                        {whyNotTrading.slice(0, 4).map((reason) => (
                          <li key={reason} className="flex items-start gap-1.5 text-[12px] text-slate-300">
                            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-400" />
                            <span>{reason}</span>
                          </li>
                        ))}
                      </ul>
                      {riskHalt && (
                        <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] font-mono text-amber-200">
                          <Clock className="h-3 w-3" />
                          Auto-resumes {new Date(riskHalt.until).toLocaleString()}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#0D111A] xl:col-span-8">
                  <div className="flex flex-wrap items-center gap-2 border-b border-white/5 px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => setPickerOpen(true)}
                      className="flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-[#07090E] px-2.5 py-1.5 transition-colors hover:border-cyan-400/60"
                    >
                      <span className="font-mono text-[12px] font-bold text-white">{config.activeSymbol}</span>
                      <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                    </button>
                    <div className="flex items-center rounded-lg border border-white/10 bg-[#07090E] p-0.5">
                      {(["1m", "2m", "3m", "5m", "15m", "1h"] as BinaryTimeframe[]).map((tf) => (
                        <button
                          key={tf}
                          type="button"
                          onClick={() => void handleFocusChart(config.activeSymbol, tf)}
                          className={`rounded-md px-2 py-1 font-mono text-[11px] font-bold transition-colors ${
                            config.activeTimeframe === tf
                              ? "bg-cyan-500/20 text-[#00F0FF]"
                              : "text-slate-500 hover:text-slate-200"
                          }`}
                        >
                          {tf}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-baseline gap-2 pl-1">
                      <span className="font-mono text-[15px] font-bold tabular-nums text-white">
                        {latestPrice > 0 ? latestPrice.toFixed(latestPrice > 50 ? 3 : 5) : "--"}
                      </span>
                      {activeOpp && activeOpp.direction !== "NEUTRAL" && (
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                            activeOpp.direction === "CALL"
                              ? "bg-emerald-500/15 text-[#10B981]"
                              : "bg-rose-500/15 text-[#EF4444]"
                          }`}
                        >
                          {activeOpp.direction} {activeOpp.confidence}%
                        </span>
                      )}
                    </div>
                    <div className="ml-auto flex items-center gap-1.5">
                      {!activeChartTradable && (
                        <span
                          title={`Deriv only offers Rise/Fall from ${activeMinExpiry}m on ${config.activeSymbol}. A ${config.activeTimeframe} signal here would be filled with a longer contract, so this chart is view-only — switch to ${activeMinExpiry}m or longer.`}
                          className="flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 font-mono text-[10px] font-bold text-amber-300"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          VIEW-ONLY · MIN {activeMinExpiry}m
                        </span>
                      )}
                      <span className="hidden rounded-lg border border-white/10 bg-[#07090E] px-2 py-1 font-mono text-[10px] text-slate-400 sm:inline">
                        {candles.length.toLocaleString()} bars
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleRefreshChart()}
                        disabled={refreshingChart}
                        title="Reload this chart from Deriv"
                        className="rounded-lg border border-white/10 bg-[#07090E] p-1.5 text-slate-400 transition-colors hover:border-cyan-500/40 hover:text-white disabled:opacity-40"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${refreshingChart ? "animate-spin" : ""}`} />
                      </button>
                    </div>
                  </div>

                  <BinaryLiveChart
                    candles={candles}
                    symbol={config.activeSymbol}
                    timeframe={config.activeTimeframe}
                    entrySpot={activeOpenOnChart?.entrySpot}
                    direction={activeOpenOnChart?.direction}
                    openPositions={openContracts
                      .filter((c) => c.symbol === config.activeSymbol)
                      .map((c) => ({
                        id: c.id,
                        entrySpot: c.entrySpot,
                        direction: c.direction,
                        stakeUsd: c.stakeUsd,
                      }))}
                    closedTrades={closedTrades
                      .filter((t) => t.symbol === config.activeSymbol)
                      .map((t) => ({
                        id: t.id,
                        openTime: t.openTime,
                        direction: t.direction,
                        result: t.result,
                      }))}
                    signalDirection={activeOpp?.direction || "NEUTRAL"}
                    signalReason={activeOpp?.reasons?.[0]}
                    resetTrigger={chartResetTrigger}
                  />

                  <div className="grid grid-cols-2 divide-x divide-white/5 border-t border-white/5 sm:grid-cols-4">
                    {[
                      { label: "Signal", value: activeOpp ? (activeOpp.direction === "NEUTRAL" ? "WAIT" : activeOpp.direction) : "--" },
                      { label: "Confidence", value: activeOpp ? `${activeOpp.confidence}%` : "--" },
                      { label: "Expiry", value: activeOpp ? `${activeOpp.recommendedExpiryMinutes}m` : `${manualDurationMin}m` },
                      {
                        label: liveProposal?.live && liveProposal.symbol === config.activeSymbol ? "Live Payout" : "Payout",
                        value: `${(
                          (liveProposal && liveProposal.symbol === config.activeSymbol
                            ? liveProposal.payoutPct
                            : activeOpp?.payoutPct) ?? getSymbolDefaultPayoutPct(config.activeSymbol)
                        ).toFixed(1)}%`,
                      },
                    ].map((cell) => (
                      <div key={cell.label} className="px-3 py-2">
                        <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-slate-500">{cell.label}</div>
                        <div className="mt-0.5 font-mono text-[13px] font-bold text-slate-100">{cell.value}</div>
                      </div>
                    ))}
                  </div>

                  {(() => {
                    const hasLiveProp = Boolean(liveProposal?.live && liveProposal.symbol === config.activeSymbol);
                    const estPayoutPct =
                      (liveProposal && liveProposal.symbol === config.activeSymbol
                        ? liveProposal.payoutPct
                        : activeOpp?.payoutPct) ?? getSymbolDefaultPayoutPct(config.activeSymbol);
                    const estProfitUsd = manualStake * (estPayoutPct / 100);
                    const isRealMode = config.accountMode === "DERIV_REAL";
                    return (
                      <div className="flex flex-wrap items-end gap-2.5 border-t border-white/5 px-3 py-3 bg-[#07090E]/40">
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-slate-500">Stake (USD)</span>
                            <div className="flex items-center gap-1">
                              {[1, 5, 10].map((amt) => (
                                <button
                                  key={amt}
                                  type="button"
                                  onClick={() => setManualStake(amt)}
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border transition-colors ${
                                    manualStake === amt
                                      ? "bg-cyan-500/20 border-cyan-500/40 text-[#00F0FF]"
                                      : "bg-[#07090E] border-white/10 text-slate-400 hover:text-white"
                                  }`}
                                >
                                  ${amt}
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => setManualStake((v) => Math.max(0.35, Number((v / 2).toFixed(2))))}
                                className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border bg-[#07090E] border-white/10 text-slate-400 hover:text-white"
                                title="Halve stake"
                              >
                                ½
                              </button>
                              <button
                                type="button"
                                onClick={() => setManualStake((v) => Math.min(10000, Number((v * 2).toFixed(2))))}
                                className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border bg-[#07090E] border-white/10 text-slate-400 hover:text-white"
                                title="Double stake"
                              >
                                2×
                              </button>
                            </div>
                          </div>
                          <NumericInput
                            min={0.35}
                            value={manualStake}
                            onChangeValue={setManualStake}
                            className="w-36 rounded-lg border border-white/10 bg-[#07090E] px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-cyan-500/50"
                          />
                        </div>

                        <label className="flex flex-col gap-1">
                          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-slate-500">Duration</span>
                          <select
                            value={manualDurationMin}
                            onChange={(e) => setManualDurationMin(Number(e.target.value))}
                            className="w-24 rounded-lg border border-white/10 bg-[#07090E] px-2 py-1.5 font-mono text-xs text-white outline-none focus:border-cyan-500/50"
                          >
                            {[1, 2, 3, 5, 15, 60].map((m) => {
                              const tooShort = activeMinExpiry > 0 && m < activeMinExpiry;
                              return (
                                <option key={m} value={m} disabled={tooShort}>
                                  {m}m{tooShort ? " (locked)" : ""}
                                </option>
                              );
                            })}
                          </select>
                        </label>

                        <div className="flex flex-col justify-end pb-1">
                          <span className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-[0.14em] text-slate-500">
                            Est. Profit
                            {hasLiveProp && (
                              <span className="rounded bg-emerald-500/15 px-1 py-0.2 text-[8px] text-[#10B981]">LIVE</span>
                            )}
                          </span>
                          <span className="font-mono text-xs font-bold text-[#10B981] tabular-nums">
                            +${estProfitUsd.toFixed(2)} <span className="text-[10px] text-slate-400">({estPayoutPct.toFixed(1)}%)</span>
                          </span>
                        </div>

                        <div className="ml-auto flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleManualTrade("CALL")}
                            disabled={placingSide !== null}
                            title="Hotkey: Shift + ↑"
                            className={`flex items-center gap-1.5 rounded-lg px-4 py-2 text-[11px] font-bold uppercase tracking-wide transition-colors disabled:opacity-50 ${
                              isRealMode && confirmRealSide === "CALL"
                                ? "bg-amber-400 text-black ring-2 ring-amber-300"
                                : "bg-emerald-500 text-black hover:bg-emerald-400"
                            }`}
                          >
                            {placingSide === "CALL" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowUpRight className="h-3.5 w-3.5" />}
                            {isRealMode && confirmRealSide === "CALL" ? `Confirm REAL $${manualStake.toFixed(2)}` : "Buy Rise"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleManualTrade("PUT")}
                            disabled={placingSide !== null}
                            title="Hotkey: Shift + ↓"
                            className={`flex items-center gap-1.5 rounded-lg px-4 py-2 text-[11px] font-bold uppercase tracking-wide transition-colors disabled:opacity-50 ${
                              isRealMode && confirmRealSide === "PUT"
                                ? "bg-amber-400 text-black ring-2 ring-amber-300"
                                : "bg-rose-500 text-white hover:bg-rose-400"
                            }`}
                          >
                            {placingSide === "PUT" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
                            {isRealMode && confirmRealSide === "PUT" ? `Confirm REAL $${manualStake.toFixed(2)}` : "Buy Fall"}
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </section>

                <div className="xl:col-span-4 flex flex-col">
                  <section className="flex-1 flex flex-col rounded-2xl border border-white/10 bg-[#0D111A]">
                    <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
                      <h3 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">
                        <Activity className="h-3.5 w-3.5 text-[#00F0FF]" />
                        Open Positions
                      </h3>
                      <span className="font-mono text-[10px] text-slate-500">
                        {openContracts.length}/{config.maxConcurrentTrades}
                      </span>
                    </div>
                    <div className="flex-1 max-h-[480px] space-y-2 overflow-y-auto p-3">
                      {openContracts.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-white/10 px-3 py-10 text-center">
                          <p className="text-[12px] text-slate-400">No live contracts</p>
                          <p className="mt-1 text-[11px] text-slate-600">
                            The scanner opens one automatically when a setup clears {config.minConfidence}% confidence, or place a manual trade.
                          </p>
                        </div>
                      ) : (
                        openContracts.map((c) => {
                          const liveSpot = liveSpots[c.symbol] ?? c.currentSpot ?? c.entrySpot;
                          const isItm =
                            c.direction === "CALL" ? liveSpot > c.entrySpot : liveSpot < c.entrySpot;
                          const isTie = liveSpot === c.entrySpot;
                          const spotDec = c.entrySpot > 50 ? 3 : 5;
                          return (
                            <div key={c.id} className="rounded-xl border border-white/5 bg-[#07090E] p-3">
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleFocusChart(c.symbol, (c.timeframe as BinaryTimeframe) || "1m")
                                  }
                                  className="flex items-center gap-1.5 text-left hover:text-[#00F0FF] transition-colors"
                                >
                                  <span className="font-mono text-[12px] font-bold text-white">{c.symbol}</span>
                                  <span className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[9px] text-slate-400">{c.timeframe || "1m"}</span>
                                </button>
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold border ${
                                      isTie
                                        ? "bg-slate-800 border-white/10 text-slate-300"
                                        : isItm
                                        ? "bg-emerald-500/15 border-emerald-500/35 text-[#10B981]"
                                        : "bg-rose-500/15 border-rose-500/35 text-[#EF4444]"
                                    }`}
                                  >
                                    {isTie ? "ATM" : isItm ? "ITM" : "OTM"}
                                  </span>
                                  <span
                                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                      c.direction === "CALL" ? "bg-emerald-500/15 text-[#10B981]" : "bg-rose-500/15 text-[#EF4444]"
                                    }`}
                                  >
                                    {c.direction}
                                  </span>
                                </div>
                              </div>
                              <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                                <span>Entry {c.entrySpot.toFixed(spotDec)}</span>
                                <span className={isTie ? "text-slate-300" : isItm ? "text-[#10B981]" : "text-[#EF4444]"}>
                                  Now {liveSpot.toFixed(spotDec)}
                                </span>
                              </div>
                              <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
                                <span>Stake ${c.stakeUsd.toFixed(2)}</span>
                                <span className="text-amber-300 font-bold">{formatCountdown(c.expiryTime, nowMs)}</span>
                                <span className="text-slate-300">${c.potentialPayoutUsd.toFixed(2)}</span>
                              </div>
                              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                                <div
                                  className={`h-full transition-all ${isItm ? "bg-[#10B981]" : "bg-[#00F0FF]"}`}
                                  style={{
                                    width: `${
                                      Math.min(
                                        100,
                                        Math.max(
                                          0,
                                          100 - ((c.expiryTime - nowMs) / (c.durationMinutes * 60_000)) * 100
                                        )
                                      )
                                    }%`,
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </section>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                <section className="rounded-2xl border border-white/10 bg-[#0D111A] xl:col-span-7">
                  <div className="flex flex-wrap items-center gap-2 border-b border-white/5 px-4 py-3">
                    <h3 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">
                      <Radar className="h-3.5 w-3.5 text-[#00F0FF]" />
                      Market Explorer
                    </h3>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                      {config.symbolConfigs.length}/150 tracked
                    </span>
                    <div className="ml-auto flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleSyncAndCalibrateAll()}
                        disabled={bulkAdding}
                        title={`Sync every Rise/Fall market and keep setups above ${calMinWinRateIn}% win-rate`}
                        className="flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[10px] font-bold text-[#10B981] transition-colors hover:bg-emerald-500/20 disabled:opacity-40"
                      >
                        {bulkAdding ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                        Scan All ({calMinWinRateIn}%+)
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleBulkAddMarkets(filteredExplorerSymbols)}
                        disabled={bulkAdding || config.symbolConfigs.length >= 150}
                        title="Add the next 20 filtered markets and calibrate them"
                        className="flex items-center gap-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[10px] font-bold text-[#00F0FF] transition-colors hover:bg-cyan-500/20 disabled:opacity-40"
                      >
                        <Plus className="h-3 w-3" />
                        Add 20
                      </button>
                    </div>
                  </div>

                  {/* Presets & scanner threshold - quick controls above the market list */}
                  <div className="space-y-2 border-b border-white/5 bg-[#07090E]/40 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-400">
                        <Bookmark className="h-3 w-3" /> Presets
                      </span>
                      <button
                        type="button"
                        disabled={presetBusy}
                        onClick={() => void handleApplyPreset("winning_preset_80_100")}
                        title="Load the 80-100% win-rate setups across synthetics, OTC, crypto and 15m forex"
                        className="flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-bold text-[#10B981] transition-colors hover:bg-emerald-500/25 hover:text-white disabled:opacity-50"
                      >
                        {presetBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                        Winning Preset (80-100%)
                      </button>
                      {presets.length > 0 && (
                        <>
                          <select
                            value={selectedPresetId}
                            onChange={(e) => setSelectedPresetId(e.target.value)}
                            className="min-w-[150px] rounded-lg border border-white/10 bg-[#07090E] px-2 py-1 text-[10px] text-white outline-none focus:border-cyan-500/50"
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
                            className="rounded-lg border border-cyan-500/35 bg-cyan-500/15 px-2 py-1 text-[10px] font-bold text-[#00F0FF] transition-colors hover:bg-cyan-500/25 disabled:opacity-50"
                          >
                            Load
                          </button>
                          {selectedPresetId !== "winning_preset_80_100" && (
                            <button
                              type="button"
                              disabled={presetBusy}
                              onClick={() => void handleDeletePreset(selectedPresetId)}
                              title="Delete selected custom preset"
                              className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-1 text-rose-400 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowSavePresetBox((v) => !v)}
                        className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] font-semibold text-slate-300 transition-colors hover:text-white"
                      >
                        <Save className="h-3 w-3" /> Save
                      </button>
                    </div>

                    {showSavePresetBox && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={newPresetName}
                          onChange={(e) => setNewPresetName(e.target.value)}
                          placeholder="Preset name (e.g. London Forex 15m)"
                          className="min-w-[180px] flex-1 rounded-lg border border-white/15 bg-[#07090E] px-2.5 py-1 text-[11px] text-white placeholder-slate-500 outline-none focus:border-cyan-500/50"
                        />
                        <button
                          type="button"
                          disabled={presetBusy || !newPresetName.trim()}
                          onClick={() => void handleSavePreset()}
                          className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[10px] font-bold text-black transition-colors hover:bg-emerald-400 disabled:opacity-50"
                        >
                          Save current
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                        Min Win %
                      </span>
                      {[55, 60, 65, 70, 75].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => {
                            setCalMinWinRateIn(pct);
                            void patchConfig({ calibrationMinWinRate: pct }, `Min Win Rate set to ${pct}%`);
                          }}
                          className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold transition-colors ${
                            calMinWinRateIn === pct
                              ? "border border-cyan-500/40 bg-cyan-500/20 text-[#00F0FF]"
                              : "border border-white/5 bg-[#07090E] text-slate-400 hover:text-white"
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
                          void patchConfig({ calibrationMinWinRate: clamped }, `Min Win Rate set to ${clamped}%`);
                        }}
                        className="w-11 rounded-md border border-white/15 bg-[#07090E] px-1.5 py-0.5 text-center font-mono text-[10px] text-white"
                      />
                      <span className="ml-1 text-[10px] text-slate-500">
                        calibration keeps {calMinWinRateIn}%+ setups
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-b border-white/5 px-4 py-2.5">
                    <div className="relative min-w-[160px] flex-1">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                      <input
                        value={marketSearch}
                        onChange={(e) => setMarketSearch(e.target.value)}
                        placeholder="Search market or name"
                        className="w-full rounded-lg border border-white/10 bg-[#07090E] py-1.5 pl-8 pr-2 text-[12px] text-white placeholder-slate-500 outline-none focus:border-cyan-500/50"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {(["All", "Active", "Synthetic", "Forex", "Commodities", "Crypto"] as const).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setMarketCategory(cat)}
                          className={`rounded-md px-2 py-1 text-[10px] font-semibold transition-colors ${
                            marketCategory === cat
                              ? "border border-cyan-500/40 bg-cyan-500/20 text-[#00F0FF]"
                              : "border border-white/5 bg-[#07090E] text-slate-400 hover:text-white"
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="max-h-[360px] overflow-y-auto p-2">
                    {filteredExplorerSymbols.length === 0 ? (
                      <div className="py-8 text-center text-[12px] text-slate-500">No market matches that search</div>
                    ) : (
                      (showAllMarkets ? filteredExplorerSymbols : filteredExplorerSymbols.slice(0, 14)).map((symObj) => {
                        const activeCfg = config.symbolConfigs.find((s) => s.symbol === symObj.symbol);
                        const isFocused = config.activeSymbol === symObj.symbol;
                        const isCalibrating = calibratingSyms.includes(symObj.symbol);
                        return (
                          <div
                            key={symObj.symbol}
                            className={`mb-1 flex items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors ${
                              isFocused
                                ? "border-cyan-500/40 bg-cyan-500/10"
                                : activeCfg
                                ? "border-emerald-500/20 bg-emerald-500/[0.04] hover:border-emerald-500/40"
                                : "border-white/5 bg-[#07090E] hover:border-cyan-500/25"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                activeCfg
                                  ? void handleFocusChart(symObj.symbol, config.activeTimeframe)
                                  : void handleQuickAddMarket(symObj.symbol)
                              }
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-mono text-[12px] font-bold text-white">{symObj.symbol}</span>
                                <span className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[9px] text-slate-400">{symObj.category}</span>
                              </div>
                              <div className="truncate text-[10px] text-slate-500">{symObj.label}</div>
                            </button>

                            <div className="flex shrink-0 items-center gap-1">
                              {isCalibrating ? (
                                <span className="flex items-center gap-1 rounded-lg border border-cyan-500/30 bg-cyan-500/15 px-1.5 py-1 font-mono text-[10px] text-[#00F0FF]">
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  Calibrating
                                </span>
                              ) : activeCfg ? (
                                <>
                                  <span className="hidden rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-1 font-mono text-[10px] text-[#10B981] sm:inline">
                                    {activeCfg.timeframes.join(" ")}
                                  </span>
                                  {(() => {
                                    const m = marketSupport[symObj.symbol];
                                    if (!m || !m.supported || !m.minMinutes) return null;
                                    const tooShort = activeCfg.timeframes.some(
                                      (tf) => (TF_MINUTES[tf] ?? 1) < m.minMinutes
                                    );
                                    return (
                                      <span
                                        title={
                                          tooShort
                                            ? `Deriv needs a ${m.minMinutes}m+ contract here — shorter timeframes in this market's list never trade`
                                            : `Deriv minimum expiry ${m.minMinutes}m`
                                        }
                                        className={`hidden rounded-lg border px-1.5 py-1 font-mono text-[10px] lg:inline ${
                                          tooShort
                                            ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                                            : "border-white/10 bg-[#0D111A] text-slate-400"
                                        }`}
                                      >
                                        min {m.minMinutes}m
                                      </span>
                                    );
                                  })()}
                                  <span className="hidden rounded-lg border border-white/10 bg-[#0D111A] px-1.5 py-1 font-mono text-[10px] text-slate-400 lg:inline">
                                    {activeCfg.enabledStrategies.length} strats
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleQuickRemoveMarket(symObj.symbol)}
                                    title={`Remove ${symObj.symbol}`}
                                    className="rounded-lg border border-rose-500/20 bg-rose-500/10 p-1 text-rose-400 transition-colors hover:bg-rose-500/25"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleQuickAddMarket(symObj.symbol)}
                                  className="flex items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/15 px-2 py-1 text-[10px] font-bold text-[#00F0FF] transition-colors hover:bg-cyan-500/25"
                                >
                                  <Plus className="h-3 w-3" />
                                  Add
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                  {filteredExplorerSymbols.length > 14 && (
                    <button
                      type="button"
                      onClick={() => setShowAllMarkets((v) => !v)}
                      className="w-full border-t border-white/5 py-2 text-[11px] font-semibold text-slate-400 transition-colors hover:text-white"
                    >
                      {showAllMarkets ? "Show fewer markets" : `Show all ${filteredExplorerSymbols.length} markets`}
                    </button>
                  )}
                </section>

                <section className="rounded-2xl border border-white/10 bg-[#0D111A] xl:col-span-5">
                  <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
                    <h3 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">
                      <Zap className="h-3.5 w-3.5 text-[#00F0FF]" />
                      AI Opportunity Matrix
                    </h3>
                    <span className="font-mono text-[10px] text-slate-500">{radar.length} charts</span>
                  </div>
                  <div className="max-h-[368px] overflow-y-auto">
                    {radar.length === 0 ? (
                      <div className="px-4 py-10 text-center text-[12px] text-slate-500">
                        Waiting for the first scan to finish...
                      </div>
                    ) : (
                      <table className="w-full text-left">
                        <thead className="sticky top-0 bg-[#0D111A] text-[9px] uppercase tracking-[0.12em] text-slate-500">
                          <tr>
                            <th className="px-4 py-2 font-bold">Market</th>
                            <th className="px-2 py-2 font-bold">TF</th>
                            <th className="px-2 py-2 font-bold hidden sm:table-cell">Trend</th>
                            <th className="px-2 py-2 font-bold">Bias</th>
                            <th className="px-2 py-2 font-bold">Conf</th>
                            <th className="px-4 py-2 text-right font-bold">Payout</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...radar]
                            .sort((a, b) => b.confidence - a.confidence)
                            .slice(0, 24)
                            .map((opp) => {
                              const pts = opp.sparkline && opp.sparkline.length >= 2 ? opp.sparkline : null;
                              let sparkPath = "";
                              let sparkUp = true;
                              if (pts) {
                                const minV = Math.min(...pts);
                                const maxV = Math.max(...pts);
                                const span = maxV - minV || 1;
                                sparkUp = pts[pts.length - 1] >= pts[0];
                                sparkPath = pts
                                  .map((v, idx) => {
                                    const x = (idx / (pts.length - 1)) * 44;
                                    const y = 14 - ((v - minV) / span) * 12;
                                    return `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
                                  })
                                  .join(" ");
                              }
                              return (
                              <tr
                                key={opp.key}
                                onClick={() => void handleFocusChart(opp.symbol, opp.timeframe)}
                                className={`cursor-pointer border-t border-white/5 transition-colors hover:bg-white/[0.03] ${
                                  opp.symbol === config.activeSymbol && opp.timeframe === config.activeTimeframe
                                    ? "bg-cyan-500/[0.07]"
                                    : ""
                                }`}
                              >
                                <td className="px-4 py-2 font-mono text-[11px] font-bold text-white">{opp.symbol}</td>
                                <td className="px-2 py-2 font-mono text-[10px] text-slate-400">{opp.timeframe}</td>
                                <td className="px-2 py-2 hidden sm:table-cell">
                                  {sparkPath ? (
                                    <svg width="46" height="16" viewBox="0 0 46 16" className="overflow-visible">
                                      <path
                                        d={sparkPath}
                                        fill="none"
                                        stroke={sparkUp ? "#10B981" : "#EF4444"}
                                        strokeWidth="1.5"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                      />
                                    </svg>
                                  ) : (
                                    <span className="text-[9px] text-slate-600">--</span>
                                  )}
                                </td>
                                <td className="px-2 py-2">
                                  <span
                                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                                      opp.direction === "CALL"
                                        ? "bg-emerald-500/15 text-[#10B981]"
                                        : opp.direction === "PUT"
                                        ? "bg-rose-500/15 text-[#EF4444]"
                                        : "bg-slate-800 text-slate-500"
                                    }`}
                                  >
                                    {opp.direction === "NEUTRAL" ? "WAIT" : opp.direction}
                                  </span>
                                </td>
                                <td className="px-2 py-2">
                                  <div className="flex items-center gap-1.5">
                                    <div className="h-1 w-10 overflow-hidden rounded-full bg-slate-800">
                                      <div
                                        className={`h-full ${opp.direction === "CALL" ? "bg-[#10B981]" : opp.direction === "PUT" ? "bg-[#EF4444]" : "bg-slate-600"}`}
                                        style={{ width: `${opp.confidence}%` }}
                                      />
                                    </div>
                                    <span className="font-mono text-[10px] text-slate-300">{opp.confidence}%</span>
                                  </div>
                                </td>
                                <td className="px-4 py-2 text-right font-mono text-[10px] text-slate-400">
                                  {opp.payoutPct.toFixed(0)}%
                                </td>
                              </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    )}
                  </div>
                </section>
              </div>

              <section className="rounded-2xl border border-white/10 bg-[#0D111A]">
                <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
                  <h3 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">
                    <Terminal className="h-3.5 w-3.5 text-[#00F0FF]" />
                    Decision Feed
                    <span className="ml-1 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] font-normal text-slate-400">
                      live
                    </span>
                  </h3>
                  <button
                    type="button"
                    onClick={async () => {
                      setActivityLog([]);
                      try {
                        const res = await fetch("/api/binary/trade", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "clear_logs" }),
                        });
                        if (!res.ok) showToast("error", "Failed to clear decision feed");
                      } catch {
                        showToast("error", "Failed to clear decision feed");
                      }
                    }}
                    className="text-[11px] text-slate-500 transition-colors hover:text-white cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                <div className="max-h-56 space-y-1 overflow-y-auto px-4 py-3 font-mono text-[11px]">
                  {activityLog.length === 0 ? (
                    <div className="text-slate-500">Engine standing by. Engage the bot or rescan a market.</div>
                  ) : (
                    activityLog.map((entry) => (
                      <div key={entry.id} className="flex items-start gap-2">
                        <span className="shrink-0 text-slate-600">{new Date(entry.timestamp).toLocaleTimeString()}</span>
                        <span
                          className={`w-11 shrink-0 font-bold ${
                            entry.level === "AI"
                              ? "text-[#00F0FF]"
                              : entry.level === "TRADE"
                              ? "text-[#10B981]"
                              : entry.level === "WARN"
                              ? "text-amber-400"
                              : entry.level === "ERROR"
                              ? "text-[#EF4444]"
                              : "text-slate-500"
                          }`}
                        >
                          {entry.level}
                        </span>
                        <span className="min-w-0 flex-1 break-words text-slate-300">{entry.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </section>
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

          {/* TAB 2.5: ECONOMIC NEWS & BLACKOUT RADAR */}
          {activeTab === "news" && (
            <BinaryNewsPanel />
          )}

          {/* TAB 2.6: MONTHLY PnL CALENDAR */}
          {activeTab === "calendar" && (
            <BinaryTradeCalendar trades={closedTrades} />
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
              id="binary-desk-settings"
              onSubmit={handleSaveSettings}
              className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-5 space-y-5"
            >
              {/* Settings Sub-Tab Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                <div className="inline-flex p-1 rounded-xl bg-[#07090E] border border-white/10">
                  {(
                    [
                      { id: "accounts", label: "Accounts & API" },
                      { id: "risk", label: "Risk, Sizing & AI" },
                      { id: "notifications", label: "Notifications" },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setSettingsSubTab(st.id)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                        settingsSubTab === st.id
                          ? "bg-[#00F0FF]/15 text-[#00F0FF] border border-[#00F0FF]/35"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-slate-500">
                  All sections save together when you click Save below.
                </span>
              </div>

              <div className={`grid grid-cols-1 gap-6 ${settingsSubTab === "accounts" ? "lg:grid-cols-1 max-w-3xl" : ""}`}>
                {settingsSubTab === "accounts" && (
                /* Dual Deriv Credentials */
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
                )}

                {settingsSubTab === "risk" && (
                /* Risk, Part-Trade & Martingale Engine */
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
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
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
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-1">Step Conf. %</label>
                          <NumericInput
                            min={50}
                            max={98}
                            value={martMinConfIn}
                            onChangeValue={setMartMinConfIn}
                            className="w-full bg-[#07090E] border border-white/15 rounded-lg px-2 py-1.5 font-mono text-amber-300"
                          />
                        </div>
                      </div>
                    )}
                    {martEnabledIn && (
                      <p className="text-[10px] text-slate-500 leading-snug">
                        Base entries use Min Conf {config?.minConfidence ?? 68}%. Recovery steps need at least
                        &nbsp;{Math.max(config?.minConfidence ?? 68, martMinConfIn)}% — a bigger stake only goes in on a
                        stronger setup.
                      </p>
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

                      <div className="pt-2 border-t border-white/5 space-y-1.5">
                        <div className="font-semibold text-white">Trading Sessions (Forex)</div>
                        <div className="text-[11px] text-slate-400">
                          Forex and metals are only scanned while one of these sessions is open (UTC).
                          OTC indices and synthetics keep running 24/7.
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {([
                            ["ASIA", "Asia · 00–09"],
                            ["LONDON", "London · 07–16"],
                            ["NEW_YORK", "New York · 12–21"],
                          ] as const).map(([key, label]) => {
                            const on = sessionsIn.includes(key);
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() =>
                                  setSessionsIn((prev) => {
                                    const next = on ? prev.filter((s) => s !== key) : [...prev, key];
                                    return next.length ? next : prev;
                                  })
                                }
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                                  on
                                    ? "bg-[#00F0FF]/15 border-[#00F0FF]/45 text-[#00F0FF]"
                                    : "bg-[#07090E] border-white/10 text-slate-400"
                                }`}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                )}
              </div>

              {settingsSubTab === "notifications" && (
              /* Telegram Error Notifications */
              <div className="bg-[#07090E] border border-cyan-500/15 rounded-2xl p-4 space-y-3 max-w-3xl">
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
              )}

              <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t border-white/10 bg-[#0D111A]/95 px-5 py-3 backdrop-blur">
                <span className="text-[11px] text-slate-500">
                  Applied to the next scan cycle. Risk pauses resume automatically at 00:00 UTC.
                </span>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="rounded-xl bg-gradient-to-r from-[#00F0FF] to-[#10B981] px-6 py-2.5 text-xs font-bold text-slate-950 hover:brightness-110 disabled:opacity-50"
                >
                  {savingSettings ? "Saving..." : "Save Risk & Bot Settings"}
                </button>
              </div>
            </form>
          )}

          {/* TAB 5: TRADE HISTORY + OPTIONAL MTG SHADOW SIMULATOR */}
          {activeTab === "history" && (() => {
            const mtgVisible = showMtgShadow || Boolean(config?.martingaleEnabled);
            const mtgSim = simulateWhatIfMartingale(closedTrades, {
              baseStakeUsd: config?.stakeUsd || 1,
              multiplier: whatIfMult,
              maxSteps: whatIfSteps,
              scope: config?.martingaleScope || "GLOBAL",
              maxSingleStakeUsd: config?.maxSingleStakeUsd || 25,
            });
            const uniqueHistorySymbols = Array.from(new Set(closedTrades.map((t) => t.symbol))).sort();
            const filteredTrades = closedTrades.filter((t) => {
              if (historyFilterResult !== "ALL" && t.result !== historyFilterResult) return false;
              if (historyFilterSymbol !== "ALL" && t.symbol !== historyFilterSymbol) return false;
              return true;
            });
            const pageSize = 20;
            const totalPages = Math.max(1, Math.ceil(filteredTrades.length / pageSize));
            const safePage = Math.min(historyPage, totalPages);
            const pagedTrades = filteredTrades.slice((safePage - 1) * pageSize, safePage * pageSize);

            const exportCsv = () => {
              const header = ["Time", "Symbol", "Timeframe", "Direction", "Entry", "Exit", "StakeUSD", "Result", "NetPnlUSD", "Strategy"];
              const rows = filteredTrades.map((t) => [
                new Date(t.settledTime).toISOString(),
                t.symbol,
                t.timeframe || "1m",
                t.direction,
                t.entrySpot.toFixed(5),
                t.exitSpot.toFixed(5),
                t.stakeUsd.toFixed(2),
                t.result,
                t.netPnlUsd.toFixed(2),
                t.strategy,
              ]);
              const csv = [header, ...rows]
                .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
                .join("\n");
              const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `binary-trades-${new Date().toISOString().slice(0, 10)}.csv`;
              a.click();
              URL.revokeObjectURL(url);
            };

            return (
              <div className="space-y-4">
                {mtgVisible && (
                /* What-If Martingale Shadow Simulator */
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
                )}

                {/* Trade History Table */}
                <div className="bg-[#0D111A] border border-[rgba(56,189,248,0.14)] rounded-2xl p-5 overflow-x-auto space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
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
                                ? "bg-[#00F0FF]/15 text-[#00F0FF]"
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
                        className="rounded-lg border border-white/10 bg-[#07090E] px-2.5 py-1.5 text-[11px] font-mono text-white outline-none focus:border-cyan-500/50"
                      >
                        <option value="ALL">All Symbols</option>
                        {uniqueHistorySymbols.map((sym) => (
                          <option key={sym} value={sym}>
                            {sym}
                          </option>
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
                      <span className="font-mono text-slate-400">
                        {filteredTrades.length} trade(s)
                        {selectedTradeIds.length > 0 ? ` · ${selectedTradeIds.length} selected` : ""}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {filteredTrades.length > 0 && (
                        <button
                          type="button"
                          onClick={exportCsv}
                          className="px-3 py-1.5 rounded-lg bg-[#07090E] hover:bg-cyan-500/10 border border-white/10 hover:border-cyan-500/35 text-xs font-semibold text-slate-300 hover:text-[#00F0FF] flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Export CSV
                        </button>
                      )}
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
                      {closedTrades.length > 0 && (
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
                          Clear All
                        </button>
                      )}
                    </div>
                  </div>

                  {filteredTrades.length === 0 ? (
                    <div className="text-center py-10 text-xs text-slate-400">
                      {closedTrades.length === 0 ? "No settled binary contracts yet." : "No trades match the selected filters."}
                    </div>
                  ) : (
                    <>
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-slate-400 border-b border-white/10">
                          <th className="pb-2.5 pr-2 w-8">
                            <input
                              type="checkbox"
                              checked={
                                pagedTrades.length > 0 &&
                                pagedTrades.every((t) => selectedTradeIds.includes(t.id))
                              }
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedTradeIds((prev) =>
                                    Array.from(new Set([...prev, ...pagedTrades.map((t) => t.id)]))
                                  );
                                } else {
                                  const pageIds = new Set(pagedTrades.map((t) => t.id));
                                  setSelectedTradeIds((prev) => prev.filter((id) => !pageIds.has(id)));
                                }
                              }}
                              className="rounded border-slate-700 bg-slate-900 text-cyan-400 cursor-pointer"
                              title="Select Page"
                            />
                          </th>
                          <th className="pb-2.5">Date &amp; Time</th>
                          <th className="pb-2.5">Symbol</th>
                          <th className="pb-2.5">TF</th>
                          <th className="pb-2.5">Side</th>
                          <th className="pb-2.5">Entry → Exit</th>
                          <th className="pb-2.5">Stake / PnL</th>
                          {mtgVisible && (
                            <th className="pb-2.5 text-amber-300">MTG Recovery (S1–S3)</th>
                          )}
                          <th className="pb-2.5">Strategy</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                        {pagedTrades.map((t) => {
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
                              <td className="py-2.5 text-slate-400 whitespace-nowrap">
                                {new Date(t.settledTime).toLocaleString([], {
                                  month: "short",
                                  day: "2-digit",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  second: "2-digit",
                                })}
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
                              {mtgVisible && (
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
                              )}
                              <td className="py-2.5 font-sans text-slate-300">{t.strategy}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>

                    {totalPages > 1 && (
                      <div className="flex items-center justify-between pt-3 border-t border-white/10 text-xs text-slate-400">
                        <span className="font-mono">
                          Page {safePage} of {totalPages}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={safePage <= 1}
                            onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                            className="p-1.5 rounded-lg border border-white/10 bg-[#07090E] text-slate-300 hover:text-white disabled:opacity-40"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={safePage >= totalPages}
                            onClick={() => setHistoryPage((p) => Math.min(totalPages, p + 1))}
                            className="p-1.5 rounded-lg border border-white/10 bg-[#07090E] text-slate-300 hover:text-white disabled:opacity-40"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}
                    </>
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
