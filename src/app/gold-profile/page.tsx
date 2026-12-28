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
      <div className="gold-app min-h-screen text-slate-300 flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
      </div>
    );
  }

  return (
    <div className="gold-app min-h-screen text-slate-100 p-4 sm:p-8">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/gold-trading" className="gp-btn gp-btn-ghost !px-3 !py-2">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to desk</span>
          </Link>
          <div className="flex items-center gap-3">
            <div className="hidden sm:flex items-center gap-2">
              <div className="gp-logo-mark !w-7 !h-7 !rounded-lg">
                <Crown className="w-3.5 h-3.5" />
              </div>
              <span className="gp-wordmark !text-[19px]">Aurum<span>.</span></span>
            </div>
            <button type="button" onClick={handleLogout} className="gp-btn !bg-transparent !border-rose-500/35 !text-rose-300 hover:!bg-rose-500/10">
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </div>

        <div className="gp-panel p-6 space-y-5">
          <div className="flex flex-wrap items-center gap-3.5">
            <div className="gp-logo-mark !w-11 !h-11 !rounded-xl">
              {user?.role === "ADMIN" ? <Crown className="w-5 h-5" /> : <User className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h1 className="gp-display text-[28px] leading-tight text-slate-100">{user?.name}</h1>
              <p className="text-xs text-slate-400 font-mono truncate">
                @{user?.username} / {user?.email}
              </p>
            </div>
            <span className="ml-auto px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold">
              {user?.status}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="gp-ledger-cell !bg-slate-950/60 rounded-xl border border-slate-800">
              <div className="text-slate-400 text-[11px]">Role</div>
              <div className="font-mono font-bold text-amber-300 mt-1">{user?.role}</div>
            </div>
            <div className="gp-ledger-cell !bg-slate-950/60 rounded-xl border border-slate-800">
              <div className="text-slate-400 text-[11px]">Sign-ins</div>
              <div className="font-mono font-bold text-white mt-1">{user?.loginCount ?? 0}</div>
            </div>
            <div className="gp-ledger-cell !bg-slate-950/60 rounded-xl border border-slate-800 col-span-2 sm:col-span-1">
              <div className="text-slate-400 text-[11px]">Last sign-in</div>
              <div className="font-mono text-slate-200 mt-1">
                {user?.lastLoginAt ? new Date(user.lastLoginAt).toLocaleDateString() : "Active session"}
              </div>
            </div>
          </div>

          {user?.role === "ADMIN" && (
            <div className="pt-1">
              <Link href="/gold-admin" className="gp-btn gp-btn-gold !px-4 !py-2.5 !text-xs">
                <ShieldCheck className="w-4 h-4" />
                <span>Open admin panel</span>
              </Link>
            </div>
          )}
        </div>

        <div className="gp-panel p-6 space-y-5">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-400" />
            <h2 className="gp-display text-[23px] leading-none text-slate-100">Change password</h2>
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

          <form onSubmit={handlePasswordChange} className="space-y-3.5">
            <div>
              <label className="gp-field-label" htmlFor="gold-prof-current">Current password</label>
              <input
                id="gold-prof-current"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="gp-input"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="gp-field-label" htmlFor="gold-prof-new">New password (min 8 characters)</label>
                <input
                  id="gold-prof-new"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="gp-input"
                />
              </div>
              <div>
                <label className="gp-field-label" htmlFor="gold-prof-confirm">Confirm new password</label>
                <input
                  id="gold-prof-confirm"
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="gp-input"
                />
              </div>
            </div>
            <button type="submit" disabled={busy} className="gp-btn gp-btn-gold !px-4 !py-2.5 !text-xs disabled:opacity-55">
              {busy ? "Updating..." : "Update password"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
