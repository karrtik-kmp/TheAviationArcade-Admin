/**
 * The Forum moderation desk on the game backend (API 0.53.0, AD-COM-01): one Admin route per `/v1/admin/forum/*` operation,
 * plus `admin/forum/participation` (the public switch, read server side). Admins only, nothing retried, and only with
 * `ROLES_SOURCE=backend`: on a mock deployment every route is 404 FORUM_UNAVAILABLE and no backend call is made. Path ids,
 * cursors, `limit`, filters, principals and bodies are checked before any backend call. A staff `reason` is shown to the
 * member and kept after they delete their account; the routes send it as typed (NFC, trimmed) and never log it. The error
 * envelope is `{ extra, error }`, with `extra` a sibling of `error` (read from `BackendError.body`). Relative imports only.
 */
import type { ZodType, ZodTypeDef } from "zod";
import { HttpError, backendContract, respond } from "../errors.ts";
import { forumStateConflictText, forumTextRuleText } from "../forum-desk.ts";
import { BackendError, BackendNotConnected } from "./backend.ts";
import {
  FORUM_MAX_JSON_BYTES,
  forumActionPageSchema,
  forumAppealPageSchema,
  forumAppealSchema,
  forumCategoryCreateSchema,
  forumCategoryEditSchema,
  forumCategoryListSchema,
  forumCategorySchema,
  forumCommentPageSchema,
  forumCommentSchema,
  forumDecideRequestSchema,
  forumErrorCodes as codes,
  forumFilters as filters,
  forumMemberSchema,
  forumParticipationSchema,
  forumPathId,
  forumQueuePageSchema,
  forumReasonRequestSchema,
  forumReportGroupPageSchema,
  forumReportGroupSchema,
  forumReportListSchema,
  forumSanctionSchema,
  forumSuspendRequestSchema,
  forumSummarySchema,
  forumTopicCreateSchema,
  forumTopicEditSchema,
  forumTopicPageSchema,
  forumTopicSchema,
  parseForumQuery,
  type QueryFilter,
} from "./forum.ts";
import { route, type RouteContext } from "./router.ts";
import { invalid, noQuery, readCounted } from "./store-routes.ts";
import { parsePlayerRef, projectOfPrincipal } from "./store.ts";

type Ctx = RouteContext<"member">;

const notConnected = () =>
  new HttpError(503, "The Forum desk needs the game backend, which is not connected to this website.", codes.BACKEND_NOT_CONNECTED);
const tooLarge = () => new HttpError(413, "That request is too large.", codes.TOO_LARGE);

/** In order: mock deployment, no backend, roles unreadable, then the admin role itself. */
function gate(ctx: Ctx) {
  const { roles } = ctx.principal;
  if (roles.status === "ok" && roles.source === "mock")
    throw new HttpError(404, "The Forum desk runs on the game backend, so it is not available while this website uses mock roles.", codes.FORUM_UNAVAILABLE);
  if (roles.status === "not-connected") throw notConnected();
  if (roles.status === "unavailable")
    throw new HttpError(503, "Your access could not be checked because the game backend is unavailable. Please try again.", codes.ROLES_UNAVAILABLE);
  if (!ctx.principal.staff) throw new HttpError(403, "This is available to admins only.", codes.FORBIDDEN);
}

function projectOf(ctx: Ctx) {
  const project = projectOfPrincipal(ctx.principal.userId);
  if (project === null) throw new HttpError(403, "Your account could not be matched to this Firebase project.", codes.FORBIDDEN);
  return project;
}

/** The backend's `extra` (a sibling of `error`): only the documented keys, only with the documented types. */
export function forumExtra(body: unknown): { reason?: string; rule?: string; max?: number; retryAfterSeconds?: number } {
  const extra = body && typeof body === "object" && "extra" in body ? (body as { extra: unknown }).extra : null;
  if (!extra || typeof extra !== "object") return {};
  const e = extra as Record<string, unknown>;
  return {
    ...(typeof e.reason === "string" ? { reason: e.reason } : {}),
    ...(typeof e.rule === "string" ? { rule: e.rule } : {}),
    ...(typeof e.max === "number" ? { max: e.max } : {}),
    ...(typeof e.retryAfterSeconds === "number" ? { retryAfterSeconds: e.retryAfterSeconds } : {}),
  };
}

