// The Content sheets desk on the game backend (AD-CNT-08, AD-CNT-07, openapi 0.40.0): the gate, what the routes send, how
// refusals and off-contract answers come back, and the export download. The backend is a fake that records each call.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BackendError } from "../lib/request/backend.ts";
import { XLSX_MIME } from "../lib/request/content-sheet.ts";
import { contentSheetRoutes } from "../lib/request/content-sheet-routes.ts";
import { resolvePrincipal } from "../lib/request/principal.ts";
import { dispatch } from "../lib/request/router.ts";

const project = "demo-airplane-games";
const origin = "http://site.test";
const adminRow = { role: "admin", state: "active", revision: 1, requestedAt: "2026-11-01T00:00:00.000Z", decidedAt: "2026-11-02T00:00:00.000Z" };
const hash = "a".repeat(64);
const summary = {
  id: "7c1f6b52-1111-4222-8333-444455556666",
  module: "identifier",
  fileName: "x.xlsx",
  sha256: hash,
  byteSize: 4,
  created: 1,
  updated: 0,
  unchanged: 0,
  retired: 0,
  createdAt: "2026-12-08T10:00:00.000Z",
};
const plan = (over = {}) => ({
  dryRun: true,
  replay: false,
  kind: "client_sheet",
  counts: { created: 1, updated: 1, unchanged: 0, retired: 1 },
  planHash: hash,
  requiresConfirm: true,
  rows: [{ row: 2, id: "ai-a1", action: "update", diff: [{ field: "answer", from: "A", to: "B" }] }],
  retirements: [{ id: "ai-a9", naturalKey: "ai-a9" }],
  warnings: [{ row: 3, level: "warning", message: "Left out: empty answer." }],
  ...over,
});

function harness({ reply = () => ({}), status = 200, file, roles = { status: "ok", roles: [adminRow] }, at = origin } = {}) {
  const calls = [];
  const handle = dispatch(contentSheetRoutes, {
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
    backend: () => ({
      sendWithStatus: async (method, path, body, contentType, options) => {
        calls.push({ method, path, body, contentType, options });
        return { status, body: await reply() };
      },
      getFile: async (path, accept, options) => {
        calls.push({ method: "GET", path, accept, options });
        return typeof file === "function" ? file() : file;
      },
    }),
  });
  async function call(method, path, body, headers = {}) {
    const all = { origin: at, cookie: "aa_session=staff", ...headers };
    const response = await handle(new Request(`${at}/api/${path}`, { method, headers: all, body }), path.split("?")[0].split("/"));
    return { status: response.status, headers: response.headers, response, body: await response.clone().json().catch(() => null) };
  }
  return { call, calls };
}
const xlsx = { "Content-Type": XLSX_MIME, "X-File-Name": "Sheet é.xlsx" };
const sheet = new Uint8Array([80, 75, 3, 4]);
const imports = (m = "identifier") => `admin/content-sheets/${m}/imports`;

test("the content sheet routes are staff routes and only the import is a mutation", () => {
  assert.equal(contentSheetRoutes.length, 2);
  for (const r of contentSheetRoutes) {
    assert.equal(r.audience, "staff", r.path);
    assert.equal(!!r.mutation, r.method === "POST", r.path);
  }
});

test("with mock roles every route says why and makes no backend call", async () => {
  const h = harness({ roles: { status: "ok", roles: [adminRow], source: "mock" } });
  for (const [method, path, body, headers] of [
    ["POST", `${imports()}?dryRun=true`, sheet, xlsx],
    ["GET", "admin/content-sheets/identifier/export"],
  ]) {
    const res = await h.call(method, path, body, headers);
    assert.deepEqual([res.status, res.body.code], [404, "CONTENT_SHEETS_UNAVAILABLE"], path);
  }
  assert.equal(h.calls.length, 0);
});

