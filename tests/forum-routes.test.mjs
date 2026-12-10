// The Forum moderation desk on the game backend (AD-COM-01, openapi 0.53.0): the parsers against the contract, the routes' gate,
// what they send, and how refusals and off-contract answers come back. The backend is a fake that records each call.
// All names, texts and ids below are test fixtures only.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import * as desk from "../lib/forum-desk.ts";
import { BackendError } from "../lib/request/backend.ts";
import * as forum from "../lib/request/forum.ts";
import { forumRoutes } from "../lib/request/forum-routes.ts";
import { resolvePrincipal } from "../lib/request/principal.ts";
import { dispatch } from "../lib/request/router.ts";
import { routes } from "../lib/request/routes.ts";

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
const enumOf = (name) => block(name).match(/enum: \[([^\]]*)\]/)[1].split(",").map((s) => s.trim());
const keys = (schema) => Object.keys(schema.shape).sort();

test("the Forum parsers list the contract's keys", () => {
  assert.match(yaml, /\n  version: 0.53.0\n/);
  const pairs = {
    ForumAdminAuthor: forum.forumAuthorSchema,
    ForumAdminCategory: forum.forumCategorySchema,
    ForumAdminCategoryList: forum.forumCategoryListSchema,
    ForumAdminTopic: forum.forumTopicSchema,
    ForumAdminTopicPage: forum.forumTopicPageSchema,
    ForumAdminTopicRef: forum.forumTopicRefSchema,
    ForumAdminComment: forum.forumCommentSchema,
    ForumAdminCommentPage: forum.forumCommentPageSchema,
    ForumAdminSanction: forum.forumSanctionSchema,
    ForumAdminSummary: forum.forumSummarySchema,
    ForumQueueRow: forum.forumQueueRowSchema,
    ForumQueuePage: forum.forumQueuePageSchema,
    ForumReportGroup: forum.forumReportGroupSchema,
    ForumReportGroupPage: forum.forumReportGroupPageSchema,
    ForumAdminReport: forum.forumReportSchema,
    ForumCommentReportList: forum.forumReportListSchema,
    ForumAdminAppeal: forum.forumAppealSchema,
    ForumAppealPage: forum.forumAppealPageSchema,
    ForumAdminMember: forum.forumMemberSchema,
    ForumAction: forum.forumActionSchema,
    ForumActionPage: forum.forumActionPageSchema,
  };
  for (const [name, schema] of Object.entries(pairs)) assert.deepEqual(required(name), keys(schema), name);
  // Requests: the browser's strict schemas carry the contract's fields.
  assert.deepEqual(required("ForumReasonRequest"), keys(forum.forumReasonRequestSchema));
  assert.deepEqual(required("ForumSuspendRequest"), keys(forum.forumSuspendRequestSchema));
  assert.deepEqual(required("ForumDecideRequest"), keys(forum.forumDecideRequestSchema));
  assert.deepEqual(required("ForumCategoryCreateRequest"), ["name", "slug"]);
  assert.deepEqual(required("ForumTopicCreateRequest"), keys(forum.forumTopicCreateSchema));
});

test("the desk's lists match the contract's enums", () => {
  assert.deepEqual(enumOf("ForumReportReason"), [...desk.forumReportReasons]);
  assert.deepEqual(enumOf("ForumCommentState"), [...desk.forumCommentStates]);
  assert.deepEqual(enumOf("ForumActionKind"), [...desk.forumActionKinds]);
  assert.deepEqual(enumOf("ForumStateConflictReason"), [...desk.forumStateReasons]);
  assert.deepEqual(enumOf("ForumTextRule").sort(), ["bad_characters", "empty", "invalid_unicode", "too_long"]);
  for (const reason of desk.forumReportReasons) assert.ok(desk.forumReportReasonLabel[reason]);
  for (const reason of desk.forumStateReasons) assert.ok(desk.forumStateReasonText[reason]);
});

