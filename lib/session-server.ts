/**
 * Wires the session-cookie mode to the server environment (settings, key files, firebase-admin, the Backend). The
 * logic lives in `session-renewal.ts` and `session-signin.ts`, which take all of this as injected deps. Server-only.
 */
import { readFileSync } from "node:fs";
import { authSessionKind } from "@/lib/auth-policy";
import { consoleSink } from "@/lib/auth-log";
import { firebaseSettings } from "@/lib/firebase-config";
import { createSessionCookie, getUser } from "@/lib/firebase-admin";
import { verifyFirebaseToken } from "@/lib/firebase-verifier";
import { legacyCookieToClear, localAuthHost, sessionCookieNames } from "@/lib/product-auth";
import { internalClient } from "@/lib/refresh-client";
import { importRefreshKeys, type RefreshKeys } from "@/lib/refresh-crypto";
import { BackendError } from "@/lib/request/backend";
import { firebaseSessionCookieVerifier } from "@/lib/request/firebase-token-verifier";
import { Bearer, sessionToken } from "@/lib/request/principal";
import { backendAs } from "@/lib/request/worker";
import { clearLines, type CookieEnv } from "@/lib/session-cookies";
import { prepareRequest, revokeFamilyFromMeta, sessionEndsIn, type RenewalDeps } from "@/lib/session-renewal";
import type { SignInDeps } from "@/lib/session-signin";
import { setting } from "@/lib/settings";

export const sessionCookieMode = () => authSessionKind(setting("AUTH_SESSION_KIND")) === "session-cookie";

export function cookieEnv(host: string): CookieEnv {
  return { names: sessionCookieNames(host), secure: !localAuthHost(host), legacy: legacyCookieToClear(host) };
}

/** Clear lines for a signed-out reply; none in `id-token` mode. */
export function clearCookiesFor(request: Request): string[] {
  return sessionCookieMode() ? clearLines(cookieEnv(request.headers.get("host") ?? new URL(request.url).host)) : [];
}

let keys: Promise<RefreshKeys> | null = null;
const refreshKeys = () => (keys ??= importRefreshKeys(new Uint8Array(readFileSync(setting("ADMIN_REFRESH_KEY_FILE")!))));
const fetchFn = (url: string, init: RequestInit) => fetch(url, init);

let internalKey: string | null = null;
function internal() {
  // Read once, like the refresh key: the proxy builds these deps for every request.
  internalKey ??= readFileSync(setting("ADMIN_REFRESH_INTERNAL_KEY_FILE")!, "utf8").trim();
  return internalClient(fetchFn, setting("GAME_API_INTERNAL_URL")!, internalKey);
}

function common(host: string) {
  const settings = firebaseSettings(host);
  const options = { projectId: settings.config!.projectId, emulator: !!settings.emulatorUrl };
  return {
    cookies: cookieEnv(host),
    fetch: fetchFn,
    secureToken: { apiKey: setting("FIREBASE_SERVER_API_KEY") ?? "emulator", emulatorUrl: settings.emulatorUrl },
    getUser: (uid: string) => getUser(uid, host),
    createSessionCookie: (idToken: string, ms: number) => createSessionCookie(idToken, ms, host),
    now: () => Date.now(),
    log: consoleSink,
    options,
  };
}

export async function renewalDeps(host: string): Promise<RenewalDeps> {
  const { options, ...rest } = common(host);
  return {
    ...rest,
    keys: await refreshKeys(),
    internal: internal(),
    verifyIdToken: (token) => verifyFirebaseToken(token, options),
    verifySession: (token) => firebaseSessionCookieVerifier(options).verify(token),
  };
}

export async function signInDeps(host: string): Promise<SignInDeps> {
  const { options: _options, ...rest } = common(host);
  return {
    ...rest,
    keys: await refreshKeys(),
    async register(session, body) {
      try {
        return { status: (await backendAs(new Bearer(session), 4000).sendWithStatus("POST", "/v1/me/admin-refresh-families", body)).status };
      } catch (error) {
        return { status: error instanceof BackendError ? error.status : 0 };
      }
    },
  };
}

/** The proxy's work for one request (renewal and the certificate check). */
export async function prepareForProxy(host: string, cookieHeader: string) {
  return prepareRequest(await renewalDeps(host), cookieHeader);
}

/** Sign-out: revoke the family named by the request's meta cookie; the caller clears the cookies either way. */
export async function revokeForSignOut(host: string, cookieHeader: string) {
  const deps = await renewalDeps(host);
  return revokeFamilyFromMeta(deps, sessionToken(new Headers({ cookie: cookieHeader }), deps.cookies.names.meta));
}

/** `sessionEndsIn` for /api/account; null without a valid meta cookie. */
export async function sessionEndsInFor(host: string, headers: Headers): Promise<number | null> {
  const meta = sessionToken(headers, cookieEnv(host).names.meta);
  return sessionEndsIn(await refreshKeys(), meta, Date.now());
}

/** Best effort: end a family the Admin just registered (a sign-in that then failed). Logged, never thrown. */
export async function revokeFamilyQuietly(familyId: string) {
  try {
    await internal().revoke(familyId);
  } catch {
    consoleSink("error", "[auth] sign-in revoke-failed");
  }
}
