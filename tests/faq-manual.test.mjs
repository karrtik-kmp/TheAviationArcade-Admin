// The Flight Manual → FAQ draft conversion (lib/faq-manual.ts) and the source's batched write.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { applyFaqOp, emptyFaq, faqLimits, faqTextError } from "../lib/faq-desk.ts";
import { MANUAL_BATCH_BYTES, MANUAL_BATCH_OPS, batch, canStartFromManual, convertFlightManual } from "../lib/faq-manual.ts";
import { createFaqSource } from "../lib/faq-source.ts";

const fixture = [
  "<!-- conversion note -->",
  "",
  "# Flight Manual",
  "",
  "**Intro in bold**",
  "",
  "## General",
  "",
  "#### What is it?",
  "",
  "It is **great**. Write to atc@airplanegames.com.",
  "",
  "- One",
  "- Two",
  "After the list.",
  "",
  "## Games",
  "",
  "Every game is different.",
  "",
  "### Tail Identifier",
  "",
  "**Every tail tells a story.**",
  "",
  "#### A tagline heading?",
  "",
  "#### How do I play?",
  "",
  "Look at the tail.",
  "- Refresh the page or restart the game.",
  "Visit our [Photo Submission page – LINK TBD] now.",
  "",
  "## Still Have Questions?",
  "",
  "Contact us (CONTACT US FORM)",
].join("\n");

test("## and ### are categories, #### questions, the text to the next heading the answer", () => {
  const plan = convertFlightManual(fixture);
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.doc, {
    categories: [
      {
        id: "general",
        title: "General",
        entries: [
          {
            id: "what-is-it",
            question: "What is it?",
            answer: "It is great. Write to atc@playairplanegames.com.\n\n- One\n- Two\nAfter the list.",
          },
        ],
      },
      {
        id: "tail-identifier",
        title: "Tail Identifier",
        entries: [{ id: "how-do-i-play", question: "How do I play?", answer: "Look at the tail.\nVisit our Photo Submission page (/contribute) now." }],
      },
    ],
  });
  let doc = emptyFaq();
  for (const op of plan.ops) doc = applyFaqOp(doc, op);
  assert.deepEqual(doc, plan.doc, "the operations build the doc from an empty draft");
  assert.deepEqual(
    plan.notLoaded.map((skip) => skip.line),
    [1, 3, 5, 17, 19, 23, 25, 33, 35],
    "intro, empty sections, taglines and an answerless heading are listed, not dropped silently",
  );
  assert.deepEqual(
    plan.applied.map((change) => [change.line, change.after]),
    [
      [11, "atc@playairplanegames.com"],
      [30, "(line removed)"],
      [31, "Photo Submission page (/contribute)"],
    ],
  );
  assert.deepEqual(plan.boldLines, [11]);
  const open = plan.open.map((item) => item.text);
  assert.ok(open.some((text) => text.startsWith("Ruling not applied") && text.includes("Terms and Conditions")), "a ruling not found is reported");
  assert.ok(open.some((text) => text.includes("Military Aircraft Identifier")));
  assert.deepEqual(plan.open.find((item) => item.text.startsWith("Each game"))?.lines, [21]);
});

