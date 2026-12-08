// The Aviation Community desk's rules (API 0.45.0). Fixtures here are test data only, never shown in the UI.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyCommunityOp,
  communityCategories,
  communityChanges,
  communityLimits,
  communityTextError,
  communityUrlError,
  emptyCommunity,
  newCommunityId,
} from "../lib/community-desk.ts";

const entry = (id, over = {}) => ({ id, category: "simulators", name: `Name ${id}`, description: "Text.", links: [], featured: false, ...over });
const doc = { entries: [entry("a"), entry("b"), entry("c")] };
const ids = (d) => d.entries.map((e) => e.id);

test("the client's seven categories, in order, with their own labels", () => {
  assert.deepEqual(
    communityCategories.map((c) => c.label),
    ["Plane Spotting", "Simulators", "Mobile Games", "Travel Forums", "Aviation Events", "Travel Sites", "Airplane Information"],
  );
});

test("text rule: name one line, description may break lines, code points counted", () => {
  assert.equal(communityTextError("Line\r\nTwo", "description"), undefined);
  assert.match(communityTextError("two\nlines", "name"), /one line/);
  assert.match(communityTextError("two\nlines", "label"), /one line/);
  assert.match(communityTextError("  ", "name"), /required/);
  assert.match(communityTextError("a‮b", "description"), /direction/);
  assert.match(communityTextError("x".repeat(communityLimits.name + 1), "name"), /limit is 120/);
  assert.match(communityTextError("x".repeat(61), "label"), /limit is 60/);
  assert.equal(communityTextError("\u{1F6E9}".repeat(communityLimits.name), "name"), undefined, "emoji count once");
  assert.equal(communityTextError("x".repeat(communityLimits.description), "description"), undefined);
  assert.match(communityTextError("x".repeat(1001), "description"), /limit is 1000/);
});

test("links are https only and at most 500 characters", () => {
  assert.equal(communityUrlError("https://example.com/path"), undefined);
  assert.match(communityUrlError("http://example.com"), /https/);
  assert.match(communityUrlError("javascript:alert(1)"), /https/);
  assert.match(communityUrlError("example.com"), /valid/);
  assert.match(communityUrlError("  "), /required/);
  assert.match(communityUrlError("HTTPS://example.com"), /lowercase/, "the contract's pattern is case-sensitive");
  assert.match(communityUrlError("https://exa	mple.com"), /spaces/, "new URL would silently drop the tab");
  assert.match(communityUrlError(`https://example.com/${"x".repeat(500)}`), /limit is 500/);
});

test("new ids are slugs, unique among the ones taken", () => {
  assert.equal(newCommunityId("Café Crème", []), "cafe-creme");
  assert.equal(newCommunityId("Name", ["name", "name-2"]), "name-3");
  assert.equal(newCommunityId("???", []), "entry");
  assert.ok(newCommunityId("x".repeat(200), []).length <= 64);
});

test("operations: upsert appends or replaces whole (category may change), remove, move", () => {
  const appended = applyCommunityOp(doc, { op: "upsertEntry", ...entry("d", { name: " D \r\n" }) });
  assert.deepEqual(ids(appended), ["a", "b", "c", "d"]);
  assert.equal(appended.entries[3].name, "D");
  const replaced = applyCommunityOp(doc, { op: "upsertEntry", ...entry("b", { category: "travel-sites", featured: true }) });
  assert.deepEqual(ids(replaced), ["a", "b", "c"]);
  assert.deepEqual([replaced.entries[1].category, replaced.entries[1].featured], ["travel-sites", true]);
  assert.deepEqual(ids(applyCommunityOp(doc, { op: "removeEntry", id: "b" })), ["a", "c"]);
  assert.deepEqual(ids(applyCommunityOp(doc, { op: "moveEntry", id: "c", position: 0 })), ["c", "a", "b"]);
  assert.deepEqual(ids(applyCommunityOp(doc, { op: "moveEntry", id: "a", position: 2 })), ["b", "c", "a"]);
  assert.equal(applyCommunityOp(doc, { op: "removeEntry", id: "zz" }), doc, "unknown ids change nothing");
  assert.equal(applyCommunityOp(doc, { op: "moveEntry", id: "zz", position: 0 }), doc);
  assert.equal(ids(doc).join(), "a,b,c", "the input is never mutated");
});

test("the change list compares by id", () => {
  assert.deepEqual(communityChanges(doc, doc), []);
  assert.deepEqual(communityChanges(null, emptyCommunity()), []);
  assert.deepEqual(communityChanges(null, { entries: [entry("a")] }), ['New entry "Name a".']);
  let next = applyCommunityOp(doc, { op: "upsertEntry", ...entry("a", { featured: true }) });
  next = applyCommunityOp(next, { op: "upsertEntry", ...entry("b", { description: "New." }) });
  next = applyCommunityOp(next, { op: "removeEntry", id: "c" });
  assert.deepEqual(communityChanges(doc, next), ['"Name a" is now featured.', 'Entry changed: "Name b".', 'Entry removed: "Name c".']);
  assert.deepEqual(communityChanges(doc, applyCommunityOp(doc, { op: "removeEntry", id: "a" })), ['Entry removed: "Name a".'], "removing one doesn't reorder the rest");
  assert.deepEqual(communityChanges(doc, applyCommunityOp(doc, { op: "moveEntry", id: "c", position: 0 })), ["Entries reordered."]);
});
