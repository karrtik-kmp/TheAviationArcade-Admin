/**
 * Bulk photo linking (wave 12-18): match a folder of the client's image files to a photo module's content items by the
 * item's `sourceFile`, as the client wrote it. A file matches when its name equals `sourceFile` exactly, or equals
 * `sourceFile` plus an image extension (the sheets give names without one). Nothing is renamed, trimmed or case-folded:
 * a misspelt client file name stays unmatched. Relative imports only.
 */

/**
 * The modules whose items carry `{ sourceFile }` and take a photo through `PUT .../items/{id}/media`. Military is left out:
 * a prepared Military item takes only a published photo (API 0.24.0), and every upload here starts as a draft.
 * shortcut: a file that several items share (Identifier's `ai-a11` and `ai-a11-2`) counts as ambiguous and links nothing;
 * upload it once and link each item when Identifier gets this panel.
 */
export const photoModules = ["identifier", "airport-spotter", "runway-identifier"] as const;
export type PhotoModule = (typeof photoModules)[number];
export const isPhotoModule = (value: string): value is PhotoModule => (photoModules as readonly string[]).includes(value);

const imageExtension = /\.(jpe?g|png)$/i;
export const isImageName = (name: string) => imageExtension.test(name);

export type LinkableItem = { id: string; version: number; mediaId: string | null; data: { sourceFile: string } };

export type PhotoLinkPlan<F, I> = {
  /** Unlinked items with exactly one matching file. */
  toLink: { file: F; item: I }[];
  /** Items that already have a photo: never touched, whatever the folder holds. */
  alreadyLinked: I[];
  /** Image files no item names. */
  unmatchedFiles: F[];
  /** Image files that name more than one item, or share their item with another file: nothing is linked for them. */
  ambiguousFiles: F[];
  /** Unlinked items with no single matching file. */
  unmatchedItems: I[];
  /** Files that are not JPEG or PNG by name (a folder's spreadsheets, system files); not listed. */
  ignored: number;
};

export function planPhotoLinks<F extends { name: string }, I extends LinkableItem>(files: readonly F[], items: readonly I[]): PhotoLinkPlan<F, I> {
  const bySource = new Map<string, I[]>();
  for (const item of items) {
    const key = item.data.sourceFile;
    if (key) bySource.set(key, [...(bySource.get(key) ?? []), item]);
  }
  const claims = new Map<I, F[]>();
  const unmatchedFiles: F[] = [];
  const ambiguousFiles: F[] = [];
  let ignored = 0;
  for (const file of files) {
    if (!isImageName(file.name)) {
      ignored += 1;
      continue;
    }
    const bare = file.name.replace(imageExtension, "");
    const candidates = [...new Set([...(bySource.get(file.name) ?? []), ...(bySource.get(bare) ?? [])])];
    if (candidates.length === 0) unmatchedFiles.push(file);
    else if (candidates.length > 1) ambiguousFiles.push(file);
    else claims.set(candidates[0], [...(claims.get(candidates[0]) ?? []), file]);
  }
  const toLink: { file: F; item: I }[] = [];
  const alreadyLinked: I[] = [];
  const unmatchedItems: I[] = [];
  for (const item of items) {
    const found = claims.get(item) ?? [];
    if (found.length > 1) ambiguousFiles.push(...found);
    if (item.mediaId !== null) alreadyLinked.push(item);
    else if (found.length === 1) toLink.push({ file: found[0], item });
    else unmatchedItems.push(item);
  }
  return { toLink, alreadyLinked, unmatchedFiles, ambiguousFiles, unmatchedItems, ignored };
}

/** What one link step's reply means for the run. `wait`: retry the same request after `Retry-After`; nothing was written. */
export type StepOutcome = "ok" | "stale" | "wait" | "blocked" | "failed";

export function linkOutcome(status: number, code: string): StepOutcome {
  if (status === 200) return "ok";
  if (status === 401 || code === "SIGNED_OUT" || code === "ACCOUNT_CHANGED" || (status === 403 && code !== "FORBIDDEN")) return "blocked";
  if (status === 409 && code === "VERSION_CONFLICT") return "stale";
  if (status === 429 || code === "RATE_LIMITED" || code === "BUSY") return "wait";
  return "failed";
}

/** Seconds to wait before a retry: the server's `Retry-After`, at least 1 and at most 60. */
export function retryDelay(retryAfter: string | null | undefined): number {
  const seconds = retryAfter && /^\d{1,6}$/.test(retryAfter.trim()) ? Number(retryAfter.trim()) : 5;
  return Math.min(60, Math.max(1, seconds));
}
