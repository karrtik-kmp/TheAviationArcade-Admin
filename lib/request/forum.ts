/**
 * The Forum moderation desk on the game backend (API 0.53.0, `forum` tag, `/v1/admin/forum/*`). Backend answers are parsed
 * NON-strict (a new backend field is dropped, never a lock-out); a missing or mistyped field is a 502. Browser requests are
 * `.strict()`. The backend's text (comments, bodies, reasons, appeals) is only ever passed on as text. Server side only: the
 * browser imports `lib/forum-desk.ts`, never these schemas. Relative imports only.
 */
import { z } from "zod";
import {
  forumActionKinds,
  forumAppealStatuses,
  forumCommentStates,
  forumCursorPattern,
  forumBodyProblem,
  forumNameProblem,
  forumPageSize,
  forumReasonProblem,
  forumTitleProblem,
  forumReportReasons,
  forumReportStatuses,
  forumSlugPattern,
  forumTopicStatuses,
} from "../forum-desk.ts";

export const forumErrorCodes = {
  FORUM_UNAVAILABLE: "FORUM_UNAVAILABLE",
  BACKEND_NOT_CONNECTED: "BACKEND_NOT_CONNECTED",
  ROLES_UNAVAILABLE: "ROLES_UNAVAILABLE",
  BACKEND_UNAVAILABLE: "BACKEND_UNAVAILABLE",
  FORBIDDEN: "FORBIDDEN",
  SIGNED_OUT: "SIGNED_OUT",
  INVALID_REQUEST: "INVALID_REQUEST",
  NOT_FOUND: "NOT_FOUND",
  VERSION_CONFLICT: "VERSION_CONFLICT",
  FORUM_STATE_CONFLICT: "FORUM_STATE_CONFLICT",
  REASON_REQUIRED: "REASON_REQUIRED",
  REASON_INVALID: "REASON_INVALID",
  FORUM_TEXT_INVALID: "FORUM_TEXT_INVALID",
  END_DATE_REQUIRED: "END_DATE_REQUIRED",
  END_DATE_NOT_FUTURE: "END_DATE_NOT_FUTURE",
  CONTENT_INVALID: "CONTENT_INVALID",
  TOO_LARGE: "TOO_LARGE",
  RATE_LIMITED: "RATE_LIMITED",
} as const;

/** The largest request body: 20,000 code points of topic text at four bytes each, plus the JSON around it. */
export const FORUM_MAX_JSON_BYTES = 90000;

// ===== What the backend answers =====

const when = z.string().datetime({ offset: true });
const id = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const count = z.number().int().min(0);
const nullableWhen = when.nullable();
const nullableText = z.string().nullable();
const cursor = z.string().nullable();
const commentState = z.enum(forumCommentStates);
const slug = z.string().min(3).max(60).regex(forumSlugPattern);

export const forumAuthorSchema = z.object({ principal: z.string().min(1), callsign: nullableText });

export const forumCategorySchema = z.object({
  id,
  slug,
  name: z.string(),
  position: z.number().int(),
  topicCount: count,
  lastActivityAt: nullableWhen,
  createdAt: when,
  updatedAt: when,
});
export const forumCategoryListSchema = z.object({ categories: z.array(forumCategorySchema) });

export const forumTopicSchema = z.object({
  id,
  categoryId: id,
  categorySlug: slug,
  slug,
  title: z.string(),
  body: z.string(),
  status: z.enum(forumTopicStatuses),
  locked: z.boolean(),
  lockedAt: nullableWhen,
  lockedBy: nullableText,
  commentCount: count,
  lastActivityAt: when,
  createdBy: z.string(),
  createdAt: when,
  updatedAt: when,
});
export const forumTopicPageSchema = z.object({ topics: z.array(forumTopicSchema).max(50), nextCursor: cursor });

export const forumTopicRefSchema = z.object({
  id,
  slug,
  title: z.string(),
  status: z.enum(forumTopicStatuses),
  locked: z.boolean(),
  category: z.object({ id, slug, name: z.string() }),
});

export const forumSanctionSchema = z.object({
  id,
  memberId: z.string(),
  kind: z.enum(["suspension", "ban"]),
  reason: z.string(),
  startsAt: when,
  endsAt: nullableWhen,
  status: z.enum(["active", "expired", "lifted"]),
  issuedBy: z.string(),
  liftedAt: nullableWhen,
  liftedBy: nullableText,
  liftReason: nullableText,
});
/** `ForumSanction` (the member's view) inside a queue row's history. */
const memberSanctionSchema = z.object({
  id,
  kind: z.enum(["suspension", "ban"]),
  reason: z.string(),
  startsAt: when,
  endsAt: nullableWhen,
});

