import { NextRequest, NextResponse } from "next/server";
import {
  fetchPaginatedGoldCandles,
  SUPPORTED_TIMEFRAMES,
  SupportedTimeframe,
} from "@/lib/goldData";
import { fetchGoldFeed } from "@/lib/goldFeed";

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

    // Chat/analysis view: the broker terminal is what we actually trade, so it wins whenever the
    // MT5 bridge is connected. Deep history still comes from the exchange feed (the terminal only
    // holds a limited archive locally).
    if (!resolvedEndTimeSec && targetCount <= 1500) {
      const feed = await fetchGoldFeed(timeframe, targetCount);
      if (feed.candles.length > 0) {
        return NextResponse.json({
          success: true,
          timeframe,
          candles: feed.candles,
          totalLoaded: feed.candles.length,
          oldestTimestamp: feed.candles[0]?.time ?? null,
          newestTimestamp: feed.candles[feed.candles.length - 1]?.time ?? null,
          hasMoreHistory: false,
          source:
            feed.source === "EXNESS_API"
              ? `Exness API (${feed.symbol})`
              : feed.source === "MT5_BROKER"
                ? "MT5 Broker (XAUUSD)"
                : "Binance Futures (XAUUSDT) - exchange proxy",
          feedSource: feed.source,
          feedError: feed.error,
        });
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
      feedSource: result.source.includes("cTrader") ? "CTRADER" : "BINANCE_XAUUSDT",
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to fetch historical Gold candles" },
      { status: 500 }
    );
  }
}