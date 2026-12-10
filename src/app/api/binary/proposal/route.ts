import { NextRequest, NextResponse } from "next/server";
import { withBinaryTenant } from "@/lib/binaryAuth";
import { fetchDerivProposalPayout } from "@/lib/derivClient";
import { getSymbolDefaultPayoutPct } from "@/lib/binaryDemoMath";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    const symbol = req.nextUrl.searchParams.get("symbol")?.trim() || "R_100";
    const duration = Number(req.nextUrl.searchParams.get("duration") || "1");
    const stake = Number(req.nextUrl.searchParams.get("stake") || "1");

    const liveProp = await fetchDerivProposalPayout(symbol, duration, stake, "USD");
    const payoutPct = liveProp?.payoutPct ?? getSymbolDefaultPayoutPct(symbol);

    return NextResponse.json({
      success: true,
      symbol,
      duration,
      payoutPct,
      live: Boolean(liveProp?.live),
    });
  });
}