test("every admin forum operation in the contract has an Admin route, and none extra", () => {
  const wanted = new Set();
  let current = null;
  for (const line of yaml.split("\n")) {
    const path = line.match(/^ {2}(\/v1\/admin\/forum\/\S*):$/);
    if (path) current = path[1].replace("/v1/admin/forum/", "").replace(/\{(id|principal)\}/g, ":$1");
    else if (/^ {2}\/\S*:$/.test(line)) current = null;
    const method = line.match(/^ {4}(get|post|patch|put|delete):$/);
    if (current && method) wanted.add(`${method[1].toUpperCase()} ${current}`);
  }
  // `/categories` alone is both a list and a create; the contract lists both methods under one path.
  const have = new Set(forumRoutes.map((r) => `${r.method} ${r.path.replace("admin/forum/", "")}`));
  assert.equal(wanted.size, 26);
  for (const item of wanted) assert.ok(have.has(item), `route for ${item}`);
  assert.deepEqual([...have].filter((item) => !wanted.has(item)), ["GET participation"]);
  assert.ok(forumRoutes.every((r) => r.audience === "staff" && r.mutation === (r.method !== "GET")));
  for (const r of forumRoutes) assert.ok(routes.includes(r), `${r.path} is registered`);
});

// ===== Routes =====

const project = "demo-airplane-games";
const origin = "http://site.test";
const member = `firebase:${project}:member1234567890abcdefgh`;
const t0 = "2026-12-10T10:00:00.000Z";
const adminRow = { role: "admin", state: "active", revision: 1, requestedAt: "2026-11-01T00:00:00.000Z", decidedAt: "2026-11-02T00:00:00.000Z" };

const author = { principal: member, callsign: "MAVERICK" };
const category = { id: 1, slug: "general", name: "General", position: 0, topicCount: 2, lastActivityAt: t0, createdAt: t0, updatedAt: t0 };
const topic = {
  id: 7, categoryId: 1, categorySlug: "general", slug: "welcome", title: "Welcome aboard", body: "First line.\n\nSecond <b>line</b>.", status: "published",
  locked: false, lockedAt: null, lockedBy: null, commentCount: 3, lastActivityAt: t0, createdBy: `firebase:${project}:admin`, createdAt: t0, updatedAt: t0,
};
const topicRef = { id: 7, slug: "welcome", title: "Welcome aboard", status: "published", locked: false, category: { id: 1, slug: "general", name: "General" } };
const comment = {
  id: 11, topicId: 7, state: "pending", body: "Hello <script>alert(1)</script>", author, createdAt: t0, visibleAt: null, approvedBy: null, approvedAt: null,
  removedBy: null, removedAt: null, removalReason: null, deletedAt: null, likeCount: 0,
};
const sanction = {
  id: 5, memberId: member, kind: "suspension", reason: "Be kind.", startsAt: t0, endsAt: "2027-01-01T00:00:00.000Z", status: "active",
  issuedBy: `firebase:${project}:admin`, liftedAt: null, liftedBy: null, liftReason: null,
};
const appeal = {
  id: 3, member: author, target: "sanction", sanction, comment: null, body: "Please reconsider.", erasedAt: null, status: "open", createdAt: t0,
  decidedBy: null, decidedAt: null, decisionReason: null,
};
const pages = { nextCursor: "abc_-1" };
const bodies = {
  summary: { pendingComments: 2, openReports: 1, openAppeals: 0 },
  categories: { categories: [category] },
  topics: { topics: [topic], ...pages },
  comments: { items: [comment], ...pages },
  queue: {
    items: [{ id: 11, topic: topicRef, author, body: "Hi", createdAt: t0, memberHistory: { approvedComments: 0, removedComments: 1, activeSanction: null } }],
    ...pages,
  },
  reports: {
    items: [{ status: "open", comment: { id: 11, state: "visible", body: "x", author, topic: topicRef }, reportCount: 2, reasons: [{ reason: "spam", count: 2 }], firstReportedAt: t0 }],
    ...pages,
  },
  commentReports: {
    items: [{ id: 9, reason: "abuse", note: "rude", status: "open", reporter: author, createdAt: t0, decidedBy: null, decidedAt: null, decisionReason: null }],
  },
  member: { principal: member, callsign: "MAVERICK", standing: { status: "suspended", sanction }, sanctions: [sanction], recentComments: [comment], appeals: [appeal] },
  appeals: { items: [appeal], ...pages },
  actions: {
    items: [{ id: 1, actor: "system:forum", kind: "comment_remove", reason: "r", memberId: member, commentId: 11, topicId: null, sanctionId: null, appealId: null, reportId: null, detail: { count: 1 }, createdAt: t0 }],
    ...pages,
  },
};

