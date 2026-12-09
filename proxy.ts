import { NextResponse, type NextRequest } from "next/server";
import { authSessionKind } from "@/lib/auth-policy";

/**
 * Headers every app response carries. The host's nginx adds HSTS only (server contract), so the app sets the
 * rest: no framing by other sites (staff actions must not be clickjackable), no MIME sniffing, and a referrer
 * that never leaks paths across origins. A full content security policy is still open work.
 *
 * The Admin has no public surface to route away from: its pages and API routes are admin-only already.
 */
const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

const RETRY_AFTER = "10";

/**
 * A 503 from the proxy (plan D3): JSON in the shape of the API's own errors for /api/*, a minimal page otherwise.
 * Carries `Set-Cookie` lines too: after a committed rotation the successor refresh cookie must reach the browser.
 */
function unavailable(pathname: string, cookies: string[]) {
  const headers = new Headers({ ...SECURITY_HEADERS, "Retry-After": RETRY_AFTER, "Cache-Control": "no-store" });
  for (const line of cookies) headers.append("Set-Cookie", line);
  const message = "Sign-in could not be checked. Please try again.";
  if (pathname.startsWith("/api/")) {
    headers.set("Content-Type", "application/json");
    return new NextResponse(JSON.stringify({ error: message, retryAfter: Number(RETRY_AFTER) }), { status: 503, headers });
  }
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new NextResponse(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Try again shortly</title><main style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem"><h1>${message}</h1><p>Your work is safe. Reload this page in a few seconds.</p></main></html>`,
    { status: 503, headers },
  );
}

export async function proxy(request: NextRequest) {
  // id-token mode (and unset): headers only, as before.
  if (authSessionKind(process.env.AUTH_SESSION_KIND) !== "session-cookie")
    return NextResponse.next({ headers: SECURITY_HEADERS });
  // Sign-in and sign-out never renew: a Backend outage must not stop someone from signing out, and a new sign-in
  // replaces the old cookies anyway.
  if (request.nextUrl.pathname === "/api/auth/session") return NextResponse.next({ headers: SECURITY_HEADERS });
  // Renewal (plan D14) lives here because pages cannot set cookies while rendering. Loaded only in this mode.
  const { prepareForProxy } = await import("@/lib/session-server");
  let prepared;
  try {
    prepared = await prepareForProxy(request.headers.get("host") ?? request.nextUrl.host, request.headers.get("cookie") ?? "");
  } catch (error) {
    // A broken key file or setting: never a guest. Renewal's own failures are mapped inside and don't throw.
    console.error("[auth] proxy failed", error instanceof Error ? error.name : "unknown");
    return unavailable(request.nextUrl.pathname, []);
  }
  if (prepared.status === "unavailable") return unavailable(request.nextUrl.pathname, prepared.cookies);
  const headers = new Headers(request.headers);
  if (prepared.cookieHeader !== null) headers.set("cookie", prepared.cookieHeader);
  const response = NextResponse.next({ request: { headers }, headers: SECURITY_HEADERS });
  for (const line of prepared.cookies) response.headers.append("Set-Cookie", line);
  return response;
}

export const config = {
  // Built assets and public files are served before the app.
  matcher: ["/((?!_next/|assets/|fonts/|media/|favicon\\.svg).*)"],
};