test("edge cases: BOM and CRLF, a # inside a heading, a drop ruling inside a longer line, comments mixed with text", () => {
  const plan = convertFlightManual(
    "﻿## Codes ##\r\n\r\n#### Why learn C#\r\n\r\n- Refresh the page or restart the game. Then try again.\r\n",
  );
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.doc.categories[0].title, "Codes", "a closing run of # after a space is not part of the title");
  assert.equal(plan.doc.categories[0].entries[0].question, "Why learn C#", "a # without a space before it is kept");
  assert.equal(plan.doc.categories[0].entries[0].answer, "- Refresh the page or restart the game. Then try again.");
  assert.equal(plan.applied.length, 0, "the line is not the ruling's line, so nothing is dropped");
  assert.ok(plan.open.some((item) => item.text.includes("not as a line of its own answer") && item.lines[0] === 5));
  assert.ok(plan.open.some((item) => item.text.startsWith("Ruling not applied") && item.text.includes("Refresh")));

  const multi = convertFlightManual("<!-- a\nlong note -->\n## A\n\n#### Q?\n\nAnswer.");
  assert.deepEqual(multi.problems, []);
  assert.deepEqual(multi.notLoaded.map((skip) => skip.line), [1, 2]);
  assert.ok(!multi.open.some((item) => item.text.startsWith("Some of Josh's text")), "a conversion note isn't Josh's text");

  assert.match(convertFlightManual("<!-- note --> Josh's text\n## A\n\n#### Q?\n\nA.").problems[0], /^Line 1: text after a comment/);
  assert.match(convertFlightManual("## A\n\n#### Q?\n\nSee <!-- x --> this.").problems[0], /^Line 5: a comment inside the text/);
});

test("text the FAQ would refuse is a problem, and nothing may be loaded", () => {
  const plan = convertFlightManual(`## A\n\n#### Q?\n\n${"x".repeat(faqLimits.answer + 1)}`);
  assert.equal(plan.problems.length, 1);
  assert.match(plan.problems[0], /^Line 3: The answer is 2001 characters/);
  assert.match(convertFlightManual("just text").problems[0], /No questions were found/);
});

test("batches keep order and stay under 25 operations and the byte cap", () => {
  const ops = Array.from({ length: 60 }, (_, n) => ({ op: "upsertEntry", categoryId: "c", id: `e${n}`, question: "Q?", answer: "é".repeat(900) }));
  const parts = batch(ops);
  assert.deepEqual(parts.flat(), ops);
  for (const part of parts) {
    assert.ok(part.length <= MANUAL_BATCH_OPS);
    assert.ok(new TextEncoder().encode(JSON.stringify({ draftVersion: 2000000000, operations: part })).byteLength <= MANUAL_BATCH_BYTES);
  }
});

test("the desk offers the manual only on dev or local, into an empty draft", () => {
  const empty = emptyFaq();
  const some = { categories: [{ id: "a", title: "A", entries: [] }] };
  assert.equal(canStartFromManual("dev", empty), true);
  assert.equal(canStartFromManual("local", empty), true);
  assert.equal(canStartFromManual("live", empty), false);
  assert.equal(canStartFromManual(null, empty), false);
  assert.equal(canStartFromManual("dev", some), false);
});

test("the source sends several operations in one PATCH with the base version", async () => {
  const sent = [];
  const body = { draft: { categories: [] }, draftVersion: 8, live: null, liveVersion: null, livePublishedAt: null };
  const source = createFaqSource(async (method, url, payload) => {
    sent.push([method, url, payload]);
    return { kind: "ok", body };
  });
  const ops = [{ op: "upsertCategory", id: "a", title: "A" }, { op: "upsertCategory", id: "b", title: "B" }];
  const result = await source.changeMany(ops, 7);
  assert.equal(result.kind, "ok");
  assert.deepEqual(sent, [["PATCH", "/api/admin/faq", { draftVersion: 7, operations: ops }]]);
});

// ===== The real manual (root docs/flight-manual.md, client text; outside this repo) =====

const manualPath = fileURLToPath(new URL("../../docs/flight-manual.md", import.meta.url));
const haveManual = existsSync(manualPath);
if (!haveManual) console.log(`# skipped: the Flight Manual is not at ${manualPath}`);

