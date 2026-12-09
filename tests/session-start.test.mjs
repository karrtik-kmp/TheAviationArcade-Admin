import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { keyFingerprint, sessionFileProblems, startupProblems } from "../scripts/node-server.mjs";

const SA = "/keys/sa.json";
const REFRESH = "/keys/refresh.key";
const INTERNAL = "/keys/internal.key";
const env = (extra = {}) => ({
  PORT: "3201",
  AUTH_SESSION_KIND: "session-cookie",
  ROLES_SOURCE: "backend",
  FIREBASE_PROJECT_ID: "airplane-games-9fe1e",
  FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE: SA,
  ADMIN_REFRESH_KEY_FILE: REFRESH,
  ADMIN_REFRESH_INTERNAL_KEY_FILE: INTERNAL,
  FIREBASE_SERVER_API_KEY: "throwaway-server-key",
  GAME_API_INTERNAL_URL: "http://127.0.0.1:3001",
  ...extra,
});

const account = (extra = {}) => ({
  type: "service_account",
  project_id: "airplane-games-9fe1e",
  client_email: "admin-session@airplane-games-9fe1e.iam.gserviceaccount.com",
  private_key_id: "abc123",
  private_key: "-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----\n",
  ...extra,
});
/** An in-memory file system: path -> { bytes, mode }. A missing path throws like ENOENT. */
function fakeFiles(overrides = {}) {
  const table = {
    [SA]: { bytes: Buffer.from(JSON.stringify(account())), mode: 0o640 },
    [REFRESH]: { bytes: Buffer.alloc(32, 7), mode: 0o640 },
    [INTERNAL]: { bytes: Buffer.from("internal-secret-value\n"), mode: 0o640 },
    ...overrides,
  };
  const entry = (file) => {
    if (!table[file]) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    return table[file];
  };
  return { read: (file) => entry(file).bytes, mode: (file) => entry(file).mode };
}
const check = (overrides, e = env(), platform = "linux") => sessionFileProblems(e, fakeFiles(overrides), platform);

test("a complete session-cookie environment starts, and logs fingerprints, never a key", () => {
  assert.deepEqual(startupProblems(env()), []);
  const { problems, line } = check();
  assert.deepEqual(problems, []);
  assert.ok(line.startsWith("Auth session: AUTH_SESSION_KIND=session-cookie "));
  assert.ok(line.includes("client_email=admin-session@airplane-games-9fe1e.iam.gserviceaccount.com"));
  assert.ok(line.includes("private_key_id=abc123"));
  assert.ok(line.includes(`refresh_key=${keyFingerprint(Buffer.alloc(32, 7))}`));
  assert.ok(line.includes(`internal_key=${keyFingerprint(Buffer.from("internal-secret-value\n"))}`));
  assert.ok(line.includes("internal_url=http://127.0.0.1:3001"));
  assert.ok(!line.includes("not-a-real-key") && !line.includes("internal-secret-value"));
});

test("each pure settings refusal fires on its own in session-cookie mode", () => {
  const cases = {
    "ROLES_SOURCE=mock": { ROLES_SOURCE: "mock" },
    "ROLES_SOURCE unset": { ROLES_SOURCE: undefined },
    "no FIREBASE_PROJECT_ID": { FIREBASE_PROJECT_ID: undefined },
    "no service account setting": { FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE: undefined },
    "no refresh key setting": { ADMIN_REFRESH_KEY_FILE: "" },
    "no internal key setting": { ADMIN_REFRESH_INTERNAL_KEY_FILE: undefined },
    "no server API key": { FIREBASE_SERVER_API_KEY: " " },
    "no internal URL": { GAME_API_INTERNAL_URL: undefined },
    "https internal URL": { GAME_API_INTERNAL_URL: "https://127.0.0.1:3001" },
    "public internal URL": { GAME_API_INTERNAL_URL: "http://dev.api.playairplanegames.com" },
    "loopback lookalike": { GAME_API_INTERNAL_URL: "http://127.0.0.1.evil.test:3001" },
    "credentials in internal URL": { GAME_API_INTERNAL_URL: "http://u:p@127.0.0.1:3001" },
  };
  for (const [name, change] of Object.entries(cases)) {
    const bad = { ...env(), ...change };
    for (const [key, value] of Object.entries(change)) if (value === undefined) delete bad[key];
    const problems = startupProblems(bad);
    assert.equal(problems.length, 1, `${name}: ${problems.join(" | ")}`);
    // the same environment starts in id-token and unset mode: nothing else is read
    for (const kind of ["id-token", undefined]) {
      const other = { ...bad, AUTH_SESSION_KIND: kind };
      if (kind === undefined) delete other.AUTH_SESSION_KIND;
      assert.deepEqual(startupProblems(other), [], `${name} / ${kind}`);
      assert.deepEqual(sessionFileProblems(other, fakeFiles()), { problems: [], line: null });
    }
  }
});

