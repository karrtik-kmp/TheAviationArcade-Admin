/**
 * The Forum desk's rules and wording, with no React and no zod (API 0.53.0, `contracts/openapi.yaml`, `forum` tag): limits,
 * text checks, labels and the messages for the backend's conflict reasons. Used by the browser and, through
 * `lib/request/forum.ts`, by the server routes. Relative imports only, so `node --test` loads it.
 */

/** All counted in code points after Unicode NFC, as the backend counts them. */
export const forumLimits = {
  reason: { min: 1, max: 500 },
  title: { min: 3, max: 120 },
  body: { min: 1, max: 20000 },
  categoryName: { min: 1, max: 80 },
  slug: { min: 3, max: 60 },
} as const;

export const forumSlugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** openapi `ForumCursor`: opaque, passed back exactly as issued. */
export const forumCursorPattern = /^[A-Za-z0-9_-]{1,512}$/;
export const forumPageSize = { min: 1, max: 50 } as const;

export const forumReportReasons = ["spam", "abuse", "off_topic", "inappropriate", "other"] as const;
/**
 * PROVISIONAL (user ruling U-4, 2026-12-10): the report reasons are our wording, not client copy. Josh may rename or add
 * to them; these labels change with his answer. Unknown values from a newer backend are shown as given.
 */
export const forumReportReasonLabel: Record<(typeof forumReportReasons)[number], string> = {
  spam: "Spam",
  abuse: "Abuse",
  off_topic: "Off topic",
  inappropriate: "Inappropriate",
  other: "Other",
};
export const reportReasonText = (reason: string) => (forumReportReasonLabel as Record<string, string>)[reason] ?? reason;

export const forumCommentStates = ["pending", "visible", "removed", "deleted"] as const;
export const forumTopicStatuses = ["published", "hidden"] as const;
export const forumReportStatuses = ["open", "dismissed", "actioned"] as const;
export const forumAppealStatuses = ["open", "accepted", "rejected"] as const;
export const forumActionKinds = [
  "category_create",
  "category_edit",
  "topic_create",
  "topic_edit",
  "topic_hide",
  "topic_unhide",
  "topic_lock",
  "topic_unlock",
  "comment_approve",
  "comment_remove",
  "comment_restore",
  "report_dismiss",
  "sanction_suspend",
  "sanction_ban",
  "sanction_lift",
  "appeal_accept",
  "appeal_reject",
] as const;

/** "topic_hide" as "Topic hide": the log shows the kind in words; an unknown kind is shown the same way. */
export const forumActionText = (kind: string) => {
  const words = kind.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** openapi `ForumStateConflictReason`, the closed list that comes with 409 `forum_state_conflict`. */
export const forumStateReasons = [
  "not_pending",
  "not_visible",
  "not_removed",
  "already_decided",
  "own_comment",
  "already_appealed",
  "not_appealable",
  "sanction_exists",
  "not_active",
  "removed_cannot_delete",
] as const;
export const forumStateReasonText: Record<(typeof forumStateReasons)[number], string> = {
  not_pending: "Another admin or the author already decided this comment.",
  not_visible: "That comment is not visible any more, so this does not apply. Reload the list.",
  not_removed: "That comment is not removed, so there is nothing to restore. Reload the list.",
  already_decided: "Another admin already decided this. Reload the list.",
  own_comment: "That does not apply to a member's own comment.",
  already_appealed: "That has already been appealed. There is one appeal per target.",
  not_appealable: "That cannot be appealed.",
  sanction_exists: "This member already has a running suspension. Lift it first, or ban instead.",
  not_active: "That sanction is no longer active (it ended or was lifted). Reload the member.",
  removed_cannot_delete: "A comment an admin removed cannot be deleted by its author.",
};
export const forumStateConflictText = (reason: unknown) =>
  typeof reason === "string" && reason in forumStateReasonText
    ? forumStateReasonText[reason as keyof typeof forumStateReasonText]
    : "That is not in a state this action works from. Reload and look again.";

/** openapi `ForumTextRule` (422 `forum_text_invalid`, `extra.rule`). */
export function forumTextRuleText(rule: unknown, max: unknown): string {
  const limit = typeof max === "number" && Number.isInteger(max) && max > 0 ? max : null;
  switch (rule) {
    case "empty":
      return "That text is empty.";
    case "too_long":
      return limit ? `That text is too long. The limit is ${limit.toLocaleString("en-US")} characters.` : "That text is too long.";
    case "bad_characters":
      return "That text has characters the forum does not accept (for example control characters).";
    case "invalid_unicode":
      return "That text is not valid Unicode.";
    default:
      return "The game backend refused that text.";
  }
}

/** Length in code points after NFC, as the backend counts it (not UTF-16 units). */
export const nfcLength = (text: string) => [...text.normalize("NFC")].length;

type Range = { readonly min: number; readonly max: number };

/** Why a text field cannot be sent, or "" when it can. `trim` for the moderation reason, which the backend trims. */
export function forumTextProblem(value: string, range: Range, name: string, trim = false): string {
  const n = nfcLength(trim ? value.trim() : value);
  if (n < range.min) return range.min <= 1 ? `Enter the ${name}.` : `The ${name} needs at least ${range.min} characters.`;
  if (n > range.max) return `The ${name} is ${(n - range.max).toLocaleString("en-US")} characters too long (limit ${range.max.toLocaleString("en-US")}).`;
  return "";
}
export const forumReasonProblem = (reason: string) => forumTextProblem(reason, forumLimits.reason, "reason", true);
export const forumTitleProblem = (title: string) => forumTextProblem(title, forumLimits.title, "title");
export const forumBodyProblem = (body: string) => forumTextProblem(body, forumLimits.body, "text");
export const forumNameProblem = (name: string) => forumTextProblem(name.trim(), forumLimits.categoryName, "name");
export function forumSlugProblem(slug: string): string {
  if (slug.length < forumLimits.slug.min || slug.length > forumLimits.slug.max || !forumSlugPattern.test(slug))
    return "The slug is 3 to 60 lower-case letters and digits, with single hyphens between words. It cannot be changed later.";
  return "";
}

/** What every reason field says: the member reads it, and it outlives their account. */
export const forumReasonWarning =
  "The member sees this reason word for word, and it is kept after they delete their account. Do not write internal notes here.";

/** Text for display: paragraphs from blank lines only. Render each as plain text; never as HTML, Markdown or links. */
export function forumParagraphs(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** The list endpoints' query for the browser's request: only keys with a value, so a blank filter is never sent. */
export function forumQuery(values: Record<string, string | number | boolean | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== null && value !== undefined && value !== "") params.set(key, String(value));
  const text = params.toString();
  return text ? `?${text}` : "";
}
