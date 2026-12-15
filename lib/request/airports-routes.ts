/**
 * The Content databases desk's two reads on the game backend (AD-CNT-02, AD-CNT-06): the Runway items (API 0.62.0) and the
 * airport list (API 0.63.0; any query parameter is 400 there, so the desk filters on the client and no query is ever sent):
 * `GET /v1/admin/airports` and the Runway Identifier items. Read only, admins only. A 404 from the backend means it does not
 * serve them yet (AIRPORTS_NOT_BUILT). Only with `ROLES_SOURCE=backend`: on a mock deployment every route is 404
 * AIRPORTS_UNAVAILABLE and no backend call is made. Relative imports only.
 */
import { HttpError, backendContract, respond } from "../errors.ts";
import { BackendError, BackendNotConnected } from "./backend.ts";
import { airportErrorCodes as codes, airportListSchema, runwayItemListSchema, runwayModule } from "./airports.ts";
import { route, type RouteContext } from "./router.ts";
import { noQuery } from "./store-routes.ts";
import type { ZodType, ZodTypeDef } from "zod";

type Ctx = RouteContext<"member">;

const notConnected = () =>
  new HttpError(503, "The Content databases desk needs the game backend, which is not connected to this website.", codes.BACKEND_NOT_CONNECTED);

function gate(ctx: Ctx) {
  const { roles } = ctx.principal;
  if (roles.status === "ok" && roles.source === "mock")
    throw new HttpError(
      404,
      "The Content databases desk runs on the game backend, so it is not available while this website uses mock roles.",
      codes.AIRPORTS_UNAVAILABLE,
    );
  if (roles.status === "not-connected") throw notConnected();
  if (roles.status === "unavailable")
    throw new HttpError(503, "Your access could not be checked because the game backend is unavailable. Please try again.", codes.ROLES_UNAVAILABLE);
  if (!ctx.principal.staff) throw new HttpError(403, "This is available to admins only.", codes.FORBIDDEN);
}

export function airportsFailure(error: unknown, notBuilt: string): never {
  if (error instanceof BackendNotConnected) throw notConnected();
  if (error instanceof BackendError) {
    const { status } = error;
    if (status === 400) throw new HttpError(400, "The game backend rejected this request.", codes.INVALID_REQUEST);
    if (status === 401) throw new HttpError(401, "Your sign-in has expired. Sign in again.", codes.SIGNED_OUT);
    if (status === 403)
      throw new HttpError(403, "The game backend refused this. It needs an active admin role and a verified email.", codes.FORBIDDEN);
    if (status === 404)
      throw new HttpError(404, notBuilt, codes.AIRPORTS_NOT_BUILT);
    if (status === 429)
      throw new HttpError(
        429,
        "Too many requests. Wait a moment and try again.",
        codes.RATE_LIMITED,
        undefined,
        error.retryAfter === undefined ? undefined : Math.max(1, Math.ceil(error.retryAfter)),
      );
    if (status >= 400 && status < 500) throw backendContract(status);
    throw new HttpError(503, "The game backend is unavailable. Please try again.", codes.BACKEND_UNAVAILABLE);
  }
  throw error;
}

async function read<T>(ctx: Ctx, schema: ZodType<T, ZodTypeDef, unknown>, path: string, notBuilt: string) {
  gate(ctx);
  noQuery(ctx);
  let answer: unknown;
  try {
    answer = await ctx.backend(ctx.principal.bearer).getJson(path);
  } catch (error) {
    airportsFailure(error, notBuilt);
  }
  const parsed = schema.safeParse(answer);
  if (!parsed.success) throw backendContract(parsed.error);
  return respond(parsed.data);
}

export const airportRoutes = [
  route({
    method: "GET",
    path: "admin/airports",
    audience: "staff",
    run: (ctx) => read(ctx, airportListSchema, "/v1/admin/airports", "Airport names aren't available on this game backend yet. They need API 0.63.0."),
  }),
  route({
    method: "GET",
    path: "admin/runway/items",
    audience: "staff",
    run: (ctx) =>
      read(ctx, runwayItemListSchema, `/v1/admin/content/${runwayModule}/items`, "This game backend does not offer the Runway Identifier content yet. It needs API 0.62.0."),
  }),
];
