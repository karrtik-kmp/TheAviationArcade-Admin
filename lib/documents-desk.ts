/**
 * The Game documents desk's browser rules: a draft's pending changes as plain-English lines. Zod-free, so the desk can
 * import it; the schemas stay server-side in `lib/request/documents.ts`. Relative imports only.
 */
export type DocumentChangeKind = string;
/** openapi `ContentChange`, as parsed by `documentChangeSchema`. */
export type DocumentChange = {
  kind: DocumentChangeKind;
  key: string;
  field?: string;
  from?: unknown;
  to?: unknown;
  removedClientTags?: string[];
  acknowledgedRemoval?: true;
};

const show = (value: unknown): string => {
  if (typeof value === "string") return `"${value.length > 120 ? `${value.slice(0, 117)}...` : value}"`;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null || value === undefined) return "nothing";
  return "a new value";
};
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

/** One plain-English line per change. Text only; unknown shapes fall back to a generic line. */
export function documentChange(change: DocumentChange): string {
  const { kind, key, field, from, to } = change;
  switch (kind) {
    case "award":
      if (field === "hidden") return `Award ${key}: ${to === true ? "hidden from players" : "shown to players"}.`;
      return `Award ${key}: ${field ?? "a field"} changed from ${show(from)} to ${show(to)}.`;
    case "card-added":
      return `Card added: ${key}.`;
    case "card-removed":
      return `Card removed: ${key}. Players who already hold it keep it in their Logbooks.`;
    case "card-renamed":
      return `Card ${key} renamed from ${show(from)} to ${show(to)}.`;
    case "card-items":
      return Array.isArray(from) && Array.isArray(to)
        ? `Card ${key}: its Military items changed, from ${from.length} to ${to.length}.`
        : `Card ${key}: its Military items changed.`;
    case "tags": {
      const before = strings(from);
      const after = strings(to);
      const added = after.filter((tag) => !before.includes(tag));
      const removed = before.filter((tag) => !after.includes(tag));
      const parts = [added.length ? `added ${added.join(", ")}` : "", removed.length ? `removed ${removed.join(", ")}` : ""].filter(Boolean);
      const client = change.removedClientTags?.length ? ` Removes client-supplied tags: ${change.removedClientTags.join(", ")}.` : "";
      return `Tags on ${key}: ${parts.length ? parts.join("; ") : "changed"}.${client}`;
    }
    default:
      return `Change (${kind}) on ${key}.`;
  }
}

/** The draft's pending changes as lines; says so when the backend listed fewer than `changeCount`. */
export function documentChanges(changes: DocumentChange[], changeCount = changes.length): string[] {
  const lines = changes.map(documentChange);
  if (changeCount > changes.length) lines.push(`And ${changeCount - changes.length} more changes that are not listed here.`);
  return lines;
}

/** Whether a publish would remove a Card, which needs the explicit acknowledgement. */
export const hasCardRemoval = (changes: DocumentChange[]) => changes.some((change) => change.kind === "card-removed");
