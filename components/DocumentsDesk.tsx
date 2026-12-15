"use client";

import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  MessageBar,
  MessageBarBody,
} from "@fluentui/react-components";
import { ArrowClockwise, FileText } from "@phosphor-icons/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { accountHeaders } from "@/lib/account";
import { sitePath } from "@/lib/paths";
import { documentChanges, hasCardRemoval } from "@/lib/documents-desk";
import {
  type DocumentDraft,
  type DocumentName,
  type FieldAwardsImport,
} from "@/lib/request/documents";
import { blockStatusOf, waitText } from "@/lib/store-form";
import type { Reply } from "@/lib/store-view";
import { deskStack, headerActions, pageHeader, panelHeader } from "@/components/layout";

/**
 * Game documents desk (openapi 0.40.0), staff only: the drafts of Field Awards, Clipper Cards and Aircraft Tags. Staff read the
 * pending changes, discard or publish them with the draft version they read, and import the client's Field Awards sheet into the
 * draft (a check, then the apply). There are no hand edits, and a Field Award target is never typed here. A version conflict
 * closes the dialog and reloads; nothing is resent.
 */

type Notice = { kind: "error" | "success"; text: string; reasons?: string[] } | null;
type Ask = { kind: "publish" | "discard" | "replace"; opener: HTMLElement | null };
const api = "/api/admin/documents";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const titles: Record<DocumentName, string> = { "field-awards": "Field Awards", "clipper-cards": "Clipper Cards", "aircraft-tags": "Aircraft Tags" };

