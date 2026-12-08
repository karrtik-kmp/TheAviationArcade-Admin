/**
 * The Game documents desk on the game backend (openapi 0.40.0): read the drafts of `field-awards`, `clipper-cards` and
 * `aircraft-tags`, discard, publish, and import the client's Field Awards sheet into the draft (a dry run, then the apply with
 * the dry run's `planHash`). No hand edits in this wave. Every write sends the draft version the admin read; a conflict is never
 * retried or resent. After a write the desk is given a fresh read, else `{ saved: true }`. `faq` is refused (own desk). Only with
 * `ROLES_SOURCE=backend`: on a mock deployment every route is 404 DOCUMENTS_UNAVAILABLE and no backend call is made.
 * Relative imports only.
 */
import { HttpError, backendContract, respond } from "../errors.ts";
import { BackendError, BackendNotConnected } from "./backend.ts";
import {
  documentDiscardRequestSchema,
  documentDraftSchema,
  documentErrorCodes as codes,
  documentListSchema,
  documentPublishRequestSchema,
  documentPublishResultSchema,
  fieldAwardsImportSchema,
  importReportSchema,
  isDocumentName,
  type DocumentName,
} from "./documents.ts";
import { route, type RouteContext } from "./router.ts";
import { jsonBody, noQuery } from "./store-routes.ts";
import { XLSX_MIME, allowedQuery, planHashPattern, readXlsxUpload } from "./xlsx-upload.ts";
import type { ZodType, ZodTypeDef } from "zod";

type Ctx = RouteContext<"member">;
type Step = "read" | "discard" | "publish" | "import";

const base = "/v1/admin/content/documents";
const notConnected = () =>
  new HttpError(503, "The Game documents desk needs the game backend, which is not connected to this website.", codes.BACKEND_NOT_CONNECTED);
const contract = backendContract;
const invalid = (message: string) => new HttpError(400, message, codes.INVALID_REQUEST);
const seconds = (value?: number) => (value === undefined ? undefined : Math.max(1, Math.ceil(value)));

function gate(ctx: Ctx) {
  const { roles } = ctx.principal;
  if (roles.status === "ok" && roles.source === "mock")
    throw new HttpError(
      404,
      "The Game documents desk runs on the game backend, so it is not available while this website uses mock roles.",
      codes.DOCUMENTS_UNAVAILABLE,
    );
  if (roles.status === "not-connected") throw notConnected();
  if (roles.status === "unavailable")
    throw new HttpError(503, "Your access could not be checked because the game backend is unavailable. Please try again.", codes.ROLES_UNAVAILABLE);
  if (!ctx.principal.staff) throw new HttpError(403, "This is available to admins only.", codes.FORBIDDEN);
}

/** The document in the path; `faq` and anything else never forms a backend path. */
function documentName(ctx: Ctx): DocumentName {
  const { name } = ctx.params;
  if (!isDocumentName(name)) throw new HttpError(404, "That document was not found.", codes.NOT_FOUND);
  return name;
}

/** An import's `report` as one line per row, from the backend's whole error answer; [] when it has none. */
function reportLines(body: unknown): string[] {
  const parsed = importReportSchema.safeParse(body && typeof body === "object" ? (body as { report?: unknown }).report : undefined);
  if (!parsed.success) return [];
  return parsed.data
    .slice(0, 200)
    .map((r) => `${r.row === 0 ? "The whole file" : `Row ${r.row}`}${r.id ? ` (${r.id})` : ""}, ${r.level}: ${r.message}`);
}

/** Maps a backend failure to what the desk says. A refusal's reasons (`content_invalid`, sheet rows) are the backend's own. */
export function documentFailure(error: unknown, step: Step): never {
  if (error instanceof BackendNotConnected) throw notConnected();
  if (error instanceof BackendError) {
    const { status, code, errors, detail } = error;
    const reasons = errors.length ? errors : detail ? [detail] : undefined;
    if (status === 400 && step === "import")
      throw new HttpError(400, "The game backend could not read this sheet.", codes.INVALID_REQUEST, detail ? [detail] : undefined);
    if (status === 400) throw invalid("The game backend rejected this request.");
    if (status === 401) throw new HttpError(401, "Your sign-in has expired. Sign in again.", codes.SIGNED_OUT);
    if (status === 403)
      throw new HttpError(403, "The game backend refused this. It needs an active admin role and a verified email.", codes.FORBIDDEN);
    if (status === 404) throw new HttpError(404, "The game backend does not offer the game documents. It needs API 0.40.0 or later.", codes.NOT_FOUND);
    if (status === 409 && step === "import" && code === "plan_changed")
      throw new HttpError(409, "The draft or the published version changed since this check. Nothing was written; check the sheet again.", codes.PLAN_CHANGED);
    // Not another editor: no reload is wanted, so it has its own code.
    if (status === 409 && step === "publish" && code === "nothing_to_publish")
      throw new HttpError(409, "There is nothing to publish: the draft matches what players already have.", codes.NOTHING_TO_PUBLISH);
    if (status === 409 && (step === "discard" || step === "publish"))
      throw new HttpError(409, "Someone changed this document first. It was reloaded; decide again.", codes.VERSION_CONFLICT);
    if (status === 413 && step === "import") throw new HttpError(413, "The sheet is over 5 MB.", codes.TOO_LARGE);
    if (status === 422 && step === "import" && code === "import_invalid") {
      const rows = reportLines(error.body);
      if (rows.length) throw new HttpError(422, "The sheet has problems. Nothing was written.", codes.IMPORT_INVALID, rows);
      throw new HttpError(422, "Check the sheet before applying it.", codes.CONFIRM_REQUIRED);
    }
    if (status === 422 && code === "content_invalid")
      throw new HttpError(
        422,
        step === "read" ? "The stored draft does not validate." : "The game backend refused this.",
        codes.CONTENT_INVALID,
        reasons,
      );
    if (status === 429) throw new HttpError(429, "Too many requests. Wait a moment and try again.", codes.RATE_LIMITED, undefined, seconds(error.retryAfter));
    if (status === 503 && step === "import" && code === "service_unavailable")
      throw new HttpError(503, "The game backend is busy. Try again in a moment.", codes.BUSY, undefined, seconds(error.retryAfter));
    if (status >= 400 && status < 500) throw contract(status);
    throw new HttpError(503, "The game backend is unavailable. Please try again.", codes.BACKEND_UNAVAILABLE, undefined, seconds(error.retryAfter));
  }
  throw error;
}

