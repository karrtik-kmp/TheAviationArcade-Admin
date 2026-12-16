"use client";

import { Button, Checkbox, MessageBar, MessageBarBody, Radio, RadioGroup } from "@fluentui/react-components";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { accountHeaders } from "@/lib/account";
import { RIGHTS_STATEMENT, mediaOutcome, mintKey, precheckImage, type RightsChoice } from "@/lib/media-form";
import { sitePath } from "@/lib/paths";
import { linkOutcome, planPhotoLinks, retryDelay, type LinkableItem, type PhotoModule } from "@/lib/photo-link";
import { blockStatusOf } from "@/lib/store-form";
import type { Reply } from "@/lib/store-view";
import { actions, formField, panelHeader } from "@/components/layout";

/**
 * Bulk photo linking (wave 12-18), for any photo module. Staff pick the client's image folder; files are matched to items
 * by `sourceFile` (lib/photo-link.ts) and previewed. On confirm, each match is uploaded (`POST /api/media`, one rights
 * statement for the run) and linked on the item's version. Items that already have a photo are skipped. A version
 * conflict is shown, never retried under another version; a rate limit or a busy module waits and retries the same request.
 */

type Result = { state: "linked" | "stale" | "failed"; text: string };
const MAX_WAITS = 5;

async function send(sessionKey: string, path: string, method: string, init: { json?: unknown; file?: Blob; headers?: Record<string, string> }): Promise<Reply> {
  try {
    const response = await fetch(sitePath(path), {
      method,
      cache: "no-store",
      headers: { ...(init.json === undefined ? {} : { "Content-Type": "application/json" }), ...init.headers, ...accountHeaders(sessionKey) },
      body: init.file ?? (init.json === undefined ? undefined : JSON.stringify(init.json)),
    });
    const parsed: unknown = await response.json().catch(() => ({}));
    const body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    return {
      status: response.status,
      code: typeof body.code === "string" ? body.code : "",
      error: typeof body.error === "string" ? body.error : "",
      retryAfter: response.headers.get("Retry-After"),
      body,
    };
  } catch {
    return { status: 0, code: "", error: "", retryAfter: null, body: {} };
  }
}

const sleep = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

