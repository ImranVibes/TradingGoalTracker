import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import {
  appendCandlesToStore,
  getDataStatus,
  loadCandlesRange,
  parseUploadedCandles,
  resampleCandles,
  syncLatestFromSource,
} from "@/lib/btDataStore";
import { BT_TIMEFRAMES, type BtTimeframe } from "@/lib/btTypes";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const symbol = (sp.get("symbol") || "XAUUSD").toUpperCase();
  const status = getDataStatus(symbol);

  if (sp.get("candles") !== "1") {
    return NextResponse.json({ success: true, status });
  }

  const tfRaw = (sp.get("tf") || "5m") as BtTimeframe;
  const tf: BtTimeframe = BT_TIMEFRAMES.includes(tfRaw) ? tfRaw : "5m";
  const fromTime = sp.get("from") ? Number(sp.get("from")) : undefined;
  const toTime = sp.get("to") ? Number(sp.get("to")) : undefined;
  const maxBars = Math.min(8000, Math.max(100, Number(sp.get("limit") || 3000)));

  const raw1m = loadCandlesRange(symbol, fromTime, toTime);
  const resampled = resampleCandles(raw1m, tf);
  const sliced = resampled.length > maxBars ? resampled.slice(-maxBars) : resampled;
  return NextResponse.json({
    success: true,
    status,
    timeframe: tf,
    totalResampled: resampled.length,
    candles: sliced,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const symbol = String(body.symbol || "XAUUSD").toUpperCase();
    if (body.action === "sync") {
      const days = Math.min(29, Math.max(1, Number(body.days || 29)));
      const res = await syncLatestFromSource(symbol, days);
      return NextResponse.json({ success: true, ...res });
    }
    if (body.action === "upload") {
      const text = String(body.text || "");
      const source = String(body.source || "Uploaded CSV/JSON").slice(0, 60);
      if (!text.trim()) {
        return NextResponse.json({ success: false, error: "Empty file content" }, { status: 400 });
      }
      const parsed = parseUploadedCandles(text);
      if (parsed.length === 0) {
        return NextResponse.json({ success: false, error: "No valid OHLC candles found in uploaded file." }, { status: 400 });
      }
      const status = appendCandlesToStore(symbol, parsed, source);
      return NextResponse.json({
        success: true,
        status,
        imported: parsed.length,
        note: `Imported & validated ${parsed.length} candles into ${symbol} archive.`,
      });
    }
    return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Data operation failed" }, { status: 500 });
  }
}
