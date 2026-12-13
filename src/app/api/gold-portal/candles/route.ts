import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import {
  fetchPaginatedGoldCandles,
  SUPPORTED_TIMEFRAMES,
  SupportedTimeframe,
} from "@/lib/goldData";
import { fetchSharedGoldFeed } from "@/lib/goldFeed";
import { getExnessGoldCandlesFresh, getGoldExnessConfig } from "@/lib/goldExness";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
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

    // Live/initial chart view: the active broker feed (Exness API or MT5) is what we actually trade,
    // so it always wins on initial load regardless of requested limit. Deep history still comes
    // from fetchPaginatedGoldCandles when scrolling back (endTimeSec) or when no broker feed is active.
    if (!resolvedEndTimeSec) {
      const feed = await fetchSharedGoldFeed(timeframe, Math.min(targetCount, 1000));
      const isBrokerFeed = feed.source === "EXNESS_API" || feed.source === "MT5_BROKER";
      if (feed.candles.length > 0 && (targetCount <= 1500 || isBrokerFeed)) {
        return NextResponse.json({
          success: true,
          timeframe,
          candles: feed.candles,
          totalLoaded: feed.candles.length,
          oldestTimestamp: feed.candles[0]?.time ?? null,
          newestTimestamp: feed.candles[feed.candles.length - 1]?.time ?? null,
          hasMoreHistory: targetCount > feed.candles.length,
          source:
              feed.source === "EXNESS_API"
                ? `Exness API (${feed.symbol})`
                : feed.source === "MT5_BROKER"
                  ? "MT5 Broker (XAUUSD)"
                  : "Yahoo Gold (XAUUSD)",
          feedSource: feed.source,
          feedError: feed.error,
        });
      }
    }

    // When scrolling back or jumping to a date while Exness is active, paginate Exness XAUUSD first
    // so we never stitch Binance XAUUSDT candles onto an Exness XAUUSD chart.
    if (resolvedEndTimeSec) {
      try {
        const exnessCfg = await getGoldExnessConfig(auth.user.id);
        if (exnessCfg?.enabled && exnessCfg.apiKey) {
          const { candles } = await getExnessGoldCandlesFresh(
            exnessCfg,
            timeframe,
            Math.min(targetCount, 1000),
            resolvedEndTimeSec
          );
          const older = candles.filter((c) => c.time < resolvedEndTimeSec!);
          return NextResponse.json({
            success: true,
            timeframe,
            candles: older,
            totalLoaded: older.length,
            oldestTimestamp: older[0]?.time ?? null,
            newestTimestamp: older[older.length - 1]?.time ?? null,
            hasMoreHistory: older.length >= 200,
            source: `Exness API (${exnessCfg.symbol || "XAUUSD"})`,
            feedSource: "EXNESS_API",
          });
        }
      } catch {
        // Exness active but could not serve older range; never stitch Binance onto Exness XAUUSD
        return NextResponse.json({
          success: true,
          timeframe,
          candles: [],
          totalLoaded: 0,
          oldestTimestamp: null,
          newestTimestamp: null,
          hasMoreHistory: false,
          source: "Exness API (XAUUSD)",
          feedSource: "EXNESS_API",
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
      feedSource: result.source.includes("Yahoo") ? "YAHOO_GOLD" : "BINANCE_XAUUSDT",
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to fetch historical Gold candles" },
      { status: 500 }
    );
  }
}