/** Maps a backend failure to what the desk says. Only the contract's codes are given meaning; anything else is generic. */
export function forumFailure(error: unknown): never {
  if (error instanceof BackendNotConnected) throw notConnected();
  if (error instanceof BackendError) {
    const { status, code } = error;
    const extra = forumExtra(error.body);
    if (status === 400) throw invalid("The game backend rejected this request.");
    if (status === 401) throw new HttpError(401, "Your sign-in has expired. Sign in again.", codes.SIGNED_OUT);
    if (status === 403)
      throw new HttpError(403, "The game backend refused this. It needs an active admin role and a verified email.", codes.FORBIDDEN);
    if (status === 404)
      throw new HttpError(404, "That was not found. It may have been removed, or the game backend is older than API 0.53.0.", codes.NOT_FOUND);
    if (status === 409) {
      if (code === "version_conflict")
        throw new HttpError(409, "Someone changed this first, or that slug is already taken. Reload and try again.", codes.VERSION_CONFLICT);
      throw new HttpError(409, forumStateConflictText(extra.reason), codes.FORUM_STATE_CONFLICT);
    }
    if (status === 422) {
      if (code === "reason_required") throw new HttpError(422, "Give a reason.", codes.REASON_REQUIRED);
      if (code === "reason_invalid") throw new HttpError(422, "The reason is too long (limit 500 characters).", codes.REASON_INVALID);
      if (code === "forum_text_invalid") throw new HttpError(422, forumTextRuleText(extra.rule, extra.max), codes.FORUM_TEXT_INVALID);
      if (code === "end_date_required") throw new HttpError(422, "Pick the date the suspension ends.", codes.END_DATE_REQUIRED);
      if (code === "end_date_not_future") throw new HttpError(422, "The end date must be in the future.", codes.END_DATE_NOT_FUTURE);
      throw new HttpError(422, "The game backend refused this change.", codes.CONTENT_INVALID);
    }
    if (status === 429) {
      const wait = error.retryAfter ?? extra.retryAfterSeconds;
      throw new HttpError(429, "Too many requests. Wait a moment and try again.", codes.RATE_LIMITED, undefined, wait === undefined ? undefined : Math.max(1, Math.ceil(wait)));
    }
    if (status >= 400 && status < 500) throw backendContract(status);
    throw new HttpError(503, "The game backend is unavailable. Please try again.", codes.BACKEND_UNAVAILABLE);
  }
  throw error;
}

async function jsonBody(ctx: Ctx): Promise<unknown> {
  const declared = ctx.request.headers.get("content-length");
  if (declared !== null && /^[0-9]{1,15}$/.test(declared.trim()) && Number(declared) > FORUM_MAX_JSON_BYTES) throw tooLarge();
  const bytes = await readCounted(ctx.request, FORUM_MAX_JSON_BYTES);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw invalid("A JSON body is required.");
  }
}

/** A browser body that fails its strict schema: a reason or text problem is a 422 the desk can show at the field; the rest is a 400. */
function bodyRefusal(raw: unknown, issues: readonly { path: readonly PropertyKey[]; message: string }[]): HttpError {
  const first = issues[0];
  const field = first?.path[0];
  if (field === "reason") {
    const reason = raw && typeof raw === "object" ? (raw as { reason?: unknown }).reason : undefined;
    return typeof reason === "string" && reason.trim() === ""
      ? new HttpError(422, "Give a reason.", codes.REASON_REQUIRED)
      : typeof reason === "string"
        ? new HttpError(422, first.message, codes.REASON_INVALID)
        : invalid("The reason must be text.");
  }
  if ((field === "title" || field === "body" || field === "name") && raw && typeof (raw as Record<string, unknown>)[field] === "string")
    return new HttpError(422, first.message, codes.FORUM_TEXT_INVALID);
  return invalid("Check the request: a field is missing, wrong or not accepted.");
}

