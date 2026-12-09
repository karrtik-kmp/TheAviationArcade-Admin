import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { SignJWT, importPKCS8 } from "jose";
import { AUTH_POLICY, authSessionKind } from "../lib/auth-policy.ts";
import { verifyFirebaseToken, x509KeyResolver } from "../lib/firebase-verifier.ts";
import { legacyCookieToClear, productCookieName, sessionCookieNames } from "../lib/product-auth.ts";
import { firebaseSessionCookieVerifier } from "../lib/request/firebase-token-verifier.ts";
import { AuthUnavailable } from "../lib/request/principal.ts";
import { selfSignedCertificate } from "./x509-helper.mjs";

const projectId = "airplane-games-test";
const sessionIssuer = `https://session.firebase.google.com/${projectId}`;
const now = Math.floor(Date.now() / 1000);
const options = { projectId, emulator: false };

const pair = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const good = pair();
const kid = "test-kid";
const jsonResponse = (body, init) => new Response(JSON.stringify(body), { status: 200, ...init });

/** A verifier whose key fetch is injected; `calls` counts the fetches. */
function verifierWith(fetchImpl) {
  const calls = { n: 0 };
  const fetch = async (...args) => {
    calls.n += 1;
    return fetchImpl(...args);
  };
  return { calls, verifier: firebaseSessionCookieVerifier(options, x509KeyResolver({ fetch })) };
}
const certs = (map = { [kid]: selfSignedCertificate(good.publicKey, good.privateKey) }) => () =>
  jsonResponse(map, { headers: { "cache-control": "public, max-age=3600" } });

async function sign(overrides = {}, o = {}) {
  const key = await importPKCS8((o.key ?? good).privateKey.export({ type: "pkcs8", format: "pem" }), "RS256");
  const iat = o.iat ?? now - 5;
  return new SignJWT({
    sub: "uid-123",
    email: "staff@example.com",
    email_verified: true,
    auth_time: now - 60,
    firebase: { sign_in_provider: "password" },
    ...overrides,
  })
    .setProtectedHeader({ alg: "RS256", kid: o.kid ?? kid })
    .setIssuer(o.issuer ?? sessionIssuer)
    .setAudience(o.audience ?? projectId)
    .setIssuedAt(iat)
    .setExpirationTime(o.exp ?? iat + 3600)
    .sign(key);
}

test("a good session cookie verifies and namespaces the user id", async () => {
  const { verifier } = verifierWith(certs());
  const identity = await verifier.verify(await sign());
  assert.equal(identity?.userId, `firebase:${projectId}:uid-123`);
  assert.equal(identity?.email, "staff@example.com");
});

test("the certificate map is cached between verifications", async () => {
  const { verifier, calls } = verifierWith(certs());
  await verifier.verify(await sign());
  await verifier.verify(await sign());
  assert.equal(calls.n, 1);
});

test("a cookie living more than 24 hours is refused; exactly 24 hours is accepted", async () => {
  const { verifier } = verifierWith(certs());
  assert.equal(await verifier.verify(await sign({}, { exp: now - 5 + 86_401 })), null);
  assert.ok(await verifier.verify(await sign({}, { exp: now - 5 + 86_400 })));
});

test("a future iat is refused beyond 60 seconds of skew", async () => {
  const { verifier } = verifierWith(certs());
  assert.equal(await verifier.verify(await sign({}, { iat: now + 120 })), null);
  assert.ok(await verifier.verify(await sign({}, { iat: now + 30 })));
});

test("an expired cookie, the wrong audience and a cookie signed by another key are refused", async () => {
  const { verifier } = verifierWith(certs());
  assert.equal(await verifier.verify(await sign({}, { iat: now - 7200, exp: now - 10 })), null);
  assert.equal(await verifier.verify(await sign({}, { audience: "another-project" })), null);
  assert.equal(await verifier.verify(await sign({}, { key: pair() })), null);
});

test("an ID token in the cookie slot is refused, and a session cookie is no ID token", async () => {
  const { verifier } = verifierWith(certs());
  const idToken = await sign({}, { issuer: `https://securetoken.google.com/${projectId}` });
  assert.equal(await verifier.verify(idToken), null);
  const cookie = await sign();
  await assert.rejects(verifyFirebaseToken(cookie, options, async () => good.publicKey));
});

