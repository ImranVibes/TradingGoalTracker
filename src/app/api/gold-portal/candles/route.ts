import { NextRequest, NextResponse } from "next/server";
import {
  fetchPaginatedGoldCandles,
  SUPPORTED_TIMEFRAMES,
  SupportedTimeframe,
} from "@/lib/goldData";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const tfParam = (req.nextUrl.searchParams.get("timeframe") || "5m") as SupportedTimeframe;
    const timeframe = SUPPORTED_TIMEFRAMES.includes(tfParam) ? tfParam : "5m";

    const limitParam = Number(req.nextUrl.searchParams.get("limit") || 5000);
    const targetCount = Number.isFinite(limitParam) ? Math.min(10000, Math.max(100, limitParam)) : 5000;

    const endTimeParam = req.nextUrl.searchParams.get("endTime");
    const endTimeSec = endTimeParam && Number.isFinite(Number(endTimeParam)) ? Number(endTimeParam) : undefined;

    const jumpDateParam = req.nextUrl.searchParams.get("jumpDate");
    let resolvedEndTimeSec = endTimeSec;
    if (jumpDateParam && !resolvedEndTimeSec) {
      // Jump to end of the selected UTC day (+ 12 hours buffer so the date is clearly visible)
      const parsedMs = Date.parse(`${jumpDateParam}T23:59:59Z`);
      if (Number.isFinite(parsedMs)) {
        resolvedEndTimeSec = Math.floor(parsedMs / 1000);
      }
    }

    const result = await fetchPaginatedGoldCandles({
      timeframe,
      targetCount,
      endTimeSec: resolvedEndTimeSec,
    });

    return NextResponse.json({
      success: true,
      timeframe,
      ...result,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to fetch historical Gold candles" },
      { status: 500 }
    );
  }
}
