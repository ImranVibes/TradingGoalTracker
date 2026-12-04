"use client";

import React from "react";
import { Award, ShieldAlert, Power } from "lucide-react";
import { ALL_BINARY_STRATEGIES, type BinaryStrategyId } from "@/lib/binaryStrategy";
import type { StrategyPerformanceRow } from "@/lib/binaryDemoMath";

interface BinaryStrategyAnalyticsProps {
  analytics: StrategyPerformanceRow[];
  disabledStrategies: BinaryStrategyId[];
  onToggleStrategy: (id: BinaryStrategyId) => Promise<void>;
  autoPruneEnabled: boolean;
  autoPruneMinWinRate: number;
  autoPruneWindow: number;
  onUpdateAutoPrune: (patch: {
    autoPruneEnabled?: boolean;
    autoPruneMinWinRate?: number;
    autoPruneWindow?: number;
  }) => Promise<void>;
}

export function BinaryStrategyAnalytics({
  analytics,
  disabledStrategies,
  onToggleStrategy,
  autoPruneEnabled,
  autoPruneMinWinRate,
  autoPruneWindow,
  onUpdateAutoPrune,
}: BinaryStrategyAnalyticsProps) {
  return (
    <div className="space-y-5">
      {/* AI Auto-Prune Control Bar */}
      <div className="bg-[#07090E] border border-cyan-500/15 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-white">AI Auto-Prune Protection</h4>
            <p className="text-xs text-slate-400">
              Automatically disables any strategy if its rolling win rate falls below your threshold.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-300">
            <span>Min Win Rate %:</span>
            <input
              type="number"
              min={30}
              max={85}
              value={autoPruneMinWinRate}
              onChange={(e) =>
                onUpdateAutoPrune({ autoPruneMinWinRate: Number(e.target.value) || 55 })
              }
              className="w-16 bg-[#0D111A] border border-white/15 rounded-lg px-2 py-1 font-mono text-white text-center"
            />
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-300">
            <span>Window:</span>
            <input
              type="number"
              min={5}
              max={100}
              value={autoPruneWindow}
              onChange={(e) =>
                onUpdateAutoPrune({ autoPruneWindow: Number(e.target.value) || 20 })
              }
              className="w-16 bg-[#0D111A] border border-white/15 rounded-lg px-2 py-1 font-mono text-white text-center"
            />
            <span className="text-slate-500">trades</span>
          </div>
          <button
            onClick={() => onUpdateAutoPrune({ autoPruneEnabled: !autoPruneEnabled })}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-all ${
              autoPruneEnabled
                ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
                : "bg-slate-800 border-white/10 text-slate-400"
            }`}
          >
            {autoPruneEnabled ? "Auto-Prune ON" : "Auto-Prune OFF"}
          </button>
        </div>
      </div>

      {/* Strategy Leaderboard Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-slate-400 border-b border-cyan-500/15">
              <th className="pb-3 font-semibold">Strategy</th>
              <th className="pb-3 font-semibold">Regime Fit</th>
              <th className="pb-3 font-semibold text-right">Trades</th>
              <th className="pb-3 font-semibold text-right">W / L</th>
              <th className="pb-3 font-semibold text-right">Win Rate %</th>
              <th className="pb-3 font-semibold text-right">Profit Factor</th>
              <th className="pb-3 font-semibold text-right">Streak</th>
              <th className="pb-3 font-semibold text-right">Net PnL</th>
              <th className="pb-3 font-semibold text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {ALL_BINARY_STRATEGIES.map((meta) => {
              const row = analytics.find((a) => a.strategyId === meta.id) || {
                trades: 0,
                wins: 0,
                losses: 0,
                winRatePct: 0,
                netPnlUsd: 0,
                profitFactor: 0,
                currentStreak: 0,
              };
              const isDisabled = disabledStrategies.includes(meta.id);

              return (
                <tr key={meta.id} className="hover:bg-cyan-500/[0.03]">
                  <td className="py-3.5 pr-3">
                    <div className="font-bold text-white flex items-center gap-1.5">
                      <Award className="w-3.5 h-3.5 text-[#00F0FF]" />
                      {meta.name}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{meta.summary}</div>
                  </td>
                  <td className="py-3.5 text-slate-300 whitespace-nowrap">{meta.regimeFit}</td>
                  <td className="py-3.5 text-right font-mono tabular-nums text-white">{row.trades}</td>
                  <td className="py-3.5 text-right font-mono tabular-nums text-slate-300">
                    {row.wins}W / {row.losses}L
                  </td>
                  <td className="py-3.5 text-right font-mono tabular-nums font-bold">
                    <span
                      className={
                        row.winRatePct >= 58
                          ? "text-[#10B981]"
                          : row.trades > 0 && row.winRatePct < 50
                          ? "text-[#EF4444]"
                          : "text-slate-200"
                      }
                    >
                      {row.winRatePct.toFixed(1)}%
                    </span>
                  </td>
                  <td className="py-3.5 text-right font-mono tabular-nums text-slate-200">
                    {row.profitFactor.toFixed(2)}
                  </td>
                  <td className="py-3.5 text-right font-mono tabular-nums">
                    {row.currentStreak > 0 ? (
                      <span className="text-[#10B981]">+{row.currentStreak}W</span>
                    ) : row.currentStreak < 0 ? (
                      <span className="text-[#EF4444]">{row.currentStreak}L</span>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </td>
                  <td className="py-3.5 text-right font-mono tabular-nums font-bold">
                    <span className={row.netPnlUsd >= 0 ? "text-[#10B981]" : "text-[#EF4444]"}>
                      {row.netPnlUsd >= 0 ? "+" : ""}${row.netPnlUsd.toFixed(2)}
                    </span>
                  </td>
                  <td className="py-3.5 text-right">
                    <button
                      onClick={() => onToggleStrategy(meta.id)}
                      className={`px-3 py-1 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 transition-all ${
                        !isDisabled
                          ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25"
                          : "bg-rose-500/15 border-rose-500/35 text-rose-300 hover:bg-rose-500/25"
                      }`}
                    >
                      <Power className="w-3 h-3" />
                      {!isDisabled ? "ENABLED" : "DISABLED"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
