import assert from "node:assert/strict";
import { test } from "node:test";
import { createUploadKeys, mediaOutcome, uploadNotice } from "../lib/media-form.ts";

test("upload notice by outcome", () => {
  const ok = uploadNotice("ok", { id: "med_1" });
  assert.equal(ok.kind, "success");
  assert.equal(
    ok.text,
    "Uploaded as photo med_1. Add its licence and credit and publish it in Submissions; then it can be used for Plane of the Day.",
  );
  assert.match(uploadNotice("retryable", {}).text, /try again/i);
  assert.match(uploadNotice("keyReused", {}).text, /try again/i);
  assert.equal(uploadNotice("fileRejected", { serverError: "Too big." }).text, "Too big.");
  assert.equal(uploadNotice("error", {}).text, "The photo couldn't be uploaded.");
  // An ok answer without an id still says it uploaded, so nobody uploads a duplicate.
  assert.equal(uploadNotice("ok", {}).kind, "success");
});

test("upload key lifecycle across answers", () => {
  let n = 0;
  const keys = createUploadKeys(() => `k${++n}`);
  const file = new Blob(["x"]);
  const first = keys.keyFor(file, "create", "v1_own");
  keys.settle(mediaOutcome(503, "BACKEND_UNAVAILABLE"));
  assert.equal(keys.keyFor(file, "create", "v1_own"), first, "retryable keeps the key");
  keys.settle(mediaOutcome(409, "IDEMPOTENCY_KEY_REUSED"));
  const second = keys.keyFor(file, "create", "v1_own");
  assert.notEqual(second, first, "keyReused mints a new key");
  keys.settle(mediaOutcome(201));
  const third = keys.keyFor(file, "create", "v1_own");
  assert.notEqual(third, second, "ok mints a new key");
  assert.notEqual(keys.keyFor(file, "create", "v1_authorised"), third, "a changed statement mints a new key");
});
