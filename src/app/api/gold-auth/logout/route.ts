import { NextRequest, NextResponse } from "next/server";
import { clearGoldSessionCookie } from "@/lib/goldSession";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const res = NextResponse.json({ success: true });
  clearGoldSessionCookie(res, req);
  return res;
}
