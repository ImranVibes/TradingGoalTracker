"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Trash2,
} from "lucide-react";

type PeriodMode = "daily" | "weekly" | "monthly" | "custom";

function formatUsd(amount: number): string {
  return `$ ${Math.abs(Number(amount) || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function GoldTelegramTab() {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [config, setConfig] = useState<any>({
    channelId: "-1005820529343",
    autoSignalsEnabled: true,
    autoUpdatesEnabled: true,
    multiTimeframeScan: true,
    allowBuy: true,
    allowSell: true,
    entryZoneDistance: 0.5,
    slMethod: "ATR_STRUCTURE",
    slAtrMultiplier: 1.35,
    fixedSlPips: 40,
    tpTargetsCount: 3,
    tp1Rr: 1.0,
    tp2Rr: 1.8,
    tp3Rr: 2.5,
    maxSignalsPerDay: 12,
    minMinutesBetweenSignals: 15,
    allowDuringHighImpactNews: false,
    allowedMarketConditions: ["ALL"],
    signalExpiryMinutes: 60,
    invalidationDistanceUsd: 8.0,
    pipSize: 0.1,
    trailingEnabled: true,
    trailingStartPips: 25,
    trailingDistancePips: 15,
    trailingNotifyEnabled: true,
    breakevenEnabled: true,
    breakevenTriggerPips: 15,
    profitLockEnabled: true,
    profitLockTriggerPips: 35,
    profitLockOffsetPips: 12,
    dailyReportEnabled: true,
    weeklyReportEnabled: true,
    monthlyReportEnabled: true,
    initialBalanceUsd: 1000,
    sizingMode: "RISK_PCT",
    riskPctPerSignal: 1.0,
    fixedLotSize: 0.01,
    showBalanceInCloseUpdates: true,
    showBalanceInReports: true,
    sendChartOnEntry: true,
    sendChartOnClose: true,
    partialTpAccountingEnabled: false,
    autoPinActiveSignal: false,
    matchLivePanelEnabled: false,
    headsUpAlertsEnabled: true,
    milestoneAlertsEnabled: false,
    autoWrapCardEnabled: false,
    tradingStyle: "INTRADAY",
  });
  const [accountGrowth, setAccountGrowth] = useState<any>({
    initialBalanceUsd: 1000,
    currentBalanceUsd: 1000,
    peakBalanceUsd: 1000,
    totalNetUsd: 0,
    totalGrowthPct: 0,
    lastMilestonePct: 0,
  });

  const [activeSignals, setActiveSignals] = useState<any[]>([]);
  const [completedSignals, setCompletedSignals] = useState<any[]>([]);
  const [failedDeliveries, setFailedDeliveries] = useState<any[]>([]);
  const [dailyPublishedCount, setDailyPublishedCount] = useState(0);

  const [period, setPeriod] = useState<PeriodMode>("daily");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [stats, setStats] = useState<any>(null);
  const [formattedReport, setFormattedReport] = useState("");

  const [customMessage, setCustomMessage] = useState("");
  const [showPreview, setShowPreview] = useState(true);
  const [connStatus, setConnStatus] = useState<any>(null);

  const loadData = useCallback(
    async (p = period, f = fromDate, t = toDate, isPoll = false) => {
      try {
        const qs = new URLSearchParams({ period: p });
        if (p === "custom") {
          if (f) qs.set("from", f);
          if (t) qs.set("to", t);
        }
        const res = await fetch(`/api/gold-portal/telegram-signals?${qs.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (res.ok && data?.success) {
          setConfig((prev: any) => (prev ? prev : data.config));
          setActiveSignals(data.activeSignals || []);
          setCompletedSignals(data.completedSignals || []);
          setFailedDeliveries(data.failedDeliveries || []);
          setDailyPublishedCount(data.dailyPublishedCount || 0);
          if (data.accountGrowth) setAccountGrowth(data.accountGrowth);
          setStats(data.stats || null);
          setFormattedReport(data.formattedReport || "");
        } else if (!isPoll) {
          setNotice({ ok: false, text: data?.error || `Failed to load Telegram signals (HTTP ${res.status})` });
        }
      } catch (err: any) {
        if (!isPoll) {
          setNotice({ ok: false, text: err?.message || "Failed to load Telegram signals" });
        }
      } finally {
        setLoading(false);
      }
    },
    [period, fromDate, toDate]
  );

  useEffect(() => {
    void loadData(period, fromDate, toDate, false);
    const id = setInterval(() => void loadData(period, fromDate, toDate, true), 15000);
    return () => clearInterval(id);
  }, [loadData, period, fromDate, toDate]);

  const callAction = async (action: string, payload: Record<string, any> = {}) => {
    setBusy(action);
    setNotice(null);
    try {
      const res = await fetch("/api/gold-portal/telegram-signals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await res.json();
      if (action === "test_connection") {
        setConnStatus(data);
      }
      if (data?.success) {
        if (data.config) setConfig(data.config);
        setNotice({
          ok: true,
          text:
            action === "save_config"
              ? "Telegram signal settings saved."
              : action === "test_connection"
                ? `Connected to ${data.chatTitle || config.channelId} (${data.botStatus})`
                : action === "send_test"
                  ? "Test message sent to Telegram channel."
                  : action === "send_custom"
                    ? "Custom message sent to Telegram channel."
                    : action === "send_report"
                      ? "Performance report published to Telegram."
                      : action === "retry_failed"
                        ? "Failed message delivered successfully."
                        : action === "reset_balance"
                          ? "Signal virtual balance updated & reset."
                          : "Action completed.",
        });
        if (action === "send_custom") setCustomMessage("");
        await loadData();
      } else {
        setNotice({ ok: false, text: data?.error || "Telegram request failed" });
        await loadData();
      }
    } catch (err: any) {
      setNotice({ ok: false, text: err?.message || "Request error" });
    } finally {
      setBusy(null);
    }
  };

  const copyText = async (txt: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      setNotice({ ok: true, text: "Copied to clipboard." });
    } catch {
      setNotice({ ok: false, text: "Failed to copy." });
    }
  };

  if (loading) {
    return <div className="py-8 text-center text-xs text-slate-400">Loading Telegram Signal Hub...</div>;
  }

  return (
    <div className="space-y-4 text-xs">
      {notice && (
        <div
          className={`px-3 py-2 rounded-lg border flex items-center justify-between ${
            notice.ok
              ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-200"
              : "bg-rose-500/10 border-rose-500/35 text-rose-200"
          }`}
        >
          <span>{notice.text}</span>
          <button onClick={() => setNotice(null)} className="text-slate-400 hover:text-white ml-2">
            ✕
          </button>
        </div>
      )}

      {/* 1. CHANNEL CONFIG & CONNECTION */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-slate-100">
              <Settings className="w-4 h-4 text-amber-400" />
              <span>Telegram Channel Configuration</span>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              Today: {dailyPublishedCount}/{config.maxSignalsPerDay} signals
            </span>
          </div>

          <div className="flex flex-wrap gap-2 items-end">
            <div className="flex-1 min-w-[180px]">
              <label className="block text-[11px] text-slate-400 mb-1">Channel ID</label>
              <input
                type="text"
                value={config.channelId}
                onChange={(e) => setConfig({ ...config, channelId: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 font-mono"
              />
            </div>
            <button
              disabled={busy !== null}
              onClick={() => callAction("save_config", { config })}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold disabled:opacity-50"
            >
              {busy === "save_config" ? "Saving..." : "Save Config"}
            </button>
            <button
              disabled={busy !== null}
              onClick={() => callAction("test_connection", { channelId: config.channelId })}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-50"
            >
              {busy === "test_connection" ? "Checking..." : "Test Connection"}
            </button>
            <button
              disabled={busy !== null}
              onClick={() => callAction("send_test", { channelId: config.channelId })}
              className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/40 disabled:opacity-50"
            >
              {busy === "send_test" ? "Sending..." : "Send Test"}
            </button>
          </div>

          {connStatus && (
            <div className="text-[11px] flex items-center gap-1.5 text-slate-300">
              <ShieldCheck className={`w-3.5 h-3.5 ${connStatus.ok ? "text-emerald-400" : "text-rose-400"}`} />
              <span>
                {connStatus.ok
                  ? `Verified: ${connStatus.chatTitle} • Bot is ${connStatus.botStatus} (Can post)`
                  : `Permission Error: ${connStatus.error}`}
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
            {[
              ["autoSignalsEnabled", "Auto Signal Publishing"],
              ["autoUpdatesEnabled", "Auto Signal Updates"],
              ["multiTimeframeScan", "Scan 5m + 15m (Multi-TF)"],
              ["allowBuy", "Allow BUY Signals"],
              ["allowSell", "Allow SELL Signals"],
              ["allowDuringHighImpactNews", "Allow During High News"],
              ["dailyReportEnabled", "Auto Daily Report"],
              ["weeklyReportEnabled", "Auto Weekly Report"],
              ["monthlyReportEnabled", "Auto Monthly Report"],
            ].map(([key, label]) => (
              <label
                key={key}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={Boolean(config[key])}
                  onChange={(e) => setConfig({ ...config, [key]: e.target.checked })}
                  className="accent-amber-500"
                />
                <span className="text-[11px] text-slate-200">{label}</span>
              </label>
            ))}
          </div>
        </div>

        {/* 2. SIGNAL PARAMETERS & VIRTUAL TRAILING STOP */}
        <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-100">
              Signal Rules & Virtual Trailing Stop (Independent of Account)
            </span>
            <div className="flex items-center gap-2">
              <select
                value={config.tradingStyle || "INTRADAY"}
                onChange={(e) => setConfig({ ...config, tradingStyle: e.target.value })}
                className="px-2 py-1 rounded-md bg-slate-950 border border-slate-700 text-amber-300 text-[11px] font-semibold"
              >
                <option value="INTRADAY">Style: Intraday</option>
                <option value="SCALPING">Style: Scalping</option>
                <option value="BOTH">Style: Both</option>
              </select>
              <button
                disabled={busy !== null}
                onClick={() => callAction("save_config", { config })}
                className="px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-[11px]"
              >
                Save All Rules
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label className="block text-[10px] text-slate-400">Entry Zone ($)</label>
              <input
                type="number"
                step="0.1"
                value={config.entryZoneDistance}
                onChange={(e) => setConfig({ ...config, entryZoneDistance: Number(e.target.value) })}
                className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100 font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400">SL Method</label>
              <select
                value={config.slMethod}
                onChange={(e) => setConfig({ ...config, slMethod: e.target.value })}
                className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100"
              >
                <option value="ATR_STRUCTURE">ATR Structure</option>
                <option value="FIXED_PIPS">Fixed Pips</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-slate-400">
                {config.slMethod === "FIXED_PIPS" ? "Fixed SL (Pips)" : "SL ATR Mult"}
              </label>
              <input
                type="number"
                step="0.1"
                value={config.slMethod === "FIXED_PIPS" ? config.fixedSlPips : config.slAtrMultiplier}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    [config.slMethod === "FIXED_PIPS" ? "fixedSlPips" : "slAtrMultiplier"]: Number(
                      e.target.value
                    ),
                  })
                }
                className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100 font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400">TP Targets</label>
              <select
                value={config.tpTargetsCount}
                onChange={(e) => setConfig({ ...config, tpTargetsCount: Number(e.target.value) })}
                className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100"
              >
                <option value={1}>1 Target</option>
                <option value={2}>2 Targets</option>
                <option value={3}>3 Targets</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] text-slate-400">TP1 / TP2 / TP3 R:R</label>
              <div className="flex gap-1">
                <input
                  type="number"
                  step="0.1"
                  value={config.tp1Rr}
                  onChange={(e) => setConfig({ ...config, tp1Rr: Number(e.target.value) })}
                  className="w-full px-1 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                />
                <input
                  type="number"
                  step="0.1"
                  value={config.tp2Rr}
                  onChange={(e) => setConfig({ ...config, tp2Rr: Number(e.target.value) })}
                  className="w-full px-1 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                />
                <input
                  type="number"
                  step="0.1"
                  value={config.tp3Rr}
                  onChange={(e) => setConfig({ ...config, tp3Rr: Number(e.target.value) })}
                  className="w-full px-1 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-[10px] text-slate-400">Max/Day & Cooldown(m)</label>
              <div className="flex gap-1">
                <input
                  type="number"
                  value={config.maxSignalsPerDay}
                  onChange={(e) => setConfig({ ...config, maxSignalsPerDay: Number(e.target.value) })}
                  className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                />
                <input
                  type="number"
                  value={config.minMinutesBetweenSignals}
                  onChange={(e) =>
                    setConfig({ ...config, minMinutesBetweenSignals: Number(e.target.value) })
                  }
                  className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-[10px] text-slate-400">Expiry(m) / Invalid($)</label>
              <div className="flex gap-1">
                <input
                  type="number"
                  value={config.signalExpiryMinutes}
                  onChange={(e) => setConfig({ ...config, signalExpiryMinutes: Number(e.target.value) })}
                  className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                />
                <input
                  type="number"
                  step="0.5"
                  value={config.invalidationDistanceUsd}
                  onChange={(e) =>
                    setConfig({ ...config, invalidationDistanceUsd: Number(e.target.value) })
                  }
                  className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-[10px] text-slate-400">XAUUSD Pip Size ($)</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={config.pipSize}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setConfig({ ...config, pipSize: Number.isFinite(val) && val > 0 ? val : 0.1 });
                }}
                className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
              />
            </div>
          </div>

          {/* Trailing Stop & Breakeven */}
          <div className="pt-2 border-t border-slate-800/80 grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={Boolean(config.trailingEnabled)}
                onChange={(e) => setConfig({ ...config, trailingEnabled: e.target.checked })}
                className="accent-amber-500"
              />
              Trailing Stop
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={Boolean(config.breakevenEnabled)}
                onChange={(e) => setConfig({ ...config, breakevenEnabled: e.target.checked })}
                className="accent-amber-500"
              />
              Auto Breakeven
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={Boolean(config.profitLockEnabled)}
                onChange={(e) => setConfig({ ...config, profitLockEnabled: e.target.checked })}
                className="accent-amber-500"
              />
              Profit Lock
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-200">
              <input
                type="checkbox"
                checked={Boolean(config.trailingNotifyEnabled)}
                onChange={(e) => setConfig({ ...config, trailingNotifyEnabled: e.target.checked })}
                className="accent-amber-500"
              />
              SL Move Alerts
            </label>

            <div>
              <label className="block text-[10px] text-slate-400">Trail Start (Pips)</label>
              <input
                type="number"
                value={config.trailingStartPips}
                onChange={(e) => setConfig({ ...config, trailingStartPips: Number(e.target.value) })}
                className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400">Trail Dist (Pips)</label>
              <input
                type="number"
                value={config.trailingDistancePips}
                onChange={(e) => setConfig({ ...config, trailingDistancePips: Number(e.target.value) })}
                className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400">BE Trigger (Pips)</label>
              <input
                type="number"
                value={config.breakevenTriggerPips}
                onChange={(e) => setConfig({ ...config, breakevenTriggerPips: Number(e.target.value) })}
                className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-400">Lock Trig / Off (Pips)</label>
              <div className="flex gap-1">
                <input
                  type="number"
                  value={config.profitLockTriggerPips}
                  onChange={(e) =>
                    setConfig({ ...config, profitLockTriggerPips: Number(e.target.value) })
                  }
                  className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                />
                <input
                  type="number"
                  value={config.profitLockOffsetPips}
                  onChange={(e) =>
                    setConfig({ ...config, profitLockOffsetPips: Number(e.target.value) })
                  }
                className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Signal Virtual Account Balance, Chart Cards & Pro Automation */}
          <div className="pt-3 border-t border-slate-800/80 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-semibold text-amber-300">
                Signal Virtual Account &amp; Growth Tracker
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono">
                <span className="text-slate-400">🏁 Initial:</span>
                <span className="text-slate-200 font-bold">
                  {formatUsd(Number(accountGrowth.initialBalanceUsd || config.initialBalanceUsd || 1000))}
                </span>
                <span className="text-slate-600">→</span>
                <span className="text-slate-400">🏦 Signal Balance (virtual Telegram account, not your broker):</span>
                <span
                  className={`font-bold ${
                    Number(accountGrowth.totalNetUsd || 0) >= 0 ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  {formatUsd(Number(accountGrowth.currentBalanceUsd ?? config.initialBalanceUsd ?? 1000))}
                </span>
                <span
                  className={`${
                    Number(accountGrowth.totalNetUsd || 0) >= 0 ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  {Number(accountGrowth.totalNetUsd || 0) >= 0 ? "📈 +" : "📉 -"}{" "}
                  {formatUsd(Number(accountGrowth.totalNetUsd || 0))} ({" "}
                  {Number(accountGrowth.totalGrowthPct || 0) >= 0 ? "+" : ""}
                  {Number(accountGrowth.totalGrowthPct || 0).toFixed(2)}%)
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
              <div>
                <label className="block text-[10px] text-slate-400">Initial Balance ($)</label>
                <input
                  type="number"
                  min="10"
                  step="50"
                  value={config.initialBalanceUsd ?? 1000}
                  onChange={(e) =>
                    setConfig({ ...config, initialBalanceUsd: Math.max(10, Number(e.target.value) || 100) })
                  }
                  className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                />
              </div>
              <div className="flex gap-1">
                {[100, 1000, 10000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setConfig({ ...config, initialBalanceUsd: preset })}
                    className={`flex-1 py-1 rounded text-[10px] font-mono border ${
                      Number(config.initialBalanceUsd) === preset
                        ? "bg-amber-500/20 border-amber-500/50 text-amber-300"
                        : "bg-slate-950 border-slate-800 text-slate-400"
                    }`}
                  >
                    ${preset >= 1000 ? `${preset / 1000}k` : preset}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-[10px] text-slate-400">Position Sizing</label>
                <select
                  value={config.sizingMode || "RISK_PCT"}
                  onChange={(e) => setConfig({ ...config, sizingMode: e.target.value })}
                  className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-100"
                >
                  <option value="RISK_PCT">Risk % / Signal</option>
                  <option value="FIXED_LOT">Fixed Lot</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-slate-400">
                  {config.sizingMode === "FIXED_LOT" ? "Fixed Lots" : "Risk % / Signal"}
                </label>
                {config.sizingMode === "FIXED_LOT" ? (
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={config.fixedLotSize ?? 0.01}
                    onChange={(e) => setConfig({ ...config, fixedLotSize: Number(e.target.value) })}
                    className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                  />
                ) : (
                  <input
                    type="number"
                    step="0.25"
                    min="0.1"
                    value={config.riskPctPerSignal ?? 1.0}
                    onChange={(e) => setConfig({ ...config, riskPctPerSignal: Number(e.target.value) })}
                    className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono"
                  />
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy === "reset_balance" || busy === "reset_all"}
                  onClick={() =>
                    void callAction("reset_balance", {
                      initialBalanceUsd: config.initialBalanceUsd || 1000,
                    })
                  }
                  className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-amber-300"
                >
                  {busy === "reset_balance" ? "Resetting..." : "Set / Reset Balance"}
                </button>
                <button
                  type="button"
                  disabled={busy === "reset_balance" || busy === "reset_all"}
                  onClick={() =>
                    void callAction("reset_all", {
                      initialBalanceUsd: config.initialBalanceUsd || 1000,
                      clearHistory: true,
                    })
                  }
                  className="px-2.5 py-1.5 rounded bg-rose-950/60 hover:bg-rose-900/70 border border-rose-700/50 text-[11px] font-semibold text-rose-200"
                  title="Resets virtual balance AND wipes all completed signals, pips won/lost, and cooldowns"
                >
                  {busy === "reset_all" ? "Clearing..." : "Reset Balance & Pips"}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {[
                { key: "sendChartOnEntry", label: "Chart Image on Entry" },
                { key: "sendChartOnClose", label: "Chart Image on Close" },
                { key: "showBalanceInCloseUpdates", label: "Balance in Close Msg" },
                { key: "showBalanceInReports", label: "Balance in Reports" },
                { key: "matchLivePanelEnabled", label: "Match Live Panel (1-for-1)" },
                { key: "headsUpAlertsEnabled", label: "Heads-Up Alert (~1-2m)" },
                { key: "partialTpAccountingEnabled", label: "Partial TP Split" },
                { key: "autoPinActiveSignal", label: "Auto-Pin Signal" },
                { key: "milestoneAlertsEnabled", label: "Milestone Alerts" },
                { key: "autoWrapCardEnabled", label: "Visual Wrap Card" },
              ].map((t) => (
                <label key={t.key} className="flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(config[t.key])}
                    onChange={(e) => setConfig({ ...config, [t.key]: e.target.checked })}
                    className="accent-amber-500"
                  />
                  <span>{t.label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 3. SIGNAL PNL & PERFORMANCE REPORTS + MANUAL COMPOSER */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-100">
              Signal Performance & PNL Reports (Signals Only)
            </span>
            <div className="flex gap-1">
              {(["daily", "weekly", "monthly", "custom"] as PeriodMode[]).map((p) => (
                <button
                  key={p}
                  onClick={() => {
                    setPeriod(p);
                    void loadData(p, fromDate, toDate);
                  }}
                  className={`px-2 py-1 rounded text-[11px] capitalize ${
                    period === p
                      ? "bg-amber-500 text-slate-950 font-semibold"
                      : "bg-slate-800 text-slate-300"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {period === "custom" && (
            <div className="flex gap-2 items-center">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-200"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-200"
              />
              <button
                onClick={() => void loadData("custom", fromDate, toDate)}
                className="px-2.5 py-1 rounded bg-slate-800 text-slate-200 border border-slate-700"
              >
                Apply
              </button>
            </div>
          )}

          {stats && (
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              <div className="p-2 rounded bg-slate-950/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">Win Pips</div>
                <div className="font-mono font-bold text-emerald-400">+{stats.winningPips}</div>
              </div>
              <div className="p-2 rounded bg-slate-950/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">Loss Pips</div>
                <div className="font-mono font-bold text-rose-400">-{stats.losingPips}</div>
              </div>
              <div className="p-2 rounded bg-slate-950/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">Net Pips</div>
                <div
                  className={`font-mono font-bold ${
                    stats.netPips >= 0 ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  {stats.netPips >= 0 ? "+" : ""}
                  {stats.netPips}
                </div>
              </div>
              <div className="p-2 rounded bg-slate-950/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">W / L / BE</div>
                <div className="font-mono text-slate-200">
                  {stats.wins} / {stats.losses} / {stats.breakevens}
                </div>
              </div>
              <div className="p-2 rounded bg-slate-950/70 border border-slate-800">
                <div className="text-[10px] text-slate-400">Win Rate</div>
                <div className="font-mono font-bold text-amber-300">{stats.winRate}%</div>
              </div>
            </div>
          )}

          <pre className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-200 whitespace-pre-wrap font-sans">
            {formattedReport}
          </pre>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => copyText(formattedReport)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy Report
            </button>
            <button
              disabled={busy !== null}
              onClick={() => callAction("send_report", { period, fromDate, toDate })}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {busy === "send_report" ? "Sending..." : "Publish Report to Telegram"}
            </button>
          </div>
        </div>

        {/* 4. MANUAL MESSAGE COMPOSER */}
        <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-100">Manual Telegram Message Composer</span>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={showPreview}
                onChange={(e) => setShowPreview(e.target.checked)}
                className="accent-amber-500"
              />
              Show Preview
            </label>
          </div>

          <textarea
            rows={4}
            value={customMessage}
            onChange={(e) => setCustomMessage(e.target.value)}
            placeholder="Write a custom announcement or market update for your Telegram channel..."
            className="w-full p-2.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 text-xs"
          />

          {showPreview && (
            <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 text-[11px] text-slate-300 whitespace-pre-wrap">
              <div className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">Preview</div>
              {customMessage.trim() || "(Nothing typed yet)"}
            </div>
          )}

          <button
            disabled={busy !== null || !customMessage.trim()}
            onClick={() =>
              callAction("send_custom", { channelId: config.channelId, text: customMessage })
            }
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {busy === "send_custom" ? "Sending..." : "Send Custom Message"}
          </button>
        </div>
      </div>

      {/* 5. ACTIVE SIGNALS & FAILED DELIVERIES */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-2">
          <div className="font-semibold text-slate-100">
            Active & Tracked Channel Signals ({activeSignals.length})
          </div>
          {activeSignals.length === 0 ? (
            <div className="text-slate-400 py-3">
              No active Telegram signals right now. Signals publish automatically when setup conditions pass.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-auto">
              {activeSignals.map((s) => (
                <div
                  key={s.id}
                  className="p-2 rounded-lg bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-2"
                >
                  <div>
                    <span className={s.side === "BUY" ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                      {s.side}
                    </span>{" "}
                    <span className="text-slate-300 font-mono">
                      Entry {Number(s.entryLow).toFixed(2)}–{Number(s.entryHigh).toFixed(2)} • SL{" "}
                      {Number(s.currentSl).toFixed(2)} • TP1 {Number(s.tp1).toFixed(2)}
                    </span>{" "}
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px]">
                      {s.status}
                    </span>
                  </div>
                  <button
                    disabled={busy !== null}
                    onClick={() => callAction("cancel_signal", { id: s.id })}
                    className="p-1 text-slate-400 hover:text-rose-400 disabled:opacity-40"
                    title="Cancel signal"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-100">
              Delivery Errors & Retry Queue ({failedDeliveries.length})
            </span>
            <span className="text-[11px] text-slate-400">
              Completed History: {completedSignals.length}
            </span>
          </div>
          {failedDeliveries.length === 0 ? (
            <div className="text-emerald-300/80 py-3 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              All Telegram deliveries succeeded with zero failed messages.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-auto">
              {failedDeliveries.map((f) => (
                <div
                  key={f.id}
                  className="p-2 rounded-lg bg-rose-950/30 border border-rose-500/30 flex items-center justify-between gap-2"
                >
                  <div className="truncate">
                    <div className="text-rose-300 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      <span>{f.error}</span>
                    </div>
                    <div className="text-slate-400 truncate">{f.text}</div>
                  </div>
                  <button
                    disabled={busy !== null}
                    onClick={() => callAction("retry_failed", { id: f.id })}
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0 flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
