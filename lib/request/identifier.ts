/**
 * The Aircraft Identifier desk on the game backend (A3.2; content module `identifier`, Backend slice I3, API 0.27.0):
 * the client's 2026-09-28 sheet as content items. Staff edit a question's rank (never its answers), retire or restore it, and
 * link its photo. There is no preparation and no release for this module (the backend answers 404). Server side only:
 * the browser imports types from here, never these schemas. Backend answers drop unknown keys (a new backend field must not lock staff out); browser requests are strict. Relative imports only.
 */
import { z } from "zod";
import { codePoints, mediaIdPattern } from "./media.ts";
import { contentItemSchema, rankIds } from "./military.ts";

export const identifierModule = "identifier";

/** The backend's id rule for this module: `ai-a<N>`, optionally `-<k>` for the k-th question on the same photo. */
export const identifierIdPattern = /^ai-a([1-9]\d{0,5})(?:-(?:[2-9]|[1-9]\d{1,2}))?$/;

export const identifierErrorCodes = {
  IDENTIFIER_UNAVAILABLE: "IDENTIFIER_UNAVAILABLE",
  BACKEND_NOT_CONNECTED: "BACKEND_NOT_CONNECTED",
  ROLES_UNAVAILABLE: "ROLES_UNAVAILABLE",
  BACKEND_UNAVAILABLE: "BACKEND_UNAVAILABLE",
  BACKEND_CONTRACT: "BACKEND_CONTRACT",
  FORBIDDEN: "FORBIDDEN",
  SIGNED_OUT: "SIGNED_OUT",
  INVALID_REQUEST: "INVALID_REQUEST",
  NOT_FOUND: "NOT_FOUND",
  VERSION_CONFLICT: "VERSION_CONFLICT",
  BUSY: "BUSY",
  CONTENT_INVALID: "CONTENT_INVALID",
  CLIENT_ANSWER_NOT_EDITABLE: "CLIENT_ANSWER_NOT_EDITABLE",
  MEDIA_INVALID: "MEDIA_INVALID",
  TOO_LARGE: "TOO_LARGE",
  RATE_LIMITED: "RATE_LIMITED",
} as const;

const answer = z.string().refine((s) => codePoints(s) <= 500);
/**
 * The Identifier payload (API 0.67.0): `{ answer, wrong[3..5], sourceFile, family, bodyType, engineCount, category }`. The four
 * sheet columns are optional because items stored in the older `{ answer, wrong[3], sourceFile }` shape stay readable.
 */
export const identifierDataSchema = z.object({
  answer,
  wrong: z.array(answer).min(3).max(5),
  sourceFile: z.string().refine((s) => codePoints(s) <= 500),
  family: answer.optional(),
  bodyType: answer.optional(),
  engineCount: z.number().int().min(0).max(1000).nullable().optional(),
  category: answer.optional(),
});
export type IdentifierData = z.infer<typeof identifierDataSchema>;

/** openapi `ContentItem` for this module. */
export const identifierItemSchema = contentItemSchema(identifierDataSchema);
export type IdentifierItem = z.infer<typeof identifierItemSchema>;

export const identifierItemListSchema = z.object({ items: z.array(identifierItemSchema).max(2000) });

/** openapi `FieldDiff`. */
const fieldDiffSchema = z.object({ field: z.string().max(200), from: z.unknown(), to: z.unknown() });

/** openapi `ContentItemChange` for this module. */
export const identifierChangeSchema = z
  .object({ changed: z.boolean(), item: identifierItemSchema, diff: z.array(fieldDiffSchema).max(100) });

const version = z.number().int().min(1).max(2147483647);

/**
 * openapi `ContentItemEditRequest` without `data`: client answers change only through a sheet import (ruling 12-01 B4,
 * OI-10), so a body carrying `data` is refused here. Strict: this parses the browser's request.
 */
export const identifierEditRequestSchema = z.object({ version, rank: z.enum(rankIds).optional() }).strict();

/** openapi `ContentItemVersionRequest` (retire, restore). */
export const identifierVersionRequestSchema = z.object({ version }).strict();

/** openapi `ContentItemMediaRequest`: null unlinks. */
export const identifierMediaRequestSchema = z
  .object({ mediaId: z.string().regex(mediaIdPattern).nullable(), expectedVersion: version })
  .strict();
