"use client";

import React, { useState } from "react";
import { Award, CheckCircle2, FlaskConical, Play, Sparkles } from "lucide-react";
import type { DerivMarketSymbol } from "@/lib/derivClient";
import { ALL_TIMEFRAMES, type BinaryTimeframe, type StrategyGrade } from "@/lib/binaryStrategy";
import type { BinaryBacktestResult, BacktestStrategyStat, WalkForwardStrategyRow } from "@/lib/binaryBacktester";
import { NumericInput } from "./NumericInput";

interface GradedStrategyStat extends BacktestStrategyStat {
  grade?: StrategyGrade;
}

interface MultiTfBacktestItem {
  timeframe: BinaryTimeframe;
  result: Omit<BinaryBacktestResult, "strategyStats"> & {
    strategyStats: GradedStrategyStat[];
  };
  walkForward?: {
    breakEvenWinRatePct: number;
    strategies: WalkForwardStrategyRow[];
  } | null;
}

interface BinaryBacktestLabProps {
  symbols: DerivMarketSymbol[];
  defaultSymbol: string;
  desk?: "deriv" | "pocket_option";
}

const GRADE_BADGE: Record<string, string> = {
  S: "bg-emerald-500/20 text-[#10B981] border-emerald-500/40",
  A: "bg-cyan-500/20 text-[#00F0FF] border-cyan-500/40",
  B: "bg-indigo-500/20 text-indigo-300 border-indigo-500/40",
  C: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  F: "bg-rose-500/15 text-[#EF4444] border-rose-500/30",
};

