"use client";

import React, { useState } from "react";
import { CheckCircle2, FlaskConical, Play } from "lucide-react";
import type { DerivMarketSymbol } from "@/lib/derivClient";
import { ALL_TIMEFRAMES, type BinaryTimeframe, type StrategyGrade } from "@/lib/binaryStrategy";
import type { BinaryBacktestResult, BacktestStrategyStat } from "@/lib/binaryBacktester";
import { NumericInput } from "./NumericInput";

interface GradedStrategyStat extends BacktestStrategyStat {
  grade?: StrategyGrade;
}

interface MultiTfBacktestItem {
  timeframe: BinaryTimeframe;
  result: Omit<BinaryBacktestResult, "strategyStats"> & {
    strategyStats: GradedStrategyStat[];
  };
}

interface BinaryBacktestLabProps {
  symbols: DerivMarketSymbol[];
  defaultSymbol: string;
}

const GRADE_BADGE: Record<string, string> = {
  S: "bg-emerald-500/20 text-[#10B981] border-emerald-500/40",
  A: "bg-cyan-500/20 text-[#00F0FF] border-cyan-500/40",
  B: "bg-indigo-500/20 text-indigo-300 border-indigo-500/40",
  C: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  F: "bg-rose-500/15 text-[#EF4444] border-rose-500/30",
};

