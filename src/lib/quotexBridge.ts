import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { getSettingValue, setSettingValue } from "./db";
import { currentBinaryTenant, tenantKey } from "./tenant";

/**
 * Quotex bridge config + process manager.
 *
 * The Quotex desk is fully separate from Deriv and Pocket Option: it owns its own
 * tenant (`<user>__qx`), its own bridge process (scripts/quotex_bridge.py on :8766)
 * and its own SSID store.
 */

export type QuotexAccountMode = "DEMO" | "REAL";

export interface QuotexTenantConfig {
  accountMode: QuotexAccountMode;
  ssid: string;
  ssids: Partial<Record<QuotexAccountMode, string>>;
  activeSymbol: string;
  defaultStakeUsd: number;
  defaultDurationSec: number;
  minPayoutPct: number;
  includeOtc: boolean;
  monitorPairs: string[];
}

export const DEFAULT_QX_MONITOR_PAIRS = [
  "EURUSD",
  "GBPUSD",
  "USDJPY",
  "USDCHF",
  "USDCAD",
  "AUDUSD",
  "NZDUSD",
  "EURJPY",
  "GBPJPY",
  "EURGBP",
];

const DEFAULT_QX_CONFIG: QuotexTenantConfig = {
  accountMode: "DEMO",
  ssid: "",
  ssids: {},
  activeSymbol: "EURUSD",
  defaultStakeUsd: 5,
  defaultDurationSec: 60,
  minPayoutPct: 80,
  includeOtc: false,
  monitorPairs: DEFAULT_QX_MONITOR_PAIRS,
};

const BRIDGE_URL = process.env.QX_BRIDGE_URL || "http://127.0.0.1:8766";

function baseQxTenant(): string {
  return currentBinaryTenant().replace(/__qx$/, "");
}

function getConfigPath(): string {
  const dataDir = path.join(process.cwd(), "data");
  try {
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  } catch {
    const tmpDir = path.join("/tmp", "tgt-data");
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    return path.join(tmpDir, `${tenantKey("quotex", baseQxTenant())}.json`);
  }
  return path.join(dataDir, `${tenantKey("quotex", baseQxTenant())}.json`);
}

function normalizeQxConfig(raw: Partial<QuotexTenantConfig> | null | undefined): QuotexTenantConfig {
  const merged: QuotexTenantConfig = {
    ...DEFAULT_QX_CONFIG,
    ...(raw || {}),
    ssids: { ...((raw?.ssids as Partial<Record<QuotexAccountMode, string>>) || {}) },
    monitorPairs: Array.isArray(raw?.monitorPairs) && raw!.monitorPairs!.length > 0
      ? raw!.monitorPairs!.map((s) => String(s).toUpperCase()).filter((s) => /^[A-Z0-9_]{3,20}$/.test(s)).slice(0, 12)
      : [...DEFAULT_QX_MONITOR_PAIRS],
  };
  if (merged.ssid && !merged.ssids[merged.accountMode]) {
    merged.ssids[merged.accountMode] = merged.ssid;
  }
  merged.ssid = (merged.ssids[merged.accountMode] || merged.ssid || "").trim();
  merged.defaultStakeUsd = Math.min(20000, Math.max(1, Number(merged.defaultStakeUsd) || 5));
  merged.defaultDurationSec = Math.min(14400, Math.max(5, Math.round(Number(merged.defaultDurationSec) || 60)));
  merged.minPayoutPct = Math.min(100, Math.max(50, Number(merged.minPayoutPct) || 80));
  merged.includeOtc = Boolean(merged.includeOtc);
  return merged;
}

export function getQxSsidForMode(
  config: QuotexTenantConfig,
  mode: QuotexAccountMode = config.accountMode
): string {
  return (config.ssids?.[mode] || (config.accountMode === mode ? config.ssid : "") || "").trim();
}

export function maskSsid(ssid: string): string {
  const clean = (ssid || "").trim();
  if (!clean) return "";
  if (clean.length <= 16) return "••••••••";
  return `${clean.slice(0, 8)}••••${clean.slice(-6)}`;
}

export function loadQuotexConfig(): QuotexTenantConfig {
  const filePath = getConfigPath();
  if (!fs.existsSync(filePath)) return { ...DEFAULT_QX_CONFIG, ssids: {}, monitorPairs: [...DEFAULT_QX_MONITOR_PAIRS] };
  try {
    return normalizeQxConfig(JSON.parse(fs.readFileSync(filePath, "utf-8")));
  } catch {
    return { ...DEFAULT_QX_CONFIG, ssids: {}, monitorPairs: [...DEFAULT_QX_MONITOR_PAIRS] };
  }
}

export async function loadQuotexConfigAsync(): Promise<QuotexTenantConfig> {
  const dbKey = tenantKey("quotex_config", baseQxTenant());
  try {
    const dbVal = await getSettingValue<Partial<QuotexTenantConfig>>(dbKey);
    if (dbVal) {
      const normalized = normalizeQxConfig(dbVal);
      try {
        fs.writeFileSync(getConfigPath(), JSON.stringify(normalized, null, 2), "utf-8");
      } catch {}
      return normalized;
    }
  } catch {
    // fall back to file
  }
  return loadQuotexConfig();
}