function harness({ reply = () => ({}), roles = { status: "ok", roles: [adminRow] }, staffRole = true } = {}) {
  const calls = [];
  const handle = dispatch(forumRoutes, {
    principal: (request) =>
      resolvePrincipal(request.headers, {
        verifier: {
          verify: async () => ({ userId: `firebase:${project}:editor`, email: "editor@example.com", fullName: null, emailVerified: true, expiresAt: 9999999999, authTime: 1 }),
        },
        cookieName: "aa_session",
        roles: async () => (staffRole ? roles : { status: "ok", roles: [] }),
        projectId: project,
        demoUid: "demo-uid",
      }),
    backend: () => ({
      getJson: async (path) => {
        calls.push({ method: "GET", path });
        return reply(path, "GET");
      },
      send: async (method, path, body) => {
        calls.push({ method, path, body });
        return reply(path, method);
      },
    }),
  });
  async function call(method, path, json) {
    const headers = { origin, cookie: "aa_session=staff", ...(json === undefined ? {} : { "content-type": "application/json" }) };
    const request = new Request(`${origin}/api/${path}`, { method, headers, body: json === undefined ? undefined : typeof json === "string" ? json : JSON.stringify(json) });
    const response = await handle(request, path.split("?")[0].split("/").map(decodeURIComponent));
    return { status: response.status, body: await response.json().catch(() => null), headers: response.headers };
  }
  return { call, calls };
}
const failing = (status, code, retryAfter, body = null) =>
  harness({ reply: () => { throw new BackendError(status, code, retryAfter, [], "", body); } });

const everyPath = [
  ["GET", "admin/forum/summary"], ["GET", "admin/forum/categories"], ["POST", "admin/forum/categories", { slug: "news", name: "News" }],
  ["PATCH", "admin/forum/categories/1", { updatedAt: t0, name: "x" }], ["GET", "admin/forum/topics"],
  ["POST", "admin/forum/topics", { categoryId: 1, slug: "hello", title: "Hello", body: "Body" }], ["PATCH", "admin/forum/topics/7", { updatedAt: t0, title: "Hey" }],
  ["GET", "admin/forum/topics/7/comments"], ["POST", "admin/forum/topics/7/lock", { reason: "r" }], ["GET", "admin/forum/queue/comments"],
  ["POST", "admin/forum/comments/11/approve"], ["POST", "admin/forum/comments/11/remove", { reason: "r" }], ["GET", "admin/forum/reports"],
  ["GET", "admin/forum/comments/11/reports"], ["POST", "admin/forum/comments/11/reports/dismiss", { reason: "r" }],
  ["GET", `admin/forum/members/${encodeURIComponent(member)}`], ["POST", `admin/forum/members/${encodeURIComponent(member)}/ban`, { reason: "r" }],
  ["POST", "admin/forum/sanctions/5/lift", { reason: "r" }], ["GET", "admin/forum/appeals"], ["POST", "admin/forum/appeals/3/decide", { decision: "accept", reason: "r" }],
  ["GET", "admin/forum/actions"], ["GET", "admin/forum/participation"],
];

test("mock roles: every Forum route is 404 FORUM_UNAVAILABLE with no backend call; a non-admin gets 403", async () => {
  const mock = harness({ roles: { status: "ok", roles: [adminRow], source: "mock" } });
  const other = harness({ roles: { status: "ok", roles: [{ ...adminRow, role: "photographer" }] } });
  for (const [method, path, body] of everyPath) {
    const res = await mock.call(method, path, body);
    assert.deepEqual([res.status, res.body.code], [404, "FORUM_UNAVAILABLE"], path);
    assert.equal((await other.call(method, path, body)).status, 403, path);
  }
  assert.equal(mock.calls.length + other.calls.length, 0);
});

