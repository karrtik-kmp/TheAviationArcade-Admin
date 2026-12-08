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
} as const;

const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const count = z.number().int().min(0);
const isbn = z.string().regex(/^[0-9]{13}$/);
const mediaId = z.string().regex(mediaIdPattern);

const subcategorySchema = z
  .object({ id: z.number().int().min(1), slug: z.string(), name: z.string(), published: count, total: count });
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
    sourceRow: z.number().int().min(1).nullable(),
    createdAt: z.string().datetime({ offset: true }),
    updatedAt: z.string().datetime({ offset: true }),
  });
export type MarketplaceProduct = z.infer<typeof marketplaceProductSchema>;

export const marketplaceProductListSchema = z
  .object({ products: z.array(marketplaceProductSchema).max(100), page: z.number().int().min(1), pageSize: z.number().int().min(1), total: count });
export type MarketplaceProductList = z.infer<typeof marketplaceProductListSchema>;

/** The PATCH body: the version read and at least one change. */
export const marketplaceEditSchema = z
  .object({ version: z.number().int().min(1), published: z.boolean().optional(), featured: z.boolean().optional(), imageMediaId: mediaId.nullable().optional() })
  .strict()
  .refine((v) => v.published !== undefined || v.featured !== undefined || v.imageMediaId !== undefined);
export type MarketplaceEdit = z.infer<typeof marketplaceEditSchema>;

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
  });
export type MarketplaceImportReport = z.infer<typeof marketplaceImportReportSchema>;
