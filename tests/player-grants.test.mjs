import assert from "node:assert/strict";
import { test } from "node:test";
import { grantFailureText, grantReasonMax, grantUnknownText, passEndsAt, reasonLength, reasonProblem } from "../lib/player-grants.ts";

test("reason counts code points, trimmed", () => {
  assert.equal(reasonLength("  ab  "), 2);
  assert.equal(reasonLength("✈️a"), 3);
  assert.equal(reasonLength("😀".repeat(500)), 500);
});

test("reason is required and capped", () => {
  assert.notEqual(reasonProblem("   "), "");
  assert.equal(reasonProblem("Prize winner"), "");
  assert.equal(reasonProblem("😀".repeat(grantReasonMax)), "");
  assert.match(reasonProblem("a".repeat(grantReasonMax + 3)), /3 characters too long/);
});

test("pass date becomes end of day UTC", () => {
  assert.equal(passEndsAt("2027-03-09"), "2027-03-09T23:59:59Z");
  assert.equal(passEndsAt("2028-02-29"), "2028-02-29T23:59:59Z");
  assert.equal(passEndsAt("2027-02-29"), null);
  assert.equal(passEndsAt("2027-13-01"), null);
  assert.equal(passEndsAt(""), null);
  assert.equal(passEndsAt("09/03/2027"), null);
});

test("a lost or backend-failed grant reply is reported as unknown, not as try again", () => {
  const reply = (status, code = "", error = "") => ({ status, code, error, retryAfter: null, body: {} });
  for (const status of [0, 502, 503]) assert.equal(grantFailureText(reply(status, "BACKEND_UNAVAILABLE"), "x"), grantUnknownText);
  assert.equal(grantFailureText(reply(409, "rank_not_higher", "Already at or above that rank."), "x"), "Already at or above that rank.");
  assert.equal(grantFailureText(reply(500), "fallback"), "fallback");
});