test("a read per family returns a contract-shaped body, with the filters forwarded", async () => {
  const cases = [
    ["admin/forum/summary", "/v1/admin/forum/summary", bodies.summary],
    ["admin/forum/categories", "/v1/admin/forum/categories", bodies.categories],
    ["admin/forum/topics?limit=10&cursor=abc_-1&categoryId=1&status=hidden&locked=true", "/v1/admin/forum/topics?limit=10&cursor=abc_-1&categoryId=1&status=hidden&locked=true", bodies.topics],
    ["admin/forum/topics/7/comments?state=pending", "/v1/admin/forum/topics/7/comments?state=pending", bodies.comments],
    ["admin/forum/queue/comments?topicId=7", "/v1/admin/forum/queue/comments?topicId=7", bodies.queue],
    ["admin/forum/reports?status=dismissed&reason=spam", "/v1/admin/forum/reports?status=dismissed&reason=spam", bodies.reports],
    ["admin/forum/comments/11/reports", "/v1/admin/forum/comments/11/reports", bodies.commentReports],
    [`admin/forum/members/${encodeURIComponent(member)}`, `/v1/admin/forum/members/${encodeURIComponent(member)}`, bodies.member],
    ["admin/forum/appeals?status=accepted", "/v1/admin/forum/appeals?status=accepted", bodies.appeals],
    [`admin/forum/actions?member=${encodeURIComponent(member)}&kind=comment_remove&actor=system%3Aforum&commentId=11`, `/v1/admin/forum/actions?kind=comment_remove&member=${encodeURIComponent(member)}&actor=system%3Aforum&commentId=11`, bodies.actions],
  ];
  for (const [path, backendPath, body] of cases) {
    const h = harness({ reply: () => ({ ...body, future: 1 }) });
    const res = await h.call("GET", path);
    assert.deepEqual([res.status, res.body, res.headers.get("cache-control")], [200, body, "no-store"], path);
    assert.equal(h.calls.length, 1, path);
    assert.equal(h.calls[0].method, "GET");
    // The same query as a set: the order in which keys are forwarded is not part of the contract.
    const [p1, q1] = h.calls[0].path.split("?");
    const [p2, q2] = backendPath.split("?");
    assert.equal(p1, p2, path);
    assert.deepEqual([...new URLSearchParams(q1)].sort(), [...new URLSearchParams(q2)].sort(), path);
  }
});

test("participation: only the switch is read, from the public categories", async () => {
  const h = harness({ reply: () => ({ participationOpen: false, categories: [] }) });
  const res = await h.call("GET", "admin/forum/participation");
  assert.deepEqual([res.status, res.body], [200, { participationOpen: false }]);
  assert.equal(h.calls[0].path, "/v1/public/forum/categories");
});

