import { NextRequest, NextResponse } from "next/server";
import { consumeGoldSsoCode } from "@/lib/goldUsers";
import { issueGoldSessionCookie } from "@/lib/goldSession";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") || "";
  const adminUser = await consumeGoldSsoCode(code);

  if (!adminUser) {
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = "/gold-login";
    loginUrl.searchParams.set("error", "sso_expired");
    return NextResponse.redirect(loginUrl);
  }

  const dest = req.nextUrl.clone();
  dest.pathname = "/gold-trading";
  dest.search = "";
  const res = NextResponse.redirect(dest);
  await issueGoldSessionCookie(res, adminUser, req);
  return res;
}