test("an unknown module is 404 and no backend call is made", async () => {
  const h = harness();
  const a = await h.call("POST", `${imports("tail-identifier")}?dryRun=true`, sheet, xlsx);
  const b = await h.call("GET", "admin/content-sheets/tail-identifier/export");
  assert.deepEqual([a.status, a.body.code, b.status, b.body.code], [404, "NOT_FOUND", 404, "NOT_FOUND"]);
  assert.equal(h.calls.length, 0);
});

test("the desk's modules are exactly the contract's importable ones, matching included", async () => {
  const { readFileSync } = await import("node:fs");
  const { contentSheetModules } = await import("../lib/content-sheet-desk.ts");
  const yaml = readFileSync(new URL("../contracts/openapi.yaml", import.meta.url), "utf8");
  const served = /Only modules with an import mapping are served \(today ([^;)]*)(?:; planned, T56: also ([^;)]*?)(?:, see[^)]*)?)?\)/.exec(yaml);
  assert.ok(served, "module list in the contract");
  const ids = (text) => [...(text ?? "").matchAll(/`([a-z-]+)`/g)].map((m) => m[1]);
  assert.deepEqual(ids(served[2]), ["runway-identifier"], "the planned addition");
  assert.deepEqual([...ids(served[1]), ...ids(served[2])].sort(), [...contentSheetModules].sort());
  for (const id of ["atc-match", "call-sign-match", "runway-identifier"]) {
    const h = harness({ reply: () => plan() });
    const res = await h.call("POST", `${imports(id)}?dryRun=true`, sheet, xlsx);
    assert.equal(res.status, 200, id);
    assert.equal(h.calls[0].path, `/v1/admin/content/${id}/imports?dryRun=true`);
  }
});

test("a dry run is forwarded with dryRun=true and the plan comes back, with unknown keys dropped", async () => {
  const h = harness({ reply: () => ({ ...plan(), extra: 1 }) });
  const res = await h.call("POST", `${imports("code-search")}?dryRun=true`, sheet, xlsx);
  assert.equal(res.status, 200);
  assert.equal(res.body.extra, undefined);
  assert.equal(res.body.planHash, hash);
  assert.equal(h.calls[0].path, "/v1/admin/content/code-search/imports?dryRun=true");
  assert.equal(h.calls[0].contentType, XLSX_MIME);
  assert.deepEqual([...h.calls[0].body], [...sheet]);
  assert.equal(h.calls[0].options.fileName, "Sheet _.xlsx");
});

test("a dry run that would replay answers with the receipt and no plan", async () => {
  const h = harness({ reply: () => ({ dryRun: true, replay: true, import: summary }) });
  const res = await h.call("POST", `${imports()}?dryRun=true`, sheet, xlsx);
  assert.deepEqual([res.status, res.body.replay, res.body.planHash], [200, true, undefined]);
});

test("dryRun=true together with confirm is refused before any backend call", async () => {
  const h = harness();
  const res = await h.call("POST", `${imports()}?dryRun=true&confirm=${hash}`, sheet, xlsx);
  assert.deepEqual([res.status, res.body.code], [400, "INVALID_REQUEST"]);
  for (const bad of ["confirm=nothex", "dryRun=maybe", "sort=1"]) {
    const other = await h.call("POST", `${imports()}?${bad}`, sheet, xlsx);
    assert.deepEqual([other.status, other.body.code], [400, "INVALID_REQUEST"], bad);
  }
  assert.equal(h.calls.length, 0);
});

test("an apply without confirm is allowed and forwarded without a query; with confirm the hash goes on", async () => {
  const applied = { replayed: false, import: summary, warnings: [] };
  const h = harness({ status: 201, reply: () => applied });
  const bare = await h.call("POST", imports(), sheet, xlsx);
  assert.deepEqual([bare.status, bare.body.replayed], [201, false]);
  assert.equal(h.calls[0].path, "/v1/admin/content/identifier/imports");
  const confirmed = await h.call("POST", `${imports()}?confirm=${hash}`, sheet, xlsx);
  assert.equal(confirmed.status, 201);
  assert.equal(h.calls[1].path, `/v1/admin/content/identifier/imports?confirm=${hash}`);
});

