"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowLeft,
  AtSign,
  Bot,
  Calendar,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Mail,
  ShieldCheck,
  TrendingUp,
  User,
  Users,
  Wallet,
} from "lucide-react";
import { BinaryAccountMenu } from "@/components/binary/BinaryAccountMenu";

interface ProfileUser {
  id: string;
  username: string;
  name: string;
  email: string;
  role: "ADMIN" | "USER";
  status: string;
  botAccess: boolean;
  referralCode: string;
  referredBy: string;
  createdAt: string;
  lastLoginAt: string | null;
  loginCount: number;
}

interface EquityPoint {
  t: number;
  equity: number;
  pnl: number;
  symbol: string;
  result: string;
}

interface EquityData {
  startingEquity: number;
  balance: number;
  trades: number;
  points: EquityPoint[];
}

interface ProfileData {
  user: ProfileUser;
  referrals: { code: string; count: number; referredBy: string | null };
  binary: {
    accountMode: string;
    autoTradeEnabled: boolean;
    balance: number;
    openContracts: number;
    closedTrades: number;
    wins: number;
    losses: number;
    netPnl: number;
  };
}

const inputClass =
  "w-full rounded-xl bg-[#07090E] border border-slate-800 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-600 focus:border-cyan-500/70 focus:ring-1 focus:ring-cyan-500/30 focus:outline-none transition-colors disabled:opacity-60";
const labelClass = "block text-xs font-medium text-slate-300 mb-1.5";

function money(n: number, signed = false): string {
  const prefix = n < 0 ? "-" : signed && n > 0 ? "+" : "";
  return `${prefix}$${Math.abs(n).toFixed(2)}`;
}

