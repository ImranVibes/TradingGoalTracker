import { NextRequest, NextResponse } from "next/server";
import { withQuotexTenant } from "@/lib/quotexAuth";
import { getQuotexPayouts } from "@/lib/quotexClient";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    const sp = req.nextUrl.searchParams;
    const minPayout = Math.min(100, Math.max(50, Number(sp.get("minPayout")) || 0));
    const includeOtc = sp.get("includeOtc") === "1" || sp.get("includeOtc") === "true";
    const category = (sp.get("category") || "FOREX").toUpperCase();

    const res = await getQuotexPayouts();
    let items = res.payouts;
    if (category !== "ALL") items = items.filter((it) => String(it.category).toUpperCase() === category);
    if (!includeOtc) items = items.filter((it) => !it.isOtc);
    if (minPayout > 0) items = items.filter((it) => it.payoutPct >= minPayout);
    items.sort((a, b) => Number(b.payoutPct) - Number(a.payoutPct) || a.symbol.localeCompare(b.symbol));

    return NextResponse.json({
      success: true,
      connected: res.connected,
      isWeekend: res.isWeekend,
      count: items.length,
      payouts: items,
    });
  });
}
