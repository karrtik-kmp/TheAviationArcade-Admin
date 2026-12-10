// The Forum desk's pure helpers (API 0.53.0): code-point counting after NFC, the text and reason checks, paragraphs, queries.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as desk from "../lib/forum-desk.ts";

test("lengths are code points after NFC, not UTF-16 units", () => {
  assert.equal(desk.nfcLength("\u{1F6E9}\u{1F6E9}"), 2);
  assert.equal(desk.nfcLength("é"), 1);
  assert.equal(desk.forumTitleProblem("\u{1F6E9}".repeat(120)), "");
  assert.match(desk.forumTitleProblem("\u{1F6E9}".repeat(121)), /1 characters too long/);
  assert.match(desk.forumTitleProblem("ab"), /at least 3/);
});

test("the reason is trimmed, 1 to 500, with its warning", () => {
  assert.match(desk.forumReasonProblem("   "), /Enter the reason/);
  assert.equal(desk.forumReasonProblem(`  ${"x".repeat(500)}  `), "");
  assert.match(desk.forumReasonProblem("x".repeat(501)), /too long/);
  assert.match(desk.forumReasonWarning, /word for word/);
  assert.match(desk.forumReasonWarning, /after they delete their account/);
});

test("body, name and slug rules", () => {
  assert.match(desk.forumBodyProblem(""), /Enter the text/);
  assert.equal(desk.forumBodyProblem("x".repeat(20000)), "");
  assert.ok(desk.forumBodyProblem("x".repeat(20001)));
  assert.equal(desk.forumNameProblem("  News  "), "");
  assert.ok(desk.forumNameProblem("x".repeat(81)));
  for (const ok of ["news", "air-craft-2", "a1b"]) assert.equal(desk.forumSlugProblem(ok), "", ok);
  for (const bad of ["ab", "Bad", "a--b", "-ab", "ab-", "a b", "x".repeat(61)]) assert.ok(desk.forumSlugProblem(bad), bad);
});

test("text becomes paragraphs at blank lines only, and stays text", () => {
  assert.deepEqual(desk.forumParagraphs("One\nstill one\r\n\r\nTwo  \n \n\n  <b>Three</b> https://x.test"), ["One\nstill one", "Two", "<b>Three</b> https://x.test"]);
  assert.deepEqual(desk.forumParagraphs("  \n\n "), []);
});

test("queries keep only the filters that have a value", () => {
  assert.equal(desk.forumQuery({ status: "", cursor: null, categoryId: undefined }), "");
  assert.equal(desk.forumQuery({ status: "open", cursor: "a_-1", limit: 20 }), "?status=open&cursor=a_-1&limit=20");
});

test("labels: report reasons are provisional but complete; unknown values show as given", () => {
  assert.equal(desk.reportReasonText("off_topic"), "Off topic");
  assert.equal(desk.reportReasonText("harassment"), "harassment");
  assert.equal(desk.forumActionText("sanction_suspend"), "Sanction suspend");
  assert.match(desk.forumStateConflictText("not_pending"), /Another admin or the author/);
  assert.match(desk.forumStateConflictText("brand_new"), /Reload/);
  assert.match(desk.forumTextRuleText("too_long", 120), /120/);
  assert.equal(desk.forumTextRuleText("empty", 1), "That text is empty.");
});
