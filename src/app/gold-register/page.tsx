"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Crown, User, Mail, Lock, CheckCircle2, AlertCircle, Loader2, Clock, ArrowRight } from "lucide-react";

export default function GoldRegisterPage() {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/gold-auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), username: username.trim(), email: email.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setError(data?.error || "Registration failed.");
        return;
      }
      setSubmitted(true);
    } catch {
      setError("Network error while submitting registration.");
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
          <p className="gp-kicker">Request access</p>
          <h1 className="gp-auth-headline">
            Your own desk, <em>ready</em> when you are.
          </h1>
          <p className="text-[13.5px] leading-relaxed text-slate-400 max-w-[40ch]">
            Each account gets an independent workspace for price, positions,
            risk rules and strategy settings.
          </p>
        </div>

        <div className="relative">
          <div className="gp-auth-facts">
            <div>
              <div className="v">1</div>
              <div className="k">Send your request with a name, username and email.</div>
            </div>
            <div>
              <div className="v">2</div>
              <div className="k">The admin reviews the request by hand.</div>
            </div>
            <div>
              <div className="v">3</div>
              <div className="k">Sign in and set up your demo or broker.</div>
            </div>
          </div>
          <p className="mt-8 text-[11px] text-slate-500">
            Accounts stay locked until the admin approves them.
          </p>
        </div>
      </aside>

      <main className="gp-auth-form-wrap">
        <div className="gp-auth-card space-y-6">
          {submitted ? (
            <div className="text-center space-y-4 py-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-amber-300 flex items-center justify-center mx-auto">
                <Clock className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <p className="gp-kicker">Request received</p>
                <h2 className="gp-display text-[30px] leading-tight text-slate-100">Pending approval</h2>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed max-w-[34ch] mx-auto">
                Your request is now with the administrator. You can sign in as
                soon as it is approved.
              </p>
              <Link href="/gold-login" className="gp-btn gp-btn-gold !py-2.5 !px-5 !text-xs inline-flex">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Back to sign in</span>
              </Link>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 lg:hidden mb-4">
                  <div className="gp-logo-mark">
                    <Crown className="w-4 h-4" />
                  </div>
                  <span className="gp-wordmark text-[20px]">Aurum<span>.</span></span>
                </div>
                <p className="gp-kicker">Request access</p>
                <h2 className="gp-display text-[32px] leading-tight text-slate-100">Create your desk</h2>
                <p className="text-xs text-slate-400">
                  The administrator approves every new account.
                </p>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/35 text-rose-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3.5">
                <div>
                  <label className="gp-field-label" htmlFor="gold-reg-name">Full name</label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="gold-reg-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your full name"
                      className="gp-input pl-9"
                    />
                  </div>
                </div>

                <div>
                  <label className="gp-field-label" htmlFor="gold-reg-username">Username</label>
                  <input
                    id="gold-reg-username"
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. tradingdesk"
                    className="gp-input"
                  />
                </div>

                <div>
                  <label className="gp-field-label" htmlFor="gold-reg-email">Email</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="gold-reg-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="gp-input pl-9"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="gp-field-label" htmlFor="gold-reg-pass">Password</label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="gold-reg-pass"
                        type="password"
                        required
                        minLength={8}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="8+ characters"
                        className="gp-input pl-9"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="gp-field-label" htmlFor="gold-reg-confirm">Confirm password</label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="gold-reg-confirm"
                        type="password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Repeat password"
                        className="gp-input pl-9"
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="gp-btn gp-btn-gold w-full !py-3 !text-[13px] !rounded-xl disabled:opacity-55 mt-1"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  <span>{busy ? "Sending request..." : "Send request"}</span>
                  {!busy && <ArrowRight className="w-4 h-4" />}
                </button>
              </form>

              <div className="pt-4 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
                <span>Already approved?</span>
                <Link href="/gold-login" className="text-amber-300 hover:text-amber-200 font-semibold">
                  Sign in
                </Link>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
