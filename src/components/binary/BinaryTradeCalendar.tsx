"use client";

import React, { useMemo, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import type { BinaryClosedTrade } from "@/lib/binaryDemoMath";

interface BinaryTradeCalendarProps {
  trades: BinaryClosedTrade[];
}

interface DayBucket {
  key: string;
  day: number;
  net: number;
  wins: number;
  losses: number;
  ties: number;
  trades: BinaryClosedTrade[];
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function dayKeyFromMs(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function money(n: number, withSign = true): string {
  const sign = n < 0 ? "-" : withSign ? "+" : "";
  return `${sign}$${Math.abs(n).toFixed(2)}`;
}

export function BinaryTradeCalendar({ trades }: BinaryTradeCalendarProps) {
  const today = new Date();
  const [cursor, setCursor] = useState({ y: today.getFullYear(), m: today.getMonth() });
  const [selected, setSelected] = useState<string | null>(null);

  const buckets = useMemo(() => {
    const map = new Map<string, DayBucket>();
    for (const t of trades) {
      if (!Number.isFinite(t.settledTime)) continue;
      const key = dayKeyFromMs(t.settledTime);
      const d = new Date(t.settledTime);
      if (d.getFullYear() !== cursor.y || d.getMonth() !== cursor.m) continue;
      const existing =
        map.get(key) ||
        ({
          key,
          day: d.getDate(),
          net: 0,
          wins: 0,
          losses: 0,
          ties: 0,
          trades: [],
        } as DayBucket);
      existing.net += Number(t.netPnlUsd) || 0;
      if (t.result === "WIN") existing.wins += 1;
      else if (t.result === "LOSS") existing.losses += 1;
      else existing.ties += 1;
      existing.trades.push(t);
      map.set(key, existing);
    }
    return map;
  }, [trades, cursor.y, cursor.m]);

  const monthTrades = useMemo(
    () => Array.from(buckets.values()).flatMap((b) => b.trades),
    [buckets]
  );

  const stats = useMemo(() => {
    let profit = 0;
    let loss = 0;
    let wins = 0;
    let losses = 0;
    const all = Array.from(buckets.values());
    for (const b of all) {
      if (b.net > 0) profit += b.net;
      if (b.net < 0) loss += Math.abs(b.net);
      wins += b.wins;
      losses += b.losses;
    }
    const best: DayBucket | null = all.length
      ? all.reduce((a, b) => (b.net > a.net ? b : a))
      : null;
    const worst: DayBucket | null = all.length
      ? all.reduce((a, b) => (b.net < a.net ? b : a))
      : null;
    const settled = wins + losses;
    return {
      profit,
      loss,
      net: profit - loss,
      wins,
      losses,
      winRate: settled > 0 ? (wins / settled) * 100 : 0,
      tradingDays: buckets.size,
      best,
      worst,
    };
  }, [buckets]);

  const firstWeekday = (() => {
    const jsDay = new Date(cursor.y, cursor.m, 1).getDay(); // 0 = Sunday
    return (jsDay + 6) % 7; // shift so Monday = 0
  })();
  const daysInMonth = new Date(cursor.y, cursor.m + 1, 0).getDate();
  const todayKey = dayKeyFromMs(Date.now());
  const atCurrentMonth =
    cursor.y === today.getFullYear() && cursor.m === today.getMonth();

  const selectedBucket = selected ? buckets.get(selected) : undefined;
  const selectedTrades = useMemo(
    () =>
      (selectedBucket?.trades || [])
        .slice()
        .sort((a, b) => a.settledTime - b.settledTime),
    [selectedBucket]
  );

  const shift = (delta: number) =>
    setCursor((prev) => {
      const d = new Date(prev.y, prev.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  const cells: Array<{ key: string; day: number } | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => ({
      key: `${cursor.y}-${String(cursor.m + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`,
      day: i + 1,
    })),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] p-4">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-emerald-300">
            <TrendingUp className="h-3 w-3" /> Total Profit
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#10B981]">
            {money(stats.profit)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {stats.wins} winning day-trades
          </div>
        </div>
        <div className="rounded-2xl border border-rose-500/25 bg-rose-500/[0.06] p-4">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-rose-300">
            <TrendingDown className="h-3 w-3" /> Total Loss
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-[#EF4444]">
            -${stats.loss.toFixed(2)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {stats.losses} losing day-trades
          </div>
        </div>
        <div className="rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.06] p-4">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-cyan-300">
            <Wallet className="h-3 w-3" /> Net PnL
          </div>
          <div
            className={`mt-1 font-mono text-xl font-bold tabular-nums ${
              stats.net >= 0 ? "text-[#10B981]" : "text-[#EF4444]"
            }`}
          >
            {money(stats.net)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {monthTrades.length} contracts settled
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0D111A] p-4">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Month quality</div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-white">
            {stats.winRate.toFixed(0)}%
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {stats.tradingDays} active day{stats.tradingDays === 1 ? "" : "s"} · best{" "}
            {stats.best ? money(stats.best.net) : "—"}
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-[rgba(56,189,248,0.14)] bg-[#0D111A]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 px-4 py-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-[#00F0FF]" />
            <span className="text-sm font-bold text-white">
              {MONTHS[cursor.m]} {cursor.y}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shift(-1)}
              className="rounded-lg border border-white/10 bg-[#07090E] p-1.5 text-slate-300 transition-colors hover:border-cyan-500/40 hover:text-white"
              aria-label="Previous month"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setCursor({ y: today.getFullYear(), m: today.getMonth() });
                setSelected(null);
              }}
              className="rounded-lg border border-white/10 bg-[#07090E] px-2.5 py-1 text-[11px] font-bold text-slate-300 transition-colors hover:border-cyan-500/40 hover:text-white"
            >
              This month
            </button>
            <button
              type="button"
              onClick={() => shift(1)}
              disabled={atCurrentMonth}
              className="rounded-lg border border-white/10 bg-[#07090E] p-1.5 text-slate-300 transition-colors hover:border-cyan-500/40 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
              aria-label="Next month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="px-2 pb-3 pt-2 sm:px-4">
          <div className="grid grid-cols-7 gap-1.5">
            {WEEKDAYS.map((w) => (
              <div
                key={w}
                className="pb-1 text-center text-[10px] font-bold uppercase tracking-wider text-slate-500"
              >
                {w}
              </div>
            ))}
            {cells.map((cell, idx) => {
              if (!cell) return <div key={`empty-${idx}`} className="h-16 sm:h-20" />;
              const bucket = buckets.get(cell.key);
              const isToday = cell.key === todayKey;
              const isSelected = selected === cell.key;
              const net = bucket?.net || 0;
              const tone =
                bucket && net > 0
                  ? "border-emerald-500/30 bg-emerald-500/[0.08] hover:border-emerald-400/60"
                  : bucket && net < 0
                  ? "border-rose-500/30 bg-rose-500/[0.08] hover:border-rose-400/60"
                  : bucket
                  ? "border-white/15 bg-white/[0.03] hover:border-white/30"
                  : "border-white/5 bg-[#07090E] hover:border-white/15";
              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => setSelected(isSelected ? null : cell.key)}
                  className={`flex h-16 flex-col items-start justify-between rounded-xl border p-1.5 text-left transition-colors sm:h-20 sm:p-2 ${tone} ${
                    isSelected ? "ring-1 ring-[#00F0FF]" : ""
                  }`}
                >
                  <span
                    className={`font-mono text-[11px] font-bold ${
                      isToday
                        ? "rounded bg-[#00F0FF]/20 px-1 text-[#00F0FF]"
                        : bucket
                        ? "text-white"
                        : "text-slate-500"
                    }`}
                  >
                    {cell.day}
                  </span>
                  {bucket ? (
                    <span className="w-full">
                      <span
                        className={`block truncate font-mono text-[11px] font-bold tabular-nums sm:text-[12px] ${
                          net > 0
                            ? "text-[#10B981]"
                            : net < 0
                            ? "text-[#EF4444]"
                            : "text-slate-300"
                        }`}
                      >
                        {money(net)}
                      </span>
                      <span className="mt-0.5 block truncate text-[9px] text-slate-500">
                        {bucket.trades.length}t · {bucket.wins}W/{bucket.losses}L
                      </span>
                    </span>
                  ) : (
                    <span className="text-[9px] text-slate-600">—</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {selectedBucket ? (
        <div className="overflow-hidden rounded-2xl border border-[rgba(56,189,248,0.14)] bg-[#0D111A]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 px-4 py-3">
            <div className="text-[12px] font-bold text-white">
              {new Date(selectedBucket.trades[0].settledTime).toLocaleDateString([], {
                weekday: "long",
                day: "2-digit",
                month: "short",
                year: "numeric",
              })}
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px]">
              <span className="text-slate-400">{selectedBucket.trades.length} trades</span>
              <span className="text-[#10B981]">{selectedBucket.wins}W</span>
              <span className="text-[#EF4444]">{selectedBucket.losses}L</span>
              <span
                className={`font-bold ${
                  selectedBucket.net >= 0 ? "text-[#10B981]" : "text-[#EF4444]"
                }`}
              >
                {money(selectedBucket.net)}
              </span>
            </div>
          </div>
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#0D111A]">
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="px-4 py-2">Time</th>
                  <th className="px-2 py-2">Symbol</th>
                  <th className="px-2 py-2">Side</th>
                  <th className="px-2 py-2">Stake</th>
                  <th className="px-4 py-2 text-right">PnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                {selectedTrades.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2 text-slate-400">
                      {new Date(t.settledTime).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="px-2 py-2 font-bold text-white">{t.symbol}</td>
                    <td className="px-2 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          t.direction === "CALL"
                            ? "bg-emerald-500/20 text-[#10B981]"
                            : "bg-rose-500/20 text-[#EF4444]"
                        }`}
                      >
                        {t.direction}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-slate-300">${(t.stakeUsd || 0).toFixed(2)}</td>
                    <td
                      className={`px-4 py-2 text-right font-bold ${
                        t.netPnlUsd >= 0 ? "text-[#10B981]" : "text-[#EF4444]"
                      }`}
                    >
                      {money(t.netPnlUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-white/5 bg-[#0D111A] px-4 py-6 text-center text-[11px] text-slate-500">
          Tap any day with a result to see the contracts that were settled in it.
        </div>
      )}
    </div>
  );
}
