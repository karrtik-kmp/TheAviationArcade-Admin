/**
 * Josh's Flight Manual (root `docs/flight-manual.md`, converted verbatim from his .docx on 2026-11-30) as the FAQ draft's
 * operations, so the desk can load it without anyone retyping it (brief `docs/briefs/admin-faq-flight-manual-on-dev.md`).
 *
 * Mapping: `##` and `###` headings are categories (`###` is a game inside "Individual Game FAQs", which keeps questions
 * such as "What clues should I look for?" under their game), `####` is a question, and the text up to the next heading
 * is its answer. The text is the client's: nothing is reworded. The only changes are the rulings of 2026-12-01 listed in
 * `RULINGS` and dropping Markdown bold (the FAQ is plain text, `lib/faq-answer.ts`); every one is reported. Whatever the
 * FAQ has no place for (the introduction, taglines, the closing section) is reported as not loaded, never dropped silently.
 * Open points are left as Josh wrote them and listed, for the user or Josh to settle on the desk before publishing.
 *
 * Pure, no zod and no React: the desk runs it in the browser. Relative imports only.
 */
import { applyFaqOp, emptyFaq, faqLimits, faqTextError, newFaqId, type FaqDoc, type FaqHost, type FaqOp } from "./faq-desk.ts";

/** A change made to the client's text, by a ruling. `line` is the manual's line (1-based). */
export type ManualChange = { line: number; ruling: string; before: string; after: string };
/** Client text the FAQ has no place for. */
export type ManualSkip = { line: number; text: string; reason: string };
/** Something to settle before publishing, with the manual's lines it concerns (none for a general point). */
export type ManualOpen = { lines: number[]; text: string };

export type ManualPlan = {
  doc: FaqDoc;
  /** In order: each category, then its questions. Applying them to an empty draft gives `doc`. */
  ops: FaqOp[];
  /** `ops` in requests the Admin and the backend accept (at most 25 operations and `MANUAL_BATCH_BYTES` each). */
  batches: FaqOp[][];
  applied: ManualChange[];
  /** Lines whose Markdown bold (`**`) was dropped; the words stay. */
  boldLines: number[];
  notLoaded: ManualSkip[];
  open: ManualOpen[];
  /** Anything the FAQ would refuse. While there is one, nothing may be loaded. */
  problems: string[];
};

/** The contract's per-request cap (Backend `MAX_FAQ_OPERATIONS`). */
export const MANUAL_BATCH_OPS = 25;
/** Well inside the 16 KB JSON limit of the Admin route and the backend. */
export const MANUAL_BATCH_BYTES = 12000;

/** The desk offers the manual on the dev Admin (and locally), and only into an empty draft: it never overwrites anyone's work. */
export const canStartFromManual = (host: FaqHost | null, draft: FaqDoc) => (host === "dev" || host === "local") && draft.categories.length === 0;

const A6 = "A6, 2026-12-01 (docs/PROJECT_STATE.md §3)";
const NAMES = "Names, 2026-12-01 (docs/PROJECT_STATE.md §3)";
/** The rulings applied to the text, each found by its exact source text. A ruling whose text isn't found is reported. */
const RULINGS: { find: string; replace: string | null; ruling: string }[] = [
  {
    find: "atc@airplanegames.com",
    replace: "atc@playairplanegames.com",
    ruling: "Names, 2026-12-01: the contact address is atc@playairplanegames.com (docs/PROJECT_STATE.md §3)",
  },
  { find: "- Refresh the page or restart the game.", replace: null, ruling: `${A6}: drop "refresh the page"` },
  { find: "[Photo Submission page – LINK TBD]", replace: "Photo Submission page (/contribute)", ruling: `${A6}: link the LINK TBD spots` },
  {
    find: "[Photo Submission Terms and Conditions – LINK TBD]",
    replace: "Photo Submission Terms and Conditions (/photo-submission-policy)",
    ruling: `${A6}: link the LINK TBD spots`,
  },
  // Applied in the load since 2026-12-02 (root session: the 12-01 rulings cover them, so Josh doesn't redo them by hand).
  { find: "Photos of the Day", replace: "Planes of the Day", ruling: `${NAMES}: the daily photo is Plane of the Day` },
  { find: "Photo of the Day", replace: "Plane of the Day", ruling: `${NAMES}: the daily photo is Plane of the Day` },
  { find: "your browser or app is up to date", replace: "your app is up to date", ruling: `${A6}: the games are app-only, drop "browser"` },
  { find: "Your browser or app version", replace: "Your app version", ruling: `${A6}: the games are app-only, drop "browser"` },
];

