// The Game documents desk on the game backend (openapi 0.40.0): the gate, what the routes send, how refusals come back and the
// pure change list. The backend is a fake that records each call.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BackendError } from "../lib/request/backend.ts";
import { documentChanges, hasCardRemoval } from "../lib/documents-desk.ts";
import { documentRoutes } from "../lib/request/documents-routes.ts";
import { resolvePrincipal } from "../lib/request/principal.ts";
import { dispatch } from "../lib/request/router.ts";
import { XLSX_MIME } from "../lib/request/xlsx-upload.ts";

const project = "demo-airplane-games";
const origin = "http://site.test";
const adminRow = { role: "admin", state: "active", revision: 1, requestedAt: "2026-11-01T00:00:00.000Z", decidedAt: "2026-11-02T00:00:00.000Z" };
const hash = "a".repeat(64);

const draft = (over = {}) => ({
  name: "clipper-cards",
  publishedVersion: 2,
  draftVersion: 5,
  changed: true,
  edits: { names: {} },
  changeCount: 1,
  changes: [{ kind: "card-removed", key: "military:x" }],
  ...over,
});
const plan = (over = {}) => ({
  publishedVersion: 3,
  draftVersion: 4,
  counts: { rows: 28, awardsChanged: 1, awardsUnchanged: 27, fieldChanges: 2 },
  planHash: hash,
  requiresConfirm: true,
  awards: [{ id: "a1", changes: [{ field: "thresholdCell", from: "10", to: "15 Boeing + 15 Airbus" }], targetNeedsRuling: true }],
  warnings: [{ row: 4, level: "warning", message: "Threshold is not one number." }],
  ...over,
});

function harness({ reply = () => ({}), status = 200, roles = { status: "ok", roles: [adminRow] } } = {}) {
  const calls = [];
  const handle = dispatch(documentRoutes, {
    principal: (request) =>
      resolvePrincipal(request.headers, {
        verifier: {
          verify: async () => ({ userId: `firebase:${project}:editor`, email: "editor@example.com", fullName: null, emailVerified: true, expiresAt: 9999999999, authTime: 1 }),
        },
        cookieName: "aa_session",
        roles: async () => roles,
        projectId: project,
        demoUid: "demo-uid",
      }),
    backend: () => {
      const run = async (method, path, body, contentType, options) => {
        calls.push({ method, path, body, contentType, options });
        return reply(method, path, body);
      };
      return {
        getJson: (path) => run("GET", path),
        send: (method, path, body, contentType, options) => run(method, path, body, contentType, options),
        sendWithStatus: async (method, path, body, contentType, options) => ({ status, body: await run(method, path, body, contentType, options) }),
      };
    },
  });
  async function call(method, path, body, headers = {}) {
    const all = { origin, cookie: "aa_session=staff", ...headers };
    if (body !== undefined && !all["Content-Type"]) all["Content-Type"] = "application/json";
    const raw = body === undefined || body instanceof Uint8Array ? body : JSON.stringify(body);
    const response = await handle(new Request(`${origin}/api/${path}`, { method, headers: all, body: raw }), path.split("?")[0].split("/"));
    return { status: response.status, body: await response.json().catch(() => null), headers: response.headers };
  }
  return { call, calls };
}
const xlsx = { "Content-Type": XLSX_MIME, "X-File-Name": "Field Awards é.xlsx" };
const sheet = new Uint8Array([80, 75, 3, 4]);
const throws = (error) => () => {
  throw error;
};

test("routes are staff routes, writes are mutations, the literal import path comes first", () => {
  assert.equal(documentRoutes.length, 5);
  for (const r of documentRoutes) {
    assert.equal(r.audience, "staff", r.path);
    assert.equal(!!r.mutation, r.method !== "GET", r.path);
  }
  assert.ok(documentRoutes.findIndex((r) => r.path.endsWith("field-awards/imports")) < documentRoutes.findIndex((r) => r.path.includes(":name")));
});