function getInitials(name?: string, username?: string): string {
  const source = (name || username || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

export default function ProfilePage() {
  const [data, setData] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<"code" | "link" | null>(null);
  const [equity, setEquity] = useState<EquityData | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/profile", { cache: "no-store" });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to load profile");
      setData(json);
      setName(json.user.name);
      setUsername(json.user.username);
      setEmail(json.user.email);

      const eqRes = await fetch("/api/profile/equity", { cache: "no-store" });
      const eqJson = await eqRes.json().catch(() => null);
      if (eqJson?.success) setEquity(eqJson);
    } catch (err: any) {
      setError(err?.message || "Failed to load profile");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), username: username.trim(), email: email.trim() }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Update failed");
      setData(json);
      setNotice("Profile changes saved.");
    } catch (err: any) {
      setError(err?.message || "Update failed");
    } finally {
      setSavingProfile(false);
    }
  };

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setNotice(null);
    if (newPassword !== confirmPassword) {
      setPasswordError("New passwords do not match.");
      return;
    }
    setSavingPassword(true);
    try {
      const res = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Password change failed");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setNotice("Password updated. Other active sessions were signed out.");
    } catch (err: any) {
      setPasswordError(err?.message || "Password change failed");
    } finally {
      setSavingPassword(false);
    }
  };

  const copyText = async (value: string, field: "code" | "link") => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1600);
    } catch {}
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#07090E] flex items-center justify-center text-xs text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin mr-2 text-cyan-400" />
        Loading profile…
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#07090E] flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-rose-300">{error || "Profile unavailable"}</p>
        <Link href="/binary-trading" className="text-xs text-cyan-400 hover:underline">
          Back to Binary Trading Desk
        </Link>
      </div>
    );
  }

  const { user, referrals, binary } = data;
  const isAdmin = user.role === "ADMIN";
  const winRate =
    binary.closedTrades > 0 ? Math.round((binary.wins / binary.closedTrades) * 100) : 0;
  const inviteLink = `https://binary.vibetools.digital/register?ref=${referrals.code}`;

  return (
    <div className="min-h-screen bg-[#07090E] text-slate-100">
      {/* Sticky Top Bar */}
      <nav className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#090D16]/90 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/binary-trading"
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#0D111A] border border-slate-800 hover:border-cyan-500/40 text-xs font-medium text-slate-300 hover:text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-cyan-400" />
              <span>Binary Desk</span>
            </Link>
            <span className="hidden sm:inline text-slate-700">/</span>
            <span className="hidden sm:inline text-xs font-medium text-slate-400">
              Account &amp; Profile
            </span>
          </div>

          <BinaryAccountMenu />
        </div>
      </nav>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Profile Hero Card */}
        <section className="relative rounded-2xl border border-[rgba(56,189,248,0.18)] bg-gradient-to-br from-[#0D1322] via-[#0B101B] to-[#080B12] p-5 sm:p-6 shadow-[0_0_50px_rgba(0,240,255,0.05)]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="flex items-center gap-4 min-w-0">
              <div className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-500/20 to-cyan-500/10 border border-cyan-400/35 text-xl font-bold tracking-tight text-cyan-200 shadow-[0_0_25px_rgba(0,240,255,0.15)]">
                {getInitials(user.name, user.username)}
                <span
                  className={`absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full border-2 border-[#0B101B] ${
                    isAdmin ? "bg-sky-400" : "bg-emerald-400"
                  }`}
                />
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white truncate">
                    {user.name}
                  </h1>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                      isAdmin
                        ? "bg-sky-500/15 text-sky-300 border-sky-500/35"
                        : "bg-slate-800/80 text-slate-300 border-slate-700"
                    }`}
                  >
                    {isAdmin ? "Administrator" : "Member"}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                      user.botAccess
                        ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                        : "bg-slate-800/70 text-slate-400 border-slate-700"
                    }`}
                  >
                    {user.botAccess ? "Bot Enabled" : "Bot Locked"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                  <span className="font-mono text-cyan-300/90">@{user.username}</span>
                  {user.email && <span className="truncate">{user.email}</span>}
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-500" />
                    Joined {new Date(user.createdAt).toLocaleDateString()}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex sm:flex-col items-start sm:items-end justify-between gap-1 text-xs text-slate-400 shrink-0 border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-800/80">
              <div className="font-mono text-slate-300">{user.loginCount} sign-ins</div>
              {user.lastLoginAt && (
                <div className="text-[11px] text-slate-500">
                  Last active {new Date(user.lastLoginAt).toLocaleDateString()}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Feedback Banners */}
        {notice && (
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* KPI Strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="rounded-2xl border border-slate-800/90 bg-[#0D111A] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Balance</span>
              <Wallet className="w-4 h-4 text-sky-400" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono tracking-tight text-white">
              {money(binary.balance)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {binary.accountMode.replace("_", " ")}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800/90 bg-[#0D111A] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Net P&amp;L</span>
              <TrendingUp
                className={`w-4 h-4 ${binary.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}
              />
            </div>
            <div
              className={`mt-2 text-2xl font-bold font-mono tracking-tight ${
                binary.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              {money(binary.netPnl, true)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {binary.closedTrades > 0 ? `${winRate}% win rate` : "No settled trades"}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800/90 bg-[#0D111A] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Settled Trades</span>
              <Activity className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono tracking-tight text-white">
              {binary.closedTrades}
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-400">
              <span className="text-emerald-400 font-mono">{binary.wins}W</span>
              <span className="text-slate-600">/</span>
              <span className="text-rose-400 font-mono">{binary.losses}L</span>
              {binary.closedTrades > 0 && (
                <div className="flex-1 h-1.5 rounded-full bg-rose-500/30 overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 rounded-full"
                    style={{ width: `${winRate}%` }}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800/90 bg-[#0D111A] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Bot Engine</span>
              <Bot className="w-4 h-4 text-cyan-400" />
            </div>
            <div
              className={`mt-2 text-base font-bold ${
                user.botAccess
                  ? binary.autoTradeEnabled
                    ? "text-emerald-400"
                    : "text-amber-300"
                  : "text-slate-400"
              }`}
            >
              {user.botAccess
                ? binary.autoTradeEnabled
                  ? "Auto-Trading"
                  : "Enabled (Paused)"
                : "No Access"}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {binary.openContracts} open contract{binary.openContracts === 1 ? "" : "s"}
            </div>
          </div>
        </section>

        {/* Equity Curve Card */}
        <section className="rounded-2xl border border-slate-800/90 bg-[#0D111A] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                Equity Curve
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Historical balance progression across settled binary trades
              </p>
            </div>
            <a
              href="/api/profile/export"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-[#07090E] hover:border-cyan-500/40 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              Export CSV
            </a>
          </div>

          {!equity ? (
            <div className="h-40 flex items-center justify-center text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin mr-2 text-cyan-400" />
              Loading equity curve…
            </div>
          ) : equity.points.length < 2 ? (
            <div className="h-40 rounded-xl border border-dashed border-slate-800 bg-[#07090E]/60 flex items-center justify-center text-xs text-slate-500">
              No settled trades yet — your equity curve will appear after your first settled result.
            </div>
          ) : (
            (() => {
              const pts = equity.points;
              const values = pts.map((p) => p.equity);
              const min = Math.min(...values);
              const max = Math.max(...values);
              const span = max - min || 1;
              const W = 720;
              const H = 170;
              const x = (i: number) => (i / (pts.length - 1)) * W;
              const y = (v: number) => H - ((v - min) / span) * (H - 20) - 10;
              const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.equity).toFixed(1)}`).join(" ");
              const area = `0,${H} ${line} ${W},${H}`;
              const rising = values[values.length - 1] >= values[0];
              const stroke = rising ? "#10B981" : "#F43F5E";
              const gradId = rising ? "eqGradUp" : "eqGradDown";

              return (
                <>
                  <div className="rounded-xl bg-[#07090E] border border-slate-800/80 p-3">
                    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-44" preserveAspectRatio="none">
                      <defs>
                        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
                          <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
                        </linearGradient>
                      </defs>
                      {[0.25, 0.5, 0.75].map((pct) => (
                        <line
                          key={pct}
                          x1={0}
                          x2={W}
                          y1={H * pct}
                          y2={H * pct}
                          stroke="rgba(148,163,184,0.08)"
                          strokeDasharray="4 4"
                        />
                      ))}
                      <polygon points={area} fill={`url(#${gradId})`} />
                      <polyline
                        points={line}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={2.2}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-400 mt-3 font-mono">
                    <span>Start: {money(equity.startingEquity)}</span>
                    <span>Range: {money(min)} – {money(max)}</span>
                    <span>{equity.trades} settled</span>
                    <span className={rising ? "text-emerald-400 font-semibold" : "text-rose-400 font-semibold"}>
                      Current: {money(equity.balance)}
                    </span>
                  </div>
                </>
              );
            })()
          )}
        </section>

        {/* Account Details & Password Forms */}
        <section className="grid lg:grid-cols-2 gap-5">
          <form
            onSubmit={saveProfile}
            className="rounded-2xl border border-slate-800/90 bg-[#0D111A] p-5 sm:p-6 flex flex-col justify-between space-y-4"
          >
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <User className="w-4 h-4 text-sky-400" />
                  Account Details
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Update your display name, username, and contact email
                </p>
              </div>

              <div>
                <label className={labelClass}>Full name</label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                  <input
                    className={`${inputClass} pl-10`}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div>
                <label className={labelClass}>Username</label>
                <div className="relative">
                  <AtSign className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                  <input
                    className={`${inputClass} pl-10 font-mono`}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div>
                <label className={labelClass}>Email</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                  <input
                    className={`${inputClass} pl-10`}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white disabled:opacity-50 flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save changes
            </button>
          </form>

          <form
            onSubmit={savePassword}
            className="rounded-2xl border border-slate-800/90 bg-[#0D111A] p-5 sm:p-6 flex flex-col justify-between space-y-4"
          >
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-amber-400" />
                    Security &amp; Password
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Updating your password signs out all other active devices
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPasswords((v) => !v)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  title={showPasswords ? "Hide passwords" : "Show passwords"}
                >
                  {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              <div>
                <label className={labelClass}>Current password</label>
                <input
                  className={inputClass}
                  type={showPasswords ? "text" : "password"}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>

              <div>
                <label className={labelClass}>New password</label>
                <input
                  className={inputClass}
                  type={showPasswords ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={6}
                  required
                />
              </div>

              <div>
                <label className={labelClass}>Confirm new password</label>
                <input
                  className={inputClass}
                  type={showPasswords ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={6}
                  required
                />
              </div>

              {passwordError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                  {passwordError}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={savingPassword}
              className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white disabled:opacity-50 flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {savingPassword && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Update password
            </button>
          </form>
        </section>

        {/* Referral Card */}
        <section className="rounded-2xl border border-slate-800/90 bg-[#0D111A] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-cyan-400" />
                Referrals &amp; Invite Link
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                New signups with your invite link still require administrator approval before bot access unlocks
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-[#07090E] border border-slate-800 text-slate-300">
                Referred: <strong className="text-white font-mono">{referrals.count}</strong>
              </span>
              {referrals.referredBy && (
                <span className="px-2.5 py-1 rounded-lg bg-[#07090E] border border-slate-800 text-slate-300">
                  Invited by: <strong className="text-white">{referrals.referredBy}</strong>
                </span>
              )}
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#07090E] px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500">Referral code</div>
                <div className="font-mono text-sm font-bold text-white truncate">{referrals.code}</div>
              </div>
              <button
                type="button"
                onClick={() => copyText(referrals.code, "code")}
                className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs text-slate-200 transition-colors cursor-pointer"
              >
                {copiedField === "code" ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-400" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#07090E] px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-[11px] text-slate-500 flex items-center gap-1">
                  <Link2 className="w-3 h-3" /> Invite link
                </div>
                <div className="font-mono text-xs text-slate-300 truncate">{inviteLink}</div>
              </div>
              <button
                type="button"
                onClick={() => copyText(inviteLink, "link")}
                className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs text-slate-200 transition-colors cursor-pointer"
              >
                {copiedField === "link" ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-400" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </section>

        {/* Admin Panel Shortcut (Admin Only) */}
        {isAdmin && (
          <section className="rounded-2xl border border-sky-500/25 bg-sky-500/[0.04] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-sky-400" />
                Admin Panel
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Manage member approvals, bot access, risk limits, and referrals.
              </p>
            </div>
            <Link
              href="/admin"
              className="shrink-0 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white text-center transition-colors"
            >
              Open Admin Panel
            </Link>
          </section>
        )}
      </main>
    </div>
  );
}
