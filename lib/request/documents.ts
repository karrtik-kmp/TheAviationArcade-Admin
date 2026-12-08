/**
 * Game documents contract (openapi 0.40.0, `/v1/admin/content/documents`): the drafts of `field-awards`, `clipper-cards` and
 * `aircraft-tags`, discard, publish and the Field Awards sheet import. The `faq` document shares the backend routes but has its own
 * desk and is refused here. Backend answers drop unknown keys (so `edits` and `body` never reach the browser); browser
 * requests are strict. The readable change list is in the zod-free `lib/documents-desk.ts`. Relative imports only, so `node --test` loads it.
 */
import { z } from "zod";
import { codePoints } from "./media.ts";

export const documentNames = ["field-awards", "clipper-cards", "aircraft-tags"] as const;
export type DocumentName = (typeof documentNames)[number];
export const isDocumentName = (value: string): value is DocumentName => (documentNames as readonly string[]).includes(value);

export const documentErrorCodes = {
  DOCUMENTS_UNAVAILABLE: "DOCUMENTS_UNAVAILABLE",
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
  NOTHING_TO_PUBLISH: "NOTHING_TO_PUBLISH",
  IMPORT_INVALID: "IMPORT_INVALID",
  PLAN_CHANGED: "PLAN_CHANGED",
  CONFIRM_REQUIRED: "CONFIRM_REQUIRED",
  CONTENT_INVALID: "CONTENT_INVALID",
  TOO_LARGE: "TOO_LARGE",
  BUSY: "BUSY",
  RATE_LIMITED: "RATE_LIMITED",
} as const;

const version = z.number().int().min(0).max(2000000000);
const count = z.number().int().min(0);

const changeKinds = [
  "award",
  "card-added",
  "card-removed",
  "card-renamed",
  "card-items",
  "tags",
  "category-added",
  "category-renamed",
  "category-moved",
  "category-removed",
  "entry-added",
  "entry-edited",
  "entry-moved",
  "entry-removed",
] as const;

/** openapi `ContentChange`. */
export const documentChangeSchema = z.object({
  kind: z.enum(changeKinds),
  key: z.string(),
  field: z.string().optional(),
  from: z.unknown().optional(),
  to: z.unknown().optional(),
  removedClientTags: z.array(z.string()).optional(),
  acknowledgedRemoval: z.literal(true).optional(),
});
export type DocumentChange = z.infer<typeof documentChangeSchema>;

const nameSchema = z.enum(documentNames);
/** openapi `ContentDraft` (and `ContentDraftDetail` without `body`): `edits` and `body` are dropped. */
export const documentDraftSchema = z.object({
  name: nameSchema,
  publishedVersion: z.number().int().min(1).nullable(),
  draftVersion: version,
  changed: z.boolean(),
  changeCount: count,
  changes: z.array(documentChangeSchema).max(200),
});
export type DocumentDraft = z.infer<typeof documentDraftSchema>;
export const documentListSchema = z.object({ documents: z.array(documentDraftSchema).max(3) });
export type DocumentList = z.infer<typeof documentListSchema>;

/** openapi `ContentPublishResult`. */
export const documentPublishResultSchema = z.object({
  name: nameSchema,
  version: z.number().int().min(1),
  previousVersion: z.number().int().min(1).nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  byteSize: z.number().int().min(1),
  draftVersion: z.number().int().min(1),
  changeCount: count,
  manifestVersion: z.string(),
});

/** `ContentDraftVersion`. */
export const documentDiscardRequestSchema = z.object({ draftVersion: version }).strict();
/** `ContentPublishRequest`: the note is 1 to 300 characters. */
export const documentPublishRequestSchema = z
  .object({ draftVersion: version, note: z.string().refine((s) => codePoints(s) >= 1 && codePoints(s) <= 300).optional(), acknowledgeCardRemoval: z.literal(true).optional() })
  .strict();

const issue = z.object({
  row: z.number().int().min(0),
  id: z.string().optional(),
  level: z.enum(["error", "conflict", "warning"]),
  message: z.string(),
});
export type ImportIssue = z.infer<typeof issue>;
/** The `report` of a 422 `import_invalid`. */
export const importReportSchema = z.array(issue);

const planHash = z.string().regex(/^[0-9a-f]{64}$/);
const cell = z.union([z.string(), z.number().int()]);
/** openapi `FieldAwardsImportDryRun` / `FieldAwardsImportApplied`: a dry run says `dryRun`, an apply says `applied`. */
export const fieldAwardsImportSchema = z.object({
  dryRun: z.literal(true).optional(),
  applied: z.boolean().optional(),
  publishedVersion: z.number().int().min(1).nullable(),
  draftVersion: version,
  counts: z.object({ rows: count, awardsChanged: count, awardsUnchanged: count, fieldChanges: count }),
  planHash,
  requiresConfirm: z.boolean(),
  awards: z.array(
    z.object({
      id: z.string(),
      changes: z.array(z.object({ field: z.enum(["title", "criteria", "target", "thresholdCell"]), from: cell, to: cell })).min(1),
      targetNeedsRuling: z.literal(true).optional(),
    }),
  ),
  warnings: z.array(issue),
  file: z.object({ fileName: z.string(), sha256: planHash, byteSize: z.number().int().min(1) }).optional(),
});
export type FieldAwardsImport = z.infer<typeof fieldAwardsImportSchema>;
