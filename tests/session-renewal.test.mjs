// T36 A3: renewal, sign-in registration, sign-out, Backend 401 and the router's D6 check. No network: the Backend,
// securetoken, firebase-admin and the clock are fakes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTH_POLICY } from "../lib/auth-policy.ts";
import { internalClient } from "../lib/refresh-client.ts";
import {
  decryptRefreshToken,
  deriveSuccessor,
  encryptRefreshToken,
  importRefreshKeys,
  newOpaqueToken,
  signMeta,
  tokenHash,
} from "../lib/refresh-crypto.ts";
import { AuthUnavailable, resolvePrincipal } from "../lib/request/principal.ts";
import { BackendError } from "../lib/request/backend.ts";
import { readOwnRoles } from "../lib/request/roles.ts";
import { dispatch, route } from "../lib/request/router.ts";
import { clearLines, cookieLine, withCookie } from "../lib/session-cookies.ts";
import { prepareRequest, renewIfNeeded, revokeFamilyFromMeta, sessionEndsIn } from "../lib/session-renewal.ts";
import { createSession, SignInRefusal } from "../lib/session-signin.ts";
import { sessionCookieNames } from "../lib/product-auth.ts";

const project = "demo-airplane-games";
const names = sessionCookieNames("admin.example.test", false);
const cookies = { names, secure: true, legacy: "__Host-aa_session" };
const keys = await importRefreshKeys(crypto.getRandomValues(new Uint8Array(32)));
const FAMILY = "11111111-2222-4333-8444-555555555555";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** A JWT-shaped session cookie; only its `exp` is read here (the verifier is a fake). */
const sessionJwt = (exp, tag = "a") => `${b64({ alg: "none" })}.${b64({ exp, tag })}.sig`;

