import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { fetchSharedGoldFeed } from "@/lib/goldFeed";
import { runGoldAutoAnalysis } from "@/lib/goldAutoAnalysis";
import {
  ANALYST_MTF_ORDER,
  type MtfTimeframeInput,
} from "@/lib/goldLiquiditySMC";
import {
  computeDailyVolumeProfile,
  computeSessionVolumeProfile,
  computeWeeklyVolumeProfile,
} from "@/lib/goldVolumeProfile";
import {
  evaluateNewsLockout,
  fetchEconomicCalendar,
  fetchMacroMarketSnapshot,
  getNewsRestrictions,
} from "@/lib/goldNews";
import type { GoldCandle } from "@/lib/ctrader";

export const dynamic = "force-dynamic";

const ALLOWED_ANALYST_TFS = new Set<string>(["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"]);

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;

    const rawTf = (req.nextUrl.searchParams.get("timeframe") || "15m").trim();
    const timeframe = ALLOWED_ANALYST_TFS.has(rawTf) ? rawTf : "15m";

    // Build deduplicated list of timeframes to fetch in parallel.
    const tfRequests = new Map<string, number>();
    for (const tf of ANALYST_MTF_ORDER) {
      let limit = 220;
      if (tf === timeframe) limit = 500;
      else if (tf === "1h") limit = Math.max(320, tf === timeframe ? 500 : 320);
      else if (tf === "15m") limit = Math.max(240, tf === timeframe ? 500 : 240);
      tfRequests.set(tf, limit);
    }
    if (!tfRequests.has(timeframe)) {
      tfRequests.set(timeframe, 500);
    }

    const tfEntries = Array.from(tfRequests.entries());
    const [feedResults, cal, macro, restrictions] = await Promise.all([
      Promise.allSettled(tfEntries.map(([tf, limit]) => fetchSharedGoldFeed(tf, limit))),
      fetchEconomicCalendar(),
      fetchMacroMarketSnapshot(),
      getNewsRestrictions(auth.user.id),
    ]);

    const candlesByTf = new Map<string, GoldCandle[]>();
    let chartSource = "Gold Feed";
    let chartFeedSource = "YAHOO_GOLD";
    let feedError: string | null = null;

    for (let i = 0; i < tfEntries.length; i++) {
      const [tf] = tfEntries[i];
      const res = feedResults[i];
      if (res.status === "fulfilled" && res.value.candles.length > 0) {
        candlesByTf.set(tf, res.value.candles);
        if (tf === timeframe) {
          chartSource =
            res.value.source === "EXNESS_API"
              ? `Exness API (${res.value.symbol})`
              : res.value.source === "MT5_BROKER"
                ? "MT5 Broker (XAUUSD)"
                : res.value.source === "BINANCE_XAUUSDT"
                  ? `Binance (${res.value.symbol})`
                  : "Yahoo Gold (XAUUSD)";
          chartFeedSource = res.value.source;
          feedError = res.value.error;
        }
      }
    }

    const chartCandles = candlesByTf.get(timeframe) || [];

    const mtfReads: MtfTimeframeInput[] = [];
    for (const tf of ANALYST_MTF_ORDER) {
      const tfCandles = candlesByTf.get(tf);
      if (!tfCandles || tfCandles.length < 60) continue;
      const auto = runGoldAutoAnalysis(tfCandles, tf);
      if (!auto.ready) continue;
      mtfReads.push({
        timeframe: tf,
        bias: auto.bias,
        direction: auto.direction,
        score: auto.score,
        confidence: auto.confidence,
        nearestSupport: auto.nearestSupport,
        nearestResistance: auto.nearestResistance,
      });
    }

    const h1Candles = candlesByTf.get("1h") || chartCandles;
    const m15Candles = candlesByTf.get("15m") || chartCandles;
    const dailyProfile = computeDailyVolumeProfile(h1Candles);
    const weeklyProfile = computeWeeklyVolumeProfile(h1Candles);
    const sessionProfiles = {
      ASIA: computeSessionVolumeProfile(m15Candles, "ASIA"),
      LONDON: computeSessionVolumeProfile(m15Candles, "LONDON"),
      NEW_YORK: computeSessionVolumeProfile(m15Candles, "NEW_YORK"),
    };

    const lockout = evaluateNewsLockout(cal.events, restrictions);
    const now = Date.now();
    const upcomingEvents = cal.events
      .map((e) => ({ ...e, minutesUntil: Math.round((e.timestampMs - now) / 60000) }))
      .filter((e) => e.minutesUntil >= -90 && e.minutesUntil <= 72 * 60)
      .slice(0, 35);

    return NextResponse.json(
      {
        success: true,
        timeframe,
        candles: chartCandles,
        source: chartSource,
        feedSource: chartFeedSource,
        feedError,
        mtfReads,
        dailyProfile,
        weeklyProfile,
        sessionProfiles,
        macro,
        events: upcomingEvents,
        lockout,
        calendarError: cal.error,
        generatedAt: now,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load Market Analyst data" },
      { status: 500 }
    );
  }
}
