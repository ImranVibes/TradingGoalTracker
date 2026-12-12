"use client";

import React, { useState, useEffect, useCallback } from "react";
import { CheckCircle2, Cpu, RefreshCw, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import type { BinaryMarketMatrixStore, MarketCalibrationRecord } from "@/lib/binaryMatrixDb";
import type { SymbolBinaryConfig } from "@/lib/binaryEngineRunner";
import { NumericInput } from "./NumericInput";

interface BinaryMarketMatrixStatsProps {
  symbolConfigs: SymbolBinaryConfig[];
  onApplied: () => Promise<void>;
  desk?: "deriv" | "pocket_option";
}

const GRADE_STYLE: Record<string, string> = {
  S: "bg-emerald-500/20 text-[#10B981] border-emerald-500/40",
  A: "bg-cyan-500/20 text-[#00F0FF] border-cyan-500/40",
  B: "bg-indigo-500/20 text-indigo-300 border-indigo-500/40",
  C: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  F: "bg-rose-500/15 text-[#EF4444] border-rose-500/30",
};

export function BinaryMarketMatrixStats({
  symbolConfigs,
  onApplied,
  desk = "deriv",
}: BinaryMarketMatrixStatsProps) {
  const deskQuery = desk === "pocket_option" ? "?desk=pocket_option" : "";
  const [matrix, setMatrix] = useState<BinaryMarketMatrixStore | null>(null);
  const [selectedSymbol, setSelectedSymbol] = useState<string>(
    symbolConfigs[0]?.symbol || "R_100"
  );
  const [minWinRate, setMinWinRate] = useState(60);
  const [calibrating, setCalibrating] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadMatrix = useCallback(async () => {
    try {
      const res = await fetch(`/api/binary/matrix${deskQuery}`);
      const data = await res.json();
      if (data.success) setMatrix(data.matrix);
    } catch {}
  }, [deskQuery]);

  useEffect(() => {
    loadMatrix();
  }, [loadMatrix]);

  const runCalibration = async (sym?: string) => {
    setCalibrating(true);
    setStatusMsg(
      sym
        ? `Testing 5,000 candles across 1m-5m expiries for ${sym}...`
        : `Calibrating all ${symbolConfigs.length} active markets on 5,000 candles...`
    );
    try {
      const res = await fetch(`/api/binary/matrix${deskQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "calibrate",
          symbol: sym,
          candleCount: 5000,
          minWinRate,
          autoApply: true,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setMatrix(data.matrix);
        setStatusMsg(
          `Calibrated ${data.calibratedCount} market(s) on 5,000 candles & auto-applied winning strategies to ${data.appliedCount} market(s)!`
        );
        await onApplied();
      } else {
        setStatusMsg(data.error || "Calibration failed");
      }
    } catch {
      setStatusMsg("Network error during calibration");
    } finally {
      setCalibrating(false);
    }
  };

  const applySaved = async (sym?: string) => {
    const res = await fetch("/api/binary/matrix", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "apply", symbol: sym }),
    });
    const data = await res.json();
    if (data.success) {
      setStatusMsg(`Applied saved database strategies to ${data.updatedCount} market(s)!`);
      await onApplied();
    }
  };

  const records = Object.values(matrix?.markets || {}) as MarketCalibrationRecord[];
  const activeRec = matrix?.markets?.[selectedSymbol] || records[0];

  return (
    <div className="space-y-5">
      {/* Calibration Control Bar */}
      <div className="bg-[#07090E] border border-cyan-500/20 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#00F0FF]" />
            Market × Strategy Calibration Matrix (5,000 candles · 1m–1h)
          </h4>
          <p className="text-xs text-slate-400">
            Backtests all 14 strategies on 5,000 candles for every timeframe you allow (1m, 2m, 3m,
            5m, 15m, 1h), grades each one S–F, saves the result, and keeps only the setups above your
            minimum win rate. Timeframes shorter than Deriv&apos;s minimum expiry for a market are
            marked view-only instead of being traded.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs text-slate-300">
            <span>Min Win %:</span>
            <NumericInput
              min={45}
              max={85}
              value={minWinRate}
              onChangeValue={setMinWinRate}
              className="w-14 bg-[#0D111A] border border-white/15 rounded-lg px-2 py-1 font-mono text-white text-center"
            />
          </div>

          <button
            type="button"
            onClick={() => runCalibration(selectedSymbol)}
            disabled={calibrating}
            className="px-3.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-xs font-bold text-[#00F0FF] flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${calibrating ? "animate-spin" : ""}`} />
            Test {selectedSymbol} (5,000c)
          </button>

          <button
            type="button"
            onClick={() => runCalibration(undefined)}
            disabled={calibrating}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#00F0FF] to-[#10B981] text-slate-950 text-xs font-bold flex items-center gap-1.5 hover:brightness-110 disabled:opacity-50"
          >
            <Cpu className="w-3.5 h-3.5" />
            Calibrate &amp; Auto-Set All Markets
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-xs text-cyan-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#00F0FF] shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Market Selector Pills */}
      <div className="flex flex-wrap items-center gap-2 max-h-40 overflow-y-auto pr-1">
        {symbolConfigs.map((sc) => {
          const rec = matrix?.markets?.[sc.symbol];
          return (
            <button
              key={sc.symbol}
              type="button"
              onClick={() => setSelectedSymbol(sc.symbol)}
              className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold border transition-all flex items-center gap-2 ${
                selectedSymbol === sc.symbol
                  ? "bg-[#00F0FF]/15 border-[#00F0FF] text-[#00F0FF]"
                  : "bg-[#07090E] border-white/10 text-slate-300 hover:border-cyan-500/30"
              }`}
            >
              <span>{sc.symbol}</span>
              {rec ? (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-[#10B981]">
                  Best {rec.bestExpiryMinutes}m ({rec.recommendedStrategies.length} strats)
                </span>
              ) : (
                <span className="text-[10px] text-slate-500">Untested</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Good vs Bad Summary for Selected Market */}
      {activeRec ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-[#07090E] border border-emerald-500/30 rounded-2xl p-4 space-y-2">
              <div className="text-xs font-bold text-[#10B981] flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4" />
                PERFORMING WELL ON {activeRec.symbol} (Best Expiry: {activeRec.bestExpiryMinutes}m)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeRec.recommendedStrategies.map((s) => (
                  <span
                    key={s}
                    className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-mono font-bold text-[#10B981]"
                  >
                    {s}
                  </span>
                ))}
              </div>
              <button
                type="button"
                onClick={() => applySaved(activeRec.symbol)}
                className="mt-2 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-[11px] font-bold text-[#10B981]"
              >
                Apply Only These to {activeRec.symbol} Bot
              </button>
            </div>

            <div className="bg-[#07090E] border border-rose-500/25 rounded-2xl p-4 space-y-2">
              <div className="text-xs font-bold text-[#EF4444] flex items-center gap-1.5">
                <TrendingDown className="w-4 h-4" />
                PERFORMING BADLY / AUTO-DISABLED ON {activeRec.symbol}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeRec.avoidStrategies.length === 0 ? (
                  <span className="text-xs text-slate-400">None — all strategies passed.</span>
                ) : (
                  activeRec.avoidStrategies.map((s) => (
                    <span
                      key={s}
                      className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/30 text-[11px] font-mono text-rose-300"
                    >
                      {s}
                    </span>
                  ))
                )}
              </div>
              <div className="text-[11px] text-slate-500">
                Tested {activeRec.candlesTested.toLocaleString()} candles • Payout {activeRec.payoutPctUsed}%
              </div>
            </div>
          </div>

          {/* Per-Timeframe Auto-Assigned Strategies */}
          {activeRec.strategiesByTimeframe && (
            <div className="bg-[#07090E] border border-cyan-500/20 rounded-2xl p-4 space-y-2">
              <div className="text-xs font-bold text-[#00F0FF]">
                AUTO-ASSIGNED STRATEGIES BY TIMEFRAME ({activeRec.symbol})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11px]">
                {(["1m", "2m", "3m", "5m"] as const).map((tf) => {
                  const list = activeRec.strategiesByTimeframe?.[tf] || [];
                  return (
                    <div key={tf} className="p-2.5 rounded-xl bg-[#0D111A] border border-white/10 space-y-1">
                      <div className="font-mono font-bold text-white flex items-center justify-between">
                        <span>{tf} Timeframe</span>
                        <span className={list.length > 0 ? "text-[#10B981]" : "text-slate-500"}>
                          {list.length > 0 ? `${list.length} Active` : "Disabled"}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-300">
                        {list.length > 0 ? list.join(", ") : "No winning strategy — skipped"}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 1m to 5m Expiry × Strategy Grade Matrix Table */}
          <div className="bg-[#07090E] border border-white/10 rounded-2xl p-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-white/10">
                  <th className="pb-2.5">Expiry</th>
                  {activeRec.expiries[0]?.strategies.map((s) => (
                    <th key={s.strategyId} className="pb-2.5 text-center">
                      {s.strategyId.replace(/_/g, " ")}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                {activeRec.expiries.map((row) => (
                  <tr
                    key={row.expiryMinutes}
                    className={
                      row.expiryMinutes === activeRec.bestExpiryMinutes
                        ? "bg-cyan-500/[0.06]"
                        : ""
                    }
                  >
                    <td className="py-3 font-bold text-white whitespace-nowrap">
                      {row.expiryMinutes}m
                      {row.expiryMinutes === activeRec.bestExpiryMinutes && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-[#00F0FF]/20 text-[#00F0FF]">
                          BEST
                        </span>
                      )}
                    </td>
                    {row.strategies.map((cell) => (
                      <td key={cell.strategyId} className="py-3 text-center px-1.5">
                        <div
                          className={`inline-flex flex-col items-center px-2.5 py-1 rounded-lg border ${
                            GRADE_STYLE[cell.grade] || GRADE_STYLE.C
                          }`}
                        >
                          <span className="font-bold">
                            {cell.grade} · {cell.winRatePct}%
                          </span>
                          <span className="text-[10px] opacity-80">
                            {cell.trades}T ({cell.netPnlUsd >= 0 ? "+" : ""}${cell.netPnlUsd.toFixed(1)})
                          </span>
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="text-center py-10 bg-[#07090E] border border-white/10 rounded-2xl text-xs text-slate-400">
          No database calibration recorded for <strong>{selectedSymbol}</strong> yet. Click{" "}
          <strong>Test {selectedSymbol} (5,000c)</strong> or{" "}
          <strong>Calibrate &amp; Auto-Set All Markets</strong> above to grade every strategy across 1m–5m!
        </div>
      )}
    </div>
  );
}
