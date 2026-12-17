/**
 * Backend media (openapi 0.19.0 `Media*` and `ImageRef` schemas). Server side only: the browser
 * imports types from here, never these schemas. A missing or mistyped field is refused; extra keys in
 * a backend answer are dropped (a new backend field must not lock staff out). Browser requests are
 * strict. Relative imports only, so this loads under plain `node --test`.
 */
import { z } from "zod";
import { normaliseDescription } from "../media-form.ts";

/** openapi `MediaId`: `med-<n>`, no leading zero, at most 15 digits. */
export const mediaIdPattern = /^med-[1-9][0-9]{0,14}$/;
export const mediaStates = ["unverified", "published", "withdrawn"] as const;
export const mediaContentTypes = ["image/jpeg", "image/png"] as const;
/**
 * Rights statements. The Admin sends only the two v1 ones (its upload and `PUT .../rights` stay v1; photographers
 * accept the v2 agreement on the website). It reads v2 (the client's agreement of 2026-12-01, API 0.29.0) and the
 * import's marker, which is read-only.
 */
export const mediaUploadStatements = ["v1_own", "v1_authorised"] as const;
export const mediaV2Statement = "v2_agreement_2026-12-01";
export const mediaRightsStatements = ["v1_own", "v1_authorised", mediaV2Statement, "d1_private_review"] as const;
export type MediaUploadStatement = (typeof mediaUploadStatements)[number];
/** openapi parameter `MediaRightsStatementHeader` (`X-Rights-Statement`). */
export const mediaRightsStatementPattern = /^v1_(own|authorised)$/;
/** openapi parameter `MediaIdempotencyKey`. */
export const mediaIdempotencyKeyPattern = /^[A-Za-z0-9_-]{1,128}$/;

export type MediaState = (typeof mediaStates)[number];
export type MediaContentType = (typeof mediaContentTypes)[number];

/** The website's own error codes for media routes (see MEDIA_PLAN "Error codes"). */
export const mediaErrorCodes = {
  INVALID_REQUEST: "INVALID_REQUEST",
  SIGNED_OUT: "SIGNED_OUT",
  NOT_FOUND: "NOT_FOUND",
  NOTHING_TO_PUBLISH: "NOTHING_TO_PUBLISH",
  VERSION_CONFLICT: "VERSION_CONFLICT",
  TOO_LARGE: "TOO_LARGE",
  UNSUPPORTED_TYPE: "UNSUPPORTED_TYPE",
  MEDIA_INVALID: "MEDIA_INVALID",
  IDEMPOTENCY_KEY_REUSED: "IDEMPOTENCY_KEY_REUSED",
  LICENCE_INCOMPLETE: "LICENCE_INCOMPLETE",
  BACKEND_CONTRACT: "BACKEND_CONTRACT",
  RATE_LIMITED: "RATE_LIMITED",
  STORAGE_UNAVAILABLE: "STORAGE_UNAVAILABLE",
  BACKEND_UNAVAILABLE: "BACKEND_UNAVAILABLE",
  MEDIA_UNAVAILABLE: "MEDIA_UNAVAILABLE",
  BACKEND_NOT_CONNECTED: "BACKEND_NOT_CONNECTED",
  ROLES_UNAVAILABLE: "ROLES_UNAVAILABLE",
  PHOTOGRAPHER_REQUIRED: "PHOTOGRAPHER_REQUIRED",
  FORBIDDEN: "FORBIDDEN",
  CREDIT_POLICY_STAFF_ONLY: "CREDIT_POLICY_STAFF_ONLY",
  SUBMISSIONS_CLOSED: "SUBMISSIONS_CLOSED",
  RIGHTS_ALREADY_STATED: "RIGHTS_ALREADY_STATED",
  // 0.30.0: the photo was declined, so its non-admin owner can't change it. An admin is never refused this.
  MEDIA_DECLINED: "MEDIA_DECLINED",
  // 0.32.0: 20 photos already waiting for review; retrying won't help until some are reviewed.
  SUBMISSION_LIMIT: "SUBMISSION_LIMIT",
  // NFR-07 option B: the owner's account was deleted; reloading won't help.
  MEDIA_ACCOUNT_DELETED: "MEDIA_ACCOUNT_DELETED",
} as const;
export type MediaErrorCode = (typeof mediaErrorCodes)[keyof typeof mediaErrorCodes];

