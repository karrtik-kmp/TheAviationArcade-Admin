// Player view (openapi 0.53.0): the parsers against the contract, the gate, what the routes send, and how failures come back.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { BackendError } from "../lib/request/backend.ts";
import * as players from "../lib/request/players.ts";
import { playerRoutes } from "../lib/request/players-routes.ts";
import { resolvePrincipal } from "../lib/request/principal.ts";
import { dispatch } from "../lib/request/router.ts";

const yaml = await readFile(new URL("../contracts/openapi.yaml", import.meta.url), "utf8");
const block = (name) => {
  const start = yaml.indexOf(`\n    ${name}:\n`);
  assert.ok(start >= 0, `${name} is in the contract`);
  const rest = yaml.slice(start + name.length + 7);
  const end = rest.search(/\n {4}[A-Za-z]/);
  return end < 0 ? rest : rest.slice(0, end);
};
const required = (text) => {
  const found = text.match(/\n {6}required: \[([^\]]*)\]/);
  assert.ok(found);
  return found[1].split(",").map((s) => s.trim()).sort();
};
const keys = (schema) => Object.keys(schema.shape).sort();

test("the player parsers list the contract's keys", () => {
  assert.match(yaml, /\n  version: 0.53.0\n/);
  assert.deepEqual(required(block("AdminPlayerRow")), keys(players.adminPlayerRowSchema));
  assert.deepEqual(required(block("AdminPlayerPage")), keys(players.adminPlayerPageSchema));
  assert.deepEqual(required(block("AdminPlayerAwards")), keys(players.adminPlayerAwardsSchema));
  assert.deepEqual(required(block("FieldAwardBoard")), keys(players.fieldAwardBoardSchema));
  assert.deepEqual(required(block("ClipperCardRecord")), keys(players.clipperCardSchema));
  assert.deepEqual(required(block("FieldAwardProgress")), keys(players.fieldAwardProgressSchema));
});

const project = "demo-airplane-games";
const origin = "http://site.test";
const player = "firebase:demo-airplane-games:pilot1234567890abcdefgh";
const uid = "pilot1234567890abcdefgh";
const adminRow = { role: "admin", state: "active", revision: 1, requestedAt: "2026-11-01T00:00:00.000Z", decidedAt: "2026-11-02T00:00:00.000Z" };
const page = { players: [{ principal: player, callsign: "MAVERICK", anonymous: false, createdAt: "2026-12-01T10:00:00.000Z" }], nextCursor: "abc_-1" };
const awards = {
  principal: player,
  callsign: null,
  anonymous: true,
  logbookVersion: 3,
  clipperCards: [{ key: "a320", module: "aircraft-identifier", firstCollectedAt: "2026-12-01T10:00:00.000Z", timesIdentified: 2, everPerfect: true }],
  fieldAwards: { catalogVersion: 1, earned: 1, total: 2, awards: [{ id: "century", current: 5, target: 5, earned: true, earnedAt: "2026-12-02T10:00:00.000Z" }, { id: "regular", current: 1, target: 7, earned: false, earnedAt: null }] },
};

function harness({ reply = () => ({}), roles = { status: "ok", roles: [adminRow] } } = {}) {
  const calls = [];
  const handle = dispatch(playerRoutes, {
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
      getJson: async (path) => {
        calls.push(path);
        return reply(path);
      },
    }),
  });
  async function call(path, headers = {}) {
    const response = await handle(new Request(`${origin}/api/${path}`, { headers: { cookie: "aa_session=staff", ...headers } }), path.split("?")[0].split("/").map(decodeURIComponent));
    return { status: response.status, body: await response.json().catch(() => null), headers: response.headers };
  }
  return { call, calls };
}
const awardsPath = (p = player) => `admin/players/${encodeURIComponent(p)}/awards`;

