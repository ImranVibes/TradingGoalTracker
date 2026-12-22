"use client";

import React, { useEffect, useState, useCallback } from "react";
import {
  Bot,
  Plus,
  Trash2,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Eye,
  Play,
  ShieldCheck,
  Edit3,
  Power,
  RotateCcw,
} from "lucide-react";

interface AiProviderPublic {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  supportsVision: boolean;
  enabled: boolean;
  priority: number;
  rateLimitPerMin: number;
  dailyLimit: number;
  cooldownUntil: number;
  requestsToday: number;
  dayKey: string;
  lastLatencyMs: number | null;
  lastStatus: number | null;
  lastError: string | null;
  lastUsedAt: number | null;
  totalCalls: number;
  totalFailures: number;
  hasKey: boolean;
  apiKeyMasked: string;
}

interface AiConfigPublic {
  gateEnabled: boolean;
  failOpen: boolean;
  minConfidence: number;
  timeoutMs: number;
  maxRetriesPerProvider: number;
  providers: AiProviderPublic[];
}

interface AiPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  supportsVision: boolean;
  rateLimitPerMin: number;
  dailyLimit: number;
  note: string;
}

const EMPTY_FORM = {
  id: "",
  label: "",
  baseUrl: "",
  apiKey: "",
  model: "",
  supportsVision: false,
  enabled: true,
  priority: 10,
  rateLimitPerMin: 20,
  dailyLimit: 0,
};

