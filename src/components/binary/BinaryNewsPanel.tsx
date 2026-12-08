"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Filter,
  Loader2,
  Newspaper,
  RefreshCw,
} from "lucide-react";

type NewsImpact = "VERY_HIGH" | "HIGH" | "MEDIUM" | "LOW";

interface NewsEvent {
  id: string;
  title: string;
  country: string;
  impact: NewsImpact;
  timestampMs: number;
  forecast: string;
  previous: string;
  minutesUntil: number;
}

interface BlockedSymbol {
  symbol: string;
  impact: string;
  title: string;
  country: string;
  windowMins: number;
  reason: string;
}

interface NewsFeed {
  success: boolean;
  events: NewsEvent[];
  calendarError: string | null;
  blackoutEnabled: boolean;
  restrictions: { highMins: number; mediumMins: number; forexSymbolsOnly: boolean; enabled: boolean };
  symbols: string[];
  blocked: BlockedSymbol[];
  updatedAt: number;
  error?: string;
}

const IMPACT_STYLE: Record<NewsImpact, { label: string; cls: string; dot: string }> = {
  VERY_HIGH: {
    label: "Very High",
    cls: "bg-rose-500/15 border-rose-500/40 text-rose-300",
    dot: "bg-rose-400",
  },
  HIGH: {
    label: "High",
    cls: "bg-amber-500/15 border-amber-500/40 text-amber-300",
    dot: "bg-amber-400",
  },
  MEDIUM: {
    label: "Medium",
    cls: "bg-sky-500/15 border-sky-500/30 text-sky-300",
    dot: "bg-sky-400",
  },
  LOW: {
    label: "Low",
    cls: "bg-slate-500/10 border-white/10 text-slate-400",
    dot: "bg-slate-500",
  },
};

