import { NextRequest, NextResponse } from "next/server";
import { withBinaryTenant } from "@/lib/binaryAuth";
import { callPocketOptionBridge } from "@/lib/pocketOptionBridge";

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

    const bridge = await callPocketOptionBridge<Record<string, unknown>>(
      `/candles?asset=${encodeURIComponent(asset)}&timeframe=${encodeURIComponent(timeframe)}&count=${countNum}`,
      { method: "GET" }
    );

    return NextResponse.json(bridge.data, { status: bridge.ok ? 200 : bridge.status });
  });
}