export async function saveQuotexConfigAsync(
  patch: Partial<QuotexTenantConfig>
): Promise<QuotexTenantConfig> {
  const current = await loadQuotexConfigAsync();
  const next = normalizeQxConfig({
    ...current,
    ...patch,
    ssids: {
      ...current.ssids,
      ...(patch.ssids || {}),
      ...(patch.ssid !== undefined && patch.accountMode ? { [patch.accountMode]: patch.ssid } : {}),
    },
  });
  if (patch.ssid && !patch.accountMode) next.ssid = patch.ssid;
  try {
    fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), "utf-8");
  } catch (err: any) {
    console.error("[QX Bridge] Failed to write file config:", err?.message || err);
  }
  try {
    const dbKey = tenantKey("quotex_config", baseQxTenant());
    await setSettingValue(dbKey, next);
  } catch (err: any) {
    console.error("[QX Bridge] Failed to write DB config:", err?.message || err);
  }
  return next;
}

export function toQxConfigView(config: QuotexTenantConfig) {
  const demo = getQxSsidForMode(config, "DEMO");
  const real = getQxSsidForMode(config, "REAL");
  const active = getQxSsidForMode(config, config.accountMode);
  return {
    accountMode: config.accountMode,
    hasSsid: Boolean(active),
    maskedSsid: maskSsid(active),
    hasSsidByMode: { DEMO: Boolean(demo), REAL: Boolean(real) },
    maskedSsidByMode: { DEMO: maskSsid(demo), REAL: maskSsid(real) },
    activeSymbol: config.activeSymbol,
    defaultStakeUsd: config.defaultStakeUsd,
    defaultDurationSec: config.defaultDurationSec,
    minPayoutPct: config.minPayoutPct,
    includeOtc: config.includeOtc,
    monitorPairs: config.monitorPairs,
  };
}

// ---------------------------------------------------------------------------
// Bridge process manager
// ---------------------------------------------------------------------------
let spawnInFlight: Promise<boolean> | null = null;
let lastSpawnError: string | null = null;

async function pingBridge(): Promise<boolean> {
  try {
    const res = await fetch(`${BRIDGE_URL}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function ensureQuotexBridge(): Promise<boolean> {
  if (await pingBridge()) {
    lastSpawnError = null;
    return true;
  }
  if (spawnInFlight) return spawnInFlight;

  spawnInFlight = (async () => {
    try {
      const scriptPath = path.join(process.cwd(), "scripts", "quotex_bridge.py");
      if (!fs.existsSync(scriptPath)) {
        lastSpawnError = `Quotex bridge script not found at ${scriptPath}`;
        return false;
      }
      const pythonBin =
        process.env.QX_PYTHON_PATH || (process.platform === "win32" ? "python" : "python3");
      let spawnFailure: string | null = null;
      let exitCode: number | null = null;
      let stderrBuf = "";
      const child = spawn(pythonBin, [scriptPath], {
        cwd: process.cwd(),
        detached: true,
        stdio: ["ignore", "ignore", "pipe"],
        windowsHide: true,
        env: { ...process.env, QX_BRIDGE_PORT: new URL(BRIDGE_URL).port || "8766" },
      });
      child.stderr?.on("data", (chunk) => {
        stderrBuf = (stderrBuf + chunk.toString()).slice(-800);
      });
      child.on("error", (err) => {
        spawnFailure = err.message;
      });
      child.on("exit", (code) => {
        exitCode = code ?? 1;
      });
      child.unref();

      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 400));
        if (spawnFailure) {
          lastSpawnError = `Failed to launch Python (${pythonBin}): ${spawnFailure}`;
          return false;
        }
        if (exitCode !== null) {
          lastSpawnError = `Quotex bridge exited (${exitCode}): ${stderrBuf.trim() || "no output"}`;
          return false;
        }
        if (await pingBridge()) {
          lastSpawnError = null;
          return true;
        }
      }
      lastSpawnError = `Quotex bridge (${pythonBin}) did not respond on ${BRIDGE_URL} within 10s.`;
      return false;
    } finally {
      spawnInFlight = null;
    }
  })();

  return spawnInFlight;
}

export async function callQuotexBridge<T = unknown>(
  endpoint: string,
  options?: RequestInit
): Promise<{ ok: boolean; status: number; data: T }> {
  const ready = await ensureQuotexBridge();
  if (!ready) {
    return {
      ok: false,
      status: 503,
      data: {
        error:
          lastSpawnError ||
          "Quotex Python bridge could not start. Check Python & pyquotex (pip install git+https://github.com/cleitonleonel/pyquotex.git).",
        bridgeOnline: false,
      } as T,
    };
  }
  try {
    const res = await fetch(`${BRIDGE_URL}${endpoint}`, {
      ...options,
      headers: { "Content-Type": "application/json", ...(options?.headers || {}) },
      signal: options?.signal ?? AbortSignal.timeout(30000),
      cache: "no-store",
    });
    const data = (await res.json().catch(() => ({}))) as T;
    return { ok: res.ok, status: res.status, data };
  } catch (err: any) {
    const reason =
      err?.name === "TimeoutError" || err?.name === "AbortError"
        ? "Quotex bridge timed out"
        : err?.message || "Quotex bridge request failed";
    return { ok: false, status: 504, data: { error: reason, bridgeOnline: false } as T };
  }
}