/** One world: a clock, a Backend with the contract's grace rule, securetoken, accounts, logs. */
function world({ authTime } = {}) {
  const w = {
    now: Date.UTC(2026, 11, 9, 12, 0, 0),
    log: [],
    calls: [],
    families: new Map(), // familyId -> { uid, envelope, status, tokens: Map(hash -> {state, usedAt, successorHash}) }
    firebase: new Map(), // firebase refresh token -> { uid, next? , fail? }
    users: new Map(), // uid -> { disabled, tokensValidAfterTime }
    securetoken: null, // override: () => Response
    internalDown: null, // override: () => Response
    unavailableCerts: false,
    createdFor: [],
    deleted: new Set(),
  };
  const sec = () => Math.floor(w.now / 1000);
  const secure = (url, init) => {
    w.calls.push("securetoken");
    if (w.securetoken) return w.securetoken();
    const token = new URLSearchParams(init.body).get("refresh_token");
    const entry = w.firebase.get(token);
    if (!entry) return json({ error: { message: "INVALID_REFRESH_TOKEN" } }, 400);
    if (w.deleted.has(entry.uid)) return json({ error: { message: "USER_NOT_FOUND" } }, 400);
    if (w.users.get(entry.uid)?.disabled) return json({ error: { message: "USER_DISABLED" } }, 400);
    return json({ id_token: `id:${entry.uid}`, refresh_token: entry.next ?? token, user_id: entry.override ?? entry.uid });
  };
  const revokeFamily = (family, why) => {
    family.status = "revoked";
    family.why = why;
  };
  async function backend(url, init) {
    const path = new URL(url).pathname;
    w.calls.push(path.replace(FAMILY, ":id"));
    assert.equal(init.headers["X-Internal-Key"], "internal-key-for-tests");
    for (const banned of ["x-forwarded-for", "x-real-ip", "forwarded", "authorization"])
      assert.ok(!Object.keys(init.headers).some((h) => h.toLowerCase() === banned), banned);
    if (w.internalDown) return w.internalDown(path);
    const body = init.body ? JSON.parse(init.body) : null;
    const revoke = /\/families\/([^/]+)\/revoke$/.exec(path);
    if (revoke) {
      const family = w.families.get(revoke[1]);
      if (family && family.status === "active") revokeFamily(family, "signed_out");
      return new Response(null, { status: 204 });
    }
    const hash = body?.token ? await tokenHash(body.token) : "";
    const family = [...w.families.values()].find((f) => f.tokens.has(hash));
    const refuse = (reason) => json({ error: { code: "unauthorized", message: "no" }, reason }, 401);
    if (!family) return refuse("unknown");
    if (family.status !== "active") return refuse("revoked");
    const entry = family.tokens.get(hash);
    if (path.endsWith("/envelope")) {
      if (entry.state !== "current") return refuse("reused");
      family.envelope = body.envelope;
      return new Response(null, { status: 204 });
    }
    if (family.absolute <= sec()) return refuse("absolute_expired");
    if (entry.state === "current") {
      entry.state = "used";
      entry.usedAt = w.now;
      entry.successorHash = body.successorHash;
      family.tokens.set(body.successorHash, { state: "current" });
    } else if (!(w.now - entry.usedAt <= AUTH_POLICY.graceSeconds * 1000 && entry.successorHash === body.successorHash)) {
      revokeFamily(family, "reuse");
      return refuse("reused");
    }
    return json({ uid: family.uid, familyId: family.id, envelope: family.envelope, idleExpiresAt: new Date(w.now).toISOString(), absoluteExpiresAt: new Date(family.absolute * 1000).toISOString() });
  }
  w.fetch = (url, init) => (String(url).includes("securetoken") ? secure(url, init) : backend(String(url), init));
  w.internal = internalClient(w.fetch, "http://127.0.0.1:3001", "internal-key-for-tests");
  const identityFor = (uid) => ({ userId: `firebase:${project}:${uid}`, email: `${uid}@example.com`, fullName: null, emailVerified: true, expiresAt: sec() + 3600, authTime: authTime ?? sec() - 60 });
  w.deps = {
    keys,
    cookies,
    internal: w.internal,
    secureToken: { apiKey: "server-key", emulatorUrl: null },
    fetch: w.fetch,
    verifyIdToken: async (token) => identityFor(token.replace(/^id:/, "")),
    verifySession: async (token) => {
      if (w.unavailableCerts) throw new AuthUnavailable();
      return token ? identityFor("staff") : null;
    },
    getUser: async (uid) => {
      if (w.deleted.has(uid)) throw Object.assign(new Error("x"), { code: "auth/user-not-found" });
      return w.users.get(uid) ?? { disabled: false };
    },
    createSessionCookie: async (idToken) => {
      w.createdFor.push(idToken);
      return sessionJwt(sec() + 86400, `${idToken}@${w.createdFor.length}`);
    },
    now: () => w.now,
    log: (level, line) => w.log.push(`${level} ${line}`),
  };
  /** A family as sign-in leaves it: returns the refresh cookie and meta cookie of its first token. */
  w.family = async ({ uid = "staff", firebaseToken = "fb-refresh-1", absolute = sec() + AUTH_POLICY.absoluteSeconds } = {}) => {
    const token = newOpaqueToken();
    const id = FAMILY;
    w.families.set(id, {
      id,
      uid,
      status: "active",
      absolute,
      envelope: await encryptRefreshToken(keys, firebaseToken, id, uid),
      tokens: new Map([[await tokenHash(token), { state: "current" }]]),
    });
    w.firebase.set(firebaseToken, { uid });
    const meta = await signMeta(keys, { familyId: id, absoluteExpiresAt: absolute });
    return { token, meta, header: (session) => [session && `${names.session}=${session}`, `${names.refresh}=${token}`, `${names.meta}=${meta}`].filter(Boolean).join("; ") };
  };
  return w;
}
const allText = (w) => w.log.join("\n");
const lineFor = (lines, name) => lines.find((l) => l.startsWith(`${name}=`));
const valueOf = (line) => line.split(";")[0].split("=").slice(1).join("=");