export default function GoldAiProvidersTab() {
  const [config, setConfig] = useState<AiConfigPublic | null>(null);
  const [presets, setPresets] = useState<AiPreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [testLog, setTestLog] = useState<any | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/gold-portal/ai-providers", { cache: "no-store" });
      const data = await res.json();
      if (data.success) {
        setConfig(data.config);
        setPresets(data.presets || []);
      } else {
        setToast({ ok: false, msg: data.error || "Failed to load AI providers" });
      }
    } catch (e: any) {
      setToast({ ok: false, msg: e?.message || "Network error" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const callAction = async (payload: Record<string, any>, busyKey: string, successMsg?: string) => {
    setBusy(busyKey);
    setToast(null);
    try {
      const res = await fetch("/api/gold-portal/ai-providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data.success) {
        setToast({ ok: false, msg: data.error || "Request failed" });
        return null;
      }
      if (data.config) setConfig(data.config);
      if (data.testResult) setTestLog(data.testResult);
      if (successMsg) setToast({ ok: true, msg: successMsg });
      return data;
    } catch (e: any) {
      setToast({ ok: false, msg: e?.message || "Network error" });
      return null;
    } finally {
      setBusy(null);
    }
  };

  const applyPreset = (p: AiPreset) => {
    const nextPri = (config?.providers.length || 0) * 10 + 10;
    setForm({
      id: "",
      label: p.label,
      baseUrl: p.baseUrl,
      apiKey: "",
      model: p.model,
      supportsVision: p.supportsVision,
      enabled: true,
      priority: nextPri,
      rateLimitPerMin: p.rateLimitPerMin,
      dailyLimit: p.dailyLimit,
    });
    setFormOpen(true);
  };

  const startEdit = (p: AiProviderPublic) => {
    setForm({
      id: p.id,
      label: p.label,
      baseUrl: p.baseUrl,
      apiKey: "",
      model: p.model,
      supportsVision: p.supportsVision,
      enabled: p.enabled,
      priority: p.priority,
      rateLimitPerMin: p.rateLimitPerMin,
      dailyLimit: p.dailyLimit,
    });
    setFormOpen(true);
  };

  const submitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await callAction(
      { action: "upsert_provider", provider: form },
      "save_provider",
      form.id ? "Provider updated" : "Provider saved"
    );
    if (res) {
      setFormOpen(false);
      setForm({ ...EMPTY_FORM });
    }
  };

  if (loading && !config) {
    return (
      <div className="p-6 text-center text-xs text-slate-400">
        Loading AI Provider pool...
      </div>
    );
  }

  const now = Date.now();

  return (
    <div className="space-y-4 p-3 text-xs text-slate-200">
      {/* Header / Global Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/70 p-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-cyan-500/15 text-cyan-400">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 font-semibold text-slate-100">
              Multi-Provider AI Gate
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                  config?.gateEnabled
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-slate-700/60 text-slate-400"
                }`}
              >
                {config?.gateEnabled ? "ON" : "OFF (Safe)"}
              </span>
            </div>
            <div className="text-[11px] text-slate-400">
              Save multiple API keys with automatic retry, rate-limiting, cooldowns & failover.
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!!busy || !config}
            onClick={() =>
              config &&
              callAction(
                { action: "save_settings", gateEnabled: !config.gateEnabled },
                "toggle_gate",
                config.gateEnabled ? "AI Gate disabled" : "AI Gate enabled"
              )
            }
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-medium transition ${
              config?.gateEnabled
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            <Power className="h-3.5 w-3.5" />
            {config?.gateEnabled ? "Disable Gate" : "Enable Gate"}
          </button>

          <button
            type="button"
            disabled={!!busy}
            onClick={() => callAction({ action: "test_failover" }, "test_failover")}
            className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 font-medium text-cyan-300 hover:bg-cyan-500/25"
          >
            <Play className="h-3.5 w-3.5" />
            {busy === "test_failover" ? "Testing..." : "Test Failover"}
          </button>

          <button
            type="button"
            onClick={() => {
              setForm({ ...EMPTY_FORM, priority: (config?.providers.length || 0) * 10 + 10 });
              setFormOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-2.5 py-1.5 font-semibold text-slate-950 hover:bg-amber-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Key / Model
          </button>
        </div>
      </div>

      {/* Global Tuning Row */}
      {config && (
        <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-800 bg-slate-900/50 p-2.5 sm:grid-cols-4">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Fail Mode</span>
            <select
              value={config.failOpen ? "open" : "closed"}
              onChange={(e) =>
                callAction({ action: "save_settings", failOpen: e.target.value === "open" }, "save_fail")
              }
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
            >
              <option value="open">Fail-Open (Allow on 429)</option>
              <option value="closed">Fail-Closed (Block on 429)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Min Confidence %</span>
            <input
              type="number"
              min={0}
              max={100}
              defaultValue={config.minConfidence}
              onBlur={(e) =>
                callAction(
                  { action: "save_settings", minConfidence: Number(e.target.value) },
                  "save_conf"
                )
              }
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Timeout (ms)</span>
            <input
              type="number"
              min={2000}
              max={30000}
              step={500}
              defaultValue={config.timeoutMs}
              onBlur={(e) =>
                callAction(
                  { action: "save_settings", timeoutMs: Number(e.target.value) },
                  "save_timeout"
                )
              }
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Retries / Provider</span>
            <input
              type="number"
              min={0}
              max={4}
              defaultValue={config.maxRetriesPerProvider}
              onBlur={(e) =>
                callAction(
                  { action: "save_settings", maxRetriesPerProvider: Number(e.target.value) },
                  "save_retry"
                )
              }
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
            />
          </label>
        </div>
      )}

      {/* Toast / Test Result */}
      {toast && (
        <div
          className={`flex items-center gap-2 rounded-md border px-3 py-2 ${
            toast.ok
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-rose-500/30 bg-rose-500/10 text-rose-300"
          }`}
        >
          {toast.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
          <span>{toast.msg}</span>
        </div>
      )}

      {testLog && (
        <div className="rounded-md border border-slate-700 bg-slate-950/80 p-2.5">
          <div className="mb-1 flex items-center justify-between font-medium">
            <span className={testLog.ok ? "text-emerald-400" : "text-rose-400"}>
              {testLog.ok
                ? `Test OK via ${testLog.providerLabel} (${testLog.model}) in ${testLog.latencyMs}ms`
                : `Test Failed: ${testLog.error}`}
            </span>
            <button onClick={() => setTestLog(null)} className="text-slate-400 hover:text-slate-200">
              Close
            </button>
          </div>
          {Array.isArray(testLog.attempts) && testLog.attempts.length > 0 && (
            <div className="space-y-0.5 text-[11px] text-slate-400">
              {testLog.attempts.map((a: any, idx: number) => (
                <div key={idx}>
                  {idx + 1}. {a.provider} — HTTP {a.status ?? "ERR"} ({a.latencyMs}ms)
                  {a.error ? ` • ${a.error}` : " • OK"}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Quick Presets */}
      <div>
        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Quick Add Preset
        </div>
        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p)}
              title={p.note}
              className="rounded border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-[11px] text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300"
            >
              + {p.label}
              {p.supportsVision ? " 👁" : ""}
            </button>
          ))}
        </div>
      </div>

      {/* Add / Edit Form */}
      {formOpen && (
        <form
          onSubmit={submitForm}
          className="space-y-2.5 rounded-lg border border-amber-500/40 bg-slate-900 p-3"
        >
          <div className="flex items-center justify-between font-semibold text-amber-300">
            <span>{form.id ? "Edit AI Provider" : "Add AI Provider / API Key"}</span>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="text-slate-400 hover:text-slate-200"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              required
              placeholder="Label (e.g. Groq Fast #1)"
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
            />
            <input
              required
              placeholder="Model (e.g. llama-3.3-70b-versatile)"
              value={form.model}
              onChange={(e) => setForm({ ...form, model: e.target.value })}
              className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
            />
            <input
              required
              placeholder="Base URL (e.g. https://api.groq.com/openai/v1)"
              value={form.baseUrl}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
              className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
            />
            <input
              type="password"
              placeholder={form.id ? "API Key (leave blank to keep saved)" : "API Key (stored server-side only)"}
              value={form.apiKey}
              onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
              className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
            />
            <div className="grid grid-cols-3 gap-2">
              <label className="flex flex-col gap-0.5 text-[10px] text-slate-400">
                Priority
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-slate-400">
                RPM Cap
                <input
                  type="number"
                  min={0}
                  max={600}
                  value={form.rateLimitPerMin}
                  onChange={(e) => setForm({ ...form, rateLimitPerMin: Number(e.target.value) })}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-slate-400">
                Daily Cap
                <input
                  type="number"
                  min={0}
                  max={1000000}
                  value={form.dailyLimit}
                  onChange={(e) => setForm({ ...form, dailyLimit: Number(e.target.value) })}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                />
              </label>
            </div>
            <div className="flex items-center gap-4 pt-3">
              <label className="inline-flex items-center gap-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={form.supportsVision}
                  onChange={(e) => setForm({ ...form, supportsVision: e.target.checked })}
                />
                <Eye className="h-3.5 w-3.5 text-cyan-400" />
                Supports Screenshots (Vision)
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                />
                Enabled
              </label>
            </div>
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
              <ShieldCheck className="h-3 w-3 text-emerald-400" />
              Keys are masked on read and never exposed in browser logs.
            </span>
            <button
              type="submit"
              disabled={busy === "save_provider"}
              className="rounded-md bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-amber-400"
            >
              {busy === "save_provider" ? "Saving..." : "Save Provider"}
            </button>
          </div>
        </form>
      )}

      {/* Saved Providers List */}
      <div className="space-y-2">
        {config && config.providers.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 p-6 text-center text-slate-400">
            No AI providers saved yet. Click a preset above or <strong>+ Add Key / Model</strong> to start.
          </div>
        ) : (
          config?.providers.map((p) => {
            const onCooldown = p.cooldownUntil > now;
            const cdSec = onCooldown ? Math.ceil((p.cooldownUntil - now) / 1000) : 0;
            return (
              <div
                key={p.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 ${
                  p.enabled
                    ? "border-slate-800 bg-slate-900/70"
                    : "border-slate-800/50 bg-slate-950/50 opacity-60"
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-amber-300">
                      P{p.priority}
                    </span>
                    <span className="font-semibold text-slate-100">{p.label}</span>
                    {p.supportsVision && (
                      <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] text-cyan-300">
                        VISION
                      </span>
                    )}
                    {onCooldown && (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300">
                        COOLDOWN {cdSec}s
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[11px] text-slate-400">
                    <span className="font-mono text-slate-300">{p.model}</span> • Key:{" "}
                    <span className="font-mono">{p.hasKey ? p.apiKeyMasked : "none"}</span> •{" "}
                    {p.requestsToday}
                    {p.dailyLimit > 0 ? `/${p.dailyLimit}` : ""} today
                    {p.rateLimitPerMin > 0 ? ` • ${p.rateLimitPerMin} RPM` : ""}
                    {p.lastLatencyMs !== null ? ` • ${p.lastLatencyMs}ms` : ""}
                  </div>
                  {p.lastError && (
                    <div className="truncate text-[10px] text-rose-400">Last error: {p.lastError}</div>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => callAction({ action: "test_provider", id: p.id }, `test_${p.id}`)}
                    className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-cyan-300 hover:bg-slate-700"
                    title="Test this provider"
                  >
                    {busy === `test_${p.id}` ? <RefreshCw className="h-3 w-3 animate-spin" /> : "Test"}
                  </button>
                  {onCooldown && (
                    <button
                      type="button"
                      onClick={() => callAction({ action: "reset_cooldown", id: p.id }, `cd_${p.id}`)}
                      className="rounded border border-slate-700 bg-slate-800 p-1 text-amber-300 hover:bg-slate-700"
                      title="Reset cooldown"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      callAction({ action: "toggle_provider", id: p.id, enabled: !p.enabled }, `tg_${p.id}`)
                    }
                    className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                  >
                    {p.enabled ? "Off" : "On"}
                  </button>
                  <button
                    type="button"
                    onClick={() => startEdit(p)}
                    className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                    title="Edit"
                  >
                    <Edit3 className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      callAction({ action: "delete_provider", id: p.id }, `del_${p.id}`, "Provider deleted")
                    }
                    className="rounded border border-rose-500/30 bg-rose-500/10 p-1 text-rose-400 hover:bg-rose-500/20"
                    title="Delete"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