test("a replay of the latest import is 200 replayed", async () => {
  const h = harness({ reply: () => ({ replayed: true, import: summary }) });
  const res = await h.call("POST", imports(), sheet, xlsx);
  assert.deepEqual([res.status, res.body.replayed], [200, true]);
});

test("a 422 with a report reaches the browser; without one it asks for a dry run", async () => {
  const report = [{ row: 4, id: "ai-a4", level: "error", message: "Wrong answer repeated." }, { row: 5, level: "warning", message: "Corrected on import: Boing." }];
  const withReport = harness({ reply: () => { throw new BackendError(422, "import_invalid", undefined, [], "", { error: { code: "import_invalid" }, report }); } });
  const res = await withReport.call("POST", `${imports()}?dryRun=true`, sheet, xlsx);
  assert.deepEqual([res.status, res.body.code, res.body.report], [422, "IMPORT_INVALID", report]);

  const without = harness({ reply: () => { throw new BackendError(422, "import_invalid"); } });
  const bare = await without.call("POST", imports(), sheet, xlsx);
  assert.deepEqual([bare.status, bare.body.code], [422, "CONFIRM_REQUIRED"]);

  const odd = harness({ reply: () => { throw new BackendError(422, "import_invalid", undefined, [], "", { report: [{ row: "x" }] }); } });
  const off = await odd.call("POST", imports(), sheet, xlsx);
  assert.deepEqual([off.status, off.body.code], [502, "BACKEND_CONTRACT"]);
});

test("plan_changed is 409 PLAN_CHANGED and carries no report", async () => {
  const h = harness({ reply: () => { throw new BackendError(409, "plan_changed", undefined, [], "", { report: [{ row: 1, level: "error", message: "x" }] }); } });
  const res = await h.call("POST", `${imports()}?confirm=${hash}`, sheet, xlsx);
  assert.deepEqual([res.status, res.body.code, res.body.report], [409, "PLAN_CHANGED", undefined]);
});

test("import_in_progress is 503 BUSY with Retry-After", async () => {
  const h = harness({ reply: () => { throw new BackendError(409, "import_in_progress", 4); } });
  const res = await h.call("POST", imports(), sheet, xlsx);
  assert.deepEqual([res.status, res.body.code, res.headers.get("Retry-After")], [503, "BUSY", "4"]);
});

test("other refusals keep the sheet's reason and say what to do", async () => {
  for (const [error, expected, errors] of [
    [new BackendError(400, "invalid_request", undefined, [], "No header row."), [400, "INVALID_REQUEST"], ["No header row."]],
    [new BackendError(401, "unauthorized"), [401, "SIGNED_OUT"]],
    [new BackendError(403, "forbidden"), [403, "FORBIDDEN"]],
    [new BackendError(404, "not_found"), [404, "NOT_FOUND"]],
    [new BackendError(413, "invalid_request"), [413, "TOO_LARGE"]],
    [new BackendError(429, "rate_limited", 3), [429, "RATE_LIMITED"]],
    [new BackendError(503, "storage_unavailable"), [503, "BACKEND_UNAVAILABLE"]],
  ]) {
    const h = harness({ reply: () => { throw error; } });
    const res = await h.call("POST", imports(), sheet, xlsx);
    assert.deepEqual([res.status, res.body.code], expected, error.code);
    if (errors) assert.deepEqual(res.body.errors, errors);
  }
});

