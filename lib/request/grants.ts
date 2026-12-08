/**
 * Staff grants (openapi 0.43.0, AD-USR-02/05, OI-25): a rank (credits Status Points up to its threshold) or a First Class Pass
 * until a date, each with a required reason. Append-only: no revoke, no Idempotency-Key, a replay is 409. Browser requests are
 * strict; backend answers drop unknown keys. Relative imports only, so `node --test` loads it.
 */
import { z } from "zod";
import { codePoints } from "./media.ts";

/** Backend codes (409/422/404) are passed on as they are, lower case; the rest are the website's usual codes. */
export const grantErrorCodes = {
  rank_not_higher: "rank_not_higher",
  pass_not_extended: "pass_not_extended",
  grant_target_guest: "grant_target_guest",
  player_not_found: "player_not_found",
  reason_required: "reason_required",
  reason_invalid: "reason_invalid",
  end_date_required: "end_date_required",
  end_date_not_future: "end_date_not_future",
  GRANTS_UNAVAILABLE: "GRANTS_UNAVAILABLE",
  BACKEND_NOT_CONNECTED: "BACKEND_NOT_CONNECTED",
  ROLES_UNAVAILABLE: "ROLES_UNAVAILABLE",
  BACKEND_UNAVAILABLE: "BACKEND_UNAVAILABLE",
  FORBIDDEN: "FORBIDDEN",
  SIGNED_OUT: "SIGNED_OUT",
  INVALID_REQUEST: "INVALID_REQUEST",
  RATE_LIMITED: "RATE_LIMITED",
} as const;

/** Plain messages by backend code. */
export const grantMessages = {
  rank_not_higher: "This player is already at or above that rank. Nothing was granted.",
  pass_not_extended: "The end date must be later than the Pass this player already holds. Nothing was granted.",
  grant_target_guest: "A guest can't hold a Pass. Granting a rank is fine.",
  player_not_found: "No player with that id (or the account was deleted). Nothing was granted.",
  reason_required: "Give a reason.",
  reason_invalid: "The reason is too long. Use 500 characters or fewer.",
  end_date_required: "Choose an end date.",
  end_date_not_future: "The end date must be in the future.",
} as const;

export const grantRanks = ["first-officer", "captain", "check-airman", "chief-pilot"] as const;
export const REASON_MAX = 500;

/** Reason is trimmed; its length is checked by the route (422 like the backend), not here. */
const reason = z.string().trim();

export const rankGrantRequestSchema = z.object({ rank: z.enum(grantRanks), reason }).strict();
export const passGrantRequestSchema = z.object({ endsAt: z.string().datetime({ offset: true }), reason }).strict();
export type RankGrantRequest = z.infer<typeof rankGrantRequestSchema>;
export type PassGrantRequest = z.infer<typeof passGrantRequestSchema>;

/** The first reason problem, as the backend's code, or null. */
export function reasonProblem(value: string): "reason_required" | "reason_invalid" | null {
  const n = codePoints(value);
  return n < 1 ? "reason_required" : n > REASON_MAX ? "reason_invalid" : null;
}

const when = z.string().datetime({ offset: true });
const id = z.number().int().min(1);
const version = z.number().int().min(1);

/** openapi `RankGrantResult`. */
export const rankGrantResultSchema = z.object({
  grantId: id,
  principal: z.string().min(1),
  fromRank: z.enum(["trainee", ...grantRanks]),
  toRank: z.enum(["trainee", ...grantRanks]),
  statusPointsGranted: z.number().int().min(1),
  statusPoints: z.number().int().min(0),
  version,
  createdAt: when,
});
export type RankGrantResult = z.infer<typeof rankGrantResultSchema>;

/** openapi `PassGrantResult`. */
export const passGrantResultSchema = z.object({
  grantId: id,
  principal: z.string().min(1),
  firstClassUntil: when.nullable(),
  previousUntil: when.nullable(),
  version,
  createdAt: when,
});
export type PassGrantResult = z.infer<typeof passGrantResultSchema>;