const mediaId = z.string().regex(mediaIdPattern);
const mediaState = z.enum(mediaStates);
const contentType = z.enum(mediaContentTypes);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const dimension = z.number().int().min(1).max(4096);
const positive = z.number().int().min(1);
const isoDate = z.string().datetime({ offset: true });
/** Code points, as the contract counts them (not UTF-16 units). */
export const codePoints = (value: string) => [...value].length;
const httpUrl = z.string().refine((s) => codePoints(s) <= 2048).refine((s) => /^https?:\/\//.test(s));
const name200 = z.string().refine((s) => codePoints(s) >= 1 && codePoints(s) <= 200);

/** openapi `MediaLicence`: the licence of one file version. */
export const mediaLicenceSchema = z
  .object({
    credit: name200.nullable(),
    licenceName: name200.nullable(),
    licenceUrl: httpUrl.nullable(),
    sourceUrl: httpUrl.nullable(),
    attributionText: z.string().refine((s) => codePoints(s) <= 1000).nullable(),
    creditRequired: z.boolean(),
  });
export type MediaLicence = z.infer<typeof mediaLicenceSchema>;

/** openapi `MediaLicenceUpdate`: a partial edit, at least one key; `null` clears (not `creditRequired`). */
export const mediaLicenceUpdateSchema = z
  .object({
    credit: name200.nullable(),
    licenceName: name200.nullable(),
    licenceUrl: httpUrl.nullable(),
    sourceUrl: httpUrl.nullable(),
    attributionText: z.string().refine((s) => codePoints(s) <= 1000).nullable(),
    creditRequired: z.boolean(),
  })
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length >= 1, { message: "licence needs at least one key" });
export type MediaLicenceUpdate = z.infer<typeof mediaLicenceUpdateSchema>;

/** openapi `MediaRights`. `statedBy` is present for admin callers only. */
export const mediaRightsSchema = z
  .object({
    statement: z.enum(mediaRightsStatements),
    statedAt: isoDate,
    statedBy: z.string().min(1).max(256).optional(),
  });
export type MediaRights = z.infer<typeof mediaRightsSchema>;

/** openapi `MediaVersion`. */
export const mediaVersionSchema = z
  .object({
    version: positive,
    sha256,
    contentType,
    byteSize: z.number().int().min(1).max(5242880),
    width: dimension,
    height: dimension,
    licence: mediaLicenceSchema,
    description: z
      .string()
      .refine((text) => codePoints(text) >= 1 && codePoints(text) <= 2000)
      .nullable(),
    // 0.29.0: staff-only photo title, on the version like the description.
    title: z
      .string()
      .refine((text) => codePoints(text) >= 1 && codePoints(text) <= 200)
      .nullable(),
    rights: mediaRightsSchema.nullable(),
    publishedAt: isoDate.nullable(),
    createdAt: isoDate,
  });
export type MediaVersion = z.infer<typeof mediaVersionSchema>;

/**
 * openapi `MediaItem.submission` (0.29.0): the photographer's private data, one record per item (not per version), for
 * the owner and admins only. Fields become null once erased. A non-owner admin may only remove them.
 */
const aircraftText = z.string().refine((text) => codePoints(text) >= 1 && codePoints(text) <= 100);
export const mediaSubmissionSchema = z
  .object({
    fullName: z
      .string()
      .refine((text) => codePoints(text) >= 1 && codePoints(text) <= 200)
      .nullable(),
    instagramHandle: z.string().regex(/^[A-Za-z0-9._]{1,30}$/).nullable(),
    instagramDisplayConsent: z.boolean(),
    // 0.41.0. Hosted dev still answers 0.40.0 without these, so a missing key reads as null.
    airport: z.string().regex(/^[A-Z]{3,4}$/).nullable().default(null),
    publicName: z
      .string()
      .refine((text) => codePoints(text) >= 1 && codePoints(text) <= 100)
      .nullable()
      .default(null),
    publicLink: httpUrl.nullable().default(null),
    // 0.58.0 (T47): the photographer's aircraft text. A backend older than 0.58.0 omits them, so a missing key reads as null.
    manufacturer: aircraftText.nullable().default(null),
    model: aircraftText.nullable().default(null),
    variant: aircraftText.nullable().default(null),
  });