test("a write per family sends the checked body and returns the updated object", async () => {
  const cases = [
    ["POST", "admin/forum/categories", { slug: "news", name: " News " }, "/v1/admin/forum/categories", { slug: "news", name: "News" }, category, 201],
    ["PATCH", "admin/forum/categories/1", { updatedAt: t0, position: 3 }, "/v1/admin/forum/categories/1", { updatedAt: t0, position: 3 }, category, 200],
    ["POST", "admin/forum/topics", { categoryId: 1, slug: "hello", title: "Hello", body: "Body" }, "/v1/admin/forum/topics", { categoryId: 1, slug: "hello", title: "Hello", body: "Body" }, topic, 201],
    ["PATCH", "admin/forum/topics/7", { updatedAt: t0, body: "New" }, "/v1/admin/forum/topics/7", { updatedAt: t0, body: "New" }, topic, 200],
    ["POST", "admin/forum/topics/7/hide", { reason: "  spam  " }, "/v1/admin/forum/topics/7/hide", { reason: "spam" }, topic, 200],
    ["POST", "admin/forum/topics/7/unlock", { reason: "ok" }, "/v1/admin/forum/topics/7/unlock", { reason: "ok" }, topic, 200],
    ["POST", "admin/forum/comments/11/approve", undefined, "/v1/admin/forum/comments/11/approve", undefined, comment, 200],
    ["POST", "admin/forum/comments/11/remove", { reason: "no" }, "/v1/admin/forum/comments/11/remove", { reason: "no" }, comment, 200],
    ["POST", "admin/forum/comments/11/restore", { reason: "yes" }, "/v1/admin/forum/comments/11/restore", { reason: "yes" }, comment, 200],
    ["POST", "admin/forum/comments/11/reports/dismiss", { reason: "fine" }, "/v1/admin/forum/comments/11/reports/dismiss", { reason: "fine" }, bodies.reports.items[0], 200],
    ["POST", `admin/forum/members/${encodeURIComponent(member)}/suspend`, { endsAt: "2099-01-01T23:59:59Z", reason: "cool off" }, `/v1/admin/forum/members/${encodeURIComponent(member)}/suspend`, { endsAt: "2099-01-01T23:59:59Z", reason: "cool off" }, sanction, 201],
    ["POST", `admin/forum/members/${encodeURIComponent(member)}/ban`, { reason: "bye" }, `/v1/admin/forum/members/${encodeURIComponent(member)}/ban`, { reason: "bye" }, sanction, 201],
    ["POST", "admin/forum/sanctions/5/lift", { reason: "ok" }, "/v1/admin/forum/sanctions/5/lift", { reason: "ok" }, sanction, 200],
    ["POST", "admin/forum/appeals/3/decide", { decision: "reject", reason: "no" }, "/v1/admin/forum/appeals/3/decide", { decision: "reject", reason: "no" }, appeal, 200],
  ];
  for (const [method, path, sent, backendPath, backendBody, answer, status] of cases) {
    const h = harness({ reply: () => ({ ...answer, future: 1 }) });
    const res = await h.call(method, path, sent);
    assert.deepEqual([res.status, res.body], [status, answer], path);
    assert.deepEqual(h.calls, [{ method, path: backendPath, body: backendBody }], path);
  }
});

test("a reason is required, trimmed and at most 500 code points after NFC: refused before any backend call", async () => {
  const h = harness({ reply: () => topic });
  const send = (reason) => h.call("POST", "admin/forum/topics/7/lock", { reason });
  for (const blank of ["", "   ", "\n\t "]) {
    const res = await send(blank);
    assert.deepEqual([res.status, res.body.code], [422, "REASON_REQUIRED"]);
  }
  const long = await send("x".repeat(501));
  assert.deepEqual([long.status, long.body.code], [422, "REASON_INVALID"]);
  assert.equal((await send("x".repeat(500))).status, 200);
  assert.equal((await send(`  ${"x".repeat(500)}  `)).status, 200, "trimmed before counting");
  // Code points, not UTF-16 units: 500 astral characters is 1000 units but 500 code points.
  assert.equal((await send("\u{1F6E9}".repeat(500))).status, 200);
  assert.equal((await send("\u{1F6E9}".repeat(501))).status, 422);
  // NFC: "e" + combining acute is one code point once composed, so 500 pairs fit.
  assert.equal((await send("é".repeat(500))).status, 200);
  assert.equal(h.calls.at(-1).body.reason, "é".repeat(500));
  assert.equal(h.calls.length, 4);
  assert.equal((await h.call("POST", "admin/forum/topics/7/lock", { reason: 5 })).status, 400);
  assert.equal((await h.call("POST", "admin/forum/topics/7/lock", {})).status, 400);
  assert.equal(h.calls.length, 4);
});

