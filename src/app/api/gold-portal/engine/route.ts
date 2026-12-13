import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { getGoldEngineState, getGoldPortalConfig, saveGoldEngineState, saveGoldPortalConfig } from "@/lib/goldEngine";
import {
  getLastGoldCycleResult,
  getGoldBackgroundWorkerStatus,
  runGoldEngineCycle,
  startGoldBackgroundWorker,
} from "@/lib/goldEngineRunner";

export const dynamic = "force-dynamic";

const CYCLE_RESULT_MAX_AGE_MS = 5 * 60 * 1000;

/**
 * Read-only: GET never runs an engine cycle. A GET must not place orders — a refresh, prefetch
 * or proxy health check used to trigger a full broker-tick + auto-trade cycle here. The 24/7
 * background worker owns cycle execution; this endpoint serves its latest cached result.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const userId = auth.user.id;
    startGoldBackgroundWorker();
    const cached = getLastGoldCycleResult(userId);
    const ageMs = cached ? Date.now() - cached.finishedAt : null;
    if (cached && ageMs !== null && ageMs < CYCLE_RESULT_MAX_AGE_MS) {
      return NextResponse.json({ ...cached.result, cycleAgeMs: ageMs });
    }
    if (!cached) {
      void runGoldEngineCycle(undefined, userId).catch(() => {});
    }
    // No fresh cycle yet (server just booted, or the worker is warming up): serve the persisted
    // state so the portal renders immediately instead of firing a cycle as a side effect.
    const [config, state] = await Promise.all([getGoldPortalConfig(userId), getGoldEngineState(userId)]);
    return NextResponse.json({
      success: cached ? cached.result?.success !== false : false,
      engineWarmingUp: !cached,
      cycleAgeMs: ageMs,
      config,
      candles: [],
      activeSignals: [],
      signalHistory: state.signals,
      auditLog: state.auditLog,
      workerStatus: getGoldBackgroundWorkerStatus(),
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Gold engine error" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const userId = auth.user.id;
    startGoldBackgroundWorker();
    const body = await req.json();
    const numericBounds: Array<[string, number, number]> = [
      ["riskPerTradePct", 0.05, 25],
      ["maxLots", 0.01, 50],
      ["maxSpreadUsd", 0.05, 20],
      ["cooldownMinutes", 0, 1440],
      ["maxOpenPositions", 1, 20],
      ["maxDailyLossPct", 0.5, 100],
      ["defaultRrRatio", 0.5, 20],
    ];
    for (const [k, minV, maxV] of numericBounds) {
      if (body[k] !== undefined) {
        const v = Number(body[k]);
        if (!Number.isFinite(v) || v < minV || v > maxV) {
          return NextResponse.json(
            { success: false, error: `Invalid ${k}: must be between ${minV} and ${maxV}` },
            { status: 400 }
          );
        }
        body[k] = v;
      }
    }
    const updated = await saveGoldPortalConfig(body, userId);
    const state = await getGoldEngineState(userId);
    state.auditLog.unshift({
      id: `cfg_${Date.now()}`,
      timestamp: Date.now(),
      type: "INFO",
      message: `Updated Gold Portal config: Mode=${updated.mode}, Freq=${updated.frequency}, TF=${updated.timeframe}, Strategies=${updated.enabledStrategies.length}`,
    });
    await saveGoldEngineState(state, userId);
    return NextResponse.json({ success: true, config: updated });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update Gold config" },
      { status: 500 }
    );
  }
}
