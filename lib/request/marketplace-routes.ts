/**
 * The Marketplace desk on the game backend (AD-MKT, openapi 0.38.0). Admins import the client's Bookshop sheet (a dry run,
 * then the apply with the dry run's `planHash`), read the category tree and the products, and publish, feature or set the
 * override image of a product with the version they read. Product text is the client's and changes only by a re-import.
 * Nothing is retried or resent with another version or plan. Only with `ROLES_SOURCE=backend`: on a mock deployment every
 * route is 404 MARKETPLACE_UNAVAILABLE and no backend call is made. Relative imports only.
 */
import { HttpError, backendContract, respond } from "../errors.ts";
import { BackendError, BackendNotConnected } from "./backend.ts";
import { existingIdFrom } from "../marketplace-desk.ts";
import {
  XLSX_MIME,
  marketplaceCategoriesSchema,
  marketplaceCategoryCreateSchema,
  marketplaceCategoryRenameSchema,
  marketplaceCategorySchema,
  marketplaceProductCreateSchema,
  marketplaceEditSchema,
  marketplaceErrorCodes as codes,
  marketplaceIdPattern,
  marketplaceImportReportSchema,
  marketplaceProductListSchema,
  marketplaceProductSchema,
  planHashPattern,
} from "./marketplace.ts";
import { route, type RouteContext } from "./router.ts";
import { jsonBody, noQuery } from "./store-routes.ts";
import { allowedQuery, readXlsxUpload } from "./xlsx-upload.ts";
import type { ZodType, ZodTypeDef } from "zod";

type Ctx = RouteContext<"member">;
/** `category` creates, `rename` renames a category, `create` adds a product; `edit` patches a product. */
type Step = "read" | "edit" | "import" | "category" | "rename" | "create";

const base = "/v1/admin/marketplace";
const notConnected = () =>
  new HttpError(503, "The Marketplace desk needs the game backend, which is not connected to this website.", codes.BACKEND_NOT_CONNECTED);
const contract = backendContract;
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
    // The three routes API 0.59.0 only plans: a 404 means the route is not built (or, for a rename, the category is gone).
    if (status === 404 && (step === "category" || step === "rename" || step === "create"))
      throw new HttpError(
        404,
        `This game backend does not offer creating or renaming categories, adding products or editing links yet. They need API 0.60.0.${step === "rename" ? " Or the category was removed: reload the list." : ""}`,
        codes.MARKETPLACE_EDIT_UNAVAILABLE,
      );
    if (status === 404)
      throw step === "edit" ? notFound() : new HttpError(404, "The game backend does not offer the Marketplace. It needs API 0.38.0 or later.", codes.NOT_FOUND);
    if (status === 409 && (step === "category" || step === "rename" || step === "create") && code === "already_exists")
      throw new HttpError(409, detail || "That already exists. Nothing was written.", codes.ALREADY_EXISTS);
    if (status === 409 && (step === "edit" || step === "rename"))
      throw new HttpError(
        409,
        step === "rename" ? "Someone changed this category first. The list was reloaded; decide again." : "Someone changed this product first. The list was reloaded; decide again.",
        codes.VERSION_CONFLICT,
      );
    if (status === 409 && step === "import" && code === "plan_changed")
      throw new HttpError(409, "The products, or the game backend, changed since this dry run. Nothing was written; run the dry run again.", codes.PLAN_CHANGED);
    if (status === 413 && step === "import") throw new HttpError(413, "The sheet is over 5 MB.", codes.TOO_LARGE);
    if (status === 422 && step !== "read" && step !== "import" && code === "content_invalid") {
      // The backend's reasons (plain English for staff), else its message.
      const reasons = error.errors.length ? error.errors : detail ? [detail] : undefined;
      throw new HttpError(
        422,
        reasons || step !== "edit" ? "The game backend refused this. Nothing was written." : "That image is not a published photo. Publish it on the Media desk first.",
        codes.CONTENT_INVALID,
        reasons,
      );
    }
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
    if (status >= 400 && status < 500) throw contract(status);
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
  if (!parsed.success) throw contract(parsed.error);
  return parsed.data;
}

const query = (ctx: Ctx, allowed: Record<string, RegExp>) =>
  allowedQuery(ctx, allowed, () => invalid("That request has a parameter this website does not accept."));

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

