// Bulk photo linking (wave 12-18): the folder-to-item matcher, the run's reading of a link reply, and the generic
// link route (gate, module allowlist, body, the 409 version conflict and its other refusals).
import assert from "node:assert/strict";
import { test } from "node:test";
import { isPhotoModule, linkOutcome, planPhotoLinks, retryDelay } from "../lib/photo-link.ts";
import { airportRoutes } from "../lib/request/airports-routes.ts";
import { BackendError } from "../lib/request/backend.ts";
import { resolvePrincipal } from "../lib/request/principal.ts";
import { dispatch } from "../lib/request/router.ts";
import { routes } from "../lib/request/routes.ts";

const item = (id, sourceFile, over = {}) => ({ id, version: 3, mediaId: null, data: { sourceFile }, ...over });
const file = (name) => ({ name });
const names = (files) => files.map((f) => f.name);
const ids = (items) => items.map((i) => i.id);

test("a file matches its item's sourceFile with or without an image extension, exactly as written", () => {
  const items = [item("rwy-a1", "ATL"), item("rwy-a2", "LAX.jpg"), item("rwy-a3", "ord"), item("rwy-a4", "SFO")];
  const plan = planPhotoLinks([file("ATL.jpg"), file("LAX.jpg"), file("ORD.jpg"), file("SFO.PNG"), file("notes.xlsx")], items);
  assert.deepEqual(plan.toLink.map(({ file, item }) => [item.id, file.name]), [["rwy-a1", "ATL.jpg"], ["rwy-a2", "LAX.jpg"], ["rwy-a4", "SFO.PNG"]]);
  // No case folding: "ORD.jpg" is not "ord".
  assert.deepEqual(names(plan.unmatchedFiles), ["ORD.jpg"]);
  assert.deepEqual(ids(plan.unmatchedItems), ["rwy-a3"]);
  assert.equal(plan.ignored, 1);
});

test("a misspelt client file name stays unmatched; nothing is corrected", () => {
  const plan = planPhotoLinks([file("Atlanta .jpg"), file("ATL.jpeg.jpg")], [item("rwy-a1", "Atlanta"), item("rwy-a2", "ATL")]);
  assert.equal(plan.toLink.length, 0);
  assert.deepEqual(names(plan.unmatchedFiles), ["Atlanta .jpg", "ATL.jpeg.jpg"]);
  assert.deepEqual(ids(plan.unmatchedItems), ["rwy-a1", "rwy-a2"]);
});

test("items that already have a photo are skipped, with or without a file in the folder", () => {
  const plan = planPhotoLinks([file("ATL.jpg")], [item("rwy-a1", "ATL", { mediaId: "m1" }), item("rwy-a2", "LAX", { mediaId: "m2" })]);
  assert.equal(plan.toLink.length, 0);
  assert.deepEqual(ids(plan.alreadyLinked), ["rwy-a1", "rwy-a2"]);
  assert.deepEqual(ids(plan.unmatchedItems), []);
});

test("two files for one item, or one file for two items, link nothing", () => {
  const twoFiles = planPhotoLinks([file("ATL.jpg"), file("ATL.png")], [item("rwy-a1", "ATL")]);
  assert.equal(twoFiles.toLink.length, 0);
  assert.deepEqual(names(twoFiles.ambiguousFiles), ["ATL.jpg", "ATL.png"]);
  assert.deepEqual(ids(twoFiles.unmatchedItems), ["rwy-a1"]);
  const twoItems = planPhotoLinks([file("ATL.jpg")], [item("rwy-a1", "ATL"), item("rwy-a2", "ATL.jpg")]);
  assert.equal(twoItems.toLink.length, 0);
  assert.deepEqual(names(twoItems.ambiguousFiles), ["ATL.jpg"]);
});

test("an item with no file name is never matched", () => {
  const plan = planPhotoLinks([file(".jpg")], [item("rwy-a1", "")]);
  assert.deepEqual(ids(plan.unmatchedItems), ["rwy-a1"]);
  assert.deepEqual(names(plan.unmatchedFiles), [".jpg"]);
});

test("a link reply: 409 VERSION_CONFLICT is stale (never retried), a wait retries, the account fence blocks", () => {
  assert.equal(linkOutcome(200, ""), "ok");
  assert.equal(linkOutcome(409, "VERSION_CONFLICT"), "stale");
  assert.equal(linkOutcome(409, "ACCOUNT_CHANGED"), "blocked");
  assert.equal(linkOutcome(401, "SIGNED_OUT"), "blocked");
  assert.equal(linkOutcome(429, "RATE_LIMITED"), "wait");
  assert.equal(linkOutcome(503, "BUSY"), "wait");
  assert.equal(linkOutcome(403, "FORBIDDEN"), "failed");
  assert.equal(linkOutcome(422, "MEDIA_INVALID"), "failed");
  assert.deepEqual([retryDelay("12"), retryDelay(null), retryDelay("0"), retryDelay("900")], [12, 5, 1, 60]);
  assert.ok(isPhotoModule("runway-identifier") && !isPhotoModule("code-search") && !isPhotoModule("atc-match"));
});