async function call(sessionKey: string, path: string, init: { method?: string; body?: BodyInit; type?: string; fileName?: string } = {}): Promise<Reply> {
  try {
    const headers: Record<string, string> = { ...accountHeaders(sessionKey) };
    if (init.type) headers["Content-Type"] = init.type;
    if (init.fileName) headers["X-File-Name"] = init.fileName.replace(/[^\x20-\x7e]/g, "_");
    const response = await fetch(sitePath(path), { method: init.method ?? "GET", cache: "no-store", headers, body: init.body });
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

function failureText(reply: Reply, fallback: string) {
  if (reply.status === 0) return "The request could not be sent. Check your connection and try again.";
  if (reply.code === "RATE_LIMITED" || reply.status === 429) return waitText(reply.retryAfter);
  if (reply.code === "DOCUMENTS_UNAVAILABLE") return "The Game documents desk runs on the game backend, which this server does not use yet.";
  if (reply.code === "BACKEND_UNAVAILABLE" || reply.code === "BUSY" || reply.status === 503) return "The game backend is busy or couldn't be reached. Try again in a moment.";
  return reply.error || fallback;
}
const reasonsOf = (reply: Reply) => (Array.isArray(reply.body.errors) ? reply.body.errors.filter((e): e is string => typeof e === "string") : []);

export function DocumentsDesk({ sessionKey, onBlocked }: { sessionKey: string; onBlocked: (status: number) => void }) {
  const uid = useId().replace(/:/g, "");
  const [docs, setDocs] = useState<DocumentDraft[]>([]);
  const [load, setLoad] = useState<"loading" | "ready" | "error">("loading");
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [openName, setOpenName] = useState<DocumentName | null>(null);
  const [detail, setDetail] = useState<DocumentDraft | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  // What the dialog shows: kept after it closes, so its text does not change during the closing animation.
  const [askKind, setAskKind] = useState<Ask["kind"]>("publish");
  const [note, setNote] = useState("");
  const [ack, setAck] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<FieldAwardsImport | null>(null);
  const [applied, setApplied] = useState<FieldAwardsImport | null>(null);
  const [summary, setSummary] = useState("");
  const generation = useRef(0);
  const writeGeneration = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const reportHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusReport = useRef(false);

  const blocked = useCallback(
    (reply: Reply) => {
      const status = blockStatusOf(reply.status, reply.code);
      if (status === null) return false;
      onBlocked(status);
      return true;
    },
    [onBlocked],
  );

  const [tick, setTick] = useState(0);
  const refresh = () => {
    setLoad("loading");
    setTick((n) => n + 1);
  };
  const say = (next: Notice) => {
    setNotice(next);
    if (next) queueMicrotask(() => noticeRef.current?.focus());
  };

  /** Reads the list, and the open document's draft too, so a publish always carries the version just read. */
  useEffect(() => {
    const mine = ++generation.current;
    (async () => {
      const [list, one] = await Promise.all([
        call(sessionKey, api),
        openName ? call(sessionKey, `${api}/${openName}/draft`) : Promise.resolve(null),
      ]);
      if (mine !== generation.current || blocked(list) || (one && blocked(one))) return;
      if (list.status !== 200 || !Array.isArray(list.body.documents)) {
        setLoad("error");
        say({ kind: "error", text: failureText(list, "The documents could not be loaded."), reasons: reasonsOf(list) });
        return;
      }
      setDocs(list.body.documents as DocumentDraft[]);
      if (one) {
        if (one.status === 200) setDetail(one.body as unknown as DocumentDraft);
        else {
          setDetail(null);
          say({ kind: "error", text: failureText(one, "The draft could not be loaded."), reasons: reasonsOf(one) });
        }
      }
      setLoad("ready");
    })();
    return () => {
      generation.current += 1;
    };
  }, [sessionKey, openName, tick, blocked]);
  useEffect(
    () => () => {
      writeGeneration.current += 1;
    },
    [],
  );
  useEffect(() => {
    if (focusReport.current && (plan || applied)) {
      focusReport.current = false;
      reportHeadingRef.current?.focus();
    }
  }, [plan, applied]);

  async function write(path: string, init: Parameters<typeof call>[2]): Promise<Reply | null> {
    const mine = ++writeGeneration.current;
    setBusy(true);
    setNotice(null);
    const reply = await call(sessionKey, path, init);
    setBusy(false);
    if (mine !== writeGeneration.current || blocked(reply)) return null;
    return reply;
  }

  function closeAsk() {
    if (busy) return;
    const opener = ask?.opener;
    setAsk(null);
    setAck(false);
    if (opener) setTimeout(() => opener.focus(), 0);
  }
  const openAsk = (kind: Ask["kind"], event: React.MouseEvent<HTMLElement>) => {
    setAck(false);
    setAskKind(kind);
    setAsk({ kind, opener: event.currentTarget });
  };

  async function confirmAsk() {
    if (ask?.kind === "replace") {
      setAsk(null);
      await runImport(true);
      return;
    }
    if (!ask || !openName || !detail) return;
    const publishing = ask.kind === "publish";
    const body: Record<string, unknown> = { draftVersion: detail.draftVersion };
    if (publishing && note.trim()) body.note = note.trim();
    if (publishing && ack) body.acknowledgeCardRemoval = true;
    const reply = await write(`${api}/${openName}/${publishing ? "publish" : "discard"}`, {
      method: "POST",
      type: "application/json",
      body: JSON.stringify(body),
    });
    if (!reply) return;
    setAsk(null);
    setAck(false);
    if (reply.status === 200) {
      setNote("");
      setApplied(null);
      setPlan(null);
      refresh();
      say({ kind: "success", text: `${titles[openName]} ${publishing ? "published. Players get it with their next manifest check" : "draft discarded"}.` });
      return;
    }
    // A conflict reloads and is never resent; nothing_to_publish is not a conflict, so no reload.
    if (reply.code === "VERSION_CONFLICT") refresh();
    say({ kind: "error", text: failureText(reply, publishing ? "The publish was not done." : "The discard was not done."), reasons: reasonsOf(reply) });
  }

  async function runImport(apply: boolean) {
    if (!file) return;
    const query = apply ? (plan?.requiresConfirm ? `?confirm=${plan.planHash}` : "") : "?dryRun=true";
    const reply = await write(`${api}/field-awards/imports${query}`, { method: "POST", type: XLSX, body: file, fileName: file.name });
    if (!reply) return;
    if (reply.status === 200 || reply.status === 201) {
      const result = reply.body as unknown as FieldAwardsImport;
      focusReport.current = true;
      if (!apply) {
        setPlan(result);
        setSummary(`Check done: ${result.counts.awardsChanged} ${result.counts.awardsChanged === 1 ? "award" : "awards"} would change, ${result.warnings.length} ${result.warnings.length === 1 ? "warning" : "warnings"}.`);
        return;
      }
      setPlan(null);
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      if (result.applied) setApplied(result);
      setSummary(result.applied ? `Imported: ${result.counts.awardsChanged} awards changed in the draft.` : "The sheet changes nothing.");
      say({ kind: "success", text: result.applied ? "The sheet is in the Field Awards draft. Nothing is published yet." : "The sheet changes nothing; nothing was written." });
      refresh();
      return;
    }
    if (reply.code === "PLAN_CHANGED") setPlan(null);
    const reasons = reasonsOf(reply);
    setSummary(reasons.length ? `The sheet has ${reasons.length} problems.` : "");
    say({ kind: "error", text: failureText(reply, apply ? "The import was not applied." : "The sheet could not be checked."), reasons });
  }

  const current = docs.find((d) => d.name === openName);
  const lines = detail ? documentChanges(detail.changes, detail.changeCount) : [];
  // Only an applied import puts the flag in the draft; the draft read does not carry it, so a reload loses it (Backend ask).
  const ruling = [...new Set((applied?.awards ?? []).filter((a) => a.targetNeedsRuling).map((a) => a.id))];
  const rulingBlocks = openName === "field-awards" && ruling.length > 0;
  const needsAck = openName === "clipper-cards" && !!detail && hasCardRemoval(detail.changes);
  const pending = docs.find((d) => d.name === "field-awards")?.changeCount ?? 0;
  const canAct = !busy && load === "ready" && !!detail && detail.name === openName;

  return (
    <div className={deskStack}>
      <div className={pageHeader}>
        <div>
          <p className="eyebrow">GAME CONTENT</p>
          <h1>Game documents</h1>
        </div>
      </div>
      <div className={`${pageHeader} store-view-heading`}>
        <p>
          The game documents players are served: Field Awards, Clipper Cards and Aircraft Tags. Review the pending changes, then
          publish or discard them. Nothing reaches players until you publish. Field Award targets are the client&apos;s and are
          never typed here.
        </p>
        <div className={headerActions}>
          <Button icon={<ArrowClockwise />} disabled={busy || load === "loading"} onClick={refresh}>
            Reload
          </Button>
        </div>
      </div>

      {notice && (
        <div ref={noticeRef} tabIndex={-1} key={`${notice.kind}:${notice.text}`} className={`admin-message ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
          <MessageBar intent={notice.kind === "error" ? "error" : "success"}>
            <MessageBarBody>
              {notice.text}
              {notice.reasons && notice.reasons.length > 0 && (
                <details open>
                  <summary>Problems ({notice.reasons.length})</summary>
                  <ul>
                    {notice.reasons.map((r, n) => (
                      <li key={n}>{r}</li>
                    ))}
                  </ul>
                </details>
              )}
            </MessageBarBody>
          </MessageBar>
          <button className="admin-message-close" aria-label="Dismiss" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}

      <section className="admin-panel admin-table-wrap" aria-labelledby={`${uid}-docs`} aria-busy={load === "loading"}>
        <div className={panelHeader}>
          <div>
            <h2 id={`${uid}-docs`}>Documents</h2>
            <p>Published version, draft revision and pending changes</p>
          </div>
        </div>
        {load === "loading" && docs.length === 0 ? (
          <div className="admin-empty">
            <b>Loading documents…</b>
          </div>
        ) : docs.length ? (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Published</th>
                  <th>Draft</th>
                  <th>Changes</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.name}>
                    <td data-label="Document">
                      <b>{titles[d.name]}</b>
                    </td>
                    <td data-label="Published">{d.publishedVersion === null ? "Not yet" : `Version ${d.publishedVersion}`}</td>
                    <td data-label="Draft">{d.draftVersion === 0 ? "None" : `Revision ${d.draftVersion}`}</td>
                    <td data-label="Changes">
                      <span className={`status-badge ${d.changed ? "status-pending" : "status-published"}`}>
                        {d.changed ? `${d.changeCount} pending` : "Up to date"}
                      </span>
                    </td>
                    <td className="store-actions">
                      <Button
                        aria-expanded={openName === d.name}
                        disabled={busy}
                        onClick={() => {
                          setDetail(null);
                          setOpenName(openName === d.name ? null : d.name);
                        }}
                      >
                        {openName === d.name ? "Close" : "Review"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="admin-empty">
            <FileText size={25} />
            <b>{load === "error" ? "The documents are unavailable" : "No documents."}</b>
          </div>
        )}
      </section>

      {openName && current && (
        <section className="admin-panel" aria-labelledby={`${uid}-open`}>
          <div className={panelHeader}>
            <div>
              <h2 id={`${uid}-open`}>{titles[openName]}: pending changes</h2>
              <p>{detail ? (lines.length ? `${detail.changeCount} ${detail.changeCount === 1 ? "change" : "changes"} since the published version.` : "Nothing is pending.") : "Loading the draft…"}</p>
            </div>
          </div>
          {lines.length > 0 && (
            <ul className="faq-desk-changes">
              {lines.map((line, n) => (
                <li key={n}>{line}</li>
              ))}
            </ul>
          )}
          {rulingBlocks && (
            <div className="marketplace-warning" role="status">
              <ul>
                {ruling.map((id) => (
                  <li key={id}>The sheet&apos;s threshold for {id} is not one whole number. Josh must rule on the target before publishing.</li>
                ))}
              </ul>
            </div>
          )}
          <div className={headerActions}>
            <Button appearance="primary" disabled={!canAct || rulingBlocks} onClick={(e) => openAsk("publish", e)}>
              Publish
            </Button>
            <Button disabled={!canAct || (detail?.draftVersion ?? 0) === 0} onClick={(e) => openAsk("discard", e)}>
              Discard draft
            </Button>
          </div>
        </section>
      )}

      {openName === "field-awards" && (
        <section className="admin-panel" aria-labelledby={`${uid}-import`}>
          <div className={panelHeader}>
            <div>
              <h2 id={`${uid}-import`}>Import the Field Awards sheet</h2>
              <p>Check the sheet first. The result goes into the draft; nothing is published until you publish.</p>
            </div>
          </div>
          <div className="marketplace-import">
            <label htmlFor={`${uid}-file`}>Sheet (.xlsx, at most 5 MB)</label>
            <input
              id={`${uid}-file`}
              ref={fileRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={busy}
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setPlan(null);
                setSummary("");
              }}
            />
            <Button disabled={busy || !file} onClick={() => void runImport(false)}>
              {busy && !plan ? "Checking…" : "Check sheet"}
            </Button>
          </div>
          <p className="sr-only" role="status">
            {summary}
          </p>
          {(plan || applied) && (
            <div className="marketplace-report">
              <h3 ref={reportHeadingRef} tabIndex={-1}>
                {plan ? "Check result" : "Last import"}
              </h3>
              {(() => {
                const shown = plan ?? applied;
                if (!shown) return null;
                return (
                  <>
                    <p>
                      <b>{shown.counts.rows}</b> rows: <b>{shown.counts.awardsChanged}</b> awards change ({shown.counts.fieldChanges} fields),{" "}
                      {shown.counts.awardsUnchanged} stay as they are.
                    </p>
                    {shown.awards.length > 0 && (
                      <details>
                        <summary>Changed awards</summary>
                        <ul>
                          {shown.awards.map((a) => (
                            <li key={a.id}>
                              {a.id}: {a.changes.map((c) => `${c.field} from "${c.from}" to "${c.to}"`).join("; ")}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {shown.warnings.length > 0 && (
                      <details open>
                        <summary>Warnings ({shown.warnings.length})</summary>
                        <ul>
                          {shown.warnings.map((w, n) => (
                            <li key={n}>
                              Row {w.row}
                              {w.id ? ` (${w.id})` : ""}: {w.message}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </>
                );
              })()}
              {plan && (
                <div className={headerActions}>
                  <Button
                    appearance="primary"
                    disabled={busy || !plan.requiresConfirm}
                    onClick={(e) => (pending > 0 ? openAsk("replace", e) : void runImport(true))}
                  >
                    {busy ? "Applying…" : plan.requiresConfirm ? "Apply to the draft" : "Nothing to apply"}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setPlan(null);
                      setSummary("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      <Dialog open={ask !== null} modalType="alert" onOpenChange={(_, data) => (!data.open ? closeAsk() : undefined)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>
              {askKind === "publish" ? `Publish ${openName ? titles[openName] : ""}?` : askKind === "discard" ? "Discard the draft?" : "Apply on top of the pending edits?"}
            </DialogTitle>
            <DialogContent>
              {askKind === "replace" ? (
                <p>
                  The Field Awards draft already has {pending} pending {pending === 1 ? "change" : "changes"}. Applying this sheet adds its
                  changes on top of them; where both touch the same field, the sheet&apos;s value wins. Nothing is published.
                </p>
              ) : (
                <>
                  <p>{askKind === "publish" ? "These changes go to players:" : "These unpublished changes are thrown away:"}</p>
                  <ul className="faq-desk-changes">
                    {lines.map((line, n) => (
                      <li key={n}>{line}</li>
                    ))}
                  </ul>
                  {askKind === "publish" && (
                    <>
                      <label htmlFor={`${uid}-note`}>Note (optional, up to 300 characters)</label>
                      <input id={`${uid}-note`} type="text" maxLength={300} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} />
                      {needsAck && (
                        <Checkbox
                          checked={ack}
                          disabled={busy}
                          onChange={(_, data) => setAck(data.checked === true)}
                          label="I understand a Card is removed. Players who hold it keep it in their Logbooks."
                        />
                      )}
                    </>
                  )}
                </>
              )}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="primary"
                disabled={busy || (askKind === "publish" && needsAck && !ack)}
                onClick={() => void confirmAsk()}
              >
                {busy ? "Working…" : askKind === "publish" ? "Publish" : askKind === "discard" ? "Discard" : "Apply"}
              </Button>
              <Button disabled={busy} onClick={closeAsk}>
                Cancel
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
