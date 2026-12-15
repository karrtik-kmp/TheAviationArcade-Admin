/**
 * The Content sheets desk on the game backend (AD-CNT-08, AD-CNT-07, openapi 0.40.0): admins import the client's content
 * spreadsheet for one module (a dry run first, then the apply, with the dry run's `planHash` when the plan updates or retires
 * anything) and export a module's items as an `.xlsx`. Nothing is retried or resent with another plan. Only with
 * `ROLES_SOURCE=backend`: on a mock deployment every route is 404 CONTENT_SHEETS_UNAVAILABLE and no backend call is made.
 * Relative imports only.
 */
import { HttpError, backendContract, respond } from "../errors.ts";
import { BackendError, BackendNotConnected } from "./backend.ts";
import {
  XLSX_MIME,
  contentSheetErrorCodes as codes,
  contentSheetModules,
  importAppliedSchema,
  importDryRunReplaySchema,
  importDryRunSchema,
  importInvalidReportSchema,
  importReplayedSchema,
  planHashPattern,
} from "./content-sheet.ts";
import { route, type RouteContext } from "./router.ts";
import { noQuery } from "./store-routes.ts";
import { allowedQuery, readXlsxUpload } from "./xlsx-upload.ts";

type Ctx = RouteContext<"member">;
type Step = "import" | "export";

const notConnected = () =>
  new HttpError(503, "The Content sheets desk needs the game backend, which is not connected to this website.", codes.BACKEND_NOT_CONNECTED);
const invalid = (message: string) => new HttpError(400, message, codes.INVALID_REQUEST);
const seconds = (value?: number) => (value === undefined ? undefined : Math.max(1, Math.ceil(value)));

function gate(ctx: Ctx) {
  const { roles } = ctx.principal;
  if (roles.status === "ok" && roles.source === "mock")
    throw new HttpError(
      404,
      "The Content sheets desk runs on the game backend, so it is not available while this website uses mock roles.",
      codes.CONTENT_SHEETS_UNAVAILABLE,
    );
  if (roles.status === "not-connected") throw notConnected();
  if (roles.status === "unavailable")
    throw new HttpError(503, "Your access could not be checked because the game backend is unavailable. Please try again.", codes.ROLES_UNAVAILABLE);
  if (!ctx.principal.staff) throw new HttpError(403, "This is available to admins only.", codes.FORBIDDEN);
}

/** The module in the path, only one with an import mapping (`contentSheetModules`). */
function moduleOf(ctx: Ctx) {
  const id = ctx.params.module;
  if (!(contentSheetModules as readonly string[]).includes(id))
    throw new HttpError(404, "That module has no content sheet to import or export.", codes.NOT_FOUND);
  return id;
}

/** Maps a backend failure to what the desk says; only an import passes the backend's own reason on (a sheet problem). */
export function contentSheetFailure(error: unknown, step: Step, module?: string): never {
  if (error instanceof BackendNotConnected) throw notConnected();
  if (error instanceof BackendError) {
    const { status, code, detail } = error;
    if (status === 400 && step === "import")
      throw new HttpError(400, "The game backend could not read this sheet.", codes.INVALID_REQUEST, detail ? [detail] : undefined);
    if (status === 400) throw invalid("The game backend rejected this request.");
    if (status === 401) throw new HttpError(401, "Your sign-in has expired. Sign in again.", codes.SIGNED_OUT);
    if (status === 403)
      throw new HttpError(403, "The game backend refused this. It needs an active admin role and a verified email.", codes.FORBIDDEN);
    // API 0.61.0 only plans the Runway importer (built at 0.62.0): a 404 there means the backend predates it.
    if (status === 404 && module === "runway-identifier")
      throw new HttpError(404, "This game backend does not offer the Runway Identifier sheet yet. It needs API 0.62.0.", codes.RUNWAY_NOT_BUILT);
    if (status === 404)
      throw new HttpError(404, "The game backend has no content sheet for this module. It needs API 0.40.0 or later.", codes.NOT_FOUND);
    if (status === 409 && step === "import" && code === "plan_changed")
      throw new HttpError(409, "The stored content changed since this check. Nothing was written; check the sheet again.", codes.PLAN_CHANGED);
    if (status === 409 && step === "import" && code === "import_in_progress") {
      const wait = seconds(error.retryAfter);
      throw new HttpError(
        503,
        `Another import of this game is running. Nothing was written. Try again${wait ? ` in ${wait} seconds` : " shortly"}.`,
        codes.BUSY,
        undefined,
        wait,
      );
    }
    if (status === 413 && step === "import") throw new HttpError(413, "The sheet is over 5 MB.", codes.TOO_LARGE);
    if (status === 422 && step === "import" && code === "import_invalid")
      throw new HttpError(422, "Run a dry run of this sheet before applying it.", codes.CONFIRM_REQUIRED);
    if (status === 429) throw new HttpError(429, "Too many requests. Wait a moment and try again.", codes.RATE_LIMITED, undefined, seconds(error.retryAfter));
    if (status >= 400 && status < 500) throw backendContract(status);
    throw new HttpError(503, "The game backend is unavailable. Please try again.", codes.BACKEND_UNAVAILABLE);
  }
  throw error;
}

