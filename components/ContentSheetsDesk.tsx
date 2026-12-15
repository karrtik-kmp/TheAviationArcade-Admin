"use client";

import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, MessageBar, MessageBarBody } from "@fluentui/react-components";
import { DownloadSimple } from "@phosphor-icons/react";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { accountHeaders } from "@/lib/account";
import { games } from "@/lib/catalog";
import { sitePath } from "@/lib/paths";
import { contentSheetModules, type ContentSheetModule } from "@/lib/content-sheet-desk";
import type { ImportDryRun, ImportDryRunReplay, ImportIssue } from "@/lib/request/content-sheet";
import { blockStatusOf, waitText } from "@/lib/store-form";
import type { Reply } from "@/lib/store-view";
import { deskStack, headerActions, pageHeader, panelHeader } from "@/components/layout";

/**
 * Content sheets desk (AD-CNT-08, AD-CNT-07, openapi 0.40.0), staff only. The client's content spreadsheet for one module is
 * checked first (a dry run lists what it would create, change and retire, with the row errors) and only then applied; the
 * apply carries the checked plan's hash when the plan updates or retires anything. The export downloads a module's items as
 * an `.xlsx` to edit and import again. Nothing is typed here: all content is the client's sheet.
 */

type Notice = { kind: "error" | "success"; text: string } | null;
/** What the last check produced, with the module and plan it was made for; an apply posts to `module`. */
type Result =
  | { kind: "plan"; module: ContentSheetModule; plan: ImportDryRun }
  | { kind: "replay"; module: ContentSheetModule; plan: ImportDryRunReplay }
  | { kind: "invalid"; module: ContentSheetModule; issues: ImportIssue[] };
const api = "/api/admin/content-sheets";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const militaryNote = "Hosted dev stays on the 10-26 Military content (ruling 2026-12-02); dry runs only here.";

const fallbackNames: Record<ContentSheetModule, string> = {
  identifier: "Aircraft Identifier",
  "aircraft-identifier-military": "Military Aircraft Identifier",
  "airport-spotter": "Airport Spotter",
  "code-search": "Code Search",
  "atc-match": "ATC Match",
  "call-sign-match": "Call Sign Match",
  "runway-identifier": "Runway Identifier",
};
const moduleName = (id: ContentSheetModule) => games.find((g) => g.backendId === id)?.name ?? fallbackNames[id];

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
  if (reply.code === "CONTENT_SHEETS_UNAVAILABLE") return "The Content sheets desk runs on the game backend, which this server does not use yet.";
  if (reply.code === "BUSY") return reply.error || "Another import of this game is running. Try again shortly.";
  if (reply.code === "BACKEND_UNAVAILABLE" || reply.status === 503) return "The game backend is busy or couldn't be reached. Try again in a moment.";
  const reasons = Array.isArray(reply.body.errors) ? reply.body.errors.filter((e): e is string => typeof e === "string") : [];
  const text = reply.error || fallback;
  return reasons.length ? `${text} ${reasons.join(" ")}` : text;
}

const shown = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value) ?? "none");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isIssue = (value: unknown): value is ImportIssue =>
  !!value && typeof value === "object" && typeof (value as ImportIssue).message === "string" && typeof (value as ImportIssue).level === "string";
const where = (i: ImportIssue) => `${i.row > 0 ? `Row ${i.row}` : "Whole file"}${i.id ? ` (${i.id})` : ""}`;

function IssueList({ issues }: { issues: ImportIssue[] }) {
  return (
    <ul>
      {issues.map((i, n) => (
        <li key={n}>
          {where(i)}: {i.message}
        </li>
      ))}
    </ul>
  );
}

