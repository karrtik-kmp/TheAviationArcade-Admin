/** Pure helpers for the staff grant forms on the Store desk's player view (Backend API 0.43.0). */
import { readFailureText, type Reply } from "./store-view.ts";

export const grantReasonMax = 500;

/** Length in code points, as the backend counts it. */
export function reasonLength(text: string): number {
  return [...text.trim()].length;
}

/** Why the reason can't be sent, or "" when it can. */
export function reasonProblem(text: string): string {
  const n = reasonLength(text);
  if (n === 0) return "Give a reason. It is kept with the grant.";
  if (n > grantReasonMax) return `The reason is ${n - grantReasonMax} characters too long (limit ${grantReasonMax}).`;
  return "";
}

/** A "YYYY-MM-DD" date input value as the end of that day in UTC ("…T23:59:59Z"), or null when it isn't a real date. */
export function passEndsAt(date: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}T23:59:59Z`;
}

/** A grant is not idempotent: when the connection or the backend failed, the write may or may not have happened. */
export const grantUnknownText = "The result is unknown. Check Activity before trying again.";

export function grantFailureText(reply: Reply, fallback: string): string {
  return reply.status === 0 || reply.status === 502 || reply.status === 503 ? grantUnknownText : readFailureText(reply, fallback);
}
