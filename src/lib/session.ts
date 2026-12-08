import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  signSessionToken,
  verifySessionToken,
} from "./auth-edge";
import { ensureBootstrapAdmin, getUserById, type AppUser } from "./users";

export interface SessionContext {
  user: AppUser;
}

export interface GateFailure {
  ok: false;
  response: NextResponse;
}

export type Gate = ({ ok: true } & SessionContext) | GateFailure;

function unauthorized(error = "Authentication required"): GateFailure {
  return {
    ok: false,
    response: NextResponse.json({ success: false, error }, { status: 401 }),
  };
}

function forbidden(error = "You do not have access to this resource"): GateFailure {
  return {
    ok: false,
    response: NextResponse.json({ success: false, error }, { status: 403 }),
  };
}

/**
 * Resolves the signed session cookie to the live user record. Role and access are
 * always read from storage, never from the request body or a client-editable value,
 * so changing `role` in the browser does nothing.
 */
export async function getSessionUser(req: NextRequest): Promise<AppUser | null> {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const { valid, payload } = await verifySessionToken(token);
  if (!valid || !payload) return null;

  if (payload.sub === "owner") {
    // Sessions issued before multi-user support belong to the install owner.
    const admin = await ensureBootstrapAdmin();
    return admin.status === "ACTIVE" ? admin : null;
  }

  const user = await getUserById(payload.sub);
  if (!user || user.status !== "ACTIVE") return null;
  if (typeof payload.sv === "number" && payload.sv !== user.sessionVersion) return null;
  return user;
}

export async function requireUser(req: NextRequest): Promise<Gate> {
  const user = await getSessionUser(req);
  if (!user) return unauthorized();
  return { ok: true, user };
}

export async function requireAdmin(req: NextRequest): Promise<Gate> {
  const user = await getSessionUser(req);
  if (!user) return unauthorized();
  // Authoritative: role comes from the database record, not the token payload.
  if (user.role !== "ADMIN") return forbidden("Administrator access required");
  return { ok: true, user };
}

export async function requireBotAccess(req: NextRequest): Promise<Gate> {
  const user = await getSessionUser(req);
  if (!user) return unauthorized();
  if (!user.botAccess) return forbidden("The bot is not enabled on this account");
  return { ok: true, user };
}

/**
 * Shares the session between the journal host and the binary subdomain while keeping
 * it off unrelated domains. Localhost and bare IPs stay host-only.
 */
export function sessionCookieDomain(hostHeader: string | null): string | undefined {
  const configured = (process.env.APP_COOKIE_DOMAIN || "").trim();
  if (configured) return configured;
  const hostname = (hostHeader || "").split(":")[0].toLowerCase();
  if (!hostname || hostname === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    return undefined;
  }
  const parts = hostname.split(".");
  if (parts.length < 3) return undefined;
  return `.${parts.slice(-2).join(".")}`;
}

export async function issueSessionCookie(
  res: NextResponse,
  user: AppUser,
  req: NextRequest
): Promise<void> {
  const now = Date.now();
  const token = await signSessionToken({
    sub: user.id,
    role: user.role,
    sv: user.sessionVersion,
    iat: now,
    exp: now + SESSION_MAX_AGE_SECONDS * 1000,
  });
  const isHttps =
    req.headers.get("x-forwarded-proto") === "https" || req.url.startsWith("https://");
  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    path: "/",
    domain: sessionCookieDomain(req.headers.get("host")),
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}
