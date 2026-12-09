/**
 * The Admin's sign-in rules in one place (plan D11): providers, session lengths and cookie names. `product-auth.ts`,
 * `firebase-verifier.ts` and `lib/request/worker.ts` read from here; keep a copy in step with the website's by hand.
 */
export const AUTH_POLICY = {
  /** Firebase `sign_in_provider` values a token may carry. */
  providers: ["password", "google.com"] as readonly string[],
  /** Firebase session cookie length (D1). The verifier refuses a cookie whose exp - iat is longer. */
  sessionSeconds: 24 * 3600,
  /** The refresh cookie dies after this long unused (D14). */
  refreshIdleSeconds: 2 * 24 * 3600,
  /** A refresh family never outlives this (D14). */
  absoluteSeconds: 14 * 24 * 3600,
  /** A repeated rotation of the same token inside this window gets the same successor. */
  graceSeconds: 60,
  /** Accepted clock skew on a session cookie's `iat`. */
  clockSkewSeconds: 60,
  /** Timeout for every call to Google or the Backend's key endpoints (D3). */
  fetchTimeoutMs: 4000,
  cookies: {
    // The ID-token cookie of the `id-token` mode (and the one the D12 clear removes on a hosted host).
    idToken: { hosted: "__Host-aa_session", local: "aa_session" },
    session: { hosted: "__Host-aa_admin_session", local: "aa_admin_session" },
    refresh: { hosted: "__Host-aa_admin_refresh", local: "aa_admin_refresh" },
    meta: { hosted: "__Host-aa_admin_session_meta", local: "aa_admin_session_meta" },
  },
} as const;

export type AuthSessionKind = "id-token" | "session-cookie";

/** `AUTH_SESSION_KIND`: unset means id-token; anything else but the two names is a configuration error. */
export function authSessionKind(raw: string | undefined): AuthSessionKind {
  if (raw === undefined || raw === "id-token") return "id-token";
  if (raw === "session-cookie") return "session-cookie";
  throw new Error("AUTH_SESSION_KIND must be id-token, session-cookie or unset.");
}