type Op = {
  method: "GET" | "POST" | "PATCH";
  /** Under `admin/forum/`; `:id` and `:principal` are checked before any backend call. */
  path: string;
  backend(ids: { id: string; principal: string }): string;
  /** A list: the filters this route accepts (besides `limit` and `cursor`). Without it, no query is accepted. */
  query?: (project: string) => Record<string, QueryFilter>;
  body?: ZodType<unknown, ZodTypeDef, unknown>;
  status?: number;
  answer: ZodType<unknown, ZodTypeDef, unknown>;
};

const principalFilter = (project: string): QueryFilter => (value) => {
  const ref = parsePlayerRef(value, project);
  return ref.ok ? ref.principal : null;
};

async function run(op: Op, ctx: Ctx) {
  gate(ctx);
  const project = projectOf(ctx);
  const ids = { id: "", principal: "" };
  if (ctx.params.id !== undefined) {
    const clean = forumPathId(ctx.params.id);
    if (clean === null) throw invalid("That is not a valid id.");
    ids.id = clean;
  }
  if (ctx.params.principal !== undefined) {
    const ref = parsePlayerRef(ctx.params.principal, project);
    if (!ref.ok) throw invalid(ref.reason === "other_project" ? "That id belongs to another Firebase project." : "That is not a valid member id.");
    ids.principal = encodeURIComponent(ref.principal);
  }
  let path = op.backend(ids);
  if (op.query) {
    const parsed = parseForumQuery(new URL(ctx.request.url).searchParams, op.query(project));
    if (!parsed.ok) throw invalid(parsed.message);
    const text = parsed.query.toString();
    if (text) path += `?${text}`;
  } else noQuery(ctx);
  let payload: unknown;
  if (op.body) {
    const raw = await jsonBody(ctx);
    const parsed = op.body.safeParse(raw);
    if (!parsed.success) throw bodyRefusal(raw, parsed.error.issues);
    payload = parsed.data;
    if (op.path.endsWith("/suspend") && Date.parse((payload as { endsAt: string }).endsAt) <= Date.now())
      throw new HttpError(422, "The end date must be in the future.", codes.END_DATE_NOT_FUTURE);
  }
  const backend = ctx.backend(ctx.principal.bearer);
  let answer: unknown;
  try {
    answer = op.method === "GET" ? await backend.getJson(path) : await backend.send(op.method, path, payload);
  } catch (error) {
    forumFailure(error);
  }
  const parsed = op.answer.safeParse(answer);
  if (!parsed.success) throw backendContract(parsed.error);
  return respond(parsed.data, op.status ?? 200);
}

const base = "/v1/admin/forum";
const topicQuery = () => ({ categoryId: filters.categoryId, status: filters.topicStatus, locked: filters.locked });
const topicAction = (verb: string): Op => ({
  method: "POST",
  path: `topics/:id/${verb}`,
  backend: ({ id }) => `${base}/topics/${id}/${verb}`,
  body: forumReasonRequestSchema,
  answer: forumTopicSchema,
});
const commentAction = (verb: string, withReason: boolean): Op => ({
  method: "POST",
  path: `comments/:id/${verb}`,
  backend: ({ id }) => `${base}/comments/${id}/${verb}`,
  ...(withReason ? { body: forumReasonRequestSchema } : {}),
  answer: forumCommentSchema,
});

