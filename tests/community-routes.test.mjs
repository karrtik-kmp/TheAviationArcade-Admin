// The Aviation Community desk on the game backend (API 0.45.0): contract checks of the parsers, the routes' gate, what
// they send, how a refusal comes back, and the browser source. The backend is a fake that records each call.
// Entries below are test fixtures only.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { BackendError } from "../lib/request/backend.ts";
import * as community from "../lib/request/community.ts";
import { communityRoutes } from "../lib/request/community-routes.ts";
import { resolvePrincipal } from "../lib/request/principal.ts";
import { dispatch } from "../lib/request/router.ts";
import { routes } from "../lib/request/routes.ts";
import { communityCategories } from "../lib/community-desk.ts";
import { communityStateOf, createCommunitySource, readCommunityExport } from "../lib/community-source.ts";

// ===== Contract =====

const yaml = await readFile(new URL("../contracts/openapi.yaml", import.meta.url), "utf8");
const block = (name) => {
  const start = yaml.indexOf(`\n    ${name}:\n`);
  assert.ok(start >= 0, `${name} is in the contract`);
  const rest = yaml.slice(start + name.length + 7);
  const end = rest.search(/\n {4}[A-Za-z]/);
  return end < 0 ? rest : rest.slice(0, end);
};
const required = (name) => {
  const found = block(name).match(/\n {6}required: \[([^\]]*)\]/);
  assert.ok(found, `${name} required`);
  return found[1].split(",").map((s) => s.trim()).sort();
};
const keys = (schema) => Object.keys(schema.shape).sort();

test("the Aviation Community parsers list the contract's keys", () => {
  assert.match(yaml, /\n  version: 0.45.0\n/);
  assert.deepEqual(required("AviationCommunityDocument"), keys(community.communityDocumentSchema));
  assert.deepEqual(required("AviationCommunityEntry"), keys(community.communityEntrySchema));
  assert.deepEqual(required("AviationCommunityLink"), keys(community.communityLinkSchema));
  assert.deepEqual(required("AviationCommunityExport"), keys(community.communityExportSchema));
  assert.deepEqual(required("AviationCommunityEditRequest"), keys(community.communityEditRequestSchema));
  assert.deepEqual(required("AviationCommunityImportRequest"), keys(community.communityImportRequestSchema));
  assert.deepEqual(required("ContentDraftDetail"), keys(community.communityDraftDetailSchema));
  assert.deepEqual(required("ContentDraft"), keys(community.communityDraftSchema));
  assert.deepEqual(required("ContentPublishResult"), keys(community.communityPublishResultSchema));
  // The operation union: each `oneOf` member lists its required keys in the contract.
  const ops = block("AviationCommunityOperation");
  for (const option of community.communityOperationSchema.options) {
    const name = option.shape.op.value;
    const at = ops.indexOf(`const: ${name}`);
    assert.ok(at >= 0, name);
    const member = ops.slice(ops.lastIndexOf("- type: object", at), at + 1);
    const list = member.match(/required: \[([^\]]*)\]/)[1].split(",").map((s) => s.trim()).sort();
    assert.deepEqual(list, keys(option), name);
  }
  assert.match(block("AviationCommunityCategory"), new RegExp(`enum: \\[${communityCategories.map((c) => c.id).join(", ")}\\]`));
  assert.match(block("StoredDocumentName"), /aviation-community/);
});

// ===== Routes =====

const link = { label: "Home", url: "https://example.com/" };
const entry = { id: "one", category: "simulators", name: "One", description: "Plain.\nText.", links: [link], featured: true };
const doc = (entries = [], version = 0) => ({ format: "aviation-community.v1", version, entries });
const detail = (over = {}) => ({
  name: "aviation-community",
  publishedVersion: null,
  draftVersion: 3,
  changed: true,
  edits: { community: {}, history: [] },
  changeCount: 1,
  changes: [{ kind: "entry-added", key: "one" }],
  body: doc([entry], 1),
  ...over,
});
const draft = (over = {}) => {
  const value = detail(over);
  delete value.body;
  return value;
};
const exported = (over = {}) => ({
  kind: "aviation-community-export",
  format: "aviation-community.v1",
  sourceHost: "dev.api.example",
  sourceVersion: 2,
  publishedAt: "2026-12-08T10:00:00.000Z",
  sha256: "a".repeat(64),
  entries: [entry],
  ...over,
});
const base = "/v1/admin/content/documents/aviation-community";

const project = "demo-airplane-games";
const origin = "http://site.test";
const adminRow = { role: "admin", state: "active", revision: 1, requestedAt: "2026-11-01T00:00:00.000Z", decidedAt: "2026-11-02T00:00:00.000Z" };

