/**
 * The Marketplace desk on the game backend (AD-MKT, openapi 0.38.0). Admins import the client's Bookshop sheet (a dry run,
 * then the apply with the dry run's `planHash`), read the category tree and the products, and publish, feature or set the
 * override image of a product with the version they read. Product text is the client's and changes only by a re-import.
 * Nothing is retried or resent with another version or plan. Only with `ROLES_SOURCE=backend`: on a mock deployment every
 * route is 404 MARKETPLACE_UNAVAILABLE and no backend call is made. Relative imports only.
 */
import { HttpError, respond } from "../errors.ts";
import { BackendError, BackendNotConnected } from "./backend.ts";
import {
  MARKETPLACE_IMPORT_MAX_BYTES,
  XLSX_MIME,
  marketplaceCategoriesSchema,
  marketplaceEditSchema,
  marketplaceErrorCodes as codes,
  marketplaceIdPattern,
  marketplaceImportReportSchema,
  marketplaceProductListSchema,
  marketplaceProductSchema,
  planHashPattern,
} from "./marketplace.ts";
import { route, type RouteContext } from "./router.ts";
import { jsonBody, noQuery, readCounted } from "./store-routes.ts";
import type { ZodType, ZodTypeDef } from "zod";

type Ctx = RouteContext<"member">;
type Step = "read" | "edit" | "import";

const base = "/v1/admin/marketplace";
const notConnected = () =>
  new HttpError(503, "The Marketplace desk needs the game backend, which is not connected to this website.", codes.BACKEND_NOT_CONNECTED);
const contract = () => new HttpError(502, "The game backend answered off its contract.", codes.BACKEND_CONTRACT);
const invalid = (message: string) => new HttpError(400, message, codes.INVALID_REQUEST);
const notFound = () => new HttpError(404, "That product was not found.", codes.NOT_FOUND);

function gate(ctx: Ctx) {
  const { roles } = ctx.principal;
  if (roles.status === "ok" && roles.source === "mock")
    throw new HttpError(
      404,
      "The Marketplace desk runs on the game backend, so it is not available while this website uses mock roles.",
      codes.MARKETPLACE_UNAVAILABLE,
    );
  if (roles.status === "not-connected") throw notConnected();
  if (roles.status === "unavailable")
    throw new HttpError(503, "Your access could not be checked because the game backend is unavailable. Please try again.", codes.ROLES_UNAVAILABLE);
  if (!ctx.principal.staff) throw new HttpError(403, "This is available to admins only.", codes.FORBIDDEN);
}

/** Maps a backend failure to what the desk says; only an import passes the backend's own reason on (a sheet problem). */
export function marketplaceFailure(error: unknown, step: Step): never {
  if (error instanceof BackendNotConnected) throw notConnected();
  if (error instanceof BackendError) {
    const { status, code, detail } = error;
    if (status === 400 && step === "import")
      throw new HttpError(400, "The game backend could not read this sheet.", codes.INVALID_REQUEST, detail ? [detail] : undefined);
    if (status === 400) throw invalid("The game backend rejected this request.");
    if (status === 401) throw new HttpError(401, "Your sign-in has expired. Sign in again.", codes.SIGNED_OUT);
    if (status === 403)
      throw new HttpError(403, "The game backend refused this. It needs an active admin role and a verified email.", codes.FORBIDDEN);
    if (status === 404)
      throw step === "edit" ? notFound() : new HttpError(404, "The game backend does not offer the Marketplace. It needs API 0.38.0 or later.", codes.NOT_FOUND);
    if (status === 409 && step === "edit") throw new HttpError(409, "Someone changed this product first. The list was reloaded; decide again.", codes.VERSION_CONFLICT);
    if (status === 409 && step === "import" && code === "plan_changed")
      throw new HttpError(409, "The products changed since this dry run. Nothing was written; run the dry run again.", codes.PLAN_CHANGED);
    if (status === 413 && step === "import") throw new HttpError(413, "The sheet is over 5 MB.", codes.TOO_LARGE);
    if (status === 422 && step === "edit" && code === "content_invalid")
      throw new HttpError(422, "That image is not a published photo. Publish it on the Media desk first.", codes.CONTENT_INVALID);
    if (status === 422 && step === "import" && code === "import_invalid")
      throw new HttpError(422, "Run a dry run of this sheet before applying it.", codes.CONFIRM_REQUIRED);
    if (status === 429)
      throw new HttpError(
        429,
        "Too many requests. Wait a moment and try again.",
        codes.RATE_LIMITED,
        undefined,
        error.retryAfter === undefined ? undefined : Math.max(1, Math.ceil(error.retryAfter)),
      );
    if (status >= 400 && status < 500) throw contract();
    throw new HttpError(503, "The game backend is unavailable. Please try again.", codes.BACKEND_UNAVAILABLE);
  }
  throw error;
}