export const forumCommentSchema = z.object({
  id,
  topicId: id,
  state: commentState,
  body: z.string(),
  author: forumAuthorSchema,
  createdAt: when,
  visibleAt: nullableWhen,
  approvedBy: nullableText,
  approvedAt: nullableWhen,
  removedBy: nullableText,
  removedAt: nullableWhen,
  removalReason: nullableText,
  deletedAt: nullableWhen,
  likeCount: count,
});
export const forumCommentPageSchema = z.object({ items: z.array(forumCommentSchema).max(50), nextCursor: cursor });

export const forumSummarySchema = z.object({ pendingComments: count, openReports: count, openAppeals: count });

export const forumQueueRowSchema = z.object({
  id,
  topic: forumTopicRefSchema,
  author: forumAuthorSchema,
  body: z.string(),
  createdAt: when,
  memberHistory: z.object({ approvedComments: count, removedComments: count, activeSanction: memberSanctionSchema.nullable() }),
});
export const forumQueuePageSchema = z.object({ items: z.array(forumQueueRowSchema).max(50), nextCursor: cursor });

export const forumReportGroupSchema = z.object({
  status: z.enum(forumReportStatuses),
  comment: z.object({ id, state: commentState, body: z.string(), author: forumAuthorSchema, topic: forumTopicRefSchema }),
  reportCount: z.number().int().min(1),
  // Not the closed enum: Josh may add reasons, and one new value must not turn the queue into a 502.
  reasons: z.array(z.object({ reason: z.string().min(1).max(64), count: z.number().int().min(1) })),
  firstReportedAt: when,
});
export const forumReportGroupPageSchema = z.object({ items: z.array(forumReportGroupSchema).max(50), nextCursor: cursor });

export const forumReportSchema = z.object({
  id,
  reason: z.string().min(1).max(64),
  note: nullableText,
  status: z.enum(forumReportStatuses),
  reporter: forumAuthorSchema.nullable(),
  createdAt: when,
  decidedBy: nullableText,
  decidedAt: nullableWhen,
  decisionReason: nullableText,
});
export const forumReportListSchema = z.object({ items: z.array(forumReportSchema) });

export const forumAppealSchema = z.object({
  id,
  member: forumAuthorSchema,
  target: z.enum(["sanction", "removal"]),
  sanction: forumSanctionSchema.nullable(),
  comment: forumCommentSchema.nullable(),
  body: z.string(),
  erasedAt: nullableWhen,
  status: z.enum(forumAppealStatuses),
  createdAt: when,
  decidedBy: nullableText,
  decidedAt: nullableWhen,
  decisionReason: nullableText,
});
export const forumAppealPageSchema = z.object({ items: z.array(forumAppealSchema).max(50), nextCursor: cursor });

export const forumMemberSchema = z.object({
  principal: z.string().min(1),
  callsign: nullableText,
  standing: z.object({ status: z.enum(["ok", "suspended", "banned"]), sanction: forumSanctionSchema.nullable() }),
  sanctions: z.array(forumSanctionSchema),
  recentComments: z.array(forumCommentSchema).max(20),
  appeals: z.array(forumAppealSchema),
});

const nullableId = id.nullable();
export const forumActionSchema = z.object({
  id,
  actor: z.string(),
  // Looser than the contract's enum, as the Activity desk's action: a newer backend's new kind is shown, not refused.
  kind: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  reason: nullableText,
  memberId: nullableText,
  commentId: nullableId,
  topicId: nullableId,
  sanctionId: nullableId,
  appealId: nullableId,
  reportId: nullableId,
  detail: z.record(z.string(), z.unknown()),
  createdAt: when,
});
export const forumActionPageSchema = z.object({ items: z.array(forumActionSchema).max(50), nextCursor: cursor });

/** `GET /v1/public/forum/categories`, of which only the switch is read. */
export const forumParticipationSchema = z.object({ participationOpen: z.boolean() });

export type ForumTopic = z.infer<typeof forumTopicSchema>;
export type ForumComment = z.infer<typeof forumCommentSchema>;
export type ForumCategory = z.infer<typeof forumCategorySchema>;
export type ForumQueueRow = z.infer<typeof forumQueueRowSchema>;
export type ForumReportGroup = z.infer<typeof forumReportGroupSchema>;
export type ForumReport = z.infer<typeof forumReportSchema>;
export type ForumAppeal = z.infer<typeof forumAppealSchema>;
export type ForumMember = z.infer<typeof forumMemberSchema>;
export type ForumSanction = z.infer<typeof forumSanctionSchema>;
export type ForumAction = z.infer<typeof forumActionSchema>;
export type ForumSummary = z.infer<typeof forumSummarySchema>;