test("mock roles: 404 DOCUMENTS_UNAVAILABLE and no backend call", async () => {
  const mock = harness({ roles: { status: "ok", roles: [adminRow], source: "mock" } });
  for (const [method, path, body, headers] of [
    ["GET", "admin/documents"],
    ["GET", "admin/documents/clipper-cards/draft"],
    ["POST", "admin/documents/clipper-cards/discard", { draftVersion: 1 }],
    ["POST", "admin/documents/clipper-cards/publish", { draftVersion: 1 }],
    ["POST", "admin/documents/field-awards/imports?dryRun=true", sheet, xlsx],
  ]) {
    const res = await mock.call(method, path, body, headers);
    assert.deepEqual([res.status, res.body.code], [404, "DOCUMENTS_UNAVAILABLE"], `${method} ${path}`);
  }
  assert.equal(mock.calls.length, 0);
});

// The router's staff admission answers these before the route's own gate runs.
test("gate: not connected, roles unavailable, not staff", async () => {
  for (const [roles, expected] of [
    [{ status: "not-connected" }, [503, "ROLES_UNAVAILABLE"]],
    [{ status: "unavailable" }, [503, "ROLES_UNAVAILABLE"]],
    [{ status: "ok", roles: [] }, [403, undefined]],
  ]) {
    const h = harness({ roles });
    const res = await h.call("GET", "admin/documents");
    assert.deepEqual([res.status, res.body.code], expected);
    assert.equal(h.calls.length, 0);
  }
});

test("the list and a draft are read, with edits and body dropped", async () => {
  const h = harness({ reply: (m, p) => (p.endsWith("/documents") ? { documents: [draft()] } : draft({ body: { big: 1 } })) });
  const list = await h.call("GET", "admin/documents");
  assert.equal(list.status, 200);
  assert.equal(list.body.documents[0].edits, undefined);
  const one = await h.call("GET", "admin/documents/clipper-cards/draft");
  assert.equal(h.calls[1].path, "/v1/admin/content/documents/clipper-cards/draft");
  assert.deepEqual([one.status, one.body.body, one.body.edits], [200, undefined, undefined]);
  const query = await h.call("GET", "admin/documents?x=1");
  assert.equal(query.status, 400);
});

test("faq and unknown names are refused with 404 and no backend call", async () => {
  const h = harness({ reply: () => draft() });
  for (const name of ["faq", "nope", "FIELD-AWARDS"]) {
    for (const [method, path, body] of [
      ["GET", `admin/documents/${name}/draft`],
      ["POST", `admin/documents/${name}/discard`, { draftVersion: 1 }],
      ["POST", `admin/documents/${name}/publish`, { draftVersion: 1 }],
    ]) {
      const res = await h.call(method, path, body);
      assert.deepEqual([res.status, res.body.code], [404, "NOT_FOUND"], `${method} ${path}`);
    }
  }
  assert.equal(h.calls.length, 0);
});

test("an answer for another document, or off the contract, is refused", async () => {
  const wrong = harness({ reply: () => draft({ name: "field-awards" }) });
  assert.equal((await wrong.call("GET", "admin/documents/clipper-cards/draft")).status, 502);
  const faq = harness({ reply: () => draft({ name: "faq" }) });
  assert.equal((await faq.call("GET", "admin/documents/clipper-cards/draft")).status, 502);
  const odd = harness({ reply: () => ({ documents: "x" }) });
  assert.equal((await odd.call("GET", "admin/documents")).status, 502);
  const kind = harness({ reply: () => draft({ changes: [{ kind: "weird", key: "k" }] }) });
  assert.equal((await kind.call("GET", "admin/documents/clipper-cards/draft")).status, 502);
});

test("discard sends only the version, then answers a fresh read", async () => {
  const h = harness({ reply: () => draft({ draftVersion: 6, changes: [], changeCount: 0 }) });
  const res = await h.call("POST", "admin/documents/clipper-cards/discard", { draftVersion: 5 });
  assert.equal(res.status, 200);
  assert.deepEqual(h.calls.map((c) => [c.method, c.path]), [
    ["POST", "/v1/admin/content/documents/clipper-cards/draft/discard"],
    ["GET", "/v1/admin/content/documents/clipper-cards/draft"],
  ]);
  assert.deepEqual(h.calls[0].body, { draftVersion: 5 });
  assert.equal(res.body.draftVersion, 6);
  for (const body of [{}, { draftVersion: -1 }, { draftVersion: "5" }, { draftVersion: 5, note: "x" }]) {
    const bad = await h.call("POST", "admin/documents/clipper-cards/discard", body);
    assert.deepEqual([bad.status, bad.body.code], [400, "INVALID_REQUEST"], JSON.stringify(body));
  }
  assert.equal(h.calls.length, 2);
});