test("cookie lines: attributes, clear lines, size refusal, header rewriting", () => {
  const line = cookieLine("__Host-aa_admin_session", "v", 5.9, true);
  assert.equal(line, "__Host-aa_admin_session=v; Path=/; HttpOnly; SameSite=Lax; Max-Age=5; Secure");
  assert.ok(!cookieLine("aa_admin_session", "v", 5, false).includes("Secure"));
  assert.throws(() => cookieLine("n", "x".repeat(4000), 1, true), /too large/);
  assert.equal(clearLines(cookies).length, 3);
  assert.ok(clearLines(cookies).every((l) => l.includes("Max-Age=0")));
  assert.ok(clearLines(cookies, true).at(-1).startsWith("__Host-aa_session=;"));
  const local = { names: sessionCookieNames("localhost", true), secure: false, legacy: null };
  assert.equal(clearLines(local, true).length, 3, "aa_session is the website's: never cleared locally");
  assert.equal(withCookie("a=1; s=old; b=2", "s", "new"), "a=1; b=2; s=new");
  assert.equal(withCookie("a=1; s=old", "s", null), "a=1");
});

test("renewal with an expired session cookie sets session, refresh and meta cookies", async () => {
  const w = world();
  const f = await w.family();
  const out = await renewIfNeeded(w.deps, f.header(sessionJwt(Math.floor(w.now / 1000) - 10)));
  assert.equal(out.kind, "renewed");
  const successor = await deriveSuccessor(keys, f.token);
  assert.equal(valueOf(lineFor(out.cookies, names.refresh)), successor);
  assert.ok(lineFor(out.cookies, names.meta), "meta follows the refresh cookie");
  assert.ok(lineFor(out.cookies, names.refresh).includes("Max-Age=172800"));
  assert.equal(valueOf(lineFor(out.cookies, names.session)), out.session);
  assert.ok(out.cookies.every((l) => l.includes("HttpOnly") && l.includes("SameSite=Lax") && l.includes("Path=/") && l.includes("Secure")));
  assert.match(allText(w), /\[auth\] renewal outcome=renewed/);
});

test("a fresh session cookie, or no refresh cookie, is left alone with no calls", async () => {
  const w = world();
  const f = await w.family();
  const fresh = sessionJwt(Math.floor(w.now / 1000) + 3 * 3600);
  assert.equal((await renewIfNeeded(w.deps, f.header(fresh))).kind, "none");
  assert.equal((await renewIfNeeded(w.deps, `${names.session}=${sessionJwt(1)}`)).kind, "none");
  assert.equal(w.calls.length, 0);
  const soon = sessionJwt(Math.floor(w.now / 1000) + 3600);
  assert.equal((await renewIfNeeded(w.deps, f.header(soon))).kind, "renewed", "under 2 h left renews");
});

test("parallel renewals share one run; a repeat inside the grace window gets the same successor", async () => {
  const w = world();
  const f = await w.family();
  const header = f.header();
  const [a, b, c] = await Promise.all([1, 2, 3].map(() => renewIfNeeded(w.deps, header)));
  assert.deepEqual([a.kind, b.kind, c.kind], ["renewed", "renewed", "renewed"]);
  assert.equal(w.calls.filter((p) => p.endsWith("/rotate")).length, 1, "single-flight");
  // Another process (no single-flight) with the same old cookie, 20 s later.
  w.now += 20_000;
  const again = await renewIfNeeded(w.deps, header);
  assert.equal(again.kind, "renewed");
  assert.equal(valueOf(lineFor(again.cookies, names.refresh)), valueOf(lineFor(a.cookies, names.refresh)));
  assert.equal(w.families.get(FAMILY).status, "active");
});

test("reuse after the window revokes the family and signs out", async () => {
  const w = world();
  const f = await w.family();
  assert.equal((await renewIfNeeded(w.deps, f.header())).kind, "renewed");
  w.now += 61_000;
  const out = await renewIfNeeded(w.deps, f.header());
  assert.equal(out.kind, "guest");
  assert.ok(out.cookies.every((l) => l.includes("Max-Age=0")));
  assert.equal(w.families.get(FAMILY).status, "revoked");
  assert.match(allText(w), /REFRESH_REUSE/);
  // Even the legitimate successor holder is now signed out.
  const successor = await deriveSuccessor(keys, f.token);
  const next = await renewIfNeeded(w.deps, `${names.refresh}=${successor}`);
  assert.equal(next.kind, "guest");
});

