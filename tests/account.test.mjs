import test from "node:test";
import assert from "node:assert/strict";
import {
  accountHeaders,
  accountSignInPath,
  accountSignOutPath,
  afterSignIn,
  audienceFor,
  audiences,
  communityRoles,
  contributorPath,
  decideAccess,
  isCommunityRole,
  accountMatchesFirebase,
  isAccountCacheFresh,
  safeAccountReturn,
  shouldRecheckOnReturn,
  signInPath,
} from "../lib/account.ts";

test("only an account that agrees with Firebase is saved (sign-out race)", () => {
  const user = { user: { displayName: "Editor" }, isStaff: true, sessionKey: "k" };
  const guest = { user: null, isStaff: false, sessionKey: null };
  assert.equal(accountMatchesFirebase(user, "uid-1"), true);
  assert.equal(accountMatchesFirebase(guest, null), true);
  // Firebase signed out but the cookie was not deleted yet: the old user must not be saved.
  assert.equal(accountMatchesFirebase(user, null), false);
  assert.equal(accountMatchesFirebase(guest, "uid-1"), false);
});

test("a saved account skips the page-load check for under an hour only", () => {
  const now = 10_000_000;
  assert.equal(isAccountCacheFresh(now, now - 59 * 60_000), true);
  assert.equal(isAccountCacheFresh(now, now - 60 * 60_000), false);
  assert.equal(isAccountCacheFresh(now, now + 1_000), false); // clock moved back
  assert.equal(isAccountCacheFresh(now, undefined), false); // cache from before this change
});

test("account return paths keep same-site paths, queries, and fragments", () => {
  assert.equal(
    safeAccountReturn(
      "/contribute?game=aircraft-identifier&view=mine#submissions",
    ),
    "/contribute?game=aircraft-identifier&view=mine#submissions",
  );
  assert.equal(safeAccountReturn("/admin?tab=review"), "/admin?tab=review");
  assert.equal(safeAccountReturn("/"), "/");
});

test("account return paths reject external, ambiguous, control, and auth destinations", () => {
  for (const value of [
    "https://evil.example/path",
    "//evil.example/path",
    "/\\evil.example/path",
    "/admin\\@evil.example/path",
    "/admin\nhttps://evil.example",
    "/admin\u0000",
    "/signin-with-chatgpt?return_to=/admin",
    "/signout-with-chatgpt?return_to=/",
    "/callback?code=secret",
    "/sign-in?return_to=/admin",
    "/sign-out",
  ]) {
    assert.equal(safeAccountReturn(value), "/", JSON.stringify(value));
  }
  assert.equal(safeAccountReturn(undefined), "/");
  assert.equal(safeAccountReturn("admin"), "/");
});

test("the Admin sends every sign-in to the editors' page, keeping a safe return path", () => {
  assert.equal(accountSignInPath(), "/admin/sign-in");
  assert.equal(accountSignInPath("/admin"), "/admin/sign-in");
  assert.equal(
    accountSignInPath("/admin?tab=review"),
    "/admin/sign-in?return_to=%2Fadmin%3Ftab%3Dreview",
  );
  // Public paths don't exist here; they still land on the editors' page.
  assert.equal(accountSignInPath("/contribute"), "/admin/sign-in?return_to=%2Fcontribute");
  assert.equal(accountSignInPath("//evil.example"), "/admin/sign-in?return_to=%2F");
  assert.equal(signInPath("photographer"), "/sign-in?as=photographer");
  assert.equal(accountSignOutPath(), "/sign-out");
});
test("legacy public audience hints cannot select admin", () => {
  assert.deepEqual([...communityRoles], ["photographer", "player"]);
  assert.equal(isCommunityRole("player"), true);
  assert.equal(isCommunityRole("admin"), false);
  assert.equal(isCommunityRole(undefined), false);
});

test("every audience sign-in page is a reserved return destination", () => {
  for (const { signIn } of Object.values(audiences))
    assert.equal(safeAccountReturn(`${signIn}?return_to=/admin`), "/");
});

test("areas belong to one audience; everything else is the player's", () => {
  assert.equal(audienceFor("/admin"), "admin");
  assert.equal(audienceFor("/admin/sign-in"), "admin");
  assert.equal(audienceFor("/administrator"), "player");
  assert.equal(audienceFor("/contribute?view=mine"), "photographer");
  assert.equal(audienceFor("/play"), "player");
  assert.equal(audienceFor("/account"), "player");
  assert.equal(audienceFor("/"), "player");
});

const signedIn = (overrides = {}) => ({
  signedIn: true,
  displayName: "Pilot",
  emailVerified: true,
  staff: false,
  demo: false,
  ...overrides,
});

