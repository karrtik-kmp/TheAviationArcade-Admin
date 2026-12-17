// The Content databases reads (AD-CNT-02, AD-CNT-06; openapi 0.61.0 planned, API 0.62.0): the parsers against the contract,
// the routes' gate, the 404 that means "needs API 0.62.0", and the Runway module in Content sheets.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { airportListSchema, runwayItemListSchema } from "../lib/request/airports.ts";
import { airportRoutes } from "../lib/request/airports-routes.ts";
import { BackendError } from "../lib/request/backend.ts";
import { contentSheetRoutes } from "../lib/request/content-sheet-routes.ts";
import { resolvePrincipal } from "../lib/request/principal.ts";
import { dispatch } from "../lib/request/router.ts";
import { routes } from "../lib/request/routes.ts";

const project = "demo-airplane-games";
const origin = "http://site.test";
const row = (role) => ({ role, state: "active", revision: 1, requestedAt: "2026-11-01T00:00:00.000Z", decidedAt: "2026-11-02T00:00:00.000Z" });
const snapshot = "b".repeat(40);
const list = (over = {}) => ({
  source: { snapshot, url: "https://raw.githubusercontent.com/davidmegginson/ourairports-data/x/airports.csv", license: "https://example.test/LICENSE" },
  airports: [
    { code: "ATL", name: "Hartsfield Jackson", municipality: "Atlanta", country: "US", modules: ["airport-spotter", "runway-identifier"] },
    { code: "ZZZ", name: null, municipality: null, country: null, modules: ["code-search"] },
  ],
  ...over,
});
const item = (over = {}) => ({
  id: "rwy-a1",
  rank: "trainee",
  status: "approved",
  source: "client_sheet",
  version: 1,
  data: { answer: "ATL", wrong: ["JFK", "LAX", "ORD"], sourceFile: "atl", names: { ATL: "Atlanta", JFK: "JFK", LAX: "LAX", ORD: "ORD" }, state: "GA", size: "Major (Large Hub)", extra: 1 },
  mediaId: null,
  preparation: null,
  updatedAt: "2026-12-15T10:00:00.000Z",
  ...over,
});

function harness(table, { reply = () => ({}), roles = { status: "ok", roles: [row("admin")] }, sheets = false } = {}) {
  const calls = [];
  const handle = dispatch(table, {
    principal: (request) =>
      resolvePrincipal(request.headers, {
        verifier: { verify: async () => ({ userId: `firebase:${project}:editor`, email: "e@example.com", fullName: null, emailVerified: true, expiresAt: 9999999999, authTime: 1 }) },
        cookieName: "aa_session",
        roles: async () => roles,
        projectId: project,
        demoUid: "demo-uid",
      }),
    backend: () => ({
      getJson: async (path) => {
        calls.push(path);
        return reply(path);
      },
      sendWithStatus: async (method, path) => {
        calls.push(`${method} ${path}`);
        return { status: 200, body: await reply(path) };
      },
      getFile: async (path) => {
        calls.push(`GET ${path}`);
        return reply(path);
      },
    }),
  });
  async function call(method, path, body, headers = {}) {
    const response = await handle(new Request(`${origin}/api/${path}`, { method, headers: { origin, cookie: "aa_session=staff", ...headers }, body }), path.split("?")[0].split("/"));
    return { status: response.status, body: await response.json().catch(() => null) };
  }
  return { call, calls, sheets };
}
const get = (h, path) => h.call("GET", path);

test("the airport parser keeps the contract's keys, nulls and drops unknown ones", () => {
  const parsed = airportListSchema.parse(list({ extra: 1, airports: [{ ...list().airports[0], x: 1 }, list().airports[1]] }));
  assert.equal(parsed.extra, undefined);
  assert.equal(parsed.airports[0].x, undefined);
  assert.deepEqual([parsed.airports[1].name, parsed.airports[1].municipality, parsed.airports[1].country], [null, null, null]);
  assert.ok(airportListSchema.safeParse(list({ airports: [] })).success);
});

test("the airport parser refuses a bad snapshot, a missing link and an airport with no module", () => {
  assert.ok(!airportListSchema.safeParse(list({ source: { ...list().source, snapshot: "abc" } })).success);
  assert.ok(!airportListSchema.safeParse(list({ source: { ...list().source, snapshot: "B".repeat(40) } })).success);
  assert.ok(!airportListSchema.safeParse(list({ source: { ...list().source, url: "javascript:alert(1)" } })).success);
  assert.ok(!airportListSchema.safeParse(list({ source: { ...list().source, license: "http://example.test/LICENSE" } })).success);
  assert.ok(!airportListSchema.safeParse(list({ source: { snapshot, url: "u" } })).success);
  assert.ok(!airportListSchema.safeParse(list({ airports: [{ ...list().airports[0], modules: [] }] })).success);
});

test("the parsers' keys match the contract", async () => {
  const yaml = await readFile(new URL("../contracts/openapi.yaml", import.meta.url), "utf8");
  const at = yaml.indexOf("\n    AdminAirportList:\n");
  assert.ok(at > 0);
  assert.match(yaml.slice(at, at + 3000), /required: \[code, name, municipality, country, modules\]/);
  assert.deepEqual(Object.keys(airportListSchema.shape.airports.element.shape).sort(), ["code", "country", "modules", "municipality", "name"]);
  assert.match(yaml, /Runway Identifier is `\{ answer, wrong\[4\], sourceFile, names \}`/);
});