const published = { name: "clipper-cards", version: 3, previousVersion: 2, sha256: hash, byteSize: 10, draftVersion: 6, changeCount: 1, manifestVersion: "m1" };

test("publish forwards the note and the Card removal acknowledgement, strictly", async () => {
  const h = harness({ reply: (m) => (m === "POST" ? published : draft({ changes: [], changeCount: 0, publishedVersion: 3 })) });
  const body = { draftVersion: 5, note: "Retired a Card", acknowledgeCardRemoval: true };
  const res = await h.call("POST", "admin/documents/clipper-cards/publish", body);
  assert.equal(res.status, 200);
  assert.deepEqual(h.calls[0].body, body);
  assert.equal(h.calls[0].path, "/v1/admin/content/documents/clipper-cards/publish");
  for (const bad of [{}, { draftVersion: 5, note: "" }, { draftVersion: 5, note: "x".repeat(301) }, { draftVersion: 5, acknowledgeCardRemoval: false }, { draftVersion: 5, extra: 1 }]) {
    const r = await h.call("POST", "admin/documents/clipper-cards/publish", bad);
    assert.deepEqual([r.status, r.body.code], [400, "INVALID_REQUEST"], JSON.stringify(bad));
  }
  assert.equal(h.calls.length, 2);
});

test("after a write whose re-read fails the answer is saved:true; a bad publish answer is refused", async () => {
  const h = harness({
    reply: (m) => {
      if (m === "GET") throw new BackendError(503, "service_unavailable");
      return published;
    },
  });
  const res = await h.call("POST", "admin/documents/clipper-cards/publish", { draftVersion: 5 });
  assert.deepEqual([res.status, res.body], [200, { saved: true }]);
  const odd = harness({ reply: () => ({ version: 3 }) });
  assert.equal((await odd.call("POST", "admin/documents/clipper-cards/publish", { draftVersion: 5 })).status, 502);
});

test("publish and discard refusals: conflict reloads, nothing_to_publish does not, content_invalid passes the reason", async () => {
  for (const [error, expected] of [
    [new BackendError(409, "version_conflict"), [409, "VERSION_CONFLICT"]],
    [new BackendError(409, "nothing_to_publish"), [409, "NOTHING_TO_PUBLISH"]],
    [new BackendError(400, "invalid_request"), [400, "INVALID_REQUEST"]],
    [new BackendError(401, "unauthorized"), [401, "SIGNED_OUT"]],
    [new BackendError(403, "forbidden"), [403, "FORBIDDEN"]],
    [new BackendError(404, "not_found"), [404, "NOT_FOUND"]],
    [new BackendError(429, "rate_limited", 3), [429, "RATE_LIMITED"]],
    [new BackendError(500, "boom"), [503, "BACKEND_UNAVAILABLE"]],
  ]) {
    const h = harness({ reply: throws(error) });
    const res = await h.call("POST", "admin/documents/clipper-cards/publish", { draftVersion: 5 });
    assert.deepEqual([res.status, res.body.code], expected, error.code);
    if (res.status === 429) assert.equal(res.headers.get("Retry-After"), "3");
  }
  const nothing = harness({ reply: throws(new BackendError(409, "nothing_to_publish")) });
  const n = await nothing.call("POST", "admin/documents/field-awards/publish", { draftVersion: 5 });
  assert.notEqual(n.body.code, "VERSION_CONFLICT");
  const invalid = harness({ reply: throws(new BackendError(422, "content_invalid", undefined, [], "A Card would be removed.")) });
  const r = await invalid.call("POST", "admin/documents/clipper-cards/publish", { draftVersion: 5 });
  assert.deepEqual([r.status, r.body.code, r.body.errors], [422, "CONTENT_INVALID", ["A Card would be removed."]]);
  const stored = await invalid.call("GET", "admin/documents/clipper-cards/draft");
  assert.deepEqual([stored.status, stored.body.code], [422, "CONTENT_INVALID"]);
});

