// The workspace section in the address bar: which `?section=` values open a desk, and the search string for a section.
import assert from "node:assert/strict";
import { test } from "node:test";
import { searchFor, sectionFromSearch } from "../lib/section-url.ts";

const all = () => true;

test("a known section this account may open is taken from the URL", () => {
  assert.equal(sectionFromSearch("?section=FAQ", all), "FAQ");
  assert.equal(sectionFromSearch("?section=Military+readiness", all), "Military readiness");
  assert.equal(sectionFromSearch("?x=1&section=Gallery", all), "Gallery");
});

test("anything else opens Overview", () => {
  assert.equal(sectionFromSearch("", all), "Overview");
  assert.equal(sectionFromSearch("?section=", all), "Overview");
  assert.equal(sectionFromSearch("?section=Nope", all), "Overview");
  assert.equal(sectionFromSearch("?section=constructor", all), "Overview");
  assert.equal(sectionFromSearch("?section=faq", all), "Overview");
  assert.equal(sectionFromSearch("?section=Users", (s) => s !== "Users"), "Overview");
});

test("the search string names the section, keeps other params, and Overview has none", () => {
  assert.equal(searchFor("", "FAQ"), "?section=FAQ");
  assert.equal(searchFor("?section=FAQ", "Store"), "?section=Store");
  assert.equal(searchFor("?section=FAQ", "Overview"), "");
  assert.equal(searchFor("?x=1&section=FAQ", "Overview"), "?x=1");
  assert.equal(searchFor("", "Plane of the Day"), "?section=Plane+of+the+Day");
  assert.equal(sectionFromSearch(searchFor("", "Plane of the Day"), all), "Plane of the Day");
});
