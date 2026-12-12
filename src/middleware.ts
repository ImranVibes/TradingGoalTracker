import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "./lib/auth-edge";

const PUBLIC_PATHS = [
  "/login",
  "/register",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/register",
  "/api/auth/status",
  "/api/health",
];

const BINARY_HOST = (process.env.BINARY_APP_HOST || "binary.vibetools.digital").toLowerCase();
const MAIN_HOST = (process.env.MAIN_APP_HOST || "trading.vibetools.digital").toLowerCase();
const BINARY_ORIGIN = process.env.BINARY_APP_ORIGIN || `https://${BINARY_HOST}`;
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
  if (pathname.startsWith("/api/binary/")) return true;
  if (pathname.startsWith("/api/pocket-option/")) return true;
  if (pathname === "/api/profile" || pathname.startsWith("/api/profile/")) return true;
  if (pathname === "/api/admin" || pathname.startsWith("/api/admin/")) return true;
  if (pathname === "/profile" || pathname.startsWith("/profile/")) return true;
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return true;
  return isPublicPath(pathname);
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hostname = (req.headers.get("host") || "").split(":")[0].toLowerCase();

  if (isStaticPath(pathname)) {
    return NextResponse.next();
  }

  const onBinaryHost = hostname === BINARY_HOST || hostname.startsWith("binary.");

  // The platform is split: keep journal pages off the binary domain.
  if (onBinaryHost && !isBinarySurface(pathname)) {
    const destination = new URL(pathname + req.nextUrl.search, MAIN_ORIGIN);
    return applySecurityHeaders(NextResponse.redirect(destination));
  }

  // ...and keep the binary desk on its own origin.
  if (!onBinaryHost && hostname === MAIN_HOST && pathname.startsWith("/binary-trading")) {
    return applySecurityHeaders(NextResponse.redirect(new URL("/", BINARY_ORIGIN)));
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const { valid, payload } = await verifySessionToken(token);
  const isAdmin = !payload?.role || payload.role === "ADMIN";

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
