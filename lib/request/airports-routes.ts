/**
 * The Content databases desk's two reads on the game backend (AD-CNT-02, AD-CNT-06): the Runway items (API 0.62.0) and the
 * airport list (API 0.63.0; any query parameter is 400 there, so the desk filters on the client and no query is ever sent):
 * `GET /v1/admin/airports` and the Runway Identifier items. Read only, admins only. A 404 from the backend means it does not
 * serve them yet (AIRPORTS_NOT_BUILT). Only with `ROLES_SOURCE=backend`: on a mock deployment every route is 404
 * AIRPORTS_UNAVAILABLE and no backend call is made. Relative imports only.
 */
import { HttpError, backendContract, respond } from "../errors.ts";
import { BackendError, BackendNotConnected } from "./backend.ts";
import { airportErrorCodes as codes, airportListSchema, contentItemChangeSchema, runwayItemListSchema, runwayModule } from "./airports.ts";
import { identifierFailure } from "./identifier-routes.ts";
import { identifierMediaRequestSchema } from "./identifier.ts";
import { jsonBody } from "./military-routes.ts";
import { isPhotoModule } from "../photo-link.ts";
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

const itemIdPattern = /^[a-z][a-z0-9-]{0,63}$/;

/**
 * Bulk photo linking (wave 12-18): links (or with `mediaId: null` unlinks) one photo on one item of a photo module, on the
 * item's version (`expectedVersion`); never retried here. 409 VERSION_CONFLICT means the item changed since it was read.
 */
async function linkMedia(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  const { module, id } = ctx.params;
  if (!isPhotoModule(module) || !itemIdPattern.test(id)) throw new HttpError(404, "That item was not found.", codes.NOT_FOUND);
  const parsed = identifierMediaRequestSchema.safeParse(await jsonBody(ctx));
  if (!parsed.success) throw new HttpError(400, "Send the photo to link (or none) and the item's version.", codes.INVALID_REQUEST);
  let answer: unknown;
  try {
    answer = await ctx.backend(ctx.principal.bearer).send("PUT", `/v1/admin/content/${module}/items/${id}/media`, parsed.data);
  } catch (error) {
    // Item wording here; the rest maps as on the Identifier desk.
    if (error instanceof BackendError && error.status === 404) throw new HttpError(404, "That item was not found.", codes.NOT_FOUND);
    if (error instanceof BackendError && error.status === 409 && error.code !== "import_in_progress")
      throw new HttpError(409, "This item changed since it was read.", codes.VERSION_CONFLICT);
    identifierFailure(error, "media");
  }
  const result = contentItemChangeSchema.safeParse(answer);
  if (!result.success) throw backendContract(result.error);
  return respond(result.data);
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
  route({ method: "PUT", path: "admin/content-items/:module/:id/media", audience: "staff", mutation: true, run: linkMedia }),
];
