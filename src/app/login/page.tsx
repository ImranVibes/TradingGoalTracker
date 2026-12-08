"use client";

import React, { useState, useEffect, useRef, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Lock,
  ShieldCheck,
  ShieldAlert,
  Eye,
  EyeOff,
  ArrowRight,
  User,
  UserPlus,
} from "lucide-react";
import { Robot3D } from "@/components/binary/Robot3D";

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}m ${secs.toString().padStart(2, "0")}s`;
}

const CARD_STYLES = `
.bx-card { animation: bxCardIn .7s cubic-bezier(.2,.9,.3,1) 2.6s both; }
.bx-brand { animation: bxFade .6s ease-out 2.8s both; }
@keyframes bxCardIn { from { opacity: 0; transform: translateY(26px) scale(.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes bxFade { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .bx-card, .bx-brand { animation-delay: 0s; }
}
`;

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isBinaryHost, setIsBinaryHost] = useState(false);

  const [remainingAttempts, setRemainingAttempts] = useState<number>(5);
  const [maxAttempts, setMaxAttempts] = useState<number>(5);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [retryAfterSeconds, setRetryAfterSeconds] = useState<number>(0);

  const rawNext = searchParams.get("next") || "";
  const safeNext = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "";

  useEffect(() => {
    setIsBinaryHost(window.location.hostname.startsWith("binary."));
    fetch("/api/auth/status")
      .then((r) => r.json())
      .then((data) => {
        if (data.authenticated) {
          const home = data.user?.role === "ADMIN" ? "/" : "/binary-trading";
          router.replace(safeNext || home);
          return;
        }
        if (typeof data.remainingAttempts === "number") setRemainingAttempts(data.remainingAttempts);
        if (typeof data.maxAttempts === "number") setMaxAttempts(data.maxAttempts);
        if (data.locked && data.retryAfterSeconds > 0) {
          setIsLocked(true);
          setRetryAfterSeconds(data.retryAfterSeconds);
        }
      })
      .catch(() => {});
  }, [router, safeNext]);

  useEffect(() => {
    if (!isLocked || retryAfterSeconds <= 0) return;
    const timer = setInterval(() => {
      setRetryAfterSeconds((prev) => {
        if (prev <= 1) {
          setIsLocked(false);
          setRemainingAttempts(maxAttempts);
          setError(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [isLocked, retryAfterSeconds, maxAttempts]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (!isLocked) inputRef.current?.focus();
    }, 2700);
    return () => clearTimeout(t);
  }, [isLocked]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked || submitting || !password.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: username.trim(),
          password: password.trim(),
        }),
      });
      const data = await res.json();

      if (data.success) {
        window.location.href = safeNext || data.redirect || "/";
        return;
      }

      if (typeof data.remainingAttempts === "number") setRemainingAttempts(data.remainingAttempts);
      if (data.locked) {
        setIsLocked(true);
        setRetryAfterSeconds(data.retryAfterSeconds || 900);
      }
      setError(data.error || "Incorrect credentials.");
      setPassword("");
      setTimeout(() => inputRef.current?.focus(), 50);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#070b14] flex items-center justify-center p-4 relative overflow-hidden">
      <style>{CARD_STYLES}</style>
      <Robot3D />

      <div className="bx-card w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0f172a]/95 backdrop-blur-xl p-6 sm:p-7 shadow-2xl relative z-10 space-y-6">
        <div className="bx-brand text-center space-y-2">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-slate-900 border border-slate-700/80 flex items-center justify-center shadow-inner">
            {isLocked ? (
              <ShieldAlert className="w-6 h-6 text-rose-400" />
            ) : (
              <ShieldCheck className="w-6 h-6 text-sky-400" />
            )}
          </div>
          <div>
            <h1 className="text-lg font-bold text-white tracking-tight">
              {isBinaryHost ? "TradeDesk Binary" : "TradeDesk"}
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              {isLocked
                ? "Temporarily locked due to failed attempts"
                : "Sign in to your trading account"}
            </p>
          </div>
        </div>

        {isLocked ? (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-center space-y-1.5">
            <div className="text-xs font-bold uppercase tracking-wider text-rose-400 flex items-center justify-center gap-1.5">
              <ShieldAlert className="w-4 h-4" />
              Brute-Force Protection Active
            </div>
            <p className="text-xs text-rose-200/80">Maximum {maxAttempts} attempts reached. Try again in:</p>
            <div className="text-2xl font-black font-mono text-white pt-1">
              {formatCountdown(retryAfterSeconds)}
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Username or email
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  disabled={submitting}
                  placeholder="you@example.com"
                  className="w-full rounded-xl bg-[#090d16] border border-slate-700/90 pl-10 pr-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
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
                  ref={inputRef}
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  placeholder="Enter password"
                  className="w-full rounded-xl bg-[#090d16] border border-slate-700/90 pl-10 pr-10 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-2.5 p-0.5 text-slate-500 hover:text-slate-300"
                  title={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 text-center font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !password.trim()}
              className="w-full py-2.5 rounded-xl text-sm font-bold bg-sky-600 hover:bg-sky-500 text-white shadow-lg shadow-sky-600/20 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? "Signing in..." : "Sign in"}
              {!submitting && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>
        )}

        <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
          <Link
            href="/register"
            className="text-sky-400 hover:text-sky-300 font-semibold flex items-center gap-1"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Create an account
          </Link>
          <span
            className={`font-mono font-semibold ${
              remainingAttempts <= 1
                ? "text-rose-400"
                : remainingAttempts <= 2
                ? "text-amber-400"
                : "text-slate-400"
            }`}
          >
            {remainingAttempts} / {maxAttempts} left
          </span>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#070b14] flex items-center justify-center text-xs text-slate-400">
          Loading...
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