test("the Flight Manual loads whole: 13 categories, 94 questions, word for word apart from the listed rulings", { skip: !haveManual }, () => {
  const markdown = readFileSync(manualPath, "utf8");
  const plan = convertFlightManual(markdown);
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.doc.categories.length, 13);
  assert.equal(plan.ops.length - plan.doc.categories.length, 94);
  for (const category of plan.doc.categories) {
    assert.equal(faqTextError(category.title, "title"), undefined);
    for (const entry of category.entries) {
      assert.equal(faqTextError(entry.question, "question"), undefined, entry.question);
      assert.equal(faqTextError(entry.answer, "answer"), undefined, entry.question);
      assert.ok([...entry.answer].length <= faqLimits.answer);
    }
  }
  let doc = emptyFaq();
  for (const op of plan.ops) doc = applyFaqOp(doc, op);
  assert.deepEqual(doc, plan.doc);
  for (const part of plan.batches) {
    assert.ok(part.length <= MANUAL_BATCH_OPS);
    assert.ok(new TextEncoder().encode(JSON.stringify({ draftVersion: 2000000000, operations: part })).byteLength <= MANUAL_BATCH_BYTES);
  }
  assert.deepEqual(plan.batches.flat(), plan.ops);

  // Independent of the converter: every non-blank line not listed as "not loaded" must reach the draft, in order, with
  // only Markdown markers removed and the expected ruling edits made. A line dropped without being listed fails here.
  const skipped = new Set(plan.notLoaded.map((skip) => skip.line));
  assert.equal(skipped.size, plan.notLoaded.length, "no line is listed twice");
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  for (const line of skipped) assert.ok(lines[line - 1]?.trim(), `listed line ${line} is not blank`);
  const expected = lines
    .filter((text, index) => text.trim() && !skipped.has(index + 1))
    .filter((text) => text.trim() !== "- Refresh the page or restart the game.")
    .map((text) =>
      text
        .replace(/^#{2,4} /, "")
        .replaceAll("**", "")
        .replaceAll("atc@airplanegames.com", "atc@playairplanegames.com")
        .replace("[Photo Submission page – LINK TBD]", "Photo Submission page (/contribute)")
        .replace("[Photo Submission Terms and Conditions – LINK TBD]", "Photo Submission Terms and Conditions (/photo-submission-policy)")
        .replace("(CONTACT US FORM)", "the contact form (/contact)")
        .replaceAll("Photos of the Day", "Planes of the Day")
        .replaceAll("Photo of the Day", "Plane of the Day")
        .replace("your browser or app is up to date", "your app is up to date")
        .replace("Your browser or app version", "Your app version"),
    )
    .join("\n")
    .split(/\s+/);
  const loaded = plan.doc.categories
    .flatMap((category) => [category.title, ...category.entries.flatMap((entry) => [entry.question, entry.answer])])
    .join("\n")
    .split(/\s+/);
  assert.deepEqual(loaded, expected);

  assert.deepEqual(
    plan.applied.map((change) => change.line).sort((a, b) => a - b),
    [45, 137, 149, 153, 195, 205, 207, 211, 215, 217, 219, 245, 251, 263, 278, 279, 281, 290, 300],
  );
  assert.deepEqual(
    plan.notLoaded.map((skip) => skip.line),
    [1, 3, 5, 7, 9, 11, 302, 304, 308, 347, 375, 410, 459, 502, 542, 580, 582, 584, 586, 588, 590],
  );
  const openLines = (start) => plan.open.find((item) => item.text.startsWith(start))?.lines;
  assert.deepEqual(openLines("A link Josh left as LINK TBD"), [127, 131]);
  assert.ok(!plan.open.some((item) => item.text.includes("CONTACT US FORM")), "the contact form is linked");
  assert.equal(openLines("Mentions a browser"), undefined, "no browser line is left");
  assert.equal(openLines('"Photo of the Day" left'), undefined, "every Photo of the Day is renamed");
  for (const category of plan.doc.categories)
    for (const text of [category.title, ...category.entries.flatMap((entry) => [entry.question, entry.answer])])
      assert.ok(!/Photos? of the Day|\bbrowser\b/i.test(text), text);
  assert.ok(plan.open.some((item) => item.text.startsWith("No Military Aircraft Identifier section")));
  assert.ok(!plan.open.some((item) => item.text.startsWith("Ruling not applied")), "every ruling found its text");
});