function harness({ reply = () => ({}), roles = { status: "ok", roles: [adminRow] } } = {}) {
  const calls = [];
  const handle = dispatch(routes, {
    principal: (request) =>
      resolvePrincipal(request.headers, {
        verifier: {
          verify: async () => ({
            userId: `firebase:${project}:editor`,
            email: "editor@example.com",
            fullName: null,
            emailVerified: true,
            expiresAt: 9999999999,
            authTime: 1,
          }),
        },
        cookieName: "aa_session",
        roles: async () => roles,
        projectId: project,
        demoUid: "demo-uid",
      }),
    backend: () => {
      const run = async (method, path, body) => {
        calls.push({ method, path, body });
        return reply(method, path, body);
      };
      return { getJson: (path) => run("GET", path), send: (method, path, body) => run(method, path, body) };
    },
  });
  async function call(method, path, body, raw) {
    const headers = { origin, cookie: "aa_session=staff" };
    if (body !== undefined || raw !== undefined) headers["Content-Type"] = "application/json";
    const response = await handle(
      new Request(`${origin}/api/${path}`, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }),
      path.split("/"),
    );
    return { status: response.status, body: await response.json().catch(() => null) };
  }
  return { call, calls };
}

/** A backend with a published document: the draft detail, the export, and a write that answers `ContentDraft`. */
const published = (method, path) => {
  if (path === `${base}/draft` && method === "GET") return detail({ publishedVersion: 2 });
  if (path === `${base}/export`) return exported();
  if (path === `${base}/publish`)
    return { name: "aviation-community", version: 3, previousVersion: 2, sha256: "b".repeat(64), byteSize: 10, draftVersion: 4, changeCount: 1, manifestVersion: "m" };
  return draft({ publishedVersion: 2, draftVersion: 4 });
};

const upsert = { op: "upsertEntry", ...entry, description: "Line one.\r\n\r\nLine two." };

test("the routes are staff routes, every write is a mutation, and mock roles never reach the backend", async () => {
  assert.equal(communityRoutes.length, 6);
  for (const r of communityRoutes) {
    assert.equal(r.audience, "staff", r.path);
    assert.equal(!!r.mutation, r.method !== "GET", r.path);
  }
  const mock = harness({ roles: { status: "ok", roles: [adminRow], source: "mock" } });
  for (const [method, path, body] of [
    ["GET", "admin/aviation-community"],
    ["PATCH", "admin/aviation-community", { draftVersion: 1, operations: [{ op: "removeEntry", id: "x" }] }],
    ["POST", "admin/aviation-community/discard", { draftVersion: 1 }],
    ["POST", "admin/aviation-community/publish", { draftVersion: 1 }],
    ["GET", "admin/aviation-community/export"],
    ["POST", "admin/aviation-community/import", { draftVersion: 1, file: exported() }],
  ]) {
    const res = await mock.call(method, path, body);
    assert.deepEqual([res.status, res.body.code], [404, "COMMUNITY_UNAVAILABLE"], `${method} ${path}`);
  }
  const member = harness({ roles: { status: "ok", roles: [{ ...adminRow, role: "photographer" }] } });
  assert.equal((await member.call("GET", "admin/aviation-community")).status, 403);
  assert.equal(mock.calls.length + member.calls.length, 0);
});

test("the read gives the draft body and, once published, what is live through export", async () => {
  const first = harness({ reply: () => detail() });
  const before = await first.call("GET", "admin/aviation-community");
  assert.equal(before.status, 200);
  assert.deepEqual(before.body, {
    draft: { entries: [entry] },
    draftVersion: 3,
    publishedVersion: null,
    changed: true,
    live: null,
    liveVersion: null,
    livePublishedAt: null,
  });
  assert.deepEqual(first.calls.map((c) => c.path), [`${base}/draft`], "no export before the first publish");
  const after = await harness({ reply: published }).call("GET", "admin/aviation-community");
  assert.deepEqual([after.body.live, after.body.liveVersion, after.body.livePublishedAt], [{ entries: [entry] }, 2, "2026-12-08T10:00:00.000Z"]);
  const extra = await harness({ reply: () => ({ ...detail(), extra: 1 }) }).call("GET", "admin/aviation-community");
  assert.deepEqual([extra.status, extra.body.extra], [200, undefined], "extra key tolerated and stripped");
  assert.equal((await harness({ reply: () => detail({ name: "faq" }) }).call("GET", "admin/aviation-community")).status, 502);
  const offContract = (over) => harness({ reply: () => detail({ body: doc([{ ...entry, ...over }]) }) }).call("GET", "admin/aviation-community");
  assert.equal((await offContract({ category: "other" })).status, 502, "unknown category");
  assert.equal((await offContract({ links: [{ label: "x", url: "http://example.com" }] })).status, 502, "http link");
  assert.equal((await offContract({ featured: "yes" })).status, 502);
});