test("import: a dry run and an apply both go to the backend with the xlsx body and a safe file name", async () => {
  const h = harness({ reply: () => ({ dryRun: true, ...plan() }) });
  const dry = await h.call("POST", "admin/documents/field-awards/imports?dryRun=true", sheet, xlsx);
  assert.equal(dry.status, 200);
  assert.equal(dry.body.awards[0].targetNeedsRuling, true);
  assert.equal(h.calls[0].path, "/v1/admin/content/documents/field-awards/imports?dryRun=true");
  assert.equal(h.calls[0].contentType, XLSX_MIME);
  assert.deepEqual([...h.calls[0].body], [...sheet]);
  assert.equal(h.calls[0].options.fileName, "Field Awards _.xlsx");
  assert.equal(h.calls[0].options.timeoutMs, 30000);

  const both = await h.call("POST", `admin/documents/field-awards/imports?dryRun=true&confirm=${hash}`, sheet, xlsx);
  assert.deepEqual([both.status, both.body.code], [400, "INVALID_REQUEST"]);
  for (const q of ["confirm=nothex", "dryRun=maybe", "x=1"]) {
    const bad = await h.call("POST", `admin/documents/field-awards/imports?${q}`, sheet, xlsx);
    assert.equal(bad.status, 400, q);
  }
  const wrong = await h.call("POST", "admin/documents/field-awards/imports?dryRun=true", sheet, { "Content-Type": "text/csv" });
  assert.deepEqual([wrong.status, wrong.body.code], [415, "UNSUPPORTED_TYPE"]);
  assert.equal(h.calls.length, 1);

  const apply = harness({ status: 201, reply: () => ({ applied: true, ...plan(), file: { fileName: "f.xlsx", sha256: hash, byteSize: 4, blobKey: "imports/field-awards/x.xlsx" } }) });
  const ok = await apply.call("POST", `admin/documents/field-awards/imports?confirm=${hash}`, sheet, xlsx);
  assert.deepEqual([ok.status, ok.body.applied], [201, true]);
  assert.equal(ok.body.file?.blobKey, undefined, "the backend storage path never reaches the browser");
  assert.equal(apply.calls[0].path, `/v1/admin/content/documents/field-awards/imports?confirm=${hash}`);
});

test("an apply without confirm is forwarded as is (a sheet that changes nothing)", async () => {
  const h = harness({ reply: () => ({ applied: false, ...plan({ requiresConfirm: false, awards: [], warnings: [] }) }) });
  const res = await h.call("POST", "admin/documents/field-awards/imports", sheet, xlsx);
  assert.deepEqual([res.status, res.body.applied], [200, false]);
  assert.equal(h.calls[0].path, "/v1/admin/content/documents/field-awards/imports");
});

test("import answers off the contract are refused", async () => {
  const dryAsApply = harness({ reply: () => ({ applied: false, ...plan() }) });
  assert.equal((await dryAsApply.call("POST", "admin/documents/field-awards/imports?dryRun=true", sheet, xlsx)).status, 502);
  const written200 = harness({ reply: () => ({ applied: true, ...plan() }) });
  assert.equal((await written200.call("POST", `admin/documents/field-awards/imports?confirm=${hash}`, sheet, xlsx)).status, 502);
  const neither = harness({ reply: () => plan() });
  assert.equal((await neither.call("POST", `admin/documents/field-awards/imports?confirm=${hash}`, sheet, xlsx)).status, 502);
  const badHash = harness({ reply: () => ({ dryRun: true, ...plan({ planHash: "x" }) }) });
  assert.equal((await badHash.call("POST", "admin/documents/field-awards/imports?dryRun=true", sheet, xlsx)).status, 502);
});

