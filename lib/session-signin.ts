/**
 * Sign-in of the session-cookie mode (plan Target, "Sign-in order"), after the route has verified the ID token
 * and its claim rules: account checks, the 300 s rule, the one-time refresh-token exchange, the session cookie and
 * the refresh family's registration. Everything outside the process is in `deps`; relative imports only.
 */
import { AUTH_POLICY } from "./auth-policy.ts";
import { authLog, uidHash, type AuthLogSink } from "./auth-log.ts";
import type { FirebaseTokenIdentity } from "./firebase-verifier.ts";
import { Definitive, Outage, exchangeRefreshToken, type Fetch, type SecureTokenConfig } from "./refresh-client.ts";
import { encryptRefreshToken, newFamilyId, newOpaqueToken, tokenHash, type RefreshKeys } from "./refresh-crypto.ts";
import { clearLines, type CookieEnv } from "./session-cookies.ts";
import { accountProblem, refreshLines, sessionLine, subjectOf, type UserRecord } from "./session-renewal.ts";

/** What a failed register call looked like, as the route's backend client reports it. */
export type RegisterResult = { status: number };

export type SignInDeps = {
  keys: RefreshKeys;
  cookies: CookieEnv;
  secureToken: SecureTokenConfig;
  fetch: Fetch;
  getUser(uid: string): Promise<UserRecord>;
  createSessionCookie(idToken: string, expiresInMs: number): Promise<string>;
  /** `POST /v1/me/admin-refresh-families` with the new session cookie as bearer; resolves the HTTP status, never throws. */
  register(sessionCookie: string, body: Record<string, string>): Promise<RegisterResult>;
  now(): number;
  log: AuthLogSink;
};

/** A refused sign-in: the route answers `status` with `message` and sets no cookie. */
export class SignInRefusal extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type SignedIn = {
  session: string;
  /** Set-Cookie lines: session (+ refresh and meta when registered) and the one-time legacy clear. */
  cookies: string[];
  /** The registered family, so a later refusal can revoke it; null when no family exists. */
  familyId: string | null;
};

const notVerified = () => new SignInRefusal(401, "Your sign-in could not be verified. Please sign in again.");
const unavailable = () => new SignInRefusal(503, "The sign-in service is unavailable. Please retry.");

export async function createSession(
  deps: SignInDeps,
  input: { idToken: string; refreshToken: string; identity: FirebaseTokenIdentity },
): Promise<SignedIn> {
  const started = deps.now();
  const uid = subjectOf(input.identity);
  const who = await uidHash(uid);
  const out = (level: "info" | "error", outcome: string, code: string) =>
    authLog(deps.log, level, "sign-in", { outcome, code, uid: who, ms: deps.now() - started });
  const refuse = (error: SignInRefusal, code: string) => {
    out(error.status >= 500 ? "error" : "info", "refused", code);
    return error;
  };

  let problem: string | null;
  try {
    problem = await accountProblem(deps, input.identity);
  } catch {
    throw refuse(unavailable(), "get_user");
  }
  if (problem) throw refuse(notVerified(), problem);
  if (Math.floor(deps.now() / 1000) - input.identity.authTime > 300)
    throw refuse(new SignInRefusal(401, "Sign in again to continue."), "stale_auth_time");

  // The posted Firebase refresh token is exchanged once; it must belong to the account that signed in.
  let answer;
  try {
    answer = await exchangeRefreshToken(deps.fetch, deps.secureToken, input.refreshToken);
  } catch (error) {
    if (error instanceof Definitive) throw refuse(notVerified(), error.code);
    throw refuse(unavailable(), error instanceof Outage ? error.code : "securetoken");
  }
  if (answer.userId !== uid) throw refuse(notVerified(), "uid_mismatch");

  let session: string;
  try {
    session = await deps.createSessionCookie(input.idToken, AUTH_POLICY.sessionSeconds * 1000);
  } catch (error) {
    const code = String((error as { code?: unknown })?.code ?? "");
    throw refuse(/^auth\/(invalid-id-token|id-token-expired|id-token-revoked|user-disabled)$/.test(code) ? notVerified() : unavailable(), "create_session_cookie");
  }

  const cookies = [sessionLine(deps, session)];
  const legacy = clearLines(deps.cookies, true).slice(3);
  let familyId: string | null = null;
  const token = newOpaqueToken();
  const id = newFamilyId();
  const absoluteExpiresAt = Math.floor(deps.now() / 1000) + AUTH_POLICY.absoluteSeconds;
  const result = await deps.register(session, {
    familyId: id,
    tokenHash: await tokenHash(token),
    envelope: await encryptRefreshToken(deps.keys, answer.refreshToken, id, uid),
    absoluteExpiresAt: new Date(absoluteExpiresAt * 1000).toISOString(),
  });
  if (result.status === 201) {
    familyId = id;
    cookies.push(...(await refreshLines(deps, token, { familyId: id, absoluteExpiresAt })));
  } else if (result.status === 401) throw refuse(unavailable(), "register_401");
  else if (result.status === 409) throw refuse(unavailable(), "register_family_exists");
  else out("error", "no-refresh", `register_${result.status || "unreachable"}`);
  out("info", "signed-in", familyId ? "ok" : "session-only");
  return { session, cookies: [...cookies, ...legacy], familyId };
}
