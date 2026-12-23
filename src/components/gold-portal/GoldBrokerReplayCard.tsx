"use client";

import React, { useState } from "react";
import { RefreshCw, GitCompare, AlertTriangle, CheckCircle2 } from "lucide-react";

interface ReplayData {
  success: boolean;
  brokerSource: string;
  candlesLoaded: number;
  windowStartIso: string;
  oldestCandleIso: string;
  newestCandleIso: string;
  configUsed: {
    enabledTimeframes: string[];
    enabledStrategies: string[];
    maxSlCap: number;
    cooldownMinutes: number;
    maxOpenPositions: number;
    feePerOz: number;
  };
  summary: {
    backtest: { closed: number; wins: number; losses: number; netPer01Lot: number };
    live: { closed: number; wins: number; losses: number; netActual: number; netPer01Lot: number };
  };
  replayTrades: Array<{
    entryTime: number;
    exitTime: number | null;
    strategy: string;
    side: "BUY" | "SELL";
    entryPrice: number;
    exitPrice: number | null;
    sl: number;
    tp: number;
    outcome: "WIN" | "LOSS" | "OPEN";
    pnlPer01Lot: number;
  }>;
  liveTrades: Array<{
    positionId: string | number;
    entryTime: number;
    exitTime: number;
    side: string;
    lots: number;
    entryPrice: number;
    exitPrice: number;
    netPnl: number;
    pnlPer01Lot: number;
    outcome: string;
  }>;
}

function fmtUtc(sec: number | null): string {
  if (!sec) return "OPEN";
  return new Date(sec * 1000).toISOString().slice(11, 19) + "Z";
}

