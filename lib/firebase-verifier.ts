import {
  createRemoteJWKSet,
  decodeJwt,
  decodeProtectedHeader,
  importX509,
  jwtVerify,
} from "jose";
import type { JWTPayload, JWTVerifyGetKey } from "jose";
import { AUTH_POLICY } from "./auth-policy.ts";

const FIREBASE_JWKS = new URL(
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
);
const remoteFirebaseKeys = createRemoteJWKSet(FIREBASE_JWKS);

export type FirebaseTokenIdentity = {
  userId: string;
  email: string;
  fullName: string | null;
  emailVerified: boolean;
  expiresAt: number;
  authTime: number;
};

export type FirebaseTokenOptions = {
  projectId: string;
  /** Set only from firebaseSettings() after its dev/loopback checks. */
  emulator: boolean;
};

function developmentBuild(): boolean {
  return typeof import.meta.env !== "undefined" && import.meta.env.DEV === true;
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function invalidToken(): never {
  throw new Error("Invalid Firebase ID token.");
}

function validateIdentity(
  claims: JWTPayload,
  projectId: string,
  issuer: string,
  /** Seconds `iat` and `auth_time` may be ahead of this server's clock (60 s for both token kinds). */
  issuedAtSkew = 0,
): FirebaseTokenIdentity {
  const now = Math.floor(Date.now() / 1000);
  const subject = claims.sub;
  const email = claims.email;
  const expiresAt = claims.exp;
  const issuedAt = claims.iat;
  const authTime = claims.auth_time;
  const firebase = objectValue(claims.firebase);
  const provider = firebase?.sign_in_provider;

  if (
    claims.aud !== projectId ||
    claims.iss !== issuer ||
    typeof subject !== "string" ||
    subject.length === 0 ||
    subject.length > 128 ||
    subject.trim() !== subject ||
    typeof email !== "string" ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    typeof expiresAt !== "number" ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= now ||
    typeof issuedAt !== "number" ||
    !Number.isFinite(issuedAt) ||
    issuedAt > now + issuedAtSkew ||
    typeof authTime !== "number" ||
    !Number.isFinite(authTime) ||
    authTime > now + issuedAtSkew ||
    typeof provider !== "string" ||
    !AUTH_POLICY.providers.includes(provider)
  ) {
    return invalidToken();
  }

  const name = claims.name;
  return {
    userId: `firebase:${projectId}:${subject}`,
    email,
    fullName: typeof name === "string" && name.trim() ? name.trim() : null,
    emailVerified: claims.email_verified === true,
    expiresAt,
    authTime,
  };
}

type TokenKind = {
  issuer: string;
  remoteKeys: JWTVerifyGetKey;
  issuedAtSkew: number;
  /** Longest accepted exp - iat, in seconds. */
  maxLifetime?: number;
};

async function verifyIssued(
  token: string,
  options: FirebaseTokenOptions,
  kind: TokenKind,
  optionalKeyResolverForTests?: JWTVerifyGetKey,
): Promise<FirebaseTokenIdentity> {
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > 24_000 ||
    typeof options.projectId !== "string" ||
    !options.projectId.trim()
  ) {
    return invalidToken();
  }

  const header = decodeProtectedHeader(token);
  let claims: JWTPayload;
  if (header.alg === "none") {
    if (!options.emulator || !developmentBuild()) return invalidToken();
    claims = decodeJwt(token);
    if (claims.aud !== options.projectId || claims.iss !== kind.issuer) {
      return invalidToken();
    }
  } else {
    if (header.alg !== "RS256") return invalidToken();
    const keyResolver = optionalKeyResolverForTests ?? kind.remoteKeys;
    ({ payload: claims } = await jwtVerify(token, keyResolver, {
      algorithms: ["RS256"],
      issuer: kind.issuer,
      audience: options.projectId,
      requiredClaims: ["sub", "iat", "exp", "auth_time"],
      clockTolerance: 5,
    }));
  }
  const identity = validateIdentity(claims, options.projectId, kind.issuer, kind.issuedAtSkew);
  if (kind.maxLifetime !== undefined && claims.exp! - claims.iat! > kind.maxLifetime) return invalidToken();
  return identity;
}

/**
 * Verify a Firebase ID token with Google's signing keys. The test resolver is
 * intentionally an injection point for local unit tests; production callers
 * should omit it so only the fixed Firebase JWKS can verify tokens.
 *
 * Revocation is not checked: this validates the signed JWT and its bounded
 * expiry only. Firebase ID tokens expire, but password resets or account
 * disablement do not invalidate a token here until that expiry.
 */