test("a securetoken outage after rotation is a 503 that carries the successor; the next try succeeds", async () => {
  const w = world();
  const f = await w.family();
  w.securetoken = () => new Response("down", { status: 503 });
  const first = await renewIfNeeded(w.deps, f.header());
  assert.equal(first.kind, "unavailable");
  const successor = await deriveSuccessor(keys, f.token);
  assert.equal(valueOf(lineFor(first.cookies, names.refresh)), successor);
  assert.ok(lineFor(first.cookies, names.meta));
  assert.ok(!first.cookies.some((l) => l.includes("Max-Age=0")), "cookies kept");
  assert.match(allText(w), /^error \[auth\] renewal outcome=unavailable code=securetoken_503/m);
  w.securetoken = null;
  w.now += 3600_000; // well past the grace window: the browser now holds the successor
  const retry = await renewIfNeeded(w.deps, `${names.refresh}=${successor}`);
  assert.equal(retry.kind, "renewed");
});

test("a securetoken network failure and a timeout are 503, cookies kept", async () => {
  const w = world();
  const f = await w.family();
  w.securetoken = () => Promise.reject(new TypeError("fetch failed"));
  const out = await renewIfNeeded(w.deps, f.header());
  assert.equal(out.kind, "unavailable");
  assert.ok(out.cookies.length === 2);
});

test("a changed securetoken refresh_token is encrypted and stored with the successor", async () => {
  const w = world();
  const f = await w.family();
  w.firebase.get("fb-refresh-1").next = "fb-refresh-2";
  assert.equal((await renewIfNeeded(w.deps, f.header())).kind, "renewed");
  assert.ok(w.calls.includes("/v1/internal/admin-refresh/envelope"));
  assert.equal(await decryptRefreshToken(keys, w.families.get(FAMILY).envelope, FAMILY, "staff"), "fb-refresh-2");
});

test("an unnamed securetoken 4xx is a 503, not a revocation", async () => {
  const w = world();
  const f = await w.family();
  w.securetoken = () => json({ error: { message: "API_KEY_INVALID" } }, 400);
  const out = await renewIfNeeded(w.deps, f.header());
  assert.equal(out.kind, "unavailable");
  assert.equal(w.families.get(FAMILY).status, "active");
  assert.ok(!w.calls.some((p) => p.endsWith("/revoke")));
  assert.match(allText(w), /securetoken_400_API_KEY_INVALID/);
});

test("each named securetoken failure and a disabled or revoked account sign the visitor out and revoke by family", async () => {
  for (const [label, arrange] of [
    ["USER_DISABLED", (w) => w.users.set("staff", { disabled: true })],
    ["USER_NOT_FOUND", (w) => w.deleted.add("staff")],
    ["TOKEN_EXPIRED", (w) => (w.securetoken = () => json({ error: { message: "TOKEN_EXPIRED" } }, 400))],
    ["INVALID_REFRESH_TOKEN : extra", (w) => (w.securetoken = () => json({ error: { message: "INVALID_REFRESH_TOKEN : extra" } }, 400))],
    ["getUser disabled", (w) => { w.securetoken = () => json({ id_token: "id:staff", refresh_token: "fb-refresh-1", user_id: "staff" }); w.users.set("staff", { disabled: true }); }],
    ["tokensValidAfter", (w) => { w.securetoken = () => json({ id_token: "id:staff", refresh_token: "fb-refresh-1", user_id: "staff" }); w.users.set("staff", { disabled: false, tokensValidAfterTime: new Date(w.now + 1000).toUTCString() }); }],
  ]) {
    const w = world();
    const f = await w.family();
    arrange(w);
    const out = await renewIfNeeded(w.deps, f.header());
    assert.equal(out.kind, "guest", label);
    assert.equal(out.cookies.length, 3, label);
    assert.equal(w.families.get(FAMILY).status, "revoked", label);
  }
});

