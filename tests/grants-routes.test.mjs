// Staff grants (openapi 0.43.0): the parsers against the contract, the gate, what the routes send, and how refusals come back.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { BackendError } from "../lib/request/backend.ts";
import * as grants from "../lib/request/grants.ts";
import { grantRoutes } from "../lib/request/grants-routes.ts";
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

test("the grant parsers list the contract's keys and ranks", () => {
  assert.match(yaml, /\n  version: 0.45.0\n/);
  assert.deepEqual(required(block("RankGrantRequest")), keys(grants.rankGrantRequestSchema));
  assert.deepEqual(required(block("PassGrantRequest")), keys(grants.passGrantRequestSchema));
  assert.deepEqual(required(block("RankGrantResult")), keys(grants.rankGrantResultSchema));
  assert.deepEqual(required(block("PassGrantResult")), keys(grants.passGrantResultSchema));
  const ranks = block("RankGrantRequest").match(/enum: \[([^\]]*)\]/)[1].split(",").map((s) => s.trim());
  assert.deepEqual(ranks, [...grants.grantRanks]);
  assert.equal(Number(block("RankGrantRequest").match(/maxLength: (\d+)/)[1]), grants.REASON_MAX);
});

const project = "demo-airplane-games";
const origin = "http://site.test";
const player = "firebase:demo-airplane-games:pilot-1";
const adminRow = { role: "admin", state: "active", revision: 1, requestedAt: "2026-11-01T00:00:00.000Z", decidedAt: "2026-11-02T00:00:00.000Z" };
const rankResult = { grantId: 4, principal: player, fromRank: "trainee", toRank: "captain", statusPointsGranted: 900, statusPoints: 1000, version: 7, createdAt: "2026-12-08T10:00:00.000Z" };
const passResult = { grantId: 5, principal: player, firstClassUntil: "2027-01-01T00:00:00.000Z", previousUntil: null, version: 8, createdAt: "2026-12-08T10:00:00.000Z" };

function harness({ reply = () => ({}), status = 200, roles = { status: "ok", roles: [adminRow] } } = {}) {
  const calls = [];
  const handle = dispatch(grantRoutes, {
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
      const run = async (method, path, body) => {
        calls.push({ method, path, body });
        return reply(method, path, body);
      };
      return { getJson: (path) => run("GET", path), send: (m, p, b) => run(m, p, b), sendWithStatus: async (m, p, b) => ({ status, body: await run(m, p, b) }) };
    },
  });
  async function call(path, body, headers = {}, method = "POST") {
    const all = { origin, cookie: "aa_session=staff", "Content-Type": "application/json", ...headers };
    const response = await handle(new Request(`${origin}/api/${path}`, { method, headers: all, body: JSON.stringify(body) }), path.split("/").map(decodeURIComponent));
    return { status: response.status, body: await response.json().catch(() => null), headers: response.headers };
  }
  return { call, calls };
}
const rankPath = (p = player) => `admin/players/${encodeURIComponent(p)}/grants/rank`;
const passPath = (p = player) => `admin/players/${encodeURIComponent(p)}/grants/pass`;
const rankBody = { rank: "captain", reason: "Verified in the old game" };
const passBody = { endsAt: "2027-01-01T00:00:00Z", reason: "Press partner" };

test("the grant routes are admin-only staff mutations", () => {
  assert.equal(grantRoutes.length, 2);
  for (const r of grantRoutes) assert.deepEqual([r.method, r.audience, r.mutation], ["POST", "staff", true]);
});

test("mock roles: 404 GRANTS_UNAVAILABLE, photographer 403, no backend call", async () => {
  const mock = harness({ roles: { status: "ok", roles: [adminRow], source: "mock" } });
  for (const [p, b] of [[rankPath(), rankBody], [passPath(), passBody]]) {
    const res = await mock.call(p, b);
    assert.deepEqual([res.status, res.body.code], [404, "GRANTS_UNAVAILABLE"]);
  }
  const member = harness({ roles: { status: "ok", roles: [{ ...adminRow, role: "photographer" }] } });
  assert.equal((await member.call(rankPath(), rankBody)).status, 403);
  assert.equal((await member.call(passPath(), passBody)).status, 403);
  assert.equal(mock.calls.length + member.calls.length, 0);
});

test("a cross-origin or originless write is refused with no backend call", async () => {
  const h = harness({ reply: () => rankResult });
  assert.equal((await h.call(rankPath(), rankBody, { origin: "http://evil.test" })).status, 403);
  assert.equal((await h.call(rankPath(), rankBody, { origin: "" })).status, 403);
  assert.equal(h.calls.length, 0);
});