/** Left as written and listed: matched on the loaded text, after the rulings. */
const OPEN: { test: (line: string) => boolean; text: string }[] = [
  {
    test: (line) => line.includes("LINK TBD"),
    text: "A link Josh left as LINK TBD. The First Class Pass page isn't built yet (WB-FCP-01), so there is no URL to put here.",
  },
  {
    test: (line) => line.includes("(CONTACT US FORM)"),
    text: "\"(CONTACT US FORM)\": the contact form isn't built. Use the address atc@playairplanegames.com, or link the form later?",
  },
  {
    test: (line) => /\bPhotos? of the Day\b/.test(line),
    text: "\"Photo of the Day\" left after the rename: the 12-01 ruling names it Plane of the Day.",
  },
  {
    test: (line) => /\bbrowser\b/i.test(line),
    text: "Mentions a browser, but the games are app-only (A6, 2026-12-01).",
  },
];

// An optional closing run of # needs a space before it, so "Why learn C#" keeps its #.
const HEADING = /^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const CONVERSION = "A conversion note, not the client's text.";
const bold = (text: string) => text.replace(/\*\*/g, "");

type Entry = { line: number; question: string; answer: { line: number; text: string }[] };
type Section = { line: number; level: number; title: string; entries: Entry[]; intro: ManualSkip[] };