async function createCategory(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  const parsed = marketplaceCategoryCreateSchema.safeParse(await jsonBody(ctx));
  if (!parsed.success) throw invalid("Send a category name (1 to 80 characters) and, for a subcategory, its parent.");
  return respond(
    await viaBackend(marketplaceCategorySchema, "category", () => ctx.backend(ctx.principal.bearer).send("POST", `${base}/categories`, parsed.data)),
    201,
  );
}

async function renameCategory(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  const { id } = ctx.params;
  if (!marketplaceIdPattern.test(id)) throw new HttpError(404, "That category was not found.", codes.NOT_FOUND);
  const parsed = marketplaceCategoryRenameSchema.safeParse(await jsonBody(ctx));
  if (!parsed.success) throw invalid("Send the category's version and a name of 1 to 80 characters.");
  return respond(
    await viaBackend(marketplaceCategorySchema, "rename", () => ctx.backend(ctx.principal.bearer).send("PATCH", `${base}/categories/${id}`, parsed.data)),
  );
}

async function createProduct(ctx: Ctx) {
  gate(ctx);
  noQuery(ctx);
  const parsed = marketplaceProductCreateSchema.safeParse(await jsonBody(ctx));
  if (!parsed.success) throw invalid("Send the title, author, subcategory, description and Bookshop link.");
  const seen: { taken?: BackendError } = {};
  try {
    return respond(
      await viaBackend(marketplaceProductSchema, "create", () =>
        ctx
          .backend(ctx.principal.bearer)
          .send("POST", `${base}/products`, parsed.data)
          .catch((error: unknown) => {
            if (error instanceof BackendError && error.status === 409 && error.code === "already_exists") seen.taken = error;
            throw error;
          }),
      ),
      201,
    );
  } catch (error) {
    const taken = seen.taken;
    if (!taken) throw error;
    // API 0.60.0 sends `existingId` next to `error` (MarketplaceProductConflict); a 0.59.0 backend only names it in the message.
    const message = taken.detail || "That ISBN is already stored. Nothing was written.";
    const sent = (taken.body as { existingId?: unknown } | null)?.existingId;
    const existingId = typeof sent === "number" && Number.isSafeInteger(sent) && sent >= 1 ? sent : existingIdFrom(taken.detail);
    return respond({ error: message, code: codes.ALREADY_EXISTS, ...(existingId === null ? {} : { existingId }) }, 409);
  }
}

/** `?dryRun=true`, or an apply with `?confirm=<planHash>`; the body is the raw sheet. The backend checks the sheet. */
async function importSheet(ctx: Ctx) {
  gate(ctx);
  const q = query(ctx, { dryRun: /^(true|false)$/, confirm: planHashPattern });
  const dryRun = q.get("dryRun") === "true";
  if (dryRun === q.has("confirm")) throw invalid("Run a dry run, or apply with the dry run's plan.");
  const { bytes, fileName } = await readXlsxUpload(ctx, "the Bookshop sheet", codes);
  let answer: { status: number; body: unknown };
  try {
    answer = await ctx
      .backend(ctx.principal.bearer)
      .sendWithStatus("POST", `${base}/imports?${q}`, bytes, XLSX_MIME, { timeoutMs: 30000, fileName });
  } catch (error) {
    marketplaceFailure(error, "import");
  }
  const report = marketplaceImportReportSchema.safeParse(answer.body);
  if (!report.success || (answer.status !== 200 && answer.status !== 201)) throw contract(report.error ?? answer.status);
  // A dry run says so; an apply says whether it wrote. Anything else is off the contract.
  if (dryRun ? report.data.dryRun !== true : report.data.applied === undefined) throw contract();
  return respond(report.data, answer.status);
}

export const marketplaceRoutes = [
  route({ method: "GET", path: "admin/marketplace/categories", audience: "staff", run: categories }),
  route({ method: "GET", path: "admin/marketplace/products", audience: "staff", run: products }),
  route({ method: "POST", path: "admin/marketplace/categories", audience: "staff", mutation: true, run: createCategory }),
  route({ method: "PATCH", path: "admin/marketplace/categories/:id", audience: "staff", mutation: true, run: renameCategory }),
  route({ method: "POST", path: "admin/marketplace/products", audience: "staff", mutation: true, run: createProduct }),
  route({ method: "PATCH", path: "admin/marketplace/products/:id", audience: "staff", mutation: true, run: edit }),
  route({ method: "POST", path: "admin/marketplace/imports", audience: "staff", mutation: true, run: importSheet }),
];
