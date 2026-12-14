/**
 * The Plane of the Day desk's browser rules (A3.3): the backend's editorial items of kind `plane-of-the-day`. The
 * pre-checks mirror the save route's rules (openapi `saveEditorialItem`) in plain words; the backend checks again and is
 * the authority, including the photo rule (published, not demo-owned, with a licence credit). No zod. The aircraft,
 * featured and gallery-order helpers cover the T47 fields (openapi 0.58.0); they stay off on an older backend that omits them.
 */
import { ranks } from "./catalog.ts";
import type { PotdData, PotdItem, PotdStatus } from "./request/potd.ts";

export type { PotdData, PotdItem, PotdStatus };

export const potdStatusLabel: Record<PotdStatus, string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  published: "Published",
  archived: "Archived",
};

/** The text fields' names as the editor shows them, so a message names the field the way the form does. */
export const potdFieldLabels = {
  title: "Title",
  aircraft: "Aircraft",
  credit: "Staff credit note",
  factualSource: "Factual source",
  description: "Description",
  correctAnswer: "Correct answer",
} as const satisfies Record<Exclude<keyof PotdData, "distractors" | "difficulty" | "photographer" | "instagram">, string>;

/** The backend's cap on each stored string (openapi `EditorialData`). */
export const potdTextLimit = 2400;

/** Length as the backend measures it: CRLF becomes LF, then trimmed, then code points (not UTF-16 units). */
export function storedLength(value: string): number {
  return [...value.replace(/\r\n/g, "\n").trim()].length;
}

/** What the editor holds: the whole editable state, as the save replaces it. */
export type PotdForm = { status: PotdStatus; dateKey: string; data: PotdData };

/** The backend stores exactly 3 distractors once saved; a new draft's blank shape may carry another count. */
export function formOf(item: PotdItem): PotdForm {
  const distractors = [...item.data.distractors.slice(0, 3)];
  while (distractors.length < 3) distractors.push("");
  return { status: item.status, dateKey: item.dateKey ?? "", data: { ...item.data, distractors } };
}

/** The request body for `PUT …/items/{id}` without the version, which the draft session adds. */
export function saveBody(form: PotdForm) {
  return { status: form.status, data: form.data, dateKey: form.dateKey === "" ? null : form.dateKey };
}

/** True when the form differs from the item as stored (the backend compares trimmed text, so this may over-report). */
export function isDirty(item: PotdItem, form: PotdForm): boolean {
  return JSON.stringify(saveBody(formOf(item))) !== JSON.stringify(saveBody(form));
}

const length = (value: string) => [...value.trim()].length;

function realDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Every problem the backend would refuse the save for, as far as the browser can tell. `devDemoWaiver` (dev Admin only,
 * lib/dev-waiver.ts) allows an EMPTY factual source when scheduling or publishing; a source that is given must still
 * be https.
 */