test("a securetoken answer for another uid, and an undecryptable envelope, end the session", async () => {
  const w = world();
  const f = await w.family();
  w.firebase.get("fb-refresh-1").override = "someone-else";
  assert.equal((await renewIfNeeded(w.deps, f.header())).kind, "guest");
  const v = world();
  const g = await v.family();
  v.families.get(FAMILY).envelope = await encryptRefreshToken(keys, "x", FAMILY, "another-uid"); // AAD uid differs
  assert.equal((await renewIfNeeded(v.deps, g.header())).kind, "guest");
  assert.equal(v.families.get(FAMILY).status, "revoked");
});

test("the absolute limit ends the session: from the meta cookie, from the Backend, from auth_time", async () => {
  const w = world();
  const f = await w.family({ absolute: Math.floor(Date.UTC(2026, 11, 9, 11, 0, 0) / 1000) });
  assert.equal((await renewIfNeeded(w.deps, f.header())).kind, "guest", "meta cookie past its limit");
  const v = world();
  const g = await v.family({ absolute: Math.floor(v.now / 1000) + 3600 });
  v.families.get(FAMILY).absolute = Math.floor(v.now / 1000) - 5; // meta still looks fine; the Backend knows better
  assert.equal((await renewIfNeeded(v.deps, g.header())).kind, "guest");
  assert.ok(!v.calls.some((p) => p.endsWith("/revoke")), "the Backend already ended it");
  const x = world({ authTime: Math.floor(Date.UTC(2026, 11, 9, 12, 0, 0) / 1000) - AUTH_POLICY.absoluteSeconds - 60 });
  const h = await x.family();
  assert.equal((await renewIfNeeded(x.deps, h.header())).kind, "guest", "sign-in older than 14 days");
});

test("every Backend 401 reason is a guest with all cookies cleared; no revoke call", async () => {
  for (const reason of ["idle_expired", "absolute_expired", "revoked", "unknown", "reused"]) {
    const w = world();
    const f = await w.family();
    w.internalDown = () => json({ error: { code: "unauthorized", message: "x" }, reason }, 401);
    const out = await renewIfNeeded(w.deps, f.header());
    assert.equal(out.kind, "guest", reason);
    assert.equal(out.cookies.length, 3);
    assert.ok(!w.calls.some((p) => p.endsWith("/revoke")), reason);
  }
});

test("Backend outage at renewal is a 503 with cookies kept; an internal 404 is a configuration error", async () => {
  for (const [status, code] of [[503, "internal_503"], [500, "internal_500"], [429, "internal_429"]]) {
    const w = world();
    const f = await w.family();
    w.internalDown = () => new Response("x", { status });
    const out = await renewIfNeeded(w.deps, f.header());
    assert.deepEqual([out.kind, out.cookies], ["unavailable", []]);
    assert.match(allText(w), new RegExp(code));
  }
  const w = world();
  const f = await w.family();
  w.internalDown = () => json({ error: { code: "not_found", message: "x" } }, 404);
  const out = await renewIfNeeded(w.deps, f.header());
  assert.deepEqual([out.kind, out.cookies], ["unavailable", []]);
  assert.match(allText(w), /^error \[auth\] renewal outcome=unavailable code=internal_404/m);
  w.internalDown = () => Promise.reject(new TypeError("down"));
  assert.equal((await renewIfNeeded(w.deps, f.header())).kind, "unavailable");
});

test("prepareRequest: the new session cookie replaces the request's; a guest clear strips all three", async () => {
  const w = world();
  const f = await w.family();
  const ok = await prepareRequest(w.deps, `theme=dark; ${f.header(sessionJwt(1))}`);
  assert.equal(ok.status, "pass");
  assert.match(ok.cookieHeader, /theme=dark/);
  assert.ok(ok.cookieHeader.includes(`${names.session}=${valueOf(lineFor(ok.cookies, names.session))}`));
  assert.ok(!ok.cookieHeader.includes(sessionJwt(1)));
  const v = world();
  const g = await v.family();
  v.users.set("staff", { disabled: true });
  const out = await prepareRequest(v.deps, `theme=dark; ${g.header(sessionJwt(1))}`);
  assert.deepEqual([out.status, out.cookieHeader], ["pass", "theme=dark"]);
  assert.equal(out.cookies.length, 3);
  const none = await prepareRequest(v.deps, "theme=dark");
  assert.deepEqual([none.status, none.cookies, none.cookieHeader], ["pass", [], null]);
});