async function viaBackend<T>(schema: ZodType<T, ZodTypeDef, unknown>, step: Step, run: () => Promise<unknown>): Promise<T> {
  let answer: unknown;
  try {
    answer = await run();
  } catch (error) {
    marketplaceFailure(error, step);
  }
  const parsed = schema.safeParse(answer);
  if (!parsed.success) throw contract();
  return parsed.data;
}

/** Only the named query parameters, each at most once and matching its pattern. */
function query(ctx: Ctx, allowed: Record<string, RegExp>) {
  const params = new URL(ctx.request.url).searchParams;
  const out = new URLSearchParams();
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    if (!(key in allowed) || values.length !== 1 || !allowed[key].test(values[0]))
      throw invalid("That request has a parameter this website does not accept.");
    out.set(key, values[0]);
  }
  return out;
}

/** The file name for the backend's audit row: printable ASCII only (a header value), at most 200 characters. */
export function auditFileName(value: string | null) {
  return (value ?? "").replace(/[^\x20-\x7e]/g, "_").trim().slice(0, 200);
}

async function categories(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  return respond(await viaBackend(marketplaceCategoriesSchema, "read", () => ctx.backend(ctx.principal.bearer).getJson(`${base}/categories`)));
}

async function products(ctx: Ctx) {
  gate(ctx);
  const q = query(ctx, { categoryId: marketplaceIdPattern, page: /^[1-9][0-9]{0,3}$/, pageSize: /^([1-9][0-9]?|100)$/ });
  const search = q.toString() ? `?${q}` : "";
  return respond(
    await viaBackend(marketplaceProductListSchema, "read", () => ctx.backend(ctx.principal.bearer).getJson(`${base}/products${search}`)),
  );
}

async function edit(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  const { id } = ctx.params;
  if (!marketplaceIdPattern.test(id)) throw notFound();
  const parsed = marketplaceEditSchema.safeParse(await jsonBody(ctx));
  if (!parsed.success) throw invalid("Send the product's version and at least one change.");
  return respond(
    await viaBackend(marketplaceProductSchema, "edit", () =>
      ctx.backend(ctx.principal.bearer).send("PATCH", `${base}/products/${id}`, parsed.data),
    ),
  );
}

/** `?dryRun=true`, or an apply with `?confirm=<planHash>`; the body is the raw sheet. The backend checks the sheet. */
async function importSheet(ctx: Ctx) {
  gate(ctx);
  const q = query(ctx, { dryRun: /^(true|false)$/, confirm: planHashPattern });
  const dryRun = q.get("dryRun") === "true";
  if (dryRun === q.has("confirm")) throw invalid("Run a dry run, or apply with the dry run's plan.");
  const type = (ctx.request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== XLSX_MIME) throw new HttpError(415, "Choose the Bookshop sheet as an .xlsx file.", codes.UNSUPPORTED_TYPE);
  const declared = ctx.request.headers.get("content-length");
  if (declared !== null && /^[0-9]{1,15}$/.test(declared.trim()) && Number(declared) > MARKETPLACE_IMPORT_MAX_BYTES)
    throw new HttpError(413, "The sheet is over 5 MB.", codes.TOO_LARGE);
  const bytes = await readCounted(ctx.request, MARKETPLACE_IMPORT_MAX_BYTES);
  if (!bytes.byteLength) throw invalid("Choose the Bookshop sheet to import.");
  const fileName = auditFileName(ctx.request.headers.get("X-File-Name"));
  let answer: { status: number; body: unknown };
  try {
    answer = await ctx
      .backend(ctx.principal.bearer)
      .sendWithStatus("POST", `${base}/imports?${q}`, bytes, XLSX_MIME, { timeoutMs: 30000, fileName: fileName || undefined });
  } catch (error) {
    marketplaceFailure(error, "import");
  }
  const report = marketplaceImportReportSchema.safeParse(answer.body);
  if (!report.success || (answer.status !== 200 && answer.status !== 201)) throw contract();
  // A dry run says so; an apply says whether it wrote. Anything else is off the contract.
  if (dryRun ? report.data.dryRun !== true : report.data.applied === undefined) throw contract();
  return respond(report.data, answer.status);
}

export const marketplaceRoutes = [
  route({ method: "GET", path: "admin/marketplace/categories", audience: "staff", run: categories }),
  route({ method: "GET", path: "admin/marketplace/products", audience: "staff", run: products }),
  route({ method: "PATCH", path: "admin/marketplace/products/:id", audience: "staff", mutation: true, run: edit }),
  route({ method: "POST", path: "admin/marketplace/imports", audience: "staff", mutation: true, run: importSheet }),
];
