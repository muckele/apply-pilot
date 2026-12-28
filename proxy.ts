import { NextRequest, NextResponse } from "next/server";

// The companion sign-in page and its code exchange must work without a session: they are
// how the companion's automated window, which Google refuses, gets one.
const publicPagePaths = new Set(["/", "/login", "/signup", "/companion-sign-in", "/privacy", "/terms", "/extension"]);

const publicApiPrefixes = [
  "/api/auth",
  "/api/companion-sign-in",
  "/api/health",
  "/api/gmail/callback",
  "/api/cron/job-discovery"
];

function hasSessionCookie(request: NextRequest) {
  return [
    "authjs.session-token",
    "__Secure-authjs.session-token",
    "next-auth.session-token",
    "__Secure-next-auth.session-token"
  ].some((name) => Boolean(request.cookies.get(name)?.value));
}

// The Apply Pilot extension calls these with its own scoped token (Bearer jmc_...) and no
// cookie. Each route checks that token itself; this list only stops the cookie gate from
// answering first. Nothing else accepts a bearer token.
const ID = "[a-z0-9]{20,40}";
export const EXTENSION_BEARER_PATHS: readonly RegExp[] = [
  /^\/api\/browser-capture(?:\/answers)?$/,
  /^\/api\/browser-extension\/(?:session|applies)$/,
  new RegExp(`^/api/browser-extension/runs/${ID}/writer-bindings$`),
  new RegExp(`^/api/application-runs/${ID}(?:/(?:form-inspection|answer-packet|fill-attempt|complete-by-user))?$`),
  // QA-2c: the approved document for one acquired file field of a live Fill.
  new RegExp(`^/api/application-runs/${ID}/fill-attempt/documents/[a-f0-9]{64}$`)
];

function hasExtensionBearerToken(request: NextRequest) {
  const authorization = request.headers.get("authorization") ?? "";
  return /^Bearer jmc_[A-Za-z0-9_-]+$/.test(authorization) &&
    EXTENSION_BEARER_PATHS.some((pattern) => pattern.test(request.nextUrl.pathname));
}

function isPublicPath(pathname: string) {
  return (
    publicPagePaths.has(pathname) ||
    publicApiPrefixes.some((prefix) =>
      pathname === prefix || pathname.startsWith(`${prefix}/`)
    ) ||
    (pathname.startsWith("/api/interviews/") && pathname.endsWith("/audio/upload"))
  );
}

export const REQUESTED_PATH_HEADER = "x-apply-pilot-path";

// Pages that send someone to /agree first (lib/page-context.ts) read this to bring them back after.
// It is always set here, from the URL itself, so a header the browser sent is replaced.
function nextWithRequestedPath(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set(REQUESTED_PATH_HEADER, request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    isPublicPath(pathname) ||
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt"
  ) {
    return NextResponse.next();
  }

  if (process.env.NODE_ENV !== "production" && process.env.ALLOW_DEMO_USER === "true") {
    return nextWithRequestedPath(request);
  }

  if (hasSessionCookie(request) || hasExtensionBearerToken(request)) {
    return nextWithRequestedPath(request);
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Authentication required" },
      { status: 401, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("callbackUrl", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"]
};
