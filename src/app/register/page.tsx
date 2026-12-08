"use client";

import React, { useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Lock, Mail, User, ArrowRight, ShieldCheck, ClipboardCheck } from "lucide-react";

function RegisterForm() {
  const searchParams = useSearchParams();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [referralCode, setReferralCode] = useState(
    (searchParams.get("ref") || "").toUpperCase()
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, username, password, referralCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setError(data.error || "Could not create the account.");
        return;
      }
      setDone(true);
    } catch {
      setError("Network error — please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const field =
    "w-full rounded-xl bg-[#090d16] border border-slate-700/90 pl-10 pr-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none";

  return (
    <div className="min-h-screen bg-[#070b14] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0b1220] p-6 shadow-2xl shadow-black/50">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-11 h-11 rounded-xl border border-sky-500/30 bg-sky-500/10 flex items-center justify-center mb-3">
            <ShieldCheck className="w-5 h-5 text-sky-400" />
          </div>
          <h1 className="text-lg font-bold text-white">TradeDesk Binary</h1>
          <p className="text-xs text-slate-400 mt-1">
            Create your account — an administrator approves it before the bot unlocks.
          </p>
        </div>

        {done ? (
          <div className="space-y-4 text-center">
            <div className="mx-auto w-11 h-11 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
              <ClipboardCheck className="w-5 h-5 text-emerald-400" />
            </div>
            <p className="text-sm text-white font-semibold">Account created</p>
            <p className="text-xs text-slate-400">
              Your account is pending approval. Once the administrator approves it, sign in with
              {" "}
              <span className="text-slate-200 font-medium">{email}</span>.
            </p>
            <Link
              href="/login"
              className="inline-flex items-center gap-2 text-xs font-bold text-sky-400 hover:text-sky-300"
            >
              Back to sign in <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3.5">
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Full name
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your full name"
                  className={field}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  required
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className={field}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Username <span className="text-slate-600 normal-case">(optional)</span>
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="generated from your name"
                  className={field}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  required
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className={field}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Referral code <span className="text-slate-600 normal-case">(optional)</span>
              </label>
              <input
                value={referralCode}
                onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                placeholder="Enter code"
                className="w-full rounded-xl bg-[#090d16] border border-slate-700/90 px-3 py-2.5 text-sm text-white font-mono tracking-wider placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
              />
            </div>

            {error && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 text-center font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl text-sm font-bold bg-sky-600 hover:bg-sky-500 text-white shadow-lg shadow-sky-600/20 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? "Creating account..." : "Create account"}
              {!submitting && <ArrowRight className="w-4 h-4" />}
            </button>

            <div className="pt-3 border-t border-slate-800/80 text-center text-[11px]">
              <span className="text-slate-500">Already approved? </span>
              <Link href="/login" className="text-sky-400 hover:text-sky-300 font-semibold">
                Sign in
              </Link>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#070b14] flex items-center justify-center text-xs text-slate-400">
          Loading...
        </div>
      }
    >
      <RegisterForm />
    </Suspense>
  );
}
