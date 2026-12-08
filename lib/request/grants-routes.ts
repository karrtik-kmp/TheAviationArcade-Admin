/**
 * Staff grants on the game backend (openapi 0.43.0): a rank or a First Class Pass for one player, admins only. Append-only,
 * no revoke, no Idempotency-Key, and nothing is ever retried (a replay is 409). Only with `ROLES_SOURCE=backend`: on a mock
 * deployment both routes are 404 GRANTS_UNAVAILABLE and no backend call is made. The player is a Firebase uid or a principal
 * of the caller's own project, resolved as the Store player view does; never an email or a name. The route code of a refusal
 * is the backend's own code (lower case) so the desk can show its message. Relative imports only.
 */
import { HttpError, backendContract, respond } from "../errors.ts";
import { BackendError, BackendNotConnected } from "./backend.ts";
import {
  grantErrorCodes as codes,
  grantMessages,
  passGrantRequestSchema,
  passGrantResultSchema,
  rankGrantRequestSchema,
  rankGrantResultSchema,
  reasonProblem,
} from "./grants.ts";
import { route, type RouteContext } from "./router.ts";
import { jsonBody, noQuery } from "./store-routes.ts";
import { parsePlayerRef, projectOfPrincipal } from "./store.ts";
import type { ZodType, ZodTypeDef } from "zod";

type Ctx = RouteContext<"member">;
type Kind = "rank" | "pass";

const notConnected = () =>
  new HttpError(503, "Grants need the game backend, which is not connected to this website.", codes.BACKEND_NOT_CONNECTED);
const invalid = (message: string) => new HttpError(400, message, codes.INVALID_REQUEST);
const refusal = (status: number, code: keyof typeof grantMessages) => new HttpError(status, grantMessages[code], code);

/** Backend codes each route may answer with, per status. Anything else is off the contract. */
const allowed: Record<Kind, Record<number, readonly string[]>> = {
  rank: { 404: ["player_not_found"], 409: ["rank_not_higher"], 422: ["reason_required", "reason_invalid"] },
  pass: {
    404: ["player_not_found"],
    409: ["grant_target_guest", "pass_not_extended"],
    422: ["end_date_required", "reason_required", "reason_invalid", "end_date_not_future"],
  },
};

function gate(ctx: Ctx) {
  const { roles } = ctx.principal;
  if (roles.status === "ok" && roles.source === "mock")
    throw new HttpError(404, "Grants run on the game backend, so they are not available while this website uses mock roles.", codes.GRANTS_UNAVAILABLE);
  if (roles.status === "not-connected") throw notConnected();
  if (roles.status === "unavailable")
    throw new HttpError(503, "Your access could not be checked because the game backend is unavailable. Please try again.", codes.ROLES_UNAVAILABLE);
  if (!ctx.principal.staff) throw new HttpError(403, "This is available to admins only.", codes.FORBIDDEN);
}

function grantFailure(error: unknown, kind: Kind): never {
  if (error instanceof BackendNotConnected) throw notConnected();
  if (error instanceof BackendError) {
    const { status, code } = error;
    if (status === 400) throw invalid("The game backend rejected this request.");
    if (status === 401) throw new HttpError(401, "Your sign-in has expired. Sign in again.", codes.SIGNED_OUT);
    if (status === 403)
      throw new HttpError(403, "The game backend refused this. It needs an active admin role and a verified email.", codes.FORBIDDEN);
    if (code && allowed[kind][status]?.includes(code)) throw refusal(status, code as keyof typeof grantMessages);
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

/** A uid or principal from the path → the principal of the caller's project, or 400 with no backend call. */
function playerPrincipal(ctx: Ctx) {
  const project = projectOfPrincipal(ctx.principal.userId);
  if (project === null) throw new HttpError(403, "Your account could not be matched to this Firebase project.", codes.FORBIDDEN);
  const parsed = parsePlayerRef(ctx.params.principal ?? "", project);
  if (parsed.ok) return parsed.principal;
  throw invalid(parsed.reason === "other_project" ? "That id belongs to another Firebase project." : "That is not a valid player id.");
}

async function grant<T extends { reason: string }, R>(
  ctx: Ctx,
  kind: Kind,
  request: ZodType<T, ZodTypeDef, unknown>,
  result: ZodType<R, ZodTypeDef, unknown>,
) {
  gate(ctx);
  noQuery(ctx);
  const principal = playerPrincipal(ctx);
  const parsed = request.safeParse(await jsonBody(ctx));
  if (!parsed.success) throw invalid("Check the grant and try again.");
  // Same order as the backend: the reason is judged before anything about the player.
  const problem = reasonProblem(parsed.data.reason);
  if (problem) throw refusal(422, problem);
  let answer: { status: number; body: unknown };
  try {
    answer = await ctx
      .backend(ctx.principal.bearer)
      .sendWithStatus("POST", `/v1/admin/players/${encodeURIComponent(principal)}/grants/${kind}`, parsed.data);
  } catch (error) {
    grantFailure(error, kind);
  }
  const body = result.safeParse(answer.body);
  if (!body.success || answer.status !== 200) throw backendContract(body.error ?? answer.status);
  return respond(body.data, 200);
}

export const grantRoutes = [
  route({
    method: "POST",
    path: "admin/players/:principal/grants/rank",
    audience: "staff",
    mutation: true,
    run: (ctx) => grant(ctx, "rank", rankGrantRequestSchema, rankGrantResultSchema),
  }),
  route({
    method: "POST",
    path: "admin/players/:principal/grants/pass",
    audience: "staff",
    mutation: true,
    run: (ctx) => grant(ctx, "pass", passGrantRequestSchema, passGrantResultSchema),
  }),
];
