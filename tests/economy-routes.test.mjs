// The Economy desk on the game backend (AD-PRG, openapi 0.42.0): the parser against the contract, the route's gate, what it
// sends, and how refusals and off-contract answers come back. The backend is a fake that records each call.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { BackendError } from "../lib/request/backend.ts";
import * as eco from "../lib/request/economy.ts";
import { economyRoutes } from "../lib/request/economy-routes.ts";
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
const requiredAt = (text, indent) => {
  const found = text.match(new RegExp(`\\n {${indent}}required: \\[([^\\]]*)\\]`));
  assert.ok(found);
  return found[1].split(",").map((s) => s.trim()).sort();
};
const keys = (schema) => Object.keys(schema.shape).sort();

test("the Economy parser lists the contract's keys and rank ladder", () => {
  assert.match(yaml, /\n  version: 0.53.0\n/);
  const text = block("EconomySettings");
  assert.deepEqual(requiredAt(text, 6), keys(eco.economySettingsSchema));
  // Each nested group: the `required:` at 10 spaces, in contract order of appearance.
  const groups = [...text.matchAll(/\n {10}required: \[([^\]]*)\]/g)].map((m) => m[1].split(",").map((s) => s.trim()).sort());
  const shapes = [
    eco.economySettingsSchema.shape.scoring,
    eco.economySettingsSchema.shape.hints,
    eco.economySettingsSchema.shape.trips,
    eco.economySettingsSchema.shape.adRewards,
    eco.economySettingsSchema.shape.adRewardEvents24h,
    eco.economySettingsSchema.shape.dealing,
  ].map(keys);
  assert.deepEqual(groups, shapes);
  assert.match(text, new RegExp(`enum: \\[${eco.economyRankIds.join(", ")}\\]`));
});

const settings = (over = {}) => ({
  format: "economy.v1",
  scoring: {
    perfectCompletionStatusPoints: 100,
    standardCompletionStatusPoints: 60,
    speedBonusStatusPoints: 20,
    streakMilesPerPerfectRound: 5,
    streakMilesCap: 50,
    firstClassMultiplier: 1.5,
    pleasureCruiseCapPerRound: 80,
    perfectTripBonusStatusPoints: 200,
    perfectTripBonusMiles: 100,
  },
  ranks: [
    { rank: "trainee", minStatusPoints: 0 },
    { rank: "first-officer", minStatusPoints: 10000 },
    { rank: "captain", minStatusPoints: 50000 },
    { rank: "check-airman", minStatusPoints: 100000 },
    { rank: "chief-pilot", minStatusPoints: 400000 },
  ],
  hints: { starterHints: 3, hintsPerRound: 1, milesHintPackHints: 5, milesHintPackPriceMiles: 500 },
  trips: { flightsPerTrip: 5, tripsPerEarnedHint: 3, tripsPerEarnedHintWithPass: 2, daysPerEarnedHint: 7, memberHintsPerDay: 1 },
  adRewards: { hintsPerEvent: 1, hintsPerDay: 5, maxPer24Hours: 8 },
  adRewardEvents24h: { granted: 4, capped: 1, orphan: 0 },
  dealing: { maxFlightsAtOwnRank: 3, maxFlightsPerAirport: 2 },
  ...over,
});

const project = "demo-airplane-games";
const origin = "http://site.test";
const row = (role) => ({ role, state: "active", revision: 1, requestedAt: "2026-11-01T00:00:00.000Z", decidedAt: "2026-11-02T00:00:00.000Z" });

function harness({ reply = () => settings(), roles = { status: "ok", roles: [row("admin")] } } = {}) {
  const calls = [];
  const handle = dispatch(economyRoutes, {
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
    backend: () => ({
      getJson: async (path) => {
        calls.push({ method: "GET", path });
        return reply();
      },
    }),
  });
  async function call(path) {
    const response = await handle(new Request(`${origin}/api/${path}`, { headers: { origin, cookie: "aa_session=staff" } }), path.split("?")[0].split("/"));
    return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) };
  }
  return { call, calls };
}

test("the Economy route is one staff GET", () => {
  assert.equal(economyRoutes.length, 1);
  assert.deepEqual([economyRoutes[0].method, economyRoutes[0].audience, !!economyRoutes[0].mutation], ["GET", "staff", false]);
});

test("with mock roles the Economy route says why and makes no backend call", async () => {
  const mock = harness({ roles: { status: "ok", roles: [row("admin")], source: "mock" } });
  const res = await mock.call("admin/economy");
  assert.deepEqual([res.status, res.body.code], [404, "ECONOMY_UNAVAILABLE"]);
  assert.equal(mock.calls.length, 0);
});

test("a photographer is refused and no backend call is made", async () => {
  const h = harness({ roles: { status: "ok", roles: [row("photographer")] } });
  const res = await h.call("admin/economy");
  assert.equal(res.status, 403);
  assert.equal(h.calls.length, 0);
});

test("an admin reads the settings with no query, uncached; an extra key is stripped", async () => {
  const h = harness({ reply: () => ({ ...settings(), future: 1, scoring: { ...settings().scoring, extra: true } }) });
  const res = await h.call("admin/economy");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(res.body, settings());
  assert.deepEqual(h.calls, [{ method: "GET", path: "/v1/admin/economy" }]);
  const bad = await h.call("admin/economy?x=1");
  assert.deepEqual([bad.status, bad.body.code], [400, "INVALID_REQUEST"]);
  assert.equal(h.calls.length, 1);
});

test("an off-contract answer is a 502", async () => {
  const { scoring, ...noScoring } = settings();
  const outOfOrder = settings().ranks.slice().reverse();
  for (const body of [
    noScoring,
    settings({ scoring: { ...scoring, streakMilesCap: "50" } }),
    settings({ scoring: { ...scoring, streakMilesCap: 1.5 } }),
    settings({ format: "economy.v2" }),
    settings({ ranks: outOfOrder }),
    settings({ ranks: settings().ranks.slice(0, 4) }),
  ]) {
    const res = await harness({ reply: () => body }).call("admin/economy");
    assert.deepEqual([res.status, res.body.code], [502, "BACKEND_CONTRACT"]);
  }
});

test("backend failures map to the desk's refusals", async () => {
  for (const [error, expected] of [
    [new BackendError(401, "unauthorized"), [401, "SIGNED_OUT"]],
    [new BackendError(403, "forbidden"), [403, "FORBIDDEN"]],
    [new BackendError(404, "not_found"), [404, "NOT_FOUND"]],
    [new BackendError(429, "rate_limited", 3), [429, "RATE_LIMITED"]],
    [new BackendError(503, "busy"), [503, "BACKEND_UNAVAILABLE"]],
  ]) {
    const res = await harness({ reply: () => { throw error; } }).call("admin/economy");
    assert.deepEqual([res.status, res.body.code], expected, String(error.status));
  }
});
