/**
 * One line per auth event, fixed prefix `[auth]`, so the host's log search finds them (plan A3). Fields are plain
 * `key=value` words; a value is cut to a safe alphabet and 64 characters, so nothing token-shaped is ever passed in
 * on purpose and nothing odd can break the line. Callers never give a token, cookie, envelope or key.
 */
export type AuthLogSink = (level: "info" | "error", line: string) => void;

export const consoleSink: AuthLogSink = (level, line) => (level === "error" ? console.error(line) : console.log(line));

export function authLog(
  sink: AuthLogSink,
  level: "info" | "error",
  event: string,
  fields: Record<string, string | number | null | undefined> = {},
) {
  const parts = Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${key}=${String(value).replace(/[^\w.:-]/g, "_").slice(0, 64)}`);
  sink(level, ["[auth]", event, ...parts].join(" "));
}

/** The first 12 hex characters of sha256(uid): names an account in a log without being the uid. */
export async function uidHash(uid: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(uid));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 12);
}