test("0.67.0: Runway reads 4 wrong codes with names, and a legacy item (3 wrong, state, size) still reads", () => {
  const now = { ...item().data, wrong: ["JFK", "LAX", "ORD", "DEN"], names: { ...item().data.names, DEN: "Denver" } };
  delete now.state;
  delete now.size;
  const parsed = runwayItemListSchema.parse({ items: [item({ data: now }), item()] });
  assert.equal(parsed.items[0].data.wrong.length, 4);
  assert.equal(parsed.items[1].data.state, undefined, "state and size are dropped");
  assert.throws(() => runwayItemListSchema.parse({ items: [item({ data: { ...now, wrong: [...now.wrong, "SEA"] } })] }));
});

test("the airport routes are registered staff reads", () => {
  // The third route is the photo link (tests/photo-link.test.mjs).
  const reads = airportRoutes.filter((r) => r.method === "GET");
  assert.equal(reads.length, 2);
  assert.equal(airportRoutes.length, 3);
  for (const r of reads) assert.deepEqual([r.method, r.audience, !!r.mutation, routes.includes(r)], ["GET", "staff", false, true], r.path);
});

test("the airport list passes through, with unknown keys dropped", async () => {
  const h = harness(airportRoutes, { reply: () => list({ extra: 1 }) });
  const res = await get(h, "admin/airports");
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, list());
  assert.deepEqual(h.calls, ["/v1/admin/airports"]);
});

test("the runway items are read from the module's items and parsed", async () => {
  const h = harness(airportRoutes, { reply: () => ({ items: [item()] }) });
  const res = await get(h, "admin/runway/items");
  assert.equal(res.status, 200);
  assert.deepEqual(h.calls, ["/v1/admin/content/runway-identifier/items"]);
  assert.equal(res.body.items[0].data.extra, undefined);
  assert.equal(res.body.items[0].data.names.ATL, "Atlanta");
  assert.ok(!runwayItemListSchema.safeParse({ items: [item({ data: { ...item().data, wrong: ["A"] } })] }).success);
});

test("an off-contract answer is a contract error, not a pass-through", async () => {
  const h = harness(airportRoutes, { reply: () => ({ source: {}, airports: [] }) });
  assert.equal((await get(h, "admin/airports")).status, 502);
});

test("the gate: mock roles are 404 AIRPORTS_UNAVAILABLE with no call, a photographer is 403, query is refused", async () => {
  const mock = harness(airportRoutes, { roles: { status: "ok", roles: [row("admin")], source: "mock" } });
  for (const path of ["admin/airports", "admin/runway/items"]) {
    const res = await get(mock, path);
    assert.deepEqual([res.status, res.body.code], [404, "AIRPORTS_UNAVAILABLE"], path);
  }
  assert.equal(mock.calls.length, 0);
  const photographer = harness(airportRoutes, { roles: { status: "ok", roles: [row("photographer")] } });
  assert.equal((await get(photographer, "admin/airports")).status, 403);
  assert.equal(photographer.calls.length, 0);
  // The backend answers any query on /v1/admin/airports with 400 (API 0.63.0): a query never reaches it.
  const queried = harness(airportRoutes);
  assert.equal((await get(queried, "admin/airports?x=1")).status, 400);
  assert.equal(queried.calls.length, 0);
});

test("a backend 404 is a note: Runway needs API 0.62.0, airport names 0.63.0; other refusals map as usual", async () => {
  for (const [path, text] of [
    ["admin/airports", "Airport names aren't available on this game backend yet. They need API 0.63.0."],
    ["admin/runway/items", "This game backend does not offer the Runway Identifier content yet. It needs API 0.62.0."],
  ]) {
    const h = harness(airportRoutes, { reply: () => { throw new BackendError(404, "not_found"); } });
    const res = await get(h, path);
    assert.deepEqual([res.status, res.body.code, res.body.error], [404, "AIRPORTS_NOT_BUILT", text]);
  }
  for (const [error, expected] of [
    [new BackendError(401, "unauthorized"), [401, "SIGNED_OUT"]],
    [new BackendError(403, "forbidden"), [403, "FORBIDDEN"]],
    [new BackendError(503, ""), [503, "BACKEND_UNAVAILABLE"]],
  ]) {
    const h = harness(airportRoutes, { reply: () => { throw error; } });
    const res = await get(h, "admin/airports");
    assert.deepEqual([res.status, res.body.code], expected);
  }
});

test("Runway is a Content sheets module: a dry run goes to its import route, a 404 says it needs API 0.62.0", async () => {
  const xlsx = { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "X-File-Name": "r.xlsx" };
  const sheet = new Uint8Array([80, 75, 3, 4]);
  const ok = harness(contentSheetRoutes, {
    reply: () => ({ dryRun: true, replay: false, kind: "client_sheet", counts: { created: 1, updated: 0, unchanged: 0, retired: 0 }, planHash: "a".repeat(64), requiresConfirm: false, rows: [], retirements: [], warnings: [{ row: 3, level: "warning", message: "no photo file name yet" }] }),
  });
  const res = await ok.call("POST", "admin/content-sheets/runway-identifier/imports?dryRun=true", sheet, xlsx);
  assert.equal(res.status, 200);
  assert.equal(res.body.warnings[0].message, "no photo file name yet");
  assert.equal(ok.calls[0], "POST /v1/admin/content/runway-identifier/imports?dryRun=true");
  const missing = harness(contentSheetRoutes, { reply: () => { throw new BackendError(404, "not_found"); } });
  const a = await missing.call("POST", "admin/content-sheets/runway-identifier/imports?dryRun=true", sheet, xlsx);
  const b = await missing.call("GET", "admin/content-sheets/runway-identifier/export");
  for (const r of [a, b]) {
    assert.deepEqual([r.status, r.body.code], [404, "RUNWAY_NOT_BUILT"]);
    assert.match(r.body.error, /needs API 0\.62\.0/);
  }
  const other = await missing.call("GET", "admin/content-sheets/atc-match/export");
  assert.match(other.body.error, /needs API 0\.40\.0/);
});