export function potdErrors(form: PotdForm, waiver: { devDemoWaiver?: boolean } = {}): string[] {
  const { data, status, dateKey } = form;
  const errors: string[] = [];
  if (data.difficulty && !ranks.some((rank) => rank.id === data.difficulty)) errors.push("Choose a rank for the difficulty, or none.");
  if (dateKey && !realDate(dateKey)) errors.push("Use a real calendar date.");
  if (data.distractors.length !== 3) errors.push("Give exactly three distractors.");
  const tooLong = (label: string, value: string) => {
    const n = storedLength(value);
    if (n > potdTextLimit) errors.push(`${label} is ${n} characters; the limit is ${potdTextLimit}.`);
  };
  for (const [key, label] of Object.entries(potdFieldLabels)) tooLong(label, data[key as keyof typeof potdFieldLabels]);
  data.distractors.forEach((value, i) => tooLong(`Distractor ${i + 1}`, value));
  if (status === "scheduled" || status === "published") {
    if (length(data.title) < 3) errors.push("Add a title of at least 3 characters.");
    if (length(data.description) < 15) errors.push("Add a description of at least 15 characters.");
    const source = data.factualSource.trim();
    const waived = waiver.devDemoWaiver === true && source === "";
    if (!waived && !/^https:\/\//.test(source)) errors.push("Add a factual source that starts with https://.");
    if (!dateKey) errors.push("Choose the date it runs.");
  }
  return errors;
}

export const aircraftKeys = ["manufacturer", "model", "variant"] as const;
export type AircraftKey = (typeof aircraftKeys)[number];
export const galleryOrderMax = 10000;

/** What the editor holds for the T47 fields (openapi 0.58.0): "follow" sends null, "override" sends the text. */
export type GalleryForm = {
  manufacturer: { mode: "follow" | "override"; text: string };
  model: { mode: "follow" | "override"; text: string };
  variant: { mode: "follow" | "override"; text: string };
  featured: boolean;
  galleryOrder: string;
};

/** True only when the backend sent all six T47 keys (0.58.0 always does; an older backend sends none). */
export function hasGallery(item: PotdItem): boolean {
  return (
    item.manufacturer !== undefined &&
    item.model !== undefined &&
    item.variant !== undefined &&
    item.featured !== undefined &&
    item.galleryOrder !== undefined &&
    item.submissionAircraft !== undefined
  );
}

export function galleryFormOf(item: PotdItem): GalleryForm {
  const field = (key: AircraftKey) => ({ mode: item[key] == null ? ("follow" as const) : ("override" as const), text: item[key] ?? "" });
  return {
    manufacturer: field("manufacturer"),
    model: field("model"),
    variant: field("variant"),
    featured: item.featured ?? false,
    galleryOrder: item.galleryOrder == null ? "" : String(item.galleryOrder),
  };
}

/** The backend's AircraftText rule: 1 to 100 code points once trimmed, no control characters. Null when fine. */
export function aircraftTextError(label: string, value: string): string | null {
  const text = value.trim();
  const n = [...text].length;
  if (n < 1 || n > 100) return `${label} must be 1 to 100 characters.`;
  if (/[\u0000-\u001f\u007f-\u009f]/.test(text)) return `${label} cannot contain control characters.`;
  return null;
}

const aircraftLabels: Record<AircraftKey, string> = { manufacturer: "Manufacturer", model: "Model", variant: "Variant" };

export function galleryErrors(form: GalleryForm): string[] {
  const errors: string[] = [];
  for (const key of aircraftKeys) {
    if (form[key].mode !== "override") continue;
    const problem = aircraftTextError(`${aircraftLabels[key]} (staff text)`, form[key].text);
    if (problem) errors.push(problem);
  }
  const order = form.galleryOrder.trim();
  if (order !== "" && !(/^\d+$/.test(order) && Number(order) >= 1 && Number(order) <= galleryOrderMax))
    errors.push(`Gallery order must be a whole number from 1 to ${galleryOrderMax}, or empty.`);
  return errors;
}

/** Only the keys that differ from the item: follow is null, staff text is trimmed, an empty order is null. */
export function galleryPatch(item: PotdItem, form: GalleryForm): Record<string, string | number | boolean | null> {
  const patch: Record<string, string | number | boolean | null> = {};
  for (const key of aircraftKeys) {
    const next = form[key].mode === "follow" ? null : form[key].text.trim();
    if (next !== (item[key] ?? null)) patch[key] = next;
  }
  if (form.featured !== (item.featured ?? false)) patch.featured = form.featured;
  const order = form.galleryOrder.trim() === "" ? null : Number(form.galleryOrder);
  if (order !== (item.galleryOrder ?? null)) patch.galleryOrder = order;
  return patch;
}

/** Scheduled and published items by date (soonest first), then drafts and archived items, most recently updated first. */
export function comparePotd(a: PotdItem, b: PotdItem): number {
  const live = (item: PotdItem) => item.status === "scheduled" || item.status === "published";
  if (live(a) !== live(b)) return live(a) ? -1 : 1;
  if (live(a) && a.dateKey !== b.dateKey) return (a.dateKey ?? "").localeCompare(b.dateKey ?? "");
  return b.updatedAt.localeCompare(a.updatedAt);
}

/** True when the `YYYY-MM-DD` date is before today in UTC. */
export function isPast(dateKey: string, now: Date): boolean {
  return dateKey < now.toISOString().slice(0, 10);
}

/** The archive: published or archived items dated before today (UTC), newest first. */
export function archiveOf(items: PotdItem[], now: Date): PotdItem[] {
  return items
    .filter((item) => (item.status === "published" || item.status === "archived") && !!item.dateKey && isPast(item.dateKey, now))
    .sort((a, b) => (b.dateKey ?? "").localeCompare(a.dateKey ?? ""));
}

/** The photos that already have an item: a second item on one photo is allowed, but the picker says so. */
export function photosInUse(items: PotdItem[]): Set<string> {
  return new Set(items.filter((item) => item.status !== "archived").map((item) => item.mediaId));
}