test("a change is one checked operation with the draft version, followed by a fresh read", async () => {
  const { call, calls } = harness({ reply: published });
  const res = await call("PATCH", "admin/aviation-community", { draftVersion: 3, operations: [upsert] });
  assert.equal(res.status, 200);
  assert.deepEqual(calls.map((c) => [c.method, c.path]), [
    ["PATCH", `${base}/draft`],
    ["GET", `${base}/draft`],
    ["GET", `${base}/export`],
  ]);
  assert.deepEqual(calls[0].body, { draftVersion: 3, operations: [upsert] }, "sent as typed; the backend normalises");
  const moved = await call("PATCH", "admin/aviation-community", { draftVersion: 4, operations: [{ op: "moveEntry", id: "one", position: 199 }] });
  assert.equal(moved.status, 200);
  for (const bad of [
    { draftVersion: 3, operations: [] },
    { draftVersion: 3, operations: [{ ...upsert, name: "two\nlines" }] },
    { draftVersion: 3, operations: [{ ...upsert, description: "a‮b" }] },
    { draftVersion: 3, operations: [{ ...upsert, category: "other" }] },
    { draftVersion: 3, operations: [{ ...upsert, links: [{ label: "x", url: "http://example.com" }] }] },
    { draftVersion: 3, operations: [{ ...upsert, links: Array.from({ length: 6 }, () => link) }] },
    { draftVersion: 3, operations: [{ ...upsert, links: [{ ...link, extra: 1 }] }] },
    { draftVersion: 3, operations: [{ ...upsert, featured: "yes" }] },
    { draftVersion: 3, operations: [{ ...upsert, id: "Not An Id" }] },
    { draftVersion: 3, operations: [{ op: "moveEntry", id: "one", position: 200 }] },
    { draftVersion: 3, operations: [{ op: "removeEntry", id: "one", extra: 1 }] },
    { draftVersion: -1, operations: [{ op: "removeEntry", id: "x" }] },
    { draftVersion: 3, operations: [{ op: "removeEntry", id: "x" }], extra: 1 },
  ]) {
    const refused = await harness({ reply: published }).call("PATCH", "admin/aviation-community", bad);
    assert.deepEqual([refused.status, refused.body.code], [400, "INVALID_REQUEST"], JSON.stringify(bad));
  }
});

test("refusals: conflict, nothing to publish, the backend's reason, rate limit, too large", async () => {
  const fail = (status, code, errors, detail, retry) =>
    harness({
      reply: () => {
        throw new BackendError(status, code, retry, errors, detail);
      },
    });
  const patch = { draftVersion: 3, operations: [{ op: "removeEntry", id: "one" }] };
  let res = await fail(409, "version_conflict").call("PATCH", "admin/aviation-community", patch);
  assert.deepEqual([res.status, res.body.code], [409, "VERSION_CONFLICT"]);
  res = await fail(409, "nothing_to_publish").call("POST", "admin/aviation-community/publish", { draftVersion: 3 });
  assert.deepEqual([res.status, res.body.code], [422, "NOTHING_TO_PUBLISH"], "a refusal, not another editor's conflict");
  res = await fail(422, "content_invalid", [], "operations[0]: position past the end").call("PATCH", "admin/aviation-community", patch);
  assert.deepEqual([res.status, res.body.code, res.body.errors], [422, "CONTENT_INVALID", ["operations[0]: position past the end"]]);
  res = await fail(404, "not_found").call("GET", "admin/aviation-community/export");
  assert.deepEqual([res.status, res.body.code], [404, "NOT_FOUND"]);
  res = await fail(401, "unauthorized").call("GET", "admin/aviation-community");
  assert.equal(res.status, 401);
  res = await fail(429, "rate_limited", undefined, undefined, 5).call("PATCH", "admin/aviation-community", patch);
  assert.deepEqual([res.status, res.body.retryAfter], [429, 5]);
  res = await fail(503, "busy").call("GET", "admin/aviation-community");
  assert.deepEqual([res.status, res.body.code], [503, "BACKEND_UNAVAILABLE"]);
  res = await fail(418, "teapot").call("GET", "admin/aviation-community");
  assert.deepEqual([res.status, res.body.code], [502, "BACKEND_CONTRACT"]);
  const big = harness({ reply: published });
  res = await big.call("PATCH", "admin/aviation-community", undefined, JSON.stringify({ draftVersion: 3, operations: [], pad: "x".repeat(17000) }));
  assert.deepEqual([res.status, res.body.code], [413, "TOO_LARGE"]);
  assert.equal(big.calls.length, 0);
});

