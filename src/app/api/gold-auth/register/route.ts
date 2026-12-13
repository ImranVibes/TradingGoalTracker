import { NextRequest, NextResponse } from "next/server";
import { checkGoldAuthRateLimit, registerGoldUser } from "@/lib/goldUsers";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";

    if (!checkGoldAuthRateLimit(`register:${ip}`, 8, 15 * 60 * 1000)) {
      return NextResponse.json(
        { success: false, error: "Too many registration attempts. Please try again later." },
        { status: 429, headers: { "Retry-After": "900" } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const result = await registerGoldUser({
      name: String(body.name || ""),
      email: String(body.email || ""),
      username: String(body.username || ""),
      password: String(body.password || ""),
      ip,
    });

    if (!result.ok) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }

    // Never issue a session cookie on registration; account must be approved by Admin first.
    return NextResponse.json(
      {
        success: true,
        pendingApproval: true,
        message: "Registration submitted! Your account is awaiting Admin approval before you can log in.",
        user: result.user,
      },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Registration failed" },
      { status: 500 }
    );
  }
}
