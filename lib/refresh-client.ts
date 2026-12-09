/**
 * Calls of the renewal flow with an injected fetch: Google's securetoken endpoint and the Backend's internal
 * refresh routes (plan D14, "Backend contract as shipped"). Relative imports only. Nothing here logs.
 */
import { AUTH_POLICY } from "./auth-policy.ts";

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The account or token is definitively gone: sign the visitor out. `code` is the securetoken or Backend reason. */
export class Definitive extends Error {
  code: string;
  /** True when the Backend itself refused (the family is already ended there, no revoke needed). */
  fromBackend: boolean;
  constructor(code: string, fromBackend = false) {
    super(`Refresh refused: ${code}`);
    this.code = code;
    this.fromBackend = fromBackend;
  }
}
/** Google or the Backend could not be used right now: answer 503 and keep the cookies. */
export class Outage extends Error {
  code: string;
  constructor(code: string) {
    super(`Refresh unavailable: ${code}`);
    this.code = code;
  }
}
/** The Backend's internal route answered 404: a wrong URL, key or proxy. A configuration error, never "unknown token". */
export class ConfigError extends Error {
  constructor(what: string) {
    super(`Refresh configuration error: ${what}`);
  }
}

/** securetoken 400 messages that end the session (plan D14). Anything else is an outage. */
const SECURETOKEN_DEFINITIVE = new Set(["TOKEN_EXPIRED", "USER_DISABLED", "USER_NOT_FOUND", "INVALID_REFRESH_TOKEN"]);
const BACKEND_REASONS = ["idle_expired", "absolute_expired", "revoked", "unknown", "reused"];

export type SecureTokenConfig = { apiKey: string; emulatorUrl: string | null };
export type SecureTokenAnswer = { idToken: string; refreshToken: string; userId: string };

const timeout = () => AbortSignal.timeout(AUTH_POLICY.fetchTimeoutMs);

/** Exchange a Firebase refresh token for an ID token (and maybe a new refresh token). */
export async function exchangeRefreshToken(
  fetchFn: Fetch,
  config: SecureTokenConfig,
  refreshToken: string,
): Promise<SecureTokenAnswer> {
  const base = config.emulatorUrl ? `${config.emulatorUrl}/securetoken.googleapis.com` : "https://securetoken.googleapis.com";
  let response: Response;
  try {
    response = await fetchFn(`${base}/v1/token?key=${encodeURIComponent(config.apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }).toString(),
      redirect: "manual",
      signal: timeout(),
    });
  } catch {
    throw new Outage("securetoken_network");
  }
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const message = body?.error && typeof body.error === "object" ? (body.error as { message?: unknown }).message : null;
    const code = typeof message === "string" ? message.split(/[\s:]/)[0] : "";
    if (response.status === 400 && SECURETOKEN_DEFINITIVE.has(code)) throw new Definitive(code);
    throw new Outage(`securetoken_${response.status}${/^[A-Z_]{1,40}$/.test(code) ? `_${code}` : ""}`);
  }
  const { id_token: idToken, refresh_token: next, user_id: userId } = body ?? {};
  if (typeof idToken !== "string" || typeof next !== "string" || typeof userId !== "string" || !idToken || !next || !userId)
    throw new Outage("securetoken_bad_answer");
  return { idToken, refreshToken: next, userId };
}

export type Renewal = { uid: string; familyId: string; envelope: string; absoluteExpiresAt: number };

export type InternalClient = {
  rotate(token: string, successorHash: string): Promise<Renewal>;
  envelope(token: string, envelope: string): Promise<void>;
  revoke(familyId: string): Promise<void>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The Backend's loopback routes. They take `X-Internal-Key` and nothing that looks proxied (no forwarding headers).
 * `baseUrl` is GAME_API_INTERNAL_URL, never derived from GAME_API_BASE_URL.
 */
export function internalClient(fetchFn: Fetch, baseUrl: string, internalKey: string): InternalClient {
  const base = baseUrl.replace(/\/+$/, "");
  async function call(path: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await fetchFn(`${base}${path}`, {
        method: "POST",
        headers: {
          "X-Internal-Key": internalKey,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "manual",
        signal: timeout(),
      });
    } catch {
      throw new Outage("internal_network");
    }
    if (response.status === 204) return null;
    const parsed = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (response.ok) return parsed;
    if (response.status === 401) {
      const reason = typeof parsed?.reason === "string" && BACKEND_REASONS.includes(parsed.reason) ? parsed.reason : "unknown";
      throw new Definitive(reason, true);
    }
    if (response.status === 404) throw new ConfigError("the internal route answered 404 (URL, key or proxy header)");
    throw new Outage(`internal_${response.status}`);
  }

  return {
    async rotate(token, successorHash) {
      const answer = (await call("/v1/internal/admin-refresh/rotate", { token, successorHash })) as Record<string, unknown> | null;
      const absolute = typeof answer?.absoluteExpiresAt === "string" ? Date.parse(answer.absoluteExpiresAt) : NaN;
      if (
        !answer ||
        typeof answer.uid !== "string" ||
        !answer.uid ||
        typeof answer.familyId !== "string" ||
        !UUID.test(answer.familyId) ||
        typeof answer.envelope !== "string" ||
        !answer.envelope ||
        !Number.isFinite(absolute)
      )
        throw new Outage("internal_bad_answer");
      return { uid: answer.uid, familyId: answer.familyId, envelope: answer.envelope, absoluteExpiresAt: Math.floor(absolute / 1000) };
    },
    async envelope(token, envelope) {
      await call("/v1/internal/admin-refresh/envelope", { token, envelope });
    },
    async revoke(familyId) {
      if (!UUID.test(familyId)) throw new Outage("bad_family_id");
      await call(`/v1/internal/admin-refresh/families/${familyId}/revoke`);
    },
  };
}
