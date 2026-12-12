import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { getSettingValue, setSettingValue } from "./db";
import { currentBinaryTenant, tenantKey } from "./tenant";

export type PocketOptionAccountMode = "DEMO" | "REAL" | "TOURNAMENT";

export interface PocketOptionTenantConfig {
  accountMode: PocketOptionAccountMode;
  ssid: string;
  ssids: Partial<Record<PocketOptionAccountMode, string>>;
  tournamentId: string;
  activeSymbol: string;
  defaultStakeUsd: number;
  defaultDurationSec: number;
}

const DEFAULT_PO_CONFIG: PocketOptionTenantConfig = {
  accountMode: "DEMO",
  ssid: "",
  ssids: {},
  tournamentId: "",
  activeSymbol: "EURUSD",
  defaultStakeUsd: 5,
  defaultDurationSec: 900,
};

const BRIDGE_URL = process.env.PO_BRIDGE_URL || "http://127.0.0.1:8765";

function basePoTenant(): string {
  return currentBinaryTenant().replace(/__po$/, "");
}

function getConfigPath(): string {
  const dataDir = path.join(process.cwd(), "data");
  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
  } catch {
    const tmpDir = path.join("/tmp", "tgt-data");
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    return path.join(tmpDir, `${tenantKey("pocket_option", basePoTenant())}.json`);
  }
  return path.join(dataDir, `${tenantKey("pocket_option", basePoTenant())}.json`);
}

function normalizePoConfig(raw: Partial<PocketOptionTenantConfig> | null | undefined): PocketOptionTenantConfig {
  const merged: PocketOptionTenantConfig = {
    ...DEFAULT_PO_CONFIG,
    ...(raw || {}),
    ssids: { ...((raw?.ssids as Record<string, string>) || {}) },
  };
  // Migrate legacy single `ssid` into `ssids[accountMode]` if missing
  if (merged.ssid && !merged.ssids[merged.accountMode]) {
    merged.ssids[merged.accountMode] = merged.ssid;
  }
  merged.ssid = merged.ssids[merged.accountMode] || merged.ssid || "";
  return merged;
}

export function getSsidForMode(
  config: PocketOptionTenantConfig,
  mode: PocketOptionAccountMode = config.accountMode
): string {
  return (config.ssids?.[mode] || (config.accountMode === mode ? config.ssid : "") || "").trim();
}

export function toPoConfigView(config: PocketOptionTenantConfig) {
  const demoSsid = getSsidForMode(config, "DEMO");
  const realSsid = getSsidForMode(config, "REAL");
  const tourneySsid = getSsidForMode(config, "TOURNAMENT");
  const activeSsid = getSsidForMode(config, config.accountMode);
  return {
    accountMode: config.accountMode,
    hasSsid: Boolean(activeSsid),
    maskedSsid: maskSsid(activeSsid),
    hasSsidByMode: {
      DEMO: Boolean(demoSsid),
      REAL: Boolean(realSsid),
      TOURNAMENT: Boolean(tourneySsid),
    },
    maskedSsidByMode: {
      DEMO: maskSsid(demoSsid),
      REAL: maskSsid(realSsid),
      TOURNAMENT: maskSsid(tourneySsid),
    },
    tournamentId: config.tournamentId,
    activeSymbol: config.activeSymbol,
    defaultStakeUsd: config.defaultStakeUsd,
    defaultDurationSec: config.defaultDurationSec,
  };
}

export function loadPocketOptionConfig(): PocketOptionTenantConfig {
  const filePath = getConfigPath();
  if (!fs.existsSync(filePath)) {
    return { ...DEFAULT_PO_CONFIG, ssids: {} };
  }
  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    return normalizePoConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PO_CONFIG, ssids: {} };
  }
}

export async function loadPocketOptionConfigAsync(): Promise<PocketOptionTenantConfig> {
  const dbKey = tenantKey("pocket_option_config", basePoTenant());
  try {
    const dbVal = await getSettingValue<Partial<PocketOptionTenantConfig>>(dbKey);
    if (dbVal) {
      const normalized = normalizePoConfig(dbVal);
      // Keep local file warm too
      try {
        fs.writeFileSync(getConfigPath(), JSON.stringify(normalized, null, 2), "utf-8");
      } catch {}
      return normalized;
    }
  } catch {
    // fall back to file
  }
  return loadPocketOptionConfig();
}

