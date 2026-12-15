"use client";

import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Textarea,
} from "@fluentui/react-components";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { forumLimits, forumParagraphs, forumReasonProblem, forumReasonWarning, nfcLength } from "@/lib/forum-desk";
import { forumBlocked, forumFailureText, listOf, type ForumCall } from "@/lib/forum-source";
import type { Reply } from "@/lib/store-view";
import { actions } from "@/components/layout";

/** What every tab gets: the one call, the workspace's account fence, and a way to refresh the tab counts. */
export type ForumCtx = { call: ForumCall; onBlocked: (status: number) => void; refreshSummary: () => void };

export type Done<T = Record<string, unknown>> = { ok: true; body: T } | { ok: false; message: string; code: string };

/** One write (or read), with a lost session reported to the workspace. The answer is `ok` only for a 200 or 201. */
export async function perform<T = Record<string, unknown>>(
  ctx: ForumCtx,
  path: string,
  method: string,
  json: unknown,
  fallback: string,
): Promise<Done<T>> {
  const reply = await ctx.call(path, method, json);
  const blocked = forumBlocked(reply);
  if (blocked !== null) {
    ctx.onBlocked(blocked);
    return { ok: false, message: "", code: reply.code };
  }
  if (reply.status === 200 || reply.status === 201) return { ok: true, body: reply.body as T };
  return { ok: false, message: forumFailureText(reply, method !== "GET", fallback), code: reply.code };
}

/** Text of a member, a comment, a reason or an appeal: React's text nodes only, paragraphs from blank lines, no links. */
export function Plain({ text, empty }: { text: string; empty?: string }) {
  const parts = forumParagraphs(text);
  if (!parts.length) return empty ? <p className="forum-text forum-empty">{empty}</p> : null;
  return (
    <>
      {parts.map((part, i) => (
        <p className="forum-text" key={i}>
          {part}
        </p>
      ))}
    </>
  );
}

export const stamp = (value: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
};

export const who = (author: { callsign: string | null; principal: string }) => author.callsign ?? "No Callsign";