export function PhotoLinkPanel({
  module,
  items,
  sessionKey,
  onBlocked,
  onDone,
}: {
  module: PhotoModule;
  items: readonly LinkableItem[];
  sessionKey: string;
  onBlocked: (status: number) => void;
  onDone: () => void;
}) {
  const uid = useId().replace(/:/g, "");
  const [files, setFiles] = useState<File[]>([]);
  const [statement, setStatement] = useState<RightsChoice | "">("");
  const [consent, setConsent] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const [results, setResults] = useState<Record<string, Result>>({});
  const [notice, setNotice] = useState("");
  // One Idempotency-Key per (file, statement): a re-run after a conflict replays the upload instead of storing it twice.
  const keys = useRef(new Map<File, { statement: string; key: string }>());
  const stop = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const plan = useMemo(() => planPhotoLinks(files, items), [files, items]);

  function keyFor(file: File, chosen: string) {
    const known = keys.current.get(file);
    if (known && known.statement === chosen) return known.key;
    const key = mintKey();
    keys.current.set(file, { statement: chosen, key });
    return key;
  }

  /** The same request again while the server says wait (nothing was written); null when the run stopped meanwhile. */
  async function patiently(request: () => Promise<Reply>): Promise<Reply | null> {
    for (let waits = 0; ; waits += 1) {
      const reply = await request();
      if (linkOutcome(reply.status, reply.code) !== "wait" || waits >= MAX_WAITS) return reply;
      const seconds = retryDelay(reply.retryAfter);
      setProgress(`The game backend asked to wait. Retrying in ${seconds} seconds…`);
      await sleep(seconds);
      if (stop.current || !alive.current) return null;
    }
  }

  async function run() {
    if (running) return;
    if (!statement) return setNotice("Say who holds the rights to these photos.");
    if (!consent) return setNotice("Tick the confirmation before linking.");
    const queue = plan.toLink.filter(({ item }) => results[item.id]?.state !== "linked");
    if (queue.length === 0) return setNotice("Nothing to link.");
    setNotice("");
    stop.current = false;
    setRunning(true);
    let blocked = false;
    const mark = (id: string, result: Result) => alive.current && setResults((all) => ({ ...all, [id]: result }));
    try {
      for (const [index, { file, item }] of queue.entries()) {
        if (stop.current || !alive.current) break;
        setProgress(`Linking ${index + 1} of ${queue.length}: ${item.id}`);
        const check = await precheckImage(file).catch(() => null);
        if (!check?.ok) {
          mark(item.id, { state: "failed", text: check?.message ?? "This file couldn't be read." });
          continue;
        }
        const headers = { "Content-Type": check.contentType, "Idempotency-Key": keyFor(file, statement), "X-Rights-Statement": statement };
        const upload = await patiently(() => send(sessionKey, "/api/media", "POST", { file, headers }));
        // Unmounted (an account switch): nothing more goes out and nothing reaches the next account's workspace.
        if (!upload || !alive.current) break;
        const uploadBlock = blockStatusOf(upload.status, upload.code);
        if (uploadBlock !== null) {
          blocked = true;
          return onBlocked(uploadBlock);
        }
        if (mediaOutcome(upload.status, upload.code) === "roleLost") {
          mark(item.id, { state: "failed", text: upload.error || "Your admin role is no longer active." });
          break;
        }
        const mediaId = upload.body.id;
        if ((upload.status !== 200 && upload.status !== 201) || typeof mediaId !== "string") {
          mark(item.id, { state: "failed", text: upload.error || "The photo could not be uploaded." });
          continue;
        }
        if (stop.current || !alive.current) {
          mark(item.id, { state: "failed", text: `Stopped: photo ${mediaId} is uploaded but not linked. Run again here to link it.` });
          break;
        }
        const path = `/api/admin/content-items/${module}/${encodeURIComponent(item.id)}/media`;
        const link = await patiently(() => send(sessionKey, path, "PUT", { json: { mediaId, expectedVersion: item.version } }));
        if (!link || !alive.current) {
          mark(item.id, { state: "failed", text: `Stopped: photo ${mediaId} is uploaded but not linked. Run again here to link it.` });
          break;
        }
        const outcome = linkOutcome(link.status, link.code);
        if (outcome === "blocked") {
          blocked = true;
          return onBlocked(blockStatusOf(link.status, link.code) ?? 401);
        }
        if (outcome === "ok") {
          const changed = link.body.changed !== false;
          mark(item.id, { state: "linked", text: changed ? `Linked photo ${mediaId}.` : `Already had photo ${mediaId}.` });
        } else if (outcome === "stale")
          mark(item.id, { state: "stale", text: `Changed since this list was read, so not linked. Photo ${mediaId} is uploaded. The list is reloaded: run again here (don't reload the page or pick the folder again, or the photo is uploaded twice).` });
        else mark(item.id, { state: "failed", text: `${link.error || "Not linked."} Photo ${mediaId} is uploaded but not linked.` });
      }
    } finally {
      // A blocked account goes to the workspace's own screen; no reload under it.
      if (alive.current && !blocked) {
        setRunning(false);
        setProgress(stop.current ? "Stopped." : "Done. The list below is reloaded.");
        onDone();
      }
    }
  }

  const done = plan.toLink.filter(({ item }) => results[item.id]?.state === "linked").length;
  return (
    <section className="admin-panel photo-link" aria-labelledby={`${uid}-title`}>
      <div className={panelHeader}>
        <div>
          <h2 id={`${uid}-title`}>Link photos from a folder</h2>
          <p>
            Choose the folder of the client&apos;s photos. A file links to the item whose photo file name it matches, with or without its
            extension. Nothing is renamed: a file whose name differs stays unmatched. Items that already have a photo are skipped. Each photo
            then waits in Submissions for its licence, credit and review.
          </p>
        </div>
      </div>
      <div className={formField}>
        <label htmlFor={`${uid}-folder`}>Photo folder</label>
        <input
          id={`${uid}-folder`}
          type="file"
          multiple
          disabled={running}
          ref={(input) => input?.setAttribute("webkitdirectory", "")}
          onChange={(event) => {
            setFiles(Array.from(event.currentTarget.files ?? []));
            setResults({});
            setProgress("");
            setNotice("");
          }}
        />
      </div>
      {files.length > 0 && (
        <>
          <p className="databases-note" role="status">
            {plan.toLink.length} to link, {plan.alreadyLinked.length} already linked, {plan.unmatchedFiles.length} unmatched{" "}
            {plan.unmatchedFiles.length === 1 ? "file" : "files"}, {plan.unmatchedItems.length} unmatched{" "}
            {plan.unmatchedItems.length === 1 ? "item" : "items"}
            {plan.ambiguousFiles.length > 0 && `, ${plan.ambiguousFiles.length} ambiguous`}
            {plan.ignored > 0 && ` (${plan.ignored} other files ignored)`}.
          </p>
          {plan.toLink.length > 0 && (
            <div className="admin-table-scroll">
              <table className="admin-table" aria-label="Photos to link">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>File</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.toLink.map(({ file, item }) => (
                    <tr key={item.id}>
                      <td data-label="Item">{item.id}</td>
                      <td data-label="File">{file.name}</td>
                      <td data-label="Result">{results[item.id]?.text ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <NameList title="Unmatched files" names={plan.unmatchedFiles.map((f) => f.name)} />
          <NameList title="Ambiguous files (match more than one item, or share one)" names={plan.ambiguousFiles.map((f) => f.name)} />
          <NameList title="Unmatched items" names={plan.unmatchedItems.map((i) => `${i.id}: ${i.data.sourceFile || "no file name"}`)} />
          <div className={formField}>
            <span id={`${uid}-rights`}>{RIGHTS_STATEMENT.question}</span>
            <RadioGroup aria-labelledby={`${uid}-rights`} value={statement} disabled={running} onChange={(_, data) => setStatement(data.value as RightsChoice)}>
              {RIGHTS_STATEMENT.options.map((option) => (
                <Radio key={option.id} value={option.id} label={option.label} />
              ))}
            </RadioGroup>
          </div>
          <Checkbox checked={consent} disabled={running} label={RIGHTS_STATEMENT.consent} onChange={(_, data) => setConsent(!!data.checked)} />
          {notice && (
            <MessageBar intent="error">
              <MessageBarBody>{notice}</MessageBarBody>
            </MessageBar>
          )}
          {progress && (
            <p className="databases-note" role="status">
              {progress} {done > 0 && `${done} linked.`}
            </p>
          )}
          <div className={actions}>
            <Button appearance="primary" disabledFocusable={running || plan.toLink.length === 0} onClick={() => void run()}>
              {running ? "Linking…" : `Upload and link ${plan.toLink.length - done}`}
            </Button>
            {/* Stays rendered so keyboard focus isn't lost when a run ends. */}
            <Button disabledFocusable={!running} onClick={() => (stop.current = true)}>
              Stop after this photo
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

function NameList({ title, names }: { title: string; names: string[] }) {
  if (names.length === 0) return null;
  return (
    <details className="databases-note">
      <summary>
        {title} ({names.length})
      </summary>
      <ul>
        {names.map((name, index) => (
          <li key={`${index}-${name}`}>{name}</li>
        ))}
      </ul>
    </details>
  );
}
