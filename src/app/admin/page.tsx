"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  Wallet,
  X,
} from "lucide-react";

interface BinarySummary {
  accountMode: string;
  autoTradeEnabled: boolean;
  stakeUsd: number;
  balance: number;
  openContracts: number;
  closedTrades: number;
  wins: number;
  losses: number;
  netPnl: number;
  lastActivityAt: string | null;
}

interface UserRow {
  id: string;
  username: string;
  name: string;
  email: string;
  role: "ADMIN" | "USER";
  status: "ACTIVE" | "SUSPENDED" | "PENDING";
  botAccess: boolean;
  limits: {
    maxStakeUsd: number;
    maxDailyLossUsd: number;
    maxMartingaleSteps: number;
    maxOpenTrades: number;
  };
  referralCode: string;
  referredBy: string;
  notes: string;
  createdAt: string;
  lastLoginAt: string | null;
  loginCount: number;
  locked: boolean;
  binary: BinarySummary | null;
}

interface AuditRow {
  id: string;
  actorUsername: string;
  action: string;
  targetUsername?: string;
  detail?: string;
  timestamp: string;
}

interface FormState {
  name: string;
  username: string;
  email: string;
  password: string;
  role: "ADMIN" | "USER";
  status: "ACTIVE" | "SUSPENDED" | "PENDING";
  botAccess: boolean;
  referredBy: string;
  notes: string;
  maxStakeUsd: number;
  maxDailyLossUsd: number;
  maxMartingaleSteps: number;
  maxOpenTrades: number;
}

const EMPTY_FORM: FormState = {
  name: "",
  username: "",
  email: "",
  password: "",
  role: "USER",
  status: "ACTIVE",
  botAccess: true,
  referredBy: "",
  notes: "",
  maxStakeUsd: 25,
  maxDailyLossUsd: 100,
  maxMartingaleSteps: 3,
  maxOpenTrades: 5,
};

function money(n: number): string {
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;
}

function shortDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

const inputClass =
  "w-full rounded-lg bg-[#090d16] border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none";
const labelClass = "text-[11px] font-semibold uppercase tracking-wider text-slate-400";

