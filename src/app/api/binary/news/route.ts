import { NextRequest, NextResponse } from "next/server";
import { getBinaryBotConfig, normalizeNewsRestrictions } from "@/lib/binaryEngineRunner";
import { fetchEconomicCalendar } from "@/lib/goldNews";
import { evaluateBinaryNewsLockout } from "@/lib/binaryNewsGuard";
import { withBinaryTenant } from "@/lib/binaryAuth";

export const dynamic = "force-dynamic";

/**
 * News tab feed: the same weekly economic calendar and blackout maths the engine uses, so what
 * the member sees here is exactly what the bot is acting on. Read-only.
 */
export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    try {
      const config = await getBinaryBotConfig();
      const restrictions = normalizeNewsRestrictions(config.news, undefined);
      const cal = await fetchEconomicCalendar();
      const now = Date.now();

      const events = (cal.events || [])
        .map((e) => ({
          id: e.id,
          title: e.title,
          country: e.country,
          impact: e.impact,
          timestampMs: e.timestampMs,
          forecast: e.forecast,
          previous: e.previous,
          minutesUntil: Math.round((e.timestampMs - now) / 60000),
        }))
        .filter((e) => e.minutesUntil >= -180 && e.minutesUntil <= 7 * 24 * 60)
        .sort((a, b) => a.timestampMs - b.timestampMs)
        .slice(0, 60);

      const symbols = (config.symbolConfigs || []).map((s) => s.symbol).filter(Boolean);

      const blocked = symbols
        .map((symbol) => {
          const lock = evaluateBinaryNewsLockout(symbol, cal.events || [], restrictions);
          if (!lock) return null;
          return {
            symbol,
            impact: lock.impact,
            title: lock.title,
            country: lock.country,
            windowMins: lock.windowMins,
            reason: lock.reason,
          };
        })
        .filter((b): b is NonNullable<typeof b> => b !== null);

      return NextResponse.json({
        success: true,
        events,
        calendarError: cal.error,
        blackoutEnabled: Boolean(config.newsBlackoutEnabled),
        restrictions,
        symbols,
        blocked,
        updatedAt: now,
      });
    } catch (err: any) {
      return NextResponse.json(
        { success: false, error: err?.message || "Failed to load the economic calendar" },
        { status: 500 }
      );
    }
  });
}