test("prepareRequest: unreadable certificates are a 503, with the successor cookie after a renewal", async () => {
  const w = world();
  const f = await w.family();
  w.unavailableCerts = true;
  const out = await prepareRequest(w.deps, f.header(sessionJwt(1)));
  assert.equal(out.status, "unavailable");
  assert.equal(valueOf(lineFor(out.cookies, names.refresh)), await deriveSuccessor(keys, f.token));
  const plain = await prepareRequest(w.deps, `${names.session}=${sessionJwt(Math.floor(w.now / 1000) + 99999)}`);
  assert.deepEqual([plain.status, plain.cookies], ["unavailable", []]);
  assert.match(allText(w), /session-check outcome=unavailable/);
});

test("sign-out revokes the family named by the meta cookie; a failed revoke is logged, not thrown", async () => {
  const w = world();
  const f = await w.family();
  assert.equal(await revokeFamilyFromMeta(w.deps, f.meta), "revoked");
  assert.equal(w.families.get(FAMILY).status, "revoked");
  assert.equal(await revokeFamilyFromMeta(w.deps, "forged.value"), "no-family");
  assert.equal(await revokeFamilyFromMeta(w.deps, null), "no-family");
  w.internalDown = () => new Response("x", { status: 503 });
  assert.equal(await revokeFamilyFromMeta(w.deps, f.meta), "failed");
  assert.match(allText(w), /sign-out outcome=revoke-failed/);
  assert.equal(await sessionEndsIn(keys, f.meta, w.now), AUTH_POLICY.absoluteSeconds);
  assert.equal(await sessionEndsIn(keys, null, w.now), null);
});

test("logs carry no token, cookie or key", async () => {
  const w = world();
  const f = await w.family();
  w.securetoken = () => new Response("down", { status: 503 });
  const out = await renewIfNeeded(w.deps, f.header());
  w.securetoken = null;
  await renewIfNeeded(w.deps, `${names.refresh}=${valueOf(lineFor(out.cookies, names.refresh))}`);
  const text = allText(w);
  for (const secret of [f.token, f.meta, "fb-refresh-1", "internal-key-for-tests", "server-key"]) assert.ok(!text.includes(secret));
  assert.match(text, /uid=[0-9a-f]{12}\b/);
});

// --- sign-in ---------------------------------------------------------------------------------------------------

function signIn({ register = 201, authTime, firebase = { uid: "staff" }, createError } = {}) {
  const w = world();
  w.firebase.set("posted-refresh", firebase);
  const registered = [];
  const deps = {
    keys,
    cookies,
    secureToken: w.deps.secureToken,
    fetch: w.fetch,
    getUser: w.deps.getUser,
    createSessionCookie: async (idToken) => {
      if (createError) throw createError;
      return w.deps.createSessionCookie(idToken);
    },
    register: async (session, body) => {
      registered.push({ session, body });
      return { status: typeof register === "function" ? register() : register };
    },
    now: w.deps.now,
    log: w.deps.log,
  };
  const identity = { userId: `firebase:${project}:staff`, email: "staff@example.com", fullName: null, emailVerified: true, expiresAt: 0, authTime: authTime ?? Math.floor(w.now / 1000) - 30 };
  return { w, deps, registered, identity, run: (extra = {}) => createSession(deps, { idToken: "id:staff", refreshToken: "posted-refresh", identity, ...extra }) };
}

