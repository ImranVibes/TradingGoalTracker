import { NextRequest, NextResponse } from "next/server";
import {
  GOLD_SESSION_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  verifyGoldSessionToken,
  verifySessionToken,
} from "./lib/auth-edge";

const PUBLIC_PATHS = [
  "/login",
  "/register",
  "/gold-login",
  "/gold-register",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/register",
  "/api/auth/status",
  "/api/gold-auth/login",
  "/api/gold-auth/register",
  "/api/gold-auth/logout",
  "/api/gold-auth/sso",
  "/api/gold-auth/me",
  "/api/bt-auth/sso",
  "/api/health",
];

const BINARY_HOST = (process.env.BINARY_APP_HOST || "binary.vibetools.digital").toLowerCase();
const GOLD_HOST = (process.env.GOLD_APP_HOST || "gold.vibetools.digital").toLowerCase();
const BT_HOST = (process.env.BT_APP_HOST || "backtester.vibetools.digital").toLowerCase();
const MAIN_HOST = (process.env.MAIN_APP_HOST || "trading.vibetools.digital").toLowerCase();
const BINARY_ORIGIN = process.env.BINARY_APP_ORIGIN || `https://${BINARY_HOST}`;
const GOLD_ORIGIN = process.env.GOLD_APP_ORIGIN || `https://${GOLD_HOST}`;
const BT_ORIGIN = process.env.BT_APP_ORIGIN || `https://${BT_HOST}`;
const MAIN_ORIGIN = process.env.MAIN_APP_ORIGIN || `https://${MAIN_HOST}`;