test("title, body and name follow the contract's limits in NFC code points; nothing is sent when they break", async () => {
  const h = harness({ reply: () => topic });
  const create = (over) => h.call("POST", "admin/forum/topics", { categoryId: 1, slug: "hello", title: "Hello", body: "Body", ...over });
  for (const over of [{ title: "ab" }, { title: "x".repeat(121) }, { body: "" }, { body: "x".repeat(20001) }]) {
    const res = await create(over);
    assert.deepEqual([res.status, res.body.code], [422, "FORUM_TEXT_INVALID"], JSON.stringify(over).slice(0, 40));
  }
  assert.equal((await create({ title: "x".repeat(120), body: "\u{1F6E9}".repeat(20000) })).status, 201);
  assert.equal((await create({ title: "abc" })).status, 201);
  assert.equal((await h.call("POST", "admin/forum/categories", { slug: "news", name: "x".repeat(81) })).body.code, "FORUM_TEXT_INVALID");
  assert.equal((await h.call("POST", "admin/forum/categories", { slug: "news", name: "   " })).body.code, "FORUM_TEXT_INVALID");
  assert.equal(h.calls.length, 2);
  // Structure: a bad slug, an unknown key, an edit with nothing to change, a stale-less edit.
  for (const over of [{ slug: "Bad Slug" }, { slug: "ab" }, { extra: 1 }, { categoryId: "1" }, { categoryId: 0 }]) assert.equal((await create(over)).status, 400);
  assert.equal((await h.call("PATCH", "admin/forum/topics/7", { updatedAt: t0 })).status, 400);
  assert.equal((await h.call("PATCH", "admin/forum/topics/7", { title: "Hey" })).status, 400);
  assert.equal((await h.call("PATCH", "admin/forum/categories/1", { updatedAt: "yesterday", name: "x" })).status, 400);
  assert.equal(h.calls.length, 2);
});

test("suspend needs an end date with an offset in the future; decide needs accept or reject", async () => {
  const h = harness({ reply: () => sanction });
  const path = `admin/forum/members/${encodeURIComponent(member)}/suspend`;
  assert.deepEqual((({ status, body }) => [status, body.code])(await h.call("POST", path, { endsAt: "2020-01-01T00:00:00Z", reason: "r" })), [422, "END_DATE_NOT_FUTURE"]);
  for (const bad of [{ reason: "r" }, { endsAt: "2099-01-01", reason: "r" }, { endsAt: "2099-01-01T00:00:00", reason: "r" }, { endsAt: "2099-01-01T00:00:00Z" }])
    assert.ok([400, 422].includes((await h.call("POST", path, bad)).status));
  assert.equal((await h.call("POST", "admin/forum/appeals/3/decide", { decision: "maybe", reason: "r" })).status, 400);
  assert.equal((await h.call("POST", "admin/forum/appeals/3/decide", { reason: "r" })).status, 400);
  assert.equal(h.calls.length, 0);
});

test("bad ids, cursors, limits, filters and principals are refused with no backend call", async () => {
  const h = harness({ reply: () => ({}) });
  const bad = [
    ["GET", "admin/forum/topics/0/comments"], ["GET", "admin/forum/topics/abc/comments"], ["GET", "admin/forum/topics/-1/comments"],
    ["GET", "admin/forum/topics/9007199254740993/comments"], ["GET", "admin/forum/comments/1.5/reports"], ["POST", "admin/forum/comments/01/approve"],
    ["POST", "admin/forum/sanctions/x/lift", { reason: "r" }], ["POST", "admin/forum/appeals/%20/decide", { decision: "accept", reason: "r" }],
    ["GET", "admin/forum/topics?cursor=a%20b"], ["GET", "admin/forum/topics?cursor=a.b"], ["GET", `admin/forum/topics?cursor=${"a".repeat(513)}`], ["GET", "admin/forum/topics?cursor="],
    ["GET", "admin/forum/topics?limit=0"], ["GET", "admin/forum/topics?limit=51"], ["GET", "admin/forum/topics?limit=x"], ["GET", "admin/forum/topics?limit=5&limit=6"],
    ["GET", "admin/forum/topics?status=draft"], ["GET", "admin/forum/topics?locked=yes"], ["GET", "admin/forum/topics?categoryId=0"], ["GET", "admin/forum/topics?x=1"],
    ["GET", "admin/forum/reports?status=all"], ["GET", "admin/forum/reports?reason=rude"], ["GET", "admin/forum/appeals?status=done"],
    ["GET", "admin/forum/topics/7/comments?state=hidden"], ["GET", "admin/forum/queue/comments?topicId=x"], ["GET", "admin/forum/summary?x=1"],
    ["GET", "admin/forum/actions?kind=nope"], ["GET", "admin/forum/actions?actor=firebase:x"], ["GET", "admin/forum/actions?member=firebase:other-project:abc"],
    ["GET", "admin/forum/members/firebase:other-project:abc"], ["GET", "admin/forum/members/a%2Fb"], ["POST", "admin/forum/members/firebase:x/ban", { reason: "r" }],
    ["POST", "admin/forum/comments/11/approve?x=1"],
  ];
  for (const [method, path, body] of bad) assert.equal((await h.call(method, path, body)).status, 400, `${method} ${path}`);
  assert.equal(h.calls.length, 0);
  // A bare uid is read as a member of this project.
  const ok = harness({ reply: () => bodies.member });
  assert.equal((await ok.call("GET", "admin/forum/members/member1234567890abcdefgh")).status, 200);
  assert.equal(ok.calls[0].path, `/v1/admin/forum/members/${encodeURIComponent(member)}`);
});

