/**
 * Crypto for the Admin's rotating refresh cookie (plan D14). Web Crypto only, no imports, so it loads under plain
 * `node --test`. The 32-byte key in ADMIN_REFRESH_KEY_FILE feeds HKDF; every use gets its own subkey:
 *   - envelope:  AES-256-GCM over the Firebase refresh token held at the Backend
 *   - successor: HMAC-SHA256(subkey, oldToken) = the next opaque token, so a repeat inside the grace window
 *                computes the same cookie and hash
 *   - meta:      HMAC over the small non-secret companion cookie {familyId, absoluteExpiresAt}
 * Envelope bytes: 0x01 | key id (6 bytes = first 12 hex of sha256(key)) | IV (12) | ciphertext+tag, as unpadded
 * base64url. AAD = length-prefixed "aa-admin-refresh", "v1", familyId, uid.
 */
const text = new TextEncoder();
const VERSION = 1;
const KEY_ID_BYTES = 6;
const IV_BYTES = 12;
export const MAX_ENVELOPE_CHARS = 4096;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Bytes = Uint8Array<ArrayBuffer>;

export type RefreshKeys = { id: string; envelope: CryptoKey; successor: CryptoKey; meta: CryptoKey };

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Canonical only: anything that does not re-encode to itself (padding, wrong alphabet, stray bits) is null. */
export function fromBase64Url(value: string): Bytes | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) return null;
  try {
    const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return toBase64Url(bytes) === value ? bytes : null;
  } catch {
    return null;
  }
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (data: Bytes) => new Uint8Array(await crypto.subtle.digest("SHA-256", data));

/** The first 12 hex characters of sha256(key): what the start log prints and the envelope's key id. */
export async function keyFingerprint(key: Bytes): Promise<string> {
  return hex(await sha256(key)).slice(0, 12);
}

export async function importRefreshKeys(raw: Bytes): Promise<RefreshKeys> {
  if (raw.length !== 32) throw new Error("The refresh key must be exactly 32 bytes.");
  const master = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  const derive = (info: string, algorithm: AesKeyGenParams | HmacKeyGenParams, usages: KeyUsage[]) =>
    crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: text.encode(info) },
      master,
      algorithm,
      false,
      usages,
    );
  const hmac = { name: "HMAC", hash: "SHA-256", length: 256 };
  return {
    id: await keyFingerprint(raw),
    envelope: await derive("aa-refresh-envelope", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]),
    successor: await derive("aa-refresh-successor", hmac, ["sign"]),
    meta: await derive("aa-refresh-meta", hmac, ["sign", "verify"]),
  };
}

/** A new opaque refresh token: 256 random bits, 43 canonical base64url characters. */
export function newOpaqueToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** What the Backend stores and looks up: lower-case hex SHA-256 of the token's 32 decoded bytes. */
export async function tokenHash(token: string): Promise<string> {
  const bytes = fromBase64Url(token);
  if (!bytes || bytes.length !== 32) throw new Error("Not a refresh token.");
  return hex(await sha256(bytes));
}

export function newFamilyId(): string {
  return crypto.randomUUID().toLowerCase();
}

/** The token that replaces `oldToken`: derived, so a repeat inside the grace window yields the same cookie. */
export async function deriveSuccessor(keys: RefreshKeys, oldToken: string): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", keys.successor, text.encode(oldToken));
  return toBase64Url(new Uint8Array(mac));
}

function aad(familyId: string, uid: string): Bytes {
  const parts = ["aa-admin-refresh", `v${VERSION}`, familyId, uid].map((p) => text.encode(p));
  const out = new Uint8Array(parts.reduce((n, p) => n + 4 + p.length, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const part of parts) {
    view.setUint32(at, part.length);
    out.set(part, at + 4);
    at += 4 + part.length;
  }
  return out;
}

/** Encrypt the Firebase refresh token for the Backend to hold. Refuses an envelope over 4096 characters. */
export async function encryptRefreshToken(
  keys: RefreshKeys,
  firebaseRefreshToken: string,
  familyId: string,
  uid: string,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad(familyId, uid) },
      keys.envelope,
      text.encode(firebaseRefreshToken),
    ),
  );
  const keyId = Uint8Array.from(keys.id.match(/../g)!.slice(0, KEY_ID_BYTES), (h) => parseInt(h, 16));
  const out = new Uint8Array(1 + KEY_ID_BYTES + IV_BYTES + sealed.length);
  out[0] = VERSION;
  out.set(keyId, 1);
  out.set(iv, 1 + KEY_ID_BYTES);
  out.set(sealed, 1 + KEY_ID_BYTES + IV_BYTES);
  const envelope = toBase64Url(out);
  if (envelope.length > MAX_ENVELOPE_CHARS) throw new Error("The refresh envelope is too large.");
  return envelope;
}

/** Decrypt an envelope; throws on a wrong key, version, familyId, uid or any tampering. */
export async function decryptRefreshToken(
  keys: RefreshKeys,
  envelope: string,
  familyId: string,
  uid: string,
): Promise<string> {
  const bytes = envelope.length <= MAX_ENVELOPE_CHARS ? fromBase64Url(envelope) : null;
  const headerLength = 1 + KEY_ID_BYTES + IV_BYTES;
  if (!bytes || bytes.length <= headerLength + 16 || bytes[0] !== VERSION) throw new Error("Bad refresh envelope.");
  if (hex(bytes.subarray(1, 1 + KEY_ID_BYTES)) !== keys.id.slice(0, KEY_ID_BYTES * 2)) throw new Error("Refresh envelope is for another key.");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.subarray(1 + KEY_ID_BYTES, headerLength), additionalData: aad(familyId, uid) },
    keys.envelope,
    bytes.subarray(headerLength),
  );
  return new TextDecoder().decode(plain);
}

export type SessionMeta = { familyId: string; absoluteExpiresAt: number };

/** `<payload>.<mac>`, both base64url; the payload is not secret, the MAC stops edits. */
export async function signMeta(keys: RefreshKeys, meta: SessionMeta): Promise<string> {
  const payload = toBase64Url(text.encode(JSON.stringify({ f: meta.familyId, a: meta.absoluteExpiresAt })));
  const mac = await crypto.subtle.sign("HMAC", keys.meta, text.encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(mac))}`;
}

/** The meta value, or null for anything forged, edited or malformed. Expiry is the caller's to judge. */
export async function verifyMeta(keys: RefreshKeys, value: string): Promise<SessionMeta | null> {
  const [payload, mac, extra] = value.split(".");
  const macBytes = mac === undefined || extra !== undefined ? null : fromBase64Url(mac);
  if (!payload || !macBytes) return null;
  if (!(await crypto.subtle.verify("HMAC", keys.meta, macBytes, text.encode(payload)))) return null;
  try {
    const raw = fromBase64Url(payload);
    const { f, a } = JSON.parse(new TextDecoder().decode(raw ?? new Uint8Array()));
    return typeof f === "string" && UUID.test(f) && Number.isSafeInteger(a) ? { familyId: f, absoluteExpiresAt: a } : null;
  } catch {
    return null;
  }
}