test("a rank grant forwards exactly the trimmed body to the player's path and returns the result", async () => {
  const h = harness({ reply: () => ({ ...rankResult, extra: "x" }) });
  const res = await h.call(rankPath(), { rank: "captain", reason: "  Verified  " });
  assert.deepEqual([res.status, res.body], [200, rankResult], "extra answer keys are stripped");
  assert.deepEqual(h.calls, [{ method: "POST", path: `/v1/admin/players/${encodeURIComponent(player)}/grants/rank`, body: { rank: "captain", reason: "Verified" } }]);
});

test("a bare uid resolves to the caller's project; another project or junk is 400", async () => {
  const h = harness({ reply: () => passResult });
  assert.equal((await h.call(passPath("pilot-1"), passBody)).status, 200);
  assert.equal(h.calls[0].path, `/v1/admin/players/${encodeURIComponent(player)}/grants/pass`);
  for (const bad of ["firebase:other-project:pilot-1", "a/b", "firebase:x"]) {
    const res = await h.call(passPath(bad), passBody);
    assert.deepEqual([res.status, res.body.code], [400, "INVALID_REQUEST"], bad);
  }
  assert.equal(h.calls.length, 1);
});

test("a pass grant forwards exactly the body and returns the result", async () => {
  const h = harness({ reply: () => ({ ...passResult, extra: 1 }) });
  const res = await h.call(passPath(), passBody);
  assert.deepEqual([res.status, res.body], [200, passResult]);
  assert.deepEqual(h.calls, [{ method: "POST", path: `/v1/admin/players/${encodeURIComponent(player)}/grants/pass`, body: passBody }]);
});

test("bad requests are 400 or 422 with no backend call", async () => {
  const h = harness({ reply: () => rankResult });
  for (const body of [{ ...rankBody, extra: 1 }, { reason: "x" }, { rank: "trainee", reason: "x" }, { rank: "captain" }]) {
    assert.equal((await h.call(rankPath(), body)).status, 400, JSON.stringify(body));
  }
  for (const body of [{ ...passBody, extra: 1 }, { endsAt: "2027-01-01T00:00:00", reason: "x" }, { endsAt: "2027-01-01", reason: "x" }, { reason: "x" }]) {
    assert.equal((await h.call(passPath(), body)).status, 400, JSON.stringify(body));
  }
  for (const [reason, code] of [["   ", "reason_required"], ["a".repeat(501), "reason_invalid"], ["😀".repeat(501), "reason_invalid"]]) {
    const res = await h.call(rankPath(), { rank: "captain", reason });
    assert.deepEqual([res.status, res.body.code], [422, code]);
  }
  assert.equal((await h.call(rankPath(), { rank: "captain", reason: "😀".repeat(500) })).status, 200, "500 code points pass");
  assert.equal(h.calls.length, 1);
});

test("each backend refusal comes back with its code and message", async () => {
  const cases = [
    [rankPath(), rankBody, 409, "rank_not_higher"],
    [rankPath(), rankBody, 404, "player_not_found"],
    [rankPath(), rankBody, 422, "reason_required"],
    [passPath(), passBody, 409, "pass_not_extended"],
    [passPath(), passBody, 409, "grant_target_guest"],
    [passPath(), passBody, 404, "player_not_found"],
    [passPath(), passBody, 422, "end_date_required"],
    [passPath(), passBody, 422, "end_date_not_future"],
    [passPath(), passBody, 422, "reason_invalid"],
  ];
  for (const [path, body, status, code] of cases) {
    const h = harness({ reply: () => { throw new BackendError(status, code); } });
    const res = await h.call(path, body);
    assert.deepEqual([res.status, res.body.code, res.body.error ?? res.body.message], [status, code, grants.grantMessages[code]], `${status} ${code}`);
    assert.equal(h.calls.length, 1, "never retried");
  }
});

test("other backend failures: 401, 403, 429 with Retry-After, 5xx, off-contract", async () => {
  const fail = (status, code, retryAfter) => harness({ reply: () => { throw new BackendError(status, code ?? "", retryAfter); } });
  assert.deepEqual((await fail(401).call(rankPath(), rankBody)).body.code, "SIGNED_OUT");
  assert.deepEqual((await fail(403, "forbidden").call(rankPath(), rankBody)).body.code, "FORBIDDEN");
  const limited = await fail(429, "rate_limited", 7).call(rankPath(), rankBody);
  assert.deepEqual([limited.status, limited.body.code, limited.headers.get("retry-after")], [429, "RATE_LIMITED", "7"]);
  assert.deepEqual((await fail(503).call(rankPath(), rankBody)).status, 503);
  // A code this route does not know, or one from the other route, is off the contract.
  assert.equal((await fail(409, "pass_not_extended").call(rankPath(), rankBody)).status, 502);
  assert.equal((await fail(404, "nope").call(rankPath(), rankBody)).status, 502);
  assert.equal((await harness({ reply: () => ({ grantId: 1 }) }).call(rankPath(), rankBody)).status, 502);
  assert.equal((await harness({ status: 201, reply: () => rankResult }).call(rankPath(), rankBody)).status, 502);
});
