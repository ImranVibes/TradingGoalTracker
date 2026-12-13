import { NextRequest, NextResponse } from "next/server";
import { authenticateGoldUser, checkGoldAuthRateLimit, toPublicGoldUser } from "@/lib/goldUsers";
import { issueGoldSessionCookie } from "@/lib/goldSession";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";

    if (!checkGoldAuthRateLimit(`login:${ip}`, 20, 10 * 60 * 1000)) {
      return NextResponse.json(
        { success: false, error: "Too many login attempts from your IP. Please wait 10 minutes." },
        { status: 429, headers: { "Retry-After": "600" } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const identifier = String(body.identifier || body.email || body.username || "").trim();
    const password = String(body.password || "");

    if (!identifier || !password) {
      return NextResponse.json(
        { success: false, error: "Email/username and password are required." },
        { status: 400 }
      );
    }

    const result = await authenticateGoldUser(identifier, password, ip);
    if (!result.ok) {
      return NextResponse.json(
        { success: false, code: result.code, error: result.error },
        { status: result.statusCode }
      );
    }

    const res = NextResponse.json({
      success: true,
      user: toPublicGoldUser(result.user),
    });
    await issueGoldSessionCookie(res, result.user, req);
    return res;
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Login failed" },
      { status: 500 }
    );
  }
}
