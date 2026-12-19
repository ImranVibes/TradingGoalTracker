import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { getUserBtDrawings, saveUserBtDrawings } from "@/lib/btStorage";
import type { BtDrawing } from "@/lib/btTypes";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  const symbol = req.nextUrl.searchParams.get("symbol") || "XAUUSD";
  const drawings = await getUserBtDrawings(auth.user.id, symbol);
  return NextResponse.json({ success: true, drawings });
}

export async function POST(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  try {
    const body = await req.json();
    const symbol = String(body.symbol || "XAUUSD");
    const drawings = Array.isArray(body.drawings) ? (body.drawings as BtDrawing[]) : [];
    const saved = await saveUserBtDrawings(auth.user.id, symbol, drawings);
    return NextResponse.json({ success: true, drawings: saved });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Failed to save drawings" }, { status: 500 });
  }
}
