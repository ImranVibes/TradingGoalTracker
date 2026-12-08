import { NextRequest, NextResponse } from "next/server";
import { extractClientIp } from "@/lib/auth";
import { getAuthAttemptState, MAX_AUTH_ATTEMPTS } from "@/lib/db";
import { getSessionUser } from "@/lib/session";
import { toPublicUser } from "@/lib/users";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    const ip = extractClientIp(req);
    const state = await getAuthAttemptState(ip);

    return NextResponse.json({
      success: true,
      authenticated: Boolean(user),
      user: user ? toPublicUser(user) : null,
      locked: state.isLocked,
      remainingAttempts: state.remainingAttempts,
      maxAttempts: MAX_AUTH_ATTEMPTS,
      retryAfterSeconds: state.retryAfterSeconds,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, authenticated: false, error: error.message },
      { status: 500 }
    );
  }
}
