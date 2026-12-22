import { NextRequest, NextResponse } from "next/server";
import { withQuotexTenant } from "@/lib/quotexAuth";
import { fetchQuotexChartByTf } from "@/lib/quotexMarket";
import { QX_TIMEFRAMES } from "@/lib/quotexStrategy";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    const sp = req.nextUrl.searchParams;
    const asset = (sp.get("asset") || "EURUSD").trim().toUpperCase();
    const tf = (sp.get("tf") || "1m").trim().toLowerCase();
    const count = Math.min(400, Math.max(40, Number(sp.get("count")) || 160));

    if (!/^[A-Z0-9_]{3,20}$/.test(asset)) {
      return NextResponse.json({ error: "Invalid asset" }, { status: 400 });
    }
    const tfId = tf === "60m" || tf === "1h" ? "15m" : tf;
    if (!QX_TIMEFRAMES.some((t) => t.id === tfId)) {
      return NextResponse.json({ error: "Timeframe must be 1m to 15m" }, { status: 400 });
    }

    const res = await fetchQuotexChartByTf(asset, tfId, count);
    if (!res.candles.length) {
      return NextResponse.json(
        { error: "No chart data available for this pair right now", candles: [], source: res.source },
        { status: 404 }
      );
    }
    return NextResponse.json({
      asset,
      timeframe: tfId,
      source: res.source,
      count: res.candles.length,
      candles: res.candles,
    });
  });
}
