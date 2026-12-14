"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Crown,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react";

interface AdminGoldUser {
  id: string;
  name: string;
  email: string;
  username: string;
  role: "ADMIN" | "USER";
  status: "PENDING" | "ACTIVE" | "REJECTED" | "SUSPENDED";
  lastLoginAt: string | null;
  loginCount: number;
  adminNotes: string;
  locked: boolean;
  createdAt: string;
  metrics: {
    balance: number;
    equity: number;
    totalEarned: number;
    totalLost: number;
    netPnl: number;
    totalTrades: number;
    winRate: number;
    connectedAccountsCount: number;
    connectedAccounts: string[];
    botMode: string;
  };
}

export default function GoldAdminPage() {
  const [users, setUsers] = useState<AdminGoldUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);

  // Create modal
  const [showCreate, setShowCreate] = useState(false);
  const [cName, setCName] = useState("");
  const [cUsername, setCUsername] = useState("");
  const [cEmail, setCEmail] = useState("");
  const [cPassword, setCPassword] = useState("");
  const [cStatus, setCStatus] = useState<"ACTIVE" | "PENDING">("ACTIVE");

  // Edit modal
  const [editing, setEditing] = useState<AdminGoldUser | null>(null);
  const [eName, setEName] = useState("");
  const [eEmail, setEEmail] = useState("");
  const [eUsername, setEUsername] = useState("");
  const [eStatus, setEStatus] = useState<"ACTIVE" | "PENDING" | "SUSPENDED" | "REJECTED">("ACTIVE");
  const [eNewPassword, setENewPassword] = useState("");
  const [eNotes, setENotes] = useState("");

  const notify = (ok: boolean, text: string) => {
    setToast({ ok, text });
    setTimeout(() => setToast(null), 5000);
  };

  const loadUsers = useCallback(async () => {
    try {
      const res = await fetch("/api/gold-admin/users", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        window.location.href = "/gold-trading";
        return;
      }
      const data = await res.json();
      if (data?.success && Array.isArray(data.users)) {
        setUsers(data.users);
      }
    } catch {
      notify(false, "Failed to load users.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const runAction = async (payload: Record<string, any>, successMsg: string) => {
    setBusyId(payload.userId || payload.action);
    try {
      const res = await fetch("/api/gold-admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        notify(false, data?.error || "Operation failed");
        return false;
      }
      notify(true, successMsg);
      await loadUsers();
      return true;
    } catch {
      notify(false, "Network error");
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const pendingUsers = users.filter((u) => u.status === "PENDING");

  return (
    <div className="min-h-screen bg-[#070b13] text-slate-100 p-4 sm:p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/gold-trading"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-200 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Gold Terminal</span>
            </Link>
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-yellow-600 flex items-center justify-center">
                <Crown className="w-4 h-4 text-slate-950" />
              </div>
              <div>
                <h1 className="text-base font-bold text-amber-300">GOLD PLATFORM ADMIN PANEL</h1>
                <p className="text-[11px] text-slate-400">
                  Manage registrations, user accounts, passwords, balances & connected brokers
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadUsers()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-200"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Create User</span>
            </button>
          </div>
        </div>

        {toast && (
          <div
            className={`px-4 py-2.5 rounded-xl border text-xs font-medium ${
              toast.ok
                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-200"
                : "bg-rose-500/15 border-rose-500/40 text-rose-200"
            }`}
          >
            {toast.text}
          </div>
        )}

        {/* Pending Registration Requests */}
        {pendingUsers.length > 0 && (
          <div className="bg-amber-500/10 border border-amber-500/35 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-amber-300 font-bold text-xs uppercase tracking-wider">
              <ShieldAlert className="w-4 h-4" />
              <span>Pending Registration Requests ({pendingUsers.length})</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {pendingUsers.map((u) => (
                <div
                  key={u.id}
                  className="bg-[#0b101b] border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">{u.name}</div>
                    <div className="text-[11px] text-slate-400 font-mono truncate">
                      @{u.username} • {u.email}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      Requested {new Date(u.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void runAction({ action: "approve", userId: u.id }, `Approved ${u.name}`)}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void runAction({ action: "reject", userId: u.id }, `Rejected ${u.name}`)}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 font-semibold text-xs inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* All Users Table */}
        <div className="bg-[#0b101b] border border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
              <UserCheck className="w-4 h-4 text-amber-400" />
              <span>Gold Platform Users ({users.length})</span>
            </div>
          </div>

          {loading ? (
            <div className="p-10 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/70 text-slate-400 font-mono text-[10px] uppercase border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4">User</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Connected Accounts</th>
                    <th className="py-2.5 px-3 text-right">Balance / Equity</th>
                    <th className="py-2.5 px-3 text-right">Earned</th>
                    <th className="py-2.5 px-3 text-right">Lost</th>
                    <th className="py-2.5 px-3 text-right">Net PnL</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-900/40">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-white">{u.name}</span>
                          {u.role === "ADMIN" && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">
                              ADMIN
                            </span>
                          )}
                          {u.locked && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[9px] font-bold">
                              LOCKED
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          @{u.username} • {u.email}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            u.status === "ACTIVE"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : u.status === "PENDING"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-rose-500/20 text-rose-300"
                          }`}
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5 font-mono text-white font-semibold">
                          <span>{u.metrics.connectedAccountsCount} connected</span>
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                            u.metrics.botMode === "FULL_AUTO"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : u.metrics.botMode === "SEMI_AUTO"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-slate-800 text-slate-400"
                          }`}>
                            {u.metrics.botMode === "FULL_AUTO" ? "AUTO" : u.metrics.botMode === "SEMI_AUTO" ? "SEMI" : "OFF"}
                          </span>
                          {(u.metrics as any).openPositionsCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[9px]">
                              {(u.metrics as any).openPositionsCount} open
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {u.metrics.connectedAccounts.join(" • ")}
                        </div>
                        {(u.metrics as any).lastIssue && (
                          <div className="text-[10px] text-rose-300 truncate max-w-[240px]" title={(u.metrics as any).lastIssue}>
                            ⚠ {(u.metrics as any).lastIssue}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono">
                        <div className="text-white font-semibold">${u.metrics.balance.toFixed(2)}</div>
                        <div className="text-[10px] text-slate-400">Eq ${u.metrics.equity.toFixed(2)}</div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-emerald-400 font-semibold">
                        +${u.metrics.totalEarned.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-rose-400 font-semibold">
                        -${u.metrics.totalLost.toFixed(2)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono font-bold ${
                          u.metrics.netPnl >= 0 ? "text-emerald-300" : "text-rose-300"
                        }`}
                      >
                        {u.metrics.netPnl >= 0 ? "+" : ""}${u.metrics.netPnl.toFixed(2)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditing(u);
                              setEName(u.name);
                              setEEmail(u.email);
                              setEUsername(u.username);
                              setEStatus(u.status);
                              setENewPassword("");
                              setENotes(u.adminNotes || "");
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <KeyRound className="w-3 h-3" />
                            <span>Edit / Pass</span>
                          </button>
                          {u.role !== "ADMIN" && (
                            <button
                              type="button"
                              disabled={busyId !== null}
                              onClick={() => {
                                if (window.confirm(`Delete user ${u.name} (${u.email})?`)) {
                                  void runAction({ action: "delete", userId: u.id }, `Deleted ${u.name}`);
                                }
                              }}
                              className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 disabled:opacity-50"
                              title="Delete User"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Create User Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0d1424] border border-slate-800 rounded-2xl max-w-md w-full p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-amber-400" />
                <span>Create Gold User Account</span>
              </h3>
              <button onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-white">
                ✕
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Full Name</label>
                <input
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Username</label>
                <input
                  value={cUsername}
                  onChange={(e) => setCUsername(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Email</label>
                <input
                  type="email"
                  value={cEmail}
                  onChange={(e) => setCEmail(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Password (min 8 chars)</label>
                <input
                  type="password"
                  value={cPassword}
                  onChange={(e) => setCPassword(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Initial Status</label>
                <select
                  value={cStatus}
                  onChange={(e) => setCStatus(e.target.value as any)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                >
                  <option value="ACTIVE">ACTIVE (Approved immediately)</option>
                  <option value="PENDING">PENDING</option>
                </select>
              </div>
            </div>
            <button
              type="button"
              disabled={busyId !== null}
              onClick={async () => {
                const ok = await runAction(
                  { action: "create", name: cName, username: cUsername, email: cEmail, password: cPassword, status: cStatus },
                  `Created user ${cName}`
                );
                if (ok) {
                  setShowCreate(false);
                  setCName("");
                  setCUsername("");
                  setCEmail("");
                  setCPassword("");
                }
              }}
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold transition disabled:opacity-50"
            >
              Create Account
            </button>
          </div>
        </div>
      )}

      {/* Edit User / Change Password Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0d1424] border border-slate-800 rounded-2xl max-w-md w-full p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Edit Account: {editing.name}</h3>
              <button onClick={() => setEditing(null)} className="text-slate-400 hover:text-white">
                ✕
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Name</label>
                <input
                  value={eName}
                  onChange={(e) => setEName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Username</label>
                  <input
                    value={eUsername}
                    onChange={(e) => setEUsername(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Status</label>
                  <select
                    disabled={editing.role === "ADMIN"}
                    value={eStatus}
                    onChange={(e) => setEStatus(e.target.value as any)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white disabled:opacity-50"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="PENDING">PENDING</option>
                    <option value="SUSPENDED">SUSPENDED</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Email</label>
                <input
                  type="email"
                  value={eEmail}
                  onChange={(e) => setEEmail(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  New Password (leave blank to keep current)
                </label>
                <input
                  type="password"
                  value={eNewPassword}
                  onChange={(e) => setENewPassword(e.target.value)}
                  placeholder="Min 8 characters"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Admin Notes</label>
                <input
                  value={eNotes}
                  onChange={(e) => setENotes(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                />
              </div>
            </div>
            <div className="flex gap-2">
              {editing.locked && (
                <button
                  type="button"
                  onClick={async () => {
                    await runAction({ action: "update", userId: editing.id, unlock: true }, `Unlocked ${editing.name}`);
                    setEditing(null);
                  }}
                  className="px-3 py-2 rounded-xl bg-sky-500/20 border border-sky-500/40 text-sky-300 font-semibold"
                >
                  Unlock
                </button>
              )}
              <button
                type="button"
                disabled={busyId !== null}
                onClick={async () => {
                  const ok = await runAction(
                    {
                      action: "update",
                      userId: editing.id,
                      name: eName,
                      email: eEmail,
                      username: eUsername,
                      status: eStatus,
                      newPassword: eNewPassword || undefined,
                      adminNotes: eNotes,
                    },
                    `Updated ${eName}`
                  );
                  if (ok) setEditing(null);
                }}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold transition disabled:opacity-50"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
