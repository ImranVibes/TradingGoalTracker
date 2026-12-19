import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { createGoldSsoCode } from "@/lib/goldUsers";

export const dynamic = "force-dynamic";

const BT_HOST = (process.env.BT_APP_HOST || "backtester.vibetools.digital").toLowerCase();
const BT_ORIGIN = process.env.BT_APP_ORIGIN || `https://${BT_HOST}`;

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) {
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    return NextResponse.redirect(loginUrl);
  }
  const code = createGoldSsoCode();
  const hostname = (req.headers.get("host") || "").split(":")[0].toLowerCase();
  const isLocal = hostname === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
  const targetBase = isLocal ? req.nextUrl.origin : BT_ORIGIN;
  const dest = new URL("/api/bt-auth/sso", targetBase);
  dest.searchParams.set("code", code);
  return NextResponse.redirect(dest);
}