test("a body that is not JSON, or is too large, is refused with no backend call", async () => {
  const h = harness({ reply: () => topic });
  assert.equal((await h.call("POST", "admin/forum/topics/7/lock", "not json")).status, 400);
  const huge = await h.call("POST", "admin/forum/topics", JSON.stringify({ categoryId: 1, slug: "hello", title: "Hello", body: "x".repeat(100000) }));
  assert.equal(huge.status, 413);
  assert.equal(h.calls.length, 0);
});

test("409 version_conflict is VERSION_CONFLICT; each forum_state_conflict reason has its own text", async () => {
  const stale = await failing(409, "version_conflict").call("PATCH", "admin/forum/topics/7", { updatedAt: t0, title: "Hey" });
  assert.deepEqual([stale.status, stale.body.code], [409, "VERSION_CONFLICT"]);
  const texts = new Set();
  for (const reason of desk.forumStateReasons) {
    const res = await failing(409, "forum_state_conflict", undefined, { extra: { reason }, error: { code: "forum_state_conflict", message: "m" } }).call("POST", "admin/forum/comments/11/approve");
    assert.deepEqual([res.status, res.body.code], [409, "FORUM_STATE_CONFLICT"], reason);
    assert.equal(res.body.error, desk.forumStateReasonText[reason], reason);
    texts.add(res.body.error);
  }
  assert.equal(texts.size, desk.forumStateReasons.length);
  assert.equal(
    (await failing(409, "forum_state_conflict", undefined, { extra: { reason: "not_pending" } }).call("POST", "admin/forum/comments/11/approve")).body.error,
    "Another admin or the author already decided this comment.",
  );
  // An unknown reason, or no `extra` at all, still reads as a state conflict.
  for (const body of [{ extra: { reason: "brand_new" } }, null, { error: { code: "forum_state_conflict" } }])
    assert.equal((await failing(409, "forum_state_conflict", undefined, body).call("POST", "admin/forum/comments/11/approve")).body.code, "FORUM_STATE_CONFLICT");
});

test("422 from the backend: reasons, forum_text_invalid with rule and max, end dates", async () => {
  const p = "admin/forum/topics/7/lock";
  assert.equal((await failing(422, "reason_required").call("POST", p, { reason: "r" })).body.code, "REASON_REQUIRED");
  assert.equal((await failing(422, "reason_invalid").call("POST", p, { reason: "r" })).body.code, "REASON_INVALID");
  const text = await failing(422, "forum_text_invalid", undefined, { extra: { rule: "too_long", max: 120 } }).call("PATCH", "admin/forum/topics/7", { updatedAt: t0, title: "Hey" });
  assert.deepEqual([text.status, text.body.code], [422, "FORUM_TEXT_INVALID"]);
  assert.match(text.body.error, /120/);
  for (const rule of ["empty", "too_long", "bad_characters", "invalid_unicode"]) {
    const res = await failing(422, "forum_text_invalid", undefined, { extra: { rule, max: 5 } }).call("PATCH", "admin/forum/topics/7", { updatedAt: t0, title: "Hey" });
    assert.equal(res.status, 422, rule);
    assert.equal(res.body.error, desk.forumTextRuleText(rule, 5), rule);
  }
  const suspend = `admin/forum/members/${encodeURIComponent(member)}/suspend`;
  const body = { endsAt: "2099-01-01T00:00:00Z", reason: "r" };
  assert.equal((await failing(422, "end_date_required").call("POST", suspend, body)).body.code, "END_DATE_REQUIRED");
  assert.equal((await failing(422, "end_date_not_future").call("POST", suspend, body)).body.code, "END_DATE_NOT_FUTURE");
  assert.equal((await failing(422, "something_else").call("POST", p, { reason: "r" })).body.code, "CONTENT_INVALID");
});

