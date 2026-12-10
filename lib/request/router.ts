/**
 * The API router. Each route declares its audience; dispatch runs the same checks in a fixed order
 * for every request:
 *   0. a non-GET request from another origin gets 403 before anything else (no principal, no Backend call);
 *   1. the principal is resolved once, and only for routes that are not public;
 *   2. a guest gets 401 and the demo account 403 DEMO_ACCOUNT on any non-public route;
 *   3. the account fence: an X-Account-Session header that differs from the session gets 409;
 *   4. a non-staff member on a staff route gets 403 (staff = an active backend admin role);
 *   5. the handler runs. "owner" routes check the row owner themselves.
 * An unknown path under admin/ is checked as a staff route before its 404; any other unknown path
 * is a plain 404. Relative imports only, so the table runs under `node --test`.
 */
import { HttpError, failure, sameOrigin } from "../errors.ts";
import { AuthUnavailable, type Bearer, type MemberPrincipal, type RequestPrincipal } from "./principal.ts";
import type { BackendClient } from "./backend.ts";

export type Audience = "public" | "member" | "owner" | "staff";

export type RouteDeps = {
  principal: (request: Request) => Promise<RequestPrincipal>;
  /** Session-cookie mode: the `Set-Cookie` lines that sign the browser out, attached to every 401 (plan D3b). */
  clearCookies?: (request: Request) => string[];
  /** The game backend as the given member, with their own token. */
  backend: (bearer: Bearer) => BackendClient;
};
export type RouteContext<A extends Audience = Audience> = Omit<RouteDeps, "principal"> & {
  request: Request;
  params: Record<string, string>;
  principal: A extends "public" ? RequestPrincipal : MemberPrincipal;
};
export type Route<A extends Audience = Audience> = {
  method: "GET" | "POST" | "PUT" | "PATCH";
  /** Segments separated by "/"; ":name" matches one segment. */
  path: string;
  audience: A;
  mutation?: boolean;
  run(ctx: RouteContext<A>): Promise<Response>;
};
/** Keeps each route's audience and its handler's principal type together. */
export const route = <A extends Audience>(r: Route<A>) => r as unknown as Route;

export function match(pattern: string, path: string[]): Record<string, string> | null {
  const parts = pattern.split("/");
  if (parts.length !== path.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of parts.entries()) {
    if (part.startsWith(":")) params[part.slice(1)] = path[i];
    else if (part !== path[i]) return null;
  }
  return params;
}

function implicitAudience(path: string[]): Audience | null {
  return path[0] === "admin" ? "staff" : null;
}

async function admit(audience: Audience, request: Request, deps: RouteDeps): Promise<RequestPrincipal> {
  if (audience === "public") return { kind: "guest" };
  let principal: RequestPrincipal;
  try {
    principal = await deps.principal(request);
  } catch (error) {
    if (error instanceof AuthUnavailable)
      throw new HttpError(503, "Sign-in could not be checked. Please try again.");
    throw error;
  }
  if (principal.kind === "guest") throw new HttpError(401, "Sign in to continue.");
  if (principal.demo)
    throw new HttpError(403, "The shared demo account can only view sample content.", "DEMO_ACCOUNT");
  // The roles read was rate limited: no privileges either way, but say so instead of "unavailable".
  if (principal.roles.status === "unavailable" && principal.roles.retryAfter !== undefined)
    throw new HttpError(429, "Too many requests. Wait a moment and try again.", "RATE_LIMITED", undefined, principal.roles.retryAfter);
  // Optional UI fence: reject an operation started under another account. It grants no access.
  const expected = request.headers.get("X-Account-Session");
  if (expected && expected !== principal.sessionKey)
    throw new HttpError(409, "Your signed-in account changed. Reload before continuing.", "ACCOUNT_CHANGED");
  if (audience === "staff" && !principal.staff)
    throw new HttpError(
      principal.roles.status === "ok" ? 403 : 503,
      principal.roles.status === "ok"
        ? "This area is available to authorized editors only."
        : "Editor access could not be checked because the game backend is unavailable. Please try again.",
      principal.roles.status === "ok" ? undefined : "ROLES_UNAVAILABLE",
    );
  return principal;
}

export function dispatch(routes: Route[], deps: RouteDeps) {
  return async (request: Request, path: string[]): Promise<Response> => {
    let route = "";
    try {
      // D6: another origin never gets as far as the principal or the Backend (every method but GET and HEAD).
      if (request.method !== "GET" && request.method !== "HEAD") sameOrigin(request);
      for (const r of routes) {
        if (r.method !== request.method) continue;
        const params = match(r.path, path);
        if (!params) continue;
        route = r.path;
        const principal = await admit(r.audience, request, deps);
        const { principal: _resolve, clearCookies: _clear, ...rest } = deps;
        return await r.run({ ...rest, request, params, principal } as RouteContext);
      }
      const implicit = implicitAudience(path);
      if (implicit) await admit(implicit, request, deps);
      throw new HttpError(404, "This destination was not found.");
    } catch (error) {
      // The route pattern, never the path: no ids or query values. `detail` is issue paths or a status only.
      if (error instanceof HttpError && error.code === "BACKEND_CONTRACT")
        console.error("Backend answer off contract", request.method, route, error.status, error.detail ?? "");
      const response = failure(error);
      if (response.status === 401 && deps.clearCookies)
        for (const line of deps.clearCookies(request)) response.headers.append("Set-Cookie", line);
      return response;
    }
  };
}
