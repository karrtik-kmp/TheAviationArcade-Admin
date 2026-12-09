// The production server for the Node build. `npm run build:node` copies this file to dist-node/server.mjs,
// next to the Vinext output in dist/. The host starts it from the checkout with:
//   node --env-file=envVar/.env dist-node/server.mjs
// Settings come from the process environment only (web.env.example lists them).
//
// This repo is the Admin: it serves only the staff desks (/admin, admin sign-in, /sign-out) and the API they
// call. There is no public surface to switch to, so a SITE_SURFACE other than "admin" is a wrong env file.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SHUTDOWN_GRACE_MS = 15_000; // The server contract allows 20 s.

/** Every reason this environment must not serve; empty when it may. Exported for tests. */
export function startupProblems(env) {
  const problems = [];
  if (env.SITE_SURFACE !== undefined && env.SITE_SURFACE !== "admin")
    problems.push("SITE_SURFACE must be admin or unset: this build is the Admin.");
  const port = Number(env.PORT);
  if (!env.PORT || !Number.isInteger(port) || port <= 0 || port > 65535) problems.push("PORT must be a port number.");
  // The deploy refuses the Auth emulator; a production build would also throw on it per request.
  if (env.FIREBASE_AUTH_EMULATOR_HOST) problems.push("FIREBASE_AUTH_EMULATOR_HOST is local only; unset it.");
  if (env.PUBLIC_SITE_URL && !validSiteUrl(env.PUBLIC_SITE_URL))
    problems.push("PUBLIC_SITE_URL must be an http(s) origin such as https://playairplanegames.com.");
  const waiver = devDemoWaiverProblem(env.DEV_DEMO_WAIVER, env.SITE_URL);
  if (waiver) problems.push(waiver);
  problems.push(...sessionKindProblems(env));
  return problems;
}

/**
 * AUTH_SESSION_KIND (plan D10) and, only in session-cookie mode, the pure settings checks (D3a, D4). Kept in step with
 * lib/auth-policy.ts `authSessionKind`. In id-token mode (or unset) none of the session-cookie settings is read.
 */
function sessionKindProblems(env) {
  const kind = env.AUTH_SESSION_KIND;
  if (kind === undefined || kind === "id-token") return [];
  if (kind !== "session-cookie") return ["AUTH_SESSION_KIND must be id-token, session-cookie or unset."];
  const problems = [];
  if (env.ROLES_SOURCE?.trim().toLowerCase() !== "backend")
    problems.push("AUTH_SESSION_KIND=session-cookie needs ROLES_SOURCE=backend: mock roles would skip revocation.");
  if (!env.FIREBASE_PROJECT_ID?.trim()) problems.push("AUTH_SESSION_KIND=session-cookie needs FIREBASE_PROJECT_ID.");
  for (const key of ["FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE", "ADMIN_REFRESH_KEY_FILE", "ADMIN_REFRESH_INTERNAL_KEY_FILE"])
    if (!env[key]?.trim()) problems.push(`${key} is required with AUTH_SESSION_KIND=session-cookie.`);
  if (!env.FIREBASE_SERVER_API_KEY?.trim())
    problems.push("FIREBASE_SERVER_API_KEY is required with AUTH_SESSION_KIND=session-cookie.");
  if (!loopbackHttpUrl(env.GAME_API_INTERNAL_URL))
    problems.push("GAME_API_INTERNAL_URL must be an http:// URL on 127.0.0.1, ::1 or localhost (the Backend's internal routes are loopback only).");
  return problems;
}

function loopbackHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" && !url.username && !url.password &&
      ["127.0.0.1", "::1", "localhost"].includes(url.hostname.replace(/^\[|\]$/g, ""));
  } catch {
    return false;
  }
}

/** First 12 hex of sha256: how the start log names a key. Same value as lib/refresh-crypto.ts `keyFingerprint`. */
export function keyFingerprint(bytes) {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
}

const nodeFiles = { read: (file) => readFileSync(file), mode: (file) => statSync(file).mode };

/**
 * The key-file checks of session-cookie mode (D4). `files` and `platform` are injected so tests stay hermetic:
 * `read(path)` returns a Buffer and `mode(path)` the file mode; both throw when the file is missing. Returns the
 * problems and, when there are none, the one start-log line (fingerprints and the internal URL, never a key).
 */