export function savePocketOptionConfig(
  patch: Partial<PocketOptionTenantConfig>
): PocketOptionTenantConfig {
  const current = loadPocketOptionConfig();
  const next = normalizePoConfig({
    ...current,
    ...patch,
    ssids: {
      ...current.ssids,
      ...(patch.ssids || {}),
    },
  });
  try {
    fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), "utf-8");
  } catch (err: any) {
    console.error("[PO Bridge] Failed to write config:", err?.message || err);
  }
  return next;
}

export async function savePocketOptionConfigAsync(
  patch: Partial<PocketOptionTenantConfig>
): Promise<PocketOptionTenantConfig> {
  const current = await loadPocketOptionConfigAsync();
  const next = normalizePoConfig({
    ...current,
    ...patch,
    ssids: {
      ...current.ssids,
      ...(patch.ssids || {}),
    },
  });
  try {
    fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), "utf-8");
  } catch (err: any) {
    console.error("[PO Bridge] Failed to write file config:", err?.message || err);
  }
  try {
    const dbKey = tenantKey("pocket_option_config", basePoTenant());
    await setSettingValue(dbKey, next);
  } catch (err: any) {
    console.error("[PO Bridge] Failed to write DB config:", err?.message || err);
  }
  return next;
}

export function maskSsid(ssid: string): string {
  const clean = (ssid || "").trim();
  if (!clean) return "";
  if (clean.length <= 16) return "••••••••";
  return `${clean.slice(0, 12)}••••${clean.slice(-8)}`;
}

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

export async function ensurePocketOptionBridge(): Promise<boolean> {
  if (await pingBridge()) {
    lastSpawnError = null;
    return true;
  }
  if (spawnInFlight) return spawnInFlight;

  spawnInFlight = (async () => {
    try {
      const scriptPath = path.join(process.cwd(), "scripts", "pocket_option_bridge.py");
      if (!fs.existsSync(scriptPath)) {
        lastSpawnError = `Bridge script not found at ${scriptPath}`;
        return false;
      }

      const pythonBin =
        process.env.PO_PYTHON_PATH ||
        (process.platform === "win32" ? "python" : "python3");
      let spawnFailure: string | null = null;
      let exitCode: number | null = null;
      let stderrBuf = "";
      const child = spawn(pythonBin, [scriptPath], {
        cwd: process.cwd(),
        detached: true,
        stdio: ["ignore", "ignore", "pipe"],
        windowsHide: true,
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

      // Cold-starting Python + pocketoptionapi_async can take 4-8s on first boot.
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 400));
        if (spawnFailure) {
          lastSpawnError = `Failed to launch Python (${pythonBin}): ${spawnFailure}`;
          return false;
        }
        if (exitCode !== null) {
          lastSpawnError = `Python bridge exited (${exitCode}): ${stderrBuf.trim() || "no output"}`;
          return false;
        }
        if (await pingBridge()) {
          lastSpawnError = null;
          return true;
        }
      }
      lastSpawnError = `Pocket Option Python bridge (${pythonBin}) did not respond on ${BRIDGE_URL} within 8s.`;
      return false;
    } finally {
      spawnInFlight = null;
    }
  })();

  return spawnInFlight;
}

export async function callPocketOptionBridge<T = unknown>(
  endpoint: string,
  options?: RequestInit
): Promise<{ ok: boolean; status: number; data: T }> {
  const ready = await ensurePocketOptionBridge();
  if (!ready) {
    return {
      ok: false,
      status: 503,
      data: {
        error:
          lastSpawnError ||
          "Pocket Option Python bridge could not start. Check Python & pocketoptionapi-async.",
        bridgeOnline: false,
      } as T,
    };
  }

  try {
    const res = await fetch(`${BRIDGE_URL}${endpoint}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options?.headers || {}),
      },
      signal: options?.signal ?? AbortSignal.timeout(25000),
      cache: "no-store",
    });

    const data = (await res.json().catch(() => ({}))) as T;
    return { ok: res.ok, status: res.status, data };
  } catch (err: any) {
    const reason =
      err?.name === "TimeoutError" || err?.name === "AbortError"
        ? "Pocket Option bridge timed out while connecting to Pocket Option WebSocket"
        : err?.message || "Pocket Option bridge request failed";
    return {
      ok: false,
      status: 504,
      data: { error: reason, bridgeOnline: false } as T,
    };
  }
}
