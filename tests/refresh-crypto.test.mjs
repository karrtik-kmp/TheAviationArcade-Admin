import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decryptRefreshToken, deriveSuccessor, encryptRefreshToken, fromBase64Url, importRefreshKeys, keyFingerprint,
  newFamilyId, newOpaqueToken, signMeta, tokenHash, verifyMeta,
} from "../lib/refresh-crypto.ts";
import { keyFingerprint as serverFingerprint } from "../scripts/node-server.mjs";

const raw = (fill) => new Uint8Array(32).fill(fill);
const keys = await importRefreshKeys(raw(7));
const otherKeys = await importRefreshKeys(raw(8));
const family = "11111111-2222-4333-8444-555555555555";
const refreshToken = "AMf-vBx".repeat(60); // Firebase refresh tokens are a few hundred characters

test("round trip", async () => {
  const envelope = await encryptRefreshToken(keys, refreshToken, family, "uid-1");
  assert.equal(await decryptRefreshToken(keys, envelope, family, "uid-1"), refreshToken);
});

test("the envelope is canonical base64url within 4096 characters, versioned, with the key id and a fresh IV", async () => {
  const a = await encryptRefreshToken(keys, refreshToken, family, "uid-1");
  const b = await encryptRefreshToken(keys, refreshToken, family, "uid-1");
  assert.notEqual(a, b);
  for (const envelope of [a, b]) {
    assert.ok(envelope.length <= 4096);
    assert.match(envelope, /^[A-Za-z0-9_-]+$/);
    const bytes = fromBase64Url(envelope);
    assert.ok(bytes);
    assert.equal(bytes[0], 1);
    assert.equal(Buffer.from(bytes.subarray(1, 7)).toString("hex"), keys.id.slice(0, 12));
  }
  await assert.rejects(encryptRefreshToken(keys, "x".repeat(4000), family, "uid-1"), /too large/);
});

test("a wrong familyId, uid or key is refused", async () => {
  const envelope = await encryptRefreshToken(keys, refreshToken, family, "uid-1");
  await assert.rejects(decryptRefreshToken(keys, envelope, "11111111-2222-4333-8444-555555555556", "uid-1"));
  await assert.rejects(decryptRefreshToken(keys, envelope, family, "uid-2"));
  await assert.rejects(decryptRefreshToken(otherKeys, envelope, family, "uid-1"), /another key/);
});

test("tampered, truncated, padded or foreign-version envelopes are refused", async () => {
  const envelope = await encryptRefreshToken(keys, refreshToken, family, "uid-1");
  const bytes = fromBase64Url(envelope);
  const flip = (i) => {
    const copy = Uint8Array.from(bytes);
    copy[i] ^= 1;
    return Buffer.from(copy).toString("base64url");
  };
  for (const bad of [flip(bytes.length - 1), flip(20), flip(0), envelope.slice(0, 30), `${envelope}=`, "", "!!"])
    await assert.rejects(decryptRefreshToken(keys, bad, family, "uid-1"), bad.slice(0, 12));
});

test("tokens: 256 bits, 43 canonical characters, hash = sha256 of the decoded bytes in lower-case hex", async () => {
  const token = newOpaqueToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(token, newOpaqueToken());
  const hash = await tokenHash(token);
  assert.match(hash, /^[0-9a-f]{64}$/);
  const expected = Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(token, "base64url"))).toString("hex");
  assert.equal(hash, expected);
  await assert.rejects(tokenHash("short"));
  assert.match(newFamilyId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("the successor is deterministic, token-shaped, different per token and per key", async () => {
  const token = newOpaqueToken();
  const first = await deriveSuccessor(keys, token);
  assert.equal(first, await deriveSuccessor(keys, token));
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first, token);
  assert.notEqual(first, await deriveSuccessor(keys, newOpaqueToken()));
  assert.notEqual(first, await deriveSuccessor(otherKeys, token));
  assert.notEqual(await tokenHash(first), await tokenHash(token));
});

test("the meta cookie verifies; any edit, another key or another shape is refused", async () => {
  const meta = { familyId: family, absoluteExpiresAt: 1_900_000_000 };
  const value = await signMeta(keys, meta);
  assert.deepEqual(await verifyMeta(keys, value), meta);
  const [payload, mac] = value.split(".");
  const forged = Buffer.from(JSON.stringify({ f: family, a: 1_900_999_999 })).toString("base64url");
  for (const bad of [`${forged}.${mac}`, `${payload}.${mac.slice(0, -2)}AA`, `${payload}.`, payload, `${value}.x`, "", "a.b"])
    assert.equal(await verifyMeta(keys, bad), null, bad);
  assert.equal(await verifyMeta(otherKeys, value), null);
  // a correctly signed but malformed payload is still refused
  const badShape = await signMeta(keys, { familyId: "not-a-uuid", absoluteExpiresAt: 1 });
  assert.equal(await verifyMeta(keys, badShape), null);
});

test("the key must be 32 bytes, and its fingerprint matches the start log's", async () => {
  await assert.rejects(importRefreshKeys(new Uint8Array(31)));
  await assert.rejects(importRefreshKeys(new Uint8Array(33)));
  assert.equal(keys.id, serverFingerprint(Buffer.from(raw(7))));
  assert.equal(await keyFingerprint(raw(7)), keys.id);
  assert.match(keys.id, /^[0-9a-f]{12}$/);
});