test("404, 401, 403, 429 with Retry-After, 503, an unreachable backend and an off-contract answer", async () => {
  const read = (h) => h.call("GET", "admin/forum/summary");
  assert.equal((await read(failing(404, "not_found"))).body.code, "NOT_FOUND");
  assert.equal((await read(failing(401, "unauthorized"))).status, 401);
  assert.deepEqual((({ status, body }) => [status, body.code])(await read(failing(403, "forbidden"))), [403, "FORBIDDEN"]);
  const limited = await read(failing(429, "rate_limited", 7));
  assert.deepEqual([limited.status, limited.body.code, limited.headers.get("retry-after")], [429, "RATE_LIMITED", "7"]);
  const viaExtra = await read(failing(429, "rate_limited", undefined, { extra: { bucket: "hour", retryAfterSeconds: 61.2 } }));
  assert.equal(viaExtra.headers.get("retry-after"), "62");
  assert.equal((await read(failing(503, "service_unavailable"))).status, 503);
  assert.equal((await read(failing(0, "unreachable"))).status, 503);
  assert.equal((await read(failing(500, "internal"))).status, 503);
  // Off contract: an unexpected 4xx, a wrong shape, a missing field, a non-JSON answer.
  assert.equal((await read(failing(418, "teapot"))).status, 502);
  for (const reply of [{ pendingComments: "2", openReports: 1, openAppeals: 0 }, { pendingComments: 2 }, "oops", null, []]) {
    const res = await read(harness({ reply: () => reply }));
    assert.deepEqual([res.status, res.body.code], [502, "BACKEND_CONTRACT"]);
  }
  const writeOff = await harness({ reply: () => ({ ...comment, state: "approved" }) }).call("POST", "admin/forum/comments/11/approve");
  assert.equal(writeOff.status, 502);
  const topicOff = await harness({ reply: () => ({ topics: [{ ...topic, status: "draft" }], nextCursor: null }) }).call("GET", "admin/forum/topics");
  assert.equal(topicOff.status, 502);
});

test("an unknown report reason or action kind from a newer backend is shown, not refused", async () => {
  const reports = { items: [{ ...bodies.reports.items[0], reasons: [{ reason: "harassment", count: 1 }] }], nextCursor: null };
  const res = await harness({ reply: () => reports }).call("GET", "admin/forum/reports");
  assert.deepEqual([res.status, res.body.items[0].reasons[0].reason], [200, "harassment"]);
  const actions = { items: [{ ...bodies.actions.items[0], kind: "topic_move" }], nextCursor: null };
  assert.equal((await harness({ reply: () => actions }).call("GET", "admin/forum/actions")).body.items[0].kind, "topic_move");
});

test("a mutation from another origin is refused before the principal or the backend", async () => {
  const h = harness({ reply: () => topic });
  const handle = dispatch(forumRoutes, { principal: async () => { throw new Error("must not be called"); }, backend: () => { throw new Error("must not be called"); } });
  const response = await handle(new Request(`${origin}/api/admin/forum/topics/7/lock`, { method: "POST", headers: { origin: "http://evil.test", "content-type": "application/json" }, body: JSON.stringify({ reason: "r" }) }), ["admin", "forum", "topics", "7", "lock"]);
  assert.equal(response.status, 403);
  assert.equal(h.calls.length, 0);
});
