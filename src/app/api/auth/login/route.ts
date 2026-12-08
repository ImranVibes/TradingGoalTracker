import { NextRequest, NextResponse } from "next/server";
import { extractClientIp } from "@/lib/auth";
import {
  getAuthAttemptState,
  recordFailedAuthAttempt,
  resetAuthAttempts,
  MAX_AUTH_ATTEMPTS,
} from "@/lib/db";
import { authenticateUser, toPublicUser } from "@/lib/users";
import { issueSessionCookie } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const ip = extractClientIp(req);
    const attemptState = await getAuthAttemptState(ip);

    if (attemptState.isLocked) {
      const mins = Math.ceil(attemptState.retryAfterSeconds / 60);
      return NextResponse.json(
        {
          success: false,
          locked: true,
          remainingAttempts: 0,
          maxAttempts: MAX_AUTH_ATTEMPTS,
          retryAfterSeconds: attemptState.retryAfterSeconds,
          error: `Too many failed attempts. Locked for ${mins} minute(s).`,
        },
        {
          status: 429,
          headers: { "Retry-After": String(attemptState.retryAfterSeconds) },
        }
      );
    }

    const body = await req.json().catch(() => ({}));
    const password = String(body.password ?? body.pin ?? "");
    // Backwards compatible: the old login screen only sent a PIN for the owner.
    const identifier = String(body.username ?? body.identifier ?? body.email ?? "admin").trim() || "admin";

    if (!password.trim()) {
      return NextResponse.json(
        {
          success: false,
          remainingAttempts: attemptState.remainingAttempts,
          maxAttempts: MAX_AUTH_ATTEMPTS,
          error: "Please enter your password.",
        },
        { status: 400 }
      );
    }

    const result = await authenticateUser(identifier, password);

    if (!result.ok || !result.user) {
      const updated = await recordFailedAuthAttempt(ip);
      if (updated.isLocked) {
        const mins = Math.ceil(updated.retryAfterSeconds / 60);
        return NextResponse.json(
          {
            success: false,
            locked: true,
            remainingAttempts: 0,
            maxAttempts: MAX_AUTH_ATTEMPTS,
            retryAfterSeconds: updated.retryAfterSeconds,
            error: `5 failed attempts reached. Access locked for ${mins} minutes.`,
          },
          {
            status: 429,
            headers: { "Retry-After": String(updated.retryAfterSeconds) },
          }
        );
      }

      return NextResponse.json(
        {
          success: false,
          locked: Boolean(result.locked),
          remainingAttempts: result.remainingAttempts ?? updated.remainingAttempts,
          maxAttempts: MAX_AUTH_ATTEMPTS,
          retryAfterSeconds: result.retryAfterSeconds ?? 0,
          error: result.error || "Incorrect username or password.",
        },
        { status: result.locked ? 429 : 401 }
      );
    }

    await resetAuthAttempts(ip);

    const res = NextResponse.json({
      success: true,
      message: "Signed in successfully.",
      user: toPublicUser(result.user),
      redirect: result.user.role === "ADMIN" ? "/" : "/binary-trading",
    });

    await issueSessionCookie(res, result.user, req);
    return res;
  } catch (error: any) {
    console.error("[API auth/login POST] Error:", error);
    return NextResponse.json(
      { success: false, error: "Authentication service error" },
      { status: 500 }
    );
  }
}