export async function verifyFirebaseToken(
  token: string,
  options: FirebaseTokenOptions,
  optionalKeyResolverForTests?: JWTVerifyGetKey,
): Promise<FirebaseTokenIdentity> {
  return verifyIssued(
    token,
    options,
    {
      issuer: `https://securetoken.google.com/${options.projectId}`,
      remoteKeys: remoteFirebaseKeys,
      issuedAtSkew: AUTH_POLICY.clockSkewSeconds,
    },
    optionalKeyResolverForTests,
  );
}

/**
 * Google's signing certificates for session cookies: a kid -> X.509 PEM map. Cached for the response's
 * max-age (at most a day); an unknown kid refetches, at most once per `minRefetchMs`. Every failure to get a
 * usable map throws ERR_JWKS_TIMEOUT so the caller answers "unavailable", never "guest".
 */
export const SESSION_COOKIE_CERTS_URL = "https://www.googleapis.com/identitytoolkit/v3/relyingparty/publicKeys";
export function x509KeyResolver(
  deps: { fetch?: typeof fetch; url?: string; now?: () => number; minRefetchMs?: number } = {},
): JWTVerifyGetKey {
  const doFetch = deps.fetch ?? fetch;
  const url = deps.url ?? SESSION_COOKIE_CERTS_URL;
  const now = deps.now ?? Date.now;
  const minRefetchMs = deps.minRefetchMs ?? 30_000;
  let keys = new Map<string, CryptoKey>();
  let expiresAt = 0;
  let fetchedAt = 0;
  let inflight: Promise<void> | null = null;
  const unavailable = (why: string) => Object.assign(new Error(`Session-cookie keys unavailable: ${why}`), { code: "ERR_JWKS_TIMEOUT" });

  async function load() {
    fetchedAt = now();
    try {
      const response = await doFetch(url, { signal: AbortSignal.timeout(AUTH_POLICY.fetchTimeoutMs) });
      if (!response.ok) throw unavailable(`HTTP ${response.status}`);
      const certs = (await response.json()) as Record<string, unknown>;
      const next = new Map<string, CryptoKey>();
      for (const [kid, pem] of Object.entries(certs)) {
        if (typeof pem === "string") next.set(kid, await importX509(pem, "RS256"));
      }
      if (next.size === 0) throw unavailable("no certificates");
      const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get("cache-control") ?? "")?.[1] ?? 3600);
      keys = next;
      expiresAt = now() + Math.min(maxAge, 86_400) * 1000;
    } catch (error) {
      throw (error as { code?: string })?.code === "ERR_JWKS_TIMEOUT" ? error : unavailable("fetch failed");
    }
  }

  return async (header) => {
    const kid = header.kid;
    if (typeof kid !== "string") throw Object.assign(new Error("No kid."), { code: "ERR_JWKS_NO_MATCHING_KEY" });
    const stale = now() >= expiresAt;
    if (stale || (!keys.has(kid) && now() - fetchedAt >= minRefetchMs)) {
      inflight ??= load().finally(() => (inflight = null));
      await inflight; // a failed refresh is "unavailable", even for a kid we have not seen
    }
    const key = keys.get(kid);
    if (!key) throw Object.assign(new Error("No matching key."), { code: "ERR_JWKS_NO_MATCHING_KEY" });
    return key;
  };
}
const remoteSessionCookieKeys = x509KeyResolver();

/**
 * Verify a Firebase session cookie (`iss` = https://session.firebase.google.com/<project>). Same claim rules as an
 * ID token, plus exp - iat <= 24 h and iat no more than 60 s ahead. Revocation is the Backend's job.
 */
export async function verifyFirebaseSessionCookie(
  token: string,
  options: FirebaseTokenOptions,
  optionalKeyResolverForTests?: JWTVerifyGetKey,
): Promise<FirebaseTokenIdentity> {
  return verifyIssued(
    token,
    options,
    {
      issuer: `https://session.firebase.google.com/${options.projectId}`,
      remoteKeys: remoteSessionCookieKeys,
      issuedAtSkew: AUTH_POLICY.clockSkewSeconds,
      maxLifetime: AUTH_POLICY.sessionSeconds,
    },
    optionalKeyResolverForTests,
  );
}
