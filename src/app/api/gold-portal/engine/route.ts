import { NextRequest, NextResponse } from "next/server";
import { getGoldEngineState, getGoldPortalConfig, saveGoldEngineState, saveGoldPortalConfig } from "@/lib/goldEngine";
import { runGoldEngineCycle, startGoldBackgroundWorker } from "@/lib/goldEngineRunner";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    startGoldBackgroundWorker();
    const tfParam = req.nextUrl.searchParams.get("timeframe") || undefined;
    const result = await runGoldEngineCycle(tfParam);
    return NextResponse.json(result);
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
