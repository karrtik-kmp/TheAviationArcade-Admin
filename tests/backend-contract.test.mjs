// Audit 2026-12-08 finding 5: a new backend field must not lock staff out, a missing one still fails closed, and an
// answer off the contract is logged with method, route, status and issue paths only (never values or tokens).
import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { backendContract } from "../lib/errors.ts";
import { BackendError } from "../lib/request/backend.ts";
import { holdsRole, readOwnRoles } from "../lib/request/roles.ts";
import { dispatch } from "../lib/request/router.ts";

const adminRow = { role: "admin", state: "active", revision: 1, requestedAt: "2026-11-01T00:00:00.000Z", decidedAt: null };
const client = (body) => ({ getJson: async () => body });

/** Runs `fn` with console.error captured; returns the logged lines as strings. */
async function logged(fn) {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(" "));
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return lines;
}

test("a roles answer with an extra field still yields the admin role, and the field is dropped", async () => {
  const lines = await logged(async () => {
    const roles = await readOwnRoles(client({ roles: [{ ...adminRow, grantedBy: "firebase:p:secret-admin" }], nextPage: 2 }));
    assert.equal(roles.status, "ok");
    assert.ok(holdsRole(roles, "admin"));
    assert.equal("grantedBy" in roles.roles[0], false);
  });
  assert.deepEqual(lines, []);
});

test("a 429 on the roles read is unavailable with retryAfter: no roles", async () => {
  const limited = { getJson: async () => { throw new BackendError(429, "rate_limited", 12); } };
  const roles = await readOwnRoles(limited);
  assert.deepEqual(roles, { status: "unavailable", retryAfter: 12 });
  assert.equal(holdsRole(roles, "admin"), false);
});

test("a roles answer missing a required field is unavailable (fail closed) and logged by path only", async () => {
  const { state: _missing, ...row } = adminRow;
  let roles;
  const lines = await logged(async () => {
    roles = await readOwnRoles(client({ roles: [{ ...row, role: "superuser-token-abc" }] }));
  });
  assert.deepEqual(roles, { status: "unavailable" });
  assert.equal(holdsRole(roles, "admin"), false);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^Backend answer off contract GET \/v1\/me\/roles 200 /);
  assert.match(lines[0], /roles\.0\.role/);
  assert.match(lines[0], /roles\.0\.state/);
  assert.doesNotMatch(lines[0], /superuser-token-abc/);
});

test("the router logs a BACKEND_CONTRACT with method, route pattern, status and issue paths, never values", async () => {
  const schema = z.object({ items: z.array(z.object({ id: z.string() })) });
  const routes = [
    {
      method: "GET",
      path: "admin/thing/:id",
      audience: "public",
      run: async () => {
        const parsed = schema.safeParse({ items: [{ id: 42 }], token: "Bearer secret" });
        throw backendContract(parsed.error);
      },
    },
    { method: "GET", path: "admin/status/:id", audience: "public", run: async () => { throw backendContract(418); } },
  ];
  const handle = dispatch(routes, { principal: async () => ({ kind: "guest" }), backend: () => ({}) });
  const lines = await logged(async () => {
    const res = await handle(new Request("http://site.test/api/admin/thing/ai-a11?email=x@y.z"), ["admin", "thing", "ai-a11"]);
    assert.equal(res.status, 502);
    assert.equal((await res.json()).code, "BACKEND_CONTRACT");
    await handle(new Request("http://site.test/api/admin/status/x"), ["admin", "status", "x"]);
  });
  assert.deepEqual(lines, [
    "Backend answer off contract GET admin/thing/:id 502 items.0.id",
    "Backend answer off contract GET admin/status/:id 502 backend-status=418",
  ]);
});