// ---------------------------------------------------------------- the route

const project = "demo-airplane-games";
const origin = "http://site.test";
const row = (role) => ({ role, state: "active", revision: 1, requestedAt: "2026-11-01T00:00:00.000Z", decidedAt: "2026-11-02T00:00:00.000Z" });
const stored = {
  id: "rwy-a1",
  rank: "trainee",
  status: "approved",
  source: "admin",
  version: 4,
  data: { answer: "ATL", wrong: ["JFK", "LAX", "ORD"], sourceFile: "ATL", names: {}, state: "GA", size: "Large" },
  mediaId: "med-42",
  preparation: null,
  updatedAt: "2026-12-16T10:00:00.000Z",
};

function harness({ reply = () => ({ changed: true, item: stored }), roles = { status: "ok", roles: [row("admin")] } } = {}) {
  const calls = [];
  const handle = dispatch(airportRoutes, {
    principal: (request) =>
      resolvePrincipal(request.headers, {
        verifier: { verify: async () => ({ userId: `firebase:${project}:editor`, email: "e@example.com", fullName: null, emailVerified: true, expiresAt: 9999999999, authTime: 1 }) },
        cookieName: "aa_session",
        roles: async () => roles,
        projectId: project,
        demoUid: "demo-uid",
      }),
    backend: () => ({
      send: async (method, path, body) => {
        calls.push([method, path, body]);
        return reply(path);
      },
    }),
  });
  async function put(path, body) {
    const request = new Request(`${origin}/api/${path}`, {
      method: "PUT",
      headers: { origin, cookie: "aa_session=staff", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const response = await handle(request, path.split("?")[0].split("/"));
    return { status: response.status, body: await response.json().catch(() => null) };
  }
  return { put, calls };
}
const body = { mediaId: "med-42", expectedVersion: 3 };

test("the link route is a registered staff mutation", () => {
  const r = airportRoutes.find((x) => x.path === "admin/content-items/:module/:id/media");
  assert.deepEqual([r.method, r.audience, !!r.mutation, routes.includes(r)], ["PUT", "staff", true, true]);
});

test("a link goes to the module's item with the version as read, and the item comes back", async () => {
  const h = harness();
  const res = await h.put("admin/content-items/runway-identifier/rwy-a1/media", body);
  assert.equal(res.status, 200);
  assert.deepEqual(h.calls, [["PUT", "/v1/admin/content/runway-identifier/items/rwy-a1/media", body]]);
  assert.deepEqual([res.body.changed, res.body.item.mediaId, res.body.item.data.answer], [true, body.mediaId, undefined]);
});

test("a version conflict is 409 VERSION_CONFLICT, sent once and never retried", async () => {
  const h = harness({ reply: () => { throw new BackendError(409, "version_conflict"); } });
  const res = await h.put("admin/content-items/runway-identifier/rwy-a1/media", body);
  assert.deepEqual([res.status, res.body.code], [409, "VERSION_CONFLICT"]);
  assert.equal(linkOutcome(res.status, res.body.code), "stale");
  assert.equal(h.calls.length, 1);
});

test("other refusals: a busy module waits, an unknown photo is 422, an unknown item 404", async () => {
  for (const [error, expected] of [
    [new BackendError(409, "import_in_progress", 7), [503, "BUSY"]],
    [new BackendError(422, "media_invalid"), [422, "MEDIA_INVALID"]],
    [new BackendError(404, "not_found"), [404, "NOT_FOUND"]],
  ]) {
    const h = harness({ reply: () => { throw error; } });
    const res = await h.put("admin/content-items/airport-spotter/as-a1/media", body);
    assert.deepEqual([res.status, res.body.code], expected, error.code);
  }
});

test("the gate and the input: no backend call for a non-photo module, a bad id or body, mock roles or a photographer", async () => {
  const h = harness();
  assert.equal((await h.put("admin/content-items/code-search/cs-a1/media", body)).status, 404);
  assert.equal((await h.put("admin/content-items/aircraft-identifier-military/mil-a1/media", body)).status, 404);
  assert.equal((await h.put("admin/content-items/runway-identifier/..%2Fx/media", body)).status, 404);
  assert.equal((await h.put("admin/content-items/runway-identifier/rwy-a1/media", { mediaId: "x", expectedVersion: 3 })).status, 400);
  assert.equal((await h.put("admin/content-items/runway-identifier/rwy-a1/media", { mediaId: null })).status, 400);
  assert.equal(h.calls.length, 0);
  const mock = harness({ roles: { status: "ok", roles: [row("admin")], source: "mock" } });
  assert.equal((await mock.put("admin/content-items/runway-identifier/rwy-a1/media", body)).status, 404);
  const photographer = harness({ roles: { status: "ok", roles: [row("photographer")] } });
  assert.equal((await photographer.put("admin/content-items/runway-identifier/rwy-a1/media", body)).status, 403);
  assert.equal(mock.calls.length + photographer.calls.length, 0);
});