test("only password and google.com sessions are accepted", async () => {
  const { verifier } = verifierWith(certs());
  for (const provider of ["apple.com", "phone", "custom", "anonymous"])
    assert.equal(await verifier.verify(await sign({ firebase: { sign_in_provider: provider } })), null, provider);
  assert.ok(await verifier.verify(await sign({ firebase: { sign_in_provider: "google.com" } })));
});

test("a key fetch that fails, times out or answers 500 is AuthUnavailable, never a guest", async () => {
  const cookie = await sign();
  for (const failure of [
    () => Promise.reject(new TypeError("fetch failed")),
    () => Promise.reject(new DOMException("timed out", "TimeoutError")),
    () => new Response("no", { status: 500 }),
    () => new Response("not json", { status: 200 }),
    () => jsonResponse({}),
    () => jsonResponse({ [kid]: "not a certificate" }),
  ]) {
    const { verifier } = verifierWith(failure);
    await assert.rejects(verifier.verify(cookie), AuthUnavailable);
  }
});

test("an unknown kid is refused (after one refetch) and garbage is no cookie", async () => {
  const { verifier, calls } = verifierWith(certs());
  assert.equal(await verifier.verify(await sign({}, { kid: "other" })), null);
  assert.equal(calls.n, 1);
  assert.equal(await verifier.verify("not.a.jwt"), null);
});

test("unsigned emulator cookies are refused unless the development build and the emulator flag both allow them", async () => {
  const encode = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const unsigned = `${encode({ alg: "none", typ: "JWT" })}.${encode({
    sub: "uid-123", email: "staff@example.com", aud: projectId, iss: sessionIssuer,
    iat: now - 5, exp: now + 300, auth_time: now - 60, firebase: { sign_in_provider: "password" },
  })}.`;
  for (const emulator of [false, true]) {
    // plain node has no import.meta.env, so the "development build" half of the guard is false here
    const verifier = firebaseSessionCookieVerifier({ projectId, emulator }, x509KeyResolver({ fetch: certs() }));
    assert.equal(await verifier.verify(unsigned), null);
  }
});

test("cookie names: local and hosted hosts", () => {
  assert.deepEqual(sessionCookieNames("localhost:5175", true), {
    session: "aa_admin_session", refresh: "aa_admin_refresh", meta: "aa_admin_session_meta",
  });
  for (const host of ["127.0.0.1:5175", "[::1]:5175"])
    assert.equal(sessionCookieNames(host, true).session, "aa_admin_session", host);
  const hosted = { session: "__Host-aa_admin_session", refresh: "__Host-aa_admin_refresh", meta: "__Host-aa_admin_session_meta" };
  assert.deepEqual(sessionCookieNames("dev.admin.playairplanegames.com", true), hosted);
  assert.deepEqual(sessionCookieNames("admin.playairplanegames.com"), hosted);
  // a production build is hosted even on localhost
  assert.deepEqual(sessionCookieNames("localhost:3201", false), hosted);
});

test("the old ID-token cookie keeps its names and is cleared only on hosted hosts", () => {
  assert.equal(productCookieName("localhost:5175", true), "aa_session");
  assert.equal(productCookieName("admin.playairplanegames.com", true), "__Host-aa_session");
  assert.equal(legacyCookieToClear("admin.playairplanegames.com"), "__Host-aa_session");
  assert.equal(legacyCookieToClear("localhost:5175", true), null);
});

test("auth policy values and AUTH_SESSION_KIND parsing", () => {
  assert.deepEqual([...AUTH_POLICY.providers], ["password", "google.com"]);
  assert.equal(AUTH_POLICY.sessionSeconds, 86_400);
  assert.equal(AUTH_POLICY.refreshIdleSeconds, 172_800);
  assert.equal(AUTH_POLICY.absoluteSeconds, 1_209_600);
  assert.equal(AUTH_POLICY.graceSeconds, 60);
  assert.equal(authSessionKind(undefined), "id-token");
  assert.equal(authSessionKind("id-token"), "id-token");
  assert.equal(authSessionKind("session-cookie"), "session-cookie");
  for (const bad of ["", "Session-Cookie", "cookie"]) assert.throws(() => authSessionKind(bad), bad);
});
