import { NextRequest, NextResponse } from "next/server";
import { getCTraderAuthUrl } from "@/lib/ctrader";

export const dynamic = "force-dynamic";

function resolveOrigin(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") || (host?.includes("localhost") ? "http" : "https");
  if (host) return `${proto}://${host}`;
  return req.nextUrl.origin;
}

export async function GET(req: NextRequest) {
  try {
    const origin = resolveOrigin(req);
    const redirectUri = `${origin}/api/ctrader/callback`;
    const authUrl = getCTraderAuthUrl(redirectUri);

    if (req.nextUrl.searchParams.get("mode") === "json") {
      return NextResponse.json({ success: true, authUrl, redirectUri });
    }
    return NextResponse.redirect(authUrl);
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to generate cTrader auth URL" },
      { status: 500 }
    );
  }
}