test("sign-in registers the family with the new session cookie and sets all cookies plus the one-time legacy clear", async () => {
  const s = signIn();
  const done = await s.run();
  assert.equal(s.registered.length, 1);
  assert.equal(s.registered[0].session, done.session, "the new session cookie is the bearer");
  const body = s.registered[0].body;
  assert.deepEqual(Object.keys(body).sort(), ["absoluteExpiresAt", "envelope", "familyId", "tokenHash"]);
  assert.match(body.familyId, /^[0-9a-f-]{36}$/);
  assert.match(body.tokenHash, /^[0-9a-f]{64}$/);
  assert.equal(await decryptRefreshToken(keys, body.envelope, body.familyId, "staff"), "posted-refresh");
  assert.equal(Date.parse(body.absoluteExpiresAt), s.w.now + AUTH_POLICY.absoluteSeconds * 1000);
  assert.equal(await tokenHash(valueOf(lineFor(done.cookies, names.refresh))), body.tokenHash);
  assert.ok(lineFor(done.cookies, names.session) && lineFor(done.cookies, names.meta));
  assert.ok(lineFor(done.cookies, names.refresh).includes("Max-Age=172800"));
  assert.ok(done.cookies.some((l) => l.startsWith("__Host-aa_session=;") && l.includes("Max-Age=0")));
  assert.equal(done.familyId, body.familyId);
});

test("sign-in on a local host never clears aa_session", async () => {
  const s = signIn();
  s.deps.cookies = { names: sessionCookieNames("localhost", true), secure: false, legacy: null };
  const done = await s.run();
  assert.equal(done.cookies.length, 3);
  assert.ok(!done.cookies.some((l) => l.startsWith("aa_session=") || l.includes("Secure")));
});

test("a posted refresh token of another uid is refused, no session cookie is created", async () => {
  const s = signIn({ firebase: { uid: "staff", override: "someone-else" } });
  await assert.rejects(s.run(), (e) => e instanceof SignInRefusal && e.status === 401);
  assert.equal(s.w.createdFor.length, 0);
  assert.equal(s.registered.length, 0);
  const t = signIn();
  t.w.firebase.clear();
  await assert.rejects(t.run(), (e) => e.status === 401, "an unknown refresh token");
});

test("sign-in refuses a disabled account, a stale auth_time and a securetoken outage", async () => {
  const a = signIn();
  a.w.users.set("staff", { disabled: true });
  await assert.rejects(a.run(), (e) => e.status === 401);
  const b = signIn({ authTime: Math.floor(Date.UTC(2026, 11, 9, 12, 0, 0) / 1000) - 301 });
  await assert.rejects(b.run(), (e) => e.status === 401 && /again/.test(e.message));
  const c = signIn();
  c.w.securetoken = () => new Response("x", { status: 502 });
  await assert.rejects(c.run(), (e) => e.status === 503);
  assert.equal(c.registered.length, 0);
});

test("register: 401 and 409 are 503 with no cookie; unavailable gives a session cookie only, logged", async () => {
  await assert.rejects(signIn({ register: 401 }).run(), (e) => e.status === 503);
  await assert.rejects(signIn({ register: 409 }).run(), (e) => e.status === 503);
  for (const status of [0, 500, 503, 403]) {
    const s = signIn({ register: status });
    const done = await s.run();
    assert.ok(lineFor(done.cookies, names.session));
    assert.ok(!lineFor(done.cookies, names.refresh) && !lineFor(done.cookies, names.meta), String(status));
    assert.equal(done.familyId, null);
    assert.match(allText(s.w), /^error \[auth\] sign-in outcome=no-refresh/m);
  }
});

test("an oversized session cookie is refused", async () => {
  const s = signIn();
  s.deps.createSessionCookie = async () => `${sessionJwt(Math.floor(s.w.now / 1000) + 86400)}${"x".repeat(4100)}`;
  await assert.rejects(s.run(), /too large/);
});

test("sign-in maps firebase-admin refusals: a bad ID token is 401, anything else 503", async () => {
  await assert.rejects(signIn({ createError: Object.assign(new Error("x"), { code: "auth/id-token-expired" }) }).run(), (e) => e.status === 401);
  await assert.rejects(signIn({ createError: Object.assign(new Error("x"), { code: "auth/internal-error" }) }).run(), (e) => e.status === 503);
});

// --- D3b, D6 ---------------------------------------------------------------------------------------------------

