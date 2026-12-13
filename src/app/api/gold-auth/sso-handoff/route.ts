import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { createGoldSsoCode } from "@/lib/goldUsers";

export const dynamic = "force-dynamic";

const GOLD_HOST = (process.env.GOLD_APP_HOST || "gold.vibetools.digital").toLowerCase();
const GOLD_ORIGIN = process.env.GOLD_APP_ORIGIN || `https://${GOLD_HOST}`;

/**
 * Only an authenticated Trading Journal ADMIN can hit this endpoint from the sidebar.
 * Generates a 90-second single-use HMAC-signed SSO code and redirects straight into
 * the Gold Trading platform as the fixed Admin without prompting for credentials.
 */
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
  const targetBase = isLocal ? req.nextUrl.origin : GOLD_ORIGIN;
  const dest = new URL("/api/gold-auth/sso", targetBase);
  dest.searchParams.set("code", code);

  return NextResponse.redirect(dest);
}