export function BinaryBacktestLab({ symbols, defaultSymbol, desk = "deriv" }: BinaryBacktestLabProps) {
  const deskQuery = desk === "pocket_option" ? "?desk=pocket_option" : "";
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
      const res = await fetch(`/api/binary/backtest${deskQuery}`, {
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
          { timeframe: data.result.timeframe, result: data.result, walkForward: data.walkForward },
        ];
        setMultiResults(items);
        if (items.length > 0) {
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
      const cfgRes = await fetch(
        desk === "pocket_option" ? "/api/binary/status?light=1&desk=pocket_option" : "/api/binary/status?light=1"
      );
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

      await fetch(`/api/binary/config${deskQuery}`, {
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
    const w = 720;
    const h = 150;
    const pts = curve
      .map((c, idx) => {
        const x = (idx / (curve.length - 1)) * w;
        const y = h - ((c.balance - minB) / span) * (h - 20) - 10;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");

    const isProfit = curve[curve.length - 1].balance >= curve[0].balance;
    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-36 overflow-visible">
        <defs>
          <linearGradient id="btEqGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={isProfit ? "#10B981" : "#EF4444"} stopOpacity="0.28" />
            <stop offset="100%" stopColor={isProfit ? "#10B981" : "#EF4444"} stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon
          fill="url(#btEqGrad)"
          points={`0,${h} ${pts} ${w},${h}`}
        />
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

  // Find overall #1 best (timeframe, strategy) across all tested timeframes
  let topWinner: { tf: BinaryTimeframe; stat: GradedStrategyStat } | null = null;
  for (const m of multiResults) {
    for (const s of m.result.strategyStats) {
      if (s.trades >= 3 && (!topWinner || s.winRatePct > topWinner.stat.winRatePct)) {
        topWinner = { tf: m.timeframe, stat: s };
      }
    }
  }

  const rankedStats = focusedItem
    ? [...focusedItem.result.strategyStats].sort((a, b) => b.winRatePct - a.winRatePct)
    : [];
  const wfByStrategy = new Map(
    (focusedItem?.walkForward?.strategies || []).map((r) => [r.strategyId, r])
  );

  return (
    <div className="space-y-5">
      {/* Clean Control Bar */}
      <form
        onSubmit={handleRun}
        className="bg-[#07090E] border border-cyan-500/20 rounded-2xl p-4 space-y-3"
      >
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Market</label>
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white font-mono"
            >
              {symbols.slice(0, 60).map((s) => (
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
            <label className="text-[11px] text-slate-400 block mb-1">Candles</label>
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
              />
              <NumericInput
                min={0.35}
                value={fixedStakeUsd}
                onChangeValue={setFixedStakeUsd}
                className="w-1/2 bg-[#0D111A] border border-white/15 rounded-xl px-2 py-2 text-xs text-white font-mono"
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
                Running...
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                Run Backtest
              </>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-white/5 text-xs text-slate-300">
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
                Mult:
                <NumericInput
                  min={1.1}
                  max={5}
                  value={martingaleMultiplier}
                  onChangeValue={setMartingaleMultiplier}
                  className="w-14 bg-[#0D111A] border border-white/15 rounded px-1.5 py-0.5 font-mono text-white"
                />
              </span>
              <span className="flex items-center gap-1.5">
                Steps:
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

      {multiResults.length > 0 && focusedItem && (
        <div className="space-y-4">
          {/* Top Winner Banner */}
          <div className="bg-gradient-to-r from-emerald-950/50 via-[#07090E] to-cyan-950/40 border border-emerald-500/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-[#10B981]">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11px] font-mono uppercase tracking-wider text-[#10B981]">
                  Top Performing Setup on {symbol}
                </div>
                <div className="text-sm font-bold text-white">
                  {topWinner
                    ? `${topWinner.tf} · ${topWinner.stat.name} — ${topWinner.stat.winRatePct}% Win Rate (${topWinner.stat.trades} Trades)`
                    : "Run completed across selected timeframes"}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={applyBestPerTimeframe}
              className="px-4 py-2 rounded-xl bg-[#10B981] hover:brightness-110 text-slate-950 text-xs font-bold shrink-0"
            >
              Apply Best Strategies Per Timeframe
            </button>
          </div>

          {appliedMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{appliedMsg}</span>
            </div>
          )}

          {/* Clean Timeframe Selector Pills */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {multiResults.map(({ timeframe: tf, result: r }) => {
              const active = focusedItem.timeframe === tf;
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setFocusedTf(tf)}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    active
                      ? "bg-[#00F0FF]/10 border-[#00F0FF]"
                      : "bg-[#07090E] border-white/10 hover:border-cyan-500/30"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm font-bold text-white">{tf}</span>
                    <span
                      className={`font-mono text-xs font-bold ${
                        r.netPnlUsd >= 0 ? "text-[#10B981]" : "text-[#EF4444]"
                      }`}
                    >
                      {r.netPnlUsd >= 0 ? "+" : ""}${r.netPnlUsd.toFixed(2)}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-slate-400 mt-1">
                    Win Rate: <strong className="text-[#00F0FF]">{r.winRatePct}%</strong> · {r.totalTrades}T
                  </div>
                </button>
              );
            })}
          </div>

          {/* Ranked Strategy Leaderboard + Equity Curve */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-[#07090E] border border-white/10 rounded-2xl p-4 overflow-x-auto">
              <div className="text-xs font-bold text-white mb-3 flex items-center gap-1.5">
                <Award className="w-4 h-4 text-[#00F0FF]" />
                Ranked Strategies on {symbol} ({focusedItem.timeframe})
              </div>
              <div className="text-xs font-bold text-white mb-3 flex items-center gap-1.5">
                <Award className="w-4 h-4 text-[#00F0FF]" />
                Ranked Strategies on {symbol} ({focusedItem.timeframe})
                {focusedItem?.walkForward && (
                  <span className="ml-2 font-normal text-slate-400">
                    OOS = out-of-sample (last 40%); break-even {focusedItem.walkForward.breakEvenWinRatePct}%
                  </span>
                )}
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-slate-400 border-b border-white/10">
                    <th className="pb-2">Strategy</th>
                    <th className="pb-2 text-center">Grade</th>
                    <th className="pb-2 text-right">Win Rate</th>
                    <th className="pb-2 text-right">W / L</th>
                    <th className="pb-2 text-right">Net PnL</th>
                    <th className="pb-2 text-center" title="Walk-forward out-of-sample verdict — the edge must survive data the strategy was never selected on">OOS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                  {rankedStats.map((s) => {
                    const grade = s.grade || "C";
                    const wf = wfByStrategy.get(s.strategyId);
                    return (
                      <tr key={s.strategyId} className={s.trades === 0 ? "opacity-40" : ""}>
                        <td className="py-2.5 font-sans font-semibold text-white">{s.name}</td>
                        <td className="py-2.5 text-center">
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                              GRADE_BADGE[grade] || GRADE_BADGE.C
                            }`}
                          >
                            {grade}
                          </span>
                        </td>
                        <td className="py-2.5 text-right font-bold text-[#00F0FF]">
                          {s.winRatePct}%
                        </td>
                        <td className="py-2.5 text-right text-slate-400">
                          {s.wins}W/{s.losses}L
                        </td>
                        <td
                          className={`py-2.5 text-right font-bold ${
                            s.netPnlUsd >= 0 ? "text-[#10B981]" : "text-[#EF4444]"
                          }`}
                        >
                          {s.netPnlUsd >= 0 ? "+" : ""}${s.netPnlUsd.toFixed(2)}
                        </td>
                        <td className="py-2.5 text-center">
                          {wf ? (
                            wf.verdict === "VALIDATED" ? (
                              <span
                                className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold"
                                title={`In-sample ${wf.isWinRatePct}% → out-of-sample ${wf.oosWinRatePct}% (${wf.oosTrades}T, EV ${wf.oosEvPerUnit}/unit)`}
                              >
                                ✓ {wf.oosWinRatePct}%
                              </span>
                            ) : wf.verdict === "OVERFIT" ? (
                              <span
                                className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-bold"
                                title={`In-sample ${wf.isWinRatePct}% → out-of-sample ${wf.oosWinRatePct}%: the edge did not survive new data`}
                              >
                                ✗ {wf.oosWinRatePct}%
                              </span>
                            ) : (
                              <span
                                className="px-1.5 py-0.5 rounded bg-slate-500/15 text-slate-300 border border-slate-500/30 text-[10px]"
                                title={`Only ${wf.oosTrades} out-of-sample trades — not enough to judge`}
                              >
                                · {wf.oosTrades}T
                              </span>
                            )
                          ) : (
                            <span className="text-slate-600 text-[10px]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="lg:col-span-5 bg-[#07090E] border border-white/10 rounded-2xl p-4 flex flex-col justify-between space-y-3">
              <div>
                <div className="text-xs font-bold text-white">
                  Equity Curve ({symbol} · {focusedItem.timeframe})
                </div>
                <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                  Start ${focusedItem.result.startingBalance} → End{" "}
                  <strong className="text-white">${focusedItem.result.endingBalance.toFixed(2)}</strong>
                </div>
              </div>
              {renderEquitySvg(focusedItem.result.equityCurve)}
              <div className="grid grid-cols-3 gap-2 text-center font-mono text-xs pt-2 border-t border-white/10">
                <div>
                  <div className="text-[10px] text-slate-400">Profit Factor</div>
                  <div className="font-bold text-white">{focusedItem.result.profitFactor}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Max Drawdown</div>
                  <div className="font-bold text-[#EF4444]">{focusedItem.result.maxDrawdownPct}%</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Loss Streak</div>
                  <div className="font-bold text-amber-400">{focusedItem.result.longestLossStreak}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
