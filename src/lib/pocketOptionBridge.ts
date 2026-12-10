import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { currentBinaryTenant, tenantKey } from "./tenant";

export type PocketOptionAccountMode = "DEMO" | "REAL" | "TOURNAMENT";

export interface PocketOptionTenantConfig {
  accountMode: PocketOptionAccountMode;
  ssid: string;
  tournamentId: string;
  activeSymbol: string;
  defaultStakeUsd: number;
  defaultDurationSec: number;
}

const DEFAULT_PO_CONFIG: PocketOptionTenantConfig = {
  accountMode: "TOURNAMENT",
  ssid: "",
  tournamentId: "",
  activeSymbol: "EURUSD",
  defaultStakeUsd: 5,
  defaultDurationSec: 60,
};

const BRIDGE_URL = process.env.PO_BRIDGE_URL || "http://127.0.0.1:8765";

function getConfigPath(): string {
  const dataDir = path.join(process.cwd(), "data");
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const filename = `${tenantKey("pocket_option", currentBinaryTenant())}.json`;
  return path.join(dataDir, filename);
}

export function loadPocketOptionConfig(): PocketOptionTenantConfig {
  const filePath = getConfigPath();
  if (!fs.existsSync(filePath)) {
    return { ...DEFAULT_PO_CONFIG };
  }
  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_PO_CONFIG,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_PO_CONFIG };
  }
}

export function savePocketOptionConfig(
  patch: Partial<PocketOptionTenantConfig>
): PocketOptionTenantConfig {
  const current = loadPocketOptionConfig();
  const next: PocketOptionTenantConfig = {
    ...current,
    ...patch,
  };
  fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), "utf-8");
  return next;
}

export function maskSsid(ssid: string): string {
  const clean = (ssid || "").trim();
  if (!clean) return "";
  if (clean.length <= 16) return "••••••••";
  return `${clean.slice(0, 12)}••••${clean.slice(-8)}`;
}

let spawnInFlight: Promise<boolean> | null = null;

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
  if (await pingBridge()) return true;
  if (spawnInFlight) return spawnInFlight;

  spawnInFlight = (async () => {
    try {
      const scriptPath = path.join(process.cwd(), "scripts", "pocket_option_bridge.py");
      if (!fs.existsSync(scriptPath)) {
        return false;
      }

      const pythonBin =
        process.env.PO_PYTHON_PATH ||
        (process.platform === "win32" ? "python" : "python3");
      const child = spawn(pythonBin, [scriptPath], {
        cwd: process.cwd(),
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      child.unref();

      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 350));
        if (await pingBridge()) {
          return true;
        }
      }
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
        error: "Pocket Option Python bridge could not start. Check Python & pocketoptionapi-async.",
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
      signal: options?.signal ?? AbortSignal.timeout(30000),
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