export type MediaSubmission = z.infer<typeof mediaSubmissionSchema>;

/** openapi `MediaReview` (0.30.0) values for `decision`, and `GET media?review=` (which adds `none`). */
export const mediaReviewDecisions = ["changes_requested", "declined"] as const;
export type MediaReviewDecision = (typeof mediaReviewDecisions)[number];
export const mediaReviewFilters = ["none", ...mediaReviewDecisions] as const;
export const REVIEW_REASON_MAX = 500;

/**
 * openapi `MediaReview` (0.30.0): the current review decision on an item, one per item. The reason is written for the
 * photographer, who sees it word for word; `decidedBy` is present for admin callers only.
 */
export const mediaReviewSchema = z
  .object({
    decision: z.enum(mediaReviewDecisions),
    reason: z.string().refine((text) => codePoints(text) >= 1 && codePoints(text) <= REVIEW_REASON_MAX),
    version: positive,
    decidedAt: isoDate,
    decidedBy: z.string().min(1).max(256).optional(),
  });
export type MediaReview = z.infer<typeof mediaReviewSchema>;

/** openapi `MediaItem`. `owner` (and `review.decidedBy`) are present only for admin callers. */
export const mediaItemSchema = z
  .object({
    id: mediaId,
    state: mediaState,
    revision: positive,
    draftVersion: positive,
    publishedVersion: positive.nullable(),
    draft: mediaVersionSchema,
    submission: mediaSubmissionSchema.nullable(),
    review: mediaReviewSchema.nullable(),
    owner: z.string().min(1).max(256).optional(),
    createdAt: isoDate,
    updatedAt: isoDate,
  });
export type MediaItem = z.infer<typeof mediaItemSchema>;

const imageRefBase = {
  mediaId,
  version: positive,
  sha256,
  contentType,
  width: dimension,
  height: dimension,
  licence: mediaLicenceSchema,
};
const httpsUrl = z
  .string()
  .url()
  .refine((value) => {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  }, "https only");

/** openapi `ImageRef`: a signed https link with its expiry, or both null with `reason: cdn_not_configured`. */
export const imageRefSchema = z.union([
  z.object({ ...imageRefBase, url: httpsUrl, expiresAt: isoDate, reason: z.null() }),
  z
    .object({ ...imageRefBase, url: z.null(), expiresAt: z.null(), reason: z.literal("cdn_not_configured") }),
]);
export type ImageRef = z.infer<typeof imageRefSchema>;

/** openapi `MediaDetail`. */
export const mediaDetailSchema = z
  .object({ item: mediaItemSchema, versions: z.array(mediaVersionSchema), preview: imageRefSchema });
export type MediaDetail = z.infer<typeof mediaDetailSchema>;

/** openapi `MediaList`. */
export const mediaListSchema = z.object({ items: z.array(mediaItemSchema), nextCursor: z.string().nullable() });
export type MediaList = z.infer<typeof mediaListSchema>;

/** openapi `MediaImages`. */
export const mediaImagesSchema = z.object({ images: z.array(imageRefSchema).max(50) });
export type MediaImages = z.infer<typeof mediaImagesSchema>;

const fence = z.number().int().min(1).max(2147483647);
/** openapi `MediaRevisionRequest` (publish, withdraw). */
export const mediaRevisionRequestSchema = z.object({ revision: fence }).strict();
export type MediaRevisionRequest = z.infer<typeof mediaRevisionRequestSchema>;

/** openapi `MediaRightsRequest` (`PUT media/:id/rights`). */
export const mediaRightsRequestSchema = z
  .object({ revision: fence, statement: z.enum(mediaUploadStatements) })
  .strict();