// ===== What the browser may send (strict) =====

/** Normalised to NFC before it is counted or sent; a problem is refused before any backend call. */
const nfc = (check: (value: string) => string) =>
  z
    .string()
    .transform((value) => value.normalize("NFC"))
    .superRefine((value, ctx) => {
      const problem = check(value);
      if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
    });
const reasonField = nfc((value) => forumReasonProblem(value)).transform((value) => value.trim());
const title = nfc(forumTitleProblem);
const body = nfc(forumBodyProblem);
const name = nfc(forumNameProblem);

export const forumReasonRequestSchema = z.object({ reason: reasonField }).strict();
export const forumSuspendRequestSchema = z.object({ endsAt: z.string().datetime({ offset: true }), reason: reasonField }).strict();
export const forumDecideRequestSchema = z.object({ decision: z.enum(["accept", "reject"]), reason: reasonField }).strict();
export const forumCategoryCreateSchema = z
  .object({ slug, name: name.transform((v) => v.trim()), position: z.number().int().min(0).max(10000).optional() })
  .strict();
export const forumCategoryEditSchema = z
  .object({ updatedAt: when, name: name.transform((v) => v.trim()).optional(), position: z.number().int().min(0).max(10000).optional() })
  .strict()
  .refine((v) => v.name !== undefined || v.position !== undefined);
export const forumTopicCreateSchema = z.object({ categoryId: id, slug, title, body }).strict();
export const forumTopicEditSchema = z
  .object({ updatedAt: when, title: title.optional(), body: body.optional() })
  .strict()
  .refine((v) => v.title !== undefined || v.body !== undefined);

// ===== Query strings =====

const digits = /^[1-9][0-9]{0,15}$/;
const positiveId = (value: string) => (digits.test(value) && Number.isSafeInteger(Number(value)) ? value : null);
const oneOf = (list: readonly string[]) => (value: string) => (list.includes(value) ? value : null);

/** A path id: a positive integer that is safe in JSON, or null. Never forms a backend path otherwise. */
export const forumPathId = positiveId;

export type QueryFilter = (value: string) => string | null;
export const forumFilters = {
  categoryId: positiveId as QueryFilter,
  topicId: positiveId as QueryFilter,
  commentId: positiveId as QueryFilter,
  topicStatus: oneOf(forumTopicStatuses),
  locked: oneOf(["true", "false"]),
  commentState: oneOf(forumCommentStates),
  reportStatus: oneOf(forumReportStatuses),
  reportReason: oneOf(forumReportReasons),
  appealStatus: oneOf(forumAppealStatuses),
  actionKind: oneOf(forumActionKinds),
} as const;

/**
 * The browser's list query → the backend's, or a refusal. Only `limit`, `cursor` and the keys of `filters` are accepted,
 * each once; a filter value is checked by its function (null refuses).
 */
export function parseForumQuery(
  params: URLSearchParams,
  filters: Record<string, QueryFilter>,
): { ok: true; query: URLSearchParams } | { ok: false; message: string } {
  const bad = (message: string) => ({ ok: false as const, message });
  const out = new URLSearchParams();
  for (const key of new Set(params.keys())) {
    if (key !== "limit" && key !== "cursor" && !(key in filters)) return bad("That request has a parameter this website does not accept.");
    if (params.getAll(key).length > 1) return bad("A parameter was repeated.");
  }
  const limit = params.get("limit");
  if (limit !== null) {
    if (!/^[0-9]{1,3}$/.test(limit) || Number(limit) < forumPageSize.min || Number(limit) > forumPageSize.max)
      return bad("The limit must be 1 to 50.");
    out.set("limit", String(Number(limit)));
  }
  const after = params.get("cursor");
  if (after !== null) {
    if (!forumCursorPattern.test(after)) return bad("That is not a valid cursor.");
    out.set("cursor", after);
  }
  for (const [key, check] of Object.entries(filters)) {
    const value = params.get(key);
    if (value === null) continue;
    const clean = check(value);
    if (clean === null) return bad(`That is not a valid ${key}.`);
    out.set(key, clean);
  }
  return { ok: true, query: out };
}