export default function GoldBrokerReplayCard() {
  const [loading, setLoading] = useState(false);
  const [days, setDays] = useState<1 | 2>(1);
  const [data, setData] = useState<ReplayData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runReplay = async (d: 1 | 2) => {
    setDays(d);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/gold-portal/broker-replay?days=${d}&fee=0.13`, { cache: "no-store" });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || "Replay failed");
        setData(null);
      } else {
        setData(json);
      }
    } catch (e: any) {
      setError(e?.message || "Network error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mb-3 rounded-lg border border-cyan-500/30 bg-slate-900/80 p-3 text-xs text-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitCompare className="h-4 w-4 text-cyan-400" />
          <div>
            <div className="font-semibold text-slate-100">
              Broker-Exact Live vs. Backtest Replay
            </div>
            <div className="text-[11px] text-slate-400">
              Pulls real 1m candles directly from Axi MT5 / Exness (never Yahoo GC=F) & replays exact live rules.
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => runReplay(1)}
            className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 font-medium text-cyan-300 hover:bg-cyan-500/25"
          >
            {loading && days === 1 && <RefreshCw className="h-3 w-3 animate-spin" />}
            Replay Today (UTC)
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => runReplay(2)}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-medium text-slate-200 hover:bg-slate-700"
          >
            {loading && days === 2 && <RefreshCw className="h-3 w-3 animate-spin" />}
            Last 2 Days
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-2 flex items-center gap-2 rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-rose-300">
          <AlertTriangle className="h-3.5 w-3.5" />
          <span>{error}</span>
        </div>
      )}

      {data && (
        <div className="mt-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <CheckCircle2 className="h-3 w-3" />
              {data.brokerSource} ({data.candlesLoaded} 1m bars)
            </span>
            <span>TFs: {data.configUsed.enabledTimeframes.join(", ")}</span>
            <span>SL≤${data.configUsed.maxSlCap}</span>
            <span>CD: {data.configUsed.cooldownMinutes}m</span>
            <span>MO: {data.configUsed.maxOpenPositions}</span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-400">
                Broker-Exact Backtest (0.01 lot eq.)
              </div>
              <div className="text-sm font-semibold">
                {data.summary.backtest.closed} trades • {data.summary.backtest.wins}W / {data.summary.backtest.losses}L •{" "}
                <span className={data.summary.backtest.netPer01Lot >= 0 ? "text-emerald-400" : "text-rose-400"}>
                  {data.summary.backtest.netPer01Lot >= 0 ? "+" : ""}${data.summary.backtest.netPer01Lot.toFixed(2)}
                </span>
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-amber-400">
                Actual Live Broker Deals
              </div>
              <div className="text-sm font-semibold">
                {data.summary.live.closed} trades • {data.summary.live.wins}W / {data.summary.live.losses}L •{" "}
                <span className={data.summary.live.netPer01Lot >= 0 ? "text-emerald-400" : "text-rose-400"}>
                  {data.summary.live.netPer01Lot >= 0 ? "+" : ""}${data.summary.live.netPer01Lot.toFixed(2)}
                </span>
                <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                  (actual: {data.summary.live.netActual >= 0 ? "+" : ""}${data.summary.live.netActual.toFixed(2)})
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            <div className="overflow-x-auto rounded border border-slate-800 bg-slate-950/60">
              <table className="w-full text-[11px]">
                <thead className="bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-2 py-1 text-left">Time</th>
                    <th className="px-2 py-1 text-left">Strategy</th>
                    <th className="px-2 py-1 text-left">Side</th>
                    <th className="px-2 py-1 text-right">Entry→Exit</th>
                    <th className="px-2 py-1 text-right">0.01 PnL</th>
                  </tr>
                </thead>
                <tbody>
                  {data.replayTrades.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-2 py-3 text-center text-slate-500">
                        No backtest signals in window.
                      </td>
                    </tr>
                  ) : (
                    data.replayTrades.map((t, i) => (
                      <tr key={i} className="border-t border-slate-800/70">
                        <td className="px-2 py-1 font-mono text-slate-400">{fmtUtc(t.entryTime)}</td>
                        <td className="px-2 py-1 text-slate-300">{t.strategy}</td>
                        <td className={`px-2 py-1 font-semibold ${t.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>
                          {t.side}
                        </td>
                        <td className="px-2 py-1 text-right font-mono">
                          {t.entryPrice.toFixed(2)}→{t.exitPrice ? t.exitPrice.toFixed(2) : "OPEN"}
                        </td>
                        <td className={`px-2 py-1 text-right font-mono ${t.pnlPer01Lot >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {t.pnlPer01Lot >= 0 ? "+" : ""}${t.pnlPer01Lot.toFixed(2)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto rounded border border-slate-800 bg-slate-950/60">
              <table className="w-full text-[11px]">
                <thead className="bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-2 py-1 text-left">Time</th>
                    <th className="px-2 py-1 text-left">Side / Lots</th>
                    <th className="px-2 py-1 text-right">Entry→Exit</th>
                    <th className="px-2 py-1 text-right">0.01 Eq</th>
                    <th className="px-2 py-1 text-right">Actual</th>
                  </tr>
                </thead>
                <tbody>
                  {data.liveTrades.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-2 py-3 text-center text-slate-500">
                        No live broker deals in window.
                      </td>
                    </tr>
                  ) : (
                    data.liveTrades.map((t, i) => (
                      <tr key={i} className="border-t border-slate-800/70">
                        <td className="px-2 py-1 font-mono text-slate-400">{fmtUtc(t.entryTime)}</td>
                        <td className={`px-2 py-1 font-semibold ${t.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>
                          {t.side} {t.lots}
                        </td>
                        <td className="px-2 py-1 text-right font-mono">
                          {t.entryPrice.toFixed(2)}→{t.exitPrice.toFixed(2)}
                        </td>
                        <td className={`px-2 py-1 text-right font-mono ${t.pnlPer01Lot >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {t.pnlPer01Lot >= 0 ? "+" : ""}${t.pnlPer01Lot.toFixed(2)}
                        </td>
                        <td className={`px-2 py-1 text-right font-mono ${t.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {t.netPnl >= 0 ? "+" : ""}${t.netPnl.toFixed(2)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
