"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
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
  Volume2,
  VolumeX,
  Bell,
  Key,
  ChevronDown,
} from "lucide-react";
import {
  announceGoldOrder,
  playGoldSound,
  registerPwaServiceWorker,
  requestBrowserPushPermission,
  speakGoldEvent,
  triggerBrowserNotification,
} from "@/lib/goldSound";
import { GoldLiveChart } from "@/components/gold-portal/GoldLiveChart";
import { GoldMarketAnalyst } from "@/components/gold-portal/GoldMarketAnalyst";
import { GoldBottomDock, DockTabId } from "@/components/gold-portal/GoldBottomDock";
import { InfoTooltip } from "@/components/gold-portal/InfoTooltip";
import {
  DEFAULT_INDICATOR_SETTINGS,
  IndicatorSettings,
  mergeGoldCandles,
  normalizeGoldCandles,
} from "@/lib/goldIndicators";
import type {
  CTraderPosition,
  GoldCandle,
} from "@/lib/ctrader";
import {
  ALL_GOLD_STRATEGIES,
  INTRADAY_GOLD_STRATEGIES,
  SCALP_GOLD_STRATEGIES,
  RECOMMENDED_SWING_STRATEGIES,
  RETIRED_STRATEGIES,
  STRATEGY_VERDICT_NOTE,
  VERIFIED_STRATEGY_BADGES,
  type GoldTimeframe,
} from "@/lib/goldConstants";
import { DEFAULT_SCALP_SETTINGS } from "@/lib/goldScalping";
import {
  AUTO_SCAN_TIMEFRAMES,
  buildAutoScanMatrixAndSummary,
  targetBarsForYears,
  type StrategyScanSummaryRow,
  type StrategyTfScanCell,
} from "@/lib/goldAutoScan";
import type {
  BotExecutionMode,
  GoldAuditEntry,
  GoldPortalConfig,
  GoldSignal,
  MtfOverview,
  SignalFrequencyMode,
} from "@/lib/goldEngine";

