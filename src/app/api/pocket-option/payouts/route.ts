import { NextRequest, NextResponse } from "next/server";
import { withBinaryTenant } from "@/lib/binaryAuth";
import { getPocketOptionPayouts } from "@/lib/binaryPocketOption";
import { isForexWeekendUtc } from "@/lib/pocketOptionAutoScan";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    const minPayout = Number(req.nextUrl.searchParams.get("minPayout") || "80");
    const includeOtc = req.nextUrl.searchParams.get("includeOtc") === "1";

    const data = await getPocketOptionPayouts();
    const isWeekend = data.isWeekend || isForexWeekendUtc();

    const filtered = data.payouts
      .filter((p) => {
        if (!includeOtc && p.isOtc) return false;
        if (p.category !== "FOREX" && !(includeOtc && p.category === "OTC")) return false;
        if (!includeOtc && isWeekend) return false;
        if (!p.isOpen) return false;
        if (p.livePayoutKnown && p.payoutPct < minPayout) return false;
        return true;
      })
      .sort((a, b) => b.payoutPct - a.payoutPct);

    return NextResponse.json({
      success: true,
      connected: data.connected,
      isWeekend,
      minPayout,
      includeOtc,
      totalAssets: data.payouts.length,
      qualifyingCount: filtered.length,
      payouts: filtered,
    });
  });
}
