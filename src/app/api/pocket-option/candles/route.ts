import { NextRequest, NextResponse } from "next/server";
import { withBinaryTenant } from "@/lib/binaryAuth";
import { callPocketOptionBridge } from "@/lib/pocketOptionBridge";
import { fetchDerivCandles } from "@/lib/derivClient";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    const asset = req.nextUrl.searchParams.get("asset") || "EURUSD";
    const timeframe = req.nextUrl.searchParams.get("timeframe") || "60";
    const count = req.nextUrl.searchParams.get("count") || "100";

    if (!/^[#A-Za-z0-9_/-]{3,24}$/.test(asset)) {
      return NextResponse.json({ error: "Invalid asset" }, { status: 400 });
    }
    if (!/^[A-Za-z0-9]{1,8}$/.test(timeframe)) {
      return NextResponse.json({ error: "Invalid timeframe" }, { status: 400 });
    }
    const countNum = Math.min(300, Math.max(10, Number(count) || 100));
    const granSec = Math.max(60, Number(timeframe) || 60);

    const bridge = await callPocketOptionBridge<{ candles?: unknown[] }>(
      `/candles?asset=${encodeURIComponent(asset)}&timeframe=${encodeURIComponent(timeframe)}&count=${countNum}`,
      { method: "GET" }
    );

    if (bridge.ok && Array.isArray(bridge.data?.candles) && bridge.data.candles.length >= 10) {
      return NextResponse.json(bridge.data, { status: 200 });
    }

    // Fallback for real Forex pairs when bridge is disconnected or weekend market is closed
    if (!asset.endsWith("_otc") && /^[A-Z]{6}$/i.test(asset)) {
      const fallback = await fetchDerivCandles(undefined, `frx${asset.toUpperCase()}`, granSec, countNum).catch(
        () => []
      );
      if (fallback.length >= 10) {
        return NextResponse.json({ candles: fallback, source: "FALLBACK" }, { status: 200 });
      }
    }

    return NextResponse.json(bridge.data, { status: bridge.ok ? 200 : bridge.status });
  });
}
