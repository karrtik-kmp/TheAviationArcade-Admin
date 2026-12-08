import assert from "node:assert/strict";
import test from "node:test";
import { archiveOf, isPast } from "../lib/potd-desk.ts";

const at = (iso) => new Date(iso);

test("isPast compares against the UTC date", () => {
  assert.equal(isPast("2026-12-07", at("2026-12-08T00:00:00Z")), true);
  assert.equal(isPast("2026-12-08", at("2026-12-08T00:00:00Z")), false);
  assert.equal(isPast("2026-12-08", at("2026-12-08T23:59:59Z")), false);
  assert.equal(isPast("2026-12-09", at("2026-12-08T23:59:59Z")), false);
  assert.equal(isPast("2026-12-08", at("2026-12-09T00:00:00Z")), true);
});

test("archiveOf keeps past published/archived items, newest first", () => {
  const item = (id, status, dateKey) => ({ id, status, dateKey });
  const now = at("2026-12-08T10:00:00Z");
  const out = archiveOf(
    [
      item("a", "published", "2026-12-01"),
      item("b", "archived", "2026-12-05"),
      item("c", "published", "2026-12-08"),
      item("d", "scheduled", "2026-11-01"),
      item("e", "draft", "2026-11-02"),
      item("f", "archived", null),
      item("g", "published", "2026-12-20"),
    ],
    now,
  );
  assert.deepEqual(out.map((i) => i.id), ["b", "a"]);
});
