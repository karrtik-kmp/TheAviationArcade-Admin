/**
 * Renewal of the Admin's session cookie from the rotating refresh cookie (plan D14), run by `proxy.ts` before a
 * request reaches a page or route, plus sign-out's revoke. Everything outside the process arrives in `deps`, and
 * imports are relative, so this runs under `node --test` with no network.
 *
 * Contract with the caller (`prepareRequest`): `cookies` are `Set-Cookie` lines for the response; `cookieHeader`, when
 * not null, replaces the request's `cookie` header so pages and routes see the new session cookie (or none).
 * Once the Backend's rotate call has committed, every outcome carries the successor refresh cookie, a 503 included.
 */
import { decodeJwt } from "jose";
import { AUTH_POLICY } from "./auth-policy.ts";
import { authLog, uidHash, type AuthLogSink } from "./auth-log.ts";
import type { FirebaseTokenIdentity } from "./firebase-verifier.ts";
import {
  ConfigError,
  Definitive,
  Outage,
  exchangeRefreshToken,
  type Fetch,
  type InternalClient,
  type SecureTokenConfig,
} from "./refresh-client.ts";
import {
  decryptRefreshToken,
  deriveSuccessor,
  encryptRefreshToken,
  fromBase64Url,
  signMeta,
  tokenHash,
  verifyMeta,
  type RefreshKeys,
  type SessionMeta,
} from "./refresh-crypto.ts";
import { AuthUnavailable, sessionToken } from "./request/principal.ts";
import { clearLines, cookieLine, withCookie, type CookieEnv } from "./session-cookies.ts";

export type UserRecord = { disabled: boolean; tokensValidAfterTime?: string | null };

export type RenewalDeps = {
  keys: RefreshKeys;
  cookies: CookieEnv;
  internal: InternalClient;
  secureToken: SecureTokenConfig;
  fetch: Fetch;
  /** Claim rules on a securetoken ID token. Throws; `TypeError` or `ERR_JWKS_TIMEOUT` means "could not check". */
  verifyIdToken(token: string): Promise<FirebaseTokenIdentity>;
  /** The session-cookie verifier of the request path: null for invalid, throws AuthUnavailable. */
  verifySession(token: string): Promise<FirebaseTokenIdentity | null>;
  /** firebase-admin getUser; rejects with `code: "auth/user-not-found"` for a deleted account. */
  getUser(uid: string): Promise<UserRecord>;
  createSessionCookie(idToken: string, expiresInMs: number): Promise<string>;
  /** Epoch milliseconds. */
  now(): number;
  log: AuthLogSink;
};

/** Renew when the session cookie has less than this left. */
const RENEW_BELOW_SECONDS = 2 * 3600;
export const RETRY_AFTER_SECONDS = 10;

/** The subject of a verified identity (its `userId` is `firebase:<project>:<sub>`). */
export const subjectOf = (identity: { userId: string }) => identity.userId.split(":").slice(2).join(":");