export function ContentSheetsDesk({ sessionKey, onBlocked }: { sessionKey: string; onBlocked: (status: number) => void }) {
  const uid = useId().replace(/:/g, "");
  const [module, setModule] = useState<ContentSheetModule>("identifier");
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [announce, setAnnounce] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const devHost = useSyncExternalStore(
    () => () => {},
    () => window.location.hostname.startsWith("dev.admin."),
    () => false,
  );
  const writeGeneration = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const applyRef = useRef<HTMLButtonElement>(null);
  const refocusApply = useRef(false);

  useEffect(
    () => () => {
      writeGeneration.current += 1;
    },
    [],
  );
  // A new report takes focus on its heading; only a one-line summary is announced.
  useEffect(() => {
    if (result) headingRef.current?.focus();
  }, [result]);
  // Closing the retirement dialog without applying returns focus to Apply.
  useEffect(() => {
    if (!confirmOpen && refocusApply.current) {
      refocusApply.current = false;
      applyRef.current?.focus();
    }
  }, [confirmOpen]);

  /** A reply that means this account no longer holds the session: the workspace takes over. */
  const blocked = useCallback(
    (status: number, code: string) => {
      const block = blockStatusOf(status, code);
      if (block === null) return false;
      onBlocked(block);
      return true;
    },
    [onBlocked],
  );

  function clear() {
    setFile(null);
    setResult(null);
    setAnnounce("");
    if (fileRef.current) fileRef.current.value = "";
  }

  /** One write at a time; null when the answer is stale or the account fence took over. */
  async function write(path: string, init: Parameters<typeof call>[2]): Promise<Reply | null> {
    const mine = ++writeGeneration.current;
    setBusy(true);
    setNotice(null);
    const reply = await call(sessionKey, path, init);
    setBusy(false);
    if (mine !== writeGeneration.current || blocked(reply.status, reply.code)) return null;
    return reply;
  }

  async function runImport(apply: boolean) {
    if (!file || (apply && (!result || result.kind !== "plan"))) return;
    const target = apply && result ? result.module : module;
    const query = apply ? (result?.kind === "plan" && result.plan.requiresConfirm ? `?confirm=${result.plan.planHash}` : "") : "?dryRun=true";
    const reply = await write(`${api}/${target}/imports${query}`, { method: "POST", type: XLSX, body: file, fileName: file.name });
    if (!reply) return;
    const name = moduleName(target);
    if (reply.status === 200 && !apply) {
      if (reply.body.replay === true) {
        setResult({ kind: "replay", module: target, plan: reply.body as unknown as ImportDryRunReplay });
        setAnnounce("Check finished: this sheet is the latest import, so applying it changes nothing.");
      } else {
        const plan = reply.body as unknown as ImportDryRun;
        setResult({ kind: "plan", module: target, plan });
        setAnnounce(
          `Check finished: ${plural(plan.counts.created, "item")} to create, ${plan.counts.updated} to update, ${plan.counts.retired} to retire, ${plural(plan.warnings.length, "warning")}.`,
        );
      }
      return;
    }
    if (apply && (reply.status === 200 || reply.status === 201)) {
      clear();
      const summary = (reply.body.import ?? {}) as { created?: number; updated?: number; retired?: number };
      setNotice({
        kind: "success",
        text:
          reply.status === 201
            ? `${name} imported: ${summary.created ?? 0} created, ${summary.updated ?? 0} updated, ${summary.retired ?? 0} retired.`
            : `This sheet was already the latest ${name} import; nothing was written.`,
      });
      return;
    }
    if (reply.code === "IMPORT_INVALID" && Array.isArray(reply.body.report)) {
      const issues = reply.body.report.filter(isIssue);
      setResult({ kind: "invalid", module: target, issues });
      setAnnounce(`The sheet has problems: ${issues.filter((i) => i.level !== "warning").length} to fix. Nothing was written.`);
      return;
    }
    if (reply.code === "PLAN_CHANGED" || reply.code === "CONFIRM_REQUIRED") setResult(null);
    setNotice({ kind: "error", text: failureText(reply, apply ? "The import was not applied." : "The sheet could not be checked.") });
  }

  async function exportSheet() {
    const mine = ++writeGeneration.current;
    setBusy(true);
    setNotice(null);
    let failed: Reply | null = null;
    try {
      const response = await fetch(sitePath(`${api}/${module}/export`), { cache: "no-store", headers: accountHeaders(sessionKey) });
      if (!response.ok) {
        const parsed: unknown = await response.json().catch(() => ({}));
        const body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
        failed = {
          status: response.status,
          code: typeof body.code === "string" ? body.code : "",
          error: typeof body.error === "string" ? body.error : "",
          retryAfter: response.headers.get("Retry-After"),
          body,
        };
      } else {
        const blob = await response.blob();
        if (mine !== writeGeneration.current) return;
        const fileName = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? `${module}.xlsx`;
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        setNotice({ kind: "success", text: `${fileName} was saved.` });
      }
    } catch {
      failed = { status: 0, code: "", error: "", retryAfter: null, body: {} };
    } finally {
      if (mine === writeGeneration.current) setBusy(false);
    }
    if (mine !== writeGeneration.current || !failed) return;
    if (blocked(failed.status, failed.code)) return;
    setNotice({ kind: "error", text: failureText(failed, "The export could not be saved.") });
  }

  const plan = result?.kind === "plan" ? result.plan : null;
  const toApply = plan ? plan.counts.created + plan.counts.updated + plan.counts.retired : 0;
  const retiring = plan ? Math.max(plan.counts.retired, plan.retirements.length) : 0;
  const devLocked = devHost && result?.module === "aircraft-identifier-military";
  const changes = plan ? plan.rows.filter((r) => r.action !== "unchanged") : [];
  const rowErrors = result?.kind === "invalid" ? result.issues.filter((i) => i.level !== "warning") : [];
  const warnings = result?.kind === "invalid" ? result.issues.filter((i) => i.level === "warning") : (plan?.warnings ?? []);

  return (
    <div className={deskStack}>
      <div className={pageHeader}>
        <div>
          <p className="eyebrow">GAME CONTENT</p>
          <h1>Content sheets</h1>
        </div>
      </div>
      <div className={`${pageHeader} store-view-heading`}>
        <p>
          The client&apos;s content spreadsheets for the games that take one. Check a sheet first: nothing is written until you
          apply the check you reviewed. The export gives the stored items as a sheet to edit and import again.
        </p>
      </div>

      {notice && (
        <div key={`${notice.kind}:${notice.text}`} className={`admin-message ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
          <MessageBar intent={notice.kind === "error" ? "error" : "success"}>
            <MessageBarBody>{notice.text}</MessageBarBody>
          </MessageBar>
          <button className="admin-message-close" aria-label="Dismiss" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}

      <p role="status" className="sr-only">
        {announce}
      </p>

      <section className="admin-panel" aria-labelledby={`${uid}-import`}>
        <div className={panelHeader}>
          <div>
            <h2 id={`${uid}-import`}>Import or export a content sheet</h2>
            <p>Pick the game, then choose its sheet (.xlsx, at most 5 MB).</p>
          </div>
        </div>
        <div className="marketplace-import">
          <label htmlFor={`${uid}-module`}>Game</label>
          <select
            id={`${uid}-module`}
            value={module}
            disabled={busy}
            onChange={(event) => {
              setModule(event.target.value as ContentSheetModule);
              clear();
            }}
          >
            {contentSheetModules.map((id) => (
              <option key={id} value={id}>
                {moduleName(id)}
              </option>
            ))}
          </select>
          <Button icon={<DownloadSimple />} disabled={busy} onClick={() => void exportSheet()}>
            Export
          </Button>
        </div>
        <div className="marketplace-import">
          <label htmlFor={`${uid}-file`}>Sheet</label>
          <input
            id={`${uid}-file`}
            ref={fileRef}
            type="file"
            accept={`.xlsx,${XLSX}`}
            disabled={busy}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setResult(null);
              setAnnounce("");
            }}
          />
          <Button disabled={busy || !file} onClick={() => void runImport(false)}>
            {busy && !result ? "Checking…" : "Check"}
          </Button>
        </div>

        {result && (
          <div className="marketplace-report wrap-anywhere">
            <h3 ref={headingRef} tabIndex={-1}>
              {result.kind === "invalid" ? "The sheet has problems" : result.kind === "replay" ? "Already imported" : "Check result"} for {moduleName(result.module)}
            </h3>
            {plan && (
              <p>
                {plan.kind === "client_sheet" ? "Client sheet" : "Admin export"}: <b>{plan.counts.created}</b> to create,{" "}
                <b>{plan.counts.updated}</b> to update, {plan.counts.unchanged} unchanged, <b>{plan.counts.retired}</b> to retire.
                {plan.requiresConfirm ? " Applying needs this check." : ""}
              </p>
            )}
            {result.kind === "replay" && (
              <p>
                This exact sheet is the latest {moduleName(result.module)} import ({result.plan.import.fileName}). Applying it again changes
                nothing.
              </p>
            )}
            {result.kind === "invalid" && (
              <p>
                <b>{rowErrors.length}</b> {rowErrors.length === 1 ? "problem" : "problems"} to fix in the sheet. Nothing was written.
              </p>
            )}
            {rowErrors.length > 0 && (
              <details open>
                <summary>Row errors ({rowErrors.length})</summary>
                <IssueList issues={rowErrors} />
              </details>
            )}
            {changes.length > 0 && (
              <details>
                <summary>Rows that create or change items ({changes.length})</summary>
                <ul>
                  {changes.map((r) => (
                    <li key={`${r.row}:${r.id}`}>
                      Row {r.row}: {r.id}, {r.action === "create" ? "new" : "updated"}
                      {r.diff && r.diff.length > 0 && (
                        <ul>
                          {r.diff.map((d) => (
                            <li key={d.field}>
                              {d.field}: {shown(d.from)} → {shown(d.to)}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {plan && plan.retirements.length > 0 && (
              <details>
                <summary>Items this sheet retires ({plan.retirements.length})</summary>
                <ul>
                  {plan.retirements.map((r) => (
                    <li key={r.id}>
                      {r.id}
                      {r.naturalKey && r.naturalKey !== r.id ? ` (${r.naturalKey})` : ""}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {warnings.length > 0 && (
              <details>
                <summary>Warnings ({warnings.length})</summary>
                <IssueList issues={warnings} />
              </details>
            )}
            {devLocked && <p className="marketplace-warning">{militaryNote}</p>}
            <div className={headerActions}>
              {plan && (
                <Button
                  ref={applyRef}
                  appearance="primary"
                  disabled={busy || toApply === 0 || devLocked}
                  onClick={() => (retiring > 0 ? setConfirmOpen(true) : void runImport(true))}
                >
                  {busy ? "Applying…" : toApply === 0 ? "Nothing to apply" : `Apply ${plural(toApply, "change")}`}
                </Button>
              )}
              <Button
                disabled={busy}
                onClick={() => {
                  setResult(null);
                  setAnnounce("");
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </section>

      <Dialog
        open={confirmOpen}
        modalType="alert"
        onOpenChange={(_, data) => {
          if (!data.open && !busy) {
            refocusApply.current = true;
            setConfirmOpen(false);
          }
        }}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Retire {plural(retiring, "item")}?</DialogTitle>
            <DialogContent>
              <p>
                This sheet no longer lists {plural(retiring, "stored item")}, so applying it retires {retiring === 1 ? "it" : "them"} and takes{" "}
                {retiring === 1 ? "it" : "them"} out of play. A later import that lists {retiring === 1 ? "it" : "them"} again brings{" "}
                {retiring === 1 ? "it" : "them"} back.
              </p>
            </DialogContent>
            <DialogActions>
              <Button
                appearance="primary"
                disabledFocusable={busy}
                onClick={() => {
                  setConfirmOpen(false);
                  void runImport(true);
                }}
              >
                Apply and retire {retiring}
              </Button>
              <Button
                disabledFocusable={busy}
                onClick={() => {
                  refocusApply.current = true;
                  setConfirmOpen(false);
                }}
              >
                Cancel
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
