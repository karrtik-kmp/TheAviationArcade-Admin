/**
 * The Aircraft Identifier desk's browser rules (A3.2): the client's 2026-09-28 sheet as backend content items. Answers
 * are read-only on the desk (ruling 12-01 B4), so there are no payload pre-checks here. No zod.
 */
import type { IdentifierData, IdentifierItem } from "./request/identifier.ts";

export type { IdentifierData, IdentifierItem };

/** The photo a question is about: `ai-a11` and `ai-a11-2` are two questions on photo 11. */
export function photoNumber(id: string): string {
  return /^ai-a(\d+)/.exec(id)?.[1] ?? id;
}

/** The other questions on the same client photo (the pairs ai-a11/ai-a11-2 and ai-a18/ai-a18-2 in the delivery). */
export function photoPartners(items: IdentifierItem[], id: string): IdentifierItem[] {
  const number = photoNumber(id);
  return items.filter((item) => item.id !== id && photoNumber(item.id) === number);
}

/** Questions on DIFFERENT client photos that link the same backend photo: almost certainly a wrong link. */
export function misusedPhotos(items: IdentifierItem[]): Map<string, string[]> {
  const byMedia = new Map<string, IdentifierItem[]>();
  for (const item of items)
    if (item.mediaId && item.status !== "retired") byMedia.set(item.mediaId, [...(byMedia.get(item.mediaId) ?? []), item]);
  const out = new Map<string, string[]>();
  for (const [mediaId, users] of byMedia)
    if (new Set(users.map((item) => photoNumber(item.id))).size > 1) out.set(mediaId, users.map((item) => item.id));
  return out;
}

/** Natural id order, as the backend lists them (`ai-a2` before `ai-a10`, `ai-a11` before `ai-a11-2`). */
export function compareIdentifierIds(a: string, b: string) {
  return a.localeCompare(b, "en", { numeric: true });
}
