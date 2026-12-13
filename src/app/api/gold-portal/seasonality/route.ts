import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { getGoldDailySeasonalityReport } from "@/lib/goldSeasonality";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const { searchParams } = new URL(req.url);
    const force = searchParams.get("refresh") === "1";
    const limit = Math.min(10000, Math.max(200, Number(searchParams.get("limit") || 10000)));
    const report = await getGoldDailySeasonalityReport(force, limit);
    return NextResponse.json({ success: true, report });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Failed to load Gold seasonality" }, { status: 500 });
  }
}