function isStaticPath(pathname: string): boolean {
  return (
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt" ||
    pathname === "/manifest.webmanifest" ||
    pathname.startsWith("/models/") ||
    pathname.startsWith("/vendor/")
  );
}

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function applySecurityHeaders(res: NextResponse): NextResponse {
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  // Account data and admin responses must never sit in a shared cache.
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

/** Paths the binary subdomain is allowed to serve. Everything else lives on the journal. */
function isBinarySurface(pathname: string): boolean {
  if (isStaticPath(pathname)) return true;
  if (pathname === "/" || pathname === "/binary-trading" || pathname.startsWith("/binary-trading/")) {
    return true;
  }
  if (pathname === "/pocket-option" || pathname.startsWith("/pocket-option/")) {
    return true;
  }
  if (pathname === "/quotex" || pathname.startsWith("/quotex/")) {
    return true;
  }
  if (pathname.startsWith("/api/binary/")) return true;
  if (pathname.startsWith("/api/pocket-option/")) return true;
  if (pathname.startsWith("/api/quotex/")) return true;
  if (pathname === "/api/profile" || pathname.startsWith("/api/profile/")) return true;
  if (pathname === "/api/admin" || pathname.startsWith("/api/admin/")) return true;
  if (pathname === "/profile" || pathname.startsWith("/profile/")) return true;
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return true;
  return isPublicPath(pathname);
}

/** Paths the gold subdomain is allowed to serve. Never exposes the private journal or binary desk. */
function isGoldSurface(pathname: string): boolean {
  if (isStaticPath(pathname)) return true;
  if (
    pathname === "/" ||
    pathname === "/gold-trading" ||
    pathname.startsWith("/gold-trading/") ||
    pathname === "/gold-login" ||
    pathname === "/gold-register" ||
    pathname === "/gold-profile" ||
    pathname === "/gold-admin" ||
    pathname === "/login" ||
    pathname === "/register" ||
    pathname === "/profile" ||
    pathname === "/admin"
  ) {
    return true;
  }
  if (pathname.startsWith("/api/gold-portal/")) return true;
  if (pathname.startsWith("/api/gold-auth/") && pathname !== "/api/gold-auth/sso-handoff") return true;
  if (pathname.startsWith("/api/gold-admin/")) return true;
  if (pathname === "/api/health") return true;
  return false;
}

function isBtSurface(pathname: string): boolean {
  if (isStaticPath(pathname)) return true;
  if (
    pathname === "/" ||
    pathname === "/backtester" ||
    pathname.startsWith("/backtester/") ||
    pathname === "/gold-login" ||
    pathname === "/gold-register" ||
    pathname === "/gold-profile" ||
    pathname === "/gold-admin" ||
    pathname === "/login" ||
    pathname === "/register" ||
    pathname === "/admin"
  ) {
    return true;
  }
  if (pathname.startsWith("/api/bt/")) return true;
  if (pathname.startsWith("/api/bt-auth/") && pathname !== "/api/bt-auth/sso-handoff") return true;
  if (pathname.startsWith("/api/gold-auth/") && pathname !== "/api/gold-auth/sso-handoff") return true;
  if (pathname.startsWith("/api/gold-admin/")) return true;
  if (pathname.startsWith("/api/gold-portal/config")) return true;
  if (pathname === "/api/health") return true;
  return false;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hostname = (req.headers.get("host") || "").split(":")[0].toLowerCase();

  if (isStaticPath(pathname)) {
    return NextResponse.next();
  }

  const onBinaryHost = hostname === BINARY_HOST || hostname.startsWith("binary.");
  const onGoldHost = hostname === GOLD_HOST || hostname.startsWith("gold.");
  const onBtHost = hostname === BT_HOST || hostname.startsWith("backtester.");

  // Keep Backtester subdomain strictly isolated
  if (onBtHost) {
    if (!isBtSurface(pathname)) {
      if (pathname.startsWith("/api/")) {
        return applySecurityHeaders(
          NextResponse.json({ success: false, error: "Not available on Backtester host" }, { status: 403 })
        );
      }
      const dest = req.nextUrl.clone();
      dest.pathname = "/backtester";
      dest.search = "";
      return applySecurityHeaders(NextResponse.redirect(dest));
    }
    if (pathname === "/login") {
      const dest = req.nextUrl.clone();
      dest.pathname = "/gold-login";
      return applySecurityHeaders(NextResponse.redirect(dest));
    }
    if (pathname === "/register") {
      const dest = req.nextUrl.clone();
      dest.pathname = "/gold-register";
      return applySecurityHeaders(NextResponse.redirect(dest));
    }
    if (pathname === "/admin") {
      const dest = req.nextUrl.clone();
      dest.pathname = "/gold-admin";
      return applySecurityHeaders(NextResponse.redirect(dest));
    }
  }

  // Keep Gold subdomain strictly isolated from Trading Journal and Binary Trading
  if (onGoldHost) {
    if (!isGoldSurface(pathname)) {
      if (pathname.startsWith("/api/")) {
        return applySecurityHeaders(
          NextResponse.json({ success: false, error: "Not available on Gold Trading host" }, { status: 403 })
        );
      }
      const dest = req.nextUrl.clone();
      dest.pathname = "/gold-trading";
      dest.search = "";
      return applySecurityHeaders(NextResponse.redirect(dest));
    }
    if (pathname === "/login") {
      const dest = req.nextUrl.clone();
      dest.pathname = "/gold-login";
      return applySecurityHeaders(NextResponse.redirect(dest));
    }
    if (pathname === "/register") {
      const dest = req.nextUrl.clone();
      dest.pathname = "/gold-register";
      return applySecurityHeaders(NextResponse.redirect(dest));
    }
    if (pathname === "/profile") {
      const dest = req.nextUrl.clone();
      dest.pathname = "/gold-profile";
      return applySecurityHeaders(NextResponse.redirect(dest));
    }
    if (pathname === "/admin") {
      const dest = req.nextUrl.clone();
      dest.pathname = "/gold-admin";
      return applySecurityHeaders(NextResponse.redirect(dest));
    }
  }

  // The platform is split: keep journal pages off the binary domain.
  if (onBinaryHost && !isBinarySurface(pathname)) {
    const destination = new URL(pathname + req.nextUrl.search, MAIN_ORIGIN);
    return applySecurityHeaders(NextResponse.redirect(destination));
  }

  // ...and keep the binary desk on its own origin.
  if (!onBinaryHost && hostname === MAIN_HOST && pathname.startsWith("/binary-trading")) {
    return applySecurityHeaders(NextResponse.redirect(new URL("/", BINARY_ORIGIN)));
  }

  // ...and redirect bare /gold-trading on main production host to gold.vibetools.digital
  if (!onGoldHost && hostname === MAIN_HOST && pathname.startsWith("/gold-trading")) {
    return applySecurityHeaders(NextResponse.redirect(new URL("/gold-trading", GOLD_ORIGIN)));
  }

  const journalToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const goldToken = req.cookies.get(GOLD_SESSION_COOKIE_NAME)?.value;
  const [journalCheck, goldCheck] = await Promise.all([
    verifySessionToken(journalToken),
    verifyGoldSessionToken(goldToken),
  ]);

  const journalValid = journalCheck.valid;
  const journalIsAdmin = journalValid && (!journalCheck.payload?.role || journalCheck.payload.role === "ADMIN");
  const goldValid = goldCheck.valid;
  const goldIsAdmin = goldValid && goldCheck.payload?.role === "ADMIN";
  const hasGoldAccess = goldValid || journalIsAdmin;
  const isGoldAdmin = goldIsAdmin || journalIsAdmin;
  const valid = journalValid;
  const isAdmin = journalIsAdmin;

  if ((pathname === "/gold-login" || pathname === "/gold-register") && hasGoldAccess) {
    const url = req.nextUrl.clone();
    url.pathname = "/gold-trading";
    url.search = "";
    return applySecurityHeaders(NextResponse.redirect(url));
  }

  if (onGoldHost && pathname === "/") {
    const url = req.nextUrl.clone();
    url.pathname = hasGoldAccess ? "/gold-trading" : "/gold-login";
    url.search = "";
    return applySecurityHeaders(hasGoldAccess ? NextResponse.rewrite(url) : NextResponse.redirect(url));
  }

  if (onBtHost && pathname === "/") {
    const url = req.nextUrl.clone();
    url.pathname = hasGoldAccess ? "/backtester" : "/gold-login";
    url.search = "";
    return applySecurityHeaders(hasGoldAccess ? NextResponse.rewrite(url) : NextResponse.redirect(url));
  }

  if (
    pathname === "/backtester" ||
    pathname.startsWith("/backtester/") ||
    pathname.startsWith("/api/bt/")
  ) {
    if (!hasGoldAccess) {
      if (pathname.startsWith("/api/")) {
        return applySecurityHeaders(
          NextResponse.json({ success: false, error: "Authentication required" }, { status: 401 })
        );
      }
      const loginUrl = req.nextUrl.clone();
      loginUrl.pathname = "/gold-login";
      loginUrl.search = "";
      return applySecurityHeaders(NextResponse.redirect(loginUrl));
    }
    return applySecurityHeaders(NextResponse.next());
  }

  // Redirect bare /backtester on main production host to backtester.vibetools.digital
  if (!onBtHost && hostname === MAIN_HOST && pathname.startsWith("/backtester")) {
    return applySecurityHeaders(NextResponse.redirect(new URL("/backtester", BT_ORIGIN)));
  }

  // Gold routes use Gold auth (or Journal Admin)
  if (
    pathname === "/gold-trading" ||
    pathname.startsWith("/gold-trading/") ||
    pathname === "/gold-profile" ||
    pathname === "/gold-admin" ||
    pathname.startsWith("/api/gold-portal/") ||
    pathname.startsWith("/api/gold-admin/")
  ) {
    if (isPublicPath(pathname)) {
      return applySecurityHeaders(NextResponse.next());
    }
    if (!hasGoldAccess) {
      if (pathname.startsWith("/api/")) {
        return applySecurityHeaders(
          NextResponse.json({ success: false, error: "Authentication required" }, { status: 401 })
        );
      }
      const loginUrl = req.nextUrl.clone();
      loginUrl.pathname = "/gold-login";
      loginUrl.search = "";
      return applySecurityHeaders(NextResponse.redirect(loginUrl));
    }
    if ((pathname === "/gold-admin" || pathname.startsWith("/api/gold-admin/")) && !isGoldAdmin) {
      if (pathname.startsWith("/api/")) {
        return applySecurityHeaders(
          NextResponse.json({ success: false, error: "Administrator access required" }, { status: 403 })
        );
      }
      const url = req.nextUrl.clone();
      url.pathname = "/gold-trading";
      url.search = "";
      return applySecurityHeaders(NextResponse.redirect(url));
    }
    return applySecurityHeaders(NextResponse.next());
  }

  if (pathname === "/login" && valid) {
    const url = req.nextUrl.clone();
    url.pathname = isAdmin ? "/" : "/binary-trading";
    url.search = "";
    return applySecurityHeaders(NextResponse.redirect(url));
  }

  // Registration is for signed-out visitors; signed-in users go to their desk.
  if (pathname === "/register" && valid && !onBinaryHost) {
    const url = req.nextUrl.clone();
    url.pathname = isAdmin ? "/" : "/binary-trading";
    url.search = "";
    return applySecurityHeaders(NextResponse.redirect(url));
  }

  if (isPublicPath(pathname)) {
    return applySecurityHeaders(NextResponse.next());
  }

  if (!valid) {
    if (pathname.startsWith("/api/")) {
      return applySecurityHeaders(
        NextResponse.json(
          { success: false, error: "Authentication required" },
          { status: 401 }
        )
      );
    }

    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = "/login";
    if (pathname !== "/" && pathname !== "/binary-trading") {
      loginUrl.searchParams.set("next", pathname);
    } else {
      loginUrl.search = "";
    }
    return applySecurityHeaders(NextResponse.redirect(loginUrl));
  }

  // Regular users only get the binary desk, their profile and their binary APIs.
  if (!isAdmin) {
    const allowedForUser =
      isBinarySurface(pathname) ||
      pathname.startsWith("/api/auth/") ||
      pathname === "/api/health";
    if (!allowedForUser) {
      if (pathname.startsWith("/api/")) {
        return applySecurityHeaders(
          NextResponse.json(
            { success: false, error: "Administrator access required" },
            { status: 403 }
          )
        );
      }
      const url = req.nextUrl.clone();
      url.pathname = "/binary-trading";
      url.search = "";
      return applySecurityHeaders(NextResponse.redirect(url));
    }
  }

  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    if (!isAdmin) {
      const url = req.nextUrl.clone();
      url.pathname = "/binary-trading";
      url.search = "";
      return applySecurityHeaders(NextResponse.redirect(url));
    }
  }

  // Only authenticated sessions get the desk at the bare binary URL.
  if (onBinaryHost && pathname === "/") {
    const url = req.nextUrl.clone();
    url.pathname = "/binary-trading";
    return applySecurityHeaders(NextResponse.rewrite(url));
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
