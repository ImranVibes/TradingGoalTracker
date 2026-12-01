import { NextRequest, NextResponse } from "next/server";
import {
  exchangeCTraderCode,
  fetchAllLinkedAccounts,
  getActiveSelection,
  setActiveSelection,
} from "@/lib/ctrader";

export const dynamic = "force-dynamic";

function resolveOrigin(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") || (host?.includes("localhost") ? "http" : "https");
  if (host) return `${proto}://${host}`;
  return req.nextUrl.origin;
}

export async function GET(req: NextRequest) {
  const origin = resolveOrigin(req);
  const portalUrl = new URL("/gold-trading", origin);

  const error = req.nextUrl.searchParams.get("error");
  if (error) {
    portalUrl.searchParams.set("auth_error", error);
    return NextResponse.redirect(portalUrl);
  }

  const code = req.nextUrl.searchParams.get("code");
  if (!code) {
    portalUrl.searchParams.set("auth_error", "Missing OAuth authorization code");
    return NextResponse.redirect(portalUrl);
  }

  try {
    const redirectUri = `${origin}/api/ctrader/callback`;
    const tokens = await exchangeCTraderCode(code, redirectUri);
    const accounts = await fetchAllLinkedAccounts(tokens.accessToken);

    const existing = await getActiveSelection();
    if (!existing && accounts.length > 0) {
      // Safety first: default to Demo account if available
      const demo = accounts.find((a) => !a.isLive) || accounts[0];
      await setActiveSelection({
        ctidTraderAccountId: demo.ctidTraderAccountId,
        isLive: demo.isLive,
        traderLogin: demo.traderLogin,
        brokerName: demo.brokerName,
      });
    }

    portalUrl.searchParams.set("connected", "1");
    return NextResponse.redirect(portalUrl);
  } catch (err: any) {
    portalUrl.searchParams.set("auth_error", err?.message || "OAuth exchange failed");
    return NextResponse.redirect(portalUrl);
  }
}