/** `?dryRun=true`, or an apply with or without `?confirm=<planHash>` (a create-only or admin-export import needs none). */
async function importSheet(ctx: Ctx) {
  gate(ctx);
  const id = moduleOf(ctx);
  const q = allowedQuery(ctx, { dryRun: /^(true|false)$/, confirm: planHashPattern }, () =>
    invalid("That request has a parameter this website does not accept."),
  );
  const dryRun = q.get("dryRun") === "true";
  if (dryRun && q.has("confirm")) throw invalid("A dry run does not take a plan to apply.");
  // Hosted dev stays on the 10-26 Military content (ruling 2026-12-02): dry runs only on the dev Admin.
  if (!dryRun && id === "aircraft-identifier-military" && new URL(ctx.request.url).hostname.startsWith("dev.admin."))
    throw new HttpError(409, "Hosted dev stays on the 10-26 Military content (ruling 2026-12-02); dry runs only here.", codes.INVALID_REQUEST);
  const { bytes, fileName } = await readXlsxUpload(ctx, "the content sheet", codes);
  let answer: { status: number; body: unknown };
  try {
    answer = await ctx
      .backend(ctx.principal.bearer)
      .sendWithStatus("POST", `/v1/admin/content/${id}/imports${q.toString() ? `?${q}` : ""}`, bytes, XLSX_MIME, { timeoutMs: 30000, fileName });
  } catch (error) {
    if (error instanceof BackendError && error.status === 422 && error.code === "import_invalid") {
      const report = (error.body as { report?: unknown } | null)?.report;
      if (report !== undefined) {
        const parsed = importInvalidReportSchema.safeParse(report);
        if (!parsed.success) throw backendContract(parsed.error);
        return respond({ error: "The sheet has problems. Nothing was written.", code: codes.IMPORT_INVALID, report: parsed.data }, 422);
      }
    }
    contentSheetFailure(error, "import", id);
  }
  const { status, body } = answer;
  if (status === 200 && dryRun) {
    const plan = importDryRunSchema.safeParse(body);
    if (plan.success) return respond(plan.data);
    const replay = importDryRunReplaySchema.safeParse(body);
    if (replay.success) return respond(replay.data);
    throw backendContract(plan.error);
  }
  if (status === 200) {
    const replayed = importReplayedSchema.safeParse(body);
    if (!replayed.success) throw backendContract(replayed.error);
    return respond(replayed.data);
  }
  if (status === 201 && !dryRun) {
    const applied = importAppliedSchema.safeParse(body);
    if (!applied.success) throw backendContract(applied.error);
    return respond(applied.data, 201);
  }
  throw backendContract(status);
}

/** The backend's own file name when it is the documented shape, else `<module>-<date>.xlsx`. */
function exportName(disposition: string, module: string) {
  const found = /^attachment; filename="([A-Za-z0-9._-]{1,100}\.xlsx)"$/.exec(disposition);
  return found ? found[1] : `${module}-${new Date().toISOString().slice(0, 10)}.xlsx`;
}

async function exportSheet(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  const id = moduleOf(ctx);
  let file;
  try {
    file = await ctx.backend(ctx.principal.bearer).getFile(`/v1/admin/content/${id}/export`, XLSX_MIME, { timeoutMs: 30000 });
  } catch (error) {
    contentSheetFailure(error, "export", id);
  }
  if (!file.contentType.toLowerCase().startsWith(XLSX_MIME) || !file.body.byteLength) throw backendContract();
  return new Response(file.body, {
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": `attachment; filename="${exportName(file.disposition, id)}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export const contentSheetRoutes = [
  route({ method: "POST", path: "admin/content-sheets/:module/imports", audience: "staff", mutation: true, run: importSheet }),
  route({ method: "GET", path: "admin/content-sheets/:module/export", audience: "staff", run: exportSheet }),
];