export function sessionFileProblems(env, files = nodeFiles, platform = process.platform) {
  if (env.AUTH_SESSION_KIND !== "session-cookie") return { problems: [], line: null };
  const problems = [];
  const load = (key, what) => {
    const file = env[key];
    if (!file) return null; // startupProblems already reported the unset setting
    try {
      const bytes = files.read(file);
      if (platform !== "win32" && (files.mode(file) & 0o007) !== 0)
        problems.push(`${key}: ${what} is readable by others; chmod it to 0640 or tighter.`);
      return bytes;
    } catch {
      problems.push(`${key}: cannot read ${what} at ${file}.`);
      return null;
    }
  };

  let account = null;
  const accountBytes = load("FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE", "the service account file");
  if (accountBytes) {
    try {
      account = JSON.parse(accountBytes.toString("utf8"));
    } catch {
      account = null;
    }
    if (!account || typeof account !== "object" || Array.isArray(account))
      problems.push("FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE is not a JSON object.");
    else if (account.type !== "service_account")
      problems.push('FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE: "type" must be service_account.');
    else if (account.project_id !== env.FIREBASE_PROJECT_ID?.trim())
      problems.push("FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE: project_id is not FIREBASE_PROJECT_ID.");
  }
  const refreshKey = load("ADMIN_REFRESH_KEY_FILE", "the refresh key");
  if (refreshKey && refreshKey.length !== 32)
    problems.push(`ADMIN_REFRESH_KEY_FILE must hold exactly 32 bytes (it has ${refreshKey.length}).`);
  const internalKey = load("ADMIN_REFRESH_INTERNAL_KEY_FILE", "the internal key");
  if (internalKey && internalKey.length === 0) problems.push("ADMIN_REFRESH_INTERNAL_KEY_FILE is empty.");

  if (problems.length || !account || !refreshKey || !internalKey) return { problems, line: null };
  return {
    problems,
    line:
      `Auth session: AUTH_SESSION_KIND=session-cookie client_email=${account.client_email} ` +
      `private_key_id=${account.private_key_id} refresh_key=${keyFingerprint(refreshKey)} ` +
      `internal_key=${keyFingerprint(internalKey)} internal_url=${env.GAME_API_INTERNAL_URL}`,
  };
}

/**
 * The dev demo waiver is dev only (ruling 2026-11-16): exactly `dev-demo`, and only with SITE_URL on a dev.admin.
 * host. Kept in step with lib/dev-waiver.ts `devDemoWaiverProblem` (this file runs without the app's TypeScript;
 * tests/dev-waiver.test.mjs checks both agree).
 */
export function devDemoWaiverProblem(configured, siteUrl) {
  if (configured === undefined || configured === "") return null;
  if (configured !== "dev-demo") return "DEV_DEMO_WAIVER must be dev-demo or unset.";
  let host = "";
  try {
    host = siteUrl ? new URL(siteUrl).hostname : "";
  } catch {
    host = "";
  }
  if (!/^dev\.admin\./.test(host))
    return "DEV_DEMO_WAIVER is for the dev Admin only: SITE_URL must be its https://dev.admin.<domain> origin.";
  return null;
}

function validSiteUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password &&
      url.pathname === "/" && !url.search && !url.hash;
  } catch {
    return false;
  }
}

async function main() {
  const problems = startupProblems(process.env);
  const files = problems.length ? { problems: [], line: null } : sessionFileProblems(process.env);
  problems.push(...files.problems);
  if (problems.length) {
    for (const problem of problems) console.error(problem);
    console.error("Refusing to start.");
    process.exit(1);
  }
  if (files.line) console.log(files.line);
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT);

  // nginx (exactly one hop) terminates TLS and sets X-Forwarded-Proto, so request URLs, and with them the
  // same-origin checks on every write, see https. Vinext reads this when its server module loads, so set it
  // before the import. X-Forwarded-Host stays untrusted. Hosting headers never authorize anything.
  process.env.VINEXT_TRUST_PROXY ??= "1";

  const { startProdServer } = await import("vinext/server/prod-server");
  const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
  const { server } = await startProdServer({ host, port, outDir });
  console.log(`Serving the Admin on http://${host}:${port}`);

  let stopping = false;
  function stop(signal) {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: closing.`);
    const force = setTimeout(() => {
      server.closeAllConnections();
      process.exit(0);
    }, SHUTDOWN_GRACE_MS);
    force.unref();
    server.close(() => process.exit(0));
    server.closeIdleConnections();
  }
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
