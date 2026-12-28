"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Crown, Lock, Mail, AlertCircle, Loader2, ArrowRight } from "lucide-react";

export default function GoldLoginPage() {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/gold-auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: identifier.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setError(data?.error || "Login failed. Please check your credentials.");
        return;
      }
      window.location.href = "/gold-trading";
    } catch {
      setError("Network error while signing in. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gold-app gp-auth-shell">
      <aside className="gp-auth-brand">
        <div className="relative flex items-center gap-3">
          <div className="gp-logo-mark">
            <Crown className="w-4 h-4" />
          </div>
          <span className="gp-wordmark">Aurum<span>.</span></span>
        </div>

        <div className="relative space-y-5">
          <p className="gp-kicker">Private gold desk</p>
          <h1 className="gp-auth-headline">
            Trade gold with a <em>clear</em> head.
          </h1>
          <p className="text-[13.5px] leading-relaxed text-slate-400 max-w-[40ch]">
            One instrument, one screen. Price, risk, positions and strategy
            signals in the order you need them.
          </p>
        </div>

        <div className="relative">
          <div className="gp-auth-facts">
            <div>
              <div className="v">XAU/USD</div>
              <div className="k">Single instrument focus on spot gold.</div>
            </div>
            <div>
              <div className="v">Live + demo</div>
              <div className="k">MT5, Exness, Binance and a paper account.</div>
            </div>
            <div>
              <div className="v">24 / 7</div>
              <div className="k">Cloud worker scans confirmed candle closes.</div>
            </div>
          </div>
          <p className="mt-8 text-[11px] text-slate-500">
            Trading gold carries risk. Size every position with care.
          </p>
        </div>
      </aside>

      <main className="gp-auth-form-wrap">
        <div className="gp-auth-card space-y-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 lg:hidden mb-4">
              <div className="gp-logo-mark">
                <Crown className="w-4 h-4" />
              </div>
              <span className="gp-wordmark text-[20px]">Aurum<span>.</span></span>
            </div>
            <p className="gp-kicker">Sign in</p>
            <h2 className="gp-display text-[32px] leading-tight text-slate-100">Welcome back</h2>
            <p className="text-xs text-slate-400">
              Open your terminal, broker connections and strategies.
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/35 text-rose-200 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="gp-field-label" htmlFor="gold-login-id">Email or username</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="gold-login-id"
                  type="text"
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="you@example.com"
                  className="gp-input pl-9"
                />
              </div>
            </div>

            <div>
              <label className="gp-field-label" htmlFor="gold-login-password">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="gold-login-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="gp-input pl-9"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="gp-btn gp-btn-gold w-full !py-3 !text-[13px] !rounded-xl disabled:opacity-55"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              <span>{busy ? "Signing in..." : "Sign in to desk"}</span>
              {!busy && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          <div className="pt-4 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
            <span>New to Aurum?</span>
            <Link href="/gold-register" className="text-amber-300 hover:text-amber-200 font-semibold">
              Request an account
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
