import { NextRequest, NextResponse } from "next/server";
import { getGoldEngineState, getGoldPortalConfig, saveGoldEngineState, saveGoldPortalConfig } from "@/lib/goldEngine";
import {
  getLastGoldCycleResult,
  getGoldBackgroundWorkerStatus,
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
    startGoldBackgroundWorker();
    const cached = getLastGoldCycleResult();
    const ageMs = cached ? Date.now() - cached.finishedAt : null;
    if (cached && ageMs !== null && ageMs < CYCLE_RESULT_MAX_AGE_MS) {
      return NextResponse.json({ ...cached.result, cycleAgeMs: ageMs });
    }
    // No fresh cycle yet (server just booted, or the worker is warming up): serve the persisted
    // state so the portal renders immediately instead of firing a cycle as a side effect.
    const [config, state] = await Promise.all([getGoldPortalConfig(), getGoldEngineState()]);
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
    startGoldBackgroundWorker();
    const body = await req.json();
    const updated = await saveGoldPortalConfig(body);
    const state = await getGoldEngineState();
    state.auditLog.unshift({
      id: `cfg_${Date.now()}`,
      timestamp: Date.now(),
      type: "INFO",
      message: `Updated Gold Portal config: Mode=${updated.mode}, Freq=${updated.frequency}, TF=${updated.timeframe}, Strategies=${updated.enabledStrategies.length}`,
    });
    await saveGoldEngineState(state);
    return NextResponse.json({ success: true, config: updated });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update Gold config" },
      { status: 500 }
    );
  }
}