test("mock roles: 404 PLAYERS_UNAVAILABLE; a photographer is refused; no backend call", async () => {
  const mock = harness({ roles: { status: "ok", roles: [adminRow], source: "mock" } });
  for (const p of ["admin/players?q=MAV", awardsPath()]) assert.deepEqual([(await mock.call(p)).status, (await mock.call(p)).body.code], [404, "PLAYERS_UNAVAILABLE"]);
  const member = harness({ roles: { status: "ok", roles: [{ ...adminRow, role: "photographer" }] } });
  assert.equal((await member.call("admin/players?q=MAV")).status, 403);
  assert.equal((await member.call(awardsPath())).status, 403);
  assert.equal(mock.calls.length + member.calls.length, 0);
});

test("a Callsign prefix passes through; cursor and limit are forwarded; the page is returned", async () => {
  const h = harness({ reply: () => ({ ...page, extra: 1 }) });
  const res = await h.call("admin/players?q=%20mav%20&cursor=abc_-1&limit=10");
  assert.deepEqual([res.status, res.body, res.headers.get("cache-control")], [200, page, "no-store"]);
  assert.deepEqual(h.calls, ["/v1/admin/players?q=mav&cursor=abc_-1&limit=10"]);
});

test("a bare uid or a principal of this project is sent as the principal", async () => {
  const h = harness({ reply: () => ({ players: [], nextCursor: null }) });
  assert.equal((await h.call(`admin/players?q=${uid}`)).status, 200);
  assert.equal((await h.call(`admin/players?q=${encodeURIComponent(player)}`)).status, 200);
  const expected = `/v1/admin/players?q=${encodeURIComponent(player)}`;
  assert.deepEqual(h.calls, [expected, expected]);
});

test("a bad query is 400 with no backend call", async () => {
  const h = harness({ reply: () => page });
  const bad = [
    "q=ab", "q=MAV!", "q=a%40b.com", "q=", "", "q=MAV&q=MAVE", "q=MAV&x=1", "q=MAV&limit=0", "q=MAV&limit=101", "q=MAV&limit=x",
    "q=MAV&cursor=a%20b", `q=${encodeURIComponent("firebase:other-project:abc")}`, `q=${"a".repeat(17)}%2F`, "q=firebase:x",
  ];
  for (const query of bad) assert.equal((await h.call(`admin/players?${query}`)).status, 400, query);
  assert.equal(h.calls.length, 0);
});

test("awards: a contract-shaped body is returned for a bare uid or a principal", async () => {
  const h = harness({ reply: () => ({ ...awards, extra: 1 }) });
  for (const p of [uid, player]) {
    const res = await h.call(awardsPath(p));
    assert.deepEqual([res.status, res.body], [200, awards]);
  }
  assert.deepEqual(h.calls, Array(2).fill(`/v1/admin/players/${encodeURIComponent(player)}/awards`));
});

test("awards: another project, junk or a query parameter is 400 with no backend call", async () => {
  const h = harness({ reply: () => awards });
  assert.equal((await h.call(awardsPath("firebase:other:abc"))).status, 400);
  assert.equal((await h.call(awardsPath("firebase:x"))).status, 400);
  assert.equal((await h.call(`${awardsPath()}?x=1`)).status, 400);
  assert.equal(h.calls.length, 0);
});

test("failures: 404 player_not_found, 503, 429 with Retry-After, 401, off-contract", async () => {
  const fail = (status, code, retryAfter) => harness({ reply: () => { throw new BackendError(status, code ?? "", retryAfter); } });
  const missing = await fail(404, "player_not_found").call(awardsPath());
  assert.deepEqual([missing.status, missing.body.code], [404, "PLAYER_NOT_FOUND"]);
  assert.equal((await fail(503, "service_unavailable").call(awardsPath())).status, 503);
  const limited = await fail(429, "rate_limited", 7).call("admin/players?q=MAV");
  assert.deepEqual([limited.status, limited.body.code, limited.headers.get("retry-after")], [429, "RATE_LIMITED", "7"]);
  assert.equal((await fail(401).call("admin/players?q=MAV")).body.code, "SIGNED_OUT");
  assert.equal((await fail(404, "nope").call(awardsPath())).status, 502);
  assert.equal((await harness({ reply: () => ({ players: "x" }) }).call("admin/players?q=MAV")).status, 502);
  assert.equal((await harness({ reply: () => ({ ...awards, fieldAwards: null }) }).call(awardsPath())).status, 502);
});