export function BinaryBacktestLab({ symbols, defaultSymbol }: BinaryBacktestLabProps) {
  const [symbol, setSymbol] = useState(defaultSymbol || "R_100");
  const [timeframe, setTimeframe] = useState<"ALL" | BinaryTimeframe>("ALL");
  const [candleCount, setCandleCount] = useState(2000);
  const [expiryCandles, setExpiryCandles] = useState(1);
  const [payoutPct, setPayoutPct] = useState(85);
  const [startingBalance, setStartingBalance] = useState(100);
  const [fixedStakeUsd, setFixedStakeUsd] = useState(1);
  const [martingaleEnabled, setMartingaleEnabled] = useState(false);
  const [martingaleMultiplier, setMartingaleMultiplier] = useState(2.1);
  const [martingaleMaxSteps, setMartingaleMaxSteps] = useState(3);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [multiResults, setMultiResults] = useState<MultiTfBacktestItem[]>([]);
  const [focusedTf, setFocusedTf] = useState<BinaryTimeframe>("1m");
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    setAppliedMsg(null);
    try {
      const res = await fetch("/api/binary/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol,
          timeframe,
          candleCount,
          expiryCandles,
          payoutPct,
          startingBalance,
          stakeMode: "FIXED",
          fixedStakeUsd,
          martingaleEnabled,
          martingaleMultiplier,
          martingaleMaxSteps,
          maxSingleStakeUsd: 50,
          executionMode: "OR_MODE",
          minConfidence: 68,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error || "Backtest failed");
      } else {
        const items: MultiTfBacktestItem[] = data.multiTimeframeResults || [
          { timeframe: data.result.timeframe, result: data.result },
        ];
        setMultiResults(items);
        if (items.length > 0) {
          // Focus highest win-rate timeframe
          const best = [...items].sort((a, b) => b.result.winRatePct - a.result.winRatePct)[0];
          setFocusedTf(best.timeframe);
        }
      }
    } catch {
      setError("Network error running backtest");
    } finally {
      setRunning(false);
    }
  };

  const applyBestPerTimeframe = async () => {
    if (multiResults.length === 0) return;
    const strategiesByTimeframe: Partial<Record<BinaryTimeframe, string[]>> = {};
    const activeTimeframes: BinaryTimeframe[] = [];
    const allWinning = new Set<string>();

    for (const item of multiResults) {
      const winners = item.result.strategyStats
        .filter((s) => s.trades >= 3 && s.winRatePct >= 55)
        .map((s) => s.strategyId);
      strategiesByTimeframe[item.timeframe] = winners;
      if (winners.length > 0) {
        activeTimeframes.push(item.timeframe);
        winners.forEach((w) => allWinning.add(w));
      }
    }

    try {
      const cfgRes = await fetch("/api/binary/status?light=1");
      const cfgData = await cfgRes.json();
      if (!cfgData.success) return;
      const existing: any[] = cfgData.config.symbolConfigs || [];
      const updatedConfigs = existing.map((sc) =>
        sc.symbol === symbol
          ? {
              ...sc,
              timeframes: activeTimeframes.length > 0 ? activeTimeframes : sc.timeframes,
              enabledStrategies: allWinning.size > 0 ? Array.from(allWinning) : sc.enabledStrategies,
              strategiesByTimeframe,
            }
          : sc
      );

      await fetch("/api/binary/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbolConfigs: updatedConfigs }),
      });
      setAppliedMsg(
        `Applied winning per-timeframe strategies to ${symbol} (${activeTimeframes.join(", ") || "default"})!`
      );
    } catch {}
  };

  const renderEquitySvg = (curve: Array<{ time: number; balance: number }>) => {
    if (curve.length < 2) return null;
    const minB = Math.min(...curve.map((c) => c.balance));
    const maxB = Math.max(...curve.map((c) => c.balance));
    const span = Math.max(maxB - minB, 1);
    const w = 680;
    const h = 130;
    const pts = curve
      .map((c, idx) => {
        const x = (idx / (curve.length - 1)) * w;
        const y = h - ((c.balance - minB) / span) * (h - 16) - 8;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");

    const isProfit = curve[curve.length - 1].balance >= curve[0].balance;
    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-32 overflow-visible">
        <polyline
          fill="none"
          stroke={isProfit ? "#10B981" : "#EF4444"}
          strokeWidth="2.5"
          points={pts}
        />
      </svg>
    );
  };

  const focusedItem = multiResults.find((m) => m.timeframe === focusedTf) || multiResults[0];

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleRun}
        className="bg-[#07090E] border border-cyan-500/15 rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 items-end"
      >
        <div>
          <label className="text-[11px] text-slate-400 block mb-1">Symbol</label>
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white font-mono"
          >
            {symbols.slice(0, 40).map((s) => (
              <option key={s.symbol} value={s.symbol}>
                {s.symbol} ({s.label})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[11px] text-slate-400 block mb-1">Timeframes</label>
          <select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as "ALL" | BinaryTimeframe)}
            className="w-full bg-[#0D111A] border border-cyan-500/35 rounded-xl px-2.5 py-2 text-xs text-[#00F0FF] font-mono font-bold"
          >
            <option value="ALL">ALL (1m, 2m, 3m, 5m)</option>
            {ALL_TIMEFRAMES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label} Only
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[11px] text-slate-400 block mb-1">History Candles</label>
          <select
            value={candleCount}
            onChange={(e) => setCandleCount(Number(e.target.value))}
            className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white font-mono"
          >
            <option value={1000}>1,000 Candles</option>
            <option value={2000}>2,000 Candles</option>
            <option value={3500}>3,500 Candles</option>
            <option value={5000}>5,000 Candles</option>
          </select>
        </div>

        <div>
          <label className="text-[11px] text-slate-400 block mb-1">Expiry (Candles)</label>
          <NumericInput
            min={1}
            max={10}
            allowDecimal={false}
            value={expiryCandles}
            onChangeValue={setExpiryCandles}
            className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white font-mono"
          />
        </div>

        <div>
          <label className="text-[11px] text-slate-400 block mb-1">Payout % / Stake $</label>
          <div className="flex gap-1.5">
            <NumericInput
              min={50}
              max={100}
              value={payoutPct}
              onChangeValue={setPayoutPct}
              className="w-1/2 bg-[#0D111A] border border-white/15 rounded-xl px-2 py-2 text-xs text-white font-mono"
              title="Payout %"
            />
            <NumericInput
              min={0.35}
              value={fixedStakeUsd}
              onChangeValue={setFixedStakeUsd}
              className="w-1/2 bg-[#0D111A] border border-white/15 rounded-xl px-2 py-2 text-xs text-white font-mono"
              title="Stake USD"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={running}
          className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#00F0FF] to-[#10B981] text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 hover:brightness-110 disabled:opacity-50"
        >
          {running ? (
            <>
              <FlaskConical className="w-3.5 h-3.5 animate-pulse" />
              Testing All...
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              Run Backtest
            </>
          )}
        </button>

        <div className="col-span-2 sm:col-span-4 lg:col-span-6 flex flex-wrap items-center gap-4 pt-1 border-t border-white/5 text-xs text-slate-300">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={martingaleEnabled}
              onChange={(e) => setMartingaleEnabled(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 text-cyan-400"
            />
            <span>Simulate Martingale</span>
          </label>
          {martingaleEnabled && (
            <>
              <span className="flex items-center gap-1.5">
                Multiplier:
                <NumericInput
                  min={1.1}
                  max={5}
                  value={martingaleMultiplier}
                  onChangeValue={setMartingaleMultiplier}
                  className="w-14 bg-[#0D111A] border border-white/15 rounded px-1.5 py-0.5 font-mono text-white"
                />
              </span>
              <span className="flex items-center gap-1.5">
                Max Steps:
                <NumericInput
                  min={1}
                  max={5}
                  allowDecimal={false}
                  value={martingaleMaxSteps}
                  onChangeValue={setMartingaleMaxSteps}
                  className="w-12 bg-[#0D111A] border border-white/15 rounded px-1.5 py-0.5 font-mono text-white"
                />
              </span>
            </>
          )}
          <span className="flex items-center gap-1.5 ml-auto">
            Start Bankroll $:
            <NumericInput
              min={1}
              value={startingBalance}
              onChangeValue={setStartingBalance}
              className="w-20 bg-[#0D111A] border border-white/15 rounded px-2 py-0.5 font-mono text-white"
            />
          </span>
        </div>
      </form>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
          {error}
        </div>
      )}

      {multiResults.length > 0 && (
        <div className="space-y-5">
          {/* Per-Timeframe Overview Cards */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#00F0FF]">
              Multi-Timeframe Comparison ({symbol}) — Click a timeframe to inspect its Equity Curve
            </h4>
            <button
              type="button"
              onClick={applyBestPerTimeframe}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs font-bold text-[#10B981]"
            >
              Apply Best Strategies Per Timeframe to Bot
            </button>
          </div>

          {appliedMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{appliedMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {multiResults.map(({ timeframe: tf, result: r }) => {
              const bestStrat = [...r.strategyStats]
                .filter((s) => s.trades >= 3)
                .sort((a, b) => b.winRatePct - a.winRatePct)[0];
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setFocusedTf(tf)}
                  className={`p-3.5 rounded-2xl border text-left transition-all ${
                    focusedItem?.timeframe === tf
                      ? "bg-cyan-500/10 border-[#00F0FF]"
                      : "bg-[#07090E] border-white/10 hover:border-cyan-500/30"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-mono text-sm font-extrabold text-white">{tf} Chart</span>
                    <span
                      className={`font-mono text-xs font-bold ${
                        r.netPnlUsd >= 0 ? "text-[#10B981]" : "text-[#EF4444]"
                      }`}
                    >
                      {r.netPnlUsd >= 0 ? "+" : ""}${r.netPnlUsd.toFixed(2)}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-slate-300">
                    Overall WR: <strong className="text-[#00F0FF]">{r.winRatePct}%</strong> ({r.totalTrades}T)
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 truncate">
                    Best: {bestStrat ? `${bestStrat.strategyId} (${bestStrat.winRatePct}%)` : "—"}
                  </div>
                </button>
              );
            })}
          </div>

          {/* All Timeframes × All 10 Strategies Matrix Table */}
          <div className="overflow-x-auto bg-[#07090E] border border-cyan-500/15 rounded-2xl p-4">
            <div className="text-xs font-bold text-white mb-3">
              Which Strategy Works Best on Which Timeframe ({symbol})
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-white/10">
                  <th className="pb-2 pr-3">Strategy</th>
                  {multiResults.map((m) => (
                    <th key={m.timeframe} className="pb-2 text-center font-mono">
                      {m.timeframe}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                {multiResults[0].result.strategyStats.map((strat, idx) => (
                  <tr key={strat.strategyId} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 font-sans font-semibold text-white whitespace-nowrap">
                      {strat.name}
                    </td>
                    {multiResults.map((m) => {
                      const cell = m.result.strategyStats[idx];
                      const grade = cell?.grade || "C";
                      return (
                        <td key={m.timeframe} className="py-2 text-center px-1.5">
                          <div
                            className={`inline-flex flex-col items-center px-2 py-1 rounded-lg border ${
                              GRADE_BADGE[grade] || GRADE_BADGE.C
                            }`}
                          >
                            <span className="font-bold">
                              {grade} · {cell.winRatePct}%
                            </span>
                            <span className="text-[10px] opacity-80">
                              {cell.trades}T ({cell.netPnlUsd >= 0 ? "+" : ""}${cell.netPnlUsd.toFixed(1)})
                            </span>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Focused Timeframe Equity Curve */}
          {focusedItem && (
            <div className="bg-[#07090E] border border-white/10 rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-200">
                  Equity Curve ({symbol} • {focusedItem.timeframe})
                </span>
                <span className="font-mono text-slate-400">
                  Max DD: <strong className="text-[#EF4444]">{focusedItem.result.maxDrawdownPct}%</strong> ·
                  Max Loss Streak: <strong className="text-amber-400">{focusedItem.result.longestLossStreak}</strong>
                </span>
              </div>
              {renderEquitySvg(focusedItem.result.equityCurve)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