export type MediaRightsRequest = z.infer<typeof mediaRightsRequestSchema>;

// Everything but a newline (CRLF is folded to LF first): no tab, no other control character, even at the ends.
// eslint-disable-next-line no-control-regex
const disallowedInDescription = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/;
// The description as the backend stores it (CRLF becomes LF, then trimmed). One copy, kept in the zod-free
// browser module so the screens and the server cannot drift; media-form only imports types from here.
export { normaliseDescription };
/**
 * openapi `MediaEditRequest.description` (a string, or null to clear): at most 2000 code points as
 * typed, CRLF becomes LF, then trimmed to 1..2000 code points. Newlines are the only control
 * character allowed; a leading or trailing tab is refused too (checked before trimming).
 */
export const mediaDescriptionSchema = z
  .string()
  .refine((raw) => codePoints(raw) <= 2000 && !disallowedInDescription.test(raw.replace(/\r\n/g, "\n")))
  .transform(normaliseDescription)
  .pipe(z.string().refine((text) => codePoints(text) >= 1 && codePoints(text) <= 2000));

// A lone surrogate: with the `u` flag a pair is one code point, so only an unpaired half matches.
const loneSurrogate = /[\uD800-\uDFFF]/u;
/**
 * openapi `MediaReviewRequest` (0.30.0), a union on `decision`. The reason follows the backend's rules: CRLF becomes LF,
 * a newline is the only control character, no lone surrogates, then trimmed to 1..500 code points.
 */
export const mediaReviewReasonSchema = z
  .string()
  .refine((raw) => !disallowedInDescription.test(raw.replace(/\r\n/g, "\n")) && !loneSurrogate.test(raw))
  .transform(normaliseDescription)
  .pipe(z.string().refine((text) => codePoints(text) >= 1 && codePoints(text) <= REVIEW_REASON_MAX));
export const mediaReviewRequestSchema = z.union([
  z.object({ revision: fence, decision: z.enum(mediaReviewDecisions), reason: mediaReviewReasonSchema }).strict(),
  z.object({ revision: fence, decision: z.null() }).strict(),
]);
export type MediaReviewRequest = z.infer<typeof mediaReviewRequestSchema>;

/** The object shape of `MediaEditRequest` (exported for the contract test). */
export const mediaEditRequestObject = z
  .object({
    revision: fence,
    licence: mediaLicenceUpdateSchema.optional(),
    description: mediaDescriptionSchema.nullable().optional(),
    // 0.29.0. The backend trims and checks these and decides who may change what (a non-owner admin may only remove).
    // Lengths in code points, as the contract counts them, on the text as sent (the backend trims, then checks again).
    title: z.string().refine((text) => codePoints(text) <= 200).nullable().optional(),
    fullName: z.string().refine((text) => codePoints(text) <= 200).nullable().optional(),
    // The contract gives the handle no length: it is trimmed and a leading "@" dropped before its pattern. 200 is this
    // website's defensive bound, as for the other strings.
    instagram: z.object({ handle: z.string().max(200).nullable(), displayConsent: z.boolean() }).strict().optional(),
    note: z.string().refine((s) => codePoints(s) >= 1 && codePoints(s) <= 500).optional(),
    // 0.41.0. `airport` is trimmed and upper-cased by the backend. Staff only ever clear the public link: setting it is
    // the owner's, so the Admin accepts `null` alone.
    airport: z.string().regex(/^\s*[A-Za-z]{3,4}\s*$/).nullable().optional(),
    publicLink: z.null().optional(),
  })
  .strict();
/** openapi `MediaEditRequest`: at least one of `licence`, `description`, `title`, `fullName`, `instagram`, `airport` and `publicLink`. */
export const mediaEditRequestSchema = mediaEditRequestObject.refine(
  (body) =>
    body.licence !== undefined ||
    body.description !== undefined ||
    body.title !== undefined ||
    body.fullName !== undefined ||
    body.instagram !== undefined ||
    body.airport !== undefined ||
    body.publicLink !== undefined,
  { message: "a change is required" },
);
export type MediaEditRequest = z.infer<typeof mediaEditRequestSchema>;
