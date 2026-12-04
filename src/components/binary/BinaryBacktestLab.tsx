"use client";

import React, { useState } from "react";
import { FlaskConical, Play } from "lucide-react";
import type { DerivMarketSymbol } from "@/lib/derivClient";
import { ALL_TIMEFRAMES, type BinaryTimeframe } from "@/lib/binaryStrategy";
import type { BinaryBacktestResult } from "@/lib/binaryBacktester";

interface BinaryBacktestLabProps {
  symbols: DerivMarketSymbol[];
  defaultSymbol: string;
}

export function BinaryBacktestLab({ symbols, defaultSymbol }: BinaryBacktestLabProps) {
  const [symbol, setSymbol] = useState(defaultSymbol || "R_100");
  const [timeframe, setTimeframe] = useState<BinaryTimeframe>("1m");
  const [candleCount, setCandleCount] = useState(1500);
  const [expiryCandles, setExpiryCandles] = useState(2);
  const [payoutPct, setPayoutPct] = useState(85);
  const [startingBalance, setStartingBalance] = useState(100);
  const [fixedStakeUsd, setFixedStakeUsd] = useState(1);
  const [martingaleEnabled, setMartingaleEnabled] = useState(false);
  const [martingaleMultiplier, setMartingaleMultiplier] = useState(2.1);
  const [martingaleMaxSteps, setMartingaleMaxSteps] = useState(3);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BinaryBacktestResult | null>(null);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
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
        setResult(data.result);
      }
    } catch {
      setError("Network error running backtest");
    } finally {
      setRunning(false);
    }
  };

  // Build SVG path for equity curve
  const renderEquitySvg = (curve: Array<{ time: number; balance: number }>) => {
    if (curve.length < 2) return null;
    const minB = Math.min(...curve.map((c) => c.balance));
    const maxB = Math.max(...curve.map((c) => c.balance));
    const span = Math.max(maxB - minB, 1);
    const w = 680;
    const h = 140;
    const pts = curve
      .map((c, idx) => {
        const x = (idx / (curve.length - 1)) * w;
        const y = h - ((c.balance - minB) / span) * (h - 16) - 8;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");

    const isProfit = curve[curve.length - 1].balance >= curve[0].balance;
    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-36 overflow-visible">
        <polyline
          fill="none"
          stroke={isProfit ? "#10B981" : "#EF4444"}
          strokeWidth="2.5"
          points={pts}
        />
      </svg>
    );
  };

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
          <label className="text-[11px] text-slate-400 block mb-1">Timeframe</label>
          <select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as BinaryTimeframe)}
            className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white font-mono"
          >
            {ALL_TIMEFRAMES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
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
          <input
            type="number"
            min={1}
            max={10}
            value={expiryCandles}
            onChange={(e) => setExpiryCandles(Number(e.target.value) || 2)}
            className="w-full bg-[#0D111A] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white font-mono"
          />
        </div>

        <div>
          <label className="text-[11px] text-slate-400 block mb-1">Payout % / Stake $</label>
          <div className="flex gap-1.5">
            <input
              type="number"
              min={50}
              max={100}
              value={payoutPct}
              onChange={(e) => setPayoutPct(Number(e.target.value) || 85)}
              className="w-1/2 bg-[#0D111A] border border-white/15 rounded-xl px-2 py-2 text-xs text-white font-mono"
              title="Payout %"
            />
            <input
              type="number"
              min={0.35}
              step={0.5}
              value={fixedStakeUsd}
              onChange={(e) => setFixedStakeUsd(Number(e.target.value) || 1)}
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
              Simulating...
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
                <input
                  type="number"
                  step={0.1}
                  min={1.1}
                  max={5}
                  value={martingaleMultiplier}
                  onChange={(e) => setMartingaleMultiplier(Number(e.target.value) || 2.1)}
                  className="w-14 bg-[#0D111A] border border-white/15 rounded px-1.5 py-0.5 font-mono text-white"
                />
              </span>
              <span className="flex items-center gap-1.5">
                Max Steps:
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={martingaleMaxSteps}
                  onChange={(e) => setMartingaleMaxSteps(Number(e.target.value) || 3)}
                  className="w-12 bg-[#0D111A] border border-white/15 rounded px-1.5 py-0.5 font-mono text-white"
                />
              </span>
            </>
          )}
          <span className="flex items-center gap-1.5 ml-auto">
            Start Bankroll $:
            <input
              type="number"
              min={10}
              value={startingBalance}
              onChange={(e) => setStartingBalance(Number(e.target.value) || 100)}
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

      {result && (
        <div className="space-y-4">
          {/* Summary KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-[#07090E] border border-white/10 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 uppercase">Ending Balance</div>
              <div className="text-lg font-mono font-bold text-white">
                ${result.endingBalance.toFixed(2)}
              </div>
              <div
                className={`text-[11px] font-mono ${
                  result.netPnlUsd >= 0 ? "text-[#10B981]" : "text-[#EF4444]"
                }`}
              >
                {result.netPnlUsd >= 0 ? "+" : ""}${result.netPnlUsd.toFixed(2)} ({result.returnPct}%)
              </div>
            </div>
            <div className="bg-[#07090E] border border-white/10 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 uppercase">Win Rate</div>
              <div className="text-lg font-mono font-bold text-[#00F0FF]">
                {result.winRatePct}%
              </div>
              <div className="text-[11px] text-slate-400 font-mono">
                {result.wins}W / {result.losses}L ({result.totalTrades} total)
              </div>
            </div>
            <div className="bg-[#07090E] border border-white/10 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 uppercase">Profit Factor</div>
              <div className="text-lg font-mono font-bold text-white">
                {result.profitFactor.toFixed(2)}
              </div>
              <div className="text-[11px] text-slate-400">{result.candleCount} candles</div>
            </div>
            <div className="bg-[#07090E] border border-white/10 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 uppercase">Max Drawdown</div>
              <div className="text-lg font-mono font-bold text-[#EF4444]">
                {result.maxDrawdownPct}%
              </div>
              <div className="text-[11px] text-slate-400">Peak-to-trough</div>
            </div>
            <div className="bg-[#07090E] border border-white/10 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 uppercase">Longest Loss Streak</div>
              <div className="text-lg font-mono font-bold text-amber-400">
                {result.longestLossStreak}
              </div>
              <div className="text-[11px] text-slate-400">Consecutive losses</div>
            </div>
          </div>

          {/* Equity Curve */}
          <div className="bg-[#07090E] border border-cyan-500/15 rounded-2xl p-4">
            <div className="text-xs font-bold text-slate-300 mb-2">
              Simulated Equity Curve ({result.symbol} • {result.timeframe})
            </div>
            {renderEquitySvg(result.equityCurve)}
          </div>

          {/* Strategy Breakdown Table */}
          <div className="overflow-x-auto bg-[#07090E] border border-white/10 rounded-2xl p-4">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-white/10">
                  <th className="pb-2">Strategy</th>
                  <th className="pb-2 text-right">Trades</th>
                  <th className="pb-2 text-right">Win Rate %</th>
                  <th className="pb-2 text-right">Profit Factor</th>
                  <th className="pb-2 text-right">Max Loss Streak</th>
                  <th className="pb-2 text-right">Net PnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                {result.strategyStats.map((s) => (
                  <tr key={s.strategyId}>
                    <td className="py-2.5 font-sans font-semibold text-white">{s.name}</td>
                    <td className="py-2.5 text-right text-slate-300">{s.trades}</td>
                    <td
                      className={`py-2.5 text-right font-bold ${
                        s.winRatePct >= 56 ? "text-[#10B981]" : "text-slate-300"
                      }`}
                    >
                      {s.winRatePct}%
                    </td>
                    <td className="py-2.5 text-right text-slate-300">{s.profitFactor}</td>
                    <td className="py-2.5 text-right text-amber-400">{s.longestLossStreak}</td>
                    <td
                      className={`py-2.5 text-right font-bold ${
                        s.netPnlUsd >= 0 ? "text-[#10B981]" : "text-[#EF4444]"
                      }`}
                    >
                      {s.netPnlUsd >= 0 ? "+" : ""}${s.netPnlUsd.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
