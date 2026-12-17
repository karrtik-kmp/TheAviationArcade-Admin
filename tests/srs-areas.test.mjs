import assert from "node:assert/strict";
import { test } from "node:test";
import { areaForPlanned, coverage, isPlanned, navGroups, plannedSections, srsAreas } from "../lib/srs-areas.ts";
import { sectionView, allSources } from "../lib/workspace-load.ts";

const desks = [
  "Overview",
  "Submissions",
  "Aircraft Identifier",
  "Plane of the Day",
  "Military readiness",
  "Media",
  "Store",
  "Users",
  "FAQ",
  "Aviation Community",
  "Forum",
  "Marketplace",
  "Content sheets",
  "Content databases",
  "Game documents",
  "Progression",
  "Activity",
];

test("the sidebar lists every desk and every planned page exactly once", () => {
  const listed = navGroups.flatMap((group) => group.items);
  assert.equal(new Set(listed).size, listed.length);
  assert.deepEqual([...listed].sort(), [...desks, ...plannedSections].sort());
});

test("every planned page belongs to one area and is never a desk", () => {
  for (const section of plannedSections) {
    assert.ok(isPlanned(section));
    assert.equal(srsAreas.filter((area) => area.planned === section).length, 1);
    assert.ok(!desks.includes(section));
    assert.ok(areaForPlanned(section).requirements.length > 0);
  }
  for (const desk of desks) assert.ok(!isPlanned(desk));
});

test("requirement ids are unique and coverage adds up", () => {
  const all = srsAreas.flatMap((area) => area.requirements);
  assert.equal(new Set(all.map((item) => item.id)).size, all.length);
  const counts = coverage(all);
  assert.equal(counts.built + counts.partial + counts.backlog + counts.blocked, counts.total);
});

test("an area's desks are real desks", () => {
  for (const area of srsAreas) for (const desk of area.desks) assert.ok(desks.includes(desk), desk);
});

test("a planned page reads nothing, so it never waits on or fails with a backend source", () => {
  const failing = allSources({ state: "error", error: "down" });
  for (const section of plannedSections) assert.deepEqual(sectionView(section, failing), { view: "ready", unavailable: [] });
});

test("Content databases is a desk, not a planned page, and what still waits is listed", () => {
  assert.ok(!isPlanned("Content databases"));
  const area = srsAreas.find((a) => a.id === "content");
  assert.ok(area.desks.includes("Content databases"));
  assert.ok(!area.planned);
  // Airports (API 0.63.0) and Runway (0.62.0) are built; what waits is Josh's.
  assert.deepEqual(area.requirements.filter((r) => r.status !== "built").map((r) => r.id), ["AD-CNT-03", "AD-CNT-05"]);
  for (const id of ["AD-CNT-02", "AD-CNT-06"]) assert.equal(area.requirements.find((r) => r.id === id).status, "built");
});

// Wave 12-20: the scope chart counted 0 blocked while AD-FCP-02 (OI-17) and AD-FCP-04 (OI-18) waited on Josh.
const waitsOnClientOrIssue = (note = "") => /\bwaits? on\b/i.test(note) || (/\bOI-\d+/.test(note) && !/\brul(ed|ing)\b/i.test(note));

test("a not-started row that waits on client content or an open issue counts as blocked", () => {
  const all = srsAreas.flatMap((area) => area.requirements);
  for (const r of all.filter((item) => item.status === "backlog")) assert.ok(!waitsOnClientOrIssue(r.note), `${r.id} should be blocked`);
  for (const r of all.filter((item) => item.status === "blocked")) assert.ok(waitsOnClientOrIssue(r.note), `${r.id} must say what it waits on`);
  for (const id of ["AD-FCP-02", "AD-FCP-04"]) assert.equal(all.find((r) => r.id === id).status, "blocked");
  assert.ok(coverage(all).blocked > 0);
});
