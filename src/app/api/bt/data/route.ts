import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import {
  appendCandlesToStore,
  cleanupStaleSymbols,
  getDataStatus,
  listCachedSymbols,
  loadCandlesForTf,
  maybeAutoCleanup,
  parseUploadedCandles,
  syncLatestFromSource,
  touchSymbolAccess,
} from "@/lib/btDataStore";
import { BT_TIMEFRAMES, type BtTimeframe } from "@/lib/btTypes";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

  maybeAutoCleanup();
  const sp = req.nextUrl.searchParams;
  const symbol = (sp.get("symbol") || "XAUUSD").toUpperCase();
  touchSymbolAccess(symbol);
  const status = getDataStatus(symbol);
  const cachedSymbols = listCachedSymbols();

  if (sp.get("candles") !== "1") {
    return NextResponse.json({ success: true, status, cachedSymbols });
  }

  const tfRaw = (sp.get("tf") || "5m") as BtTimeframe;
  const tf: BtTimeframe = BT_TIMEFRAMES.includes(tfRaw) ? tfRaw : "5m";
  const fromTime = sp.get("from") ? Number(sp.get("from")) : undefined;
  const toTime = sp.get("to") ? Number(sp.get("to")) : undefined;
  const maxBars = Math.min(8000, Math.max(100, Number(sp.get("limit") || 3000)));

  const resampled = loadCandlesForTf(symbol, tf, fromTime, toTime);
  const sliced = resampled.length > maxBars ? resampled.slice(-maxBars) : resampled;
  return NextResponse.json({
    success: true,
    status,
    cachedSymbols,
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
    if (body.action === "cleanup") {
      const days = Math.max(1, Number(body.maxAgeDays || 7));
      const res = cleanupStaleSymbols(days);
      return NextResponse.json({
        success: true,
        ...res,
        cachedSymbols: listCachedSymbols(),
        note: res.removed.length > 0
          ? `Cleaned ${res.removed.length} unused symbol(s): ${res.removed.join(", ")} (${(res.freedBytes / 1024 / 1024).toFixed(2)} MB freed). XAUUSD kept permanently.`
          : "No unused non-Gold symbols older than 7 days.",
      });
    }
    if (body.action === "sync") {
      const days = Math.min(29, Math.max(1, Number(body.days || 29)));
      const res = await syncLatestFromSource(symbol, days);
      return NextResponse.json({ success: true, ...res, cachedSymbols: listCachedSymbols() });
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
