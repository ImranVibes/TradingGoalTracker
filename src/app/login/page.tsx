"use client";

import React, { useState, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Lock,
  ShieldCheck,
  ShieldAlert,
  Eye,
  EyeOff,
  ArrowRight,
  User,
} from "lucide-react";

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}m ${secs.toString().padStart(2, "0")}s`;
}

const ROBOT_STYLES = `
.bx-scene { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.bx-glow {
  position: absolute; left: 50%; top: 58%; width: min(620px, 92vw); height: min(620px, 92vw);
  transform: translate(-50%, -50%); border-radius: 9999px;
  background: radial-gradient(circle, rgba(14,165,233,0.16) 0%, rgba(14,165,233,0.05) 42%, transparent 68%);
  animation: bxGlow 3.4s ease-in-out forwards;
}
.bx-robot {
  position: absolute; left: 50%; bottom: 0; width: min(260px, 62vw);
  transform: translate(-50%, 70vh);
  animation: bxRise 3.4s cubic-bezier(.22,.9,.28,1) forwards;
  filter: drop-shadow(0 24px 44px rgba(14,165,233,.35));
}
.bx-robot-inner { animation: bxFloat 2.4s ease-in-out infinite; }
.bx-eye { animation: bxBlink 3.2s ease-in-out infinite; transform-origin: center; }
.bx-core { animation: bxPulse 1.6s ease-in-out infinite; }
.bx-card { animation: bxCardIn .7s cubic-bezier(.2,.9,.3,1) 2.5s both; }
.bx-brand { animation: bxFade .6s ease-out 2.7s both; }
@keyframes bxRise {
  0%   { transform: translate(-50%, 70vh) scale(.92); opacity: 0; }
  12%  { opacity: 1; }
  42%  { transform: translate(-50%, 6vh) scale(1); opacity: 1; }
  58%  { transform: translate(-50%, 6vh) scale(1); opacity: 1; }
  78%  { transform: translate(-50%, 2vh) scale(1.02); opacity: .55; }
  100% { transform: translate(-50%, 0) scale(1.04); opacity: 0; }
}
@keyframes bxFloat { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
@keyframes bxGlow { 0% { opacity: 0; } 45% { opacity: 1; } 100% { opacity: .25; } }
@keyframes bxCardIn { from { opacity: 0; transform: translateY(26px) scale(.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes bxFade { from { opacity: 0; } to { opacity: 1; } }
@keyframes bxBlink { 0%, 44%, 50%, 100% { transform: scaleY(1); } 47% { transform: scaleY(.12); } }
@keyframes bxPulse { 0%,100% { opacity: .75; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .bx-robot, .bx-glow { animation-duration: .01s; }
  .bx-card, .bx-brand { animation-delay: 0s; }
}
`;

function RobotScene() {
  return (
    <div className="bx-scene" aria-hidden="true">
      <div className="bx-glow" />
      <div className="bx-robot">
        <div className="bx-robot-inner">
          <svg viewBox="0 0 220 280" fill="none" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="bxMetal" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#e2e8f0" />
                <stop offset="45%" stopColor="#94a3b8" />
                <stop offset="100%" stopColor="#475569" />
              </linearGradient>
              <linearGradient id="bxDark" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#1e293b" />
                <stop offset="100%" stopColor="#0b1220" />
              </linearGradient>
              <linearGradient id="bxEye" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#7dd3fc" />
                <stop offset="100%" stopColor="#0284c7" />
              </linearGradient>
              <radialGradient id="bxCore" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#bae6fd" />
                <stop offset="60%" stopColor="#38bdf8" />
                <stop offset="100%" stopColor="#0369a1" />
              </radialGradient>
            </defs>
            {/* antenna */}
            <line x1="110" y1="18" x2="110" y2="42" stroke="#64748b" strokeWidth="4" strokeLinecap="round" />
            <circle cx="110" cy="15" r="8" fill="url(#bxEye)" className="bx-core" />
            {/* head */}
            <rect x="55" y="40" width="110" height="86" rx="26" fill="url(#bxMetal)" />
            <rect x="63" y="48" width="94" height="70" rx="20" fill="url(#bxDark)" />
            <rect x="78" y="66" width="26" height="20" rx="8" fill="url(#bxEye)" className="bx-eye" />
            <rect x="116" y="66" width="26" height="20" rx="8" fill="url(#bxEye)" className="bx-eye" />
            <rect x="92" y="98" width="36" height="8" rx="4" fill="#1e40af" />
            {/* ears */}
            <rect x="42" y="66" width="12" height="30" rx="6" fill="#64748b" />
            <rect x="166" y="66" width="12" height="30" rx="6" fill="#64748b" />
            {/* neck */}
            <rect x="98" y="126" width="24" height="14" rx="6" fill="#475569" />
            {/* torso */}
            <rect x="60" y="140" width="100" height="86" rx="24" fill="url(#bxMetal)" />
            <rect x="70" y="150" width="80" height="64" rx="18" fill="url(#bxDark)" />
            <circle cx="110" cy="176" r="18" fill="url(#bxCore)" className="bx-core" />
            <circle cx="110" cy="176" r="8" fill="#0ea5e9" />
            <rect x="84" y="200" width="52" height="6" rx="3" fill="#1e3a8a" />
            {/* arms */}
            <rect x="30" y="148" width="22" height="70" rx="11" fill="url(#bxMetal)" transform="rotate(-8 41 183)" />
            <rect x="168" y="148" width="22" height="70" rx="11" fill="url(#bxMetal)" transform="rotate(8 179 183)" />
            {/* hover base */}
            <ellipse cx="110" cy="246" rx="52" ry="12" fill="#0ea5e9" opacity=".18" />
            <rect x="86" y="230" width="48" height="12" rx="6" fill="#334155" />
          </svg>
        </div>
      </div>
    </div>
  );
}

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
          router.replace(safeNext || data.user?.role === "ADMIN" ? safeNext || "/" : "/binary-trading");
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
    }, 2600);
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
          username: username.trim() || "admin",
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
      <style>{ROBOT_STYLES}</style>
      <RobotScene />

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
                  placeholder="admin"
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
          <span className="text-slate-500 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            Access is invite-only
          </span>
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