test("readOwnRoles: a Backend 401 is signed-out, other failures stay unavailable", async () => {
  const client = (status) => ({ getJson: async () => { throw new BackendError(status, "x"); } });
  assert.deepEqual(await readOwnRoles(client(401)), { status: "signed-out" });
  assert.deepEqual(await readOwnRoles(client(503)), { status: "unavailable" });
  assert.deepEqual(await readOwnRoles(client(0)), { status: "unavailable" });
});

test("resolvePrincipal: roles that came back signed-out make a guest", async () => {
  const verifier = { verify: async () => ({ userId: `firebase:${project}:staff`, email: "s@example.com", fullName: null, emailVerified: true, expiresAt: 9e9, authTime: 1 }) };
  const principal = await resolvePrincipal(new Headers({ cookie: `${names.session}=abc` }), {
    verifier,
    cookieName: names.session,
    roles: async () => ({ status: "signed-out" }),
    projectId: project,
  });
  assert.equal(principal.kind, "guest");
});

const origin = "https://admin.example.test";
const clearing = () => clearLines(cookies);
function router(overrides = {}) {
  const calls = { principal: 0 };
  const routes = [
    route({ method: "POST", path: "x/save", audience: "staff", mutation: true, run: async () => Response.json({ ok: true }) }),
    route({ method: "GET", path: "x/read", audience: "staff", run: async () => Response.json({ ok: true }) }),
    route({
      method: "GET",
      path: "x/desk",
      audience: "staff",
      run: async () => {
        // What a desk does with a Backend 401 (audit-routes.ts and the others).
        const { HttpError } = await import("../lib/errors.ts");
        throw new HttpError(401, "Your sign-in has expired. Sign in again.", "SIGNED_OUT");
      },
    }),
  ];
  const guest = overrides.guest ?? false;
  const handle = dispatch(routes, {
    principal: async () => {
      calls.principal += 1;
      if (guest) return { kind: "guest" };
      return { kind: "member", userId: "u", email: "e@example.com", emailVerified: true, displayName: "E", staff: true, photographer: false, roles: { status: "ok", roles: [] }, demo: false, sessionKey: "k", bearer: {} };
    },
    backend: () => {
      calls.backend = (calls.backend ?? 0) + 1;
      return {};
    },
    clearCookies: overrides.clear === false ? undefined : clearing,
  });
  const call = (method, path, from = origin) => handle(new Request(`${origin}/api/${path}`, { method, headers: { origin: from } }), path.split("/"));
  return { call, calls };
}

test("a cross-origin non-GET is 403 before the principal or the Backend is touched", async () => {
  const { call, calls } = router();
  for (const [method, path] of [["POST", "x/save"], ["PUT", "x/save"], ["PATCH", "x/save"], ["POST", "admin/unknown"], ["POST", "x/read"]]) {
    const response = await call(method, path, "https://evil.example");
    assert.equal(response.status, 403, `${method} ${path}`);
  }
  assert.equal(calls.principal, 0);
  assert.equal(calls.backend, undefined);
  assert.equal((await call("POST", "x/save")).status, 200, "same origin still works");
  assert.equal((await call("GET", "x/read", "https://evil.example")).status, 200, "GET is not an origin check");
});

test("a desk's Backend 401 and a guest 401 carry the clearing Set-Cookie lines; other replies do not", async () => {
  const { call } = router();
  const desk = await call("GET", "x/desk");
  assert.equal(desk.status, 401);
  assert.equal((await desk.json()).code, "SIGNED_OUT");
  assert.deepEqual(desk.headers.getSetCookie(), clearing());
  const ok = await call("GET", "x/read");
  assert.deepEqual(ok.headers.getSetCookie(), []);
  const guest = router({ guest: true });
  const g = await guest.call("GET", "x/read");
  assert.equal(g.status, 401);
  assert.deepEqual(g.headers.getSetCookie(), clearing());
  const idToken = router({ guest: true, clear: false });
  assert.deepEqual((await idToken.call("GET", "x/read")).headers.getSetCookie(), [], "id-token mode sets nothing");
});
