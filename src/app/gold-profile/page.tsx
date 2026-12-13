"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Crown, KeyRound, LogOut, ShieldCheck, User, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";

export default function GoldProfilePage() {
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/gold-auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.authenticated && d.user) {
          setUser(d.user);
        } else {
          window.location.href = "/gold-login";
        }
      })
      .catch(() => {
        window.location.href = "/gold-login";
      })
      .finally(() => setLoading(false));
  }, []);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (newPassword !== confirmPassword) {
      setNotice({ ok: false, text: "New passwords do not match." });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/gold-auth/me", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "change_password", currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setNotice({ ok: false, text: data?.error || "Failed to update password." });
      } else {
        setNotice({ ok: true, text: "Password updated. Other sessions have been signed out." });
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
      }
    } catch {
      setNotice({ ok: false, text: "Network error while updating password." });
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/gold-auth/logout", { method: "POST" }).catch(() => {});
    window.location.href = "/gold-login";
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#070b13] text-slate-300 flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#070b13] text-slate-100 p-4 sm:p-6">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/gold-trading"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-200 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Gold Terminal</span>
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-xs text-rose-300 font-semibold transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>

        <div className="bg-[#0b101b] border border-amber-500/25 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-amber-400 to-yellow-600 flex items-center justify-center">
              {user?.role === "ADMIN" ? (
                <Crown className="w-5 h-5 text-slate-950" />
              ) : (
                <User className="w-5 h-5 text-slate-950" />
              )}
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">{user?.name}</h1>
              <p className="text-xs text-slate-400 font-mono">
                @{user?.username} • {user?.email}
              </p>
            </div>
            <span className="ml-auto px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold">
              {user?.status}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2 text-xs">
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="text-slate-400 text-[10px] uppercase">Role</div>
              <div className="font-mono font-bold text-amber-300 mt-0.5">{user?.role}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="text-slate-400 text-[10px] uppercase">Logins</div>
              <div className="font-mono font-bold text-white mt-0.5">{user?.loginCount ?? 0}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 col-span-2 sm:col-span-1">
              <div className="text-slate-400 text-[10px] uppercase">Last Login</div>
              <div className="font-mono text-slate-200 mt-0.5">
                {user?.lastLoginAt ? new Date(user.lastLoginAt).toLocaleDateString() : "Active Session"}
              </div>
            </div>
          </div>

          {user?.role === "ADMIN" && (
            <div className="pt-2">
              <Link
                href="/gold-admin"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Open Gold Admin Panel</span>
              </Link>
            </div>
          )}
        </div>

        <div className="bg-[#0b101b] border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-bold text-white">Change Password</h2>
          </div>

          {notice && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                notice.ok
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                  : "bg-rose-500/10 border-rose-500/30 text-rose-300"
              }`}
            >
              {notice.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span>{notice.text}</span>
            </div>
          )}

          <form onSubmit={handlePasswordChange} className="space-y-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Current Password</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white outline-none"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">New Password (min 8 chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Confirm New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white outline-none"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition disabled:opacity-50"
            >
              {busy ? "Updating..." : "Update Password"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
