/**
 * The Aviation Community desk's source on the Admin's own routes (`/api/admin/aviation-community…`,
 * lib/request/community-routes.ts, API 0.45.0). Every request goes through the workspace's draft session, so a stale
 * answer is dropped and a signed-out or changed account is `blocked`. Each write sends the draft version the desk read
 * and is never retried; the routes answer with a fresh read. No zod: the browser imports this.
 */
import type { CommunityDoc, CommunityOp, CommunitySource, CommunityState } from "./community-desk.ts";
import type { Outcome } from "./editorial/draft-session.ts";
import type { FaqResult } from "./faq-desk.ts";

type Request = (method: string, url: string, payload: unknown) => Promise<Outcome>;

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const isDoc = (value: unknown): value is CommunityDoc => isRecord(value) && Array.isArray(value.entries);
const isCount = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** The routes' answer as the desk's state; null when it isn't one (the route already checked the backend's answer). */
export function communityStateOf(body: unknown): CommunityState | null {
  if (!isRecord(body) || !isDoc(body.draft) || !isCount(body.draftVersion)) return null;
  const live = body.live === null ? null : isDoc(body.live) ? body.live : undefined;
  if (live === undefined) return null;
  return {
    draft: { entries: body.draft.entries },
    draftVersion: body.draftVersion as number,
    live: live && { entries: live.entries },
    liveVersion: isCount(body.liveVersion) ? (body.liveVersion as number) : null,
    livePublishedAt: typeof body.livePublishedAt === "string" ? body.livePublishedAt : null,
  };
}

/** A file exported on dev (openapi `AviationCommunityExport`), read for the change list; the backend checks it again on import. */
export function readCommunityExport(text: string): { file: Record<string, unknown>; doc: CommunityDoc } | null {
  try {
    const file: unknown = JSON.parse(text);
    if (!isRecord(file) || file.kind !== "aviation-community-export" || file.format !== "aviation-community.v1" || !Array.isArray(file.entries))
      return null;
    // Enough shape for the change list not to throw; the backend checks every field and the digest on import.
    const entryShaped = (entry: unknown) =>
      isRecord(entry) && typeof entry.id === "string" && typeof entry.name === "string" && Array.isArray(entry.links);
    if (!file.entries.every(entryShaped)) return null;
    return { file, doc: { entries: file.entries as CommunityDoc["entries"] } };
  } catch {
    return null;
  }
}

function result<T>(outcome: Outcome, read: (body: Record<string, unknown>) => T | null): FaqResult<T> {
  switch (outcome.kind) {
    case "ok": {
      const value = read(outcome.body);
      return value === null
        ? { kind: "refused", message: "The answer couldn't be read. Reload the Aviation Community.", errors: [] }
        : { kind: "ok", value };
    }
    case "conflict":
      return { kind: "conflict", message: outcome.message };
    case "blocked":
      return { kind: "blocked", status: outcome.status };
    case "refused":
      return { kind: "refused", message: outcome.message, errors: outcome.errors };
    case "stale":
      return { kind: "stale" };
    case "inactive":
      return { kind: "inactive", message: outcome.message };
  }
}

const path = "/api/admin/aviation-community";

/** The desk's source over a draft-session `request`. Every method resolves; the session turns a network failure into `refused`. */
export function createCommunitySource(request: Request): CommunitySource {
  const load = async () => result(await request("GET", path, undefined), communityStateOf);
  /** A write's answer. `{ saved: true }` means it was done but the read after it failed: read again, never resend. */
  const state = async (outcome: Outcome): Promise<FaqResult<CommunityState>> => {
    if (outcome.kind === "ok" && outcome.body.saved === true) {
      const again = await load();
      return again.kind === "refused"
        ? { kind: "refused", message: "Saved. The directory couldn't be reloaded; press Reload before the next change.", errors: [] }
        : again;
    }
    return result(outcome, communityStateOf);
  };
  return {
    load,
    change: async (op: CommunityOp, base: number) => state(await request("PATCH", path, { draftVersion: base, operations: [op] })),
    discard: async (base: number) => state(await request("POST", `${path}/discard`, { draftVersion: base })),
    publish: async (base: number) => state(await request("POST", `${path}/publish`, { draftVersion: base })),
    exportForLive: async () =>
      result(await request("GET", `${path}/export`, undefined), (body) =>
        typeof body.sourceVersion === "number"
          ? { fileName: `aviation-community-v${body.sourceVersion}.json`, text: `${JSON.stringify(body, null, 2)}\n` }
          : null,
      ),
    readImport: (text: string) => readCommunityExport(text)?.doc ?? null,
    importFromDev: async (text: string, base: number) => {
      const read = readCommunityExport(text);
      if (!read) return { kind: "refused", message: "That file isn't an Aviation Community file downloaded from the dev Admin.", errors: [] };
      return state(await request("POST", `${path}/import`, { draftVersion: base, file: read.file }));
    },
  };
}