const isUnavailable = (error: unknown) =>
  error instanceof TypeError ||
  (!!error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ERR_JWKS_TIMEOUT");

/** Why a securetoken ID token or account record ends the session; null when it is fine. */
export async function accountProblem(
  deps: Pick<RenewalDeps, "getUser">,
  identity: FirebaseTokenIdentity,
): Promise<string | null> {
  let user: UserRecord;
  try {
    user = await deps.getUser(subjectOf(identity));
  } catch (error) {
    if ((error as { code?: unknown })?.code === "auth/user-not-found") return "USER_NOT_FOUND";
    throw new Outage("get_user");
  }
  if (user.disabled) return "USER_DISABLED";
  const validAfter = user.tokensValidAfterTime ? Date.parse(user.tokensValidAfterTime) : NaN;
  if (Number.isFinite(validAfter) && identity.authTime < Math.floor(validAfter / 1000)) return "TOKENS_REVOKED";
  return null;
}

/** The cookie's `exp` in epoch seconds without verifying it: only decides whether to renew. */
function expiryOf(token: string | null): number | null {
  if (!token) return null;
  try {
    const exp = decodeJwt(token).exp;
    return typeof exp === "number" ? exp : null;
  } catch {
    return null;
  }
}

/** A refresh cookie is exactly 32 base64url bytes. */
const refreshCookie = (value: string | null) => (value && value.length === 43 && fromBase64Url(value)?.length === 32 ? value : null);

export type Renewed = { session: string; cookies: string[] };
export type Outcome =
  | { kind: "none" }
  | { kind: "renewed"; session: string; cookies: string[] }
  | { kind: "guest"; cookies: string[] }
  | { kind: "unavailable"; cookies: string[] };

const inflight = new Map<string, Promise<Outcome>>();

/** The refresh and meta cookie lines for a committed rotation. */
export async function refreshLines(deps: Pick<RenewalDeps, "keys" | "cookies" | "now">, token: string, meta: SessionMeta) {
  const left = meta.absoluteExpiresAt - Math.floor(deps.now() / 1000);
  const maxAge = Math.max(0, Math.min(AUTH_POLICY.refreshIdleSeconds, left));
  return [
    cookieLine(deps.cookies.names.refresh, token, maxAge, deps.cookies.secure),
    cookieLine(deps.cookies.names.meta, await signMeta(deps.keys, meta), maxAge, deps.cookies.secure),
  ];
}

/** The session cookie line, `Max-Age` from the cookie's own `exp`. */
export function sessionLine(deps: Pick<RenewalDeps, "cookies" | "now">, cookie: string) {
  const exp = expiryOf(cookie) ?? 0;
  return cookieLine(deps.cookies.names.session, cookie, exp - Math.floor(deps.now() / 1000), deps.cookies.secure);
}

/**
 * Renew when the session cookie is missing, unreadable, expired or has under two hours left AND a refresh cookie is
 * present. Concurrent calls for the same refresh token share one run (single-flight).
 */
export async function renewIfNeeded(deps: RenewalDeps, cookieHeader: string): Promise<Outcome> {
  const headers = new Headers({ cookie: cookieHeader });
  const { names } = deps.cookies;
  const refresh = refreshCookie(sessionToken(headers, names.refresh));
  if (!refresh) return { kind: "none" };
  const exp = expiryOf(sessionToken(headers, names.session));
  if (exp !== null && exp - deps.now() / 1000 >= RENEW_BELOW_SECONDS) return { kind: "none" };
  const key = await tokenHash(refresh);
  const meta = sessionToken(headers, names.meta);
  let run = inflight.get(key);
  if (!run) {
    run = renew(deps, refresh, meta).finally(() => inflight.delete(key));
    inflight.set(key, run);
  }
  return run;
}

async function renew(deps: RenewalDeps, oldToken: string, metaCookie: string | null): Promise<Outcome> {
  const started = deps.now();
  const nowSec = () => Math.floor(deps.now() / 1000);
  const meta = metaCookie ? await verifyMeta(deps.keys, metaCookie) : null;
  let familyId = meta?.familyId ?? null;
  let uid = "";
  /** Set once rotate has committed: sent with every later reply. */
  let committed: string[] = [];
  /** An account log field is the uid hash, set after rotate. */
  const fields = async (outcome: string, code: string) => ({ outcome, code, uid: uid ? await uidHash(uid) : undefined, ms: deps.now() - started });

  async function ended(code: string, fromBackend: boolean): Promise<Outcome> {
    if (!fromBackend && familyId) {
      try {
        await deps.internal.revoke(familyId);
      } catch (error) {
        authLog(deps.log, "error", "revoke-failed", { why: error instanceof Error ? error.message.slice(0, 40) : "unknown" });
      }
    }
    if (code === "reused") authLog(deps.log, "error", "REFRESH_REUSE", { uid: uid ? await uidHash(uid) : undefined });
    authLog(deps.log, "info", "renewal", await fields("signed-out", code));
    return { kind: "guest", cookies: clearLines(deps.cookies) };
  }
  async function unavailable(code: string, cookies: string[]): Promise<Outcome> {
    authLog(deps.log, "error", "renewal", await fields("unavailable", code));
    return { kind: "unavailable", cookies };
  }

  if (meta && meta.absoluteExpiresAt <= nowSec()) return ended("absolute_expired", false);

  try {
    const successor = await deriveSuccessor(deps.keys, oldToken);
    let renewal;
    try {
      renewal = await deps.internal.rotate(oldToken, await tokenHash(successor));
    } catch (error) {
      if (error instanceof Definitive) return ended(error.code, true);
      if (error instanceof ConfigError) return unavailable("internal_404", []);
      return unavailable(error instanceof Outage ? error.code : "internal_error", []);
    }
    uid = renewal.uid;
    familyId = renewal.familyId;
    committed = await refreshLines(deps, successor, { familyId, absoluteExpiresAt: renewal.absoluteExpiresAt });
    try {
      let firebaseRefresh: string;
      try {
        firebaseRefresh = await decryptRefreshToken(deps.keys, renewal.envelope, familyId, uid);
      } catch {
        return ended("envelope_undecryptable", false);
      }
      const answer = await exchangeRefreshToken(deps.fetch, deps.secureToken, firebaseRefresh);
      if (answer.userId !== uid) return ended("uid_mismatch", false);
      if (answer.refreshToken !== firebaseRefresh)
        await deps.internal.envelope(successor, await encryptRefreshToken(deps.keys, answer.refreshToken, familyId, uid));
      let identity: FirebaseTokenIdentity;
      try {
        identity = await deps.verifyIdToken(answer.idToken);
      } catch (error) {
        if (isUnavailable(error)) throw new Outage("jwks");
        return ended("invalid_id_token", false);
      }
      if (subjectOf(identity) !== uid) return ended("uid_mismatch", false);
      if (nowSec() - identity.authTime > AUTH_POLICY.absoluteSeconds) return ended("absolute_expired", false);
      const problem = await accountProblem(deps, identity);
      if (problem) return ended(problem, false);
      let session: string;
      try {
        session = await deps.createSessionCookie(answer.idToken, AUTH_POLICY.sessionSeconds * 1000);
      } catch (error) {
        const code = String((error as { code?: unknown })?.code ?? "");
        throw new Outage(code === "auth/user-disabled" ? "create_disabled" : "create_session_cookie");
      }
      authLog(deps.log, "info", "renewal", await fields("renewed", "ok"));
      return { kind: "renewed", session, cookies: [sessionLine(deps, session), ...committed] };
    } catch (error) {
      if (error instanceof Definitive) return ended(error.code, error.fromBackend);
      if (error instanceof ConfigError) return unavailable("internal_404", committed);
      return unavailable(error instanceof Outage ? error.code : "error", committed);
    }
  } catch {
    return unavailable("error", committed);
  }
}

export type Prepared = { status: "pass" | "unavailable"; cookies: string[]; cookieHeader: string | null };

/**
 * Everything the proxy decides for one request: renew if needed, then check the (new) session cookie can be verified
 * at all. Google's certificates being unreachable is a 503, never a guest (plan D3), for pages and API alike.
 */
export async function prepareRequest(deps: RenewalDeps, cookieHeader: string): Promise<Prepared> {
  const { names } = deps.cookies;
  const outcome = await renewIfNeeded(deps, cookieHeader);
  let header: string | null = null;
  let cookies: string[] = [];
  if (outcome.kind === "unavailable") return { status: "unavailable", cookies: outcome.cookies, cookieHeader: null };
  if (outcome.kind === "guest") {
    cookies = outcome.cookies;
    header = [names.session, names.refresh, names.meta].reduce((h, name) => withCookie(h, name, null), cookieHeader);
  } else if (outcome.kind === "renewed") {
    cookies = outcome.cookies;
    header = withCookie(cookieHeader, names.session, outcome.session);
  }
  const token = sessionToken(new Headers({ cookie: header ?? cookieHeader }), names.session);
  if (token) {
    try {
      await deps.verifySession(token);
    } catch (error) {
      if (error instanceof AuthUnavailable) {
        authLog(deps.log, "error", "session-check", { outcome: "unavailable", code: "certificates" });
        return { status: "unavailable", cookies, cookieHeader: null };
      }
      throw error;
    }
  }
  return { status: "pass", cookies, cookieHeader: header };
}

/** Seconds until the absolute limit in a valid meta cookie; null without one. */
export async function sessionEndsIn(keys: RefreshKeys, metaCookie: string | null, nowMs: number): Promise<number | null> {
  const meta = metaCookie ? await verifyMeta(keys, metaCookie) : null;
  return meta ? Math.max(0, meta.absoluteExpiresAt - Math.floor(nowMs / 1000)) : null;
}

/** Sign-out: revoke the family named by a valid meta cookie. A failure is logged; the caller clears cookies anyway. */
export async function revokeFamilyFromMeta(
  deps: Pick<RenewalDeps, "keys" | "internal" | "log" | "now">,
  metaCookie: string | null,
): Promise<"revoked" | "no-family" | "failed"> {
  const meta = metaCookie ? await verifyMeta(deps.keys, metaCookie) : null;
  if (!meta) return "no-family";
  try {
    await deps.internal.revoke(meta.familyId);
    authLog(deps.log, "info", "sign-out", { outcome: "revoked" });
    return "revoked";
  } catch (error) {
    authLog(deps.log, "error", "sign-out", {
      outcome: "revoke-failed",
      code: error instanceof Outage ? error.code : error instanceof ConfigError ? "internal_404" : "error",
    });
    return "failed";
  }
}

export { clearLines };