/** A notice that takes focus when it appears, so a keyboard or screen reader user hears the result of an action. */
export function useNotice() {
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (notice) ref.current?.focus();
  }, [notice]);
  const node = notice ? (
    <div ref={ref} tabIndex={-1} className={`admin-message ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
      {notice.text}
    </div>
  ) : null;
  return { show: (kind: "error" | "success", text: string) => text && setNotice({ kind, text }), clear: () => setNotice(null), node };
}

/**
 * A paged list. The first page loads whenever `url(null)` changes (a filter) or `reload` runs; only the newest load writes.
 * `Show more` appends the next page. The list is empty and `loading` while the first page of a new request is in flight.
 */
export function usePaged<T>(ctx: ForumCtx, key: "items" | "topics", url: (cursor: string | null) => string) {
  const first = url(null);
  const [tick, setTick] = useState(0);
  const stamp = `${first}#${tick}`;
  const [data, setData] = useState<{ stamp: string; rows: T[]; next: string | null; error: string }>({ stamp: "", rows: [], next: null, error: "" });
  const [more, setMore] = useState(false);
  const { call, onBlocked } = ctx;

  useEffect(() => {
    let live = true;
    (async () => {
      const reply: Reply = await call(first);
      if (!live) return;
      const blocked = forumBlocked(reply);
      if (blocked !== null) return onBlocked(blocked);
      const page = listOf<T>(reply, key);
      setData(
        page
          ? { stamp, rows: page.rows, next: page.next, error: "" }
          : { stamp, rows: [], next: null, error: forumFailureText(reply, false, "The list could not be loaded.") },
      );
    })();
    return () => {
      live = false;
    };
  }, [call, onBlocked, first, key, stamp]);

  const current = data.stamp === stamp;
  async function loadMore() {
    if (!current || !data.next || more) return;
    const mine = stamp;
    setMore(true);
    const reply = await call(url(data.next));
    setMore(false);
    const blocked = forumBlocked(reply);
    if (blocked !== null) return onBlocked(blocked);
    const page = listOf<T>(reply, key);
    if (!page) return setData((d) => (d.stamp === mine ? { ...d, error: forumFailureText(reply, false, "The next page could not be loaded.") } : d));
    setData((d) => (d.stamp === mine ? { ...d, rows: [...d.rows, ...page.rows], next: page.next, error: "" } : d));
  }

  return {
    rows: current ? data.rows : [],
    setRows: (change: (rows: T[]) => T[]) => setData((d) => ({ ...d, rows: change(d.rows) })),
    state: !current || more ? ("loading" as const) : data.error ? ("error" as const) : ("ready" as const),
    error: data.error,
    more: current && data.next !== null,
    loadMore: () => void loadMore(),
    reload: () => setTick((t) => t + 1),
  };
}

/** The "Load more / loading / error" line under a list. */
type PagedView = {
  rows: readonly unknown[];
  state: "loading" | "ready" | "error";
  error: string;
  more: boolean;
  loadMore: () => void;
  reload: () => void;
};
export function ListFooter({ list, empty }: { list: PagedView; empty: string }) {
  return (
    <div>
      <p role="status" aria-live="polite" className="store-view-intro">
        {list.state === "loading" ? "Loading…" : list.state === "ready" && list.rows.length === 0 ? empty : ""}
      </p>
      {list.state === "error" && (
        <div className="admin-message error" role="alert">
          {list.error}{" "}
          <Button size="small" onClick={list.reload}>
            Try again
          </Button>
        </div>
      )}
      {list.more && list.state === "ready" && (
        <div className={actions}>
          <Button appearance="secondary" onClick={list.loadMore}>
            Show more
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * A dialog for one action: optional fields, the reason (with the warning that the member reads it), and a confirm that sends
 * once. A refusal stays inside the dialog with what was typed; the dialog closes only when the write is done.
 */
export function ActionDialog({
  title,
  intro,
  confirmLabel,
  withReason = true,
  danger = false,
  fields,
  problem,
  onSubmit,
  onClose,
}: {
  title: string;
  intro?: ReactNode;
  confirmLabel: string;
  withReason?: boolean;
  danger?: boolean;
  /** The caller's own inputs, between the intro and the reason. */
  fields?: ReactNode;
  /** The caller's own check of those inputs; "" when they can be sent. */
  problem?: () => string;
  /** Sends the action. "" means done; anything else is shown in the dialog. */
  onSubmit: (reason: string) => Promise<string>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const reasonError = withReason ? forumReasonProblem(reason) : "";
  const used = nfcLength(reason.trim());

  async function submit() {
    if (inFlight.current) return;
    const bad = problem?.() || reasonError;
    if (bad) {
      setError(bad);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    const failed = await onSubmit(reason.trim().normalize("NFC"));
    inFlight.current = false;
    if (!alive.current) return;
    setBusy(false);
    if (failed) setError(failed);
  }

  return (
    <Dialog open modalType="alert" onOpenChange={(_, data) => (!data.open && !busy ? onClose() : undefined)}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>
            <form
              className="store-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              {intro}
              {fields}
              {withReason && (
                <Field
                  label="Reason (required)"
                  hint={
                    <>
                      <span>{forumReasonWarning}</span>{" "}
                      <span aria-live="off">
                        {used} / {forumLimits.reason.max} characters
                      </span>
                    </>
                  }
                >
                  <Textarea value={reason} rows={3} disabled={busy} onChange={(_, data) => setReason(data.value)} />
                </Field>
              )}
              {error && (
                <div className="store-error" role="alert">
                  {error}
                </div>
              )}
              <button type="submit" hidden />
            </form>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={busy} className={danger ? "forum-danger" : undefined} onClick={() => void submit()}>
              {busy ? "Working…" : confirmLabel}
            </Button>
            <Button disabled={busy} onClick={onClose}>
              Cancel
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** A small badge for a state word. */
export const Badge = ({ children }: { children: ReactNode }) => <span className="status-badge store-status">{children}</span>;
