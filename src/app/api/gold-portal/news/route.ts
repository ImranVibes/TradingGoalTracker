import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import {
  evaluateNewsLockout,
  fetchEconomicCalendar,
  fetchMacroMarketSnapshot,
  getNewsRestrictions,
  saveNewsRestrictions,
} from "@/lib/goldNews";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const [cal, macro, restrictions] = await Promise.all([
      fetchEconomicCalendar(),
      fetchMacroMarketSnapshot(),
      getNewsRestrictions(auth.user.id),
    ]);

    const lockout = evaluateNewsLockout(cal.events, restrictions);
    const now = Date.now();
    const upcomingEvents = cal.events
      .map((e) => ({ ...e, minutesUntil: Math.round((e.timestampMs - now) / 60000) }))
      .filter((e) => e.minutesUntil >= -90 && e.minutesUntil <= 72 * 60)
      .slice(0, 35);

    return NextResponse.json({
      success: true,
      macro,
      restrictions,
      lockout,
      events: upcomingEvents,
      calendarError: cal.error,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to fetch Gold news & macro" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const body = await req.json();
    const updated = await saveNewsRestrictions(body, auth.user.id);
    return NextResponse.json({ success: true, restrictions: updated });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to save news restrictions" },
      { status: 500 }
    );
  }
}
