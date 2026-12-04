"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { Zap, CheckCircle2, AlertTriangle, KeyRound, ArrowRight } from "lucide-react";

export function DerivBinarySettingsSection() {
  const [appId, setAppId] = useState("1089");
  const [apiToken, setApiToken] = useState("");
  const [hasToken, setHasToken] = useState(false);
  const [accountInfo, setAccountInfo] = useState<{
    loginid: string;
    balance: number;
    currency: string;
    isVirtual: boolean;
  } | null>(null);
  const [autoStart, setAutoStart] = useState(false);
  const [accountMode, setAccountMode] = useState<"LOCAL" | "DERIV">("LOCAL");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/binary/status?light=1")
      .then((r) => r.json())
      .then((data) => {
        if (data.success && data.config) {
          setAppId(data.config.derivAppId || "1089");
          setApiToken(data.config.derivApiToken || "");
          setHasToken(Boolean(data.config.hasDerivToken));
          setAccountInfo(data.config.derivAccountInfo || null);
          setAutoStart(Boolean(data.config.autoTradeEnabled));
          setAccountMode(data.config.accountMode || "LOCAL");
        }
      })
      .catch(() => {});
  }, []);

  const handleSaveAndConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/binary/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test_connection",
          derivAppId: appId.trim() || "1089",
          derivApiToken: apiToken.trim(),
          accountMode: "DERIV",
          autoTradeEnabled: autoStart,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setMsg({ type: "error", text: data.error || "Failed to connect Deriv account" });
      } else {
        setAccountInfo(data.accountInfo);
        setHasToken(true);
        setAccountMode("DERIV");
        setMsg({
          type: "success",
          text: `Connected Deriv ${data.accountInfo.isVirtual ? "Demo" : "Real"} (${data.accountInfo.loginid}) • ${data.accountInfo.currency} ${data.accountInfo.balance.toFixed(2)}${autoStart ? " — Auto-Trading Started!" : ""}`,
        });
      }
    } catch {
      setMsg({ type: "error", text: "Network error connecting to Deriv API" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="glass-card p-6 rounded-2xl border border-slate-800/80 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
            <Zap className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              Deriv Binary Trading API
              {hasToken && accountInfo && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-medium">
                  {accountInfo.loginid} ({accountInfo.isVirtual ? "Demo" : "Real"})
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400">
              Connect your free Deriv Demo or Real API token for 1–5 minute algorithmic binary trading.
            </p>
          </div>
        </div>

        <Link
          href="/binary-trading"
          className="px-3.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 text-xs font-semibold flex items-center gap-1.5 self-start sm:self-auto"
        >
          Open Binary Studio
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {msg && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
            msg.type === "success"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
              : "bg-rose-500/10 border-rose-500/30 text-rose-300"
          }`}
        >
          {msg.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{msg.text}</span>
        </div>
      )}

      <form onSubmit={handleSaveAndConnect} className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="text-xs text-slate-300 font-medium block mb-1.5">
            Deriv App ID
          </label>
          <input
            type="text"
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            placeholder="1089"
            className="w-full bg-slate-900/90 border border-slate-700/80 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-cyan-400"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Default public App ID is 1089, or use your own from api.deriv.com.
          </p>
        </div>

        <div>
          <label className="text-xs text-slate-300 font-medium block mb-1.5">
            Deriv API Token (Demo or Real)
          </label>
          <input
            type="password"
            value={apiToken}
            onChange={(e) => setApiToken(e.target.value)}
            placeholder="Enter token with Read + Trade permissions"
            className="w-full bg-slate-900/90 border border-slate-700/80 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-cyan-400"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Mode: <span className="text-slate-300 font-medium">{accountMode}</span> · Stored securely server-side.
          </p>
        </div>

        <div className="md:col-span-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoStart}
              onChange={(e) => setAutoStart(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
            />
            <span>Switch to Deriv Account &amp; start automatic binary trading upon connecting</span>
          </label>

          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 text-white text-xs font-bold hover:brightness-110 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <KeyRound className="w-3.5 h-3.5" />
            {saving ? "Verifying & Connecting..." : "Verify & Save Deriv Credentials"}
          </button>
        </div>
      </form>
    </section>
  );
}
