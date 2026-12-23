"use client";

import React, { useState, useMemo, useEffect } from "react";
import {
  Activity,
  Zap,
  History,
  Newspaper,
  FlaskConical,
  Award,
  Terminal,
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronUp,
  Calendar,
  ArrowUpDown,
  Send,
  Bot,
} from "lucide-react";
import GoldTelegramTab from "./GoldTelegramTab";
import GoldAiProvidersTab from "./GoldAiProvidersTab";
import GoldBrokerReplayCard from "./GoldBrokerReplayCard";
import { EquityCurveSvg } from "./EquityCurveSvg";
import { ALL_GOLD_STRATEGIES, GoldStrategyId } from "@/lib/goldConstants";
import type { CTraderPosition } from "@/lib/ctrader";
import type { GoldAuditEntry, GoldSignal, TradeReadinessReport } from "@/lib/goldEngine";

export type DockTabId =
  | "positions"
  | "signals"
  | "history"
  | "news"
  | "backtest"
  | "performance"
  | "telegram"
  | "ai"
  | "audit";

interface GoldBottomDockProps {
  isAdmin?: boolean;
  dockTab: DockTabId;
  setDockTab: (tab: DockTabId) => void;
  positions: CTraderPosition[];
  livePrice: number;
  orderBusy: boolean;
  onMoveBreakeven: (pos: CTraderPosition) => void;
  onClosePos: (pos: CTraderPosition, pct?: number) => void;
  activeSignals: GoldSignal[];
  readiness?: TradeReadinessReport | null;
  tradeStatus?: {
    status: string;
    headline: string;
    reasons: string[];
    feedSource: string;
    session: string;
    condition: string;
    atr: number;
    adx: number;
    spreadUsd: number | null;
  } | null;
  styleStats?: {
    scalp: { trades: number; wins: number; losses: number; winRate: number; netPnl: number };
    intraday: { trades: number; wins: number; losses: number; winRate: number; netPnl: number };
  } | null;
  signalHistory: GoldSignal[];
  onExecuteSignal: (sig: GoldSignal) => void;
  localDemo: any;
  newsState: any;
  newsEvents: any[];
  auditLog: GoldAuditEntry[];
  btTimeframe: "1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";
  setBtTimeframe: (tf: "1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d") => void;
  btCandlesLimit: number;
  setBtCandlesLimit: (n: number) => void;
  btStrategy: string;
  setBtStrategy: (s: string) => void;
  btLoading: boolean;
  btResult: any;
  btComparisons: any[];
  btSuite: any[];
  btAutoScan?: any;
  savedReports?: any[];
  activeReportId?: string | null;
  onSelectSavedReport?: (report: any) => void;
  onDeleteSavedReport?: (id: string) => void;
  btProgress?: {
    active: boolean;
    phase: "candles" | "strategies" | "done";
    pct: number;
    label: string;
    detail: string;
  } | null;
  onRunBacktest: (
    mode: "combined" | "compare_all" | "compare_suite" | "auto_scan",
    opts?: { frequency?: "BALANCED" | "AGGRESSIVE" | "CONSERVATIVE"; minConfirmingStrategies?: number }
  ) => void;
  onRunProgressiveScan?: (opts?: { frequency?: "BALANCED" | "AGGRESSIVE" | "CONSERVATIVE" }) => void;
  onStopProgressiveScan?: () => void;
  onApplyAutoScan?: (scan: any) => void;
  onUseStrategiesOnly?: (strategyIds: GoldStrategyId[]) => void;
  onReplayTrade?: (timestampSec: number, label?: string) => void;
  binanceActive?: boolean;
  binanceTrades?: any[];
  binanceForensics?: any;
  mt5Active?: boolean;
  mt5Trades?: any[];
  mt5Forensics?: any;
}