test("access decisions per audience", () => {
  const out = { signedIn: false };
  assert.deepEqual(decideAccess("admin", out), { kind: "sign-in" });
  assert.deepEqual(decideAccess("player", out), { kind: "sign-in" });
  assert.deepEqual(decideAccess("photographer", out), { kind: "guest" });

  assert.deepEqual(decideAccess("admin", signedIn()), { kind: "denied" });
  assert.deepEqual(decideAccess("admin", signedIn({ staff: true })), {
    kind: "granted",
    readOnly: false,
  });
  assert.deepEqual(decideAccess("admin", signedIn({ demo: true })), {
    kind: "granted",
    readOnly: true,
  });

  assert.deepEqual(decideAccess("photographer", signedIn()), {
    kind: "granted",
    readOnly: false,
  });
  assert.deepEqual(decideAccess("photographer", signedIn({ demo: true })), {
    kind: "elsewhere",
    to: "/admin",
  });
  assert.deepEqual(decideAccess("player", signedIn()), {
    kind: "granted",
    readOnly: false,
  });
});

test("after sign-in lands on the return path, the area home, or email verification", () => {
  assert.equal(
    afterSignIn({ audience: "admin", returnTo: "/admin?tab=x", principal: signedIn({ staff: true }) }),
    "/admin?tab=x",
  );
  assert.equal(
    afterSignIn({ audience: "player", returnTo: "/", principal: signedIn() }),
    "/",
  );
  assert.equal(
    afterSignIn({ audience: "photographer", returnTo: "https://evil.example", principal: signedIn() }),
    "/",
  );
  assert.equal(
    afterSignIn({ audience: "player", returnTo: "/play", principal: signedIn({ demo: true }) }),
    "/admin",
  );
  assert.equal(
    afterSignIn({ audience: "photographer", returnTo: "/contribute", principal: signedIn({ emailVerified: false }) }),
    "/account?verify_email=1&return_to=%2Fcontribute",
  );
  // The Admin has no /account page (a 404 there) and no verify-email flow: an unverified editor goes to the
  // workspace, whose access gate decides.
  assert.equal(
    afterSignIn({ audience: "admin", returnTo: "/admin", principal: signedIn({ emailVerified: false }) }),
    "/admin",
  );
  assert.equal(
    afterSignIn({ audience: "admin", principal: signedIn({ emailVerified: false, staff: true }) }),
    "/admin",
  );
  assert.equal(
    afterSignIn({ audience: "player", principal: signedIn(), signup: true }),
    "/account?verify_email=1&return_to=%2Fplay",
  );
});

test("direct public sign-in and verification retain the homepage destination", () => {
  assert.equal(
    afterSignIn({ audience: "player", returnTo: "/", principal: signedIn(), signup: true }),
    "/account?verify_email=1&return_to=%2F",
  );
  assert.equal(
    afterSignIn({ audience: "player", returnTo: "/games#military", principal: signedIn() }),
    "/games#military",
  );
  assert.equal(
    afterSignIn({ audience: "player", returnTo: "/sign-in", principal: signedIn() }),
    "/",
  );
});

test("contributor paths preserve only valid category, game, and mine filters", () => {
  assert.equal(
    contributorPath("aircraft", "aircraft-identifier", "mine"),
    "/contribute?category=aircraft&game=aircraft-identifier&view=mine",
  );
  assert.equal(
    contributorPath(undefined, "tail-identifier", "mine"),
    "/contribute?game=tail-identifier&view=mine",
  );
  assert.equal(
    contributorPath("../admin", "//evil.example", "other"),
    "/contribute",
  );
});

test("account request headers carry only a present session key", () => {
  assert.deepEqual(accountHeaders("opaque-session-key"), {
    "X-Account-Session": "opaque-session-key",
  });
  assert.deepEqual(accountHeaders(null), {});
  assert.deepEqual(accountHeaders(undefined), {});
});

test("returning to the tab re-checks the account once per window, and always after a restore", () => {
  const now = 1_000_000;
  assert.equal(shouldRecheckOnReturn({ now, lastConfirmed: null, checking: false }), true);
  assert.equal(shouldRecheckOnReturn({ now, lastConfirmed: now - 59_999, checking: false }), false);
  assert.equal(shouldRecheckOnReturn({ now, lastConfirmed: now - 60_000, checking: false }), true);
  assert.equal(
    shouldRecheckOnReturn({ now, lastConfirmed: now - 1_000, checking: false, restored: true }),
    true,
  );
  // Focus and visibilitychange arrive together; the second finds the first still running.
  assert.equal(shouldRecheckOnReturn({ now, lastConfirmed: null, checking: true }), false);
  assert.equal(
    shouldRecheckOnReturn({ now, lastConfirmed: null, checking: true, restored: true }),
    false,
  );
});
