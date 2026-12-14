"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Filter,
  Layers,
  Loader2,
  Play,
  Radar,
  RefreshCw,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { ALL_BINARY_STRATEGIES, type BinaryStrategyId, type BinaryTimeframe } from "@/lib/binaryStrategy";
import type { PoAutoScanCell, PoAutoScanProgress, PoAutoScanReport } from "@/lib/pocketOptionAutoScan";
import type { PoPayoutItem } from "@/lib/binaryPocketOption";
import type { SymbolBinaryConfig } from "@/lib/binaryEngineRunner";
import { NumericInput } from "./NumericInput";

const SCAN_TIMEFRAMES: BinaryTimeframe[] = [
  "1m",
  "2m",
  "3m",
  "4m",
  "5m",
  "6m",
  "7m",
  "8m",
  "9m",
  "10m",
  "15m",
];

const LOOKBACK_OPTIONS = [
  { label: "1 Week", days: 7 },
  { label: "1 Month", days: 30 },
  { label: "2 Months", days: 60 },
  { label: "3 Months", days: 90 },
  { label: "6 Months", days: 180 },
  { label: "1 Year", days: 365 },
  { label: "2 Years", days: 730 },
  { label: "3 Years", days: 1095 },
  { label: "4 Years", days: 1460 },
  { label: "5 Years", days: 1825 },
  { label: "10 Years", days: 3650 },
  { label: "20 Years", days: 7300 },
];

interface PocketOptionAutoScanPanelProps {
  stakeUsd: number;
  minConfidence: number;
  onApplied: () => Promise<void>;
  onToast: (type: "ok" | "err", msg: string) => void;
}