test("import refusals: the report reaches the browser, plan_changed, confirm required, busy", async () => {
  const report = [
    { row: 0, level: "error", message: "An award is missing from the sheet." },
    { row: 7, id: "x", level: "conflict", message: "Not an award we have." },
  ];
  const invalid = harness({ reply: throws(new BackendError(422, "import_invalid", undefined, [], "", { error: {}, report })) });
  const res = await invalid.call("POST", "admin/documents/field-awards/imports?dryRun=true", sheet, xlsx);
  assert.deepEqual([res.status, res.body.code], [422, "IMPORT_INVALID"]);
  assert.deepEqual(res.body.errors, ["The whole file, error: An award is missing from the sheet.", "Row 7 (x), conflict: Not an award we have."]);

  for (const [error, expected] of [
    [new BackendError(409, "plan_changed"), [409, "PLAN_CHANGED"]],
    [new BackendError(422, "import_invalid"), [422, "CONFIRM_REQUIRED"]],
    [new BackendError(422, "content_invalid", undefined, [], "Stored draft is invalid."), [422, "CONTENT_INVALID"]],
    [new BackendError(413, "invalid_request"), [413, "TOO_LARGE"]],
    [new BackendError(400, "invalid_request", undefined, [], "No Threshold header."), [400, "INVALID_REQUEST"]],
    [new BackendError(503, "service_unavailable", 7), [503, "BUSY"]],
    [new BackendError(503, "storage_unavailable"), [503, "BACKEND_UNAVAILABLE"]],
  ]) {
    const h = harness({ reply: throws(error) });
    const r = await h.call("POST", `admin/documents/field-awards/imports?confirm=${hash}`, sheet, xlsx);
    assert.deepEqual([r.status, r.body.code], expected, error.code);
    if (expected[1] === "BUSY") assert.equal(r.headers.get("Retry-After"), "7");
  }
});

test("documentChanges: Field Awards", () => {
  const lines = documentChanges([
    { kind: "award", key: "a1", field: "title", from: "Old", to: "New" },
    { kind: "award", key: "a2", field: "target", from: 10, to: 15 },
    { kind: "award", key: "a3", field: "hidden", from: false, to: true },
  ]);
  assert.deepEqual(lines, [
    'Award a1: title changed from "Old" to "New".',
    "Award a2: target changed from 10 to 15.",
    "Award a3: hidden from players.",
  ]);
});

test("documentChanges: Clipper Cards", () => {
  const changes = [
    { kind: "card-added", key: "k1" },
    { kind: "card-removed", key: "k2" },
    { kind: "card-renamed", key: "k3", from: "A", to: "B" },
    { kind: "card-items", key: "k4", from: ["x"], to: ["x", "y"] },
  ];
  const lines = documentChanges(changes);
  assert.equal(lines[0], "Card added: k1.");
  assert.match(lines[1], /^Card removed: k2\. Players who already hold it keep it/);
  assert.equal(lines[2], 'Card k3 renamed from "A" to "B".');
  assert.equal(lines[3], "Card k4: its Military items changed, from 1 to 2.");
  assert.equal(hasCardRemoval(changes), true);
  assert.equal(hasCardRemoval(changes.filter((c) => c.kind !== "card-removed")), false);
});

test("documentChanges: Aircraft Tags, and a truncated list", () => {
  const lines = documentChanges(
    [
      { kind: "tags", key: "c1", from: ["piston", "heavy"], to: ["heavy", "vtol"], removedClientTags: ["piston"] },
      { kind: "tags", key: "c2", from: [], to: [] },
    ],
    205,
  );
  assert.equal(lines[0], "Tags on c1: added vtol; removed piston. Removes client-supplied tags: piston.");
  assert.equal(lines[1], "Tags on c2: changed.");
  assert.equal(lines[2], "And 203 more changes that are not listed here.");
  assert.deepEqual(documentChanges([]), []);
});

test("document publish note limit counts code points, not UTF-16 units", async () => {
  const { documentPublishRequestSchema } = await import("../lib/request/documents.ts");
  const plane = "\u{1F6E9}";
  assert.ok(documentPublishRequestSchema.safeParse({ draftVersion: 1, note: plane.repeat(300) }).success);
  assert.ok(!documentPublishRequestSchema.safeParse({ draftVersion: 1, note: plane.repeat(301) }).success);
});
