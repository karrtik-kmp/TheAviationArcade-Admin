/**
 * `Set-Cookie` lines of the session-cookie mode (plan Target, D12, D14). Relative imports only (runs under `node --test`).
 * Every cookie is HttpOnly, SameSite=Lax, Path=/, and Secure on a hosted host (the `__Host-` names need it).
 */
import type { CookieNames } from "./session-types.ts";

/** A `Set-Cookie` line longer than this is refused (plan: size refusal > 4000 B). */
export const MAX_SET_COOKIE_BYTES = 4000;

export type CookieEnv = {
  names: CookieNames;
  /** True on a hosted host; false on a local dev host. */
  secure: boolean;
  /** The old ID-token cookie to clear once on a hosted host; null locally, where `aa_session` is the website's. */
  legacy: string | null;
};

export function cookieLine(name: string, value: string, maxAge: number, secure: boolean): string {
  const line = `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAge))}${secure ? "; Secure" : ""}`;
  if (new TextEncoder().encode(line).length > MAX_SET_COOKIE_BYTES) throw new Error("A cookie is too large to set.");
  return line;
}

/** Clears the three cookies, and the legacy ID-token cookie when asked (sign-in only: once). */
export function clearLines(env: CookieEnv, withLegacy = false): string[] {
  const lines = [env.names.session, env.names.refresh, env.names.meta].map((name) => cookieLine(name, "", 0, env.secure));
  if (withLegacy && env.legacy) lines.push(cookieLine(env.legacy, "", 0, true));
  return lines;
}

/** `cookie` header with `name` replaced by `value`, or removed when `value` is null. Others are kept in order. */
export function withCookie(header: string, name: string, value: string | null): string {
  const kept = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(`${name}=`));
  if (value !== null) kept.push(`${name}=${value}`);
  return kept.join("; ");
}
