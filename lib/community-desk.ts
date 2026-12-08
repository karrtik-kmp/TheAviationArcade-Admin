/**
 * The Aviation Community desk's rules, with no React (API 0.45.0: `AviationCommunityDocument`, `...Operation`). The
 * directory is a website document the Backend stores as a draft and publishes, like the FAQ. Every change is one
 * operation. The server schemas in `lib/request/community.ts` use the text rule from here. No zod: the browser imports this.
 * Entries come from the client (Josh Q17); nothing is invented here.
 */
import { textRuleError, type FaqResult } from "./faq-desk.ts";

export const communityCategories = [
  { id: "plane-spotting", label: "Plane Spotting" },
  { id: "simulators", label: "Simulators" },
  { id: "mobile-games", label: "Mobile Games" },
  { id: "travel-forums", label: "Travel Forums" },
  { id: "aviation-events", label: "Aviation Events" },
  { id: "travel-sites", label: "Travel Sites" },
  { id: "airplane-information", label: "Airplane Information" },
] as const;
export type CommunityCategoryId = (typeof communityCategories)[number]["id"];
export const communityCategoryLabel = (id: string) => communityCategories.find((c) => c.id === id)?.label ?? id;

export type CommunityLink = { label: string; url: string };
export type CommunityEntry = {
  id: string;
  category: CommunityCategoryId;
  name: string;
  description: string;
  links: CommunityLink[];
  featured: boolean;
};
export type CommunityDoc = { entries: CommunityEntry[] };

export const communityLimits = { name: 120, description: 1000, label: 60, url: 500, links: 5, entries: 200 } as const;
export const communityIdPattern = /^[a-z0-9-]{1,64}$/;

/** openapi `AviationCommunityOperation`. `position` is the 0-based index in the whole resulting list. */
export type CommunityOp =
  | ({ op: "upsertEntry" } & CommunityEntry)
  | { op: "removeEntry"; id: string }
  | { op: "moveEntry"; id: string; position: number };

export const emptyCommunity = (): CommunityDoc => ({ entries: [] });

export function communityTextError(raw: string, field: "name" | "description" | "label"): string | undefined {
  const label = field === "name" ? "The name" : field === "description" ? "The description" : "The link label";
  return textRuleError(raw, label, communityLimits[field], field === "description");
}

/** The link address's problem, or undefined: https only, at most 500 characters. The backend checks and normalises it again. */
export function communityUrlError(raw: string): string | undefined {
  const url = raw.trim();
  if (!url) return "The link address is required.";
  if (url.length > communityLimits.url) return `The link address is ${url.length} characters; the limit is ${communityLimits.url}.`;
  try {
    if (new URL(url).protocol !== "https:") return "The link address must start with https://.";
  } catch {
    return "The link address isn't a valid web address.";
  }
  // `new URL` lowercases the scheme and drops tabs and newlines; the contract's `^https://` pattern does neither.
  if (/\s/.test(url)) return "The link address can't contain spaces or line breaks.";
  return /^https:\/\//.test(url) ? undefined : "The link address must start with https:// (lowercase).";
}

/** A new id from the name: lowercase letters, digits and hyphens, unique among `taken`. */
export function newCommunityId(text: string, taken: Iterable<string>) {
  const used = new Set(taken);
  const base =
    text
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 56)
      .replace(/-+$/g, "") || "entry";
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

export const canAddCommunityEntry = (doc: CommunityDoc) => doc.entries.length < communityLimits.entries;

const clean = (text: string) => text.replace(/\r\n?/g, "\n").trim();

/** The document after one operation, as the Backend applies it. Unknown ids leave it unchanged. */
export function applyCommunityOp(doc: CommunityDoc, op: CommunityOp): CommunityDoc {
  const i = doc.entries.findIndex((entry) => entry.id === op.id);
  switch (op.op) {
    case "upsertEntry": {
      const entry: CommunityEntry = {
        id: op.id,
        category: op.category,
        featured: op.featured,
        name: clean(op.name),
        description: clean(op.description),
        links: op.links.map((link) => ({ label: clean(link.label), url: link.url.trim() })),
      };
      return { entries: i < 0 ? [...doc.entries, entry] : doc.entries.map((old, n) => (n === i ? entry : old)) };
    }
    case "removeEntry":
      return i < 0 ? doc : { entries: doc.entries.filter((entry) => entry.id !== op.id) };
    case "moveEntry": {
      if (i < 0) return doc;
      const next = [...doc.entries];
      const [entry] = next.splice(i, 1);
      next.splice(Math.max(0, Math.min(op.position, next.length)), 0, entry);
      return { entries: next };
    }
  }
}

/**
 * What publishing `draft` would change against `live`, one line each, for the Publish and import dialogs. Compared by
 * id, so an edit is one line and removing an entry doesn't "reorder" the rest.
 */
export function communityChanges(live: CommunityDoc | null, draft: CommunityDoc): string[] {
  const before = live ?? emptyCommunity();
  const old = new Map(before.entries.map((entry) => [entry.id, entry]));
  const now = new Set(draft.entries.map((entry) => entry.id));
  const lines: string[] = [];
  for (const entry of draft.entries) {
    const was = old.get(entry.id);
    if (!was) lines.push(`New entry "${entry.name}".`);
    else {
      if (was.featured !== entry.featured) lines.push(`"${entry.name}" is ${entry.featured ? "now featured" : "no longer featured"}.`);
      const fields = (e: CommunityEntry) => JSON.stringify([e.category, e.name, e.description, e.links.map((l) => [l.label, l.url])]);
      if (fields(was) !== fields(entry)) lines.push(`Entry changed: "${entry.name}".`);
    }
  }
  for (const entry of before.entries) if (!now.has(entry.id)) lines.push(`Entry removed: "${entry.name}".`);
  const keptOld = before.entries.filter((entry) => now.has(entry.id)).map((entry) => entry.id);
  const keptNew = draft.entries.filter((entry) => old.has(entry.id)).map((entry) => entry.id);
  if (keptOld.some((id, n) => keptNew[n] !== id)) lines.push("Entries reordered.");
  return lines;
}

/** The draft and what is live, as one load or write answers. */
export type CommunityState = {
  draft: CommunityDoc;
  /** The draft's version: every write sends it and a stale one is 409. */
  draftVersion: number;
  live: CommunityDoc | null;
  liveVersion: number | null;
  livePublishedAt: string | null;
};

/** Where the desk reads and writes (the Admin's own routes). Every method resolves, never rejects. */
export type CommunitySource = {
  load(): Promise<FaqResult<CommunityState>>;
  change(op: CommunityOp, base: number): Promise<FaqResult<CommunityState>>;
  discard(base: number): Promise<FaqResult<CommunityState>>;
  publish(base: number): Promise<FaqResult<CommunityState>>;
  exportForLive(): Promise<FaqResult<{ fileName: string; text: string }>>;
  /** The entries inside a file from dev, for the change list only; null when it isn't one. The Backend checks it again. */
  readImport(text: string): CommunityDoc | null;
  importFromDev(text: string, base: number): Promise<FaqResult<CommunityState>>;
};