/** The manual's Markdown as the FAQ draft, with what changed, what wasn't loaded and what is still open. */
export function convertFlightManual(markdown: string): ManualPlan {
  const lines = markdown.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  const notLoaded: ManualSkip[] = [];
  const sections: Section[] = [];
  let section: Section | null = null;
  let entry: Entry | null = null;
  let comment = false;
  const problems: string[] = [];

  lines.forEach((raw, index) => {
    const line = index + 1;
    const text = raw.trimEnd();
    if (comment || text.trimStart().startsWith("<!--")) {
      const end = text.indexOf("-->");
      comment = end < 0;
      // Only whole-line comments are skipped; text after one would be lost, so it stops the load instead.
      if (end >= 0 && text.slice(end + 3).trim()) problems.push(`Line ${line}: text after a comment. Re-convert the manual.`);
      notLoaded.push({ line, text, reason: CONVERSION });
      return;
    }
    if (text.includes("<!--")) problems.push(`Line ${line}: a comment inside the text. Re-convert the manual.`);
    const heading = HEADING.exec(text);
    if (heading) {
      const level = heading[1].length;
      const title = heading[2];
      if (level <= 1) {
        entry = null;
        notLoaded.push({ line, text, reason: "The page title: the website's FAQ page has its own heading." });
      } else if (level <= 3) {
        entry = null;
        section = { line, level, title, entries: [], intro: [] };
        sections.push(section);
      } else if (!section) {
        notLoaded.push({ line, text, reason: "A question above the first section." });
      } else {
        entry = { line, question: title, answer: [] };
        section.entries.push(entry);
      }
      return;
    }
    if (entry) {
      (entry as Entry).answer.push({ line, text });
      return;
    }
    if (!text.trim()) return;
    if (section)
      (section as Section).intro.push({
        line,
        text,
        reason: "Text between a section heading and its first question (an introduction or tagline): the FAQ has no place for it.",
      });
    else notLoaded.push({ line, text, reason: "The introduction above the first section: the FAQ has no place for it." });
  });

  const applied: ManualChange[] = [];
  const boldLines: number[] = [];
  const open: ManualOpen[] = [];
  /** Adds a line to the open point with this text, so a point that recurs is listed once. */
  const note = (line: number | null, text: string) => {
    let found = open.find((item) => item.text === text);
    if (!found) open.push((found = { lines: [], text }));
    if (line !== null && !found.lines.includes(line)) found.lines.push(line);
  };
  const hits = new Map<string, number>();
  /** One line of client text with the rulings applied; null when a ruling drops it (answer lines only). */
  const rule = (line: number, text: string, droppable = false): string | null => {
    let out = text;
    for (const ruling of RULINGS) {
      if (!out.includes(ruling.find)) continue;
      if (ruling.replace === null) {
        if (!droppable || out.trim() !== ruling.find) {
          note(line, `"${ruling.find}" is found but not as a line of its own answer, so it was left as written (${ruling.ruling}).`);
          continue;
        }
        hits.set(ruling.find, (hits.get(ruling.find) ?? 0) + 1);
        applied.push({ line, ruling: ruling.ruling, before: text, after: "(line removed)" });
        return null;
      }
      hits.set(ruling.find, (hits.get(ruling.find) ?? 0) + 1);
      out = out.split(ruling.find).join(ruling.replace);
      applied.push({ line, ruling: ruling.ruling, before: ruling.find, after: ruling.replace });
    }
    if (out.includes("**")) {
      boldLines.push(line);
      out = bold(out);
    }
    for (const check of OPEN) if (check.test(out)) note(line, check.text);
    return out;
  };

  let doc: FaqDoc = emptyFaq();
  const ops: FaqOp[] = [];
  const categoryIds: string[] = [];
  const entryIds: string[] = [];
  for (const each of sections) {
    notLoaded.push(...each.intro);
    const kept: { line: number; question: string; answer: string }[] = [];
    for (const item of each.entries) {
      const answerLines = item.answer.map((part) => rule(part.line, part.text, true)).filter((part): part is string => part !== null);
      const answer = answerLines.join("\n").replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, "\n\n").trim();
      if (!answer) {
        notLoaded.push({
          line: item.line,
          text: `#### ${item.question}`,
          reason: "A question heading with no answer (it reads as the game's tagline): the FAQ needs an answer.",
        });
        continue;
      }
      kept.push({ line: item.line, question: rule(item.line, item.question) ?? item.question, answer });
    }
    if (!kept.length) {
      notLoaded.push({
        line: each.line,
        text: `${"#".repeat(each.level)} ${each.title}`,
        reason: "A section with no questions under it: the FAQ shows only categories that have questions.",
      });
      continue;
    }
    const title = rule(each.line, each.title) ?? each.title;
    const categoryId = newFaqId(title, categoryIds);
    categoryIds.push(categoryId);
    const titleProblem = faqTextError(title, "title");
    if (titleProblem) problems.push(`Line ${each.line}: ${titleProblem}`);
    ops.push({ op: "upsertCategory", id: categoryId, title });
    for (const item of kept) {
      const id = newFaqId(item.question, entryIds);
      entryIds.push(id);
      for (const field of ["question", "answer"] as const) {
        const problem = faqTextError(item[field], field);
        if (problem) problems.push(`Line ${item.line}: ${problem}`);
      }
      ops.push({ op: "upsertEntry", categoryId, id, question: item.question, answer: item.answer });
    }
  }
  for (const op of ops) doc = applyFaqOp(doc, op);

  for (const ruling of RULINGS)
    if (!hits.get(ruling.find)) note(null, `Ruling not applied, its text wasn't found: "${ruling.find}" (${ruling.ruling}).`);
  note(null, "No Military Aircraft Identifier section: the 12-01 ruling (A6) asks for one, but the manual has no client text for it (Josh's Q20).");
  for (const each of sections)
    if (each.level === 3)
      note(each.line, "Each game is its own category (the manual has them under \"Individual Game FAQs\"). Keep, or merge them into one?");
  if (notLoaded.some((skip) => skip.reason !== CONVERSION))
    note(null, "Some of Josh's text isn't loaded (listed under \"Not loaded\"): the introduction, the games' taglines and \"Still Have Questions?\". Add any of it on the desk if it should show.");
  for (const item of open) item.lines.sort((a, b) => a - b);
  if (!ops.length) problems.push("No questions were found. Choose the Flight Manual (docs/flight-manual.md).");
  if (doc.categories.length > faqLimits.categories) problems.push(`${doc.categories.length} categories; the limit is ${faqLimits.categories}.`);
  if (entryIds.length > faqLimits.entries) problems.push(`${entryIds.length} questions; the limit is ${faqLimits.entries}.`);

  notLoaded.sort((a, b) => a.line - b.line);
  return { doc, ops, batches: batch(ops), applied, boldLines, notLoaded, open, problems };
}

const encoder = new TextEncoder();
const size = (ops: FaqOp[]) => encoder.encode(JSON.stringify({ draftVersion: 2000000000, operations: ops })).byteLength;

/** Splits operations, in order, into requests of at most `MANUAL_BATCH_OPS` operations and `MANUAL_BATCH_BYTES` bytes. */
export function batch(ops: FaqOp[]): FaqOp[][] {
  const out: FaqOp[][] = [];
  let current: FaqOp[] = [];
  for (const op of ops) {
    if (current.length && (current.length >= MANUAL_BATCH_OPS || size([...current, op]) > MANUAL_BATCH_BYTES)) {
      out.push(current);
      current = [];
    }
    current.push(op);
  }
  if (current.length) out.push(current);
  return out;
}
