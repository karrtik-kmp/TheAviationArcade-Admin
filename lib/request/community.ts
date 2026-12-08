/**
 * The Aviation Community on the game backend (API 0.45.0, `contracts/openapi.yaml`): the site document `aviation-community`
 * (format `aviation-community.v1`), edited through the staff document routes like the FAQ. Server side only: the browser
 * imports types from `lib/community-desk.ts`, never these schemas. Relative imports only.
 */
import { z } from "zod";
import {
  communityCategories,
  communityIdPattern,
  communityLimits,
  communityTextError,
  communityUrlError,
} from "../community-desk.ts";
import { codePoints } from "./media.ts";

export const communityErrorCodes = {
  COMMUNITY_UNAVAILABLE: "COMMUNITY_UNAVAILABLE",
  BACKEND_NOT_CONNECTED: "BACKEND_NOT_CONNECTED",
  ROLES_UNAVAILABLE: "ROLES_UNAVAILABLE",
  BACKEND_UNAVAILABLE: "BACKEND_UNAVAILABLE",
  FORBIDDEN: "FORBIDDEN",
  SIGNED_OUT: "SIGNED_OUT",
  INVALID_REQUEST: "INVALID_REQUEST",
  NOT_FOUND: "NOT_FOUND",
  VERSION_CONFLICT: "VERSION_CONFLICT",
  NOTHING_TO_PUBLISH: "NOTHING_TO_PUBLISH",
  CONTENT_INVALID: "CONTENT_INVALID",
  TOO_LARGE: "TOO_LARGE",
  RATE_LIMITED: "RATE_LIMITED",
} as const;

/** openapi `AviationCommunityImportRequest`: this route alone takes up to 3 MB of JSON. */
export const COMMUNITY_IMPORT_MAX_BYTES = 3 * 1024 * 1024;

const communityId = z.string().regex(communityIdPattern);
const stored = (max: number) => z.string().refine((text) => codePoints(text) >= 1 && codePoints(text) <= max);
const revision = z.number().int().min(0).max(2000000000);
const category = z.enum(communityCategories.map((c) => c.id) as [string, ...string[]]);

/** openapi `AviationCommunityEntry` / `Link` / `Document`, as the backend returns them (already normalised). */
export const communityLinkSchema = z.object({
  label: stored(communityLimits.label),
  url: z.string().max(communityLimits.url).regex(/^https:\/\//),
});
export const communityEntrySchema = z.object({
  id: communityId,
  category,
  name: stored(communityLimits.name),
  description: stored(communityLimits.description),
  links: z.array(communityLinkSchema).max(communityLimits.links),
  featured: z.boolean(),
});
const entries = z.array(communityEntrySchema).max(communityLimits.entries);
export const communityDocumentSchema = z.object({
  format: z.literal("aviation-community.v1"),
  version: z.number().int().min(0),
  entries,
});

const draftFields = {
  name: z.literal("aviation-community"),
  publishedVersion: z.number().int().min(1).nullable(),
  draftVersion: revision,
  changed: z.boolean(),
  // The working overlay and the change list are passed over: the desk builds its view from `body` (contract note).
  edits: z.record(z.unknown()),
  changeCount: z.number().int().min(0),
  changes: z.array(z.unknown()).max(200),
};
/** openapi `ContentDraftDetail` for `aviation-community`: `body` is the document a publish would write. */
export const communityDraftDetailSchema = z.object({ ...draftFields, body: communityDocumentSchema });
/** openapi `ContentDraft` (the PATCH, discard and import answer). */
export const communityDraftSchema = z.object(draftFields);
/** openapi `ContentPublishResult`. */
export const communityPublishResultSchema = z.object({
  name: z.literal("aviation-community"),
  version: z.number().int().min(1),
  previousVersion: z.number().int().min(1).nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  byteSize: z.number().int().min(1),
  draftVersion: z.number().int().min(1),
  changeCount: z.number().int().min(0),
  manifestVersion: z.string(),
});
/** openapi `AviationCommunityExport`: the published directory as one file, for the live Admin's import. */
export const communityExportSchema = z.object({
  kind: z.literal("aviation-community-export"),
  format: z.literal("aviation-community.v1"),
  sourceHost: z.string(),
  sourceVersion: z.number().int().min(1),
  publishedAt: z.string().datetime({ offset: true }),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  entries,
});

/** Text as typed: the shared rule (lib/community-desk.ts), which the backend applies again. */
const typed = (field: "name" | "description" | "label") =>
  z
    .string()
    .max(communityLimits[field] * 4 + 64)
    .refine((text) => communityTextError(text, field) === undefined);
const typedLink = z
  .object({ label: typed("label"), url: z.string().max(communityLimits.url * 4).refine((url) => communityUrlError(url) === undefined) })
  .strict();

/** openapi `AviationCommunityOperation`: one edit step, strict. */
export const communityOperationSchema = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("upsertEntry"),
      id: communityId,
      category,
      name: typed("name"),
      description: typed("description"),
      links: z.array(typedLink).max(communityLimits.links),
      featured: z.boolean(),
    })
    .strict(),
  z.object({ op: z.literal("removeEntry"), id: communityId }).strict(),
  z.object({ op: z.literal("moveEntry"), id: communityId, position: z.number().int().min(0).max(communityLimits.entries - 1) }).strict(),
]);
/** openapi `AviationCommunityEditRequest`. The desk sends one operation per action; the contract allows up to 25. */
export const communityEditRequestSchema = z
  .object({ draftVersion: revision, operations: z.array(communityOperationSchema).min(1).max(25) })
  .strict();
export const communityDiscardRequestSchema = z.object({ draftVersion: revision }).strict();
/** openapi `ContentPublishRequest`, without the Card acknowledgement (not a field of this document). */
export const communityPublishRequestSchema = z
  .object({ draftVersion: revision, note: z.string().refine((s) => codePoints(s) >= 1 && codePoints(s) <= 300).optional() })
  .strict();
/** openapi `AviationCommunityImportRequest`. The file is passed on as read; the backend checks every field and its digest. */
export const communityImportRequestSchema = z.object({ draftVersion: revision, file: z.record(z.unknown()) }).strict();

/** What the Admin's routes answer: the draft a publish would write and what is live now. */
export type CommunityDeskState = {
  draft: { entries: z.infer<typeof communityEntrySchema>[] };
  draftVersion: number;
  publishedVersion: number | null;
  changed: boolean;
  live: { entries: z.infer<typeof communityEntrySchema>[] } | null;
  liveVersion: number | null;
  livePublishedAt: string | null;
};
