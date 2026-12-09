import test from "node:test";
import assert from "node:assert/strict";
import {
  authModeOf,
  bannerEnd,
  bannerLeadMs,
  deleteLegacyAuthStore,
  sameUser,
  sessionEndsAt,
  signInBody,
  usesMirror,
} from "../lib/auth-client-logic.ts";

test("a changed sessionKey is an account change", () => {
  assert.equal(sameUser("a", "a"), true);
  assert.equal(sameUser("a", "b"), false);
  assert.equal(sameUser("a", null), false);
  assert.equal(sameUser(null, null), false);
  assert.equal(sameUser(undefined, "a"), false);
});

test("the mode comes from the config; id-token mode still mirrors", () => {
  assert.equal(authModeOf("id-token"), "id-token");
  assert.equal(authModeOf(undefined), "id-token"); // a server that does not report a mode
  assert.equal(authModeOf("session-cookie"), "session-cookie");
  assert.equal(usesMirror(authModeOf("id-token")), true);
  assert.equal(usesMirror(authModeOf("session-cookie")), false);
});

test("the sign-in body carries refreshToken only in session-cookie mode", () => {
  const credentials = { idToken: "id", refreshToken: "refresh" };
  const intent = { audience: "admin", returnTo: "/admin", signup: false };
  assert.deepEqual(signInBody("session-cookie", credentials, intent), { idToken: "id", refreshToken: "refresh", ...intent });
  const legacy = signInBody("id-token", credentials, intent);
  assert.equal("refreshToken" in legacy, false);
  assert.equal(legacy.idToken, "id");
});

test("the legacy IndexedDB delete runs once and only in session-cookie mode", () => {
  const values = new Map();
  const storage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  const deleted = [];
  const idb = { deleteDatabase: (name) => deleted.push(name) };
  assert.equal(deleteLegacyAuthStore("id-token", storage, idb), false);
  assert.deepEqual(deleted, []);
  assert.equal(deleteLegacyAuthStore("session-cookie", storage, idb), true);
  assert.equal(deleteLegacyAuthStore("session-cookie", storage, idb), false);
  assert.deepEqual(deleted, ["firebaseLocalStorageDb"]);
});

test("the end-of-session banner shows at 15 minutes or less and keeps its first text", () => {
  const read = 1_000_000;
  const endsAt = sessionEndsAt(read, 15 * 60 + 1);
  assert.equal(endsAt, read + (15 * 60 + 1) * 1000);
  assert.equal(sessionEndsAt(read, null), null);
  assert.equal(sessionEndsAt(read, undefined), null);
  // 15 min 1 s left: not yet; exactly 15 min: shown.
  assert.equal(bannerEnd(null, endsAt, read), null);
  assert.equal(endsAt - (read + 1000), bannerLeadMs);
  const first = bannerEnd(null, endsAt, read + 1000);
  assert.equal(first, endsAt);
  // A later re-read moves the end by a few seconds: the shown text (and so the announcement) does not change.
  assert.equal(bannerEnd(first, endsAt + 3000, read + 60_000), first);
  // A fresh sign-in (days left) clears it.
  assert.equal(bannerEnd(first, read + 14 * 24 * 3600_000, read + 60_000), null);
  assert.equal(bannerEnd(first, null, read + 60_000), null);
});
