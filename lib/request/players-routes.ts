/**
 * Player view on the game backend (openapi 0.47.0): search players by Callsign prefix or principal, and read one player's
 * Clipper Cards and Field Awards. Read only, admins only, nothing retried. Only with `ROLES_SOURCE=backend`: on a mock
 * deployment both routes are 404 PLAYERS_UNAVAILABLE and no backend call is made. The player is a Firebase uid or a principal
 * of the caller's own project (other project: 400, no backend call); never an email or a name. Relative imports only.
 */
import type { ZodType, ZodTypeDef } from "zod";
import { HttpError, backendContract, respond } from "../errors.ts";
import { BackendError, BackendNotConnected } from "./backend.ts";
import { adminPlayerAwardsSchema, adminPlayerPageSchema, parsePlayersQuery } from "./players.ts";
import { route, type RouteContext } from "./router.ts";
import { noQuery } from "./store-routes.ts";
import { parsePlayerRef, projectOfPrincipal } from "./store.ts";

type Ctx = RouteContext<"member">;

const notConnected = () =>
  new HttpError(503, "Players need the game backend, which is not connected to this website.", "BACKEND_NOT_CONNECTED");
const invalid = (message: string) => new HttpError(400, message, "INVALID_REQUEST");

function gate(ctx: Ctx) {
  const { roles } = ctx.principal;
  if (roles.status === "ok" && roles.source === "mock")
    throw new HttpError(404, "Players run on the game backend, so they are not available while this website uses mock roles.", "PLAYERS_UNAVAILABLE");
  if (roles.status === "not-connected") throw notConnected();
  if (roles.status === "unavailable")
    throw new HttpError(503, "Your access could not be checked because the game backend is unavailable. Please try again.", "ROLES_UNAVAILABLE");
  if (!ctx.principal.staff) throw new HttpError(403, "This is available to admins only.", "FORBIDDEN");
}

function projectOf(ctx: Ctx) {
  const project = projectOfPrincipal(ctx.principal.userId);
  if (project === null) throw new HttpError(403, "Your account could not be matched to this Firebase project.", "FORBIDDEN");
  return project;
}

function failure(error: unknown): never {
  if (error instanceof BackendNotConnected) throw notConnected();
  if (error instanceof BackendError) {
    const { status, code } = error;
    if (status === 400) throw invalid("The game backend rejected this request.");
    if (status === 401) throw new HttpError(401, "Your sign-in has expired. Sign in again.", "SIGNED_OUT");
    if (status === 403)
      throw new HttpError(403, "The game backend refused this. It needs an active admin role and a verified email.", "FORBIDDEN");
    if (status === 404 && code === "player_not_found")
      throw new HttpError(404, "No player with that id (or the account was deleted).", "PLAYER_NOT_FOUND");
    if (status === 429)
      throw new HttpError(
        429,
        "Too many requests. Wait a moment and try again.",
        "RATE_LIMITED",
        undefined,
        error.retryAfter === undefined ? undefined : Math.max(1, Math.ceil(error.retryAfter)),
      );
    if (status >= 400 && status < 500) throw backendContract(status);
    throw new HttpError(503, "The game backend is unavailable. Please try again.", "BACKEND_UNAVAILABLE");
  }
  throw error;
}

async function read<T>(ctx: Ctx, path: string, schema: ZodType<T, ZodTypeDef, unknown>) {
  let answer: unknown;
  try {
    answer = await ctx.backend(ctx.principal.bearer).getJson(path);
  } catch (error) {
    failure(error);
  }
  const parsed = schema.safeParse(answer);
  if (!parsed.success) throw backendContract(parsed.error);
  return respond(parsed.data);
}

async function search(ctx: Ctx) {
  gate(ctx);
  const query = parsePlayersQuery(new URL(ctx.request.url).searchParams, projectOf(ctx));
  if (!query.ok) throw invalid(query.message);
  const params = new URLSearchParams({ q: query.q });
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.limit) params.set("limit", query.limit);
  return read(ctx, `/v1/admin/players?${params}`, adminPlayerPageSchema);
}

async function awards(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  const parsed = parsePlayerRef(ctx.params.principal ?? "", projectOf(ctx));
  if (!parsed.ok) throw invalid(parsed.reason === "other_project" ? "That id belongs to another Firebase project." : "That is not a valid player id.");
  return read(ctx, `/v1/admin/players/${encodeURIComponent(parsed.principal)}/awards`, adminPlayerAwardsSchema);
}

export const playerRoutes = [
  route({ method: "GET", path: "admin/players", audience: "staff", run: search }),
  route({ method: "GET", path: "admin/players/:principal/awards", audience: "staff", run: awards }),
];