export default function AdminPage() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserRow | null>(null);
  const [desk, setDesk] = useState<any | null>(null);
  const [deskUser, setDeskUser] = useState<UserRow | null>(null);
  const [deskBusy, setDeskBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/users", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        return;
      }
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Failed to load users");
      setUsers(data.users || []);
      setAudit(data.audit || []);
      setForbidden(false);
    } catch (err: any) {
      setError(err?.message || "Failed to load users");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) =>
      [u.name, u.username, u.email, u.role, u.status].some((v) =>
        String(v || "").toLowerCase().includes(q)
      )
    );
  }, [users, query]);

  const stats = useMemo(() => {
    const total = users.length;
    const active = users.filter((u) => u.status === "ACTIVE").length;
    const withBot = users.filter((u) => u.botAccess).length;
    const pending = users.filter((u) => u.status === "PENDING").length;
    const balance = users.reduce((sum, u) => sum + Number(u.binary?.balance || 0), 0);
    const netPnl = users.reduce((sum, u) => sum + Number(u.binary?.netPnl || 0), 0);
    return { total, active, withBot, pending, balance, netPnl };
  }, [users]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (u: UserRow) => {
    setEditing(u);
    setForm({
      name: u.name,
      username: u.username,
      email: u.email,
      password: "",
      role: u.role,
      status: u.status,
      botAccess: u.botAccess,
      referredBy: u.referredBy,
      notes: u.notes,
      maxStakeUsd: u.limits?.maxStakeUsd ?? 25,
      maxDailyLossUsd: u.limits?.maxDailyLossUsd ?? 100,
      maxMartingaleSteps: u.limits?.maxMartingaleSteps ?? 3,
      maxOpenTrades: u.limits?.maxOpenTrades ?? 5,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const submitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        username: form.username.trim(),
        email: form.email.trim(),
        role: form.role,
        status: form.status,
        botAccess: form.botAccess,
        referredBy: form.referredBy.trim(),
        notes: form.notes,
        limits: {
          maxStakeUsd: Number(form.maxStakeUsd),
          maxDailyLossUsd: Number(form.maxDailyLossUsd),
          maxMartingaleSteps: Number(form.maxMartingaleSteps),
          maxOpenTrades: Number(form.maxOpenTrades),
        },
      };
      if (form.password.trim()) payload.password = form.password.trim();
      if (!editing && !form.password.trim()) {
        setFormError("A password is required for a new account.");
        return;
      }

      const res = await fetch(
        editing ? `/api/admin/users/${encodeURIComponent(editing.id)}` : "/api/admin/users",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Request failed");
      setModalOpen(false);
      await load();
    } catch (err: any) {
      setFormError(err?.message || "Request failed");
    } finally {
      setBusy(false);
    }
  };

  const approveUser = async (u: UserRow) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(u.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ACTIVE", botAccess: true }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Approval failed");
      await load();
    } catch (err: any) {
      setError(err?.message || "Approval failed");
    } finally {
      setBusy(false);
    }
  };

  const openDesk = async (u: UserRow) => {
    setDeskUser(u);
    setDesk({ loading: true });
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(u.id)}/desk`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Could not load desk");
      setDesk(data);
    } catch (err: any) {
      setDesk({ error: err?.message || "Could not load desk" });
    }
  };

  const toggleDesk = async (pause: boolean) => {
    if (!deskUser) return;
    setDeskBusy(true);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(deskUser.id)}/desk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: pause ? "pause" : "resume" }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Action failed");
      await openDesk(deskUser);
      await load();
    } catch (err: any) {
      setDesk({ ...(desk || {}), error: err?.message || "Action failed" });
    } finally {
      setDeskBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(deleteTarget.id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Delete failed");
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      setError(err?.message || "Delete failed");
    } finally {
      setBusy(false);
    }
  };

  if (forbidden) {
    return (
      <div className="min-h-screen bg-[#090d16] flex items-center justify-center p-6">
        <div className="max-w-sm text-center space-y-3 rounded-2xl border border-rose-500/30 bg-rose-500/5 p-6">
          <ShieldCheck className="w-8 h-8 text-rose-400 mx-auto" />
          <h1 className="text-lg font-bold text-white">Administrator access required</h1>
          <p className="text-xs text-slate-400">
            This account is not an administrator. The server rejected the request.
          </p>
          <Link href="/binary-trading" className="inline-block text-xs text-sky-400 hover:text-sky-300">
            Go to the binary desk
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="p-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
              title="Back to dashboard"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-sky-400" />
                Admin Console
              </h1>
              <p className="text-xs text-slate-400">
                Accounts, referral access and per-user binary trading desks.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void load()}
              className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              onClick={openCreate}
              className="px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              New user
            </button>
          </div>
        </header>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: "Accounts", value: String(stats.total), icon: Users, tone: "text-sky-400" },
            { label: "Active", value: String(stats.active), icon: CheckCircle2, tone: "text-emerald-400" },
            { label: "Pending approval", value: String(stats.pending), icon: AlertTriangle, tone: stats.pending > 0 ? "text-amber-400" : "text-slate-400" },
            { label: "Bot enabled", value: String(stats.withBot), icon: Bot, tone: "text-cyan-400" },
            { label: "Combined P&L", value: money(stats.netPnl), icon: Wallet, tone: stats.netPnl >= 0 ? "text-emerald-400" : "text-rose-400" },
          ].map((s) => (
            <div key={s.label} className="rounded-2xl border border-slate-800 bg-[#0f172a] p-4">
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-slate-500">
                <s.icon className={`w-3.5 h-3.5 ${s.tone}`} />
                {s.label}
              </div>
              <div className={`mt-1.5 text-xl font-bold ${s.tone}`}>{s.value}</div>
            </div>
          ))}
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" />
            {error}
          </div>
        )}

        <div className="rounded-2xl border border-slate-800 bg-[#0f172a] overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-4 border-b border-slate-800">
            <div className="relative w-full sm:max-w-xs">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name, username, email…"
                className="w-full rounded-lg bg-[#090d16] border border-slate-700 pl-9 pr-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div className="text-xs text-slate-500">
              Combined balance across desktops: <span className="text-slate-300 font-mono">{money(stats.balance)}</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-800">
                  <th className="px-4 py-2.5 font-semibold">Account</th>
                  <th className="px-4 py-2.5 font-semibold">Role</th>
                  <th className="px-4 py-2.5 font-semibold">Bot</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Balance</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Trades</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Net P&L</th>
                  <th className="px-4 py-2.5 font-semibold">Last login</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading && users.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-500 text-xs">
                      <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                      Loading accounts…
                    </td>
                  </tr>
                )}
                {!loading && filtered.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-500 text-xs">
                      No accounts match this search.
                    </td>
                  </tr>
                )}
                {filtered.map((u) => (
                  <tr key={u.id} className="border-b border-slate-800/60 hover:bg-slate-900/40">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-white flex items-center gap-2">
                        {u.name}
                        {u.status === "SUSPENDED" && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-rose-500/15 text-rose-300 border border-rose-500/30">
                            suspended
                          </span>
                        )}
                        {u.status === "PENDING" && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            pending approval
                          </span>
                        )}
                        {u.locked && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            locked
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">@{u.username}</div>
                      {u.email && <div className="text-[11px] text-slate-500">{u.email}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          u.role === "ADMIN"
                            ? "bg-sky-500/15 text-sky-300 border-sky-500/30"
                            : "bg-slate-800 text-slate-400 border-slate-700"
                        }`}
                      >
                        {u.role}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-[11px] font-semibold ${
                          u.botAccess ? "text-emerald-400" : "text-slate-500"
                        }`}
                      >
                        {u.botAccess ? "Enabled" : "Locked"}
                      </span>
                      {u.binary?.autoTradeEnabled && (
                        <div className="text-[10px] text-cyan-400 flex items-center gap-1">
                          <Activity className="w-3 h-3" /> auto-trading
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs">{money(u.binary?.balance || 0)}</td>
                    <td className="px-4 py-3 text-right text-xs">
                      <div>{u.binary?.closedTrades ?? 0}</div>
                      <div className="text-[10px] text-slate-500">
                        {u.binary ? `${u.binary.wins}W / ${u.binary.losses}L` : "—"}
                      </div>
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono text-xs ${
                        (u.binary?.netPnl || 0) >= 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {money(u.binary?.netPnl || 0)}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-slate-400">
                      {shortDate(u.lastLoginAt)}
                      <div className="text-[10px] text-slate-600">{u.loginCount} sign-ins</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {u.status === "PENDING" && (
                          <button
                            onClick={() => approveUser(u)}
                            className="px-2 py-1 rounded-lg text-[10px] font-bold bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30"
                            title="Approve this registration"
                          >
                            Approve
                          </button>
                        )}
                        <button
                          onClick={() => openDesk(u)}
                          className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
                          title="Support view"
                        >
                          <Activity className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => openEdit(u)}
                          className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
                          title="Edit user"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(u)}
                          className="p-1.5 rounded-lg bg-slate-900 border border-rose-500/30 text-rose-400 hover:text-rose-300"
                          title="Delete user"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">Recent admin activity</h2>
          {audit.length === 0 ? (
            <p className="text-xs text-slate-500">No admin actions recorded yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {audit.slice(0, 10).map((a) => (
                <li key={a.id} className="text-[11px] text-slate-400 flex flex-wrap gap-1.5">
                  <span className="text-slate-300 font-semibold">{a.actorUsername}</span>
                  <span className="text-sky-400">{a.action}</span>
                  {a.targetUsername && <span>→ @{a.targetUsername}</span>}
                  {a.detail && <span className="text-slate-500">({a.detail})</span>}
                  <span className="text-slate-600">{shortDate(a.timestamp)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="fixed inset-0 bg-black/80" onClick={() => !busy && setModalOpen(false)} />
          <form
            onSubmit={submitForm}
            className="relative w-full max-w-lg rounded-2xl border border-slate-700 bg-[#0f172a] shadow-2xl z-10 my-8"
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-white">
                  {editing ? `Edit @${editing.username}` : "Create account"}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {editing
                    ? "Changes apply immediately; password changes sign out other devices."
                    : "New accounts get their own isolated binary trading desk."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !busy && setModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-4 space-y-3 max-h-[70vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>Full name</label>
                  <input
                    className={inputClass}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Jane Trader"
                    required
                  />
                </div>
                <div>
                  <label className={labelClass}>Username</label>
                  <input
                    className={inputClass}
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    placeholder="janetrader"
                    required
                  />
                </div>
              </div>

              <div>
                <label className={labelClass}>Email</label>
                <input
                  className={inputClass}
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="jane@example.com"
                />
              </div>

              <div>
                <label className={labelClass}>
                  {editing ? "New password (leave blank to keep)" : "Password"}
                </label>
                <input
                  className={inputClass}
                  type="text"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder={editing ? "••••••••" : "At least 6 characters"}
                  autoComplete="new-password"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>Role</label>
                  <select
                    className={inputClass}
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value as "ADMIN" | "USER" })}
                  >
                    <option value="USER">User</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Status</label>
                  <select
                    className={inputClass}
                    value={form.status}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        status: e.target.value as "ACTIVE" | "SUSPENDED" | "PENDING",
                      })
                    }
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="SUSPENDED">Suspended</option>
                    <option value="PENDING">Pending approval</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 rounded-lg border border-slate-700 bg-[#090d16] px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.botAccess}
                  onChange={(e) => setForm({ ...form, botAccess: e.target.checked })}
                  className="accent-sky-500"
                />
                <span className="text-xs text-slate-300">Allow binary bot access</span>
              </label>

              <div className="rounded-xl border border-slate-700 bg-[#090d16] p-3 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Risk ceilings (enforced server-side)
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={labelClass}>Max stake $</label>
                    <input
                      className={inputClass}
                      type="number"
                      step="0.5"
                      min={0.5}
                      value={form.maxStakeUsd}
                      onChange={(e) => setForm({ ...form, maxStakeUsd: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Max daily loss $</label>
                    <input
                      className={inputClass}
                      type="number"
                      step="1"
                      min={1}
                      value={form.maxDailyLossUsd}
                      onChange={(e) => setForm({ ...form, maxDailyLossUsd: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Max martingale steps</label>
                    <input
                      className={inputClass}
                      type="number"
                      step="1"
                      min={1}
                      max={5}
                      value={form.maxMartingaleSteps}
                      onChange={(e) =>
                        setForm({ ...form, maxMartingaleSteps: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Max open trades</label>
                    <input
                      className={inputClass}
                      type="number"
                      step="1"
                      min={1}
                      max={15}
                      value={form.maxOpenTrades}
                      onChange={(e) => setForm({ ...form, maxOpenTrades: Number(e.target.value) })}
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className={labelClass}>Referred by (referral code)</label>
                <input
                  className={inputClass}
                  value={form.referredBy}
                  onChange={(e) => setForm({ ...form, referredBy: e.target.value })}
                  placeholder="e.g. A1B2C3D4"
                />
              </div>

              <div>
                <label className={labelClass}>Admin notes</label>
                <textarea
                  className={`${inputClass} min-h-[64px]`}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Internal note about this account"
                />
              </div>

              {formError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {formError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-800 px-5 py-3">
              <button
                type="button"
                onClick={() => !busy && setModalOpen(false)}
                className="px-3 py-2 rounded-lg bg-slate-800 text-xs font-semibold text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white disabled:opacity-50 flex items-center gap-1.5"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {editing ? "Save changes" : "Create account"}
              </button>
            </div>
          </form>
        </div>
      )}

      {deskUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/80" onClick={() => setDesk(null)} />
          <div className="relative w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border border-slate-700 bg-[#0f172a] shadow-2xl">
            <div className="flex items-start justify-between gap-3 p-4 border-b border-slate-800 sticky top-0 bg-[#0f172a]">
              <div>
                <h3 className="text-sm font-bold text-white">
                  {deskUser.name} <span className="text-slate-500 font-mono text-xs">@{deskUser.username}</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  Read-only support view · tenant {deskUser.id.slice(0, 10)}
                </p>
              </div>
              <button onClick={() => setDesk(null)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              {desk?.loading && (
                <div className="text-xs text-slate-400 flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading desk…
                </div>
              )}
              {desk?.error && (
                <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2">
                  {desk.error}
                </div>
              )}
              {desk && !desk.loading && !desk.error && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="rounded-lg bg-[#090d16] border border-slate-800 p-2.5">
                      <div className="text-[10px] uppercase text-slate-500">Balance</div>
                      <div className="text-sm font-mono text-white">{money(desk.summary.balance)}</div>
                    </div>
                    <div className="rounded-lg bg-[#090d16] border border-slate-800 p-2.5">
                      <div className="text-[10px] uppercase text-slate-500">Today P&L</div>
                      <div className={`text-sm font-mono ${desk.summary.todayNetPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {money(desk.summary.todayNetPnl)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#090d16] border border-slate-800 p-2.5">
                      <div className="text-[10px] uppercase text-slate-500">Open</div>
                      <div className="text-sm font-mono text-white">{desk.summary.openContracts}</div>
                    </div>
                    <div className="rounded-lg bg-[#090d16] border border-slate-800 p-2.5">
                      <div className="text-[10px] uppercase text-slate-500">Auto-trade</div>
                      <div className={`text-sm font-bold ${desk.config.autoTradeEnabled ? "text-emerald-400" : "text-slate-400"}`}>
                        {desk.config.autoTradeEnabled ? "ON" : "PAUSED"}
                      </div>
                    </div>
                  </div>

                  <div className="text-[11px] text-slate-400 space-y-0.5">
                    <div>Mode: <span className="text-slate-200">{desk.config.accountMode}</span> · stake <span className="text-slate-200">${desk.config.stakeUsd}</span> · max stake <span className="text-slate-200">${desk.config.maxSingleStakeUsd}</span></div>
                    <div>Market scope: <span className="text-slate-200">{desk.config.tradeMarketScope}</span> · sessions: <span className="text-slate-200">{(desk.config.tradingSessions || []).join(", ")}</span></div>
                    {desk.state.riskHalt && (
                      <div className="text-amber-300">Risk pause: {desk.state.riskHalt.reason}</div>
                    )}
                    {desk.state.noTradeReason && (
                      <div className="text-slate-500">Idle: {desk.state.noTradeReason}</div>
                    )}
                  </div>

                  {desk.openContracts?.length > 0 && (
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">Open contracts</div>
                      <div className="space-y-1">
                        {desk.openContracts.map((c: any) => (
                          <div key={c.id} className="flex justify-between text-[11px] bg-[#090d16] border border-slate-800 rounded-lg px-2 py-1.5">
                            <span className="text-slate-300">{c.direction} {c.symbol} ({c.timeframe})</span>
                            <span className="font-mono text-slate-400">${c.stakeUsd} · {c.durationMinutes}m</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">Recent settled trades</div>
                    {desk.closedTrades?.length ? (
                      <div className="space-y-1 max-h-48 overflow-y-auto">
                        {desk.closedTrades.map((t: any) => (
                          <div key={t.id} className="flex justify-between text-[11px] bg-[#090d16] border border-slate-800 rounded-lg px-2 py-1.5">
                            <span className="text-slate-300">{t.direction} {t.symbol} · {t.result}</span>
                            <span className={`font-mono ${t.netPnlUsd >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                              {t.netPnlUsd >= 0 ? "+" : ""}{money(t.netPnlUsd)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500">No settled trades yet.</p>
                    )}
                  </div>

                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                    <button
                      onClick={() => void toggleDesk(desk.config.autoTradeEnabled)}
                      disabled={deskBusy}
                      className={`px-3 py-2 rounded-lg text-xs font-bold text-white disabled:opacity-50 ${
                        desk.config.autoTradeEnabled
                          ? "bg-rose-600 hover:bg-rose-500"
                          : "bg-emerald-600 hover:bg-emerald-500"
                      }`}
                    >
                      {desk.config.autoTradeEnabled ? "Pause this desk" : "Resume this desk"}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/80" onClick={() => !busy && setDeleteTarget(null)} />
          <div className="relative w-full max-w-sm rounded-2xl border border-rose-500/30 bg-[#0f172a] p-5 z-10 space-y-3">
            <h3 className="text-sm font-bold text-white">Delete @{deleteTarget.username}?</h3>
            <p className="text-xs text-slate-400">
              The account can no longer sign in. Its binary trading history stays archived under the
              deleted workspace.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-2 rounded-lg bg-slate-800 text-xs font-semibold text-slate-300"
              >
                Cancel
              </button>
              <button
                onClick={() => void confirmDelete()}
                disabled={busy}
                className="px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white disabled:opacity-50 flex items-center gap-1.5"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