function formatEventTime(ms: number): string {
  return new Date(ms).toLocaleString([], {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function countdown(mins: number): string {
  if (mins < 0) return `${Math.abs(mins)}m ago`;
  if (mins < 60) return `in ${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 24) return m > 0 ? `in ${h}h ${m}m` : `in ${h}h`;
  return `in ${Math.floor(h / 24)}d ${h % 24}h`;
}

export function BinaryNewsPanel() {
  const [feed, setFeed] = useState<NewsFeed | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [highOnly, setHighOnly] = useState(false);
  const [updatedLabel, setUpdatedLabel] = useState<string>("");

  const load = useCallback(async (spinner: boolean) => {
    if (spinner) setLoading(true);
    try {
      const res = await fetch("/api/binary/news", { cache: "no-store" });
      const data: NewsFeed = await res.json();
      if (!data.success) throw new Error(data.error || "Could not load the economic calendar");
      setFeed(data);
      setError(data.calendarError ? `Calendar feed issue: ${data.calendarError}` : null);
      setUpdatedLabel(new Date(data.updatedAt).toLocaleTimeString());
    } catch (err: any) {
      setError(err?.message || "Could not load the economic calendar");
    } finally {
      if (spinner) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
    const timer = setInterval(() => void load(false), 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [load]);

  const events = useMemo(() => {
    const list = feed?.events || [];
    const filtered = highOnly
      ? list.filter((e) => e.impact === "VERY_HIGH" || e.impact === "HIGH")
      : list;
    return [...filtered].sort((a, b) => {
      const aPast = a.minutesUntil < -5 ? 1 : 0;
      const bPast = b.minutesUntil < -5 ? 1 : 0;
      if (aPast !== bPast) return aPast - bPast;
      return a.timestampMs - b.timestampMs;
    });
  }, [feed?.events, highOnly]);

  const nextHigh = useMemo(() => {
    return (feed?.events || []).find(
      (e) => (e.impact === "VERY_HIGH" || e.impact === "HIGH") && e.minutesUntil >= 0
    );
  }, [feed?.events]);

  const blocked = feed?.blocked || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-[rgba(56,189,248,0.14)] bg-[#0D111A] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/10 p-2 text-[#00F0FF]">
            <Newspaper className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">Economic News &amp; Blackout Radar</h3>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Live weekly calendar plus the exact blackout windows your bot is applying right now.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-[10px] text-slate-500">
            {updatedLabel ? `Updated ${updatedLabel}` : "\u00a0"}
          </span>
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#07090E] px-3 py-1.5 text-[11px] font-bold text-slate-300 transition-colors hover:border-cyan-500/40 hover:text-white disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Refresh
          </button>
        </div>
      </div>

      {feed && !feed.blackoutEnabled && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-slate-500/25 bg-slate-500/[0.07] px-4 py-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
          <div className="text-[12px] text-slate-300">
            <span className="font-bold text-slate-200">News blackout is OFF.</span> The bot ignores
            every release below and keeps trading through high-impact prints. Turn it on in Risk
            &amp; Settings if you want the pause.
          </div>
        </div>
      )}

      {blocked.length > 0 && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] p-4">
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5" />
            {blocked.length} market{blocked.length === 1 ? "" : "s"} paused for news
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {blocked.map((b) => (
              <span
                key={b.symbol}
                title={b.reason}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-[#07090E] px-2 py-1 font-mono text-[11px] text-amber-200"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                {b.symbol}
                <span className="text-slate-500">·</span>
                <span className="text-slate-400">±{b.windowMins}m</span>
              </span>
            ))}
          </div>
          <div className="mt-2 text-[11px] text-slate-400">{blocked[0].reason}</div>
        </div>
      )}

      {feed && blocked.length === 0 && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] px-4 py-3 text-[12px] text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          No blackout active — every configured market is tradable on the news filter.
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-[#0D111A] p-4">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Next high impact</div>
          <div className="mt-1 truncate text-sm font-bold text-white">
            {nextHigh ? nextHigh.title : "None in the feed"}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-400">
            {nextHigh ? countdown(nextHigh.minutesUntil) : "—"}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0D111A] p-4">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Blackout windows</div>
          <div className="mt-1 font-mono text-sm font-bold text-white">
            High ±{feed?.restrictions.highMins ?? 15}m · Med ±{feed?.restrictions.mediumMins ?? 10}m
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {feed?.restrictions.forexSymbolsOnly
              ? "Forex & metals only — synthetics keep trading"
              : "Applies to every market"}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0D111A] p-4">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Markets watched</div>
          <div className="mt-1 font-mono text-sm font-bold text-white">
            {feed?.symbols.length ?? 0}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-slate-400">
            {(feed?.symbols || []).slice(0, 6).join(", ") || "No markets configured"}
            {(feed?.symbols.length || 0) > 6 ? " …" : ""}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-[rgba(56,189,248,0.14)] bg-[#0D111A]">
        <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
          <div className="flex items-center gap-2 text-[12px] font-bold text-white">
            <CalendarClock className="h-3.5 w-3.5 text-[#00F0FF]" />
            Calendar · next 7 days
          </div>
          <button
            type="button"
            onClick={() => setHighOnly((v) => !v)}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
              highOnly
                ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                : "border-white/10 bg-[#07090E] text-slate-400 hover:text-white"
            }`}
          >
            <Filter className="h-3 w-3" />
            High impact only
          </button>
        </div>

        {loading && !feed ? (
          <div className="flex items-center gap-2 px-4 py-8 text-[12px] text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading the weekly calendar…
          </div>
        ) : events.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12px] text-slate-500">
            No releases match this filter in the next 7 days.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="px-4 py-2.5">When</th>
                  <th className="px-2 py-2.5">Impact</th>
                  <th className="px-2 py-2.5">Cur</th>
                  <th className="px-2 py-2.5">Event</th>
                  <th className="px-2 py-2.5">Forecast</th>
                  <th className="px-4 py-2.5">Previous</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {events.map((e) => {
                  const style = IMPACT_STYLE[e.impact] || IMPACT_STYLE.LOW;
                  const past = e.minutesUntil < -5;
                  const imminent = e.minutesUntil >= -5 && e.minutesUntil <= 30;
                  return (
                    <tr
                      key={e.id}
                      className={`transition-colors hover:bg-white/[0.02] ${past ? "opacity-45" : ""}`}
                    >
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-300">
                        <div>{formatEventTime(e.timestampMs)}</div>
                        <div
                          className={`text-[10px] ${
                            imminent ? "font-bold text-amber-300" : "text-slate-500"
                          }`}
                        >
                          {countdown(e.minutesUntil)}
                        </div>
                      </td>
                      <td className="px-2 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold ${style.cls}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                          {style.label}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 font-mono text-[11px] text-slate-400">
                        {e.country}
                      </td>
                      <td className="px-2 py-2.5 text-slate-200">{e.title}</td>
                      <td className="px-2 py-2.5 font-mono text-[11px] text-slate-400">
                        {e.forecast || "-"}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">
                        {e.previous || "-"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="px-1 text-[10px] text-slate-500">
        Times are shown in your device timezone. Source: ForexFactory weekly calendar. Impact rank{" "}
        {`Very High → Low`} uses the same classifier as the trading engine.
      </p>
    </div>
  );
}