test("discard, publish, export and import call their backend routes; import takes a large file", async () => {
  const { call, calls } = harness({ reply: published });
  assert.equal((await call("POST", "admin/aviation-community/discard", { draftVersion: 3 })).status, 200);
  assert.equal((await call("POST", "admin/aviation-community/publish", { draftVersion: 4, note: "Client copy" })).status, 200);
  const file = await call("GET", "admin/aviation-community/export");
  assert.deepEqual(file.body, exported());
  const imported = await call("POST", "admin/aviation-community/import", { draftVersion: 4, file: { ...exported(), pad: "x".repeat(40000) } });
  assert.equal(imported.status, 200, "more than 16 KB passes on the import route; the backend checks the file");
  const writes = calls.filter((c) => c.method !== "GET");
  assert.deepEqual(writes.map((c) => c.path), [`${base}/draft/discard`, `${base}/publish`, `${base}/import`]);
  assert.deepEqual(writes[1].body, { draftVersion: 4, note: "Client copy" });
  assert.equal(writes[2].body.file.pad.length, 40000, "the file is passed on as read");
  const before = calls.length;
  const huge = await call("POST", "admin/aviation-community/import", undefined, JSON.stringify({ draftVersion: 4, file: { pad: "x".repeat(3 * 1024 * 1024) } }));
  assert.deepEqual([huge.status, huge.body.code], [413, "TOO_LARGE"], "over 3 MB is refused here");
  assert.equal(calls.length, before, "and never reaches the backend");
  assert.equal((await call("POST", "admin/aviation-community/import", { draftVersion: 4, file: "nope" })).status, 400);
  assert.equal((await call("POST", "admin/aviation-community/publish", { draftVersion: 4, acknowledgeCardRemoval: true })).status, 400);
});

// ===== Browser source =====

test("the source sends one operation per action and maps the draft session's outcomes", async () => {
  const sent = [];
  const state = { draft: { entries: [entry] }, draftVersion: 4, live: null, liveVersion: null, livePublishedAt: null, changed: true };
  const outcomes = [{ kind: "ok", body: state }, { kind: "conflict", message: "x" }, { kind: "blocked", status: 401 }, { kind: "stale" }, { kind: "inactive", message: "gone" }];
  const source = createCommunitySource(async (method, url, payload) => {
    sent.push([method, url, payload]);
    return outcomes.shift();
  });
  const ok = await source.change({ op: "removeEntry", id: "one" }, 3);
  assert.equal(ok.kind, "ok");
  assert.equal(ok.value.draftVersion, 4);
  assert.deepEqual(sent[0], ["PATCH", "/api/admin/aviation-community", { draftVersion: 3, operations: [{ op: "removeEntry", id: "one" }] }]);
  assert.equal((await source.publish(4)).kind, "conflict");
  assert.deepEqual(await source.discard(4), { kind: "blocked", status: 401 });
  assert.equal((await source.load()).kind, "stale");
  assert.deepEqual(await source.load(), { kind: "inactive", message: "gone" });
  assert.equal(communityStateOf({ draft: "x" }), null);
  const text = JSON.stringify(exported());
  assert.deepEqual(readCommunityExport(text)?.doc, { entries: [entry] });
  assert.equal(readCommunityExport("{"), null);
  assert.equal(readCommunityExport(JSON.stringify({ ...exported(), kind: "faq-export" })), null);
  assert.equal(readCommunityExport(JSON.stringify({ ...exported(), entries: [null] })), null, "malformed entries are refused, not thrown on");
  assert.equal(readCommunityExport(JSON.stringify({ ...exported(), entries: [{ id: "a", name: "A" }] })), null);
  const refused = await createCommunitySource(async () => assert.fail("nothing is sent")).importFromDev("not json", 4);
  assert.equal(refused.kind, "refused");
});

test("a write that was done stays done when the read after it fails, and the source reads again", async () => {
  const { call } = harness({
    reply: (method, path) => {
      if (method === "POST" && path === `${base}/publish`) return published(method, path);
      throw new BackendError(429, "rate_limited", 5);
    },
  });
  const res = await call("POST", "admin/aviation-community/publish", { draftVersion: 3 });
  assert.deepEqual([res.status, res.body], [200, { saved: true }]);
  const outcomes = [{ kind: "ok", body: { saved: true } }, { kind: "refused", status: 429, message: "busy", errors: [] }];
  const after = await createCommunitySource(async () => outcomes.shift()).publish(3);
  assert.equal(after.kind, "refused");
  assert.match(after.message, /^Saved\./);
});

test("publish note limit counts code points, not UTF-16 units", () => {
  const plane = "\u{1F6E9}";
  assert.ok(community.communityPublishRequestSchema.safeParse({ draftVersion: 1, note: plane.repeat(300) }).success);
  assert.ok(!community.communityPublishRequestSchema.safeParse({ draftVersion: 1, note: plane.repeat(301) }).success);
});