export function PocketOptionAutoScanPanel({
  stakeUsd,
  minConfidence,
  onApplied,
  onToast,
}: PocketOptionAutoScanPanelProps) {
  const [minPayoutPct, setMinPayoutPct] = useState(80);
  const [includeOtc, setIncludeOtc] = useState(false);
  const [selectedTfs, setSelectedTfs] = useState<BinaryTimeframe[]>([
    "1m",
    "2m",
    "3m",
    "4m",
    "5m",
    "6m",
    "7m",
    "8m",
    "9m",
    "10m",
  ]);
  const [lookbackDays, setLookbackDays] = useState(30);
  const [minWinRatePct, setMinWinRatePct] = useState(55);
  const [minTrades, setMinTrades] = useState(5);
  const [onlyStrategyId, setOnlyStrategyId] = useState<string>("ALL");
  const [scanPairScope, setScanPairScope] = useState<"ALL" | "MAJORS" | "CUSTOM">("ALL");
  const [customPairs, setCustomPairs] = useState<string[]>(["EURUSD", "GBPUSD", "USDJPY"]);
  const [expandedPairs, setExpandedPairs] = useState<Set<string>>(new Set());

  const [payoutsLoading, setPayoutsLoading] = useState(false);
  const [livePayouts, setLivePayouts] = useState<PoPayoutItem[]>([]);
  const [isWeekend, setIsWeekend] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<PoAutoScanProgress | null>(null);
  const [scanLogs, setScanLogs] = useState<string[]>([]);
  const [applying, setApplying] = useState(false);
  const [report, setReport] = useState<PoAutoScanReport | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [filterPair, setFilterPair] = useState("ALL");
  const [onlyProfitable, setOnlyProfitable] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [activeConfigs, setActiveConfigs] = useState<SymbolBinaryConfig[]>([]);
  const [savingActive, setSavingActive] = useState(false);

  const cellKey = (c: PoAutoScanCell) => `${c.symbol}:${c.timeframe}:${c.strategyId}`;

  const fetchPayouts = useCallback(async () => {
    setPayoutsLoading(true);
    try {
      const res = await fetch(
        `/api/pocket-option/payouts?desk=pocket_option&minPayout=${minPayoutPct}&includeOtc=${includeOtc ? "1" : "0"}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (data?.success) {
        setLivePayouts(Array.isArray(data.payouts) ? data.payouts : []);
        setIsWeekend(Boolean(data.isWeekend));
      }
    } catch {
      onToast("err", "Failed to fetch live Pocket Option payouts");
    } finally {
      setPayoutsLoading(false);
    }
  }, [includeOtc, minPayoutPct, onToast]);

  const loadLastReport = useCallback(async () => {
    try {
      const res = await fetch("/api/pocket-option/auto-scan?desk=pocket_option", { cache: "no-store" });
      const data = await res.json();
      if (data?.success && data.report) {
        const rep = data.report as PoAutoScanReport;
        setReport(rep);
        setSelectedKeys(new Set(rep.cells.filter((c) => c.profitable).map(cellKey)));
      }
    } catch {
      // ignore
    }
  }, []);

  const loadActiveConfigs = useCallback(async () => {
    try {
      const res = await fetch("/api/binary/config?desk=pocket_option", { cache: "no-store" });
      const data = await res.json();
      if (data?.success && Array.isArray(data?.config?.symbolConfigs)) {
        setActiveConfigs(data.config.symbolConfigs);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void fetchPayouts();
    void loadLastReport();
    void loadActiveConfigs();
  }, [fetchPayouts, loadLastReport, loadActiveConfigs]);

  const handleRunScan = async () => {
    if (selectedTfs.length === 0) {
      onToast("err", "Select at least one timeframe.");
      return;
    }
    setScanning(true);
    setScanProgress({
      phase: "PAYOUTS",
      percent: 2,
      message: "Starting Auto-Scan...",
    });
    setScanLogs(["Starting Auto-Scan..."]);
    try {
      const res = await fetch("/api/pocket-option/auto-scan?desk=pocket_option", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "scan",
          stream: true,
          minPayoutPct,
          includeOtc,
          timeframes: selectedTfs,
          lookbackDays,
          stakeUsd: Math.max(1, stakeUsd),
          minConfidence,
          minWinRatePct,
          minTrades,
          maxPairs: 40,
          ...(scanPairScope === "MAJORS"
            ? { targetPairs: ["EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD", "USDCHF", "NZDUSD"] }
            : scanPairScope === "CUSTOM" && customPairs.length > 0
            ? { targetPairs: customPairs }
            : {}),
          ...(onlyStrategyId !== "ALL" ? { onlyStrategyId } : {}),
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.error || `Auto-Scan failed (HTTP ${res.status})`);
      }

      const contentType = res.headers.get("content-type") || "";
      let rep: PoAutoScanReport | null = null;

      if (contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n\n");
          buffer = lines.pop() || "";
          for (const block of lines) {
            const line = block.trim();
            if (!line.startsWith("data:")) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;
            const evt = JSON.parse(jsonStr);
            if (evt.type === "progress" && evt.progress) {
              const p = evt.progress as PoAutoScanProgress;
              setScanProgress(p);
              setScanLogs((prev) => [p.message, ...prev].slice(0, 30));
            } else if (evt.type === "done" && evt.report) {
              rep = evt.report as PoAutoScanReport;
            } else if (evt.type === "error") {
              throw new Error(evt.error || "Auto-Scan failed");
            }
          }
        }
      } else {
        const data = await res.json();
        if (!data.success) throw new Error(data?.error || "Auto-Scan failed");
        rep = data.report as PoAutoScanReport;
      }

      if (!rep) throw new Error("No scan report returned");
      setReport(rep);
      setSelectedKeys(new Set(rep.cells.filter((c) => c.profitable).map(cellKey)));
      if (rep.weekendBlocked) {
        onToast("err", "Forex market is closed on Saturday/Sunday (OTC is OFF).");
      } else {
        onToast(
          "ok",
          `Scanned ${rep.totalPairs} pairs × ${rep.timeframes.length} TFs (${rep.totalRuns} runs, ${rep.profitableCombosCount} profitable)`
        );
      }
    } catch (err: any) {
      onToast("err", err?.message || "Auto-Scan failed");
    } finally {
      setScanning(false);
    }
  };

  const handleApply = async (autoSelectAll: boolean) => {
    if (!report) return;
    setApplying(true);
    try {
      const selections = autoSelectAll
        ? report.cells
            .filter((c) => c.profitable)
            .map((c) => ({
              symbol: c.symbol,
              timeframe: c.timeframe,
              strategyId: c.strategyId as BinaryStrategyId,
            }))
        : report.cells
            .filter((c) => selectedKeys.has(cellKey(c)))
            .map((c) => ({
              symbol: c.symbol,
              timeframe: c.timeframe,
              strategyId: c.strategyId as BinaryStrategyId,
            }));

      if (selections.length === 0) {
        onToast("err", "No profitable combinations selected to apply.");
        return;
      }

      const res = await fetch("/api/pocket-option/auto-scan?desk=pocket_option", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "apply",
          includeOtc,
          autoSelectAll,
          ...(autoSelectAll ? {} : { selections }),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error || "Failed to apply Auto-Scan selection");
      }
      await onApplied();
      await loadActiveConfigs();
      onToast(
        "ok",
        `Applied ${data.appliedCombos} profitable strategy×TF rules across ${data.appliedPairs} pairs to Pocket Option AI Bot`
      );
    } catch (err: any) {
      onToast("err", err?.message || "Apply failed");
    } finally {
      setApplying(false);
    }
  };

  const handleClearScanData = async () => {
    setClearing(true);
    try {
      const res = await fetch("/api/pocket-option/auto-scan?desk=pocket_option", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clear" }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Failed to clear scan data");
      }
      setReport(null);
      setSelectedKeys(new Set());
      setScanProgress(null);
      setScanLogs([]);
      setExpandedPairs(new Set());
      setFilterPair("ALL");
      onToast("ok", `Cleared scan results & ${data.clearedFiles ?? 0} cached chart file(s).`);
    } catch (err: any) {
      onToast("err", err?.message || "Failed to clear scan data");
    } finally {
      setClearing(false);
    }
  };

  const saveActiveConfigs = async (nextConfigs: SymbolBinaryConfig[], toastMsg: string) => {
    setSavingActive(true);
    try {
      const res = await fetch("/api/binary/config?desk=pocket_option", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbolConfigs: nextConfigs }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Failed to update active pairs");
      }
      setActiveConfigs(nextConfigs);
      await onApplied();
      onToast("ok", toastMsg);
    } catch (err: any) {
      onToast("err", err?.message || "Failed to update active configuration");
    } finally {
      setSavingActive(false);
    }
  };

  const removeActivePair = (symbol: string) => {
    const next = activeConfigs.filter((c) => c.symbol !== symbol);
    void saveActiveConfigs(next, `Removed ${symbol} from active trading`);
  };

  const removeActiveTimeframe = (symbol: string, tf: BinaryTimeframe) => {
    const next = activeConfigs
      .map((c) => {
        if (c.symbol !== symbol) return c;
        const nextTfs = c.timeframes.filter((t) => t !== tf);
        if (nextTfs.length === 0) return null;
        const nextByTf = { ...(c.strategiesByTimeframe || {}) };
        delete nextByTf[tf];
        const remainingStrats = new Set<BinaryStrategyId>();
        for (const t of nextTfs) {
          const list = nextByTf[t] ?? c.enabledStrategies;
          list.forEach((s) => remainingStrats.add(s));
        }
        return {
          ...c,
          timeframes: nextTfs,
          strategiesByTimeframe: nextByTf,
          enabledStrategies: Array.from(remainingStrats),
        };
      })
      .filter((x): x is SymbolBinaryConfig => x !== null);
    void saveActiveConfigs(next, `Removed ${symbol} ${tf} from active trading`);
  };

  const removeActiveStrategy = (symbol: string, tf: BinaryTimeframe, stratId: BinaryStrategyId) => {
    const next = activeConfigs
      .map((c) => {
        if (c.symbol !== symbol) return c;
        const byTf = { ...(c.strategiesByTimeframe || {}) };
        const currentTfStrats = byTf[tf] ?? c.enabledStrategies;
        const filtered = currentTfStrats.filter((s) => s !== stratId);
        let nextTfs = [...c.timeframes];
        if (filtered.length === 0) {
          nextTfs = nextTfs.filter((t) => t !== tf);
          delete byTf[tf];
        } else {
          byTf[tf] = filtered;
        }
        if (nextTfs.length === 0) return null;
        const remainingStrats = new Set<BinaryStrategyId>();
        for (const t of nextTfs) {
          const list = byTf[t] ?? c.enabledStrategies;
          list.forEach((s) => remainingStrats.add(s));
        }
        return {
          ...c,
          timeframes: nextTfs,
          strategiesByTimeframe: byTf,
          enabledStrategies: Array.from(remainingStrats),
        };
      })
      .filter((x): x is SymbolBinaryConfig => x !== null);
    void saveActiveConfigs(next, `Removed ${stratId} on ${symbol} ${tf}`);
  };

  const filteredCells = useMemo(() => {
    if (!report) return [];
    return report.cells
      .filter((c) => {
        if (filterPair !== "ALL" && c.symbol !== filterPair) return false;
        if (onlyProfitable && !c.profitable) return false;
        return true;
      })
      .sort((a, b) => b.netPnlUsd - a.netPnlUsd);
  }, [filterPair, onlyProfitable, report]);

  return (
    <div className="space-y-5">
      {/* WEEKEND GUARD BANNER */}
      {isWeekend && !includeOtc && (
        <div className="p-4 rounded-2xl bg-amber-950/40 border border-amber-500/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <b>Weekend Forex Market Closed (Sat/Sun UTC):</b> Live Forex trading is paused, but <b>Auto-Scan still works</b> using historical Forex market data.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIncludeOtc(true)}
            className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-semibold"
          >
            Allow OTC Temporarily
          </button>
        </div>
      )}

      {/* STEP 1 & STEP 2 CONFIGURATION */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* STEP 1: PAYOUT & MARKET FILTER */}
        <div className="xl:col-span-5 bg-[#0D111A]/95 border border-amber-500/25 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Filter className="w-4 h-4 text-amber-400" />
              1. Backtest Assumed Payout &amp; Market Scope
            </h3>
            <button
              type="button"
              onClick={fetchPayouts}
              disabled={payoutsLoading}
              className="px-2.5 py-1 rounded-lg bg-[#07090E] border border-white/10 text-[11px] text-cyan-300 flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${payoutsLoading ? "animate-spin" : ""}`} />
              Check Payouts
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Assumed Payout % (Live filter is in Settings)</label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {[70, 75, 80, 85, 90].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setMinPayoutPct(p)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-mono font-bold border ${
                      minPayoutPct === p
                        ? "bg-amber-500/20 border-amber-400/50 text-amber-300"
                        : "bg-[#07090E] border-white/10 text-slate-400"
                    }`}
                  >
                    {p}%+
                  </button>
                ))}
              </div>
              <NumericInput
                value={minPayoutPct}
                min={50}
                max={98}
                allowDecimal={false}
                onChangeValue={(v) => setMinPayoutPct(Math.round(v))}
                className="w-full px-3 py-1.5 rounded-lg bg-[#07090E] border border-white/10 text-xs font-mono text-white"
              />
            </div>

            <div className="space-y-2">
              <label className="text-[11px] text-slate-400 block">Market Scope</label>
              <button
                type="button"
                onClick={() => setIncludeOtc(false)}
                className={`w-full px-3 py-2 rounded-xl text-xs font-semibold border text-left ${
                  !includeOtc
                    ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                    : "bg-[#07090E] border-white/10 text-slate-400"
                }`}
              >
                Real Forex Only (No OTC)
              </button>
              <button
                type="button"
                onClick={() => setIncludeOtc(true)}
                className={`w-full px-3 py-2 rounded-xl text-xs font-semibold border text-left ${
                  includeOtc
                    ? "bg-purple-500/15 border-purple-500/40 text-purple-300"
                    : "bg-[#07090E] border-white/10 text-slate-400"
                }`}
              >
                Include OTC Markets
              </button>
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <div className="text-[11px] text-slate-400">
                Pairs to Scan ({scanPairScope === "MAJORS" ? "7 Majors" : scanPairScope === "CUSTOM" ? `${customPairs.length} Custom` : `All ${livePayouts.length || 28} Forex`})
              </div>
              <div className="flex items-center gap-1">
                {(["ALL", "MAJORS", "CUSTOM"] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => setScanPairScope(sc)}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${
                      scanPairScope === sc
                        ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-200"
                        : "bg-[#07090E] border-white/10 text-slate-400"
                    }`}
                  >
                    {sc === "ALL" ? "All Forex" : sc === "MAJORS" ? "7 Majors" : "Custom"}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
              {livePayouts.length === 0 ? (
                <span className="text-xs text-slate-500">
                  {isWeekend && !includeOtc
                    ? "Weekend: Real Forex pairs closed (Auto-Scan still uses historical data)."
                    : "Connect Pocket Option SSID to load live payout %."}
                </span>
              ) : (
                livePayouts.slice(0, 28).map((p) => {
                  const isPicked = scanPairScope === "CUSTOM" && customPairs.includes(p.symbol);
                  return (
                    <button
                      key={p.symbol}
                      type="button"
                      onClick={() => {
                        setScanPairScope("CUSTOM");
                        setCustomPairs((prev) =>
                          prev.includes(p.symbol)
                            ? prev.length > 1
                              ? prev.filter((x) => x !== p.symbol)
                              : prev
                            : [...prev, p.symbol]
                        );
                      }}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-mono ${
                        isPicked
                          ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-200"
                          : "bg-[#07090E] border-white/10 text-white"
                      }`}
                    >
                      {p.symbol}{" "}
                      <span className="text-emerald-400 font-bold">
                        {p.livePayoutKnown && p.payoutPct > 0 ? `${p.payoutPct}%` : "Forex"}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* STEP 2: TIMEFRAMES & HISTORY DEPTH */}
        <div className="xl:col-span-7 bg-[#0D111A]/95 border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Radar className="w-4 h-4 text-cyan-400" />
              2. Timeframes (1m–10m, 15m) &amp; Backtest Depth
            </h3>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setSelectedTfs(["1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m", "10m"])
                }
                className="px-2.5 py-1 rounded-lg bg-[#07090E] border border-white/10 text-[11px] text-amber-300"
              >
                All 1m–10m
              </button>
              <button
                type="button"
                onClick={() => setSelectedTfs(["1m", "5m"])}
                className="px-2.5 py-1 rounded-lg bg-[#07090E] border border-white/10 text-[11px] text-slate-300"
              >
                1m &amp; 5m
              </button>
              <button
                type="button"
                onClick={() => setSelectedTfs(["15m"])}
                className="px-2.5 py-1 rounded-lg bg-[#07090E] border border-white/10 text-[11px] text-cyan-300"
              >
                15m Forex
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {SCAN_TIMEFRAMES.map((tf) => {
              const active = selectedTfs.includes(tf);
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() =>
                    setSelectedTfs((prev) =>
                      active
                        ? prev.length > 1
                          ? prev.filter((x) => x !== tf)
                          : prev
                        : [...prev, tf]
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border transition-all ${
                    active
                      ? "bg-amber-500/20 border-amber-400/50 text-amber-300"
                      : "bg-[#07090E] border-white/10 text-slate-400 hover:text-white"
                  }`}
                >
                  {tf}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">History Lookback</label>
              <select
                value={lookbackDays}
                onChange={(e) => setLookbackDays(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs text-white"
              >
                {LOOKBACK_OPTIONS.map((o) => (
                  <option key={o.days} value={o.days}>
                    {o.label} ({o.days}d)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Strategy Scope</label>
              <select
                value={onlyStrategyId}
                onChange={(e) => setOnlyStrategyId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs text-white"
              >
                <option value="ALL">All {ALL_BINARY_STRATEGIES.length} Strategies</option>
                {ALL_BINARY_STRATEGIES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.shortName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Min Profitable Win Rate (%)</label>
              <NumericInput
                value={minWinRatePct}
                min={45}
                max={95}
                allowDecimal={false}
                onChangeValue={(v) => setMinWinRatePct(Math.round(v))}
                className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Min Trades Required</label>
              <NumericInput
                value={minTrades}
                min={1}
                max={500}
                allowDecimal={false}
                onChangeValue={(v) => setMinTrades(Math.round(v))}
                className="w-full px-3 py-2 rounded-xl bg-[#07090E] border border-white/10 text-xs font-mono text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-[11px] text-slate-400">
              Downloads real 1m Forex OHLC history from HistData.com (1w up to 20y / millions of 1m bars per pair, cached locally) and resamples all {selectedTfs.length} selected timeframes across {ALL_BINARY_STRATEGIES.length} strategies.
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {report && (
                <button
                  type="button"
                  onClick={handleClearScanData}
                  disabled={clearing || scanning}
                  className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 disabled:opacity-50 text-rose-300 font-bold text-xs flex items-center gap-1.5"
                >
                  {clearing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  Clear Scan Data
                </button>
              )}
              <button
                type="button"
                onClick={handleRunScan}
                disabled={scanning}
                className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-[0_0_25px_rgba(245,158,11,0.25)]"
              >
                {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                {scanning ? "Scanning & Backtesting..." : "Start Full Auto-Scan"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* LIVE SCAN PROGRESS PANEL */}
      {(scanning || scanProgress) && (
        <div className="bg-[#0D111A]/95 border border-cyan-500/30 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-bold text-white">
              {scanning ? <Loader2 className="w-4 h-4 animate-spin text-cyan-400" /> : <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
              <span>{scanProgress?.message || "Scanning..."}</span>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] text-amber-300">
              {scanProgress?.chartsDone !== undefined && scanProgress?.totalCharts ? (
                <span>Charts: {scanProgress.chartsDone}/{scanProgress.totalCharts}</span>
              ) : null}
              {scanProgress?.currentPair && (
                <span>
                  {scanProgress.currentTimeframe ? `${scanProgress.currentTimeframe} ` : ""}
                  {scanProgress.currentPair}
                </span>
              )}
              <span className="font-bold text-cyan-300">{scanProgress?.percent ?? 0}%</span>
            </div>
          </div>

          <div className="w-full h-2.5 rounded-full bg-[#07090E] overflow-hidden border border-white/10">
            <div
              className="h-full bg-gradient-to-r from-amber-500 via-cyan-400 to-emerald-400 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(2, scanProgress?.percent ?? 0))}%` }}
            />
          </div>

          {scanLogs.length > 0 && (
            <div className="max-h-28 overflow-y-auto space-y-1 font-mono text-[11px] bg-[#07090E] rounded-xl p-2.5 border border-white/5">
              {scanLogs.map((msg, idx) => (
                <div key={idx} className={idx === 0 ? "text-cyan-300 font-semibold" : "text-slate-400"}>
                  • {msg}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ACTIVE TRADING CONFIG (CURRENTLY ENABLED PAIRS, TIMEFRAMES & STRATEGIES) */}
      <div className="bg-[#0D111A]/95 border border-emerald-500/25 rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-400" />
              Currently Enabled for AI Trading ({activeConfigs.length} {activeConfigs.length === 1 ? "pair" : "pairs"})
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              These are the exact pairs, timeframes, and strategies currently active on your Pocket Option AI bot. Click × to remove any item, or apply new ones from scan results below.
            </p>
          </div>
          {activeConfigs.length > 0 && (
            <button
              type="button"
              disabled={savingActive}
              onClick={() => void saveActiveConfigs([], "Cleared all active trading pairs")}
              className="px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-300 text-[11px] font-semibold hover:bg-rose-500/25 disabled:opacity-50 flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              Clear All Active
            </button>
          )}
        </div>

        {activeConfigs.length === 0 ? (
          <div className="text-xs text-slate-500 bg-[#07090E] border border-white/5 rounded-xl p-3">
            No pairs/strategies currently enabled. Run Auto-Scan below and click <b>Auto-Select All Profitable</b> or <b>Apply Selected</b>, or use <b>Settings → Markets</b>.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {activeConfigs.map((sc) => (
              <div key={sc.symbol} className="rounded-xl bg-[#07090E] border border-white/10 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono font-bold text-white">{sc.symbol}</span>
                  <button
                    type="button"
                    disabled={savingActive}
                    onClick={() => removeActivePair(sc.symbol)}
                    className="text-[10px] font-mono text-rose-400 hover:text-rose-300 flex items-center gap-0.5"
                  >
                    <X className="w-3 h-3" />
                    Remove Pair
                  </button>
                </div>
                <div className="space-y-1.5">
                  {sc.timeframes.map((tf) => {
                    const strats = sc.strategiesByTimeframe?.[tf] ?? sc.enabledStrategies;
                    return (
                      <div key={tf} className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 font-bold">
                          {tf}
                          <button
                            type="button"
                            disabled={savingActive}
                            onClick={() => removeActiveTimeframe(sc.symbol, tf)}
                            title={`Remove ${tf} from ${sc.symbol}`}
                            className="hover:text-white"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </span>
                        {strats.map((sid) => {
                          const meta = ALL_BINARY_STRATEGIES.find((s) => s.id === sid);
                          return (
                            <span
                              key={sid}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300"
                            >
                              {meta?.shortName || sid}
                              <button
                                type="button"
                                disabled={savingActive}
                                onClick={() => removeActiveStrategy(sc.symbol, tf, sid)}
                                title={`Remove ${meta?.name || sid} from ${sc.symbol} ${tf}`}
                                className="hover:text-rose-300"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* STEP 3: MATRIX RESULTS & AUTO-SELECT */}
      {report && (
        <div className="bg-[#0D111A]/95 border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                3. Auto-Scan Matrix Results
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {report.totalPairs} pairs • {report.totalCharts} charts • {report.totalRuns} strategy tests •{" "}
                <span className="text-emerald-400 font-bold">{report.profitableCombosCount} profitable</span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleApply(true)}
                disabled={applying || report.profitableCombosCount === 0}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold text-xs flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Auto-Select All Profitable ({report.profitableCombosCount})
              </button>
              <button
                type="button"
                onClick={() => handleApply(false)}
                disabled={applying || selectedKeys.size === 0}
                className="px-4 py-2 rounded-xl bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 font-bold text-xs flex items-center gap-1.5 disabled:opacity-40"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Apply Selected ({selectedKeys.size})
              </button>
            </div>
          </div>

          {/* Pair Summary Strip */}
          {report.pairsScanned.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {report.pairsScanned.map((ps) => (
                <button
                  key={ps.symbol}
                  type="button"
                  onClick={() => setFilterPair(filterPair === ps.symbol ? "ALL" : ps.symbol)}
                  className={`p-2.5 rounded-xl border text-left transition-all ${
                    filterPair === ps.symbol
                      ? "bg-amber-500/15 border-amber-400/50"
                      : "bg-[#07090E] border-white/10 hover:border-white/25"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-mono font-bold">
                    <span className="text-white">{ps.symbol}</span>
                    <span className="text-emerald-400">{ps.payoutPct}%</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1">
                    {ps.candles1mCount} 1m bars ({ps.source})
                  </div>
                  <div className="text-[10px] font-mono text-amber-300 mt-0.5">
                    {ps.profitableCombos} profitable • Best {ps.bestTimeframe || "—"} ({ps.bestWinRatePct}%)
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <select
              value={filterPair}
              onChange={(e) => setFilterPair(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#07090E] border border-white/10 text-xs text-white font-mono"
            >
              <option value="ALL">All Scanned Pairs</option>
              {report.pairsScanned.map((p) => (
                <option key={p.symbol} value={p.symbol}>
                  {p.symbol}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyProfitable}
                onChange={(e) => setOnlyProfitable(e.target.checked)}
              />
              Show Profitable Only (Hide Losing)
            </label>
          </div>

          {/* Grouped-by-Pair Results (All Timeframes Under Each Pair) */}
          <div className="space-y-3">
            {report.pairsScanned
              .filter((ps) => filterPair === "ALL" || ps.symbol === filterPair)
              .map((ps) => {
                const pairCells = filteredCells.filter((c) => c.symbol === ps.symbol);
                const allPairCells = report.cells.filter((c) => c.symbol === ps.symbol);
                if (onlyProfitable && pairCells.length === 0 && filterPair === "ALL") return null;
                const isExpanded = expandedPairs.has(ps.symbol) || filterPair === ps.symbol;

                // Per-timeframe summary for this pair
                const tfMap = new Map<BinaryTimeframe, { trades: number; wins: number; netPnl: number; bestStrat: string }>();
                for (const c of allPairCells) {
                  const prev = tfMap.get(c.timeframe);
                  if (!prev || c.netPnlUsd > prev.netPnl) {
                    tfMap.set(c.timeframe, {
                      trades: c.trades,
                      wins: c.wins,
                      netPnl: c.netPnlUsd,
                      bestStrat: c.strategyName,
                    });
                  }
                }

                return (
                  <div key={ps.symbol} className="rounded-2xl bg-[#07090E] border border-white/10 overflow-hidden">
                    <div
                      onClick={() =>
                        setExpandedPairs((prev) => {
                          const next = new Set(prev);
                          if (next.has(ps.symbol)) next.delete(ps.symbol);
                          else next.add(ps.symbol);
                          return next;
                        })
                      }
                      className="p-3.5 flex flex-wrap items-center justify-between gap-3 cursor-pointer hover:bg-white/[0.02]"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sm font-mono font-bold text-white">{ps.symbol}</span>
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-bold">
                          {ps.payoutPct}%
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          {ps.candles1mCount.toLocaleString()} bars ({ps.source})
                        </span>
                        <span className="text-[11px] font-mono text-amber-300">
                          {ps.profitableCombos}/{allPairCells.length} profitable
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const profKeys = allPairCells.filter((c) => c.profitable).map(cellKey);
                            setSelectedKeys((prev) => {
                              const next = new Set(prev);
                              profKeys.forEach((k) => next.add(k));
                              return next;
                            });
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-semibold"
                        >
                          Select Profitable ({ps.profitableCombos})
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedPairs((prev) => {
                              const next = new Set(prev);
                              if (next.has(ps.symbol)) next.delete(ps.symbol);
                              else next.add(ps.symbol);
                              return next;
                            });
                          }}
                          className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/15 text-xs text-slate-200 font-mono hover:bg-white/10"
                        >
                          {isExpanded ? "▲ Hide Details" : "▼ Advanced Details"}
                        </button>
                      </div>
                    </div>

                    {/* Timeframes Strip Directly Under This Pair */}
                    {tfMap.size > 0 && (
                      <div className="px-3.5 pb-3 flex flex-wrap gap-1.5 border-t border-white/5 pt-2.5">
                        {Array.from(tfMap.entries()).map(([tf, info]) => {
                          const wr = info.trades > 0 ? Math.round((info.wins / info.trades) * 100) : 0;
                          return (
                            <div
                              key={tf}
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono ${
                                info.netPnl >= 0
                                  ? "bg-emerald-950/30 border-emerald-500/30 text-emerald-300"
                                  : "bg-rose-950/30 border-rose-500/25 text-rose-300"
                              }`}
                              title={`Best: ${info.bestStrat}`}
                            >
                              <span className="font-bold text-white mr-1">{tf}:</span>
                              {info.netPnl >= 0 ? "+" : ""}${info.netPnl.toFixed(2)} ({wr}%)
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Expanded Strategy Breakdown for This Pair */}
                    {isExpanded && (
                      <div className="border-t border-white/10 overflow-x-auto max-h-72 overflow-y-auto px-3.5 py-2">
                        <table className="w-full text-xs text-left">
                          <thead className="text-[10px] uppercase text-slate-400 border-b border-white/10">
                            <tr>
                              <th className="py-1.5 pr-2 w-8">Use</th>
                              <th className="py-1.5 pr-3">TF</th>
                              <th className="py-1.5 pr-3">Strategy</th>
                              <th className="py-1.5 pr-3">Trades</th>
                              <th className="py-1.5 pr-3">Win Rate</th>
                              <th className="py-1.5 pr-3">Net P&amp;L</th>
                              <th className="py-1.5">Grade</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5 font-mono">
                            {pairCells.length === 0 ? (
                              <tr>
                                <td colSpan={7} className="py-4 text-center text-slate-500">
                                  No profitable strategies on {ps.symbol} (uncheck &quot;Show Profitable Only&quot; to inspect all).
                                </td>
                              </tr>
                            ) : (
                              pairCells.map((c) => {
                                const key = cellKey(c);
                                const checked = selectedKeys.has(key);
                                return (
                                  <tr key={key} className={`hover:bg-white/[0.02] ${checked ? "bg-emerald-500/[0.04]" : ""}`}>
                                    <td className="py-1.5 pr-2">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={(e) => {
                                          setSelectedKeys((prev) => {
                                            const next = new Set(prev);
                                            if (e.target.checked) next.add(key);
                                            else next.delete(key);
                                            return next;
                                          });
                                        }}
                                      />
                                    </td>
                                    <td className="py-1.5 pr-3 text-amber-300 font-bold">{c.timeframe}</td>
                                    <td className="py-1.5 pr-3 text-slate-200">{c.strategyName}</td>
                                    <td className="py-1.5 pr-3 text-slate-300">
                                      {c.trades} ({c.wins}W/{c.losses}L)
                                    </td>
                                    <td className={`py-1.5 pr-3 font-bold ${c.winRatePct >= 55 ? "text-emerald-400" : "text-rose-400"}`}>
                                      {c.winRatePct}%
                                    </td>
                                    <td className={`py-1.5 pr-3 font-bold ${c.netPnlUsd >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                      {c.netPnlUsd >= 0 ? "+" : ""}${c.netPnlUsd.toFixed(2)}
                                    </td>
                                    <td className="py-1.5 font-bold text-cyan-300">{c.grade}</td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
}
