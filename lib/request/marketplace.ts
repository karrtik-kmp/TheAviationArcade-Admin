/**
 * Marketplace contract (openapi 0.38.0, tag `marketplace`): the staff import of the client's Bookshop sheet, the category
 * tree with counts, the product list, and the one staff edit (publish, feature, override image). Titles, authors, links and
 * descriptions are the client's and change only by a re-import, so no request here carries them. All product text is
 * plain: render it as text, never HTML. Backend answers drop unknown keys (a new backend field must not lock staff out); browser requests are strict. Relative imports only, so `node --test` loads it.
 */
import { z } from "zod";
import { codePoints, mediaIdPattern } from "./media.ts";

/** openapi `/v1/admin/marketplace/products/{id}` and `categoryId`: a positive integer as digits. */
export const marketplaceIdPattern = /^[1-9][0-9]{0,14}$/;
/** openapi import `confirm`: a dry run's `planHash`. */
export const planHashPattern = /^[0-9a-f]{64}$/;
/** The backend's own upload limit for the sheet. */
export const MARKETPLACE_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const marketplaceErrorCodes = {
  MARKETPLACE_UNAVAILABLE: "MARKETPLACE_UNAVAILABLE",
  BACKEND_NOT_CONNECTED: "BACKEND_NOT_CONNECTED",
  ROLES_UNAVAILABLE: "ROLES_UNAVAILABLE",
  BACKEND_UNAVAILABLE: "BACKEND_UNAVAILABLE",
  BACKEND_CONTRACT: "BACKEND_CONTRACT",
  FORBIDDEN: "FORBIDDEN",
  SIGNED_OUT: "SIGNED_OUT",
  INVALID_REQUEST: "INVALID_REQUEST",
  UNSUPPORTED_TYPE: "UNSUPPORTED_TYPE",
  NOT_FOUND: "NOT_FOUND",
  VERSION_CONFLICT: "VERSION_CONFLICT",
  PLAN_CHANGED: "PLAN_CHANGED",
  CONFIRM_REQUIRED: "CONFIRM_REQUIRED",
  CONTENT_INVALID: "CONTENT_INVALID",
  TOO_LARGE: "TOO_LARGE",
  RATE_LIMITED: "RATE_LIMITED",
  /** 404 on a route API 0.59.0 only plans (create or rename a category, add a product): the backend predates 0.60.0. */
  MARKETPLACE_EDIT_UNAVAILABLE: "MARKETPLACE_EDIT_UNAVAILABLE",
  ALREADY_EXISTS: "ALREADY_EXISTS",
} as const;

export { slugify } from "../marketplace-desk.ts";

const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const count = z.number().int().min(0);
const isbn = z.string().regex(/^[0-9]{13}$/);
const mediaId = z.string().regex(mediaIdPattern);

// `version` is planned (API 0.59.0, built 0.60.0): optional, so an older dev backend still loads.
const subcategorySchema = z
  .object({ id: z.number().int().min(1), slug: z.string(), name: z.string(), published: count, total: count, version: z.number().int().min(1).optional() });
/** openapi `MarketplaceAdminCategories`, in display order. */
export const marketplaceCategoriesSchema = z
  .object({ categories: z.array(subcategorySchema.extend({ subcategories: z.array(subcategorySchema) })) });
export type MarketplaceCategories = z.infer<typeof marketplaceCategoriesSchema>;

const categoryRef = z.object({ slug, name: z.string() });