test("loopback http URLs are accepted: 127.0.0.1, localhost, ::1", () => {
  for (const url of ["http://127.0.0.1:3001", "http://localhost:3001", "http://[::1]:3001"])
    assert.deepEqual(startupProblems(env({ GAME_API_INTERNAL_URL: url })), [], url);
});

test("AUTH_SESSION_KIND other than unset, id-token or session-cookie refuses, in any mode", () => {
  for (const kind of ["", "Session-Cookie", "cookie", "none", "true"])
    assert.notDeepEqual(startupProblems({ PORT: "3201", AUTH_SESSION_KIND: kind }), [], kind);
  assert.deepEqual(startupProblems({ PORT: "3201", AUTH_SESSION_KIND: "id-token" }), []);
  assert.deepEqual(startupProblems({ PORT: "3201" }), []);
});

test("each key-file refusal fires on its own", () => {
  const sa = (extra, mode = 0o640) => ({ [SA]: { bytes: Buffer.from(JSON.stringify(account(extra))), mode } });
  const cases = {
    "service account missing": { [SA]: undefined },
    "service account not JSON": { [SA]: { bytes: Buffer.from("nope"), mode: 0o640 } },
    "service account is an array": { [SA]: { bytes: Buffer.from("[]"), mode: 0o640 } },
    "service account wrong type": sa({ type: "authorized_user" }),
    "service account wrong project": sa({ project_id: "another-project" }),
    "service account readable by others": sa({}, 0o644),
    "service account world-writable": sa({}, 0o602),
    "refresh key missing": { [REFRESH]: undefined },
    "refresh key 31 bytes": { [REFRESH]: { bytes: Buffer.alloc(31, 1), mode: 0o640 } },
    "refresh key 33 bytes": { [REFRESH]: { bytes: Buffer.alloc(33, 1), mode: 0o640 } },
    "refresh key readable by others": { [REFRESH]: { bytes: Buffer.alloc(32, 7), mode: 0o604 } },
    "internal key missing": { [INTERNAL]: undefined },
    "internal key empty": { [INTERNAL]: { bytes: Buffer.alloc(0), mode: 0o640 } },
    "internal key readable by others": { [INTERNAL]: { bytes: Buffer.from("k"), mode: 0o644 } },
  };
  for (const [name, overrides] of Object.entries(cases)) {
    const { problems, line } = check(overrides);
    assert.equal(problems.length, 1, `${name}: ${problems.join(" | ")}`);
    assert.equal(line, null, name);
  }
});

test("the group-readable 0640 mode is fine, and the readable-by-others check is skipped on win32", () => {
  assert.deepEqual(check({}).problems, []);
  const open = { [REFRESH]: { bytes: Buffer.alloc(32, 7), mode: 0o666 }, [INTERNAL]: { bytes: Buffer.from("k"), mode: 0o666 } };
  assert.deepEqual(check(open, env(), "win32").problems, []);
  assert.equal(check(open).problems.length, 2);
});

test("the process refuses a bad AUTH_SESSION_KIND and a session-cookie start with a missing key", () => {
  const entry = path.join(import.meta.dirname, "..", "scripts", "node-server.mjs");
  const run = (e) => spawnSync(process.execPath, [entry], { env: { PATH: process.env.PATH, ...e }, encoding: "utf8", timeout: 20_000 });
  for (const e of [
    { PORT: "3999", AUTH_SESSION_KIND: "bogus" },
    { PORT: "3999", AUTH_SESSION_KIND: "session-cookie" },
    { ...env(), PORT: "3999", ADMIN_REFRESH_KEY_FILE: path.join(import.meta.dirname, "no-such-key-file") },
  ]) {
    const result = run(e);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Refusing to start/);
  }
});
