"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Bot,
  Check,
  Copy,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  ShieldCheck,
  User,
  Users,
  Wallet,
  Download,
  TrendingUp,
} from "lucide-react";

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
  "w-full rounded-lg bg-[#090d16] border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none disabled:opacity-60";
const labelClass = "text-[11px] font-semibold uppercase tracking-wider text-slate-400";

function money(n: number): string {
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;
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
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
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
      setNotice("Profile updated.");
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
      setNotice("Password updated. Other devices were signed out.");
    } catch (err: any) {
      setPasswordError(err?.message || "Password change failed");
    } finally {
      setSavingPassword(false);
    }
  };

  const copyReferral = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.referrals.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  const signOut = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {}
    window.location.href = "/login";
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#090d16] flex items-center justify-center text-xs text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin mr-2" />
        Loading profile…
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#090d16] flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-rose-300">{error || "Profile unavailable"}</p>
        <Link href="/binary-trading" className="text-xs text-sky-400">
          Back to the binary desk
        </Link>
      </div>
    );
  }

  const { user, referrals, binary } = data;

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/binary-trading"
              className="p-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
              title="Back to the binary desk"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
                <User className="w-5 h-5 text-sky-400" />
                My Profile
              </h1>
              <p className="text-xs text-slate-400">
                Signed in as @{user.username} · {user.role === "ADMIN" ? "Administrator" : "Member"}
              </p>
            </div>
          </div>
          <button
            onClick={signOut}
            className="px-3 py-2 rounded-xl bg-slate-900 border border-rose-500/30 text-xs font-semibold text-rose-300 hover:text-rose-200 flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </header>

        {notice && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
            <Check className="w-4 h-4" />
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-sky-400" /> Balance
            </div>
            <div className="mt-1 text-xl font-bold text-white">{money(binary.balance)}</div>
            <div className="text-[10px] text-slate-500 mt-0.5">{binary.accountMode.replace("_", " ")}</div>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Bot className="w-3.5 h-3.5 text-cyan-400" /> Bot
            </div>
            <div className={`mt-1 text-sm font-bold ${user.botAccess ? "text-emerald-400" : "text-slate-400"}`}>
              {user.botAccess ? (binary.autoTradeEnabled ? "Auto-trading" : "Enabled, paused") : "No access"}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">{binary.openContracts} open</div>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Trades</div>
            <div className="mt-1 text-xl font-bold text-white">{binary.closedTrades}</div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {binary.wins}W / {binary.losses}L
            </div>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Net P&L</div>
            <div className={`mt-1 text-xl font-bold ${binary.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
              {money(binary.netPnl)}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">all settled trades</div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              Equity curve
            </h2>
            <a
              href="/api/profile/export"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090d16] px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:text-white"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </a>
          </div>
          {!equity ? (
            <div className="h-32 flex items-center justify-center text-xs text-slate-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin mr-2" /> Loading curve…
            </div>
          ) : equity.points.length < 2 ? (
            <div className="h-32 flex items-center justify-center text-xs text-slate-500">
              No settled trades yet — the curve appears after your first result.
            </div>
          ) : (
            (() => {
              const pts = equity.points;
              const values = pts.map((p) => p.equity);
              const min = Math.min(...values);
              const max = Math.max(...values);
              const span = max - min || 1;
              const W = 600;
              const H = 140;
              const x = (i: number) => (i / (pts.length - 1)) * W;
              const y = (v: number) => H - ((v - min) / span) * (H - 12) - 6;
              const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.equity).toFixed(1)}`).join(" ");
              const area = `0,${H} ${line} ${W},${H}`;
              const rising = values[values.length - 1] >= values[0];
              const stroke = rising ? "#10B981" : "#F43F5E";
              return (
                <>
                  <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-36" preserveAspectRatio="none">
                    <polygon points={area} fill={stroke} opacity={0.12} />
                    <polyline
                      points={line}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                  <div className="flex justify-between text-[10px] text-slate-500 mt-1 font-mono">
                    <span>start {money(equity.startingEquity)}</span>
                    <span>{equity.trades} settled</span>
                    <span className={rising ? "text-emerald-400" : "text-rose-400"}>
                      now {money(equity.balance)}
                    </span>
                  </div>
                </>
              );
            })()
          )}
        </div>

        <div className="grid lg:grid-cols-2 gap-4">
          <form onSubmit={saveProfile} className="rounded-2xl border border-slate-800 bg-[#0f172a] p-5 space-y-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <User className="w-4 h-4 text-sky-400" />
              Account details
            </h2>
            <div>
              <label className={labelClass}>Full name</label>
              <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div>
              <label className={labelClass}>Username</label>
              <input
                className={inputClass}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>
            <div>
              <label className={labelClass}>Email</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
                <input
                  className={`${inputClass} pl-9`}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={savingProfile}
              className="w-full py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save profile
            </button>
            <p className="text-[10px] text-slate-500">
              Joined {new Date(user.createdAt).toLocaleDateString()} · {user.loginCount} sign-ins
              {user.lastLoginAt ? ` · last ${new Date(user.lastLoginAt).toLocaleString()}` : ""}
            </p>
          </form>

          <form onSubmit={savePassword} className="rounded-2xl border border-slate-800 bg-[#0f172a] p-5 space-y-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-amber-400" />
              Change password
            </h2>
            <div>
              <label className={labelClass}>Current password</label>
              <input
                className={inputClass}
                type="password"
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
                type="password"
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
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                minLength={6}
                required
              />
            </div>
            {passwordError && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {passwordError}
              </div>
            )}
            <button
              type="submit"
              disabled={savingPassword}
              className="w-full py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-bold text-white disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              {savingPassword && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Update password
            </button>
            <p className="text-[10px] text-slate-500 flex items-center gap-1">
              <ShieldCheck className="w-3 h-3 text-emerald-500" />
              Changing your password signs out every other device.
            </p>
          </form>
        </div>

        {user.role === "ADMIN" && (
          <div className="rounded-2xl border border-sky-500/30 bg-sky-500/5 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-sky-400" />
                Admin Panel
              </h2>
              <p className="text-[11px] text-slate-400 mt-1">
                Manage user accounts, bot access and referrals. It opens as a separate page; your
                trading desk stays the same as every other member.
              </p>
            </div>
            <Link
              href="/admin"
              className="shrink-0 px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white text-center"
            >
              Open admin panel
            </Link>
          </div>
        )}

        <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-5">
          <h2 className="text-sm font-bold text-white flex items-center gap-2 mb-3">
            <Users className="w-4 h-4 text-cyan-400" />
            Referral
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-[#090d16] px-3 py-2">
              <span className="text-[11px] uppercase tracking-wider text-slate-500">Your code</span>
              <span className="font-mono text-sm font-bold text-white">{referrals.code}</span>
              <button
                type="button"
                onClick={copyReferral}
                className="p-1 text-slate-400 hover:text-white"
                title="Copy referral code"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-[#090d16] px-3 py-2">
              <span className="text-[11px] uppercase tracking-wider text-slate-500">Invite link</span>
              <span className="font-mono text-[11px] text-slate-300 truncate max-w-[220px]">
                https://binary.vibetools.digital/register?ref={referrals.code}
              </span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      `https://binary.vibetools.digital/register?ref=${referrals.code}`
                    );
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  } catch {}
                }}
                className="p-1 text-slate-400 hover:text-white"
                title="Copy invite link"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="text-xs text-slate-400">
              Referred users: <span className="text-white font-semibold">{referrals.count}</span>
            </div>
            <div className="text-xs text-slate-400">
              Referred by:{" "}
              <span className="text-white font-semibold">{referrals.referredBy || "—"}</span>
            </div>
          </div>
          <p className="text-[10px] text-slate-500 mt-2">
            Anyone with your invite link can register, but the administrator still approves every
            account before the bot unlocks.
          </p>
        </div>
      </div>
    </div>
  );
}