async function viaBackend<T>(schema: ZodType<T, ZodTypeDef, unknown>, step: Step, run: () => Promise<unknown>): Promise<T> {
  let answer: unknown;
  try {
    answer = await run();
  } catch (error) {
    documentFailure(error, step);
  }
  const parsed = schema.safeParse(answer);
  if (!parsed.success) throw contract(parsed.error);
  return parsed.data;
}

/** A draft read for one document; the answer must be the document asked for. */
async function readDraft(ctx: Ctx, name: DocumentName) {
  const draft = await viaBackend(documentDraftSchema, "read", () => ctx.backend(ctx.principal.bearer).getJson(`${base}/${name}/draft`));
  if (draft.name !== name) throw contract();
  return draft;
}

/** After a write the backend accepted: a fresh read, or `{ saved: true }` so a done write is never reported as failed. */
async function afterWrite(ctx: Ctx, name: DocumentName) {
  try {
    return respond(await readDraft(ctx, name));
  } catch {
    return respond({ saved: true });
  }
}

async function list(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  return respond(await viaBackend(documentListSchema, "read", () => ctx.backend(ctx.principal.bearer).getJson(base)));
}

async function draft(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  return respond(await readDraft(ctx, documentName(ctx)));
}

async function discard(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  const name = documentName(ctx);
  const parsed = documentDiscardRequestSchema.safeParse(await jsonBody(ctx));
  if (!parsed.success) throw invalid("Only the draft version can be sent.");
  await viaBackend(documentDraftSchema, "discard", () => ctx.backend(ctx.principal.bearer).send("POST", `${base}/${name}/draft/discard`, parsed.data));
  return afterWrite(ctx, name);
}

async function publish(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  const name = documentName(ctx);
  const parsed = documentPublishRequestSchema.safeParse(await jsonBody(ctx));
  if (!parsed.success) throw invalid("Only the draft version, a note of 1 to 300 characters and the Card removal acknowledgement can be sent.");
  await viaBackend(documentPublishResultSchema, "publish", () => ctx.backend(ctx.principal.bearer).send("POST", `${base}/${name}/publish`, parsed.data));
  return afterWrite(ctx, name);
}

/** `?dryRun=true`, or an apply with `?confirm=<planHash>` (or none, when the sheet changes nothing); the body is the raw sheet. */
async function importFieldAwards(ctx: Ctx) {
  gate(ctx);
  const q = allowedQuery(ctx, { dryRun: /^(true|false)$/, confirm: planHashPattern }, () =>
    invalid("That request has a parameter this website does not accept."),
  );
  const dryRun = q.get("dryRun") === "true";
  if (dryRun && q.has("confirm")) throw invalid("A dry run cannot be applied. Check the sheet first, then apply it.");
  const { bytes, fileName } = await readXlsxUpload(ctx, "the Field Awards sheet", codes);
  let answer: { status: number; body: unknown };
  try {
    answer = await ctx
      .backend(ctx.principal.bearer)
      .sendWithStatus("POST", `${base}/field-awards/imports${q.toString() ? `?${q}` : ""}`, bytes, XLSX_MIME, { timeoutMs: 30000, fileName });
  } catch (error) {
    documentFailure(error, "import");
  }
  const plan = fieldAwardsImportSchema.safeParse(answer.body);
  if (!plan.success || (answer.status !== 200 && answer.status !== 201)) throw contract(plan.error ?? answer.status);
  // A dry run says so; an apply says whether it wrote, and only a 201 wrote.
  if (dryRun ? plan.data.dryRun !== true : plan.data.dryRun || plan.data.applied === undefined || (answer.status === 201) !== plan.data.applied)
    throw contract();
  return respond(plan.data, answer.status);
}

export const documentRoutes = [
  route({ method: "GET", path: "admin/documents", audience: "staff", run: list }),
  route({ method: "POST", path: "admin/documents/field-awards/imports", audience: "staff", mutation: true, run: importFieldAwards }),
  route({ method: "GET", path: "admin/documents/:name/draft", audience: "staff", run: draft }),
  route({ method: "POST", path: "admin/documents/:name/discard", audience: "staff", mutation: true, run: discard }),
  route({ method: "POST", path: "admin/documents/:name/publish", audience: "staff", mutation: true, run: publish }),
];