const ops: Op[] = [
  { method: "GET", path: "participation", backend: () => "/v1/public/forum/categories", answer: forumParticipationSchema },
  { method: "GET", path: "summary", backend: () => `${base}/summary`, answer: forumSummarySchema },
  { method: "GET", path: "categories", backend: () => `${base}/categories`, answer: forumCategoryListSchema },
  { method: "POST", path: "categories", backend: () => `${base}/categories`, body: forumCategoryCreateSchema, status: 201, answer: forumCategorySchema },
  { method: "PATCH", path: "categories/:id", backend: ({ id }) => `${base}/categories/${id}`, body: forumCategoryEditSchema, answer: forumCategorySchema },
  { method: "GET", path: "topics", backend: () => `${base}/topics`, query: topicQuery, answer: forumTopicPageSchema },
  { method: "POST", path: "topics", backend: () => `${base}/topics`, body: forumTopicCreateSchema, status: 201, answer: forumTopicSchema },
  { method: "PATCH", path: "topics/:id", backend: ({ id }) => `${base}/topics/${id}`, body: forumTopicEditSchema, answer: forumTopicSchema },
  {
    method: "GET",
    path: "topics/:id/comments",
    backend: ({ id }) => `${base}/topics/${id}/comments`,
    query: () => ({ state: filters.commentState }),
    answer: forumCommentPageSchema,
  },
  topicAction("lock"),
  topicAction("unlock"),
  topicAction("hide"),
  topicAction("unhide"),
  {
    method: "GET",
    path: "queue/comments",
    backend: () => `${base}/queue/comments`,
    query: () => ({ categoryId: filters.categoryId, topicId: filters.topicId }),
    answer: forumQueuePageSchema,
  },
  commentAction("approve", false),
  commentAction("remove", true),
  commentAction("restore", true),
  {
    method: "GET",
    path: "reports",
    backend: () => `${base}/reports`,
    query: () => ({ status: filters.reportStatus, reason: filters.reportReason, categoryId: filters.categoryId, topicId: filters.topicId }),
    answer: forumReportGroupPageSchema,
  },
  { method: "GET", path: "comments/:id/reports", backend: ({ id }) => `${base}/comments/${id}/reports`, answer: forumReportListSchema },
  {
    method: "POST",
    path: "comments/:id/reports/dismiss",
    backend: ({ id }) => `${base}/comments/${id}/reports/dismiss`,
    body: forumReasonRequestSchema,
    answer: forumReportGroupSchema,
  },
  { method: "GET", path: "members/:principal", backend: ({ principal }) => `${base}/members/${principal}`, answer: forumMemberSchema },
  {
    method: "POST",
    path: "members/:principal/suspend",
    backend: ({ principal }) => `${base}/members/${principal}/suspend`,
    body: forumSuspendRequestSchema,
    status: 201,
    answer: forumSanctionSchema,
  },
  {
    method: "POST",
    path: "members/:principal/ban",
    backend: ({ principal }) => `${base}/members/${principal}/ban`,
    body: forumReasonRequestSchema,
    status: 201,
    answer: forumSanctionSchema,
  },
  {
    method: "POST",
    path: "sanctions/:id/lift",
    backend: ({ id }) => `${base}/sanctions/${id}/lift`,
    body: forumReasonRequestSchema,
    answer: forumSanctionSchema,
  },
  { method: "GET", path: "appeals", backend: () => `${base}/appeals`, query: () => ({ status: filters.appealStatus }), answer: forumAppealPageSchema },
  {
    method: "POST",
    path: "appeals/:id/decide",
    backend: ({ id }) => `${base}/appeals/${id}/decide`,
    body: forumDecideRequestSchema,
    answer: forumAppealSchema,
  },
  {
    method: "GET",
    path: "actions",
    backend: () => `${base}/actions`,
    query: (project) => ({
      member: principalFilter(project),
      kind: filters.actionKind,
      actor: (value) => (value === "system:forum" ? value : principalFilter(project)(value)),
      commentId: filters.commentId,
    }),
    answer: forumActionPageSchema,
  },
];

export const forumRoutes = ops.map((op) =>
  route({ method: op.method, path: `admin/forum/${op.path}`, audience: "staff", mutation: op.method !== "GET", run: (ctx: Ctx) => run(op, ctx) }),
);
