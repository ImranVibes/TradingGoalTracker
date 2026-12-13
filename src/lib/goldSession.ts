import { NextRequest, NextResponse } from "next/server";
import {
  GOLD_SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  signSessionToken,
  verifyGoldSessionToken,
} from "./auth-edge";
import { getSessionUser as getJournalSessionUser } from "./session";
import { ensureGoldAdmin, getGoldUserById, type GoldUser } from "./goldUsers";

export interface GoldSessionContext {
  user: GoldUser;
}

export type GoldGate =
  | ({ ok: true } & GoldSessionContext)
  | { ok: false; response: NextResponse };

function unauthorized(error = "Authentication required"): GoldGate {
  return {
    ok: false,
    response: NextResponse.json({ success: false, error }, { status: 401 }),
  };
}

function forbidden(error = "Administrator access required"): GoldGate {
  return {
    ok: false,
    response: NextResponse.json({ success: false, error }, { status: 403 }),
  };
}

/**
 * Resolves the authenticated Gold Trading user strictly from the database.
 * - Checks `tg_gold_session` (platform="gold") cookie.
 * - Verifies live `status === "ACTIVE"` and `sessionVersion === payload.sv` in `gold_users`.
 * - If no Gold cookie is present, allows an authenticated Journal `ADMIN` (`tg_session`)
 *   to act as the Gold Admin seamlessly.
 */
export async function getGoldSessionUser(req: NextRequest): Promise<GoldUser | null> {
  const token = req.cookies.get(GOLD_SESSION_COOKIE_NAME)?.value;
  if (token) {
    const { valid, payload } = await verifyGoldSessionToken(token);
    if (valid && payload) {
      const user = await getGoldUserById(payload.sub);
      if (
        user &&
        user.status === "ACTIVE" &&
        (typeof payload.sv !== "number" || payload.sv === user.sessionVersion)
      ) {
        return user;
      }
    }
  }

  // Fallback: Journal ADMIN on the same deployment may access Gold Portal as Admin
  const journalUser = await getJournalSessionUser(req).catch(() => null);
  if (journalUser && journalUser.role === "ADMIN" && journalUser.status === "ACTIVE") {
    return ensureGoldAdmin();
  }

  return null;
}

export async function requireGoldUser(req: NextRequest): Promise<GoldGate> {
  const user = await getGoldSessionUser(req);
  if (!user) return unauthorized();
  return { ok: true, user };
}

export async function requireGoldAdmin(req: NextRequest): Promise<GoldGate> {
  const user = await getGoldSessionUser(req);
  if (!user) return unauthorized();
  if (user.role !== "ADMIN") return forbidden("Administrator access required");
  return { ok: true, user };
}

export async function issueGoldSessionCookie(
  res: NextResponse,
  user: GoldUser,
  req: NextRequest
): Promise<void> {
  const now = Date.now();
  const token = await signSessionToken({
    sub: user.id,
    role: user.role,
    sv: user.sessionVersion,
    platform: "gold",
    iat: now,
    exp: now + SESSION_MAX_AGE_SECONDS * 1000,
  });
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
  const isSecure = proto === "https";

  res.cookies.set(GOLD_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure,
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function clearGoldSessionCookie(res: NextResponse, req: NextRequest): void {
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
  const isSecure = proto === "https";
  res.cookies.set(GOLD_SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure,
    path: "/",
    maxAge: 0,
  });
}