test("off-contract answers are refused", async () => {
  const cases = [
    ["dryRun=true", 200, { applied: false }],
    ["dryRun=true", 200, plan({ planHash: "short" })],
    ["dryRun=true", 201, plan()],
    ["", 200, plan()],
    ["", 201, { replayed: true, import: summary }],
    ["", 200, { replayed: false, import: summary, warnings: [] }],
    ["", 202, { replayed: false, import: summary, warnings: [] }],
  ];
  for (const [query, status, body] of cases) {
    const h = harness({ status, reply: () => body });
    const res = await h.call("POST", `${imports()}${query ? `?${query}` : ""}`, sheet, xlsx);
    assert.deepEqual([res.status, res.body.code], [502, "BACKEND_CONTRACT"], `${query} ${status}`);
  }
});

test("an import needs an xlsx body", async () => {
  const h = harness();
  const wrong = await h.call("POST", `${imports()}?dryRun=true`, sheet, { "Content-Type": "text/csv" });
  assert.deepEqual([wrong.status, wrong.body.code], [415, "UNSUPPORTED_TYPE"]);
  const empty = await h.call("POST", `${imports()}?dryRun=true`, new Uint8Array(), xlsx);
  assert.equal(empty.status, 400);
  assert.equal(h.calls.length, 0);
});

test("the export streams the bytes with the backend's file name and no-store", async () => {
  const bytes = new Uint8Array([80, 75, 3, 4, 9]);
  const h = harness({ file: () => ({ body: bytes.buffer, contentType: `${XLSX_MIME}`, disposition: 'attachment; filename="identifier-2026-12-08.xlsx"' }) });
  const res = await h.call("GET", "admin/content-sheets/identifier/export");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), XLSX_MIME);
  assert.equal(res.headers.get("Content-Disposition"), 'attachment; filename="identifier-2026-12-08.xlsx"');
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.deepEqual([...new Uint8Array(await res.response.arrayBuffer())], [...bytes]);
  assert.equal(h.calls[0].path, "/v1/admin/content/identifier/export");
  assert.equal(h.calls[0].accept, XLSX_MIME);
});

test("an export with an odd disposition gets a safe name; a wrong type or an empty file is a contract error", async () => {
  const body = new Uint8Array([1]).buffer;
  const odd = harness({ file: () => ({ body, contentType: XLSX_MIME, disposition: 'attachment; filename="../x\r\n.xlsx"' }) });
  const res = await odd.call("GET", "admin/content-sheets/airport-spotter/export");
  assert.match(res.headers.get("Content-Disposition"), /^attachment; filename="airport-spotter-\d{4}-\d{2}-\d{2}\.xlsx"$/);
  for (const file of [
    { body, contentType: "text/html", disposition: "" },
    { body: new ArrayBuffer(0), contentType: XLSX_MIME, disposition: "" },
  ]) {
    const bad = await harness({ file: () => file }).call("GET", "admin/content-sheets/identifier/export");
    assert.deepEqual([bad.status, bad.body.code], [502, "BACKEND_CONTRACT"]);
  }
  const gone = await harness({ file: () => { throw new BackendError(404, "not_found"); } }).call("GET", "admin/content-sheets/identifier/export");
  assert.deepEqual([gone.status, gone.body.code], [404, "NOT_FOUND"]);
  const query = await odd.call("GET", "admin/content-sheets/identifier/export?x=1");
  assert.equal(query.status, 400);
});

test("on the dev Admin a Military apply is refused before any backend call; a dry run still goes through", async () => {
  const at = "https://dev.admin.playairplanegames.com";
  const h = harness({ at, reply: () => plan() });
  const apply = await h.call("POST", `${imports("aircraft-identifier-military")}?confirm=${hash}`, sheet, xlsx);
  assert.equal(apply.status, 409);
  assert.equal(h.calls.length, 0);
  const dry = await h.call("POST", `${imports("aircraft-identifier-military")}?dryRun=true`, sheet, xlsx);
  assert.equal(dry.status, 200);
  const other = await h.call("POST", `${imports("identifier")}?confirm=${hash}`, sheet, xlsx);
  assert.notEqual(other.status, 409);
});