export const GoldBottomDock: React.FC<GoldBottomDockProps> = ({
  isAdmin = false,
  dockTab,
  setDockTab,
  positions,
  livePrice,
  orderBusy,
  onMoveBreakeven,
  onClosePos,
  activeSignals,
  readiness,
  tradeStatus,
  styleStats,
  signalHistory,
  onExecuteSignal,
  localDemo,
  newsState,
  newsEvents,
  auditLog,
  btTimeframe,
  setBtTimeframe,
  btCandlesLimit,
  setBtCandlesLimit,
  btStrategy,
  setBtStrategy,
  btLoading,
  btResult,
  btComparisons,
  btSuite,
  btAutoScan,
  savedReports = [],
  activeReportId = null,
  onSelectSavedReport,
  onDeleteSavedReport,
  btProgress,
  onRunBacktest,
  onRunProgressiveScan,
  onStopProgressiveScan,
  onApplyAutoScan,
  onUseStrategiesOnly,
  onReplayTrade,
  binanceActive = false,
  binanceTrades = [],
  binanceForensics = null,
  mt5Active = false,
  mt5Trades = [],
  mt5Forensics = null,
}) => {
  const renderExitBadge = (reason?: string | null, netPnl?: number) => {
    const net = Number(netPnl || 0);
    const r = String(reason || "").toUpperCase();
    const isTp =
      r.includes("TAKE PROFIT") || r.includes("TP1") || r.includes("TP2") || r.includes("TP3") || /\bTP\b/.test(r);
    const isTrailSl = r.includes("TRAIL") && net >= 0;
    const isBe =
      r.includes("BREAKEVEN") ||
      /\bBE\b/.test(r) ||
      (!isTp && !isTrailSl && net >= 0 && Math.abs(net) <= 0.35);
    const isSl =
      net < 0 ||
      r.includes("STOP LOSS") ||
      r.includes("STOPPED") ||
      (!isTp && !isTrailSl && /\bSL\b/.test(r));
    const tag = isBe ? "BE" : isTrailSl ? "TRAIL SL" : isSl ? "SL" : isTp ? "TP" : "PROFIT";
    const cls =
      tag === "SL"
        ? "bg-rose-500/15 text-rose-300 border border-rose-500/30"
        : tag === "TRAIL SL"
        ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
        : tag === "BE"
        ? "bg-blue-500/20 text-blue-300 border border-blue-500/40"
        : "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30";
    return (
      <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase ${cls}`}>
        {tag}
      </span>
    );
  };
  const [btMode, setBtMode] = useState<"combined" | "progressive_scan" | "auto_scan" | "compare_suite">("combined");
  const [btFreq, setBtFreq] = useState<"BALANCED" | "AGGRESSIVE" | "CONSERVATIVE">("BALANCED");
  const [btConfluence, setBtConfluence] = useState<number>(1);
  const [expandedSignalId, setExpandedSignalId] = useState<string | null>(null);
  const [signalFilter, setSignalFilter] = useState<"ALL" | "ACTIVE" | "SCALP" | "BUY" | "SELL" | "FILTERED">("ALL");
  const [histDirFilter, setHistDirFilter] = useState<"ALL" | "BUY" | "SELL">("ALL");
  const [histResFilter, setHistResFilter] = useState<"ALL" | "WIN" | "LOSS">("ALL");
  const [histSearch, setHistSearch] = useState("");
  const [histSortKey, setHistSortKey] = useState<"exitTime" | "netPnl" | "lots">("exitTime");
  const [histSortAsc, setHistSortAsc] = useState(false);
  const [expandedTradeId, setExpandedTradeId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNoteId, setSavingNoteId] = useState<number | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [savedNotesMap, setSavedNotesMap] = useState<Record<number, string>>({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [histPage, setHistPage] = useState(1);
  const [selectedTradeKeys, setSelectedTradeKeys] = useState<Set<string>>(() => new Set());
  const [copyToast, setCopyToast] = useState<string | null>(null);
  const HIST_PAGE_SIZE = 50;

  useEffect(() => {
    setHistPage(1);
  }, [histDirFilter, histResFilter, histSearch, histSortKey, histSortAsc, mt5Trades.length, binanceTrades.length]);

  const toggleTradeSelect = (key: string) => {
    setSelectedTradeKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const copySelectedTrades = async (rows: any[], isBroker: boolean) => {
    const picked = rows.filter((row: any) =>
      selectedTradeKeys.has(String(isBroker ? row.dealId : row.tradeId))
    );
    if (picked.length === 0) return;
    const formatted = picked
      .map((item: any, idx: number) => {
        const key = String(isBroker ? item.dealId : item.tradeId);
        const closedMs = isBroker ? item.timestamp : item.exitTime;
        const entryMs = item.entryTime;
        const side = item.side === "BUY" ? "LONG (BUY)" : item.side === "SELL" ? "SHORT (SELL)" : String(item.side || "");
        const net = Number(item.netPnl || 0);
        const env = item.entryEnv;
        const confluences = Array.isArray(env?.confluences) && env.confluences.length > 0
          ? env.confluences.join(", ")
          : "None recorded";
        const slTxt = item.origSl ?? item.stopLoss ? `$${Number(item.origSl ?? item.stopLoss).toFixed(2)}` : "N/A";
        const tpTxt = item.origTp ?? item.takeProfit ? `$${Number(item.origTp ?? item.takeProfit).toFixed(2)}` : "N/A";
        const note = savedNotesMap[isBroker ? item.dealId : item.tradeId] ?? item.userNotes ?? "";
        const exitUpper = String(item.exitReason || "").toUpperCase();
        const isBeOutcome =
          exitUpper.includes("BREAKEVEN") ||
          /\bBE\b/.test(exitUpper) ||
          (net >= 0 && Math.abs(net) <= 0.35 && !exitUpper.includes("TAKE PROFIT") && !exitUpper.includes("TP HIT"));
        const resultLabel = isBeOutcome ? "BE" : net >= 0 ? "WIN" : "LOSS";
        return [
          `=== Trade #${idx + 1} (${key}) ===`,
          `Result: ${resultLabel} (${net >= 0 ? "+" : ""}$${net.toFixed(2)}) | Fees: $${Number(item.commission || 0).toFixed(4)}`,
          `Position: ${side} | Lots: ${Number(item.lots || 0).toFixed(3)}`,
          `Strategy: ${item.strategy || "Manual"} (${item.style || (/scalp/i.test(String(item.strategy || "")) ? "SCALPING" : "INTRADAY")})`,
          `Entry -> Exit: $${Number(item.entryPrice ?? item.executionPrice ?? 0).toFixed(2)} -> $${Number(item.exitPrice ?? item.executionPrice ?? 0).toFixed(2)}`,
          `SL / TP: SL ${slTxt} | TP ${tpTxt}`,
          `Entry Time: ${entryMs ? new Date(entryMs).toLocaleString() : "N/A"} | Closed Time: ${closedMs ? new Date(closedMs).toLocaleString() : "N/A"}`,
          `Excursion: R=${item.rMultiple ?? 0}R | MFE=+${item.mfeR ?? 0}R | MAE=${item.maeR ?? 0}R`,
          `Session & Regime: ${env?.session || "N/A"} • ${env?.marketCondition || item.marketCondition || "N/A"}`,
          `Momentum & Flow: ADX ${env?.adx ?? "N/A"} | RSI ${env?.rsi ?? "N/A"} | Vol ${env?.volRatio ?? "N/A"}x | Orderflow ${env?.orderflowPct ?? "N/A"}%`,
          `HTF & EMA200: ${env?.htfBias || "N/A"} | EMA200 ${env?.trendAligned === true ? "Aligned" : env?.trendAligned === false ? "Counter-Trend" : "N/A"}`,
          `Entry Confluences (${env?.confidence ?? "N/A"}%): ${confluences}`,
          `Exit Reason: ${item.exitReason || "N/A"}`,
          `Why Won / Lost (Forensic Diagnosis): ${item.forensicDiagnosis || item.exitReason || "N/A"}`,
          ...(note ? [`Trader Note: ${note}`] : []),
        ].join("\n");
      })
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(formatted);
      setCopyToast(`Copied ${picked.length} trade dossier${picked.length > 1 ? "s" : ""}!`);
    } catch {
      setCopyToast("Clipboard blocked — check browser permissions");
    }
    setTimeout(() => setCopyToast(null), 3000);
  };

  const renderPaginationBar = (totalCount: number) => {
    const totalPages = Math.max(1, Math.ceil(totalCount / HIST_PAGE_SIZE));
    const safePage = Math.min(histPage, totalPages);
    const startIdx = totalCount === 0 ? 0 : (safePage - 1) * HIST_PAGE_SIZE + 1;
    const endIdx = Math.min(totalCount, safePage * HIST_PAGE_SIZE);
    const pageNums: (number | "...")[] = [];
    for (let p = 1; p <= totalPages; p++) {
      if (p === 1 || p === totalPages || Math.abs(p - safePage) <= 1) {
        pageNums.push(p);
      } else if (pageNums[pageNums.length - 1] !== "...") {
        pageNums.push("...");
      }
    }
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/70 text-xs font-mono">
        <span className="text-slate-400">
          Showing {startIdx}–{endIdx} of {totalCount} trades (50/page)
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setHistPage((p) => Math.max(1, p - 1))}
            className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 disabled:opacity-40"
          >
            Previous
          </button>
          {pageNums.map((p, i) =>
            p === "..." ? (
              <span key={`dots_${i}`} className="px-1.5 text-slate-500">...</span>
            ) : (
              <button
                key={`pg_${p}`}
                type="button"
                onClick={() => setHistPage(p)}
                className={`px-2.5 py-1 rounded border ${
                  p === safePage
                    ? "bg-amber-500/20 border-amber-500/50 text-amber-300 font-bold"
                    : "bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300"
                }`}
              >
                {p}
              </button>
            )
          )}
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setHistPage((p) => Math.min(totalPages, p + 1))}
            className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    );
  };

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const saveTradeNote = async (tradeId: number) => {
    setSavingNoteId(tradeId);
    setNoteError(null);
    try {
      const res = await fetch("/api/gold-portal/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_note", tradeId, userNotes: noteDraft }),
      });
      if (res.ok) {
        setSavedNotesMap((prev) => ({ ...prev, [tradeId]: noteDraft }));
      } else {
        const d = await res.json().catch(() => ({}));
        setNoteError(d.error || "Failed to save note");
      }
    } catch (err: any) {
      setNoteError(err?.message || "Failed to save note");
    } finally {
      setSavingNoteId(null);
    }
  };

  const saveLiveTradeNote = async (dealId: number) => {
    setSavingNoteId(dealId);
    setNoteError(null);
    try {
      const endpoint = mt5Active ? "/api/gold-portal/mt5" : "/api/gold-portal/binance";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_live_note", dealId, userNotes: noteDraft }),
      });
      if (res.ok) {
        setSavedNotesMap((prev) => ({ ...prev, [dealId]: noteDraft }));
      } else {
        const d = await res.json().catch(() => ({}));
        setNoteError(d.error || "Failed to save live note");
      }
    } catch (err: any) {
      setNoteError(err?.message || "Failed to save live note");
    } finally {
      setSavingNoteId(null);
    }
  };

  const exportForensicCsv = () => {
    const rows = filteredDemoHistory;
    if (!rows.length) return;
    const headers = [
      "TradeId", "EntryTime", "ExitTime", "Side", "Lots", "Strategy", "EntryPrice", "ExitPrice",
      "NetPnl", "RMultiple", "MFE_R", "MAE_R", "Session", "MarketCondition", "ADX", "RSI",
      "VolRatio", "OrderflowPct", "TrendAligned", "HTFBias", "Confidence", "Confluences",
      "ExitReason", "ForensicDiagnosis", "TraderNote",
    ];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [
      headers.join(","),
      ...rows.map((t) => {
        const e = t.entryEnv;
        const note = savedNotesMap[t.tradeId] ?? t.userNotes ?? "";
        return [
          t.tradeId,
          new Date(t.entryTime).toISOString(),
          new Date(t.exitTime).toISOString(),
          t.side,
          t.lots,
          t.strategy,
          t.entryPrice,
          t.exitPrice,
          t.netPnl,
          t.rMultiple ?? "",
          t.mfeR ?? "",
          t.maeR ?? "",
          e?.session ?? "",
          e?.marketCondition ?? t.marketCondition ?? "",
          e?.adx ?? "",
          e?.rsi ?? "",
          e?.volRatio ?? "",
          e?.orderflowPct ?? "",
          e?.trendAligned ?? "",
          e?.htfBias ?? "",
          e?.confidence ?? "",
          (e?.confluences || []).join(" | "),
          t.exitReason,
          t.forensicDiagnosis ?? "",
          note,
        ].map(esc).join(",");
      }),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gold_trade_forensics_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const closedTrades: any[] = localDemo?.closedTrades || [];
  const [seasonalityReport, setSeasonalityReport] = useState<any>(null);
  const [seasonalityLoading, setSeasonalityLoading] = useState(false);

  const loadSeasonality = async (force = false) => {
    setSeasonalityLoading(true);
    try {
      const res = await fetch(`/api/gold-portal/seasonality?limit=10000${force ? "&refresh=1" : ""}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const d = await res.json();
        if (d.success && d.report) setSeasonalityReport(d.report);
      }
    } catch {
      // ignore
    } finally {
      setSeasonalityLoading(false);
    }
  };

  useEffect(() => {
    if (dockTab === "performance" && !seasonalityReport && !seasonalityLoading) {
      void loadSeasonality(false);
    }
  }, [dockTab, seasonalityReport, seasonalityLoading]);

  const filteredDemoHistory = useMemo(() => {
    return closedTrades
      .filter((t) => {
        if (histDirFilter !== "ALL" && t.side !== histDirFilter) return false;
        if (histResFilter === "WIN" && t.netPnl <= 0) return false;
        if (histResFilter === "LOSS" && t.netPnl > 0) return false;
        if (histSearch.trim()) {
          const q = histSearch.toLowerCase();
          if (!String(t.strategy || "").toLowerCase().includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const valA = Number(a[histSortKey] || 0);
        const valB = Number(b[histSortKey] || 0);
        return histSortAsc ? valA - valB : valB - valA;
      });
  }, [closedTrades, histDirFilter, histResFilter, histSearch, histSortKey, histSortAsc]);

  const demoEquityPoints = useMemo(() => {
    const start = localDemo?.settings?.startingBalance || 10000;
    const asc = closedTrades.slice().reverse();
    let eq = start;
    const pts = [{ equity: start }];
    for (const t of asc) {
      eq += Number(t.netPnl || 0);
      pts.push({ equity: Number(eq.toFixed(2)) });
    }
    return pts;
  }, [closedTrades, localDemo?.settings?.startingBalance]);

  const combinedSignals = useMemo(() => {
    const histOnly = signalHistory.filter((h) => !activeSignals.some((a) => a.id === h.id));
    return [...activeSignals, ...histOnly]
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, 100);
  }, [activeSignals, signalHistory]);

  const liveBridgeActive = mt5Active || binanceActive;
  const liveBridgeTrades = mt5Active ? mt5Trades : binanceTrades;
  const liveBridgeForensics = mt5Active ? mt5Forensics : binanceForensics;
  const historyCount = liveBridgeActive ? liveBridgeTrades.length : closedTrades.length;

  const tabs: { id: DockTabId; label: string; icon: any }[] = [
    { id: "positions", label: `Open Positions (${positions.length})`, icon: Activity },
    { id: "signals", label: `Signal Feed (${activeSignals.length})`, icon: Zap },
    { id: "history", label: `Trade History (${historyCount})`, icon: History },
    { id: "news", label: "News & Macro", icon: Newspaper },
    { id: "backtest", label: "Backtester", icon: FlaskConical },
    { id: "performance", label: "Performance & Report", icon: Award },
    ...(isAdmin ? [{ id: "telegram" as DockTabId, label: "Telegram Signals", icon: Send }] : []),
    ...(isAdmin ? [{ id: "ai" as DockTabId, label: "AI Providers", icon: Bot }] : []),
    { id: "audit", label: `Bot Audit (${auditLog.length})`, icon: Terminal },
  ];

  const toggleSort = (key: "exitTime" | "netPnl" | "lots") => {
    if (histSortKey === key) setHistSortAsc((v) => !v);
    else {
      setHistSortKey(key);
      setHistSortAsc(false);
    }
  };

  return (
    <div className="bg-[#0b101b] border border-slate-800/80 rounded-xl overflow-hidden flex-1 min-h-[280px] flex flex-col">
      <div className="flex items-center gap-1 px-3 py-2 border-b border-slate-800/80 bg-slate-950/50 overflow-x-auto">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = dockTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setDockTab(t.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                active
                  ? "bg-amber-500/15 text-amber-300 border border-amber-500/35 font-semibold"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-900/60 border border-transparent"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      <div className="p-4 overflow-auto flex-1">
        {/* 1. OPEN POSITIONS */}
        {dockTab === "positions" && (
          positions.length === 0 ? (
            <div className="text-center py-10 text-xs text-slate-400">
              {liveBridgeActive
                ? "No open positions on your connected broker account."
                : "No open XAUUSD positions in your Local Demo account. Use the Order Ticket or Signal Feed to open a trade."}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-800/70">
                <div className="text-xs font-mono text-slate-300">
                  Total Floating:{" "}
                  {(() => {
                    const tot = positions.reduce((s, p) => s + Number(p.unrealizedPnl || 0), 0);
                    return (
                      <strong className={tot >= 0 ? "text-emerald-400" : "text-rose-400"}>
                        {tot >= 0 ? "+" : "-"}${Math.abs(tot).toFixed(2)}
                      </strong>
                    );
                  })()}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={orderBusy}
                    onClick={async () => {
                      const winners = positions.filter((p) => Number(p.unrealizedPnl || 0) > 0.5);
                      for (const p of winners) {
                        await onMoveBreakeven(p);
                      }
                    }}
                    title="Move all profitable open positions to Break-Even"
                    className="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-[11px] font-semibold text-sky-300 disabled:opacity-40"
                  >
                    Lock Profit (BE All)
                  </button>
                  <button
                    type="button"
                    disabled={orderBusy}
                    onClick={async () => {
                      for (const p of [...positions]) {
                        await onClosePos(p, 100);
                      }
                    }}
                    title="Close all open positions immediately"
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-[11px] font-semibold text-rose-300 disabled:opacity-40"
                  >
                    Close All ({positions.length})
                  </button>
                </div>
              </div>
              {positions.map((pos) => {
                const isProfit = pos.unrealizedPnl >= 0;
                const slDist = pos.stopLoss ? Math.abs(pos.entryPrice - pos.stopLoss) : 0;
                const curMove =
                  livePrice > 0
                    ? pos.side === "BUY"
                      ? livePrice - pos.entryPrice
                      : pos.entryPrice - livePrice
                    : 0;
                const curRR = slDist > 0 ? (curMove / slDist).toFixed(2) : "--";

                return (
                  <div
                    key={pos.positionId}
                    className={`p-3 rounded-xl bg-slate-900/65 border border-slate-800 border-l-4 ${
                      isProfit ? "border-l-emerald-500" : "border-l-rose-500"
                    } flex flex-wrap items-center justify-between gap-3`}
                  >
                    <div className="flex flex-wrap items-center gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-xs font-mono font-bold ${
                              pos.side === "BUY"
                                ? "bg-emerald-500/15 text-emerald-400"
                                : "bg-rose-500/15 text-rose-400"
                            }`}
                          >
                            {pos.side} {pos.lots.toFixed(2)}
                          </span>
                          <span className="text-xs font-mono text-slate-300">#{pos.positionId}</span>
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-amber-300 text-xs font-medium">
                            {pos.comment || "Manual"}
                          </span>
                        </div>
                        <div className="text-xs font-mono text-slate-400 mt-1 flex flex-wrap gap-x-4 gap-y-0.5">
                          <span>Entry: <strong className="text-slate-200">${pos.entryPrice.toFixed(2)}</strong></span>
                          <span>Now: <strong className="text-slate-200">${livePrice ? livePrice.toFixed(2) : "--"}</strong></span>
                          <span>SL: <strong className="text-rose-300">{pos.stopLoss ? `$${pos.stopLoss.toFixed(2)}` : "None"}</strong></span>
                          <span>TP: <strong className="text-emerald-300">{pos.takeProfit ? `$${pos.takeProfit.toFixed(2)}` : "None"}</strong></span>
                          <span>R:R: <strong className="text-slate-200">{curRR}R</strong></span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`text-base font-mono font-bold mr-2 ${
                          isProfit ? "text-emerald-400" : "text-rose-400"
                        }`}
                      >
                        {isProfit ? "+" : ""}${pos.unrealizedPnl.toFixed(2)}
                      </span>
                      <button
                        onClick={() => onMoveBreakeven(pos)}
                        disabled={orderBusy}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-medium text-slate-200 transition"
                        title="Move Stop Loss to Entry Price + $0.20"
                      >
                        Breakeven
                      </button>
                      {pos.lots >= 0.02 && (
                        <button
                          onClick={() => onClosePos(pos, 50)}
                          disabled={orderBusy}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-sky-300 transition"
                        >
                          Close 50%
                        </button>
                      )}
                      <button
                        onClick={() => onClosePos(pos, 100)}
                        disabled={orderBusy}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/35 text-xs font-semibold text-rose-300 transition"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        )}

        {/* 2. SIGNAL FEED (Advanced Signal Intelligence + Live Trade Readiness) */}
        {dockTab === "signals" && (
          <div className="space-y-3">
            {tradeStatus && (
              <div
                className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                  tradeStatus.status === "READY"
                    ? "bg-emerald-500/10 border-emerald-500/30"
                    : tradeStatus.status === "BLOCKED"
                      ? "bg-rose-500/10 border-rose-500/30"
                      : "bg-slate-900/90 border-slate-800"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-100">
                    Bot Status: <span className="text-amber-300">{tradeStatus.headline}</span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-400">
                    {tradeStatus.session} • {tradeStatus.condition} • ADX {Number(tradeStatus.adx || 0).toFixed(1)} • ATR ${Number(tradeStatus.atr || 0).toFixed(2)} • Feed: {tradeStatus.feedSource}
                  </div>
                </div>
                {tradeStatus.reasons.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {tradeStatus.reasons.map((r, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded bg-slate-950/80 border border-slate-800 text-[10px] font-mono text-slate-300"
                      >
                        {r}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
            {readiness && (
              <div className="p-3.5 rounded-xl bg-slate-900/80 border border-amber-500/25 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                      Live Trade Readiness &amp; Confluence Matrix
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                        readiness.verdict === "READY TO TRADE"
                          ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                          : readiness.verdict === "BUILDING SETUP"
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                          : "bg-slate-800 text-slate-300 border border-slate-700"
                      }`}
                    >
                      {readiness.verdict}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    Needed: <b className="text-white">{readiness.requiredCount}/{readiness.totalChecks}</b> confluences •{" "}
                    News:{" "}
                    <b className={newsState?.lockout?.isLocked ? "text-rose-400" : "text-emerald-400"}>
                      {newsState?.lockout?.isLocked ? "LOCKED" : "CLEAR"}
                    </b>
                  </div>
                </div>

                {/* BUY vs SELL Confluence Progress Bars */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="text-emerald-400 font-bold">BUY Confluences</span>
                      <span className="text-white font-bold">
                        {readiness.buyPassed} / {readiness.totalChecks}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 transition-all"
                        style={{ width: `${(readiness.buyPassed / Math.max(1, readiness.totalChecks)) * 100}%` }}
                      />
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="text-rose-400 font-bold">SELL Confluences</span>
                      <span className="text-white font-bold">
                        {readiness.sellPassed} / {readiness.totalChecks}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-rose-500 transition-all"
                        style={{ width: `${(readiness.sellPassed / Math.max(1, readiness.totalChecks)) * 100}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* 9 Live Confluences Breakdown */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  {readiness.checks.map((chk) => (
                    <div
                      key={chk.id}
                      className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800/90 space-y-1 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold text-white truncate" title={chk.explanation}>
                          {chk.name}
                        </span>
                        <div className="flex items-center gap-1 font-mono text-[10px] shrink-0">
                          <span
                            className={`px-1.5 py-0.5 rounded ${
                              chk.passedBuy
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-slate-800 text-slate-500"
                            }`}
                          >
                            B{chk.passedBuy ? "✓" : "✗"}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded ${
                              chk.passedSell
                                ? "bg-rose-500/20 text-rose-300"
                                : "bg-slate-800 text-slate-500"
                            }`}
                          >
                            S{chk.passedSell ? "✓" : "✗"}
                          </span>
                        </div>
                      </div>
                      <div className="font-mono text-amber-300 text-[10px] truncate" title={chk.currentValue}>
                        Now: {chk.currentValue}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate" title={chk.requirement}>
                        Need: {chk.requirement}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Strategy-by-Strategy Live Status */}
                {readiness.strategyStatuses.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800/80">
                    {readiness.strategyStatuses.map((st) => (
                      <div
                        key={st.id}
                        title={st.detail}
                        className={`px-2 py-1 rounded-lg border text-[10px] font-mono ${
                          st.status === "ACTIVE"
                            ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                            : st.status === "WAITING"
                            ? "bg-amber-500/10 border-amber-500/25 text-amber-200"
                            : "bg-slate-950 border-slate-800 text-slate-400"
                        }`}
                      >
                        <b>{st.name}:</b> {st.detail}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Signal Summary & Filter Bar */}
            <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3 text-xs">
                <span className="font-semibold text-amber-300">
                  {activeSignals.filter((s) => s.status === "ACTIVE").length} Actionable
                </span>
                <span className="text-slate-400">
                  BUY: <strong className="text-emerald-400">{combinedSignals.filter((s) => s.side === "BUY" && s.status === "ACTIVE").length}</strong>
                </span>
                <span className="text-slate-400">
                  SELL: <strong className="text-rose-400">{combinedSignals.filter((s) => s.side === "SELL" && s.status === "ACTIVE").length}</strong>
                </span>
              </div>
              <div className="flex items-center gap-1 flex-wrap">
                {(["ALL", "ACTIVE", "SCALP", "BUY", "SELL", "FILTERED"] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setSignalFilter(f)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold transition ${
                      signalFilter === f
                        ? "bg-amber-500 text-slate-950"
                        : "bg-slate-950 text-slate-400 hover:text-white border border-slate-800"
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {combinedSignals.filter((s) => {
              if (signalFilter === "ACTIVE") return s.status === "ACTIVE";
              if (signalFilter === "SCALP") return s.style === "SCALPING" || s.strategy.startsWith("SCALP_");
              if (signalFilter === "BUY") return s.side === "BUY";
              if (signalFilter === "SELL") return s.side === "SELL";
              if (signalFilter === "FILTERED") return s.status === "CONFLICT_FILTERED" || s.status === "BLOCKED_RISK" || s.status === "MONITOR_ONLY";
              return true;
            }).length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-400">
                No signals match this filter. Signals are evaluated strictly on confirmed candle closes.
              </div>
            ) : (
              <div className="space-y-2.5">
                {combinedSignals
                  .filter((s) => {
                    if (signalFilter === "ACTIVE") return s.status === "ACTIVE";
                    if (signalFilter === "SCALP") return s.style === "SCALPING" || s.strategy.startsWith("SCALP_");
                    if (signalFilter === "BUY") return s.side === "BUY";
                    if (signalFilter === "SELL") return s.side === "SELL";
                    if (signalFilter === "FILTERED") return s.status === "CONFLICT_FILTERED" || s.status === "BLOCKED_RISK" || s.status === "MONITOR_ONLY";
                    return true;
                  })
                  .slice(0, 20)
                  .map((sig) => {
                    const isExpanded = expandedSignalId === sig.id;
                    const isBuy = sig.side === "BUY";
                    const strengthColor =
                      sig.confidence >= 80
                        ? "bg-emerald-500"
                        : sig.confidence >= 68
                        ? "bg-amber-400"
                        : "bg-sky-400";

                    return (
                      <div
                        key={sig.id}
                        className={`p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 border-l-4 ${
                          isBuy ? "border-l-emerald-500" : "border-l-rose-500"
                        } space-y-2.5`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span
                              className={`px-2.5 py-0.5 rounded text-xs font-mono font-bold ${
                                isBuy
                                  ? "bg-emerald-500/15 text-emerald-400"
                                  : "bg-rose-500/15 text-rose-400"
                              }`}
                            >
                              {sig.side}
                            </span>
                            <span className="text-sm font-semibold text-white">{sig.strategyLabel}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                                sig.style === "SCALPING" || sig.strategy.startsWith("SCALP_")
                                  ? "bg-sky-500/20 text-sky-300 border border-sky-500/30"
                                  : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                              }`}
                            >
                              {sig.style === "SCALPING" || sig.strategy.startsWith("SCALP_") ? "SCALP" : "INTRADAY"}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px] font-mono">
                              {sig.timeframe} • {sig.confirmation || "CONFIRMED"}
                            </span>
                            {sig.timestamp > 0 && (() => {
                              const diffSec = Math.max(0, Math.floor((nowMs - sig.timestamp) / 1000));
                              const ago =
                                diffSec < 60
                                  ? `${diffSec}s ago`
                                  : diffSec < 3600
                                  ? `${Math.floor(diffSec / 60)}m ago`
                                  : diffSec < 86400
                                  ? `${Math.floor(diffSec / 3600)}h ${Math.floor((diffSec % 3600) / 60)}m ago`
                                  : `${Math.floor(diffSec / 86400)}d ago`;
                              const exactTime = new Date(sig.timestamp).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              });
                              return (
                                <span
                                  title={new Date(sig.timestamp).toLocaleString()}
                                  className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-amber-300 text-[11px] font-mono"
                                >
                                  {ago} ({exactTime})
                                </span>
                              );
                            })()}
                            {sig.status === "EXECUTED" && (
                              <span className="inline-flex items-center gap-1 text-xs text-emerald-400 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Executed
                              </span>
                            )}
                            {(sig.status === "BLOCKED_RISK" || sig.status === "CONFLICT_FILTERED") && (
                              <span className="inline-flex items-center gap-1 text-xs text-rose-400 font-medium">
                                <XCircle className="w-3.5 h-3.5" /> {sig.blockReason}
                              </span>
                            )}
                            {sig.status === "MONITOR_ONLY" && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[11px] text-sky-300 font-medium">
                                Monitor Only (No Auto-Trade)
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            <div className="flex items-center gap-1.5 mr-1">
                              <div className="w-16 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full ${strengthColor}`}
                                  style={{ width: `${Math.min(100, sig.confidence)}%` }}
                                />
                              </div>
                              <span className="text-xs font-mono font-bold text-amber-300">{sig.confidence}%</span>
                            </div>
                            <button
                              onClick={() => setExpandedSignalId(isExpanded ? null : sig.id)}
                              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 inline-flex items-center gap-1"
                            >
                              <span>Details</span>
                              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              onClick={() => onExecuteSignal(sig)}
                              disabled={orderBusy}
                              className={`px-3.5 py-1.5 rounded-lg font-bold text-xs transition ${
                                isBuy
                                  ? "bg-emerald-500 hover:bg-emerald-400 text-slate-950"
                                  : "bg-rose-500 hover:bg-rose-400 text-white"
                              } disabled:opacity-40`}
                            >
                              Execute {sig.side}
                            </button>
                          </div>
                        </div>

                        {/* Price Ladder */}
                        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 p-2.5 rounded-lg bg-slate-950/70 border border-slate-800/70 font-mono text-xs">
                          <div>
                            <div className="text-[10px] text-slate-500">ENTRY</div>
                            <div className="font-bold text-white">${sig.entryPrice.toFixed(2)}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">STOP LOSS</div>
                            <div className="font-bold text-rose-400">
                              ${sig.stopLoss.toFixed(2)} (-${sig.slDistance})
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">TP1 (30%)</div>
                            <div className="font-bold text-emerald-300">${(sig.tp1 || sig.takeProfit).toFixed(2)}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">TP2 (30%)</div>
                            <div className="font-bold text-emerald-400">${(sig.tp2 || sig.takeProfit).toFixed(2)}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">TP3 (Trail)</div>
                            <div className="font-bold text-emerald-400">${(sig.tp3 || sig.takeProfit).toFixed(2)}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">SIZE / RISK</div>
                            <div className="font-bold text-amber-300">
                              {sig.suggestedLots} lots (${sig.estimatedRiskUsd})
                            </div>
                          </div>
                        </div>

                        <div className="text-xs text-slate-300">
                          <span className="text-slate-400">Setup:</span> {sig.reason}
                        </div>

                        {isExpanded && (
                          <div className="pt-2 border-t border-slate-800/80 text-xs text-slate-400 font-mono flex flex-wrap gap-x-5 gap-y-1">
                            <span>Time: {new Date(sig.timestamp).toLocaleString()}</span>
                            <span>Market Direction: {sig.marketDirection}</span>
                            <span>Condition: {sig.marketCondition}</span>
                            <span>R:R Ratio: 1:{sig.rrRatio}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        )}

        {/* 3. TRADE HISTORY (Sortable & Filterable Table) */}
        {dockTab === "history" && (
          <div className="space-y-3">
            {styleStats && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                <div className="p-2.5 rounded-xl bg-sky-500/5 border border-sky-500/25 flex items-center justify-between">
                  <div>
                    <div className="text-[10px] text-sky-300 font-bold uppercase">Scalping Performance</div>
                    <div className="text-slate-300">
                      {styleStats.scalp.trades} Trades • {styleStats.scalp.wins}W/{styleStats.scalp.losses}L ({styleStats.scalp.winRate}%)
                    </div>
                  </div>
                  <div className={`font-bold ${styleStats.scalp.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    {styleStats.scalp.netPnl >= 0 ? "+" : "-"}${Math.abs(styleStats.scalp.netPnl).toFixed(2)}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-amber-500/5 border border-amber-500/25 flex items-center justify-between">
                  <div>
                    <div className="text-[10px] text-amber-300 font-bold uppercase">Intraday Performance</div>
                    <div className="text-slate-300">
                      {styleStats.intraday.trades} Trades • {styleStats.intraday.wins}W/{styleStats.intraday.losses}L ({styleStats.intraday.winRate}%)
                    </div>
                  </div>
                  <div className={`font-bold ${styleStats.intraday.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    {styleStats.intraday.netPnl >= 0 ? "+" : "-"}${Math.abs(styleStats.intraday.netPnl).toFixed(2)}
                  </div>
                </div>
              </div>
            )}
          {liveBridgeActive ? (
            liveBridgeTrades.length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-400">
                {mt5Active
                  ? "No closed Gold positions found on your MetaTrader 5 account yet."
                  : "No closed XAUUSDT positions found on your Binance Futures account yet."}
              </div>
            ) : (
              <div className="space-y-3">
                {liveBridgeForensics && liveBridgeForensics.recordedCount > 0 && (
                  <div className="p-3 rounded-xl bg-slate-900/70 border border-amber-500/25 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold uppercase tracking-wider text-amber-300 text-[11px]">
                        Recorded Live Trade Forensics ({liveBridgeForensics.recordedCount} trades)
                      </span>
                      <div className="flex flex-wrap gap-3 font-mono text-[11px] text-slate-300">
                        <span>ADX: <b className="text-emerald-300">{liveBridgeForensics.winAvgAdx}</b> W vs <b className="text-rose-300">{liveBridgeForensics.lossAvgAdx}</b> L</span>
                        <span>Vol: <b className="text-emerald-300">{liveBridgeForensics.winAvgVol}x</b> W vs <b className="text-rose-300">{liveBridgeForensics.lossAvgVol}x</b> L</span>
                        <span>OF: <b className="text-emerald-300">{liveBridgeForensics.winAvgOf}%</b> W vs <b className="text-rose-300">{liveBridgeForensics.lossAvgOf}%</b> L</span>
                      </div>
                    </div>
                    {liveBridgeForensics.topLossCauses?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {liveBridgeForensics.topLossCauses.slice(0, 5).map((c: { cause: string; count: number; totalLoss: number }) => (
                          <span key={c.cause} className="px-2 py-0.5 rounded bg-rose-950/40 border border-rose-500/25 text-rose-200 font-mono text-[10px]">
                            {c.cause}: {c.count} (${c.totalLoss})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedTradeKeys.size > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => void copySelectedTrades(liveBridgeTrades, true)}
                          className="px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 text-xs font-semibold transition"
                        >
                          Copy Selected ({selectedTradeKeys.size})
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedTradeKeys(new Set())}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs transition"
                        >
                          Clear
                        </button>
                      </>
                    )}
                    {copyToast && (
                      <span className="text-xs font-mono text-emerald-300">{copyToast}</span>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-800 text-left">
                        <th className="py-2 pr-2 w-7">
                          <input
                            type="checkbox"
                            aria-label="Select all trades on page"
                            checked={(() => {
                              const pageRows = liveBridgeTrades.slice((Math.min(histPage, Math.max(1, Math.ceil(liveBridgeTrades.length / HIST_PAGE_SIZE))) - 1) * HIST_PAGE_SIZE, Math.min(histPage, Math.max(1, Math.ceil(liveBridgeTrades.length / HIST_PAGE_SIZE))) * HIST_PAGE_SIZE);
                              return pageRows.length > 0 && pageRows.every((r: any) => selectedTradeKeys.has(String(r.dealId)));
                            })()}
                            onChange={(e) => {
                              const pageRows = liveBridgeTrades.slice((Math.min(histPage, Math.max(1, Math.ceil(liveBridgeTrades.length / HIST_PAGE_SIZE))) - 1) * HIST_PAGE_SIZE, Math.min(histPage, Math.max(1, Math.ceil(liveBridgeTrades.length / HIST_PAGE_SIZE))) * HIST_PAGE_SIZE);
                              setSelectedTradeKeys((prev) => {
                                const next = new Set(prev);
                                for (const r of pageRows) {
                                  if (e.target.checked) next.add(String(r.dealId));
                                  else next.delete(String(r.dealId));
                                }
                                return next;
                              });
                            }}
                            className="accent-sky-500 cursor-pointer"
                          />
                        </th>
                        <th className="py-2 pr-3">Closed Time</th>
                        <th className="py-2 pr-3">Position</th>
                        <th className="py-2 pr-3">{mt5Active ? "Lots" : "Qty (oz)"}</th>
                        <th className="py-2 pr-3">Strategy</th>
                        <th className="py-2 pr-3">Entry → Exit</th>
                        <th className="py-2 pr-3">Why Won / Lost (Click for Dossier)</th>
                        <th className="py-2 pr-3">Fees</th>
                        <th className="py-2 text-right">Final Net PnL</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      {liveBridgeTrades
                        .slice(
                          (Math.min(histPage, Math.max(1, Math.ceil(liveBridgeTrades.length / HIST_PAGE_SIZE))) - 1) * HIST_PAGE_SIZE,
                          Math.min(histPage, Math.max(1, Math.ceil(liveBridgeTrades.length / HIST_PAGE_SIZE))) * HIST_PAGE_SIZE
                        )
                        .map((d: any) => {
                        const isOpen = expandedTradeId === d.dealId;
                        const env = d.entryEnv;
                        const curNote = savedNotesMap[d.dealId] ?? d.userNotes ?? "";
                        const rowKey = String(d.dealId);
                        return (
                          <React.Fragment key={d.dealId}>
                            <tr
                              onClick={() => {
                                setExpandedTradeId(isOpen ? null : d.dealId);
                                setNoteDraft(curNote);
                              }}
                              title="Click to inspect trade dossier"
                              className="border-b border-slate-800/50 hover:bg-slate-900/50 cursor-pointer"
                            >
                              <td className="py-2 pr-2" onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  checked={selectedTradeKeys.has(rowKey)}
                                  onChange={() => toggleTradeSelect(rowKey)}
                                  className="accent-sky-500 cursor-pointer"
                                />
                              </td>
                              <td className="py-2 pr-3 text-slate-400 whitespace-nowrap">
                                {new Date(d.timestamp).toLocaleString()}
                              </td>
                              <td className={`py-2 pr-3 font-bold ${d.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>
                                {d.side === "BUY" ? "LONG" : "SHORT"}
                              </td>
                              <td className="py-2 pr-3">{Number(d.lots).toFixed(3)}</td>
                              <td className="py-2 pr-3 font-sans text-slate-200 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  {(() => {
                                    const label = String(d.strategy || "");
                                    const st =
                                      d.style ||
                                      (/scalp/i.test(label)
                                        ? "SCALPING"
                                        : !label || /manual|live/i.test(label)
                                        ? "MANUAL"
                                        : "INTRADAY");
                                    return (
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase ${
                                          st === "SCALPING"
                                            ? "bg-sky-500/15 text-sky-300 border border-sky-500/30"
                                            : st === "MANUAL"
                                            ? "bg-slate-700/50 text-slate-300 border border-slate-600/40"
                                            : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                                        }`}
                                      >
                                        {st}
                                      </span>
                                    );
                                  })()}
                                  <span>{d.strategy || (mt5Active ? "MT5 Live" : "Binance Live")}</span>
                                </div>
                              </td>
                              <td className="py-2 pr-3 whitespace-nowrap">
                                ${Number(d.entryPrice ?? d.executionPrice).toFixed(2)} → ${Number(d.exitPrice ?? d.executionPrice).toFixed(2)}
                              </td>
                              <td
                                className="py-2 pr-3 font-sans text-slate-300 max-w-xs truncate"
                                title={d.forensicDiagnosis || d.exitReason}
                              >
                                {d.forensicDiagnosis || d.exitReason || (mt5Active ? "Closed on MT5" : "Closed on Binance")}
                              </td>
                              <td className="py-2 pr-3 text-slate-400">${Number(d.commission).toFixed(4)}</td>
                              <td className={`py-2 text-right font-bold whitespace-nowrap ${Number(d.netPnl) >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {renderExitBadge((d as any).exitReason || (d as any).forensicDiagnosis, Number(d.netPnl))}
                                  <span>{Number(d.netPnl) >= 0 ? "+" : ""}${Number(d.netPnl).toFixed(2)}</span>
                                </div>
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className="bg-slate-950/80 border-b border-slate-800">
                                <td colSpan={9} className="p-3 font-sans text-xs space-y-2.5">
                                  <div className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 text-slate-200 flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                      <span className="font-semibold text-amber-300">Forensic Diagnosis: </span>
                                      {d.forensicDiagnosis || `${d.exitReason || "Closed"} — ${d.entryReason || (mt5Active ? "MT5 Live" : "Binance Live")}`}
                                    </div>
                                    {noteError && <span className="text-[11px] text-rose-400">{noteError}</span>}
                                    {onReplayTrade && (d.entryTime || d.timestamp) && (
                                      <button
                                        type="button"
                                        onClick={(ev) => {
                                          ev.stopPropagation();
                                          const tsSec = Math.floor((d.entryTime || d.timestamp) / 1000);
                                          onReplayTrade(tsSec, `${d.side === "BUY" ? "LONG" : "SHORT"} @ $${Number(d.entryPrice ?? d.executionPrice).toFixed(2)}`);
                                        }}
                                        className="px-2.5 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 text-[11px] font-semibold"
                                      >
                                        Replay on Chart
                                      </button>
                                    )}
                                  </div>
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                                    <div className="p-2 rounded bg-slate-900/60 border border-slate-800/80">
                                      <div className="text-slate-400">Excursion</div>
                                      <div className="text-white mt-0.5">
                                        R: <b>{d.rMultiple ?? 0}R</b> • MFE: <b className="text-emerald-300">+{d.mfeR ?? 0}R</b> • MAE: <b className="text-rose-300">-{d.maeR ?? 0}R</b>
                                      </div>
                                    </div>
                                    <div className="p-2 rounded bg-slate-900/60 border border-slate-800/80">
                                      <div className="text-slate-400">Session &amp; Regime</div>
                                      <div className="text-white mt-0.5">{env ? `${env.session} • ${env.marketCondition}` : d.marketCondition || "Live Market"}</div>
                                    </div>
                                    <div className="p-2 rounded bg-slate-900/60 border border-slate-800/80">
                                      <div className="text-slate-400">Momentum &amp; Flow</div>
                                      <div className="text-white mt-0.5">
                                        {env ? `ADX ${env.adx} • RSI ${env.rsi} • Vol ${env.volRatio}x • OF ${env.orderflowPct}%` : "Pre-Journal Trade"}
                                      </div>
                                    </div>
                                    <div className="p-2 rounded bg-slate-900/60 border border-slate-800/80">
                                      <div className="text-slate-400">HTF &amp; Exit</div>
                                      <div className="text-white mt-0.5">
                                        {env ? `${env.htfBias} • ${env.trendAligned ? "EMA200 OK" : "Counter-EMA200"}` : d.exitReason || "Closed"}
                                      </div>
                                    </div>
                                  </div>
                                  {env?.confluences && env.confluences.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-[11px] text-slate-400">Entry Confluences ({env.confidence}%):</span>
                                      {env.confluences.map((cf: string) => (
                                        <span key={cf} className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[10px] font-mono">
                                          {cf}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  <div className="flex flex-wrap items-center gap-2 pt-1">
                                    <input
                                      type="text"
                                      value={noteDraft}
                                      onChange={(e) => setNoteDraft(e.target.value)}
                                      onClick={(ev) => ev.stopPropagation()}
                                      placeholder="Add your own post-trade observation (e.g. entered into news wick)..."
                                      className="flex-1 min-w-[220px] bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                                    />
                                    <button
                                      type="button"
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        void saveLiveTradeNote(d.dealId);
                                      }}
                                      disabled={savingNoteId === d.dealId}
                                      className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-semibold transition"
                                    >
                                      {savingNoteId === d.dealId ? "Saving..." : "Save Note"}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {renderPaginationBar(liveBridgeTrades.length)}
              </div>
            )
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Filter by strategy..."
                  value={histSearch}
                  onChange={(e) => setHistSearch(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white w-44"
                />
                <select
                  value={histDirFilter}
                  onChange={(e) => setHistDirFilter(e.target.value as any)}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <option value="ALL">All Directions</option>
                  <option value="BUY">BUY Only</option>
                  <option value="SELL">SELL Only</option>
                </select>
                <select
                  value={histResFilter}
                  onChange={(e) => setHistResFilter(e.target.value as any)}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <option value="ALL">All Results</option>
                  <option value="WIN">Winners Only</option>
                  <option value="LOSS">Losses Only</option>
                </select>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {selectedTradeKeys.size > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => void copySelectedTrades(filteredDemoHistory, false)}
                        className="px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 text-xs font-semibold transition"
                      >
                        Copy Selected ({selectedTradeKeys.size})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedTradeKeys(new Set())}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs transition"
                      >
                        Clear
                      </button>
                    </>
                  )}
                  {copyToast && (
                    <span className="text-xs font-mono text-emerald-300">{copyToast}</span>
                  )}
                  {filteredDemoHistory.length > 0 && (
                    <button
                      onClick={exportForensicCsv}
                      className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 text-xs font-semibold transition"
                    >
                      Export Forensic CSV
                    </button>
                  )}
                </div>
              </div>

              {localDemo?.forensics && localDemo.forensics.recordedCount > 0 && (
                <div className="p-3 rounded-xl bg-slate-900/70 border border-amber-500/25 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold uppercase tracking-wider text-amber-300 text-[11px]">
                      Recorded Live Trade Forensics ({localDemo.forensics.recordedCount} trades)
                    </span>
                    <div className="flex flex-wrap gap-3 font-mono text-[11px] text-slate-300">
                      <span>ADX: <b className="text-emerald-300">{localDemo.forensics.winAvgAdx}</b> W vs <b className="text-rose-300">{localDemo.forensics.lossAvgAdx}</b> L</span>
                      <span>Vol: <b className="text-emerald-300">{localDemo.forensics.winAvgVol}x</b> W vs <b className="text-rose-300">{localDemo.forensics.lossAvgVol}x</b> L</span>
                      <span>OF: <b className="text-emerald-300">{localDemo.forensics.winAvgOf}%</b> W vs <b className="text-rose-300">{localDemo.forensics.lossAvgOf}%</b> L</span>
                    </div>
                  </div>
                  {localDemo.forensics.topLossCauses?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {localDemo.forensics.topLossCauses.slice(0, 5).map((c: { cause: string; count: number; totalLoss: number }) => (
                        <span key={c.cause} className="px-2 py-0.5 rounded bg-rose-950/40 border border-rose-500/25 text-rose-200 font-mono text-[10px]">
                          {c.cause}: {c.count} (${c.totalLoss})
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {filteredDemoHistory.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-400">
                  No Local Demo trades match the current filters.
                </div>
              ) : (
                <>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-800 text-left">
                        <th className="py-2 pr-2 w-7">
                          <input
                            type="checkbox"
                            aria-label="Select all demo trades on page"
                            checked={(() => {
                              const pageRows = filteredDemoHistory.slice((Math.min(histPage, Math.max(1, Math.ceil(filteredDemoHistory.length / HIST_PAGE_SIZE))) - 1) * HIST_PAGE_SIZE, Math.min(histPage, Math.max(1, Math.ceil(filteredDemoHistory.length / HIST_PAGE_SIZE))) * HIST_PAGE_SIZE);
                              return pageRows.length > 0 && pageRows.every((r: any) => selectedTradeKeys.has(String(r.tradeId)));
                            })()}
                            onChange={(e) => {
                              const pageRows = filteredDemoHistory.slice((Math.min(histPage, Math.max(1, Math.ceil(filteredDemoHistory.length / HIST_PAGE_SIZE))) - 1) * HIST_PAGE_SIZE, Math.min(histPage, Math.max(1, Math.ceil(filteredDemoHistory.length / HIST_PAGE_SIZE))) * HIST_PAGE_SIZE);
                              setSelectedTradeKeys((prev) => {
                                const next = new Set(prev);
                                for (const r of pageRows) {
                                  if (e.target.checked) next.add(String(r.tradeId));
                                  else next.delete(String(r.tradeId));
                                }
                                return next;
                              });
                            }}
                            className="accent-sky-500 cursor-pointer"
                          />
                        </th>
                        <th className="py-2 pr-3 cursor-pointer" onClick={() => toggleSort("exitTime")}>
                          <span className="inline-flex items-center gap-1">Time <ArrowUpDown className="w-3 h-3" /></span>
                        </th>
                        <th className="py-2 pr-3">Side</th>
                        <th className="py-2 pr-3 cursor-pointer" onClick={() => toggleSort("lots")}>
                          <span className="inline-flex items-center gap-1">Lots <ArrowUpDown className="w-3 h-3" /></span>
                        </th>
                        <th className="py-2 pr-3">Strategy</th>
                        <th className="py-2 pr-3">Entry → Exit</th>
                        <th className="py-2 pr-3">Why Won / Lost (Click for Dossier)</th>
                        <th className="py-2 text-right cursor-pointer" onClick={() => toggleSort("netPnl")}>
                          <span className="inline-flex items-center gap-1">Net PnL <ArrowUpDown className="w-3 h-3" /></span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      {filteredDemoHistory
                        .slice(
                          (Math.min(histPage, Math.max(1, Math.ceil(filteredDemoHistory.length / HIST_PAGE_SIZE))) - 1) * HIST_PAGE_SIZE,
                          Math.min(histPage, Math.max(1, Math.ceil(filteredDemoHistory.length / HIST_PAGE_SIZE))) * HIST_PAGE_SIZE
                        )
                        .map((t) => {
                        const isOpen = expandedTradeId === t.tradeId;
                        const env = t.entryEnv;
                        const curNote = savedNotesMap[t.tradeId] ?? t.userNotes ?? "";
                        const rowKey = String(t.tradeId);
                        return (
                          <React.Fragment key={t.tradeId}>
                            <tr
                              onClick={() => {
                                setExpandedTradeId(isOpen ? null : t.tradeId);
                                setNoteDraft(curNote);
                              }}
                              className="border-b border-slate-800/50 hover:bg-slate-900/50 cursor-pointer"
                            >
                              <td className="py-2 pr-2" onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  checked={selectedTradeKeys.has(rowKey)}
                                  onChange={() => toggleTradeSelect(rowKey)}
                                  className="accent-sky-500 cursor-pointer"
                                />
                              </td>
                              <td className="py-2 pr-3 text-slate-400 whitespace-nowrap">{new Date(t.exitTime).toLocaleString()}</td>
                              <td className={`py-2 pr-3 font-bold ${t.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>{t.side}</td>
                              <td className="py-2 pr-3">{Number(t.lots).toFixed(2)}</td>
                              <td className="py-2 pr-3 font-sans text-slate-200">
                                <div className="flex items-center gap-1.5">
                                  {(() => {
                                    const label = String(t.strategy || "");
                                    const st =
                                      (t as any).style ||
                                      (/scalp/i.test(label)
                                        ? "SCALPING"
                                        : !label || /^manual$/i.test(label)
                                        ? "MANUAL"
                                        : "INTRADAY");
                                    return (
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase ${
                                          st === "SCALPING"
                                            ? "bg-sky-500/15 text-sky-300 border border-sky-500/30"
                                            : st === "MANUAL"
                                            ? "bg-slate-700/50 text-slate-300 border border-slate-600/40"
                                            : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                                        }`}
                                      >
                                        {st}
                                      </span>
                                    );
                                  })()}
                                  <span>{t.strategy}</span>
                                </div>
                              </td>
                              <td className="py-2 pr-3 whitespace-nowrap">${t.entryPrice.toFixed(2)} → ${t.exitPrice.toFixed(2)}</td>
                              <td className="py-2 pr-3 font-sans text-slate-300 max-w-xs truncate" title={t.forensicDiagnosis || t.exitReason}>
                                {t.forensicDiagnosis || t.exitReason}
                              </td>
                              <td className={`py-2 text-right font-bold whitespace-nowrap ${t.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {renderExitBadge(t.exitReason || t.forensicDiagnosis, t.netPnl)}
                                  <span>{t.netPnl >= 0 ? "+" : ""}${t.netPnl.toFixed(2)}</span>
                                </div>
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className="bg-slate-950/80 border-b border-slate-800">
                                <td colSpan={8} className="p-3 font-sans text-xs space-y-2.5">
                                  <div className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 text-slate-200 flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                      <span className="font-semibold text-amber-300">Forensic Diagnosis: </span>
                                      {t.forensicDiagnosis || `${t.exitReason} — ${t.entryReason}`}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      {onReplayTrade && (t.entryTime || t.exitTime) && (
                                        <button
                                          type="button"
                                          onClick={(ev) => {
                                            ev.stopPropagation();
                                            const tsSec = Math.floor((t.entryTime || t.exitTime) / 1000);
                                            onReplayTrade(tsSec, `${t.side} @ $${t.entryPrice?.toFixed(2)}`);
                                          }}
                                          className="px-2.5 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 text-[11px] font-semibold"
                                        >
                                          Replay on Chart
                                        </button>
                                      )}
                                      <a
                                        href="/api/export?format=monthly_statement"
                                        target="_blank"
                                        rel="noreferrer"
                                        onClick={(ev) => ev.stopPropagation()}
                                        className="px-2.5 py-1 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-[11px] font-semibold"
                                      >
                                        Monthly / Tax Statement
                                      </a>
                                      <a
                                        href="/api/export?format=tax_csv"
                                        onClick={(ev) => ev.stopPropagation()}
                                        className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold"
                                      >
                                        Tax CSV
                                      </a>
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                                    <div className="p-2 rounded bg-slate-900/60 border border-slate-800/80">
                                      <div className="text-slate-400">Excursion</div>
                                      <div className="text-white mt-0.5">
                                        R: <b>{t.rMultiple ?? 0}R</b> • MFE: <b className="text-emerald-300">+{t.mfeR ?? 0}R</b> • MAE: <b className="text-rose-300">-{t.maeR ?? 0}R</b>
                                      </div>
                                    </div>
                                    <div className="p-2 rounded bg-slate-900/60 border border-slate-800/80">
                                      <div className="text-slate-400">Session &amp; Regime</div>
                                      <div className="text-white mt-0.5">{env ? `${env.session} • ${env.marketCondition}` : t.marketCondition}</div>
                                    </div>
                                    <div className="p-2 rounded bg-slate-900/60 border border-slate-800/80">
                                      <div className="text-slate-400">Momentum &amp; Flow</div>
                                      <div className="text-white mt-0.5">
                                        {env ? `ADX ${env.adx} • RSI ${env.rsi} • Vol ${env.volRatio}x • OF ${env.orderflowPct}%` : "Not captured"}
                                      </div>
                                    </div>
                                    <div className="p-2 rounded bg-slate-900/60 border border-slate-800/80">
                                      <div className="text-slate-400">HTF &amp; Trend</div>
                                      <div className="text-white mt-0.5">
                                        {env ? `${env.htfBias} • ${env.trendAligned ? "EMA200 OK" : "Counter-EMA200"}` : t.newsState}
                                      </div>
                                    </div>
                                  </div>
                                  {env?.confluences && env.confluences.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-[11px] text-slate-400">Entry Confluences ({env.confidence}%):</span>
                                      {env.confluences.map((cf: string) => (
                                        <span key={cf} className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[10px] font-mono">
                                          {cf}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  <div className="flex flex-wrap items-center gap-2 pt-1">
                                    <input
                                      type="text"
                                      value={noteDraft}
                                      onChange={(e) => setNoteDraft(e.target.value)}
                                      placeholder="Add your own post-trade observation (e.g. entered into news wick)..."
                                      className="flex-1 min-w-[220px] bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                                    />
                                    <button
                                      onClick={() => saveTradeNote(t.tradeId)}
                                      disabled={savingNoteId === t.tradeId}
                                      className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-semibold transition"
                                    >
                                      {savingNoteId === t.tradeId ? "Saving..." : "Save Note"}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {renderPaginationBar(filteredDemoHistory.length)}
              </>
              )}
            </div>
          )
        }
          </div>
        )}

        {/* 4. NEWS & MACRO */}
        {dockTab === "news" && (() => {
          const fmtCountdown = (mins: number) => {
            if (mins < 0) return `${Math.abs(mins)}m ago`;
            if (mins === 0) return "NOW";
            if (mins < 60) return `in ${mins}m`;
            const h = Math.floor(mins / 60);
            const m = mins % 60;
            return `in ${h}h ${m}m`;
          };
          const sortedEvents = [...newsEvents].sort((a, b) => a.minutesUntil - b.minutesUntil);
          const upcomingQueue = sortedEvents.filter((ev) => ev.minutesUntil >= -15).slice(0, 4);
          const nowDate = new Date(nowMs);
          const utcStr = nowDate.toISOString().slice(11, 19) + " UTC";
          const localStr = nowDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

          return (
          <div className="space-y-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3 font-mono">
                <span className="text-slate-400">Current Time:</span>
                <span className="text-amber-300 font-bold">{localStr}</span>
                <span className="text-slate-500">|</span>
                <span className="text-sky-300">{utcStr}</span>
              </div>
              {newsState?.macro && (
                <div className="flex items-center gap-4 font-mono text-slate-200">
                  <span>DXY: <strong>{newsState.macro.dxyPrice ?? "--"}</strong></span>
                  <span>US 10Y: <strong className="text-amber-300">{newsState.macro.us10yYield ?? "--"}%</strong></span>
                </div>
              )}
            </div>

            <div
              className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                newsState?.lockout?.isLocked
                  ? "bg-rose-500/10 border-rose-500/35 text-rose-200"
                  : "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
              }`}
            >
              <span className="font-semibold">
                {newsState?.lockout?.isLocked
                  ? `Trading Restricted: ${newsState.lockout.reason}`
                  : "News Restriction Clear: Trading allowed under current calendar rules."}
              </span>
            </div>

            {upcomingQueue.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                  Next Upcoming News (One by One)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {upcomingQueue.map((ev, idx) => {
                    const isPast = ev.minutesUntil < 0;
                    return (
                    <div
                      key={`next_${ev.id}`}
                      className={`p-2.5 rounded-xl border space-y-1 ${
                        isPast
                          ? "bg-slate-900/40 border-slate-800/60 opacity-45"
                          : idx === 0
                          ? "bg-amber-500/10 border-amber-500/40"
                          : "bg-slate-900/60 border-slate-800"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 font-mono text-[10px]">
                        <span className={isPast ? "text-slate-500 font-bold" : idx === 0 ? "text-amber-300 font-bold" : "text-slate-400"}>
                          #{idx + 1} {isPast ? "RELEASED" : idx === 0 ? "NEXT" : "UPCOMING"}
                        </span>
                        <span className={isPast ? "text-slate-500" : ev.minutesUntil <= 15 ? "text-rose-300 font-bold" : "text-sky-300 font-semibold"}>
                          {fmtCountdown(ev.minutesUntil)}
                        </span>
                      </div>
                      <div
                        className={`font-semibold truncate ${isPast ? "text-slate-500 line-through decoration-slate-600" : "text-white"}`}
                        title={ev.title}
                      >
                        [{ev.country}] {ev.title}
                      </div>
                      <div className={`flex items-center justify-between text-[10px] font-mono ${isPast ? "text-slate-600" : "text-slate-400"}`}>
                        <span>{ev.impact}</span>
                        <span>{ev.bdtTime}</span>
                      </div>
                    </div>
                    );
                  })}
                </div>
              </div>
            )}

            {sortedEvents.length === 0 ? (
              <div className="text-center py-8 text-slate-400">No upcoming economic events returned.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-slate-400 border-b border-slate-800 text-left">
                      <th className="py-2 pr-3">Impact</th>
                      <th className="py-2 pr-3">Ccy</th>
                      <th className="py-2 pr-3">Event</th>
                      <th className="py-2 pr-3">Time (UTC+6)</th>
                      <th className="py-2 pr-3">Forecast</th>
                      <th className="py-2 pr-3">Previous</th>
                      <th className="py-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedEvents.slice(0, 25).map((ev) => {
                      // An event whose countdown already ran past its release time has happened:
                      // it stays listed for context, but reads as history instead of a live risk.
                      const isPast = ev.minutesUntil < 0;
                      return (
                      <tr
                        key={ev.id}
                        className={`border-b border-slate-800/50 ${isPast ? "opacity-45" : ""}`}
                      >
                        <td className="py-2 pr-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold ${
                              isPast
                                ? "bg-slate-800/60 text-slate-500"
                                : ev.impact === "VERY_HIGH"
                                ? "bg-rose-500/20 text-rose-300"
                                : ev.impact === "HIGH"
                                ? "bg-orange-500/20 text-orange-300"
                                : ev.impact === "MEDIUM"
                                ? "bg-amber-500/20 text-amber-300"
                                : "bg-slate-800 text-slate-400"
                            }`}
                          >
                            {ev.impact}
                          </span>
                        </td>
                        <td className={`py-2 pr-3 font-mono font-semibold ${isPast ? "text-slate-500" : "text-slate-300"}`}>
                          {ev.country}
                        </td>
                        <td
                          className={`py-2 pr-3 font-medium ${isPast ? "text-slate-500 line-through decoration-slate-600" : "text-white"}`}
                          title={isPast ? "Already released" : undefined}
                        >
                          {ev.title}
                        </td>
                        <td className={`py-2 pr-3 font-mono ${isPast ? "text-slate-600" : "text-sky-300"}`}>
                          {ev.bdtTime}
                        </td>
                        <td className={`py-2 pr-3 font-mono ${isPast ? "text-slate-500" : "text-slate-300"}`}>
                          {ev.forecast}
                        </td>
                        <td className={`py-2 pr-3 font-mono ${isPast ? "text-slate-600" : "text-slate-400"}`}>
                          {ev.previous}
                        </td>
                        <td
                          className={`py-2 text-right font-mono ${isPast ? "text-slate-500" : "text-slate-300"}`}
                        >
                          {isPast ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-slate-800/70 text-[9px] font-bold tracking-wider text-slate-400">
                                PAST
                              </span>
                              <span>{fmtCountdown(ev.minutesUntil)}</span>
                            </span>
                          ) : (
                            fmtCountdown(ev.minutesUntil)
                          )}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          );
        })()}

        {/* 5. BACKTESTER */}
        {dockTab === "backtest" && (
          <div className="space-y-4 text-xs">
            {isAdmin && <GoldBrokerReplayCard />}
            <div className="flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-xl bg-slate-900/70 border border-slate-800">
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={btMode}
                  onChange={(e) => setBtMode(e.target.value as any)}
                  className="bg-slate-950 border border-amber-500/40 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-amber-200"
                  title="Choose backtest mode"
                >
                  <option value="combined">Selected / Combined</option>
                  <option value="progressive_scan">Compare All {ALL_GOLD_STRATEGIES.length} (0→100% Deep)</option>
                  <option value="auto_scan">Multi-TF Auto-Scan (3m/5m/15m)</option>
                  <option value="compare_suite">Bar-Depth Suite (1.5k / 3.5k / 6k)</option>
                </select>

                {btMode === "combined" && (
                  <select
                    value={btStrategy}
                    onChange={(e) => setBtStrategy(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="SELECTED">All Enabled Strategies</option>
                    {ALL_GOLD_STRATEGIES.map((s) => (
                      <option key={s.id} value={s.id as GoldStrategyId}>{s.name}</option>
                    ))}
                  </select>
                )}

                {btMode !== "auto_scan" && (
                  <select
                    value={btTimeframe}
                    onChange={(e) => setBtTimeframe(e.target.value as any)}
                    className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                  >
                    {(["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"] as const).map((tf) => (
                      <option key={tf} value={tf}>{tf}</option>
                    ))}
                  </select>
                )}

                <select
                  value={btCandlesLimit}
                  onChange={(e) => setBtCandlesLimit(Number(e.target.value))}
                  className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                >
                  <option value={2500}>2,500 bars</option>
                  <option value={5000}>5,000 bars</option>
                  <option value={10000}>10,000 bars (1m max)</option>
                  <option value={20000}>20,000 bars (Deep)</option>
                  <option value={35000}>35,000 bars (Multi-Year)</option>
                  <option value={50000}>50,000 bars (26y 1D / 1.4y 15m)</option>
                  <option value={100000}>100,000 bars (~3y 15m)</option>
                  <option value={210000}>210,000 bars (Full 6y Intraday)</option>
                </select>

                <select
                  value={btFreq}
                  onChange={(e) => setBtFreq(e.target.value as any)}
                  className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-sky-300"
                  title="Signal Frequency"
                >
                  <option value="BALANCED">Balanced</option>
                  <option value="AGGRESSIVE">Aggressive</option>
                  <option value="CONSERVATIVE">Conservative</option>
                </select>

                {btMode === "combined" && (
                  <select
                    value={btConfluence}
                    onChange={(e) => setBtConfluence(Number(e.target.value))}
                    className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-emerald-300"
                    title="Min Confirming Strategies"
                  >
                    <option value={1}>1x Confirm</option>
                    <option value={2}>2x Confluence</option>
                    <option value={3}>3x Strict</option>
                  </select>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    if (btMode === "progressive_scan" && onRunProgressiveScan) {
                      onRunProgressiveScan({ frequency: btFreq });
                    } else {
                      onRunBacktest(btMode === "progressive_scan" ? "compare_all" : btMode, {
                        frequency: btFreq,
                        minConfirmingStrategies: btConfluence,
                      });
                    }
                  }}
                  disabled={btLoading || btProgress?.active}
                  className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs transition"
                >
                  {btProgress?.active
                    ? `${btProgress.pct}% Scanning...`
                    : btLoading
                    ? "Running..."
                    : "Run Backtest"}
                </button>
                {btProgress?.active && onStopProgressiveScan && (
                  <button
                    onClick={onStopProgressiveScan}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 font-bold text-xs transition"
                  >
                    Stop
                  </button>
                )}
              </div>
            </div>

            {savedReports.length > 0 && (
              <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-300">
                    Saved Backtest Reports ({savedReports.length}) — persists across refreshes
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {savedReports.map((rep: any) => {
                    const isSelected = activeReportId === rep.id;
                    return (
                      <div
                        key={rep.id}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-mono transition ${
                          isSelected
                            ? "bg-amber-500/20 border-amber-500/50 text-amber-200"
                            : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectSavedReport?.(rep)}
                          className="text-left"
                          title={`${rep.fromDate || ""} → ${rep.toDate || ""} (${rep.dataSource || "Gold"})`}
                        >
                          {rep.label}
                        </button>
                        {onDeleteSavedReport && (
                          <button
                            type="button"
                            onClick={() => onDeleteSavedReport(rep.id)}
                            className="text-slate-500 hover:text-rose-400 ml-1"
                            title="Delete saved report"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {btProgress && (btProgress.active || btProgress.phase === "done") && (
              <div className="p-3 rounded-xl bg-slate-900/90 border border-emerald-500/35 space-y-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="font-bold text-emerald-300">{btProgress.label}</span>
                  <span className="font-bold text-white">{btProgress.pct}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-950 border border-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      btProgress.phase === "candles" ? "bg-sky-500" : "bg-emerald-500"
                    }`}
                    style={{ width: `${Math.min(100, Math.max(2, btProgress.pct))}%` }}
                  />
                </div>
                <div className="text-[11px] font-mono text-slate-400">{btProgress.detail}</div>
              </div>
            )}

            {btAutoScan && (
              <div className="p-3.5 rounded-xl bg-indigo-950/25 border border-indigo-500/35 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-indigo-200">
                      Multi-Timeframe Auto-Scan Complete ({(btAutoScan.scannedTimeframes || []).join(", ")})
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Ranked by Recency-Weighted Score (65% recent OOS + 35% full history). Decaying strategies are excluded.
                    </div>
                  </div>
                  {onApplyAutoScan && (
                    <button
                      type="button"
                      onClick={() => onApplyAutoScan(btAutoScan)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition"
                    >
                      Apply Best Matrix + {btAutoScan.recommendedMinConfirm || 2}x Confluence
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {(btAutoScan.tfResults || []).map((tfRes: any) => (
                    <div key={tfRes.timeframe} className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 space-y-1.5">
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span className="font-bold text-white">{tfRes.timeframe}</span>
                        <span className="text-slate-400">{tfRes.candleCount?.toLocaleString()} bars</span>
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {tfRes.fromDate} → {tfRes.toDate}
                      </div>
                      <div className="space-y-1 pt-1">
                        {(tfRes.comparisons || []).slice(0, 5).map((c: any) => (
                          <div key={c.id} className="flex items-center justify-between text-[10px] font-mono">
                            <span className="truncate text-slate-200 max-w-[140px]">{c.name}</span>
                            <span className={c.decayingRecently ? "text-amber-300" : c.outOfSample?.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}>
                              {c.verdict} (${c.outOfSample?.netProfit ?? 0})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {btResult && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-400">
                  <span>
                    {btResult.candleCount.toLocaleString()} historical bars ({btResult.fromDate} → {btResult.toDate})
                    {btResult.dataSource ? ` • ${btResult.dataSource}` : ""} • Anti-Lookahead + BE/Trailing
                  </span>
                  {btResult.verdict && (
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        btResult.verdict === "STRONG"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : btResult.verdict === "DECAYING"
                          ? "bg-amber-500/20 text-amber-300"
                          : btResult.verdict === "GOOD"
                          ? "bg-sky-500/20 text-sky-300"
                          : "bg-rose-500/20 text-rose-300"
                      }`}
                    >
                      {btResult.verdict} (Score: {btResult.recencyScore ?? 0})
                    </span>
                  )}
                </div>
                <EquityCurveSvg
                  points={btResult.equityCurve || []}
                  startingBalance={localDemo?.settings?.startingBalance || 10000}
                  title="Backtest Equity Curve"
                />
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 font-mono">
                  {[
                    { k: "Trades", v: btResult.overall.totalTrades },
                    { k: "Win Rate", v: `${btResult.overall.winRate}%` },
                    { k: "Net Profit", v: `$${btResult.overall.netProfit}` },
                    { k: "Profit Factor", v: btResult.overall.profitFactor },
                    { k: "Max Drawdown", v: `${btResult.overall.maxDrawdownPct}%` },
                    { k: "Expectancy", v: `$${btResult.overall.expectancy}` },
                    { k: "Sharpe Ratio", v: btResult.overall.sharpeRatio },
                    { k: "Sortino Ratio", v: btResult.overall.sortinoRatio },
                    { k: "Recovery Factor", v: btResult.overall.recoveryFactor },
                    { k: "Avg R:R", v: btResult.overall.avgRR },
                    { k: "OOS Net PnL", v: `$${btResult.outOfSample.netProfit}` },
                    { k: "OOS PF", v: btResult.outOfSample.profitFactor },
                  ].map((m) => (
                    <div key={m.k} className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800">
                      <div className="text-[11px] text-slate-400">{m.k}</div>
                      <div className="text-sm font-bold text-white mt-0.5">{m.v}</div>
                    </div>
                  ))}
                </div>

                {btResult.forensics && (
                  <div className="p-3.5 rounded-xl bg-slate-900/70 border border-amber-500/25 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
                        Win / Loss Forensic Analyzer
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-300">
                        <span>
                          ADX: <b className="text-emerald-300">{btResult.forensics.winAvgAdx}</b> Win vs{" "}
                          <b className="text-rose-300">{btResult.forensics.lossAvgAdx}</b> Loss
                        </span>
                        <span>
                          Vol: <b className="text-emerald-300">{btResult.forensics.winAvgVolRatio}x</b> Win vs{" "}
                          <b className="text-rose-300">{btResult.forensics.lossAvgVolRatio}x</b> Loss
                        </span>
                        <span>
                          Orderflow: <b className="text-emerald-300">{btResult.forensics.winAvgOrderflow}%</b> Win vs{" "}
                          <b className="text-rose-300">{btResult.forensics.lossAvgOrderflow}%</b> Loss
                        </span>
                      </div>
                    </div>

                    {btResult.forensics.sessionBreakdown.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {btResult.forensics.sessionBreakdown.map((s: { session: string; trades: number; winRate: number; netPnl: number }) => (
                          <div
                            key={s.session}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] font-mono"
                          >
                            <span className="text-slate-400">{s.session}:</span>{" "}
                            <span className="text-white font-semibold">{s.trades}t</span>{" "}
                            <span className={s.winRate >= 50 ? "text-emerald-300" : "text-amber-300"}>
                              {s.winRate}%
                            </span>{" "}
                            <span className={s.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"}>
                              ${s.netPnl}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {btResult.forensics.lossCauses.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-rose-300 uppercase tracking-wider">
                          Why Losses Happened &amp; How to Prevent Them
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {btResult.forensics.lossCauses.map((lc: { cause: string; count: number; totalLoss: number; advice: string }) => (
                            <div
                              key={lc.cause}
                              className="p-2.5 rounded-lg bg-rose-950/20 border border-rose-500/20 text-xs"
                            >
                              <div className="flex items-center justify-between font-mono">
                                <span className="font-semibold text-rose-200">{lc.cause}</span>
                                <span className="text-rose-400">
                                  {lc.count} losses (${lc.totalLoss})
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-300 mt-1">{lc.advice}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {btResult.recentTrades.length > 0 && (
                      <div className="overflow-x-auto max-h-64 overflow-y-auto border-t border-slate-800/80 pt-2">
                        <table className="w-full text-[11px] font-mono">
                          <thead>
                            <tr className="text-slate-400 border-b border-slate-800 text-left">
                              <th className="py-1.5 pr-2">Time (UTC)</th>
                              <th className="py-1.5 pr-2">Side</th>
                              <th className="py-1.5 pr-2">Session</th>
                              <th className="py-1.5 pr-2">ADX</th>
                              <th className="py-1.5 pr-2">Vol</th>
                              <th className="py-1.5 pr-2">OF%</th>
                              <th className="py-1.5 pr-2">MFE</th>
                              <th className="py-1.5 pr-2">PnL</th>
                              <th className="py-1.5">Forensic Diagnosis (Why Won / Lost)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {btResult.recentTrades.slice(0, 25).map((t: any, idx: number) => (
                              <tr
                                key={`${t.entryTime}_${idx}`}
                                onClick={() =>
                                  onReplayTrade?.(
                                    t.entryTime,
                                    `${t.side} ${new Date(t.entryTime * 1000).toISOString().slice(5, 16).replace("T", " ")}`
                                  )
                                }
                                title="Click to jump chart to this trade"
                                className={`border-b border-slate-800/40 ${
                                  onReplayTrade ? "cursor-pointer hover:bg-sky-950/30 transition-colors" : ""
                                }`}
                              >
                                <td className="py-1.5 pr-2 text-slate-400 whitespace-nowrap">
                                  {new Date(t.entryTime * 1000).toISOString().slice(5, 16).replace("T", " ")}
                                  {onReplayTrade && (
                                    <span className="ml-1.5 text-[9px] px-1 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                                      Replay
                                    </span>
                                  )}
                                </td>
                                <td className={`py-1.5 pr-2 font-bold ${t.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>
                                  {t.side}
                                </td>
                                <td className="py-1.5 pr-2 text-slate-300">{t.env?.session || "-"}</td>
                                <td className="py-1.5 pr-2 text-slate-300">{t.env?.adx ?? "-"}</td>
                                <td className="py-1.5 pr-2 text-slate-300">{t.env ? `${t.env.volRatio}x` : "-"}</td>
                                <td className="py-1.5 pr-2 text-slate-300">{t.env ? `${t.env.orderflowPct}%` : "-"}</td>
                                <td className="py-1.5 pr-2 text-amber-300">+{t.mfeR ?? 0}R</td>
                                <td className={`py-1.5 pr-2 font-bold ${t.netPnl > 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                  ${t.netPnl}
                                </td>
                                <td className="py-1.5 font-sans text-slate-200">{t.forensicNote}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {btComparisons.length > 0 && (
              <div className="space-y-2">
                {onUseStrategiesOnly && (
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                    <span className="text-[11px] text-slate-300">
                      Tested {btComparisons.length} strategies on <strong className="text-white">{btTimeframe}</strong> (ranked by Recency Score)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const winners = btComparisons
                          .filter((c) => !c.decayingRecently && c.outOfSample?.netProfit > 0)
                          .slice(0, 6)
                          .map((c) => c.id as GoldStrategyId);
                        const fallback = btComparisons.slice(0, 4).map((c) => c.id as GoldStrategyId);
                        onUseStrategiesOnly(winners.length >= 2 ? winners : fallback);
                      }}
                      className="px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-[10px]"
                    >
                      Apply Top Winners
                    </button>
                  </div>
                )}
                <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono">
                  <thead>
                    <tr className="text-slate-400 border-b border-slate-800 text-left">
                      <th className="py-2 pr-3">Strategy</th>
                      <th className="py-2 pr-3">Trades</th>
                      <th className="py-2 pr-3">Win%</th>
                      <th className="py-2 pr-3">Net PnL</th>
                      <th className="py-2 pr-3">PF</th>
                      <th className="py-2 pr-3">MaxDD</th>
                      <th className="py-2 pr-3">OOS Net</th>
                      <th className="py-2 text-right">Recency Verdict</th>
                    </tr>
                  </thead>
                  <tbody>
                    {btComparisons.map((c) => (
                      <tr key={c.id} className="border-b border-slate-800/50">
                        <td className="py-2 pr-3 font-sans font-medium text-white">{c.name}</td>
                        <td className="py-2 pr-3">{c.overall.totalTrades}</td>
                        <td className="py-2 pr-3">{c.overall.winRate}%</td>
                        <td className={`py-2 pr-3 font-bold ${c.overall.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          ${c.overall.netProfit}
                        </td>
                        <td className="py-2 pr-3">{c.overall.profitFactor}</td>
                        <td className="py-2 pr-3 text-rose-300">{c.overall.maxDrawdownPct}%</td>
                        <td className={`py-2 pr-3 font-bold ${c.outOfSample.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          ${c.outOfSample.netProfit}
                        </td>
                        <td className="py-2 text-right">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              c.verdict === "STRONG"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : c.verdict === "DECAYING"
                                ? "bg-amber-500/20 text-amber-300"
                                : c.verdict === "GOOD"
                                ? "bg-sky-500/20 text-sky-300"
                                : "bg-rose-500/20 text-rose-300"
                            }`}
                          >
                            {c.verdict || "WEAK"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            )}

            {btSuite && btSuite.length > 0 && (
              <div className="space-y-4">
                {btSuite.map((block: any) => (
                  <div key={block.barCount} className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="font-bold text-amber-300">
                        {btTimeframe.toUpperCase()} • {block.barCount.toLocaleString()} Bars
                      </span>
                      <span className="text-slate-400">
                        {block.fromDate} → {block.toDate}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs font-mono">
                        <thead>
                          <tr className="text-slate-400 border-b border-slate-800 text-left">
                            <th className="py-1.5 pr-3">Strategy</th>
                            <th className="py-1.5 pr-3">Trades</th>
                            <th className="py-1.5 pr-3">Win%</th>
                            <th className="py-1.5 pr-3">Net PnL</th>
                            <th className="py-1.5 pr-3">PF</th>
                            <th className="py-1.5 pr-3">MaxDD</th>
                            <th className="py-1.5 text-right">OOS Net</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(block.comparisons || []).map((c: any) => (
                            <tr key={c.id} className="border-b border-slate-800/50">
                              <td className="py-1.5 pr-3 font-sans font-medium text-white">{c.name}</td>
                              <td className="py-1.5 pr-3">{c.overall.totalTrades}</td>
                              <td className="py-1.5 pr-3">{c.overall.winRate}%</td>
                              <td className={`py-1.5 pr-3 font-bold ${c.overall.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                ${c.overall.netProfit}
                              </td>
                              <td className="py-1.5 pr-3">{c.overall.profitFactor}</td>
                              <td className="py-1.5 pr-3 text-rose-300">{c.overall.maxDrawdownPct}%</td>
                              <td className={`py-1.5 text-right font-bold ${c.outOfSample.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                ${c.outOfSample.netProfit}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 6. PERFORMANCE & DAILY REPORT */}
        {dockTab === "performance" && (
          <div className="space-y-4 text-xs">
            {/* Daily Candle History & Mon-Fri Seasonality Analysis */}
            <div className="p-3.5 rounded-xl bg-slate-900/75 border border-amber-500/25 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-amber-300 flex items-center gap-1.5 text-sm">
                    <Calendar className="w-4 h-4" />
                    <span>Gold Daily Candle History &amp; Weekday Bias (Mon–Fri)</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {seasonalityReport
                      ? `${seasonalityReport.source} • ${seasonalityReport.totalBars.toLocaleString()} daily bars (${seasonalityReport.fromDate} → ${seasonalityReport.toDate})`
                      : "Analyzes daily open-to-close Gold candles across maximum available history."}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={seasonalityLoading}
                  onClick={() => void loadSeasonality(true)}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-[11px] font-semibold disabled:opacity-50"
                >
                  {seasonalityLoading ? "Analyzing Daily Bars..." : "Pull Max History (10,000 Bars)"}
                </button>
              </div>

              {seasonalityReport && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                    <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                      <div className="text-slate-400">Daily Bars Analyzed</div>
                      <div className="text-white font-bold text-sm mt-0.5">
                        {seasonalityReport.weekdayBars.toLocaleString()} <span className="text-[10px] text-slate-400">Mon–Fri</span>
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                      <div className="text-slate-400">Overall Up / Down</div>
                      <div className="font-bold text-sm mt-0.5">
                        <span className="text-emerald-400">{seasonalityReport.overallUpPct}% Up</span>
                        <span className="text-slate-500"> / </span>
                        <span className="text-rose-400">{(100 - seasonalityReport.overallUpPct).toFixed(1)}% Down</span>
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                      <div className="text-slate-400">Strongest Bull Day</div>
                      <div className="text-emerald-300 font-bold text-xs mt-1">{seasonalityReport.bestDay}</div>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-800">
                      <div className="text-slate-400">Strongest Bear Day</div>
                      <div className="text-rose-300 font-bold text-xs mt-1">{seasonalityReport.worstDay}</div>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs font-mono">
                      <thead>
                        <tr className="text-slate-400 border-b border-slate-800 text-left">
                          <th className="py-2 pr-3">Day</th>
                          <th className="py-2 pr-3">Total Days</th>
                          <th className="py-2 pr-3">Up Days</th>
                          <th className="py-2 pr-3">Down Days</th>
                          <th className="py-2 pr-3 w-36">Up vs Down</th>
                          <th className="py-2 pr-3">Avg Move</th>
                          <th className="py-2 pr-3">Avg Range</th>
                          <th className="py-2">Trading Sentiment Bias</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(seasonalityReport.weekdays || []).map((w: any) => {
                          const isToday = new Date().getUTCDay() === w.dayIndex;
                          return (
                            <tr
                              key={w.dayName}
                              className={`border-b border-slate-800/50 ${isToday ? "bg-amber-500/5" : ""}`}
                            >
                              <td className="py-2 pr-3 font-sans font-semibold text-white whitespace-nowrap">
                                {w.dayName}
                                {isToday && (
                                  <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-mono">
                                    TODAY
                                  </span>
                                )}
                              </td>
                              <td className="py-2 pr-3 text-slate-300">{w.totalDays}</td>
                              <td className="py-2 pr-3 text-emerald-400 font-bold">
                                {w.upDays} ({w.upPct}%)
                              </td>
                              <td className="py-2 pr-3 text-rose-400 font-bold">
                                {w.downDays} ({w.downPct}%)
                              </td>
                              <td className="py-2 pr-3">
                                <div className="w-32 h-2 rounded-full bg-rose-500/60 overflow-hidden flex">
                                  <div
                                    className="h-full bg-emerald-400"
                                    style={{ width: `${Math.max(0, Math.min(100, w.upPct))}%` }}
                                  />
                                </div>
                              </td>
                              <td className={`py-2 pr-3 ${w.avgReturnPct >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                                {w.avgReturnPct >= 0 ? "+" : ""}
                                {w.avgReturnPct}%
                              </td>
                              <td className="py-2 pr-3 text-slate-300">${w.avgRangeUsd}</td>
                              <td className="py-2 font-sans">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                    w.bias === "BULLISH"
                                      ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                                      : w.bias === "BEARISH"
                                      ? "bg-rose-500/15 border-rose-500/40 text-rose-300"
                                      : "bg-slate-800 border-slate-700 text-slate-300"
                                  }`}
                                >
                                  {w.recommendation}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {Array.isArray(seasonalityReport.regimes) && seasonalityReport.regimes.length > 0 && (
                    <div className="pt-2 space-y-2 border-t border-slate-800/80">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                        Environment-Conditioned Daily Odds (Real Edge Beyond 50/50 Weekdays)
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 font-mono text-[11px]">
                        {seasonalityReport.regimes.map((rg: any) => (
                          <div key={rg.id} className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 space-y-1">
                            <div className="font-sans font-semibold text-white text-xs">{rg.label}</div>
                            <div className="flex items-center justify-between">
                              <span className="text-slate-400">{rg.totalDays} days</span>
                              <span>
                                <strong className="text-emerald-400">{rg.upPct}% Up</strong>
                                <span className="text-slate-500"> / </span>
                                <strong className="text-rose-400">{rg.downPct}% Down</strong>
                              </span>
                            </div>
                            <div className="text-[10px] font-sans text-amber-300/90">{rg.insight}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <EquityCurveSvg
              points={demoEquityPoints}
              startingBalance={localDemo?.settings?.startingBalance || 10000}
              title="Local Demo Balance Curve"
            />
            {localDemo?.performance?.dailyReport && (
              <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1.5">
                <div className="font-bold text-amber-300 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4" />
                  <span>Automatic Daily Report ({localDemo.performance.dailyReport.date})</span>
                </div>
                <div className="font-mono text-xs text-slate-300 flex flex-wrap gap-x-5 gap-y-1">
                  <span>Trades: <strong>{localDemo.performance.dailyReport.totalTrades}</strong></span>
                  <span className="text-emerald-400">Wins: <strong>{localDemo.performance.dailyReport.wins}</strong></span>
                  <span className="text-rose-400">Losses: <strong>{localDemo.performance.dailyReport.losses}</strong></span>
                  <span>Daily Net: <strong>${localDemo.performance.dailyReport.netPnl}</strong></span>
                  <span>Top Strategy: <strong className="text-amber-300">{localDemo.performance.dailyReport.bestStrategy}</strong></span>
                </div>
              </div>
            )}
            {(localDemo?.performance?.strategies || []).length === 0 ? (
              <div className="text-center py-6 text-slate-400">
                Strategy performance metrics will appear automatically as Local Demo trades close.
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                    Strategy Win Leaderboard (Most Wins First)
                  </span>
                  {onUseStrategiesOnly && (
                    <button
                      onClick={() => {
                        const winners = (localDemo?.performance?.strategies || [])
                          .filter((r: any) => r.overall.wins > 0 && r.overall.netPnl > 0)
                          .map((r: any) => ALL_GOLD_STRATEGIES.find((s) => s.name === r.strategy || s.id === r.strategy)?.id)
                          .filter(Boolean) as GoldStrategyId[];
                        if (winners.length > 0) onUseStrategiesOnly(winners);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold transition"
                    >
                      Use Profitable Winners Only
                    </button>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs font-mono">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-800 text-left">
                        <th className="py-2 pr-3">Strategy</th>
                        <th className="py-2 pr-3">Trades</th>
                        <th className="py-2 pr-3">Wins / Losses</th>
                        <th className="py-2 pr-3">Win%</th>
                        <th className="py-2 pr-3">All-Time Net</th>
                        <th className="py-2 pr-3">7d Net</th>
                        <th className="py-2 pr-3">PF</th>
                        <th className="py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(localDemo?.performance?.strategies || []).map((row: any, idx: number) => {
                        const matchedStrat = ALL_GOLD_STRATEGIES.find(
                          (s) => s.name === row.strategy || s.id === row.strategy
                        );
                        return (
                          <tr key={row.strategy} className="border-b border-slate-800/50">
                            <td className="py-2 pr-3 font-sans text-white font-medium">
                              {idx === 0 && row.overall.wins > 0 && (
                                <span className="mr-1.5 text-amber-400" title="Most Wins">🏆</span>
                              )}
                              {row.strategy}
                              {row.needsReview && (
                                <span className="ml-2 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px]">
                                  Review
                                </span>
                              )}
                            </td>
                            <td className="py-2 pr-3">{row.overall.count}</td>
                            <td className="py-2 pr-3">
                              <span className="text-emerald-400 font-bold">{row.overall.wins ?? 0}W</span>
                              <span className="text-slate-500"> / </span>
                              <span className="text-rose-400">{row.overall.losses ?? 0}L</span>
                            </td>
                            <td className={`py-2 pr-3 font-bold ${row.overall.winRate >= 50 ? "text-emerald-300" : "text-amber-300"}`}>
                              {row.overall.winRate}%
                            </td>
                            <td className={`py-2 pr-3 font-bold ${row.overall.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                              {row.overall.netPnl >= 0 ? "+" : ""}${row.overall.netPnl}
                            </td>
                            <td className="py-2 pr-3">${row.d7.netPnl}</td>
                            <td className="py-2 pr-3">{row.overall.profitFactor}</td>
                            <td className="py-2 text-right">
                              {matchedStrat && onUseStrategiesOnly ? (
                                <button
                                  onClick={() => onUseStrategiesOnly([matchedStrat.id])}
                                  className="px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-500/35 text-amber-300 text-[10px] font-sans font-semibold"
                                >
                                  Use Only
                                </button>
                              ) : (
                                <span className="text-slate-500 text-[10px]">-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {renderPaginationBar(liveBridgeTrades.length)}
              </div>
            )}
          </div>
        )}

        {/* 7. TELEGRAM SIGNALS */}
        {dockTab === "telegram" && <GoldTelegramTab />}
        {dockTab === "ai" && <GoldAiProvidersTab />}

        {/* 8. BOT AUDIT */}
        {dockTab === "audit" && (
          <div className="space-y-1.5 font-mono text-xs">
            {auditLog.length === 0 ? (
              <div className="text-center py-8 text-slate-400">No bot events logged yet.</div>
            ) : (
              auditLog.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-start gap-2.5 px-3 py-1.5 rounded-lg bg-slate-900/60 border border-slate-800/70"
                >
                  <span className="text-slate-500 shrink-0">
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                  <span className="text-amber-300 shrink-0">[{entry.type}]</span>
                  <span className="text-slate-200">{entry.message}</span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
