/**
 * Player view (openapi 0.47.0): find players by Callsign prefix or principal, and read one player's Clipper Cards and
 * Field Awards. Read only, admins only. Backend answers drop unknown keys. Relative imports only, so `node --test` loads it.
 */
import { z } from "zod";
import { parsePlayerRef } from "./store.ts";

const when = z.string().datetime({ offset: true });

/** openapi `AdminPlayerRow`. */
export const adminPlayerRowSchema = z.object({
  principal: z.string().min(1),
  callsign: z.string().nullable(),
  anonymous: z.boolean(),
  createdAt: when,
});
export const adminPlayerPageSchema = z.object({
  players: z.array(adminPlayerRowSchema).max(100),
  nextCursor: z.string().nullable(),
});
export type AdminPlayerRow = z.infer<typeof adminPlayerRowSchema>;
export type AdminPlayerPage = z.infer<typeof adminPlayerPageSchema>;

/** openapi `ClipperCardRecord` and `FieldAwardBoard`. */
export const clipperCardSchema = z.object({
  key: z.string(),
  module: z.string(),
  firstCollectedAt: when,
  timesIdentified: z.number().int().min(1),
  everPerfect: z.boolean(),
});
export const fieldAwardProgressSchema = z.object({
  id: z.string(),
  current: z.number().int().min(0),
  target: z.number().int().min(1),
  earned: z.boolean(),
  earnedAt: when.nullable(),
});
export const fieldAwardBoardSchema = z.object({
  catalogVersion: z.number().int().min(1),
  earned: z.number().int().min(0),
  total: z.number().int().min(1),
  awards: z.array(fieldAwardProgressSchema),
});
export const adminPlayerAwardsSchema = z.object({
  principal: z.string().min(1),
  callsign: z.string().nullable(),
  anonymous: z.boolean(),
  logbookVersion: z.number().int().min(1),
  clipperCards: z.array(clipperCardSchema),
  fieldAwards: fieldAwardBoardSchema,
});
export type AdminPlayerAwards = z.infer<typeof adminPlayerAwardsSchema>;

const callsignPrefix = /^[A-Za-z0-9]{3,16}$/;
// shortcut: a bare uid is told from a Callsign prefix by length (Firebase uids are 28 characters), so a 17+ character
// alphanumeric is a uid; shorter uids (other providers' ids) must be given as a full principal.
const bareUid = /^[A-Za-z0-9]{17,128}$/;
const cursorPattern = /^[A-Za-z0-9_-]{1,100}$/;

export type PlayersQuery =
  | { ok: true; q: string; cursor?: string; limit?: string }
  | { ok: false; message: string };

/** The browser's search query → what the backend is sent, or a refusal (no backend call). */
export function parsePlayersQuery(params: URLSearchParams, project: string): PlayersQuery {
  const bad = (message: string): PlayersQuery => ({ ok: false, message });
  for (const key of new Set(params.keys())) {
    if (!["q", "cursor", "limit"].includes(key)) return bad("That request has a parameter this website does not accept.");
    if (params.getAll(key).length > 1) return bad("A parameter was repeated.");
  }
  const raw = (params.get("q") ?? "").trim();
  let q: string;
  if (raw.includes(":") || bareUid.test(raw)) {
    const ref = parsePlayerRef(raw, project);
    if (!ref.ok) return bad(ref.reason === "other_project" ? "That id belongs to another Firebase project." : "That is not a valid player id.");
    q = ref.principal;
  } else if (callsignPrefix.test(raw)) q = raw;
  else return bad("Enter 3 to 16 letters or digits of a Callsign, or a player id.");
  const out: { ok: true; q: string; cursor?: string; limit?: string } = { ok: true, q };
  const cursor = params.get("cursor");
  if (cursor !== null) {
    if (!cursorPattern.test(cursor)) return bad("That is not a valid cursor.");
    out.cursor = cursor;
  }
  const limit = params.get("limit");
  if (limit !== null) {
    if (!/^[0-9]{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > 100) return bad("The limit must be 1 to 100.");
    out.limit = String(Number(limit));
  }
  return out;
}