export default function GoldTradingPortalPage() {
  const [config, setConfig] = useState<GoldPortalConfig | null>(null);
  const [candles, setCandles] = useState<GoldCandle[]>([]);
  const [telemetry, setTelemetry] = useState<any>(null);
  const [overview, setOverview] = useState<MtfOverview | null>(null);
  const [conflictSummary, setConflictSummary] = useState<string | null>(null);
  const [activeSignals, setActiveSignals] = useState<GoldSignal[]>([]);
  const [readiness, setReadiness] = useState<any>(null);
  const [tradeStatus, setTradeStatus] = useState<any>(null);
  const [styleStats, setStyleStats] = useState<any>(null);
  const [signalHistory, setSignalHistory] = useState<GoldSignal[]>([]);
  const [auditLog, setAuditLog] = useState<GoldAuditEntry[]>([]);

  const [chartMode, setChartMode] = useState<"engine" | "tradingview">("engine");
  const [workspaceView, setWorkspaceView] = useState<"desk" | "analyst">("desk");
  const [dockTab, setDockTab] = useState<DockTabId>("positions");
  const [rightTab, setRightTab] = useState<"ticket" | "strategy" | "demo_news">("ticket");
  const [settingsSubTab, setSettingsSubTab] = useState<"style" | "strategies" | "safety">("style");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const headerMenusRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (headerMenusRef.current && !headerMenusRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
        setUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  // Stage 4: Local Demo, News & Backtester State
  const [localDemo, setLocalDemo] = useState<any>(null);
  const [newsState, setNewsState] = useState<any>(null);
  const [newsEvents, setNewsEvents] = useState<any[]>([]);
  const [orderType, setOrderType] = useState<"MARKET" | "LIMIT" | "STOP">("MARKET");
  const [triggerPrice, setTriggerPrice] = useState<string>("");
  const [btStrategy, setBtStrategy] = useState<string>("SELECTED");
  const [btTimeframe, setBtTimeframe] = useState<"1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d">("15m");
  const [btCandlesLimit, setBtCandlesLimit] = useState<number>(10000);
  const [btLoading, setBtLoading] = useState(false);
  const [btResult, setBtResult] = useState<any>(null);
  const [btComparisons, setBtComparisons] = useState<any[]>([]);
  const [btSuite, setBtSuite] = useState<any[]>([]);
  const [btAutoScan, setBtAutoScan] = useState<any>(null);
  const [savedReports, setSavedReports] = useState<any[]>([]);
  const [activeReportId, setActiveReportId] = useState<string | null>(null);
  const [btProgress, setBtProgress] = useState<{
    active: boolean;
    phase: "candles" | "strategies" | "done";
    pct: number;
    label: string;
    detail: string;
  } | null>(null);
  const btAbortRef = useRef(false);
  const configVersionRef = useRef(0);
  const configInFlightRef = useRef(0);
  const lastConfigEditAtRef = useRef(0);
  const [presets, setPresets] = useState<any[]>([]);
  const [presetNameInput, setPresetNameInput] = useState("");
  const [presetBusy, setPresetBusy] = useState(false);
  const [stratScanScope, setStratScanScope] = useState<"INTRADAY" | "SCALPING" | "BOTH">("INTRADAY");
  const [stratScanTfs, setStratScanTfs] = useState<GoldTimeframe[]>(["15m", "30m", "1h"]);
  const [stratScanYears, setStratScanYears] = useState<1 | 2 | 3 | 5>(5);
  const [stratScanMinWinRate, setStratScanMinWinRate] = useState<number>(50);
  const [stratScanProgress, setStratScanProgress] = useState<{
    active: boolean;
    pct: number;
    label: string;
    detail: string;
  } | null>(null);
  const [stratScanSummary, setStratScanSummary] = useState<StrategyScanSummaryRow[]>([]);
  const stratScanAbortRef = useRef(false);
  const [dismissedGuardId, setDismissedGuardId] = useState<string | null>(null);

  // Historical Chart State (5,000 - 10,000+ candles)
  const [chartCandles, setChartCandles] = useState<GoldCandle[]>([]);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [candleSource, setCandleSource] = useState<string>("Binance Futures (XAUUSDT)");
  const [jumpDate, setJumpDate] = useState<string>("");
  const [focusTimestamp, setFocusTimestamp] = useState<number | null>(null);
  const [selectedTf, setSelectedTf] = useState<"1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d">("5m");
  const selectedTfRef = useRef(selectedTf);
  selectedTfRef.current = selectedTf;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chartCandlesTfRef = useRef<string>("");
  const lastLiveChartFetchRef = useRef<number>(0);
  // Consecutive polls where the engine feed diverged from the chart by >0.5%. After a few in a
  // row the feed (not the chart) is considered truth, so a diverged chart self-heals instead of
  // freezing until a manual reload.
  const divergedPollsRef = useRef(0);
  const [indicators, setIndicators] = useState<IndicatorSettings>(DEFAULT_INDICATOR_SETTINGS);
  const [showIndicatorsModal, setShowIndicatorsModal] = useState(false);
  const [showProvidersModal, setShowProvidersModal] = useState(false);
  const [providersList, setProvidersList] = useState<any[]>([]);
  const [binanceInfo, setBinanceInfo] = useState<any>(null);
  const [showBinanceModal, setShowBinanceModal] = useState(false);
  const [bnLabel, setBnLabel] = useState("Binance Sub-Account ($20)");
  const [bnApiKey, setBnApiKey] = useState("");
  const [bnSecret, setBnSecret] = useState("");
  const [bnIsDemo, setBnIsDemo] = useState(false);
  const [bnLeverage, setBnLeverage] = useState(20);
  const [bnLeverageInput, setBnLeverageInput] = useState("20");
  const [bnMarginType, setBnMarginType] = useState<"ISOLATED" | "CROSSED">("ISOLATED");
  const [bnMaxMarginRatio, setBnMaxMarginRatio] = useState(1);
  const [bnMaxMarginInput, setBnMaxMarginInput] = useState("1");
  const [bnModalFeedback, setBnModalFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const showBinanceModalRef = useRef(false);
  showBinanceModalRef.current = showBinanceModal;


  const [goldUser, setGoldUser] = useState<{ id: string; name: string; email: string; role: string } | null>(null);
  const [riskSettings, setRiskSettings] = useState<Record<string, any> | null>(null);
  const [riskMsg, setRiskMsg] = useState("");
  const [riskSaving, setRiskSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/gold-auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (alive && d?.authenticated && d.user) setGoldUser(d.user);
      })
      .catch(() => {});
    fetch("/api/gold-portal/risk")
      .then((r) => r.json())
      .then((j) => {
        if (alive && j?.success) setRiskSettings(j.settings);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const saveRiskSettings = async () => {
    if (!riskSettings) return;
    setRiskSaving(true);
    try {
      const res = await fetch("/api/gold-portal/risk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(riskSettings),
      });
      const j = await res.json();
      if (j?.success) {
        setRiskSettings(j.settings);
        setRiskMsg("Saved and enforced server-side");
      } else {
        setRiskMsg(j?.error || "Save failed");
      }
    } catch (err: any) {
      setRiskMsg(err?.message || "Save failed");
    }
    setRiskSaving(false);
    setTimeout(() => setRiskMsg(""), 5000);
  };

  const [mt5Info, setMt5Info] = useState<any>(null);
  const [showMt5Modal, setShowMt5Modal] = useState(false);
  const [mt5Login, setMt5Login] = useState("");
  const [mt5Password, setMt5Password] = useState("");
  const [mt5Server, setMt5Server] = useState("");
  const [mt5Symbol, setMt5Symbol] = useState("");
  const [mt5Label, setMt5Label] = useState("");
  const [mt5BridgeUrl, setMt5BridgeUrl] = useState("");
  const [mt5BridgeToken, setMt5BridgeToken] = useState("");
  const [mt5ModalFeedback, setMt5ModalFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [mt5Busy, setMt5Busy] = useState(false);
  const [exnessInfo, setExnessInfo] = useState<any>(null);
  const [showExnessModal, setShowExnessModal] = useState(false);
  const [exnApiKey, setExnApiKey] = useState("");
  const [exnSecretKey, setExnSecretKey] = useState("");
  const [exnAccountId, setExnAccountId] = useState("");
  const [exnGatewayUrl, setExnGatewayUrl] = useState("https://api.exness.com");
  const [exnSymbol, setExnSymbol] = useState("XAUUSD");
  const [exnLabel, setExnLabel] = useState("Exness Gold");
  const [exnIsDemo, setExnIsDemo] = useState(true);
  const [exnModalFeedback, setExnModalFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [exnBusy, setExnBusy] = useState(false);
  const [bnModalTab, setBnModalTab] = useState<"account" | "connect">("account");
  const [bnSizeUnit, setBnSizeUnit] = useState<"XAU" | "USD">("XAU");
  const [bnUsdAmount, setBnUsdAmount] = useState(100);
  const [bnBusy, setBnBusy] = useState(false);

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
  const [hoveredOrderSide, setHoveredOrderSide] = useState<"BUY" | "SELL" | null>(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    try {
      const savedSound = localStorage.getItem("gold_portal_sound");
      if (savedSound === "false") setSoundEnabled(false);
      if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
    } catch {}
  }, []);

  const [pushPerm, setPushPerm] = useState<string>("default");
  useEffect(() => {
    void registerPwaServiceWorker();
    if (typeof window !== "undefined" && "Notification" in window) {
      setPushPerm(Notification.permission);
    }
  }, []);

  const prevPositionsRef = useRef<Map<string, "BUY" | "SELL"> | null>(null);
  const announcedEventsRef = useRef<Map<string, number>>(new Map());

  const triggerOrderVoice = useCallback(
    (action: "placed" | "closed", side: "BUY" | "SELL", dedupeKey?: string) => {
      const now = Date.now();
      if (dedupeKey) {
        const last = announcedEventsRef.current.get(dedupeKey);
        if (last && now - last < 15000) return;
        announcedEventsRef.current.set(dedupeKey, now);
      }
      announceGoldOrder(action, side, soundEnabled);
    },
    [soundEnabled]
  );

  const showToast = useCallback((type: "ok" | "err", text: string) => {
    setToast({ type, text });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 5000);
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
        if (tf !== selectedTfRef.current) return;
        if (data.success && Array.isArray(data.candles)) {
          chartCandlesTfRef.current = tf;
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
        if (selectedTf !== selectedTfRef.current) return;
        setChartCandles((prev) => {
          if (chartCandlesTfRef.current !== selectedTf) return prev;
          // Keep the loaded candles as the authority, fill only missing older slots.
          return mergeGoldCandles(prev, data.candles, selectedTf);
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
      const reqStartVersion = configVersionRef.current;
      const engineRes = await fetch(`/api/gold-portal/engine?timeframe=${activeTf}`, {
        cache: "no-store",
      });

      if (engineRes.ok) {
        const e = await engineRes.json();
        if (
          e.config &&
          configVersionRef.current === reqStartVersion &&
          configInFlightRef.current === 0 &&
          Date.now() - lastConfigEditAtRef.current > 4000
        ) {
          setConfig(e.config);
        }
        // The engine result is produced by the background worker for its configured timeframe.
        // If the user just switched timeframes, the freshest cycle may still be on the old one —
        // don't paint the wrong timeframe's candles or overview.
        const engineTf = e.config?.timeframe;
        const tfMatches = !engineTf || engineTf === activeTf;
        if (Array.isArray(e.candles) && e.candles.length > 0 && activeTf === selectedTfRef.current && tfMatches) {
          setCandles(e.candles);
          // Merge latest live candles into full historical chartCandles without mixing timeframes or prices
          setChartCandles((prev) => {
            const incoming = normalizeGoldCandles(e.candles, activeTf);
            if (incoming.length === 0) return prev;
            if (prev.length === 0 || chartCandlesTfRef.current !== activeTf) {
              chartCandlesTfRef.current = activeTf;
              return incoming;
            }
            const prevLast = prev[prev.length - 1];
            const incomingLast = incoming[incoming.length - 1];
            // Never stitch a different feed (or a stale print) onto this chart.
            const diverged =
              prevLast.close > 0 &&
              incomingLast.close > 0 &&
              Math.abs(incomingLast.close - prevLast.close) / prevLast.close > 0.005;
            if (diverged) {
              divergedPollsRef.current += 1;
              // A persistent divergence means the engine moved to a different feed: adopt it
              // rather than keeping a frozen chart. A single bad print is still ignored.
              if (divergedPollsRef.current >= 4) {
                divergedPollsRef.current = 0;
                return incoming;
              }
              return prev;
            }
            divergedPollsRef.current = 0;
            // Live engine candles win for their slots; older history stays untouched.
            return mergeGoldCandles(incoming, prev, activeTf);
          });
        } else if (
          activeTf === selectedTfRef.current &&
          Date.now() - lastLiveChartFetchRef.current > 9000
        ) {
          // Engine runs on v12 timeframes (e.g. 11m) while the chart may show 1m/5m/15m.
          // Poll latest candles for the displayed chart TF so the chart stays live automatically.
          lastLiveChartFetchRef.current = Date.now();
          fetch(`/api/gold-portal/candles?timeframe=${activeTf}&limit=120`, { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (!d?.success || !Array.isArray(d.candles) || d.candles.length === 0) return;
              if (activeTf !== selectedTfRef.current) return;
              setChartCandles((prev) => {
                const incoming = normalizeGoldCandles(d.candles, activeTf);
                if (incoming.length === 0) return prev;
                if (prev.length === 0 || chartCandlesTfRef.current !== activeTf) {
                  chartCandlesTfRef.current = activeTf;
                  return incoming;
                }
                return mergeGoldCandles(incoming, prev, activeTf);
              });
            })
            .catch(() => {});
        }
        if (e.telemetry && activeTf === selectedTfRef.current) setTelemetry(e.telemetry);
        if (e.overview && tfMatches && activeTf === selectedTfRef.current) setOverview(e.overview);
        if (e.news) setNewsState(e.news);
        if (e.localDemo) setLocalDemo(e.localDemo);
        if (e.exness) setExnessInfo(e.exness);
        if (e.mt5) setMt5Info(e.mt5);
        if (e.binance) {
          setBinanceInfo(e.binance);
          if (!showBinanceModalRef.current) {
            if (e.binance.leverage) {
              setBnLeverage(e.binance.leverage);
              setBnLeverageInput(String(e.binance.leverage));
            }
            if (e.binance.marginType) setBnMarginType(e.binance.marginType);
            if (e.binance.maxMarginRatioPct !== undefined) {
              setBnMaxMarginRatio(e.binance.maxMarginRatioPct);
              setBnMaxMarginInput(String(e.binance.maxMarginRatioPct));
            }
          }
        }
        setConflictSummary(e.conflictSummary || null);
        if (e.activeSignals) setActiveSignals(e.activeSignals);
        if (e.readiness !== undefined) setReadiness(e.readiness);
        if (e.tradeStatus !== undefined) setTradeStatus(e.tradeStatus);
        if (e.styleStats !== undefined) setStyleStats(e.styleStats);
        if (e.signalHistory) setSignalHistory(e.signalHistory);
        if (e.auditLog) setAuditLog(e.auditLog);
        if (e.autoActionMsg) {
          showToast("ok", e.autoActionMsg);
          const autoSide: "BUY" | "SELL" = /\bSELL\b/i.test(e.autoActionMsg) ? "SELL" : "BUY";
          triggerOrderVoice("placed", autoSide, `auto_${e.autoActionMsg}`);
          triggerBrowserNotification("Gold Portal Auto-Trade", e.autoActionMsg);
        }
      }
    } catch {
      // silent background poll retry
    }
  }, [showToast, selectedTf]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("view") === "analyst") {
      setWorkspaceView("analyst");
    }
    if (params.get("connected") === "1") {
      showToast("ok", "cTrader account connected.");
      window.history.replaceState({}, "", "/gold-trading");
    } else if (params.get("auth_error")) {
      showToast("err", `cTrader OAuth error: ${params.get("auth_error")}`);
      window.history.replaceState({}, "", "/gold-trading");
    }

    const savedTf = localStorage.getItem("gold_portal_timeframe") as any;
    const validTfs = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"];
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

  const handleTimeframeChange = async (tf: "1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d") => {
    setSelectedTf(tf);
    selectedTfRef.current = tf;
    chartCandlesTfRef.current = "";
    divergedPollsRef.current = 0;
    setChartCandles([]);
    localStorage.setItem("gold_portal_timeframe", tf);
    setJumpDate("");
    setFocusTimestamp(null);
    await Promise.all([
      loadHistoricalCandles(tf, { limit: 5000 }),
      updateConfig({ timeframe: tf }),
    ]);
  };

  const updateConfig = async (patch: Partial<GoldPortalConfig>, notify = false) => {
    const myVersion = ++configVersionRef.current;
    lastConfigEditAtRef.current = Date.now();
    configInFlightRef.current += 1;
    setConfig((prev) =>
      prev
        ? {
            ...prev,
            ...patch,
            ...(patch.scalpSettings
              ? { scalpSettings: { ...prev.scalpSettings, ...patch.scalpSettings } }
              : {}),
          }
        : prev
    );
    try {
      const res = await fetch("/api/gold-portal/engine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (data.success && data.config) {
        if (configVersionRef.current === myVersion) {
          setConfig(data.config);
        }
        if (
          patch.allowAsianSession !== undefined ||
          patch.allowLondonSession !== undefined ||
          patch.allowNySession !== undefined ||
          patch.maxSpreadUsd !== undefined ||
          patch.maxOpenPositions !== undefined ||
          patch.maxDailyLossPct !== undefined
        ) {
          void fetch("/api/gold-portal/risk", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              maxSpreadUsd: data.config.maxSpreadUsd,
              maxOpenPositions: data.config.maxOpenPositions,
              maxDailyLossPct: data.config.maxDailyLossPct,
              session: {
                allowAsian: data.config.allowAsianSession,
                allowLondon: data.config.allowLondonSession,
                allowNewYork: data.config.allowNySession,
              },
            }),
          }).catch(() => {});
        }
        if (notify) {
          showToast("ok", "Strategy & Engine settings saved!");
        }
        refreshPortal(data.config.timeframe);
      } else if (notify) {
        showToast("err", data.error || "Failed to save settings");
      }
    } catch (err: any) {
      if (notify) {
        showToast("err", err?.message || "Failed to save settings");
      }
    } finally {
      configInFlightRef.current = Math.max(0, configInFlightRef.current - 1);
      lastConfigEditAtRef.current = Date.now();
    }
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

  const applySavedReport = useCallback((rep: any) => {
    if (!rep) return;
    setActiveReportId(rep.id || null);
    if (rep.mode === "auto_scan" && rep.autoScan) {
      setBtAutoScan(rep.autoScan);
      setBtSuite([]);
      setBtComparisons([]);
      setBtResult(null);
    } else if (rep.mode === "compare_suite" && rep.suite) {
      setBtSuite(rep.suite);
      setBtComparisons([]);
      setBtResult(null);
      setBtAutoScan(null);
    } else if ((rep.mode === "compare_all" || rep.mode === "progressive_scan") && rep.comparisons) {
      setBtComparisons(rep.comparisons);
      setBtSuite([]);
      setBtResult(null);
      setBtAutoScan(null);
    } else if (rep.result) {
      setBtResult(rep.result);
      setBtComparisons([]);
      setBtSuite([]);
      setBtAutoScan(null);
    }
  }, []);

  const persistBacktestReport = useCallback(async (payload: {
    mode: "combined" | "compare_all" | "compare_suite" | "auto_scan" | "progressive_scan";
    timeframe: string;
    candleCount: number;
    fromDate: string;
    toDate: string;
    dataSource?: string;
    label: string;
    result?: any;
    comparisons?: any[];
    suite?: any[];
    autoScan?: any;
  }) => {
    try {
      const r = await fetch("/api/gold-portal/backtest-reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", ...payload }),
      });
      const d = await r.json();
      if (d?.success && Array.isArray(d.reports)) {
        setSavedReports(d.reports);
        if (d.saved?.id) setActiveReportId(d.saved.id);
      }
    } catch {}
  }, []);

  useEffect(() => {
    fetch("/api/gold-portal/presets", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && Array.isArray(d.presets)) setPresets(d.presets);
      })
      .catch(() => {});
    fetch("/api/gold-portal/backtest-reports", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && Array.isArray(d.reports) && d.reports.length > 0) {
          setSavedReports(d.reports);
          applySavedReport(d.reports[0]);
        }
      })
      .catch(() => {});
  }, [applySavedReport]);

  const runBacktest = async (
    mode: "combined" | "compare_all" | "compare_suite" | "auto_scan",
    opts?: { frequency?: "BALANCED" | "AGGRESSIVE" | "CONSERVATIVE"; minConfirmingStrategies?: number }
  ) => {
    setBtLoading(true);
    try {
      const res = await fetch("/api/gold-portal/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          timeframe: btTimeframe,
          candleLimit: btCandlesLimit,
          frequency: opts?.frequency || config?.frequency || "BALANCED",
          minConfirmingStrategies: opts?.minConfirmingStrategies ?? config?.minConfirmingStrategies ?? 1,
          strategies:
            btStrategy === "SELECTED"
              ? config?.strategiesByTimeframe?.[btTimeframe] ?? config?.enabledStrategies
              : [btStrategy],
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
      if (mode === "auto_scan") {
        setBtAutoScan(data);
        setBtSuite([]);
        setBtComparisons([]);
        setBtResult(null);
        const firstTf = data.tfResults?.[0];
        void persistBacktestReport({
          mode: "auto_scan",
          timeframe: (data.scannedTimeframes || ["3m", "5m", "15m"]).join("/"),
          candleCount: firstTf?.candleCount || 0,
          fromDate: firstTf?.fromDate || "",
          toDate: firstTf?.toDate || "",
          dataSource: firstTf?.source,
          label: `Auto-Scan (${(data.scannedTimeframes || []).join("/")}) • ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
          autoScan: data,
        });
      } else if (mode === "compare_suite") {
        setBtSuite(data.suite || []);
        setBtComparisons([]);
        setBtResult(null);
        setBtAutoScan(null);
        const lastBlock = (data.suite || [])[(data.suite || []).length - 1];
        void persistBacktestReport({
          mode: "compare_suite",
          timeframe: btTimeframe,
          candleCount: lastBlock?.barCount || 0,
          fromDate: lastBlock?.fromDate || "",
          toDate: lastBlock?.toDate || "",
          dataSource: data.dataSource,
          label: `${btTimeframe} Suite (${(lastBlock?.barCount || 0).toLocaleString()} bars)`,
          suite: data.suite || [],
        });
      } else if (mode === "compare_all") {
        setBtComparisons(data.comparisons || []);
        setBtSuite([]);
        setBtResult(null);
        setBtAutoScan(null);
        void persistBacktestReport({
          mode: "compare_all",
          timeframe: btTimeframe,
          candleCount: data.candleCount || 0,
          fromDate: data.fromDate || "",
          toDate: data.toDate || "",
          dataSource: data.dataSource,
          label: `${btTimeframe} Compare 34 (${Number(data.candleCount || 0).toLocaleString()} bars)`,
          comparisons: data.comparisons || [],
        });
      } else {
        const resObj = data.result || (data.overall ? data : null);
        setBtResult(resObj);
        setBtComparisons([]);
        setBtSuite([]);
        setBtAutoScan(null);
        if (resObj) {
          void persistBacktestReport({
            mode: "combined",
            timeframe: btTimeframe,
            candleCount: resObj.candleCount || 0,
            fromDate: resObj.fromDate || "",
            toDate: resObj.toDate || "",
            dataSource: data.dataSource,
            label: `${btTimeframe} ${btStrategy === "SELECTED" ? "Combined" : btStrategy} (${Number(resObj.candleCount || 0).toLocaleString()} bars)`,
            result: resObj,
          });
        }
      }
    } finally {
      setBtLoading(false);
    }
  };

  const runProgressiveDeepBacktest = async (opts?: {
    frequency?: "BALANCED" | "AGGRESSIVE" | "CONSERVATIVE";
  }) => {
    btAbortRef.current = false;
    setBtComparisons([]);
    setBtSuite([]);
    setBtResult(null);
    setBtAutoScan(null);

    const targetBars = btCandlesLimit;
    const datasetId = `ds_${btTimeframe}_${Date.now()}`;
    let totalBars = 0;
    let endTimeSec: number | undefined = undefined;
    let fromDate = "";
    let toDate = "";
    let sourceLabel = "";

    try {
      setBtProgress({
        active: true,
        phase: "candles",
        pct: 2,
        label: `Loading ${btTimeframe} Candles`,
        detail: `Starting chunked download (0 / ${targetBars.toLocaleString()} bars)...`,
      });

      const maxChunks = Math.ceil(targetBars / 5000) + 2;
      for (let step = 0; step < maxChunks; step++) {
        if (btAbortRef.current) {
          setBtProgress(null);
          showToast("err", "Deep scan stopped by user.");
          return;
        }
        const res: Response = await fetch("/api/gold-portal/backtest-progressive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "fetch_chunk",
            datasetId,
            timeframe: btTimeframe,
            chunkSize: 5000,
            endTimeSec,
          }),
        });
        const d: any = await res.json();
        if (!d.success) {
          throw new Error(d.error || "Failed to load candle chunk");
        }
        totalBars = Number(d.totalBars || 0);
        fromDate = d.fromDate || fromDate;
        toDate = d.toDate || toDate;
        sourceLabel = d.source || sourceLabel;
        const pct = Math.min(100, Math.max(5, Math.round((totalBars / targetBars) * 100)));
        setBtProgress({
          active: true,
          phase: "candles",
          pct,
          label: `Loading ${btTimeframe} Candles`,
          detail: `${totalBars.toLocaleString()} / ${targetBars.toLocaleString()} bars (${fromDate} → ${toDate}) • ${sourceLabel}`,
        });

        if (totalBars >= targetBars || !d.hasMoreHistory || !d.oldestTimestamp) break;
        if (endTimeSec !== undefined && Number(d.oldestTimestamp) >= endTimeSec) break;
        endTimeSec = Number(d.oldestTimestamp) - 1;
      }

      if (totalBars < 120) {
        throw new Error("Not enough candles loaded for backtesting.");
      }

      const deepScanPool =
        btTimeframe === "1m" || btTimeframe === "3m" ? SCALP_GOLD_STRATEGIES : INTRADAY_GOLD_STRATEGIES;
      const collected: any[] = [];
      for (let i = 0; i < deepScanPool.length; i++) {
        if (btAbortRef.current) {
          setBtProgress(null);
          showToast("err", `Deep scan stopped after ${i}/${deepScanPool.length} strategies.`);
          return;
        }
        const st = deepScanPool[i];
        const pct = Math.round(((i + 1) / deepScanPool.length) * 100);
        setBtProgress({
          active: true,
          phase: "strategies",
          pct,
          label: `Analyzing Strategy ${i + 1} / ${deepScanPool.length}`,
          detail: `Testing ${st.name} on ${totalBars.toLocaleString()} ${btTimeframe} bars (${fromDate} → ${toDate})`,
        });

        const res = await fetch("/api/gold-portal/backtest-progressive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "run_strategy",
            datasetId,
            strategyId: st.id,
            frequency: opts?.frequency || config?.frequency || "BALANCED",
            startingBalance: localDemo?.settings?.startingBalance || 10000,
            leverage: localDemo?.settings?.leverage || 100,
            riskPct: config?.riskPerTradePct || 1.0,
            spreadUsd: localDemo?.settings?.spreadUsd ?? 0.25,
            commissionPerLot: localDemo?.settings?.commissionPerLot ?? 6.0,
            slippageUsd: localDemo?.settings?.slippageUsd ?? 0.08,
          }),
        });
        const d = await res.json();
        if (d.success && d.comparison) {
          collected.push(d.comparison);
          setBtComparisons([...collected].sort((a, b) => b.recencyScore - a.recencyScore));
        }
      }

      setBtProgress({
        active: false,
        phase: "done",
        pct: 100,
        label: `Deep Scan Complete (${deepScanPool.length}/${deepScanPool.length})`,
        detail: `Tested ${totalBars.toLocaleString()} ${btTimeframe} bars (${fromDate} → ${toDate}) • ${sourceLabel}`,
      });
      const sortedCollected = [...collected].sort((a, b) => b.recencyScore - a.recencyScore);
      void persistBacktestReport({
        mode: "progressive_scan",
        timeframe: btTimeframe,
        candleCount: totalBars,
        fromDate,
        toDate,
        dataSource: sourceLabel,
        label: `${btTimeframe} Deep Scan (${totalBars.toLocaleString()} bars)`,
        comparisons: sortedCollected,
      });
      showToast("ok", `Deep Scan finished & saved (${totalBars.toLocaleString()} ${btTimeframe} bars)!`);
    } catch (err: any) {
      setBtProgress(null);
      showToast("err", err?.message || "Deep scan failed");
    }
  };

  const exnessActive = Boolean(exnessInfo?.connected && exnessInfo?.enabled && exnessInfo?.snapshot);
  const mt5Active = !exnessActive && Boolean(mt5Info?.connected && mt5Info?.enabled && mt5Info?.snapshot);
  const binanceActive = !exnessActive && !mt5Active && Boolean(binanceInfo?.connected && binanceInfo?.enabled && binanceInfo?.snapshot);
  const localDemoActive = !exnessActive && !mt5Active && !binanceActive;

  const executeOrder = async (
    side: "BUY" | "SELL",
    lots = orderLots,
    slDist = slDistance,
    tpDist = tpDistance,
    comment = "GoldPortalManual"
  ) => {
    if (orderType !== "MARKET" && !localDemoActive) {
      showToast("err", "Pending LIMIT/STOP orders are only supported on Local Demo. Switch to MARKET or Local Demo.");
      return;
    }
    const cid = `m-${side}-${lots}-${Math.round(slDist * 10)}-${Math.round(tpDist * 10)}-${Math.floor(Date.now() / 15000)}`;
    setOrderBusy(true);
    try {
      if (exnessActive) {
        const res = await fetch("/api/gold-portal/exness", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "order",
            cid,
            source: "manual",
            side,
            lots,
            slDistance: slDist,
            tpDistance: tpDist,
            strategy: comment.startsWith("Sig:") ? comment.replace("Sig:", "") : "Manual",
            entryPrice: liveBid,
          }),
        });
        const data = await res.json();
        if (data.success && data.confirmed === false) {
          const msg = `${side} ${data.lots} lots sent to Exness, waiting for final confirmation. Refresh before retrying.`;
          showToast("err", msg);
          refreshPortal(selectedTf);
        } else if (data.success) {
          const msg = `${side} ${data.lots} lots ${exnessInfo.symbol || "XAUUSD"} filled on ${exnessInfo.label} @ $${Number(data.price || 0).toFixed(2)}`;
          showToast("ok", msg);
          triggerOrderVoice("placed", side, `manual_open_${side}`);
          triggerBrowserNotification("Exness Order Filled", msg);
          refreshPortal(selectedTf);
        } else {
          showToast("err", data.error || "Exness order rejected");
        }
      } else if (mt5Active) {
        const res = await fetch("/api/gold-portal/mt5", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "order",
            // Bucketed client order id: a double click or a retried request within 15s returns
            // the same fill instead of opening a second position.
            cid,
            source: "manual",
            side,
            lots,
            slDistance: slDist,
            tpDistance: tpDist,
            strategy: comment.startsWith("Sig:") ? comment.replace("Sig:", "") : "Manual",
            entryPrice: liveBid,
          }),
        });
        const data = await res.json();
        if (data.success && data.confirmed === false) {
          const msg = `${side} ${data.lots} lots sent, but the broker did not confirm the position yet. Check the ticket list before retrying.`;
          showToast("err", msg);
          refreshPortal(selectedTf);
        } else if (data.success) {
          const msg = `${side} ${data.lots} lots ${mt5Info.symbol || "XAUUSD"} filled on ${mt5Info.label} @ $${Number(data.price || 0).toFixed(2)} (SL $${Number(data.sl || 0).toFixed(2)} / TP $${Number(data.tp || 0).toFixed(2)})`;
          showToast("ok", msg);
          triggerOrderVoice("placed", side, `manual_open_${side}`);
          triggerBrowserNotification("MT5 Order Filled", msg);
          refreshPortal(selectedTf);
        } else {
          showToast("err", data.error || "MT5 order failed");
        }
      } else if (binanceActive) {
        const res = await fetch("/api/gold-portal/binance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "order",
            cid,
            side,
            qtyOz: bnSizeUnit === "XAU" ? lots : undefined,
            usdAmount: bnSizeUnit === "USD" ? bnUsdAmount : undefined,
            slDistance: slDist,
            tpDistance: tpDist,
            strategy: comment.startsWith("Sig:") ? comment.replace("Sig:", "") : "Manual",
            entryPrice: liveBid,
          }),
        });
        const data = await res.json();
        if (data.success) {
          const msg = `${side} ${data.quantity} oz XAUUSDT filled on ${binanceInfo.label}!`;
          showToast("ok", msg);
          triggerOrderVoice("placed", side, `manual_open_${side}`);
          triggerBrowserNotification("Binance Order Filled", msg);
          refreshPortal(selectedTf);
        } else {
          showToast("err", data.error || "Binance order failed");
        }
      } else {
        // Execute on Persistent Local Demo Account
        const isPending = orderType !== "MARKET";
        const payload = isPending
          ? {
              action: "pending",
              cid,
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
          const msg = isPending
            ? `Placed ${orderType} ${side} ${lots} lots @ $${triggerPrice || liveBid} (Local Demo)`
            : `${side} ${lots} lots XAUUSD filled on Local Demo!`;
          showToast("ok", msg);
          triggerOrderVoice("placed", side, `manual_open_${side}`);
          triggerBrowserNotification("Trade Placed", msg);
          refreshPortal(selectedTf);
        } else {
          showToast("err", data.error || "Local Demo order failed");
        }
      }
    } catch (err: any) {
      showToast("err", err?.message || "Order execution error");
    } finally {
      setOrderBusy(false);
    }
  };

  const closePos = async (pos: CTraderPosition, closePct = 100) => {
    setOrderBusy(true);
    try {
      if (exnessActive) {
        const res = await fetch("/api/gold-portal/exness", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "close", positionId: pos.positionId, closePct }),
        });
        const data = await res.json();
        if (data.success) {
          showToast("ok", `Closed ${closePct}% of Exness #${pos.positionId}`);
          triggerOrderVoice("closed", pos.side, `closed_${pos.positionId}`);
          refreshPortal(selectedTf);
        } else {
          showToast("err", data.error || "Failed to close Exness position");
        }
      } else if (mt5Active) {
        const res = await fetch("/api/gold-portal/mt5", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "close", positionId: pos.positionId, closePct }),
        });
        const data = await res.json();
        if (data.success) {
          showToast("ok", `Closed ${closePct}% of MT5 #${pos.positionId}`);
          triggerOrderVoice("closed", pos.side, `closed_${pos.positionId}`);
          refreshPortal(selectedTf);
        } else {
          showToast("err", data.error || "Failed to close MT5 position");
        }
      } else if (binanceActive) {
        const res = await fetch("/api/gold-portal/binance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "close", positionId: pos.positionId, side: pos.side, closePct }),
        });
        const data = await res.json();
        if (data.success) {
          showToast("ok", `Closed ${closePct}% of Binance XAUUSDT position`);
          triggerOrderVoice("closed", pos.side, `closed_${pos.positionId}`);
          refreshPortal(selectedTf);
        } else {
          showToast("err", data.error || "Failed to close Binance position");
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
          triggerOrderVoice("closed", pos.side, `closed_${pos.positionId}`);
          refreshPortal(selectedTf);
        } else {
          showToast("err", data.error || "Failed to close Local Demo position");
        }
      }
    } catch (err: any) {
      showToast("err", err?.message || "Failed to close position");
    } finally {
      setOrderBusy(false);
    }
  };

  const amendPosition = async (pos: CTraderPosition, newSl?: number, newTp?: number) => {
    const url = exnessActive
      ? "/api/gold-portal/exness"
      : mt5Active
      ? "/api/gold-portal/mt5"
      : binanceActive
      ? "/api/gold-portal/binance"
      : "/api/gold-portal/demo";
    setOrderBusy(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "amend",
          positionId: pos.positionId,
          stopLoss: newSl,
          takeProfit: newTp,
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(
          "ok",
          `Updated #${pos.positionId}: ${newTp ? `TP $${newTp.toFixed(2)}` : ""} ${newSl ? `SL $${newSl.toFixed(2)}` : ""}`.trim()
        );
        refreshPortal(selectedTf);
      } else {
        showToast("err", data.error || "Failed to update SL/TP");
      }
    } catch (err: any) {
      showToast("err", err?.message || "Failed to update SL/TP");
    } finally {
      setOrderBusy(false);
    }
  };

  const moveBreakeven = async (pos: CTraderPosition) => {
    const be = Number((pos.side === "BUY" ? pos.entryPrice + 0.2 : pos.entryPrice - 0.2).toFixed(2));
    await amendPosition(pos, be, pos.takeProfit);
  };

  const handleKillSwitch = async () => {
    setOrderBusy(true);
    try {
      const res = await fetch("/api/gold-portal/kill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ flatten: true, reason: "Manual kill switch" }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && (data?.failed ?? 0) === 0) {
        showToast("ok", "KILL SWITCH TRIGGERED: Bot disarmed & open positions closed.");
      } else if (data?.halted) {
        showToast("err", `Bot disarmed, but ${data?.failed ?? "some"} position close(s) failed — verify broker immediately!`);
      } else {
        showToast("err", data?.error || "Kill switch failed — verify bot mode and open positions!");
      }
      refreshPortal(selectedTf);
    } catch (err: any) {
      showToast("err", err?.message || "Kill switch request failed!");
    } finally {
      setOrderBusy(false);
    }
  };

  const syncAutoScanJob = useCallback(async (fromPoll = false) => {
    try {
      const res = await fetch("/api/gold-portal/auto-scan-job", { cache: "no-store" });
      const d = await res.json();
      const job = d?.job;
      if (!d?.success || !job || job.status === "IDLE") return;

      if (Array.isArray(job.summary) && job.summary.length > 0) {
        setStratScanSummary(job.summary);
      }

      if (job.status === "RUNNING") {
        setStratScanProgress({
          active: true,
          pct: Number(job.pct || 2),
          label: job.label || "Auto-Scanning...",
          detail: job.detail || "",
        });
      } else if (job.status === "COMPLETED") {
        setStratScanProgress({
          active: false,
          pct: 100,
          label: job.label || "Auto-Scan Complete",
          detail: job.detail || "",
        });
        if (fromPoll) {
          refreshPortal(selectedTf);
          showToast(
            "ok",
            job.appliedStrategies?.length > 0
              ? `Auto-Scan applied ${job.appliedStrategies.length} winning strategies across ${(job.appliedTimeframes || []).join("/")}!`
              : job.detail || "Auto-Scan complete."
          );
        }
      } else if (job.status === "STOPPED") {
        setStratScanProgress(null);
        if (fromPoll) showToast("err", "Strategy Auto-Scan stopped.");
      } else if (job.status === "FAILED") {
        setStratScanProgress(null);
        if (fromPoll) showToast("err", job.error || "Strategy Auto-Scan failed.");
      }
    } catch {
      // silent retry on next poll
    }
  }, [refreshPortal, selectedTf, showToast]);

  useEffect(() => {
    void syncAutoScanJob(false);
  }, [syncAutoScanJob]);

  useEffect(() => {
    if (!stratScanProgress?.active) return;
    const id = setInterval(() => {
      void syncAutoScanJob(true);
    }, 2000);
    return () => clearInterval(id);
  }, [stratScanProgress?.active, syncAutoScanJob]);

  const runStrategyMatrixAutoScan = async () => {
    if (stratScanTfs.length === 0) {
      showToast("err", "Select at least 1 timeframe to scan.");
      return;
    }
    stratScanAbortRef.current = false;
    setStratScanSummary([]);
    setStratScanProgress({
      active: true,
      pct: 2,
      label: `Starting Auto-Scan (${stratScanTfs.join(", ")})`,
      detail: "Launching background server scan (continues even if you refresh)...",
    });

    try {
      const res = await fetch("/api/gold-portal/auto-scan-job", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          timeframes: stratScanTfs,
          scope: stratScanScope,
          years: stratScanYears,
          minWinRate: stratScanMinWinRate,
          frequency: config?.frequency || "BALANCED",
          startingBalance: localDemo?.settings?.startingBalance || 10000,
          leverage: localDemo?.settings?.leverage || 100,
          riskPct: config?.riskPerTradePct || 1.0,
          spreadUsd: localDemo?.settings?.spreadUsd ?? 0.25,
          commissionPerLot: localDemo?.settings?.commissionPerLot ?? 6.0,
          slippageUsd: localDemo?.settings?.slippageUsd ?? 0.08,
        }),
      });
      const d = await res.json();
      if (!d?.success) throw new Error(d?.error || "Failed to start Strategy Auto-Scan");
      showToast("ok", "Strategy Auto-Scan started in background — safe to refresh!");
    } catch (err: any) {
      setStratScanProgress(null);
      showToast("err", err?.message || "Strategy Auto-Scan failed");
    }
  };

  const applyRiskPreset = (pct: number) => {
    const eq = exnessActive
      ? exnessInfo.snapshot.equity || 100
      : mt5Active
      ? mt5Info.snapshot.equity || 100
      : binanceActive
      ? binanceInfo.snapshot.equity || 100
      : localDemo?.metrics?.equity || 10000;
    const contractOz = binanceActive ? 1 : 100;
    const riskDollars = eq * (pct / 100);
    const lots = Math.max(
      0.01,
      Math.min(config?.maxLots || 0.5, Math.floor((riskDollars / (slDistance * contractOz)) * 100) / 100)
    );
    setOrderLots(lots);
  };

  const liveBid = exnessActive
    ? exnessInfo.snapshot.spot.bid || telemetry?.price || 0
    : mt5Active
    ? mt5Info.snapshot.spot.bid || telemetry?.price || 0
    : binanceActive
    ? binanceInfo.snapshot.spot.bid || telemetry?.price || 0
    : localDemo?.metrics?.bid || telemetry?.price || 0;
  const liveAsk = exnessActive
    ? exnessInfo.snapshot.spot.ask || telemetry?.price || 0
    : mt5Active
    ? mt5Info.snapshot.spot.ask || telemetry?.price || 0
    : binanceActive
    ? binanceInfo.snapshot.spot.ask || telemetry?.price || 0
    : localDemo?.metrics?.ask || telemetry?.price || 0;
  const liveSpread = exnessActive
    ? exnessInfo.snapshot.spot.spread ?? 0.25
    : mt5Active
    ? mt5Info.snapshot.spot.spread ?? 0.25
    : binanceActive
    ? binanceInfo.snapshot.spot.spread ?? 0.2
    : localDemo?.metrics?.spread ?? 0.25;
  const equity = exnessActive
    ? exnessInfo.snapshot.equity ?? 0
    : mt5Active
    ? mt5Info.snapshot.equity ?? 0
    : binanceActive
    ? binanceInfo.snapshot.equity ?? 0
    : localDemo?.metrics?.equity ?? 10000;
  const balanceAccountLabel = exnessActive
    ? `Balance · ${exnessInfo?.label || "Exness"}${exnessInfo?.isDemo ? " Demo" : ""}`
    : mt5Active
    ? `Balance · ${mt5Info?.label || "MT5"}${mt5Info?.isDemo ? " Demo" : ""}`
    : binanceActive
    ? `Balance · ${binanceInfo?.label || "Binance"}${binanceInfo?.isDemo ? " Demo" : ""}`
    : "Balance · Local Demo (paper)";
  const balanceVal = exnessActive
    ? exnessInfo.snapshot.balance ?? 0
    : mt5Active
    ? mt5Info.snapshot.balance ?? 0
    : binanceActive
    ? binanceInfo.snapshot.balance ?? 0
    : localDemo?.metrics?.balance ?? 10000;
  const freeMarginVal = exnessActive
    ? exnessInfo.snapshot.freeMargin ?? 0
    : mt5Active
    ? mt5Info.snapshot.freeMargin ?? 0
    : binanceActive
    ? binanceInfo.snapshot.freeMargin ?? 0
    : localDemo?.metrics?.freeMargin ?? 10000;
  const leverageVal = exnessActive
    ? exnessInfo?.leverage ?? 200
    : mt5Active
    ? mt5Info?.leverage ?? 100
    : binanceActive
    ? binanceInfo?.leverage ?? 50
    : localDemo?.metrics?.leverage ?? 100;
  const positions: CTraderPosition[] = exnessActive
    ? exnessInfo.snapshot.positions || []
    : mt5Active
    ? mt5Info.snapshot.positions || []
    : binanceActive
    ? binanceInfo.snapshot.positions || []
    : localDemo?.metrics?.positions || [];

  useEffect(() => {
    const currentMap = new Map<string, "BUY" | "SELL">();
    for (const p of positions) {
      currentMap.set(String(p.positionId), p.side);
    }
    if (prevPositionsRef.current === null) {
      prevPositionsRef.current = currentMap;
      return;
    }
    const prev = prevPositionsRef.current;
    for (const [id, side] of Array.from(currentMap.entries())) {
      if (!prev.has(id)) {
        triggerOrderVoice("placed", side, `manual_open_${side}`);
      }
    }
    for (const [id, side] of Array.from(prev.entries())) {
      if (!currentMap.has(id)) {
        triggerOrderVoice("closed", side, `closed_${id}`);
      }
    }
    prevPositionsRef.current = currentMap;
  }, [positions, triggerOrderVoice]);
  const totalUnrealized = positions.reduce((s, p) => s + p.unrealizedPnl, 0);
  const effectiveOz = binanceActive
    ? bnSizeUnit === "USD" && liveBid > 0
      ? bnUsdAmount / liveBid
      : orderLots
    : orderLots * 100;
  const estRiskUsd = Number((effectiveOz * slDistance).toFixed(2));
  const estRewardUsd = Number((effectiveOz * tpDistance).toFixed(2));

  const activeBrokerLabel = exnessActive
    ? `Exness • $${exnessInfo.snapshot.balance.toFixed(2)}`
    : mt5Active
    ? `MT5 • $${mt5Info.snapshot.balance.toFixed(2)}`
    : `Demo • $${(localDemo?.account?.balance ?? 0).toFixed(2)}`;

  return (
    <div className="gold-app min-h-screen text-slate-100 flex flex-col overflow-x-hidden pb-16 lg:pb-0">
      {/* Standalone Top Portal Bar */}
      <header className="gp-topbar px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 sticky top-0 z-40">
        <div className="flex items-center gap-3 min-w-0">
          <div className="gp-logo-mark shrink-0">
            <Crown className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="gp-wordmark truncate">Aurum<span>.</span></span>
              <span className="hidden sm:inline text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-300 border border-amber-500/30">
                XAU/USD
              </span>
            </div>
            <p className="text-[10px] sm:text-[11px] text-slate-400 truncate">
              {telemetry?.session || "Initializing gold feed..."}
            </p>
          </div>
          <div className="gp-seg ml-1">
            <button
              type="button"
              onClick={() => setWorkspaceView("desk")}
              className={`px-2.5 py-1 rounded-md text-[10.5px] font-mono font-semibold transition ${
                workspaceView === "desk"
                  ? "bg-amber-500 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Trading Desk
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceView("analyst")}
              className={`px-2.5 py-1 rounded-md text-[10.5px] font-mono font-semibold transition ${
                workspaceView === "analyst"
                  ? "bg-sky-400 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Market Analyst
            </button>
          </div>
        </div>

        {/* Live XAUUSD Quote & Bias */}
        <div className="gp-quote-rail flex items-center gap-3 sm:gap-5 px-3.5 sm:px-4 py-1.5 order-3 lg:order-2 w-full lg:w-auto justify-between lg:justify-start">
          <div className="min-w-0">
            <div className="text-[10px] text-slate-500 font-mono">Bid / Ask</div>
            <div className="flex items-baseline gap-2">
              <span className="gp-quote-price text-slate-100">{liveBid ? liveBid.toFixed(2) : "--"}</span>
              <span className="text-[11px] font-mono text-emerald-300">{liveAsk ? liveAsk.toFixed(2) : "--"}</span>
            </div>
          </div>
          <div className="h-8 w-px bg-slate-800" />
          <div>
            <div className="text-[10px] text-slate-500 font-mono">Spread</div>
            <div className="text-sm font-mono text-amber-300 mt-0.5">${liveSpread.toFixed(2)}</div>
          </div>
          <div className="h-8 w-px bg-slate-800" />
          <div>
            <div className="text-[10px] text-slate-500 font-mono">Bias</div>
            <span
              className={`inline-flex items-center mt-0.5 px-2 py-0.5 rounded-md border text-[11px] font-mono font-semibold ${
                telemetry?.bias === "BULLISH"
                  ? "text-emerald-300 border-emerald-500/35 bg-emerald-500/10"
                  : telemetry?.bias === "BEARISH"
                  ? "text-rose-300 border-rose-500/35 bg-rose-500/10"
                  : "text-slate-300 border-slate-700 bg-slate-900/60"
              }`}
            >
              {telemetry?.bias || "NEUTRAL"}
            </span>
          </div>
        </div>

        {/* Clean Action Cluster: Account Dropdown + Bot Mode + Kill + User Dropdown */}
        <div ref={headerMenusRef} className="flex items-center gap-1.5 sm:gap-2 order-2 lg:order-3">
          {/* Account & Balance Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setAccountMenuOpen((v) => !v);
                setUserMenuOpen(false);
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono font-semibold transition ${
                exnessActive || mt5Active
                  ? "bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25"
                  : "bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800"
              }`}
              title="Switch Broker or Local Demo Account"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${exnessActive || mt5Active ? "bg-emerald-400" : "bg-amber-400"}`} />
              <span className="max-w-[130px] sm:max-w-none truncate">{activeBrokerLabel}</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-70" />
            </button>
            {accountMenuOpen && (
              <div className="gp-menu-panel absolute right-0 mt-2 w-64 z-50 space-y-1">
                <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                  Trading Account
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    setAccountMenuOpen(false);
                    let switched = false;
                    if (exnessInfo?.enabled) {
                      await fetch("/api/gold-portal/exness", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle", enabled: false }) });
                      switched = true;
                    }
                    if (mt5Info?.enabled) {
                      await fetch("/api/gold-portal/mt5", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle", enabled: false }) });
                      switched = true;
                    }
                    if (binanceInfo?.enabled) {
                      await fetch("/api/gold-portal/binance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle", enabled: false }) });
                      switched = true;
                    }
                    if (switched) {
                      showToast("ok", "Switched to Local Demo");
                      refreshPortal(selectedTf);
                    }
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs transition ${
                    localDemoActive ? "bg-amber-500/20 text-amber-200 font-semibold" : "text-slate-300 hover:bg-slate-800/80"
                  }`}
                >
                  <span>Local Demo (Paper)</span>
                  <span className="font-mono text-[11px]">${(localDemo?.account?.balance ?? 0).toFixed(2)}</span>
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      setAccountMenuOpen(false);
                      try {
                        if (exnessInfo?.hasCredentials || exnessInfo?.connected) {
                          if (!exnessInfo.enabled) {
                            if (mt5Info?.enabled) {
                              await fetch("/api/gold-portal/mt5", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle", enabled: false }) }).catch(() => {});
                            }
                            const res = await fetch("/api/gold-portal/exness", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle", enabled: true }) });
                            if (!res.ok) throw new Error(`HTTP ${res.status}`);
                            showToast("ok", `Switched to ${exnessInfo.label || "Exness API"}`);
                            refreshPortal(selectedTf);
                          } else {
                            setShowExnessModal(true);
                          }
                        } else {
                          setShowExnessModal(true);
                        }
                      } catch (err: any) {
                        showToast("err", err?.message || "Failed to switch to Exness");
                      }
                    }}
                    className={`flex-1 flex items-center justify-between px-2.5 py-2 rounded-lg text-xs transition ${
                      exnessActive ? "bg-amber-500/20 text-amber-200 font-semibold" : "text-slate-300 hover:bg-slate-800/80"
                    }`}
                  >
                    <span className="flex items-center gap-1.5"><Key className="w-3 h-3 text-amber-400" /> Exness API</span>
                    <span className="font-mono text-[11px]">
                      {exnessActive ? `$${exnessInfo.snapshot.balance.toFixed(2)}` : exnessInfo?.hasCredentials ? "Paused" : "Connect"}
                    </span>
                  </button>
                  {(exnessInfo?.connected || exnessInfo?.hasCredentials) && (
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setShowExnessModal(true);
                      }}
                      className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 text-xs"
                      title="Exness Settings"
                    >
                      ⚙
                    </button>
                  )}
                </div>

                {goldUser?.role === "ADMIN" && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={async () => {
                        setAccountMenuOpen(false);
                        try {
                          if (mt5Info?.hasCredentials || mt5Info?.connected) {
                            if (!mt5Info.enabled || exnessInfo?.enabled) {
                              const res = await fetch("/api/gold-portal/mt5", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle", enabled: true }) });
                              if (!res.ok) throw new Error(`HTTP ${res.status}`);
                              setExnessInfo((prev: any) => (prev ? { ...prev, enabled: false } : prev));
                              setMt5Info((prev: any) => (prev ? { ...prev, enabled: true } : prev));
                              showToast("ok", `Switched to ${mt5Info.label || "MT5"}`);
                              await refreshPortal(selectedTf);
                            } else {
                              setShowMt5Modal(true);
                            }
                          } else {
                            setShowMt5Modal(true);
                          }
                        } catch (err: any) {
                          showToast("err", err?.message || "Failed to switch to MT5");
                        }
                      }}
                      className={`flex-1 flex items-center justify-between px-2.5 py-2 rounded-lg text-xs transition ${
                        mt5Active ? "bg-indigo-500/20 text-indigo-200 font-semibold" : "text-slate-300 hover:bg-slate-800/80"
                      }`}
                    >
                      <span className="flex items-center gap-1.5"><Activity className="w-3 h-3 text-indigo-400" /> MetaTrader 5</span>
                      <span className="font-mono text-[11px]">
                        {mt5Active ? `$${mt5Info.snapshot.balance.toFixed(2)}` : mt5Info?.hasCredentials ? "Paused" : "Connect"}
                      </span>
                    </button>
                    {(mt5Info?.connected || mt5Info?.hasCredentials) && (
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          setShowMt5Modal(true);
                        }}
                        className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 text-xs"
                        title="MT5 Settings"
                      >
                        ⚙
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bot Mode Toggle + Cloud Status Dot */}
          {config && (
            <div className="gp-seg">
              {(["OFF", "SEMI_AUTO", "FULL_AUTO"] as BotExecutionMode[]).map((m) => (
                <button
                  key={m}
                  onClick={() => updateConfig({ mode: m })}
                  className={`px-2 py-1 rounded-md text-[10px] sm:text-[11px] font-mono font-semibold transition ${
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
              <span
                title={config.mode === "OFF" ? "Worker Paused" : "24/7 Cloud Worker Active"}
                className="hidden md:inline-flex items-center gap-1 px-2 text-[10px] font-mono text-slate-300"
              >
                <span className={`w-1.5 h-1.5 rounded-full ${config.mode === "OFF" ? "bg-slate-500" : "bg-emerald-400 animate-pulse"}`} />
                {config.mode === "OFF" ? "Paused" : "24/7"}
              </span>
            </div>
          )}

          {/* Emergency Kill Switch */}
          <button
            onClick={handleKillSwitch}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-[11px] font-bold transition shadow-md shadow-rose-600/20"
            title="Disarm Bot & Close All Open Positions"
          >
            <Power className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">KILL</span>
          </button>

          {/* User & Utilities Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setUserMenuOpen((v) => !v);
                setAccountMenuOpen(false);
              }}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-200 text-[11px] font-semibold transition"
              title="Account, Sound, Notifications & Admin"
            >
              <span>{goldUser ? goldUser.name.split(" ")[0] : "Menu"}</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-70" />
            </button>
            {userMenuOpen && (
              <div className="gp-menu-panel absolute right-0 mt-2 w-56 z-50 space-y-1 text-xs">
                <Link
                  href="/gold-profile"
                  onClick={() => setUserMenuOpen(false)}
                  className="flex items-center justify-between px-2.5 py-2 rounded-lg text-slate-200 hover:bg-slate-800/80 transition"
                >
                  <span>Profile &amp; Password</span>
                  <span className="text-[10px] font-mono text-slate-400">{goldUser?.role || "USER"}</span>
                </Link>
                {goldUser?.role === "ADMIN" && (
                  <Link
                    href="/gold-admin"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 font-semibold transition"
                  >
                    <span>Admin Panel</span>
                    <Crown className="w-3.5 h-3.5" />
                  </Link>
                )}
                <div className="border-t border-slate-800 my-1" />
                <button
                  type="button"
                  onClick={() => {
                    const next = !soundEnabled;
                    setSoundEnabled(next);
                    try { localStorage.setItem("gold_portal_sound", String(next)); } catch {}
                    if (next) {
                      playGoldSound("signal", true);
                      speakGoldEvent("Voice alerts enabled", true);
                    }
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-slate-200 hover:bg-slate-800/80 transition"
                >
                  <span className="flex items-center gap-2">
                    {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-amber-300" /> : <VolumeX className="w-3.5 h-3.5 text-slate-500" />}
                    <span>Sound Alerts</span>
                  </span>
                  <span className={`text-[10px] font-mono ${soundEnabled ? "text-emerald-400" : "text-slate-500"}`}>
                    {soundEnabled ? "ON" : "OFF"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await requestBrowserPushPermission();
                    setPushPerm(res);
                    if (res === "granted") {
                      showToast("ok", "Browser & PWA push alerts enabled!");
                      triggerBrowserNotification("Gold Portal Push Ready", "You will receive live order & risk alerts.");
                    } else {
                      showToast("err", `Push permission: ${res}`);
                    }
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-slate-200 hover:bg-slate-800/80 transition"
                >
                  <span className="flex items-center gap-2">
                    <Bell className={`w-3.5 h-3.5 ${pushPerm === "granted" ? "text-emerald-400" : "text-slate-400"}`} />
                    <span>Push Alerts</span>
                  </span>
                  <span className={`text-[10px] font-mono ${pushPerm === "granted" ? "text-emerald-400" : "text-slate-400"}`}>
                    {pushPerm === "granted" ? "ON" : "Enable"}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {toast && (
        <div
          className={`fixed top-4 left-1/2 -translate-x-1/2 z-[120] max-w-md w-[calc(100%-2rem)] sm:w-auto px-4 py-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 shadow-2xl backdrop-blur-md ${
            toast.type === "ok"
              ? "bg-emerald-950/95 border-emerald-500/60 text-emerald-200"
              : "bg-rose-950/95 border-rose-500/60 text-rose-200"
          }`}
        >
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)} className="text-slate-400 hover:text-white ml-2">
            ✕
          </button>
        </div>
      )}

      {/* News Lockout Alert / Next High-Impact News Countdown */}
      {newsState?.lockout?.isLocked ? (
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
      ) : (() => {
        const nextHigh = (newsEvents || []).find((ev: any) => {
          const mins = Math.round((ev.time * 1000 - Date.now()) / 60000);
          return (ev.impact === "HIGH" || ev.impact === "VERY_HIGH") && mins > 0 && mins <= 1440;
        });
        if (!nextHigh) return null;
        const minsLeft = Math.max(1, Math.round((nextHigh.time * 1000 - Date.now()) / 60000));
        const hrs = Math.floor(minsLeft / 60);
        const remMins = minsLeft % 60;
        return (
          <div className="mx-4 mt-2 px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-200 text-[11px] flex items-center justify-between gap-2">
            <span className="truncate">
              <strong>Next {nextHigh.impact === "VERY_HIGH" ? "Very-High" : "High"} News:</strong> {nextHigh.title}
            </span>
            <span className="font-mono text-[10px] text-amber-300 shrink-0">
              in {hrs > 0 ? `${hrs}h ${remMins}m` : `${remMins}m`} (±45m guard)
            </span>
          </div>
        );
      })()}

      {/* Trade Blocked / Execution Guard Alert */}
      {(() => {
        const latest = auditLog[0];
        if (
          !latest ||
          latest.type !== "RISK_GUARD" ||
          latest.id === dismissedGuardId ||
          Date.now() - latest.timestamp > 10 * 60 * 1000
        ) {
          return null;
        }
        return (
          <div className="mx-4 mt-3 px-4 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-100 text-xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                <strong>TRADE BLOCKED:</strong> {latest.message}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {/consecutive/i.test(latest.message || "") && (
                <button
                  onClick={async () => {
                    try {
                      const res = await fetch("/api/gold-portal/demo", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "reset_streak" }),
                      });
                      if (res.ok) {
                        setDismissedGuardId(latest.id);
                        showToast("ok", "Loss streak counter reset — trading resumed.");
                        refreshPortal(selectedTf);
                      } else {
                        showToast("err", "Failed to reset loss streak.");
                      }
                    } catch {
                      showToast("err", "Failed to reset loss streak.");
                    }
                  }}
                  className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-bold text-[11px] hover:bg-amber-400 transition"
                >
                  Reset Loss Streak
                </button>
              )}
              <button
                onClick={() => setDismissedGuardId(latest.id)}
                className="text-[11px] text-amber-300 hover:text-white shrink-0 underline"
              >
                Dismiss
              </button>
            </div>
          </div>
        );
      })()}

      {/* Account Telemetry Strip */}
      <div className="gp-ledger mx-3 sm:mx-4 mt-3">
        <div className="gp-ledger-cell flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Account Mode</span>
            <button
              onClick={() => (binanceActive ? setShowBinanceModal(true) : setRightTab("demo_news"))}
              className="text-[11px] text-amber-300 hover:text-amber-200 underline decoration-dotted"
              title={binanceActive ? "Open Binance Futures Control Center" : "Configure Starting Balance & Leverage"}
            >
              Setup
            </button>
          </div>
          <div
            className={`text-sm font-mono font-bold mt-1 ${
              exnessActive
                ? exnessInfo?.isDemo
                  ? "text-amber-300"
                  : "text-emerald-400"
                : mt5Active
                ? mt5Info?.isDemo
                  ? "text-indigo-300"
                  : "text-emerald-400"
                : binanceActive
                ? binanceInfo?.isDemo
                  ? "text-sky-300"
                  : "text-emerald-400"
                : "text-amber-300"
            }`}
          >
            {exnessActive
              ? exnessInfo?.isDemo
                ? "EXNESS DEMO"
                : "EXNESS LIVE"
              : mt5Active
              ? mt5Info?.isDemo
                ? "MT5 DEMO"
                : "MT5 LIVE"
              : binanceActive
              ? binanceInfo?.isDemo
                ? "BINANCE DEMO"
                : "BINANCE LIVE"
              : "LOCAL DEMO"}
          </div>
        </div>

        {[
          { label: balanceAccountLabel, value: `$${balanceVal.toFixed(2)}`, accent: "text-white" },
          { label: "Equity", value: `$${equity.toFixed(2)}`, accent: "text-white" },
          {
            label: "Floating PnL",
            value: `${totalUnrealized >= 0 ? "+" : ""}$${totalUnrealized.toFixed(2)}`,
            accent: totalUnrealized >= 0 ? "text-emerald-400" : "text-rose-400",
          },
          { label: "Free Margin", value: `$${freeMarginVal.toFixed(2)}`, accent: "text-sky-300" },
          { label: "Leverage", value: `1:${leverageVal}`, accent: "text-slate-200" },
          { label: "Gold ATR(14)", value: telemetry ? `$${telemetry.atr}` : "--", accent: "text-amber-300" },
          {
            label: "RSI(14)",
            value: telemetry ? `${telemetry.rsi}` : "--",
            accent: telemetry?.rsi > 70 ? "text-rose-400" : telemetry?.rsi < 30 ? "text-emerald-400" : "text-slate-200",
          },
        ].map((stat) => (
          <div key={stat.label} className="gp-ledger-cell">
            <div className="text-[11.5px] text-slate-400">{stat.label}</div>
            <div className={`gp-ledger-value ${stat.accent}`}>{stat.value}</div>
          </div>
        ))}
      </div>

      {/* Market Overview Section (Structured, Spacious & Responsive) */}
      {overview && (
        <div className="mx-3 sm:mx-4 mt-3 p-3.5 rounded-xl bg-[#0b101b] border border-slate-800/80 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 items-center">
          {[
            { label: "Daily Trend", dir: overview.daily },
            { label: "4H Trend", dir: overview.h4 },
            { label: "1H Trend", dir: overview.h1 },
          ].map((tf) => (
            <div key={tf.label} className="px-3 py-2 rounded-lg bg-slate-900/60 border border-slate-800/70">
              <div className="text-xs text-slate-400">{tf.label}</div>
              <div
                className={`text-sm font-mono font-bold mt-0.5 ${
                  tf.dir === "BULLISH"
                    ? "text-emerald-400"
                    : tf.dir === "BEARISH"
                    ? "text-rose-400"
                    : "text-slate-300"
                }`}
              >
                {tf.dir}
              </div>
            </div>
          ))}

          <div className="px-3 py-2 rounded-lg bg-slate-900/60 border border-slate-800/70">
            <div className="text-xs text-slate-400">Regime &amp; Sentiment</div>
            <div className="text-xs font-semibold text-amber-300 mt-0.5 truncate" title={overview.sentimentLabel || overview.conditionLabel}>
              {overview.sentimentLabel || `${overview.conditionLabel} (ADX ${overview.adx})`}
            </div>
            {(overview.nearSupport || overview.nearResistance) && (
              <div className="text-[10px] font-mono text-slate-400 truncate">
                {overview.nearSupport ? `S:$${overview.nearSupport}` : ""}{" "}
                {overview.nearResistance ? `R:$${overview.nearResistance}` : ""}
              </div>
            )}
          </div>

          <div className="px-3 py-2 rounded-lg bg-slate-900/60 border border-slate-800/70">
            <div className="text-xs text-slate-400">Prev Day H / L</div>
            <div className="text-xs font-mono mt-0.5 flex items-center gap-2">
              <span className="text-rose-300">{overview.pdh ? `$${overview.pdh.toFixed(1)}` : "--"}</span>
              <span className="text-slate-600">/</span>
              <span className="text-emerald-300">{overview.pdl ? `$${overview.pdl.toFixed(1)}` : "--"}</span>
            </div>
          </div>

          <div className="px-3 py-2 rounded-lg bg-slate-900/60 border border-slate-800/70">
            <div className="text-xs text-slate-400">DXY Index</div>
            <div className="text-sm font-mono font-bold text-white mt-0.5">
              {newsState?.macro?.dxyPrice ?? "--"}
              {newsState?.macro?.dxyChangePct !== null && newsState?.macro?.dxyChangePct !== undefined && (
                <span className={`text-xs ml-1.5 ${newsState.macro.dxyChangePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                  {newsState.macro.dxyChangePct >= 0 ? "+" : ""}{newsState.macro.dxyChangePct}%
                </span>
              )}
            </div>
          </div>

          <div className="px-3 py-2 rounded-lg bg-slate-900/60 border border-slate-800/70">
            <div className="text-xs text-slate-400">US 10Y Yield</div>
            <div className="text-sm font-mono font-bold text-amber-200 mt-0.5">
              {newsState?.macro?.us10yYield ? `${newsState.macro.us10yYield}%` : "--"}
            </div>
          </div>
        </div>
      )}

      {/* Main Trading Workspace or Pro Market Analyst */}
      {workspaceView === "analyst" ? (
        <GoldMarketAnalyst
          initialTimeframe={selectedTf}
          liveBid={liveBid}
          liveAsk={liveAsk}
          fallbackCandles={chartCandles.length > 0 ? chartCandles : candles}
        />
      ) : (
      <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 gap-3 p-3 sm:p-4">
        {/* Left/Center: Chart + Bottom Dock */}
        <div className="xl:col-span-8 flex flex-col gap-3">
          <div className="gp-panel overflow-hidden">
            <div className="gp-toolbar px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 flex-wrap">
                {(["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"] as const).map((tf) => (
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
                {goldUser?.role === "ADMIN" ? (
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
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <Database className="w-3 h-3 text-sky-400" />
                    <span>
                      Source: <strong className="text-sky-300">{candleSource}</strong>
                    </span>
                  </span>
                )}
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
              onAmendPosition={amendPosition}
              onMoveBreakeven={moveBreakeven}
              onClosePos={closePos}
              orderBusy={orderBusy}
              liveMarkPrice={liveBid || undefined}
              liveSpread={liveSpread} macroDxyChangePct={newsState?.macro?.dxyChangePct ?? null} macroUs10yChangePct={newsState?.macro?.us10yChangePct ?? null} macroUs10yYield={newsState?.macro?.us10yYield ?? null}
              onOpenFullAnalyst={() => setWorkspaceView("analyst")}
              contractSize={binanceActive ? 1 : 100}
              orderPreview={
                hoveredOrderSide && (liveBid > 0 || Number(triggerPrice) > 0)
                  ? (() => {
                      const entryPrice =
                        orderType !== "MARKET" && Number(triggerPrice) > 0
                          ? Number(triggerPrice)
                          : hoveredOrderSide === "BUY"
                          ? liveAsk || liveBid
                          : liveBid || liveAsk;
                      const slPrice =
                        hoveredOrderSide === "BUY"
                          ? Number((entryPrice - slDistance).toFixed(2))
                          : Number((entryPrice + slDistance).toFixed(2));
                      const tpPrice =
                        hoveredOrderSide === "BUY"
                          ? Number((entryPrice + tpDistance).toFixed(2))
                          : Number((entryPrice - tpDistance).toFixed(2));
                      return {
                        side: hoveredOrderSide,
                        entryPrice,
                        slPrice,
                        tpPrice,
                        riskUsd: estRiskUsd,
                        rewardUsd: estRewardUsd,
                        rr: tpDistance / Math.max(0.1, slDistance),
                      };
                    })()
                  : null
              }
            />
          </div>

          <div id="gold-bottom-dock">
          <GoldBottomDock
            isAdmin={goldUser?.role === "ADMIN"}
            dockTab={dockTab}
            setDockTab={setDockTab}
            positions={positions}
            livePrice={liveBid}
            orderBusy={orderBusy}
            onMoveBreakeven={moveBreakeven}
            onClosePos={closePos}
            activeSignals={activeSignals}
            readiness={readiness}
            tradeStatus={tradeStatus}
            styleStats={styleStats}
            signalHistory={signalHistory}
            onExecuteSignal={(sig) => executeOrder(sig.side, sig.suggestedLots, sig.slDistance, sig.tpDistance, `Sig:${sig.strategyLabel}`)}
            localDemo={localDemo}
            newsState={newsState}
            newsEvents={newsEvents}
            auditLog={auditLog}
            btTimeframe={btTimeframe}
            setBtTimeframe={setBtTimeframe}
            btCandlesLimit={btCandlesLimit}
            setBtCandlesLimit={setBtCandlesLimit}
            btStrategy={btStrategy}
            setBtStrategy={setBtStrategy}
            btLoading={btLoading}
            btResult={btResult}
            btComparisons={btComparisons}
            btSuite={btSuite}
            btAutoScan={btAutoScan}
            savedReports={savedReports}
            activeReportId={activeReportId}
            onSelectSavedReport={applySavedReport}
            onDeleteSavedReport={async (id) => {
              const r = await fetch("/api/gold-portal/backtest-reports", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "delete", id }),
              });
              const d = await r.json();
              if (d?.success && Array.isArray(d.reports)) {
                setSavedReports(d.reports);
                if (activeReportId === id) setActiveReportId(null);
              }
            }}
            btProgress={btProgress}
            onRunBacktest={runBacktest}
            onRunProgressiveScan={runProgressiveDeepBacktest}
            onStopProgressiveScan={() => {
              btAbortRef.current = true;
            }}
            onApplyAutoScan={async (scan) => {
              await updateConfig(
                {
                  enabledStrategies: scan.recommendedUnion?.length
                    ? scan.recommendedUnion
                    : config?.enabledStrategies,
                  strategiesByTimeframe: scan.recommendedMatrix || {},
                  enabledTimeframes: scan.scannedTimeframes || ["3m", "5m", "15m"],
                  minConfirmingStrategies: scan.recommendedMinConfirm || 2,
                },
                true
              );
              showToast(
                "ok",
                `Applied Auto-Scan Matrix (${(scan.scannedTimeframes || []).join("/")}) with ${scan.recommendedMinConfirm || 2}x confirmation!`
              );
            }}
            onUseStrategiesOnly={(ids) => updateConfig({ enabledStrategies: ids, strategiesByTimeframe: {} }, true)}
            onReplayTrade={(tsSec, label) => {
              const iso = new Date(tsSec * 1000).toISOString();
              void loadHistoricalCandles(selectedTf, { limit: 5000, jumpDate: iso });
              if (label) showToast("ok", `Jumped chart to ${label}`);
            }}
            binanceActive={binanceActive}
            binanceTrades={binanceInfo?.trades || []}
            binanceForensics={binanceInfo?.forensics || null}
            mt5Active={exnessActive || mt5Active}
            mt5Trades={exnessActive ? exnessInfo?.trades || [] : mt5Info?.trades || []}
            mt5Forensics={exnessActive ? exnessInfo?.forensics || null : mt5Info?.forensics || null}
          />
          </div>
        </div>

        {/* Right Panel: Order Ticket + Gold Strategy & Risk Config */}
        <div id="gold-right-panel" className="gp-panel xl:col-span-4 flex flex-col overflow-hidden">
          <div className="grid grid-cols-3 border-b border-slate-800/80 gp-dock-tabs">
            <button
              onClick={() => setRightTab("ticket")}
              className={`py-2.5 text-[11px] font-semibold flex items-center justify-center gap-1 transition ${
                rightTab === "ticket"
                  ? "gp-side-tab gp-side-tab-active"
                  : "gp-side-tab"
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Order Ticket</span>
            </button>
            <button
              onClick={() => setRightTab("strategy")}
              className={`py-2.5 text-[11px] font-semibold flex items-center justify-center gap-1 transition ${
                rightTab === "strategy"
                  ? "gp-side-tab gp-side-tab-active"
                  : "gp-side-tab"
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Settings</span>
            </button>
            <button
              onClick={() => setRightTab("demo_news")}
              className={`py-2.5 text-[11px] font-semibold flex items-center justify-center gap-1 transition ${
                rightTab === "demo_news"
                  ? "gp-side-tab gp-side-tab-active"
                  : "gp-side-tab"
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Local Demo</span>
            </button>
          </div>

          {rightTab === "ticket" ? (
            <div className="p-4 space-y-4">
              {localDemoActive && (
                <div className="p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/30 text-[11px] text-sky-200 flex items-center justify-between gap-2">
                  <span>Using <strong>Persistent Local Demo</strong> (paper account)</span>
                </div>
              )}
              {exnessActive && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-center justify-between gap-2">
                  <span>
                    Trading <strong>{exnessInfo?.label || "Exness API"}</strong> ({exnessInfo?.symbol || "XAUUSD"})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowExnessModal(true)}
                    className="px-2 py-1 rounded bg-amber-500 text-slate-950 font-bold text-[10px] shrink-0"
                  >
                    Controls
                  </button>
                </div>
              )}
              {mt5Active && (
                <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-[11px] text-indigo-200 flex items-center justify-between gap-2">
                  <span>
                    Trading <strong>{mt5Info?.label || "MT5"}</strong> ({mt5Info?.symbol || "XAUUSD"})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMt5Modal(true)}
                    className="px-2 py-1 rounded bg-indigo-500 text-white font-bold text-[10px] shrink-0"
                  >
                    Controls
                  </button>
                </div>
              )}

              {binanceActive && (
                <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-200 flex items-center justify-between gap-2">
                  <span>
                    Trading <strong>{binanceInfo?.label || "Binance XAUUSDT"}</strong> ({binanceInfo?.isDemo ? "Demo" : "LIVE"})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowBinanceModal(true)}
                    className="px-2 py-1 rounded bg-amber-500 text-slate-950 font-bold text-[10px] shrink-0"
                  >
                    Controls
                  </button>
                </div>
              )}

              {localDemoActive && (
                <div className="grid grid-cols-3 gap-1 bg-slate-950/70 border border-slate-800/80 rounded-lg p-0.5">
                  {(["MARKET", "LIMIT", "STOP"] as const).map((ot) => (
                    <button
                      key={ot}
                      onClick={() => setOrderType(ot)}
                      className={`py-1 rounded text-[11px] font-mono font-semibold border transition ${
                        orderType === ot
                          ? "bg-slate-800 text-slate-100 border-slate-700"
                          : "text-slate-500 border-transparent hover:text-slate-300"
                      }`}
                    >
                      {ot}
                    </button>
                  ))}
                </div>
              )}

              {localDemoActive && orderType !== "MARKET" && (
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
                  <span className="text-slate-400">
                    {binanceActive ? "Order Size (XAUUSDT)" : "Lot Size (XAUUSD)"}
                  </span>
                  <div className="flex items-center gap-1">
                    {binanceActive ? (
                      <>
                        <button
                          onClick={() => setBnSizeUnit("XAU")}
                          className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                            bnSizeUnit === "XAU" ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-300"
                          }`}
                        >
                          XAU
                        </button>
                        <button
                          onClick={() => setBnSizeUnit("USD")}
                          className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                            bnSizeUnit === "USD" ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-300"
                          }`}
                        >
                          USD
                        </button>
                      </>
                    ) : (
                      <>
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
                      </>
                    )}
                  </div>
                </div>
                {binanceActive && bnSizeUnit === "USD" ? (
                  <>
                    <input
                      type="number"
                      step="5"
                      min="5"
                      max="100000"
                      value={bnUsdAmount}
                      onChange={(e) => setBnUsdAmount(Math.max(5, Number(e.target.value) || 10))}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm font-mono text-white"
                    />
                    <div className="text-[10px] font-mono text-slate-400 mt-1 flex justify-between">
                      <span>≈ {liveBid > 0 ? (bnUsdAmount / liveBid).toFixed(4) : "0.000"} XAU</span>
                      <span>Margin ({leverageVal}x): ${(bnUsdAmount / Math.max(1, leverageVal)).toFixed(2)}</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 mt-1.5">
                      {[20, 50, 100, 250].map((u) => (
                        <button
                          key={u}
                          onClick={() => setBnUsdAmount(u)}
                          className="py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] font-mono text-slate-300"
                        >
                          ${u}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    <input
                      type="number"
                      step={binanceActive ? "0.001" : "0.01"}
                      min={binanceActive ? "0.001" : "0.01"}
                      max="20"
                      value={orderLots}
                      onChange={(e) => setOrderLots(Math.max(binanceActive ? 0.001 : 0.01, Number(e.target.value) || 0.01))}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm font-mono text-white"
                    />
                    {exnessActive && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-center justify-between gap-2">
                  <span>
                    Trading <strong>{exnessInfo?.label || "Exness API"}</strong> ({exnessInfo?.symbol || "XAUUSD"})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowExnessModal(true)}
                    className="px-2 py-1 rounded bg-amber-500 text-slate-950 font-bold text-[10px] shrink-0"
                  >
                    Controls
                  </button>
                </div>
              )}
              {mt5Active && (
                <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-[11px] text-indigo-200 flex items-center justify-between gap-2">
                  <span>
                    Trading <strong>{mt5Info?.label || "MT5"}</strong> ({mt5Info?.symbol || "XAUUSD"})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMt5Modal(true)}
                    className="px-2 py-1 rounded bg-indigo-500 text-white font-bold text-[10px] shrink-0"
                  >
                    Controls
                  </button>
                </div>
              )}

              {binanceActive && (
                      <div className="text-[10px] font-mono text-slate-400 mt-1 flex justify-between">
                        <span>Notional: ${(orderLots * liveBid).toFixed(2)}</span>
                        <span>Margin ({leverageVal}x): ${((orderLots * liveBid) / Math.max(1, leverageVal)).toFixed(2)}</span>
                      </div>
                    )}
                    <div className="grid grid-cols-4 gap-1.5 mt-1.5">
                      {(binanceActive ? [0.005, 0.01, 0.02, 0.05] : [0.01, 0.02, 0.05, 0.1]).map((l) => (
                        <button
                          key={l}
                          onClick={() => setOrderLots(l)}
                          className="py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] font-mono text-slate-300"
                        >
                          {l}
                        </button>
                      ))}
                    </div>
                  </>
                )}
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
                <div className="flex justify-between">
                  <span className="text-slate-400">Required Margin:</span>
                  <span className="text-slate-200">
                    ${(
                      (binanceActive
                        ? bnSizeUnit === "USD"
                          ? bnUsdAmount
                          : orderLots * (liveBid || 2650)
                        : orderLots * 100 * (liveBid || 2650)) / Math.max(1, leverageVal)
                    ).toFixed(2)}
                  </span>
                </div>
                {(orderType !== "MARKET" && Number(triggerPrice) > 0 ? Number(triggerPrice) : liveBid) > 0 && (
                  <div className="flex justify-between text-[11px] pt-1 border-t border-slate-800/70">
                    <span className="text-slate-400">
                      {orderType !== "MARKET" && Number(triggerPrice) > 0 ? `${orderType} Buy SL / TP:` : "Buy SL / TP:"}
                    </span>
                    <span className="text-slate-300">
                      {(() => {
                        const baseBuy =
                          orderType !== "MARKET" && Number(triggerPrice) > 0
                            ? Number(triggerPrice)
                            : liveAsk;
                        return `$${(baseBuy - slDistance).toFixed(2)} / $${(baseBuy + tpDistance).toFixed(2)}`;
                      })()}
                    </span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  onClick={() => executeOrder("BUY")}
                  onMouseEnter={() => setHoveredOrderSide("BUY")}
                  onMouseLeave={() => setHoveredOrderSide(null)}
                  disabled={orderBusy}
                  className="gp-cta gp-cta-buy disabled:opacity-40"
                >
                  <TrendingUp className="w-4 h-4" />
                  <span>BUY GOLD</span>
                </button>
                <button
                  onClick={() => executeOrder("SELL")}
                  onMouseEnter={() => setHoveredOrderSide("SELL")}
                  onMouseLeave={() => setHoveredOrderSide(null)}
                  disabled={orderBusy}
                  className="gp-cta gp-cta-sell disabled:opacity-40"
                >
                  <TrendingDown className="w-4 h-4" />
                  <span>SELL GOLD</span>
                </button>
              </div>
            </div>
          ) : rightTab === "demo_news" ? (
            <div className="p-4 space-y-4 text-xs">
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
                      { k: "maxConsecutiveLosses", label: "Max Consec. Losses (0=Off)" },
                    ].map((f) => (
                      <div key={f.k}>
                        <label className="block text-[10px] text-slate-400 mb-0.5">{f.label}</label>
                        <input
                          key={`${f.k}_${localDemo.settings[f.k]}`}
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
                            showToast("ok", `Demo ${f.label} saved.`);
                            refreshPortal(selectedTf);
                          }}
                          className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-white"
                        />
                      </div>
                    ))}
                  </div>
                  <button
                    onClick={async () => {
                      try {
                        const res = await fetch("/api/gold-portal/demo", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "reset", startingBalance: localDemo.settings.startingBalance }),
                        });
                        if (!res.ok) throw new Error(`HTTP ${res.status}`);
                        showToast("ok", "Local Demo Account reset.");
                        refreshPortal(selectedTf);
                      } catch (err: any) {
                        showToast("err", err?.message || "Failed to reset Local Demo Account");
                      }
                    }}
                    className="w-full py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-rose-300 font-semibold"
                  >
                    Reset Local Demo Account
                  </button>
                </div>
              )}
              <div className="text-[11px] text-slate-400 pt-2 border-t border-slate-800/70">
                Economic News Lockout settings have moved to <strong className="text-slate-200">Settings → Safety &amp; Backup</strong> so they apply cleanly to both Live and Demo trading.
              </div>
            </div>
          ) : (
            config && (
              <div className="p-3 sm:p-4 space-y-4">
                <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-950 border border-slate-800 p-1">
                  {([
                    { id: "style", label: "Style & Risk" },
                    { id: "strategies", label: "Strategies" },
                    { id: "safety", label: "Safety & Backup" },
                  ] as const).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSettingsSubTab(t.id)}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition ${
                        settingsSubTab === t.id
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                          : "text-slate-400 hover:text-white border border-transparent"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {settingsSubTab === "safety" && (
                <>
                {newsState?.restrictions && (
                  <div className="space-y-2.5 p-3 rounded-xl bg-slate-900/70 border border-sky-500/25 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sky-300">Economic News Protection</span>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(newsState.restrictions.enabled)}
                          onChange={async (e) => {
                            const res = await fetch("/api/gold-portal/news", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ enabled: e.target.checked }),
                            });
                            if (res.ok) {
                              showToast("ok", e.target.checked ? "News protection enabled." : "News protection paused.");
                              fetchFullNews();
                            }
                          }}
                          className="accent-sky-500"
                        />
                        <span>Enabled</span>
                      </label>
                    </div>
                    <label className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] text-slate-300 cursor-pointer">
                      <span>USD News Only (skip NZD/CAD/AUD/CHF/JPY)</span>
                      <input
                        type="checkbox"
                        checked={Boolean(newsState.restrictions.blockUsdOnly)}
                        onChange={async (e) => {
                          const res = await fetch("/api/gold-portal/news", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ blockUsdOnly: e.target.checked }),
                          });
                          if (res.ok) {
                            showToast("ok", e.target.checked ? "Filtering to USD news only." : "Monitoring all currencies.");
                            fetchFullNews();
                          }
                        }}
                        className="accent-sky-500"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { k: "veryHighMins", label: "Very High (FOMC/NFP/CPI)" },
                        { k: "highMins", label: "High Impact (0=Off)" },
                        { k: "mediumMins", label: "Medium Impact (0=Off)" },
                        { k: "lowMins", label: "Low Impact (0=Off)" },
                      ].map((f) => (
                        <div key={f.k}>
                          <label className="block text-[10px] text-slate-400 mb-0.5">{f.label}</label>
                          <input
                            key={`${f.k}:${newsState.restrictions[f.k]}`}
                            type="number"
                            min="0"
                            defaultValue={newsState.restrictions[f.k]}
                            onBlur={async (e) => {
                              try {
                                const res = await fetch("/api/gold-portal/news", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ [f.k]: Math.max(0, Number(e.target.value) || 0) }),
                                });
                                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                                showToast("ok", `${f.label} lockout saved.`);
                                fetchFullNews();
                              } catch (err: any) {
                                showToast("err", err?.message || "Failed to update news lockout window");
                              }
                            }}
                            className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 font-mono text-white"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                  <span className="text-[11px] font-semibold text-slate-300">Config Backup</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          const blob = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = `gold-portal-config-${new Date().toISOString().slice(0, 10)}.json`;
                          a.click();
                          URL.revokeObjectURL(url);
                          showToast("ok", "Config exported as JSON.");
                        } catch {
                          showToast("err", "Failed to export config JSON.");
                        }
                      }}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-mono border border-slate-700"
                    >
                      Export JSON
                    </button>
                    <label className="px-2 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[10px] font-mono border border-amber-500/30 cursor-pointer">
                      Import JSON
                      <input
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (!file) return;
                          try {
                            const text = await file.text();
                            const parsed = JSON.parse(text);
                            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                              throw new Error("Invalid config JSON");
                            }
                            await updateConfig(parsed, true);
                          } catch (err: any) {
                            showToast("err", err?.message || "Invalid config JSON file");
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>
                </>
                )}

                {/* Trading Style Mode Switcher (Intraday | Scalping | Both) */}
                {settingsSubTab === "style" && (
                <div className="p-3 rounded-xl bg-slate-900/80 border border-amber-500/25 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-amber-300">
                      Trading Style Mode
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        updateConfig(
                          {
                            enabledStrategies: [...RECOMMENDED_SWING_STRATEGIES],
                            enabledTimeframes: ["15m", "30m", "1h"],
                            strategiesByTimeframe: {
                              "1m": ["SCALP_SILVER_BULLET_NY", "SCALP_BB_RSI_SNAPBACK", "ASIAN_LONDON_BREAKOUT"],
                              "3m": ["SCALP_M15_IB_BREAK", "SCALP_H1_M15_CONFLUENCE", "SCALP_VOL_THRUST_RETRACE", "NR7_BREAKOUT", "SCALP_BB_RSI_SNAPBACK"],
                              "5m": ["SCALP_DOUBLE_IB_BREAK", "SCALP_STOCH_PULLBACK", "SCALP_LONDON_FIX_REV", "SCALP_M15_IB_BREAK", "SCALP_BB_RSI_SNAPBACK"],
                              "15m": ["NR7_BREAKOUT", "ROUND_NUMBER_SWEEP", "INSIDE_BAR_BREAKOUT", "ASIAN_LONDON_BREAKOUT", "RANGE_RETEST"],
                              "30m": ["ROUND_NUMBER_SWEEP", "INSIDE_BAR_BREAKOUT", "ASIAN_LONDON_BREAKOUT", "MTF_DONCHIAN_VOL"],
                              "1h": ["TREND_PULLBACK", "TRIPLE_SCREEN", "MACD_IMPULSE", "EMA9_20_CROSS", "MTF_DONCHIAN_VOL", "RANGE_RETEST"],
                            },
                            defaultRrRatio: 2.5,
                            partialTpEnabled: true,
                            partialTp1Pct: 70,
                            partialTp2Pct: 30,
                            intradayMaxSlUsd: 5.0,
                            scalpSettings: DEFAULT_SCALP_SETTINGS,
                          },
                          true
                        );
                        showToast("ok", "Applied 5-Year Verified Scalping & Intraday Defaults!");
                      }}
                      className="px-2 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 text-[10px] font-semibold transition"
                    >
                      Apply 5-Yr Verified Defaults
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1 bg-slate-950 border border-slate-800 rounded-lg p-0.5">
                    {(["INTRADAY", "SCALPING", "BOTH"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateConfig({ tradingStyle: m }, true)}
                        className={`py-1.5 rounded text-[11px] font-mono font-semibold border transition ${
                          (config.tradingStyle || "INTRADAY") === m
                            ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                            : "text-slate-400 border-transparent hover:text-white"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-3 text-[11px] text-slate-300 pt-0.5">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(config.autoSessionSwitch)}
                        onChange={(e) => updateConfig({ autoSessionSwitch: e.target.checked })}
                        className="accent-amber-500"
                      />
                      <span>Auto Session Switch (Scalp Asian / Intraday London-NY)</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.relaxHtfOnCleanStructure !== false}
                        onChange={(e) => updateConfig({ relaxHtfOnCleanStructure: e.target.checked })}
                        className="accent-emerald-500"
                      />
                      <span>Relax HTF on Clean 1m/3m/5m</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <label className="block text-[10px] text-slate-400 mb-0.5">Intraday Max SL Cap ($)</label>
                      <input
                        type="number"
                        step="0.5"
                        min="1.5"
                        value={config.intradayMaxSlUsd ?? 5}
                        onChange={(e) =>
                          updateConfig({ intradayMaxSlUsd: Math.max(1.5, Number(e.target.value) || 5) })
                        }
                        className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-xs font-mono text-white"
                      />
                    </div>
                  </div>
                </div>
                )}

                {/* Dedicated Fee-Aware Scalping Settings */}
                {settingsSubTab === "style" && ((config.tradingStyle || "INTRADAY") !== "INTRADAY" || config.autoSessionSwitch) && (
                  <div className="p-3 rounded-xl bg-sky-500/5 border border-sky-500/25 space-y-2.5 text-xs">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-sky-300">
                      Scalping Settings (Fee-Aware 1m / 3m / 5m)
                    </div>
                    <div className="flex gap-1">
                      {(["1m", "3m", "5m"] as const).map((stf) => {
                        const list = config.scalpSettings?.timeframes || ["1m", "3m", "5m"];
                        const on = list.includes(stf);
                        return (
                          <button
                            key={stf}
                            type="button"
                            onClick={() => {
                              const next = on
                                ? list.length > 1
                                  ? list.filter((x) => x !== stf)
                                  : list
                                : [...list, stf];
                              updateConfig({
                                scalpSettings: { ...(config.scalpSettings || {}), timeframes: next } as any,
                              });
                            }}
                            className={`flex-1 py-1 rounded text-[10px] font-mono font-bold border ${
                              on
                                ? "bg-sky-500/20 border-sky-400/50 text-sky-200"
                                : "bg-slate-950 border-slate-800 text-slate-500"
                            }`}
                          >
                            {stf}
                          </button>
                        );
                      })}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { k: "maxSlUsd", label: "Scalp Max SL ($)", step: "0.5" },
                        { k: "tp1Pips", label: "Scalp TP1 (Pips)", step: "1" },
                        { k: "tp2Pips", label: "Scalp TP2 (Pips)", step: "1" },
                        { k: "tp3Pips", label: "Scalp TP3 (Pips)", step: "1" },
                        { k: "commissionPer001Lot", label: "Fee / 0.01 Lot ($)", step: "0.02" },
                        { k: "beExtraProfitUsd", label: "BE+ Net Profit ($)", step: "0.05" },
                        { k: "maxSpreadUsd", label: "Scalp Max Spread ($)", step: "0.05" },
                        { k: "cooldownMinutes", label: "Scalp Cooldown (m)", step: "1" },
                      ].map((f) => (
                        <div key={f.k}>
                          <label className="block text-[10px] text-slate-400 mb-0.5">{f.label}</label>
                          <input
                            type="number"
                            step={f.step}
                            value={(config.scalpSettings as any)?.[f.k] ?? ""}
                            onChange={(e) =>
                              updateConfig({
                                scalpSettings: {
                                  ...(config.scalpSettings || {}),
                                  [f.k]: Number(e.target.value),
                                } as any,
                              })
                            }
                            className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-xs font-mono text-white"
                          />
                        </div>
                      ))}
                    </div>
                    <div className="space-y-1 pt-1">
                      <div className="text-[10px] text-slate-400">Active Scalping Strategies (Separate from Intraday)</div>
                      <div className="flex flex-wrap gap-1">
                        {SCALP_GOLD_STRATEGIES.map((st) => {
                          const enabledList =
                            config.scalpSettings?.enabledStrategies ||
                            SCALP_GOLD_STRATEGIES.map((x) => x.id);
                          const isOn = enabledList.includes(st.id);
                          return (
                            <button
                              key={st.id}
                              type="button"
                              title={st.desc}
                              onClick={() => {
                                const next = isOn
                                  ? enabledList.filter((id) => id !== st.id)
                                  : [...enabledList, st.id];
                                updateConfig({
                                  scalpSettings: {
                                    ...(config.scalpSettings || {}),
                                    enabledStrategies: next,
                                  } as any,
                                });
                              }}
                              className={`px-2 py-1 rounded text-[10px] font-mono border transition ${
                                isOn
                                  ? "bg-sky-500/20 border-sky-400/50 text-sky-200"
                                  : "bg-slate-950 border-slate-800 text-slate-500 hover:text-slate-300"
                              }`}
                            >
                              {st.name.replace("Scalp: ", "")}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {settingsSubTab === "strategies" && (
                  <div className="space-y-4">
                    <div className="p-3 rounded-xl bg-sky-500/5 border border-sky-500/25 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-sky-300">
                          Scalping Strategies ({(config.scalpSettings?.enabledStrategies || []).length}/{SCALP_GOLD_STRATEGIES.length})
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">
                          {(config.scalpSettings?.timeframes || ["1m", "3m", "5m"]).join(" • ")}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {SCALP_GOLD_STRATEGIES.map((st) => {
                          const enabledList =
                            config.scalpSettings?.enabledStrategies ||
                            SCALP_GOLD_STRATEGIES.map((x) => x.id);
                          const isOn = enabledList.includes(st.id);
                          const badge = VERIFIED_STRATEGY_BADGES[st.id];
                          return (
                            <button
                              key={st.id}
                              type="button"
                              title={st.desc}
                              onClick={() => {
                                const next = isOn
                                  ? enabledList.length > 1
                                    ? enabledList.filter((x) => x !== st.id)
                                    : enabledList
                                  : [...enabledList, st.id];
                                updateConfig({
                                  scalpSettings: {
                                    ...(config.scalpSettings || {}),
                                    enabledStrategies: next,
                                  } as any,
                                });
                              }}
                              className={`px-2 py-1 rounded text-[10px] font-medium border transition inline-flex items-center gap-1 ${
                                isOn
                                  ? "bg-sky-500/20 border-sky-400/50 text-sky-200"
                                  : "bg-slate-950 border-slate-800 text-slate-500"
                              }`}
                            >
                              <span>{st.name.replace("Scalp: ", "")}</span>
                              {badge && (
                                <span className="text-[8px] font-mono px-1 rounded bg-emerald-500/20 text-emerald-300">
                                  {badge}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-slate-300">
                      Multi-Timeframe Auto-Trading (Select 1+)
                    </label>
                    <span className="text-[10px] font-mono text-amber-300">
                      {(config.enabledTimeframes && config.enabledTimeframes.length > 0
                        ? config.enabledTimeframes
                        : [config.timeframe]
                      ).join(" + ")}
                    </span>
                  </div>
                  <div className="grid grid-cols-8 gap-1">
                    {(["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"] as const).map((tf) => {
                      const activeTfs =
                        config.enabledTimeframes && config.enabledTimeframes.length > 0
                          ? config.enabledTimeframes
                          : [config.timeframe];
                      const isOn = activeTfs.includes(tf);
                      return (
                        <button
                          key={tf}
                          onClick={() => {
                            const next = isOn
                              ? activeTfs.length > 1
                                ? activeTfs.filter((x) => x !== tf)
                                : activeTfs
                              : [...activeTfs, tf];
                            updateConfig({ enabledTimeframes: next, timeframe: next[0] }, true);
                          }}
                          className={`py-1.5 rounded-lg text-[11px] font-mono font-semibold border transition ${
                            isOn
                              ? "bg-amber-500 text-slate-950 border-amber-400"
                              : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                          }`}
                        >
                          {tf}
                        </button>
                      );
                    })}
                  </div>
                </div>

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
                  {/* Multi-Strategy Confirmation + Named Presets */}
                  <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-semibold text-white">Strategy Confirmation (Confluence)</div>
                        <div className="text-[10px] text-slate-400">Require N strategies to agree before trading</div>
                      </div>
                      <div className="flex items-center gap-1">
                        {[1, 2, 3].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => updateConfig({ minConfirmingStrategies: n })}
                            className={`px-2 py-1 rounded text-[10px] font-mono font-bold border transition ${
                              (config.minConfirmingStrategies ?? 1) === n
                                ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
                                : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white"
                            }`}
                          >
                            {n}x
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="border-t border-slate-800/80 pt-2 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-semibold text-indigo-200">
                            Smart Strategy Auto-Scan ({stratScanScope === "INTRADAY" ? `${INTRADAY_GOLD_STRATEGIES.length} Intraday` : stratScanScope === "SCALPING" ? `${SCALP_GOLD_STRATEGIES.length} Scalping` : `${ALL_GOLD_STRATEGIES.length} All`})
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Scans 1–3y history separately for Intraday or Scalping and enables winning rules per TF
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {([
                          { k: "INTRADAY", label: `Intraday (${INTRADAY_GOLD_STRATEGIES.length})`, tfs: ["15m", "30m", "1h"] as GoldTimeframe[] },
                          { k: "SCALPING", label: `Scalping (${SCALP_GOLD_STRATEGIES.length})`, tfs: ["1m", "3m", "5m"] as GoldTimeframe[] },
                          { k: "BOTH", label: `All (${ALL_GOLD_STRATEGIES.length})`, tfs: ["3m", "5m", "15m", "30m"] as GoldTimeframe[] },
                        ] as const).map((sc) => (
                          <button
                            key={sc.k}
                            type="button"
                            disabled={Boolean(stratScanProgress?.active)}
                            onClick={() => {
                              setStratScanScope(sc.k);
                              setStratScanTfs([...sc.tfs]);
                            }}
                            className={`py-1 rounded text-[10px] font-mono font-bold border transition ${
                              stratScanScope === sc.k
                                ? "bg-indigo-500/25 border-indigo-400 text-indigo-200"
                                : "bg-slate-950 border-slate-800 text-slate-500 hover:text-slate-300"
                            }`}
                          >
                            {sc.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {AUTO_SCAN_TIMEFRAMES.map((tf) => {
                          const selected = stratScanTfs.includes(tf);
                          return (
                            <button
                              key={tf}
                              type="button"
                              disabled={Boolean(stratScanProgress?.active)}
                              onClick={() =>
                                setStratScanTfs((prev) =>
                                  prev.includes(tf) ? prev.filter((x) => x !== tf) : [...prev, tf]
                                )
                              }
                              className={`px-2 py-1 rounded text-[10px] font-mono font-bold border transition ${
                                selected
                                  ? "bg-indigo-500/25 border-indigo-400 text-indigo-200"
                                  : "bg-slate-950 border-slate-800 text-slate-500 hover:text-slate-300"
                              }`}
                            >
                              {tf}
                            </button>
                          );
                        })}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={stratScanYears}
                          disabled={Boolean(stratScanProgress?.active)}
                          onChange={(e) => setStratScanYears(Number(e.target.value) as 1 | 2 | 3 | 5)}
                          className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[10px] font-mono text-white"
                        >
                          <option value={1}>Last 1 Year</option>
                          <option value={2}>Last 2 Years</option>
                          <option value={3}>Last 3 Years</option>
                          <option value={5}>Last 5 Years</option>
                        </select>
                        <select
                          value={stratScanMinWinRate}
                          disabled={Boolean(stratScanProgress?.active)}
                          onChange={(e) => setStratScanMinWinRate(Number(e.target.value))}
                          className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[10px] font-mono text-emerald-300"
                        >
                          <option value={0}>Profit-Only (Any Win%)</option>
                          <option value={40}>Min Win Rate: 40%</option>
                          <option value={45}>Min Win Rate: 45%</option>
                          <option value={50}>Min Win Rate: 50%</option>
                          <option value={55}>Min Win Rate: 55%</option>
                          <option value={60}>Min Win Rate: 60%</option>
                        </select>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={Boolean(stratScanProgress?.active)}
                          onClick={runStrategyMatrixAutoScan}
                          className="flex-1 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-bold text-[11px] transition"
                        >
                          {stratScanProgress?.active
                            ? `${stratScanProgress.pct}% Auto-Scanning...`
                            : "Scan & Auto-Configure"}
                        </button>
                        {stratScanProgress?.active && (
                          <button
                            type="button"
                            onClick={async () => {
                              stratScanAbortRef.current = true;
                              await fetch("/api/gold-portal/auto-scan-job", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ action: "stop" }),
                              }).catch(() => {});
                              setStratScanProgress(null);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-300 font-bold text-[10px]"
                          >
                            Stop
                          </button>
                        )}
                      </div>
                      {stratScanProgress && (
                        <div className="p-2 rounded-lg bg-slate-950 border border-indigo-500/30 space-y-1">
                          <div className="flex justify-between text-[10px] font-mono">
                            <span className="text-indigo-200 font-semibold">{stratScanProgress.label}</span>
                            <span className="text-white font-bold">{stratScanProgress.pct}%</span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-900 overflow-hidden">
                            <div
                              className="h-full bg-indigo-500 transition-all duration-300"
                              style={{ width: `${Math.max(2, stratScanProgress.pct)}%` }}
                            />
                          </div>
                          <div className="text-[9px] font-mono text-slate-400 truncate">{stratScanProgress.detail}</div>
                        </div>
                      )}
                      {stratScanSummary.length > 0 && (
                        <div className="max-h-56 overflow-y-auto border border-slate-800 rounded-lg bg-slate-950 p-1.5">
                          <div className="text-[10px] font-bold text-slate-300 mb-1 px-1">
                            Scan Summary (Trades, Win%, Profit, Profitable TFs & Selected TFs)
                          </div>
                          <table className="w-full text-[9px] font-mono">
                            <thead>
                              <tr className="text-slate-500 border-b border-slate-800 text-left">
                                <th className="py-1 px-1">Strategy</th>
                                <th className="py-1 px-1">Trd</th>
                                <th className="py-1 px-1">Win%</th>
                                <th className="py-1 px-1">Net$</th>
                                <th className="py-1 px-1">Profitable TFs</th>
                                <th className="py-1 px-1 text-right">Selected</th>
                              </tr>
                            </thead>
                            <tbody>
                              {stratScanSummary.map((row) => {
                                const profTfs = Array.isArray(row.profitableTimeframes)
                                  ? row.profitableTimeframes
                                  : row.bestTimeframe
                                    ? [{ timeframe: row.bestTimeframe, trades: row.totalTrades, winRate: row.avgWinRate, netProfit: row.totalNetProfit }]
                                    : [];
                                return (
                                  <tr key={row.strategyId} className="border-b border-slate-900">
                                    <td className="py-1 px-1 font-sans text-slate-200 truncate max-w-[100px]">
                                      {row.strategyName}
                                    </td>
                                    <td className="py-1 px-1 text-slate-300">{row.totalTrades}</td>
                                    <td className="py-1 px-1 text-slate-300">{row.avgWinRate}%</td>
                                    <td
                                      className={`py-1 px-1 font-bold ${
                                        row.totalNetProfit >= 0 ? "text-emerald-400" : "text-rose-400"
                                      }`}
                                    >
                                      ${row.totalNetProfit}
                                    </td>
                                    <td className="py-1 px-1 text-emerald-300">
                                      {profTfs.length > 0
                                        ? profTfs.map((p) => `${p.timeframe}(+$${Math.round(p.netProfit)}/${p.winRate}%)`).join(" ")
                                        : "None"}
                                    </td>
                                    <td className="py-1 px-1 text-right text-amber-300">
                                      {row.passedTimeframes.length > 0 ? row.passedTimeframes.join(",") : "None"}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    <div className="border-t border-slate-800/80 pt-2 space-y-1.5">
                      <div className="text-[11px] font-semibold text-white">Saved Strategy Presets</div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={presetNameInput}
                          onChange={(e) => setPresetNameInput(e.target.value)}
                          placeholder="Preset name (e.g. 5m/15m Breakout)"
                          className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-[11px] text-white"
                        />
                        <button
                          type="button"
                          disabled={presetBusy || !presetNameInput.trim()}
                          onClick={async () => {
                            setPresetBusy(true);
                            try {
                              const r = await fetch("/api/gold-portal/presets", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ action: "save", name: presetNameInput.trim() }),
                              });
                              const d = await r.json();
                              if (d.success) {
                                setPresets(d.presets || []);
                                setPresetNameInput("");
                                showToast("ok", "Preset saved!");
                              } else {
                                showToast("err", d.error || "Failed to save preset");
                              }
                            } finally {
                              setPresetBusy(false);
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-[10px]"
                        >
                          Save
                        </button>
                      </div>
                      {presets.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {presets.map((p) => (
                            <div
                              key={p.id}
                              className="inline-flex items-center gap-1 rounded-md bg-slate-950 border border-slate-700 px-2 py-1 text-[10px]"
                            >
                              <button
                                type="button"
                                onClick={async () => {
                                  const r = await fetch("/api/gold-portal/presets", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ action: "load", id: p.id }),
                                  });
                                  const d = await r.json();
                                  if (d.success) {
                                    showToast("ok", `Loaded preset "${p.name}"`);
                                    refreshPortal(selectedTf);
                                  }
                                }}
                                className="text-sky-300 hover:text-sky-200 font-semibold"
                                title={`Load preset "${p.name}"`}
                              >
                                {p.name}
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const r = await fetch("/api/gold-portal/presets", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ action: "delete", id: p.id }),
                                  });
                                  const d = await r.json();
                                  if (d.success) setPresets(d.presets || []);
                                }}
                                className="text-slate-500 hover:text-rose-400 ml-1"
                                title="Delete preset"
                              >
                                ✕
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-semibold text-slate-300">
                      Intraday Gold Strategies ({config.enabledStrategies.filter((id) => !id.startsWith("SCALP_")).length}/{INTRADAY_GOLD_STRATEGIES.length} active)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          updateConfig({
                            enabledStrategies: [...RECOMMENDED_SWING_STRATEGIES],
                            strategiesByTimeframe: {},
                          })
                        }
                        className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40"
                        title="6 strategies that were net positive on the 5m and 15m backtests"
                      >
                        Swing Preset ({RECOMMENDED_SWING_STRATEGIES.length})
                      </button>
                      {config.strategiesByTimeframe && Object.keys(config.strategiesByTimeframe).length > 0 && (
                        <button
                          type="button"
                          onClick={() => updateConfig({ strategiesByTimeframe: {} })}
                          className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700"
                        >
                          Reset TF Overrides
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-400 mb-2">
                    Click any timeframe pill (5m, 15m, 1h...) on a strategy to turn it ON/OFF specifically for that timeframe.
                  </p>
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {INTRADAY_GOLD_STRATEGIES.map((st) => {
                      const enabled = config.enabledStrategies.includes(st.id);
                      const tfChoices: Array<"1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h"> = [
                        "1m",
                        "3m",
                        "5m",
                        "15m",
                        "30m",
                        "1h",
                        "4h",
                      ];
                      const activeMultiTfs = config.enabledTimeframes || [config.timeframe];
                      return (
                        <div
                          key={st.id}
                          className={`flex items-start gap-2.5 p-2 rounded-xl border transition ${
                            enabled
                              ? "bg-amber-500/5 border-amber-500/30"
                              : "bg-slate-900/50 border-slate-800/80 opacity-65"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={() => {
                              const next = enabled
                                ? config.enabledStrategies.filter((x) => x !== st.id)
                                : [...config.enabledStrategies, st.id];
                              const nextMap = { ...(config.strategiesByTimeframe || {}) };
                              for (const k of Object.keys(nextMap) as Array<keyof typeof nextMap>) {
                                const arr = nextMap[k];
                                if (Array.isArray(arr)) {
                                  nextMap[k] = enabled
                                    ? arr.filter((x) => x !== st.id)
                                    : Array.from(new Set([...arr, st.id]));
                                }
                              }
                              updateConfig({ enabledStrategies: next, strategiesByTimeframe: nextMap });
                            }}
                            className="mt-0.5 accent-amber-500 cursor-pointer"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-white">{st.name}</span>
                              <span className="flex items-center gap-1 shrink-0">
                                {VERIFIED_STRATEGY_BADGES[st.id] && (
                                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                    {VERIFIED_STRATEGY_BADGES[st.id]}
                                  </span>
                                )}
                                {RETIRED_STRATEGIES.includes(st.id) && (
                                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
                                    Retired
                                  </span>
                                )}
                                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-amber-300">
                                  {st.category}
                                </span>
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-400">{st.desc}</div>
                            {STRATEGY_VERDICT_NOTE[st.id] && (
                              <div className="text-[10px] text-rose-300/80">
                                Backtest: {STRATEGY_VERDICT_NOTE[st.id]}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-1 mt-1.5">
                              {tfChoices.map((tf) => {
                                const listForTf =
                                  config.strategiesByTimeframe?.[tf] ?? config.enabledStrategies;
                                const isTfOn = listForTf.includes(st.id);
                                const isBotTf = activeMultiTfs.includes(tf);
                                return (
                                  <button
                                    key={tf}
                                    type="button"
                                    onClick={() => {
                                      const curList =
                                        config.strategiesByTimeframe?.[tf] ?? [...config.enabledStrategies];
                                      const nextTfList = isTfOn
                                        ? curList.filter((x) => x !== st.id)
                                        : Array.from(new Set([...curList, st.id]));
                                      updateConfig({
                                        strategiesByTimeframe: {
                                          ...(config.strategiesByTimeframe || {}),
                                          [tf]: nextTfList,
                                        },
                                      });
                                    }}
                                    title={`Toggle ${st.name} on ${tf} (${isTfOn ? "ON" : "OFF"})`}
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border transition ${
                                      isTfOn
                                        ? isBotTf
                                          ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
                                          : "bg-amber-500/15 border-amber-500/40 text-amber-300"
                                        : "bg-slate-950 border-slate-800 text-slate-500 hover:text-slate-300"
                                    }`}
                                  >
                                    {tf}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                  </div>
                )}

                {settingsSubTab === "style" && (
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
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Cooldown (min)</label>
                    <input
                      type="number"
                      min="0"
                      max="120"
                      value={config.cooldownMinutes}
                      onChange={(e) =>
                        updateConfig({ cooldownMinutes: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Max Daily Loss %</label>
                    <input
                      type="number"
                      step="0.5"
                      min="1"
                      max="50"
                      value={config.maxDailyLossPct}
                      onChange={(e) =>
                        updateConfig({ maxDailyLossPct: Number(e.target.value) || 4 })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Max Lots Cap</label>
                    <input
                      type="number"
                      step="0.05"
                      min="0.01"
                      max="50"
                      value={config.maxLots}
                      onChange={(e) =>
                        updateConfig({ maxLots: Number(e.target.value) || 0.25 })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">ATR SL Multiplier</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.8"
                      max="4"
                      value={config.atrSlMultiplier}
                      onChange={(e) =>
                        updateConfig({ atrSlMultiplier: Number(e.target.value) || 1.35 })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Partial TP1 %</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={config.partialTp1Pct}
                      onChange={(e) =>
                        updateConfig({ partialTp1Pct: Number(e.target.value) || 30 })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Partial TP2 %</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={config.partialTp2Pct}
                      onChange={(e) =>
                        updateConfig({ partialTp2Pct: Number(e.target.value) || 30 })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div className="col-span-2 p-2.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2 text-xs">
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-slate-200 font-semibold">
                        Daily Profit Target Lock (Optional)
                      </span>
                      <input
                        type="checkbox"
                        checked={Boolean(config.dailyProfitTargetEnabled)}
                        onChange={(e) => updateConfig({ dailyProfitTargetEnabled: e.target.checked })}
                        className="accent-emerald-500"
                      />
                    </label>
                    {config.dailyProfitTargetEnabled && (
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
                          Lock Bot When Daily Profit Reaches ($)
                        </label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={config.dailyProfitTargetUsd ?? 70}
                          onChange={(e) =>
                            updateConfig({ dailyProfitTargetUsd: Math.max(1, Number(e.target.value) || 70) })
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-xs font-mono text-emerald-300"
                        />
                      </div>
                    )}
                    <label className="flex items-center justify-between cursor-pointer pt-1 border-t border-slate-800/70">
                      <span className="text-slate-300">
                        Auto Equity Lot Scaling (0.01 / $100)
                      </span>
                      <input
                        type="checkbox"
                        checked={Boolean(config.autoEquityLotScalingEnabled)}
                        onChange={(e) => updateConfig({ autoEquityLotScalingEnabled: e.target.checked })}
                        className="accent-amber-500"
                      />
                    </label>
                  </div>
                </div>
                )}

                {settingsSubTab === "safety" && (
                <>
                <div className="space-y-2 pt-2 border-t border-slate-800 text-xs">
                  <div className="text-[11px] font-bold text-slate-300">Trading Sessions (UTC)</div>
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
                  {riskSettings && (
                    <div className="pt-2 border-t border-slate-800/70 flex flex-wrap gap-3 text-[11px] text-slate-300">
                      {([
                        ["requireStopLoss", "Require SL"],
                        ["requireTakeProfit", "Require TP"],
                        ["newsBlackoutEnabled", "News Blackout"],
                        ["requireBrokerFeed", "Broker Feed Only"],
                      ] as Array<[string, string]>).map(([key, label]) => (
                        <label key={key} className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(riskSettings?.[key])}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              const next = { ...(riskSettings || {}), [key]: checked };
                              setRiskSettings(next);
                              void fetch("/api/gold-portal/risk", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ [key]: checked }),
                              }).catch(() => {});
                            }}
                            className="accent-emerald-500"
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
                <div className="space-y-2.5 pt-1 text-xs">
                  {[
                    {
                      key: "partialTpEnabled",
                      label: "Multi-Target Partial TP (TP1/TP2/TP3)",
                      tip: "ON = takes partial profit at TP1, TP2, and runner TP3. Turn OFF to use a single TP only.",
                    },
                    {
                      key: "dynamicSizingEnabled",
                      label: "Dynamic Confluence Sizing (A+ Boost)",
                      tip: "ON = scales size to 1.4x on 85%+ A+ setups and 0.65x on lower-confluence setups.",
                    },
                    {
                      key: "dayOfWeekBiasEnabled",
                      label: "Environment & Weekday Bias (EMA50 / PDH-PDL / Macro)",
                      tip: "ON = combines Daily EMA50 trend regime, PDH/PDL exhaustion, DXY/US10Y macro, Asian range TP adaptation, and Sat/Sun market-off guard.",
                    },
                    {
                      key: "postNewsCooldownEnabled",
                      label: "Post-News Volatility Cool-Down",
                      tip: "ON = waits after high-impact news until candle range calms below 2.2x ATR.",
                    },
                    {
                      key: "skipDeadChop",
                      label: "Skip Dead Chop (Low-ADX Sideways)",
                      tip: "ON = blocks low-ADX sideways chop to protect capital. Turn OFF to allow signals even in dead chop.",
                    },
                    {
                      key: "autoBreakeven",
                      label: "Auto-Breakeven+ SL at 0.7R",
                      tip: "Automatically moves your Stop Loss to entry +0.1R once profit reaches 0.7x your initial risk.",
                    },
                    {
                      key: "autoTrailingStop",
                      label: "ATR Trailing Stop",
                      tip: "Trails your Stop Loss tighter behind price as profit expands. Never widens SL.",
                    },
                    {
                      key: "progressiveTrailingEnabled",
                      label: "Progressive ATR Trail (1.3x → 0.8x → 0.5x)",
                      tip: "ON = tightens trail distance automatically as profit grows: 1.3x ATR at +1R, 0.8x at +2R, and 0.5x at +3R+.",
                    },
                    {
                      key: "oppositeFlowEarlyExitEnabled",
                      label: "Opposite-Structure / Flow Early Exit",
                      tip: "ON = exits underwater trades early if an opposing candle breaks structure with 1.5x+ volume & 70%+ opposing orderflow.",
                    },
                    {
                      key: "rollingAutoThrottleEnabled",
                      label: "Rolling Performance Auto-Throttle",
                      tip: "ON = cuts size 0.5x (or pauses) if a strategy's last 10–15 trades drop below 35% win rate, and boosts hot (>65%) strategies.",
                    },
                    {
                      key: "smartWickReentryEnabled",
                      label: "Smart Wicked-Out Re-Entry",
                      tip: "ON = allows one instant re-entry if Gold sweeps your SL with a fast wick and the next candle reclaims with 65%+ orderflow.",
                    },
                    {
                      key: "skipIfMinLotExceedsRisk",
                      label: "Block if 0.01 lot > 1.5x Risk Cap",
                      tip: "Skips trades when even the minimum 0.01 lot would risk more than 1.5x your target Risk %.",
                    },
                    {
                      key: "autoEquityLotScalingEnabled",
                      label: "Auto Lot Growth (scales UP & DOWN with balance)",
                      tip: "ON = adds +0.01 lot each time your live equity crosses a balance step, and automatically drops back down if your balance falls.",
                    },
                  ].map((item) => (
                    <label key={item.key} className="flex items-center justify-between cursor-pointer">
                      <span className="text-slate-300 inline-flex items-center gap-1.5">
                        <span>{item.label}</span>
                        <InfoTooltip text={item.tip} />
                      </span>
                      <input
                        type="checkbox"
                        checked={Boolean((config as any)[item.key])}
                        onChange={(e) => updateConfig({ [item.key]: e.target.checked } as any)}
                        className="accent-amber-500"
                      />
                    </label>
                  ))}
                  {config.autoEquityLotScalingEnabled && (() => {
                    const stepUsd = Math.max(100, Number((config as any).autoLotStepUsd) || 500);
                    const capLots = Math.max(0.01, Math.min(1.0, Number((config as any).autoLotMaxLots) || 0.5));
                    return (
                      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
                        <div className="grid grid-cols-2 gap-2.5">
                          <label className="space-y-1">
                            <span className="text-[11px] text-slate-400">Balance per +0.01 Lot ($)</span>
                            <input
                              type="number"
                              min={100}
                              max={50000}
                              step={50}
                              value={stepUsd}
                              onChange={(e) =>
                                updateConfig({ autoLotStepUsd: Math.max(100, Number(e.target.value) || 500) } as any)
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] text-slate-400">Max Auto Lot Cap</span>
                            <input
                              type="number"
                              min={0.01}
                              max={1.0}
                              step={0.01}
                              value={capLots}
                              onChange={(e) =>
                                updateConfig({
                                  autoLotMaxLots: Number(Math.max(0.01, Math.min(1.0, Number(e.target.value) || 0.5)).toFixed(2)),
                                } as any)
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                            />
                          </label>
                        </div>
                        <p className="text-[10px] text-amber-200/80 leading-relaxed">
                          &lt;${stepUsd * 2}: <strong>0.01</strong> · ${stepUsd * 2}: <strong>0.02</strong> · ${stepUsd * 3}: <strong>0.03</strong> (max <strong>{capLots.toFixed(2)}</strong>). Automatically scales <strong>down</strong> if balance drops.
                        </p>
                      </div>
                    );
                  })()}
                </div>
                </>
                )}

                <button
                  onClick={() => updateConfig(config, true)}
                  className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition shadow-lg shadow-amber-500/10"
                >
                  Save Strategy &amp; Risk Settings
                </button>
              </div>
            )
          )}
        </div>
      </div>
      )}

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
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {[
                {
                  group: "Moving Averages & Trend",
                  items: [
                    { key: "ema200", label: "EMA 200 (Default)", hasPeriod: true },
                    { key: "ema50", label: "EMA 50", hasPeriod: true },
                    { key: "ema21", label: "EMA 21", hasPeriod: true },
                    { key: "ema9", label: "EMA 9", hasPeriod: true },
                    { key: "vwap", label: "Session VWAP (Default)" },
                    { key: "bollinger", label: "Bollinger Bands (20, 2)", hasPeriod: true },
                  ],
                },
                {
                  group: "Volume & Oscillators (Sub-Pane)",
                  items: [
                    { key: "volume", label: "Volume Histogram (Default)" },
                    { key: "rsi", label: "RSI Oscillator", hasPeriod: true },
                    { key: "macd", label: "MACD Histogram" },
                    { key: "atr", label: "ATR Volatility", hasPeriod: true },
                  ],
                },
                {
                  group: "Liquidity & Session Levels",
                  items: [
                    { key: "prevDayHL", label: "Previous Day High & Low (PDH/PDL)" },
                    { key: "prevWeekHL", label: "Previous Week High & Low (PWH/PWL)" },
                    { key: "sessionHL", label: "Asian / London / NY Session High & Low" },
                    { key: "supportResistance", label: "Support & Resistance Clusters" },
                    { key: "equalHL", label: "Equal Highs & Lows (BSL / SSL)" },
                    { key: "liquiditySweeps", label: "Liquidity Sweep Markers" },
                  ],
                },
                {
                  group: "Fair Value Gaps, Order Blocks & Signals",
                  items: [
                    { key: "fvg", label: "Fair Value Gaps (FVG)" },
                    { key: "orderBlocks", label: "Order Blocks (OB)" },
                    { key: "tradingSignals", label: "Trading Signal B / S Markers" },
                  ],
                },
              ].map((grp) => (
                <div key={grp.group} className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    {grp.group}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {grp.items.map((item) => {
                      const cfg: any = (indicators as any)[item.key] || { enabled: false };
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
                              checked={Boolean(cfg.enabled)}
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
                </div>
              ))}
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

      {/* Binance Sub-Account / Demo Connection & Risk Modal */}
      {showBinanceModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0b101b] border border-amber-500/35 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-amber-300">Binance Futures (XAUUSDT) Control Center</h3>
                <p className="text-[11px] text-slate-400">
                  {bnLeverage}x Leverage • Isolated/Cross Margin • Margin Ratio Guard • Local Demo Toggle
                </p>
              </div>
              <button
                onClick={() => {
                  setBnModalFeedback(null);
                  setShowBinanceModal(false);
                }}
                className="text-slate-400 hover:text-white px-2 py-1"
              >
                ✕
              </button>
            </div>

            {bnModalFeedback && (
              <div
                className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 ${
                  bnModalFeedback.type === "ok"
                    ? "bg-emerald-950/80 border-emerald-500/50 text-emerald-200"
                    : "bg-rose-950/80 border-rose-500/50 text-rose-200"
                }`}
              >
                <span>{bnModalFeedback.text}</span>
                <button onClick={() => setBnModalFeedback(null)} className="opacity-70 hover:opacity-100">
                  ✕
                </button>
              </div>
            )}

            {(binanceInfo?.connected || binanceInfo?.hasCredentials) && (
              <div className="flex gap-2 border-b border-slate-800 pb-2">
                <button
                  onClick={() => setBnModalTab("account")}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition ${
                    bnModalTab === "account" ? "bg-amber-500 text-slate-950" : "bg-slate-900 text-slate-400"
                  }`}
                >
                  Account &amp; Risk Controls
                </button>
                <button
                  onClick={() => setBnModalTab("connect")}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition ${
                    bnModalTab === "connect" ? "bg-amber-500 text-slate-950" : "bg-slate-900 text-slate-400"
                  }`}
                >
                  API Connection
                </button>
              </div>
            )}

            {(binanceInfo?.connected || binanceInfo?.hasCredentials) && bnModalTab === "account" && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2 font-mono">
                  <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                    <div className="text-[10px] text-slate-400">Wallet Balance</div>
                    <div className="text-sm font-bold text-white">${binanceInfo.snapshot?.balance?.toFixed(2) ?? "0.00"}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                    <div className="text-[10px] text-slate-400">Margin Ratio</div>
                    <div className={`text-sm font-bold ${(binanceInfo.snapshot?.marginRatioPct ?? 0) >= bnMaxMarginRatio ? "text-rose-400" : "text-emerald-400"}`}>
                      {binanceInfo.snapshot?.marginRatioPct ?? 0}% <span className="text-[10px] text-slate-400">/ {bnMaxMarginRatio}%</span>
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                    <div className="text-[10px] text-slate-400">Available Margin</div>
                    <div className="text-sm font-bold text-sky-300">${binanceInfo.snapshot?.freeMargin?.toFixed(2) ?? "0.00"}</div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Leverage (1x–100x)</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={bnLeverageInput}
                      onChange={(e) => setBnLeverageInput(e.target.value)}
                      placeholder="e.g. 20"
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Margin Mode</label>
                    <select
                      value={bnMarginType}
                      onChange={(e) => setBnMarginType(e.target.value as "ISOLATED" | "CROSSED")}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-white font-mono"
                    >
                      <option value="ISOLATED">ISOLATED</option>
                      <option value="CROSSED">CROSSED</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Max Margin Ratio %</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={bnMaxMarginInput}
                      onChange={(e) => setBnMaxMarginInput(e.target.value)}
                      placeholder="e.g. 1"
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                    />
                  </div>
                </div>

                {(() => {
                  const walletBal = Number(binanceInfo.snapshot?.balance ?? 0);
                  const previewLev = Number(bnLeverageInput);
                  const previewMarginPct = Number(bnMaxMarginInput);
                  const validLev = Number.isFinite(previewLev) && previewLev > 0 ? previewLev : bnLeverage;
                  const validMargin = Number.isFinite(previewMarginPct) && previewMarginPct > 0 ? previewMarginPct : bnMaxMarginRatio;
                  const marginUsd = walletBal * (validMargin / 100);
                  const tradeWorthUsd = marginUsd * validLev;
                  const refGoldPrice = liveBid > 0 ? liveBid : 2650;
                  const estXau = tradeWorthUsd / refGoldPrice;
                  const minMarginNeededPct =
                    walletBal > 0 && validLev > 0 ? (5 / (walletBal * validLev)) * 100 : 0;
                  return (
                    <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1.5 font-mono text-[11px]">
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Margin at {validMargin}% of ${walletBal.toFixed(2)}:</span>
                        <span className="font-bold text-white">${marginUsd.toFixed(2)}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Execution Worth at {validLev}x Leverage:</span>
                        <span className="font-bold text-amber-300">
                          ${tradeWorthUsd.toFixed(2)} (~{estXau.toFixed(4)} XAU)
                        </span>
                      </div>
                      {walletBal > 0 && tradeWorthUsd < 5 && (
                        <div className="text-[10px] text-amber-400 font-sans pt-0.5">
                          Note: Binance XAUUSDT minimum order is ~$5.00 notional (needs at least{" "}
                          {minMarginNeededPct.toFixed(1)}% margin at {validLev}x).
                        </div>
                      )}
                    </div>
                  );
                })()}

                <button
                  disabled={bnBusy}
                  onClick={async () => {
                    const parsedLev = Number(bnLeverageInput.trim());
                    const parsedMargin = Number(bnMaxMarginInput.trim());
                    if (!Number.isFinite(parsedLev) || parsedLev < 1 || parsedLev > 100) {
                      const msg = "Leverage must be a number between 1x and 100x.";
                      setBnModalFeedback({ type: "err", text: msg });
                      showToast("err", msg);
                      return;
                    }
                    if (!Number.isFinite(parsedMargin) || parsedMargin < 0.1 || parsedMargin > 100) {
                      const msg = "Max Margin Ratio % must be between 0.1% and 100%.";
                      setBnModalFeedback({ type: "err", text: msg });
                      showToast("err", msg);
                      return;
                    }
                    const cleanLev = Math.round(parsedLev);
                    const cleanMargin = Number(parsedMargin.toFixed(2));
                    setBnModalFeedback(null);
                    setBnBusy(true);
                    try {
                      const r = await fetch("/api/gold-portal/binance", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "update_settings",
                          leverage: cleanLev,
                          marginType: bnMarginType,
                          maxMarginRatioPct: cleanMargin,
                        }),
                      });
                      const d = await r.json();
                      if (d.success) {
                        setBnLeverage(cleanLev);
                        setBnLeverageInput(String(cleanLev));
                        setBnMaxMarginRatio(cleanMargin);
                        setBnMaxMarginInput(String(cleanMargin));
                        const msg = `Saved Binance XAUUSDT: ${cleanLev}x ${bnMarginType}, Max Margin Ratio ${cleanMargin}%`;
                        setBnModalFeedback({ type: "ok", text: msg });
                        showToast("ok", msg);
                        refreshPortal(selectedTf);
                      } else {
                        const errMsg = d.error || "Failed to update Binance settings";
                        setBnModalFeedback({ type: "err", text: errMsg });
                        showToast("err", errMsg);
                      }
                    } finally {
                      setBnBusy(false);
                    }
                  }}
                  className="w-full py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold transition"
                >
                  Save Binance Leverage &amp; Margin Guard
                </button>

                <button
                  disabled={bnBusy}
                  onClick={async () => {
                    setBnBusy(true);
                    try {
                      const r = await fetch("/api/gold-portal/binance", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "preflight" }),
                      });
                      const d = await r.json();
                      if (d.success) {
                        showToast(
                          d.canPlaceOrder ? "ok" : "err",
                          d.canPlaceOrder
                            ? `Preflight PASSED! Min ${d.minQty} XAU needs $${d.minMarginReq} margin (${d.tgSent ? "Telegram sent" : "TG skipped"})`
                            : `Preflight WARNING: Needs $${d.minMarginReq} free margin (avail $${d.snapshot?.freeMargin})`
                        );
                      } else {
                        showToast("err", d.error || "Preflight failed");
                      }
                    } finally {
                      setBnBusy(false);
                    }
                  }}
                  className="w-full py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 font-bold transition"
                >
                  Run Preflight Check &amp; Test Telegram Alert
                </button>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    disabled={bnBusy}
                    onClick={async () => {
                      setBnBusy(true);
                      try {
                        const r = await fetch("/api/gold-portal/binance", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "toggle", enabled: !binanceInfo.enabled }),
                        });
                        const d = await r.json();
                        if (d.success) {
                          showToast("ok", d.enabled ? "Binance XAUUSDT Execution ENABLED" : "Switched to Local Demo (Binance Paused)");
                          refreshPortal(selectedTf);
                        }
                      } finally {
                        setBnBusy(false);
                      }
                    }}
                    className={`py-2 rounded-lg font-semibold border transition ${
                      binanceInfo.enabled
                        ? "bg-amber-500/15 border-amber-500/40 text-amber-200"
                        : "bg-emerald-500/15 border-emerald-500/40 text-emerald-200"
                    }`}
                  >
                    {binanceInfo.enabled ? "Pause Live (Use Local Demo)" : "Resume Binance Execution"}
                  </button>
                  <button
                    disabled={bnBusy}
                    onClick={async () => {
                      setBnBusy(true);
                      try {
                        const r = await fetch("/api/gold-portal/binance", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "cancel_orders" }),
                        });
                        const d = await r.json();
                        if (d.success) {
                          showToast("ok", "Cancelled all open Binance XAUUSDT orders");
                          refreshPortal(selectedTf);
                        }
                      } finally {
                        setBnBusy(false);
                      }
                    }}
                    className="py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold"
                  >
                    Cancel All Open Orders
                  </button>
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-slate-800">
                  <button
                    disabled={bnBusy}
                    onClick={async () => {
                      setBnBusy(true);
                      try {
                        const r = await fetch("/api/gold-portal/binance", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "close", closePct: 100 }),
                        });
                        const d = await r.json();
                        if (d.success) {
                          showToast("ok", "Closed Binance XAUUSDT position");
                          refreshPortal(selectedTf);
                        } else {
                          showToast("err", d.error || "No open position");
                        }
                      } finally {
                        setBnBusy(false);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-300 font-semibold"
                  >
                    Close XAUUSDT Position
                  </button>
                  <button
                    disabled={bnBusy}
                    onClick={async () => {
                      setBnBusy(true);
                      try {
                        await fetch("/api/gold-portal/binance", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "disconnect" }),
                        });
                        setBinanceInfo(null);
                        showToast("ok", "Disconnected Binance account");
                        refreshPortal(selectedTf);
                      } finally {
                        setBnBusy(false);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 border border-rose-500/30 text-rose-400 font-semibold"
                  >
                    Disconnect API
                  </button>
                </div>
              </div>
            )}

            {(!(binanceInfo?.connected || binanceInfo?.hasCredentials) || bnModalTab === "connect") && (
              <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBnIsDemo(false);
                    setBnLabel("Binance Sub-Account ($20)");
                  }}
                  className={`py-2 rounded-lg font-semibold border transition ${
                    !bnIsDemo
                      ? "bg-amber-500 text-slate-950 border-amber-400"
                      : "bg-slate-900 border-slate-800 text-slate-400"
                  }`}
                >
                  Sub-Account / Live
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBnIsDemo(true);
                    setBnLabel("Binance Demo (Testnet)");
                  }}
                  className={`py-2 rounded-lg font-semibold border transition ${
                    bnIsDemo
                      ? "bg-sky-500 text-slate-950 border-sky-400"
                      : "bg-slate-900 border-slate-800 text-slate-400"
                  }`}
                >
                  Demo (demo.binance.com)
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-[11px] text-slate-400 mb-1">Account Label</label>
                  <input
                    type="text"
                    value={bnLabel}
                    onChange={(e) => setBnLabel(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Leverage (x)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={bnLeverageInput}
                    onChange={(e) => setBnLeverageInput(e.target.value)}
                    placeholder="e.g. 20"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">API Key (Enable Reading + Futures ONLY)</label>
                <input
                  type="text"
                  value={bnApiKey}
                  onChange={(e) => setBnApiKey(e.target.value)}
                  placeholder="Paste Binance Sub-Account API Key..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">API Secret</label>
                <input
                  type="password"
                  value={bnSecret}
                  onChange={(e) => setBnSecret(e.target.value)}
                  placeholder="Paste Binance API Secret..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                />
              </div>

              <button
                disabled={bnBusy}
                onClick={async () => {
                  const parsedLev = Number(bnLeverageInput.trim());
                  if (!Number.isFinite(parsedLev) || parsedLev < 1 || parsedLev > 125) {
                    const msg = "Leverage must be a number between 1x and 125x.";
                    setBnModalFeedback({ type: "err", text: msg });
                    showToast("err", msg);
                    return;
                  }
                  const cleanLev = Math.round(parsedLev);
                  setBnBusy(true);
                  try {
                    const r = await fetch("/api/gold-portal/binance", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        action: "connect",
                        apiKey: bnApiKey,
                        apiSecret: bnSecret,
                        isDemo: bnIsDemo,
                        label: bnLabel,
                        leverage: cleanLev,
                      }),
                    });
                    const d = await r.json();
                    if (d.success) {
                      setBnApiKey("");
                      setBnSecret("");
                      setBinanceInfo(d);
                      setShowBinanceModal(false);
                      showToast("ok", `Connected ${d.label}! Balance: $${d.snapshot?.balance?.toFixed(2) ?? "0.00"} USDT`);
                      refreshPortal(selectedTf);
                    } else {
                      showToast("err", d.error || "Failed to connect Binance");
                    }
                  } finally {
                    setBnBusy(false);
                  }
                }}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold transition disabled:opacity-50"
              >
                {bnBusy ? "Verifying API..." : "Connect & Verify Binance Futures"}
              </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MetaTrader 5 (FP Markets / Fusion Markets) Modal */}
      {showMt5Modal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0d1424] border border-slate-800 rounded-2xl max-w-lg w-full p-5 space-y-4 text-xs shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-indigo-400" />
                <h3 className="text-sm font-bold text-white">MetaTrader 5 Bridge</h3>
              </div>
              <button
                onClick={() => setShowMt5Modal(false)}
                className="text-slate-400 hover:text-white text-sm font-bold"
              >
                ✕
              </button>
            </div>

            {mt5ModalFeedback && (
              <div
                className={`p-2.5 rounded-lg border text-[11px] ${
                  mt5ModalFeedback.type === "ok"
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                    : "bg-rose-500/10 border-rose-500/30 text-rose-300"
                }`}
              >
                {mt5ModalFeedback.text}
              </div>
            )}

            {(mt5Info?.connected || mt5Info?.hasCredentials) && (
              <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-bold text-white">{mt5Info.label}</div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      Login: {mt5Info.login} • Server: {mt5Info.server} • Symbol: {mt5Info.symbol || "XAUUSD"}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      mt5Info.connected && mt5Info.enabled
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-amber-500/20 text-amber-300"
                    }`}
                  >
                    {mt5Info.connected ? (mt5Info.enabled ? "ACTIVE" : "PAUSED") : "OFFLINE"}
                  </span>
                </div>

                {mt5Info.snapshot && (
                  <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                    <div className="p-2 rounded bg-slate-950 border border-slate-800">
                      <div className="text-slate-400">Balance</div>
                      <div className="text-white font-bold">${mt5Info.snapshot.balance?.toFixed(2)}</div>
                    </div>
                    <div className="p-2 rounded bg-slate-950 border border-slate-800">
                      <div className="text-slate-400">Equity</div>
                      <div className="text-emerald-300 font-bold">${mt5Info.snapshot.equity?.toFixed(2)}</div>
                    </div>
                    <div className="p-2 rounded bg-slate-950 border border-slate-800">
                      <div className="text-slate-400">Free Margin</div>
                      <div className="text-sky-300 font-bold">${mt5Info.snapshot.freeMargin?.toFixed(2)}</div>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  {(!mt5Info.enabled || exnessInfo?.enabled) && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch("/api/gold-portal/mt5", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "toggle", enabled: true }),
                        });
                        if (res.ok) {
                          setExnessInfo((prev: any) => (prev ? { ...prev, enabled: false } : prev));
                          setMt5Info((prev: any) => (prev ? { ...prev, enabled: true } : prev));
                          setMt5ModalFeedback({ type: "ok", text: "MT5 selected as active account!" });
                          showToast("ok", `Switched to ${mt5Info.label || "MT5"}`);
                          await refreshPortal(selectedTf);
                          setShowMt5Modal(false);
                        }
                      }}
                      className="flex-1 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 font-semibold"
                    >
                      Use MT5 (Select)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      const nextEnabled = !mt5Info.enabled;
                      if (nextEnabled && exnessInfo?.enabled) {
                        await fetch("/api/gold-portal/exness", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "toggle", enabled: false }),
                        }).catch(() => {});
                      }
                      const res = await fetch("/api/gold-portal/mt5", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "toggle", enabled: nextEnabled }),
                      });
                      if (res.ok) {
                        setMt5ModalFeedback({
                          type: "ok",
                          text: nextEnabled ? "MT5 selected & resumed!" : "MT5 paused — reverted to Binance/Demo.",
                        });
                        refreshPortal(selectedTf);
                      }
                    }}
                    className="flex-1 py-2 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-200 font-semibold"
                  >
                    {mt5Info.enabled ? "Pause MT5" : "Resume MT5"}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch("/api/gold-portal/mt5", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "disconnect" }),
                      });
                      setMt5ModalFeedback({ type: "ok", text: "MT5 disconnected." });
                      refreshPortal(selectedTf);
                    }}
                    className="px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-semibold"
                  >
                    Disconnect
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2.5">
              <div className="text-[11px] text-slate-400 font-semibold">Quick-Fill Broker Server</div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  // Whichever account is already connected is offered first, so adding another
                  // account never starts from someone else's broker.
                  ...(mt5Server
                    ? [{ label: mt5Label || mt5Server, server: mt5Server }]
                    : []),
                  { label: "Axi Demo", server: "Axi-US50-Demo" },
                  { label: "Axi Live", server: "Axi-Live" },
                  { label: "Exness Demo", server: "Exness-MT5Trial7" },
                  { label: "Exness Live", server: "Exness-MT5Real8" },
                ]
                  .filter((p, i, all) => all.findIndex((q) => q.server === p.server) === i)
                  .map((preset) => (
                  <button
                    key={preset.server}
                    type="button"
                    onClick={() => {
                      setMt5Server(preset.server);
                      setMt5Label(preset.label);
                    }}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-mono border transition ${
                      mt5Server === preset.server
                        ? "bg-indigo-500/25 border-indigo-400 text-indigo-200"
                        : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                    }`}
                  >
                    {preset.server}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">MT5 Login ID</label>
                  <input
                    type="text"
                    value={mt5Login}
                    onChange={(e) => setMt5Login(e.target.value)}
                    placeholder="e.g. 52104891"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">MT5 Password</label>
                  <input
                    type="password"
                    value={mt5Password}
                    onChange={(e) => setMt5Password(e.target.value)}
                    placeholder="Trader password"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Broker Server Name</label>
                  <input
                    type="text"
                    value={mt5Server}
                    onChange={(e) => setMt5Server(e.target.value)}
                    placeholder="Exness-MT5Trial7"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Gold Symbol (Optional)</label>
                  <input
                    type="text"
                    value={mt5Symbol}
                    onChange={(e) => setMt5Symbol(e.target.value)}
                    placeholder="Auto-detect (XAUUSD)"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Account Label</label>
                <input
                  type="text"
                  value={mt5Label}
                  onChange={(e) => setMt5Label(e.target.value)}
                  placeholder={mt5Server ? `${mt5Server} • ${mt5Login || "your account"}` : "e.g. Exness Demo"}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Leave empty to name the account after its server and login automatically.
                </p>
              </div>

              <details className="text-[11px] text-slate-400">
                <summary className="cursor-pointer hover:text-slate-200">Advanced Bridge URL / Token (Optional)</summary>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  <input
                    type="text"
                    value={mt5BridgeUrl}
                    onChange={(e) => setMt5BridgeUrl(e.target.value)}
                    placeholder="Default: http://mt5-bridge:8000"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                  />
                  <input
                    type="password"
                    value={mt5BridgeToken}
                    onChange={(e) => setMt5BridgeToken(e.target.value)}
                    placeholder="Bearer token (if set)"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                  />
                </div>
              </details>

              <button
                type="button"
                disabled={mt5Busy}
                onClick={async () => {
                  setMt5Busy(true);
                  setMt5ModalFeedback(null);
                  try {
                    const cleanServer = mt5Server.trim().replace(/^server(?=axi)/i, "");
                    const res = await fetch("/api/gold-portal/mt5", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        action: "connect",
                        login: mt5Login,
                        password: mt5Password,
                        server: cleanServer,
                        symbol: mt5Symbol || undefined,
                        label:
                          mt5Label.trim() ||
                          `${cleanServer || "MT5"} • ${mt5Login || "account"}`,
                        bridgeUrl: mt5BridgeUrl || undefined,
                        bridgeToken: mt5BridgeToken || undefined,
                      }),
                    });
                    const d = await res.json();
                    if (d.success) {
                      if (exnessInfo?.enabled) {
                        await fetch("/api/gold-portal/exness", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle", enabled: false }) }).catch(() => {});
                      }
                      setMt5ModalFeedback({
                        type: "ok",
                        text: `Connected ${d.label}! Symbol: ${d.symbol} • Balance: $${d.snapshot?.balance?.toFixed(2) ?? "0.00"}`,
                      });
                      setMt5Password("");
                      refreshPortal(selectedTf);
                    } else {
                      setMt5ModalFeedback({ type: "err", text: d.error || "Failed to connect MT5" });
                    }
                  } catch (err: any) {
                    setMt5ModalFeedback({ type: "err", text: err?.message || "Failed to connect MT5" });
                  } finally {
                    setMt5Busy(false);
                  }
                }}
                className="w-full py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-bold transition disabled:opacity-50"
              >
                {mt5Busy ? "Logging into MT5..." : "Connect & Verify MetaTrader 5"}
              </button>

              <button
                type="button"
                disabled={mt5Busy}
                onClick={async () => {
                  // Resume: reuse the saved account instead of making the user retype it after
                  // every bridge restart. The stored credentials are re-sent to MT5.
                  setMt5Busy(true);
                  setMt5ModalFeedback(null);
                  try {
                    const res = await fetch("/api/gold-portal/mt5", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "resume" }),
                    });
                    const d = await res.json();
                    if (d.success) {
                      setExnessInfo((prev: any) => (prev ? { ...prev, enabled: false } : prev));
                      setMt5Info((prev: any) => ({
                        ...(prev || {}),
                        connected: true,
                        enabled: true,
                        hasCredentials: true,
                        label: d.label || prev?.label,
                        login: d.login || prev?.login,
                        server: d.server || prev?.server,
                        symbol: d.symbol || prev?.symbol,
                        snapshot: d.snapshot || prev?.snapshot,
                      }));
                      setMt5ModalFeedback({
                        type: "ok",
                        text: `Resumed & selected ${d.label} • ${d.symbol} • $${d.snapshot?.balance?.toFixed(2) ?? "0.00"}`,
                      });
                      showToast("ok", `Switched to ${d.label || "MT5"}`);
                      await refreshPortal(selectedTf);
                      setShowMt5Modal(false);
                    } else {
                      setMt5ModalFeedback({ type: "err", text: d.error || "Could not resume the account" });
                    }
                  } catch (err: any) {
                    setMt5ModalFeedback({ type: "err", text: err?.message || "Could not resume the account" });
                  } finally {
                    setMt5Busy(false);
                  }
                }}
                className="w-full mt-2 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition disabled:opacity-50"
              >
                Resume saved account (no password needed)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Exness Trader API Modal */}
      {showExnessModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0d1424] border border-slate-800 rounded-2xl max-w-lg w-full p-5 space-y-4 text-xs shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Key className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-bold text-white">Exness Trader API</h3>
              </div>
              <button
                onClick={() => setShowExnessModal(false)}
                className="text-slate-400 hover:text-white text-sm font-bold"
              >
                ✕
              </button>
            </div>

            {exnModalFeedback && (
              <div
                className={`p-2.5 rounded-lg border text-[11px] ${
                  exnModalFeedback.type === "ok"
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                    : "bg-rose-500/10 border-rose-500/30 text-rose-300"
                }`}
              >
                {exnModalFeedback.text}
              </div>
            )}

            {(exnessInfo?.connected || exnessInfo?.hasCredentials) && (
              <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-bold text-white">{exnessInfo.label}</div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      Account #{exnessInfo.accountId} • {exnessInfo.symbol || "XAUUSD"} • {exnessInfo.accessPoint || exnessInfo.gatewayUrl}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      exnessInfo.connected && exnessInfo.enabled
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-amber-500/20 text-amber-300"
                    }`}
                  >
                    {exnessInfo.connected ? (exnessInfo.enabled ? "ACTIVE" : "PAUSED") : "OFFLINE"}
                  </span>
                </div>

                {exnessInfo.snapshot && (
                  <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                    <div className="p-2 rounded bg-slate-950 border border-slate-800">
                      <div className="text-slate-400">Balance</div>
                      <div className="text-white font-bold">${exnessInfo.snapshot.balance?.toFixed(2)}</div>
                    </div>
                    <div className="p-2 rounded bg-slate-950 border border-slate-800">
                      <div className="text-slate-400">Equity</div>
                      <div className="text-emerald-300 font-bold">${exnessInfo.snapshot.equity?.toFixed(2)}</div>
                    </div>
                    <div className="p-2 rounded bg-slate-950 border border-slate-800">
                      <div className="text-slate-400">Free Margin</div>
                      <div className="text-sky-300 font-bold">${exnessInfo.snapshot.freeMargin?.toFixed(2)}</div>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetch("/api/gold-portal/exness", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "toggle", enabled: !exnessInfo.enabled }),
                      });
                      if (res.ok) {
                        setExnModalFeedback({
                          type: "ok",
                          text: exnessInfo.enabled ? "Exness API paused." : "Exness API execution resumed!",
                        });
                        refreshPortal(selectedTf);
                      }
                    }}
                    className="flex-1 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-semibold"
                  >
                    {exnessInfo.enabled ? "Pause Exness" : "Resume Exness"}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch("/api/gold-portal/exness", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "disconnect" }),
                      });
                      setExnModalFeedback({ type: "ok", text: "Exness API disconnected." });
                      refreshPortal(selectedTf);
                    }}
                    className="px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-semibold"
                  >
                    Disconnect
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 text-[11px] text-slate-300">
                Uses Ed25519 request signing (EXN-API-KEY / EXN-SIGN) and Access Point discovery per Exness Trader API docs. Secret key is encrypted at rest.
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Account ID</label>
                  <input
                    type="text"
                    value={exnAccountId}
                    onChange={(e) => setExnAccountId(e.target.value)}
                    placeholder="31000302298"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Gateway Host (DNS Widget)</label>
                  <input
                    type="text"
                    value={exnGatewayUrl}
                    onChange={(e) => setExnGatewayUrl(e.target.value)}
                    placeholder="https://api.exness.com"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 font-mono text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-slate-400 mb-1">API Key (exnsk-...)</label>
                <input
                  type="text"
                  value={exnApiKey}
                  onChange={(e) => setExnApiKey(e.target.value)}
                  placeholder="exnsk-..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 font-mono text-white"
                />
              </div>

              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Secret Key (128-char hex or PKCS#8 PEM)</label>
                <input
                  type="password"
                  value={exnSecretKey}
                  onChange={(e) => setExnSecretKey(e.target.value)}
                  placeholder="128 hex chars from Exness Key Management"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 font-mono text-white"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Gold Symbol</label>
                  <input
                    type="text"
                    value={exnSymbol}
                    onChange={(e) => setExnSymbol(e.target.value)}
                    placeholder="XAUUSD"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Label</label>
                  <input
                    type="text"
                    value={exnLabel}
                    onChange={(e) => setExnLabel(e.target.value)}
                    placeholder="Exness Gold"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Mode</label>
                  <select
                    value={exnIsDemo ? "demo" : "live"}
                    onChange={(e) => setExnIsDemo(e.target.value === "demo")}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-white"
                  >
                    <option value="demo">Demo</option>
                    <option value="live">Live</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                disabled={exnBusy}
                onClick={async () => {
                  setExnBusy(true);
                  setExnModalFeedback(null);
                  try {
                    const res = await fetch("/api/gold-portal/exness", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        action: "connect",
                        apiKey: exnApiKey.trim(),
                        secretKey: exnSecretKey.trim(),
                        accountId: exnAccountId.trim(),
                        gatewayUrl: exnGatewayUrl.trim() || "https://api.exness.com",
                        symbol: exnSymbol.trim() || "XAUUSD",
                        label: exnLabel.trim() || "Exness Gold",
                        isDemo: exnIsDemo,
                      }),
                    });
                    const d = await res.json();
                    if (d.success) {
                      setExnModalFeedback({
                        type: "ok",
                        text: `Connected Exness #${d.connection?.accountId} • ${d.connection?.symbol} • $${d.snapshot?.balance?.toFixed(2) ?? "0.00"}`,
                      });
                      setExnSecretKey("");
                      refreshPortal(selectedTf);
                    } else {
                      setExnModalFeedback({ type: "err", text: d.error || "Exness connection failed" });
                    }
                  } catch (err: any) {
                    setExnModalFeedback({ type: "err", text: err?.message || "Exness connection failed" });
                  } finally {
                    setExnBusy(false);
                  }
                }}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition disabled:opacity-50"
              >
                {exnBusy ? "Connecting & Discovering Access Point..." : "Connect Exness API"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sticky Mobile Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0b101b]/95 backdrop-blur border-t border-slate-800 grid grid-cols-4 text-[11px] font-semibold">
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          className="py-2.5 flex flex-col items-center justify-center gap-0.5 text-amber-300 active:bg-slate-800"
        >
          <TrendingUp className="w-4 h-4" />
          <span>Chart</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setRightTab("ticket");
            document.getElementById("gold-right-panel")?.scrollIntoView({ behavior: "smooth" });
          }}
          className="py-2.5 flex flex-col items-center justify-center gap-0.5 text-slate-300 active:bg-slate-800"
        >
          <Zap className="w-4 h-4" />
          <span>Trade</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setRightTab("strategy");
            document.getElementById("gold-right-panel")?.scrollIntoView({ behavior: "smooth" });
          }}
          className="py-2.5 flex flex-col items-center justify-center gap-0.5 text-slate-300 active:bg-slate-800"
        >
          <Sliders className="w-4 h-4" />
          <span>Settings</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setDockTab("positions");
            document.getElementById("gold-bottom-dock")?.scrollIntoView({ behavior: "smooth" });
          }}
          className="py-2.5 flex flex-col items-center justify-center gap-0.5 text-slate-300 active:bg-slate-800"
        >
          <Layers className="w-4 h-4" />
          <span>Positions</span>
        </button>
      </nav>
    </div>
  );
}
