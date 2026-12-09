/**
 * Pure decisions of the browser's sign-in code (plan S4, D9, D10a, D13). No imports, so they load under plain
 * `node --test`; the effectful callers are `auth-mode.ts`, `session-client.ts` and `AccountSession.tsx`.
 */
export type AuthMode = "id-token" | "session-cookie";

/** The mode `/api/auth/config` reports; a server that says nothing (or something else) is the id-token flow. */
export const authModeOf = (value: unknown): AuthMode => (value === "session-cookie" ? "session-cookie" : "id-token");

/** Only the id-token mode mirrors the Firebase user into the cookie (onIdTokenChanged, Web Locks, "mirror once more"). */
export const usesMirror = (mode: AuthMode) => mode === "id-token";

/** Session-cookie mode: the account on screen is the same one when `/api/account` answers with the same key. */
export const sameUser = (shownKey: string | null | undefined, nextKey: string | null) =>
  typeof shownKey === "string" && shownKey === nextKey;

/** The body of the sign-in exchange. The refresh token goes only in session-cookie mode (D14). */
export function signInBody(
  mode: AuthMode,
  credentials: { idToken: string; refreshToken: string },
  intent?: Record<string, unknown>,
) {
  return {
    idToken: credentials.idToken,
    ...(mode === "session-cookie" ? { refreshToken: credentials.refreshToken } : {}),
    ...intent,
  };
}

/** D9: the Firebase SDK's old IndexedDB store, deleted once, in session-cookie mode only. */
export const legacyAuthDb = "firebaseLocalStorageDb";
const doneKey = "aa-legacy-auth-db-deleted";
export function deleteLegacyAuthStore(
  mode: AuthMode,
  storage: Pick<Storage, "getItem" | "setItem">,
  idb: Pick<IDBFactory, "deleteDatabase">,
): boolean {
  if (mode !== "session-cookie" || storage.getItem(doneKey)) return false;
  idb.deleteDatabase(legacyAuthDb);
  storage.setItem(doneKey, "1");
  return true;
}

/** D13: the banner shows when this much (or less) of the absolute sign-in limit remains. */
export const bannerLeadMs = 15 * 60_000;

/** When the session ends, from the server's seconds and the moment they were read (no other clock math). */
export const sessionEndsAt = (readAt: number, sessionEndsIn: unknown) =>
  typeof sessionEndsIn === "number" && Number.isFinite(sessionEndsIn) ? readAt + sessionEndsIn * 1000 : null;

/**
 * The end time the banner shows, or null for no banner. Once shown it keeps its first value, so the text never
 * changes and the live region is announced once.
 */
export function bannerEnd(shown: number | null, endsAt: number | null, now: number): number | null {
  if (endsAt === null || endsAt - now > bannerLeadMs) return null;
  return shown ?? endsAt;
}