/** openapi `MarketplaceAdminProduct`: `MarketplaceProduct` plus the staff fields. */
export const marketplaceProductSchema = z
  .object({
    id: z.number().int().min(1),
    slug,
    title: z.string().refine((s) => codePoints(s) >= 1 && codePoints(s) <= 300),
    author: z.string().refine((s) => codePoints(s) >= 1 && codePoints(s) <= 300),
    category: categoryRef,
    subcategory: categoryRef,
    retailer: z.literal("bookshop"),
    affiliateUrl: z.string().regex(/^https:\/\//),
    isbn: isbn.nullable(),
    bookshop: z.object({ affiliateId: z.string().regex(/^[0-9]{1,10}$/), isbn }).nullable(),
    description: z.string().refine((s) => codePoints(s) >= 1 && codePoints(s) <= 10000),
    imageMediaId: mediaId.nullable(),
    featured: z.boolean(),
    imageLive: z.boolean(),
    published: z.boolean(),
    version: z.number().int().min(1),
    linkByStaff: z.boolean().optional(),
    sourceRow: z.number().int().min(1).nullable(),
    createdAt: z.string().datetime({ offset: true }),
    updatedAt: z.string().datetime({ offset: true }),
  });
export type MarketplaceProduct = z.infer<typeof marketplaceProductSchema>;

export const marketplaceProductListSchema = z
  .object({ products: z.array(marketplaceProductSchema).max(100), page: z.number().int().min(1), pageSize: z.number().int().min(1), total: count });
export type MarketplaceProductList = z.infer<typeof marketplaceProductListSchema>;

const trimmed = (min: number, max: number) =>
  z.string().transform((s) => s.trim()).refine((s) => codePoints(s) >= min && codePoints(s) <= max);
const categoryName = trimmed(1, 80);
const positiveId = z.number().int().min(1);

/** The PATCH body: the version read and at least one change. `affiliateUrl` is planned (0.59.0): the same ISBN only. */
export const marketplaceEditSchema = z
  .object({
    version: z.number().int().min(1),
    published: z.boolean().optional(),
    featured: z.boolean().optional(),
    imageMediaId: mediaId.nullable().optional(),
    affiliateUrl: trimmed(1, 2048).optional(),
  })
  .strict()
  .refine((v) => v.published !== undefined || v.featured !== undefined || v.imageMediaId !== undefined || v.affiliateUrl !== undefined);
export type MarketplaceEdit = z.infer<typeof marketplaceEditSchema>;

/** Planned (0.59.0) `POST /v1/admin/marketplace/categories`; the slug comes from the name and is permanent. */
export const marketplaceCategoryCreateSchema = z.object({ name: categoryName, parentId: positiveId.nullable().optional() }).strict();
/** Planned (0.59.0) `PATCH /v1/admin/marketplace/categories/{id}`. */
export const marketplaceCategoryRenameSchema = z.object({ version: positiveId, name: categoryName }).strict();
/** Planned (0.59.0) `POST /v1/admin/marketplace/products`: the import's limits. */
export const marketplaceProductCreateSchema = z
  .object({ title: trimmed(1, 300), author: trimmed(1, 300), subcategoryId: positiveId, description: trimmed(1, 10000), affiliateUrl: trimmed(1, 2048) })
  .strict();

/** What the answer of a category create or rename holds (openapi `MarketplaceCategory`). */
export const marketplaceCategorySchema = z
  .object({ id: positiveId, parentId: positiveId.nullable(), slug, name: z.string(), version: positiveId });

const row = z.number().int().min(1);
/** openapi `MarketplaceImportReport`. */
export const marketplaceImportReportSchema = z
  .object({
    dryRun: z.literal(true).optional(),
    applied: z.boolean().optional(),
    planHash: z.string().regex(planHashPattern),
    counts: z.object({ rows: count, added: count, changed: count, unchanged: count, rejected: count, notInSheet: count }),
    affiliateIds: z.array(z.string().regex(/^[0-9]{1,10}$/)),
    categoriesAdded: z.array(z.object({ category: z.string(), subcategory: z.string() })),
    added: z.array(z.object({ row, isbn, title: z.string() })),
    changed: z
      .array(
        z
          .object({ row, isbn, title: z.string(), fields: z.array(z.enum(["title", "author", "category", "affiliateUrl", "description"])) }),
      ),
    rejected: z.array(z.object({ row, message: z.string() })),
    // Planned (0.59.0), optional until the 0.60.0 build.
    categoryNamesKept: z.array(z.object({ category: z.string(), subcategory: z.string().nullable(), stored: z.string(), sheet: z.string() })).optional(),
    categoryNameClashes: z.array(z.object({ category: z.string(), subcategory: z.string().nullable(), existingSlug: z.string() })).optional(),
    staffOverwrites: z
      .array(
        z.object({
          row,
          isbn,
          title: z.string(),
          fields: z.array(z.enum(["title", "author", "category", "affiliateUrl", "description"])),
          reasons: z.array(z.enum(["staff_created", "staff_link"])).min(1),
        }),
      )
      .optional(),
  });
export type MarketplaceImportReport = z.infer<typeof marketplaceImportReportSchema>;
