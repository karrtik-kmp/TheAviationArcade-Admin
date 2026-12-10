/**
 * The Forum desk's source on the Admin's own routes (`/api/admin/forum/…`, lib/request/forum-routes.ts, API 0.53.0): one
 * `fetch` that carries the account fence header and answers a `Reply` (the shape every backend desk uses), plus the words
 * for a failure. No zod: the browser imports this. Each write is sent once and never retried.
 */
import { accountHeaders } from "./account.ts";
import { sitePath } from "./paths.ts";
import { blockStatusOf, waitText } from "./store-form.ts";
import type { Reply } from "./store-view.ts";

export type ForumCall = (path: string, method?: string, json?: unknown) => Promise<Reply>;

export const forumApi = "/api/admin/forum";

export function createForumCall(sessionKey: string): ForumCall {
  return async (path, method = "GET", json) => {
    try {
      const response = await fetch(sitePath(path), {
        method,
        cache: "no-store",
        headers: { ...(json === undefined ? {} : { "Content-Type": "application/json" }), ...accountHeaders(sessionKey) },
        body: json === undefined ? undefined : JSON.stringify(json),
      });
      const parsed: unknown = await response.json().catch(() => ({}));
      const body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
      return {
        status: response.status,
        code: typeof body.code === "string" ? body.code : "",
        error: typeof body.error === "string" ? body.error : "",
        retryAfter: response.headers.get("Retry-After"),
        body,
      };
    } catch {
      return { status: 0, code: "", error: "", retryAfter: null, body: {} };
    }
  };
}

/** A sign-out, lost role or changed account: the desk clears what it shows and tells the workspace. null when it is none of those. */
export const forumBlocked = (reply: Reply) => blockStatusOf(reply.status, reply.code);

/**
 * Why a call failed, in words staff can act on. The routes already write the message for each refusal (a conflict's
 * reason, a text rule), so it is passed on; a lost connection or a 5xx write may or may not have been done.
 */
export function forumFailureText(reply: Reply, write: boolean, fallback: string): string {
  if (reply.status === 0)
    return write ? "No answer came back. Reload before trying again: the change may or may not have been made." : "The request could not be sent. Check your connection and try again.";
  if (reply.code === "RATE_LIMITED" || reply.status === 429) return waitText(reply.retryAfter);
  if (reply.code === "FORUM_UNAVAILABLE") return "The Forum desk runs on the game backend, which this server does not use yet.";
  if (reply.code === "BACKEND_UNAVAILABLE" || reply.status === 503)
    return write ? "The game backend is busy. Reload before trying again: the change may or may not have been made." : "The game backend is busy or couldn't be reached. Try again in a moment.";
  return reply.error || fallback;
}

/** The ids of a list answer (`items` or `topics`), read defensively: the routes already checked the contract. */
export function listOf<T>(reply: Reply, key: "items" | "topics" | "categories"): { rows: T[]; next: string | null } | null {
  const rows = reply.body[key];
  if (reply.status !== 200 || !Array.isArray(rows)) return null;
  return { rows: rows as T[], next: typeof reply.body.nextCursor === "string" ? reply.body.nextCursor : null };
}
