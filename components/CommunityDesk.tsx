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
  Input,
  MessageBar,
  MessageBarBody,
  Textarea,
} from "@fluentui/react-components";
import { ArrowClockwise, ArrowDown, ArrowUp } from "@phosphor-icons/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  canAddCommunityEntry,
  communityCategories,
  communityCategoryLabel,
  communityChanges,
  communityLimits,
  communityTextError,
  communityUrlError,
  newCommunityId,
  type CommunityCategoryId,
  type CommunityEntry,
  type CommunityLink,
  type CommunityOp,
  type CommunitySource,
  type CommunityState,
} from "@/lib/community-desk";
import { faqHostKind, movedText, normaliseFaqText, type FaqHost, type FaqResult } from "@/lib/faq-desk";
import { actions, deskStack, formField, headerActions, pageHeader } from "@/components/layout";

/**
 * The Aviation Community desk: staff keep the website's directory of partner sites as a draft of entries, one operation
 * per change, then publish. Josh's entries are edited on the dev Admin and copied to live with a file, like the FAQ. A 409
 * keeps what was typed and reloads; nothing is resent. Descriptions are plain text and shown as text. The desk holds no
 * entries of its own: they come from the client (Josh Q17).
 */

type Notice = { kind: "error" | "success"; text: string } | null;
type Form = { id: string | null; category: CommunityCategoryId; name: string; description: string; links: CommunityLink[]; featured: boolean };
type FormErrors = { name?: string; description?: string; links: { label?: string; url?: string }[] };
type Ask =
  | { kind: "remove"; id: string; name: string; opener: string }
  | { kind: "publish"; changes: string[]; opener: string }
  | { kind: "discard"; changes: string[]; opener: string }
  | { kind: "import"; text: string; count: number; changes: string[]; unpublished: number; opener: string };

const hostText: Record<FaqHost, string> = {
  dev: "Dev Admin: Josh edits and publishes here, then the directory is copied to live.",
  live: "Live Admin: publishing here changes the public website. Load the directory from dev rather than editing here.",
  local: "Local Admin (this computer): a test copy.",
};

const blank = (): Form => ({ id: null, category: communityCategories[0].id, name: "", description: "", links: [], featured: false });
const fromEntry = (entry: CommunityEntry): Form => ({ ...entry, links: entry.links.map((link) => ({ ...link })) });

function validate(form: Form): FormErrors {
  return {
    name: communityTextError(form.name, "name"),
    description: communityTextError(form.description, "description"),
    links: form.links.map((link) => ({ label: communityTextError(link.label, "label"), url: communityUrlError(link.url) })),
  };
}
const hasErrors = (errors: FormErrors) => !!errors.name || !!errors.description || errors.links.some((link) => link.label || link.url);

export function CommunityDesk({
  source,
  readOnly,
  onBlocked,
}: {
  /** null without the game backend (mock roles): the desk explains and stays empty. */
  source: CommunitySource | null;
  /** The shared demo account: an explained, empty desk; nothing is read or written. */
  readOnly: boolean;
  /** The workspace's account fence. */
  onBlocked: (status: number) => void;
}) {
  const uid = useId().replace(/:/g, "");
  const [host, setHost] = useState<FaqHost | null>(null);
  const [state, setState] = useState<CommunityState | null>(null);
  const [load, setLoad] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const [errors, setErrors] = useState<FormErrors>({ links: [] });
  const [ask, setAsk] = useState<Ask | null>(null);
  const [announce, setAnnounce] = useState("");
  // Alternates an invisible mark, so the same announcement twice in a row is still a change the region reads.
  const announceTick = useRef(false);
  const say = (text: string) => {
    announceTick.current = !announceTick.current;
    setAnnounce(announceTick.current ? text : `${text}​`);
  };
  const generation = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** After a render: focus this control (by `data-focus`), an element by `id:<id>`, or the notice. */
  const focusNext = useRef<string | null>(null);

  // The host is read after mount, so the server render and the first client render match.
  useEffect(() => {
    const start = setTimeout(() => setHost(faqHostKind(window.location.hostname)), 0);
    return () => clearTimeout(start);
  }, []);

  const reload = useCallback(async () => {
    if (!source || readOnly) return;
    const mine = ++generation.current;
    setLoad("loading");
    const result = await source.load();
    if (mine !== generation.current || result.kind === "stale") return;
    if (result.kind === "blocked") return onBlocked(result.status);
    if (result.kind === "ok") {
      setState(result.value);
      setLoad("ready");
    } else {
      setLoad("error");
      setNotice({ kind: "error", text: result.message || "The Aviation Community couldn't be loaded." });
    }
  }, [source, readOnly, onBlocked]);

  useEffect(() => {
    const start = setTimeout(() => void reload(), 0);
    return () => {
      clearTimeout(start);
      generation.current += 1;
    };
  }, [reload]);

  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    if (target === "notice") return noticeRef.current?.focus();
    if (target.startsWith("id:")) return document.getElementById(target.slice(3))?.focus();
    const button = rootRef.current?.querySelector<HTMLElement>(`[data-focus="${CSS.escape(target)}"]`);
    if (button && !(button as HTMLButtonElement).disabled) button.focus();
    else if (target.endsWith(":up") || target.endsWith(":down")) {
      // The moved item's same button became disabled (it reached an end): use its other one.
      const other = target.endsWith(":up") ? target.replace(/:up$/, ":down") : target.replace(/:down$/, ":up");
      rootRef.current?.querySelector<HTMLElement>(`[data-focus="${CSS.escape(other)}"]`)?.focus();
    } else headingRef.current?.focus();
  });

  /** Handles a write's answer. On a conflict the typed text stays in the editor and the draft is reloaded. */
  async function settle<T>(result: FaqResult<T>, mine: number, onOk: (value: T) => void): Promise<boolean> {
    if (mine !== generation.current || result.kind === "stale") return false;
    if (result.kind === "blocked") {
      onBlocked(result.status);
      return false;
    }
    if (result.kind === "ok") {
      onOk(result.value);
      return true;
    }
    focusNext.current = "notice";
    if (result.kind === "conflict") {
      setNotice({
        kind: "error",
        text: "Someone changed the Aviation Community first. The latest draft is loaded below; anything you were typing is still in the editor. Check it, then save again or cancel.",
      });
      await reload();
    } else
      setNotice({
        kind: "error",
        text: result.kind === "inactive" ? result.message : [result.message, ...result.errors].filter(Boolean).join(" "),
      });
    return false;
  }

  async function send(op: CommunityOp, after: { focus?: string; announce?: string; success?: string }) {
    if (!source || !state || busy) return false;
    const mine = ++generation.current;
    setBusy(true);
    let result: FaqResult<CommunityState>;
    try {
      result = await source.change(op, state.draftVersion);
    } finally {
      setBusy(false);
    }
    return settle(result, mine, (next) => {
      setState(next);
      if (after.focus) focusNext.current = after.focus;
      if (after.announce) say(after.announce);
      if (after.success) setNotice({ kind: "success", text: after.success });
    });
  }

  const entries = state?.draft.entries ?? [];
  const locked = readOnly || !source || !state || busy || form !== null || ask !== null;
  const changes = state ? communityChanges(state.live, state.draft) : [];

  function move(id: string, by: -1 | 1) {
    const from = entries.findIndex((entry) => entry.id === id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= entries.length) return;
    setNotice(null);
    void send({ op: "moveEntry", id, position: to }, { focus: `entry:${id}:${by < 0 ? "up" : "down"}`, announce: movedText(to + 1, entries.length) });
  }

  function setLink(n: number, patch: Partial<CommunityLink>) {
    if (form) setForm({ ...form, links: form.links.map((link, i) => (i === n ? { ...link, ...patch } : link)) });
  }

  async function save() {
    if (!form || !state) return;
    const found = validate(form);
    setErrors(found);
    if (hasErrors(found)) {
      const first = found.name ? "name" : found.description ? "description" : `link-${found.links.findIndex((l) => l.label || l.url)}-${found.links.find((l) => l.label || l.url)?.label ? "label" : "url"}`;
      return document.getElementById(`${uid}-${first}`)?.focus();
    }
    const id = form.id ?? newCommunityId(form.name, entries.map((entry) => entry.id));
    const done = await send(
      { op: "upsertEntry", id, category: form.category, name: form.name, description: form.description, links: form.links, featured: form.featured },
      { focus: `entry:${id}:edit`, success: form.id ? "Entry saved in the draft." : "Entry added to the draft." },
    );
    if (done) setForm(null);
  }

  function cancelForm() {
    if (!form) return;
    focusNext.current = form.id ? `entry:${form.id}:edit` : "new-entry";
    setForm(null);
    setErrors({ links: [] });
  }

  async function confirmAsk() {
    if (!ask || !source || !state) return;
    const opener = ask.opener;
    if (ask.kind === "remove") {
      const op: CommunityOp = { op: "removeEntry", id: ask.id };
      setAsk(null);
      // The removed entry's buttons are gone: the notice takes focus either way.
      await send(op, { focus: "notice", success: `"${ask.name}" was removed from the draft.` });
      return;
    }
    const mine = ++generation.current;
    setBusy(true);
    let result: FaqResult<CommunityState>;
    try {
      result =
        ask.kind === "publish"
          ? await source.publish(state.draftVersion)
          : ask.kind === "discard"
            ? await source.discard(state.draftVersion)
            : await source.importFromDev(ask.text, state.draftVersion);
    } finally {
      setBusy(false);
    }
    const kind = ask.kind;
    setAsk(null);
    const ok = await settle(result, mine, (next) => {
      setState(next);
      setNotice({
        kind: "success",
        text:
          kind === "publish"
            ? "The Aviation Community was published."
            : kind === "discard"
              ? next.liveVersion
                ? "The draft was discarded; it matches what is live again."
                : "The draft was discarded. Nothing is published yet."
              : "The directory from dev is in the draft. Check the changes, then publish.",
      });
      focusNext.current = "notice";
    });
    // A blocked or stale answer goes back to the control that opened the dialog; anything else leaves its notice.
    if (!ok) focusNext.current = result.kind === "blocked" || result.kind === "stale" ? opener : "notice";
  }

  async function downloadForLive() {
    if (!source || busy) return;
    const mine = ++generation.current;
    setBusy(true);
    let result: FaqResult<{ fileName: string; text: string }>;
    try {
      result = await source.exportForLive();
    } finally {
      setBusy(false);
    }
    await settle(result, mine, ({ fileName, text }) => {
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      setNotice({ kind: "success", text: `${fileName} was saved. Load it in the live Admin's Aviation Community desk.` });
    });
  }

  async function pickImport(file: File | undefined) {
    if (!file || !source || !state) return;
    if (file.size > 3 * 1024 * 1024) {
      focusNext.current = "notice";
      return setNotice({ kind: "error", text: "That file is too large to be an Aviation Community file from dev." });
    }
    const text = await file.text();
    const incoming = source.readImport(text);
    if (!incoming) {
      focusNext.current = "notice";
      return setNotice({ kind: "error", text: "That file isn't an Aviation Community file downloaded from the dev Admin." });
    }
    setAsk({
      kind: "import",
      text,
      count: incoming.entries.length,
      changes: communityChanges(state.live, incoming),
      unpublished: changes.length,
      opener: "load-from-dev",
    });
  }

  // Focus goes back to the control that opened a dialog when it closes without a result.
  function closeAsk() {
    if (busy) return;
    if (ask) focusNext.current = ask.opener;
    setAsk(null);
  }

  function renderForm() {
    if (!form) return null;
    const err = (key: string, text?: string) =>
      text && (
        <span className="media-desk-error" id={`${uid}-${key}-error`}>
          {text}
        </span>
      );
    return (
      <section className="admin-panel faq-desk-category" aria-label={form.id ? "Edit the entry" : "New entry"}>
        <div className="faq-desk-editor" role="group" aria-label={form.id ? "Edit the entry" : "New entry"}>
          <div className={`${formField} full`}>
            <label htmlFor={`${uid}-category`}>
              <span>Category</span>
            </label>
            <select id={`${uid}-category`} value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value as CommunityCategoryId })}>
              {communityCategories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.label}
                </option>
              ))}
            </select>
          </div>
          <div className={`${formField} full`}>
            <label htmlFor={`${uid}-name`}>
              <span>Name</span>
            </label>
            <Input
              id={`${uid}-name`}
              value={form.name}
              autoFocus
              aria-invalid={!!errors.name}
              aria-describedby={[`${uid}-name-count`, errors.name ? `${uid}-name-error` : ""].filter(Boolean).join(" ")}
              onChange={(_, data) => setForm({ ...form, name: data.value })}
            />
            <small className="field-hint" id={`${uid}-name-count`}>
              {[...normaliseFaqText(form.name)].length} of {communityLimits.name} characters.
            </small>
            {err("name", errors.name)}
          </div>
          <div className={`${formField} full`}>
            <label htmlFor={`${uid}-description`}>
              <span>Description</span>
            </label>
            <Textarea
              id={`${uid}-description`}
              rows={5}
              value={form.description}
              aria-invalid={!!errors.description}
              aria-describedby={[`${uid}-description-hint`, errors.description ? `${uid}-description-error` : ""].filter(Boolean).join(" ")}
              onChange={(_, data) => setForm({ ...form, description: data.value })}
            />
            <small className="field-hint" id={`${uid}-description-hint`}>
              Plain text, shown as typed. {[...normaliseFaqText(form.description)].length} of {communityLimits.description} characters.
            </small>
            {err("description", errors.description)}
          </div>
          <fieldset className={`${formField} full`}>
            <legend>Links (up to {communityLimits.links}, https only)</legend>
            {form.links.map((link, n) => (
              <div key={n} className={actions} role="group" aria-label={`Link ${n + 1}`}>
                <div>
                  <label htmlFor={`${uid}-link-${n}-label`}>
                    <span>Link {n + 1} label</span>
                  </label>
                  <Input
                    id={`${uid}-link-${n}-label`}
                    value={link.label}
                    aria-invalid={!!errors.links[n]?.label}
                    aria-describedby={errors.links[n]?.label ? `${uid}-link-${n}-label-error` : undefined}
                    onChange={(_, data) => setLink(n, { label: data.value })}
                  />
                  {err(`link-${n}-label`, errors.links[n]?.label)}
                </div>
                <div>
                  <label htmlFor={`${uid}-link-${n}-url`}>
                    <span>Link {n + 1} address</span>
                  </label>
                  <Input
                    id={`${uid}-link-${n}-url`}
                    type="url"
                    value={link.url}
                    placeholder="https://"
                    aria-invalid={!!errors.links[n]?.url}
                    aria-describedby={errors.links[n]?.url ? `${uid}-link-${n}-url-error` : undefined}
                    onChange={(_, data) => setLink(n, { url: data.value })}
                  />
                  {err(`link-${n}-url`, errors.links[n]?.url)}
                </div>
                <Button
                  size="small"
                  aria-label={`Remove link ${n + 1}`}
                  onClick={() => {
                    setForm({ ...form, links: form.links.filter((_, i) => i !== n) });
                    setErrors({ ...errors, links: errors.links.filter((_, i) => i !== n) });
                    focusNext.current = "add-link";
                  }}
                >
                  Remove link
                </Button>
              </div>
            ))}
            <Button
              size="small"
              data-focus="add-link"
              disabled={form.links.length >= communityLimits.links}
              onClick={() => {
                setForm({ ...form, links: [...form.links, { label: "", url: "" }] });
                focusNext.current = `id:${uid}-link-${form.links.length}-label`;
              }}
            >
              Add a link
            </Button>
          </fieldset>
          <Checkbox checked={form.featured} label="Featured" onChange={(_, data) => setForm({ ...form, featured: data.checked === true })} />
          <div className={actions}>
            <Button appearance="primary" disabled={busy} onClick={() => void save()}>
              {busy ? "Saving…" : "Save to the draft"}
            </Button>
            <Button disabled={busy} onClick={cancelForm}>
              Cancel
            </Button>
          </div>
        </div>
      </section>
    );
  }

  const editingId = form?.id ?? null;
  let body: ReactNode;
  if (readOnly)
    body = (
      <div className="admin-empty">
        <b>The Aviation Community is edited by staff</b>
        <p>The demo account can&apos;t see or change it. Staff edit it here on the dev Admin, then copy it to live.</p>
      </div>
    );
  else if (!source)
    body = (
      <div className="admin-empty">
        <b>The Aviation Community desk isn&apos;t connected</b>
        <p>The directory is kept on the game backend, which this Admin doesn&apos;t use (mock roles). Nothing can be read or saved here.</p>
      </div>
    );
  else if (load === "loading" && !state)
    body = (
      <div className="admin-empty">
        <b>Loading the Aviation Community…</b>
      </div>
    );
  else if (!state)
    body = (
      <div className={actions}>
        <Button appearance="primary" icon={<ArrowClockwise />} onClick={() => void reload()}>
          Try again
        </Button>
      </div>
    );
  else
    body = (
      <>
        <p className="faq-desk-muted">
          {changes.length
            ? `${changes.length} change${changes.length === 1 ? "" : "s"} not yet published. `
            : state.liveVersion
              ? "The draft matches what is live. "
              : ""}
          {state.liveVersion
            ? `Live: version ${state.liveVersion}${state.livePublishedAt ? `, published ${new Date(state.livePublishedAt).toLocaleString()}` : ""}.`
            : "Nothing is published yet."}
        </p>

        {entries.length === 0 && (
          <div className="admin-empty">
            <b>No entries yet</b>
            <p>The entries come from the client. Add only what Josh supplies.</p>
          </div>
        )}

        {editingId !== null && !entries.some((entry) => entry.id === editingId) && (
          <p className="faq-desk-muted">Someone else removed this entry. Your typing is kept below; save to add it back, or cancel.</p>
        )}

        <ol className="faq-desk-entries empty:hidden" aria-label="Entries, in the order the website shows them">
          {entries.map((entry, n) =>
            form && form.id === entry.id ? (
              <li key={entry.id}>{renderForm()}</li>
            ) : (
              <li key={entry.id} className="faq-desk-entry">
                <h3>{entry.name}</h3>
                <p className="faq-desk-muted">
                  {communityCategoryLabel(entry.category)}
                  {entry.featured ? " · Featured" : ""} · {entry.links.length} link{entry.links.length === 1 ? "" : "s"}
                </p>
                <div className={`${actions} mt-4`}>
                  <Button size="small" data-focus={`entry:${entry.id}:edit`} disabled={locked} aria-label={`Edit: ${entry.name}`} onClick={() => { setErrors({ links: [] }); setForm(fromEntry(entry)); }}>
                    Edit
                  </Button>
                  <Button size="small" icon={<ArrowUp />} data-focus={`entry:${entry.id}:up`} disabled={locked || n === 0} aria-label={`Move up: ${entry.name}`} onClick={() => move(entry.id, -1)} />
                  <Button size="small" icon={<ArrowDown />} data-focus={`entry:${entry.id}:down`} disabled={locked || n === entries.length - 1} aria-label={`Move down: ${entry.name}`} onClick={() => move(entry.id, 1)} />
                  <Button size="small" data-focus={`entry:${entry.id}:remove`} disabled={locked} aria-label={`Remove: ${entry.name}`} onClick={() => setAsk({ kind: "remove", id: entry.id, name: entry.name, opener: `entry:${entry.id}:remove` })}>
                    Remove
                  </Button>
                </div>
              </li>
            ),
          )}
        </ol>

        {form && (form.id === null || !entries.some((entry) => entry.id === form.id)) ? (
          renderForm()
        ) : (
          <div className={actions}>
            <Button data-focus="new-entry" disabled={locked || !canAddCommunityEntry(state.draft)} onClick={() => { setErrors({ links: [] }); setForm(blank()); }}>
              New entry
            </Button>
          </div>
        )}
      </>
    );

  const askTitle =
    ask?.kind === "remove"
      ? `Remove "${ask.name}"?`
      : ask?.kind === "publish"
        ? host === "live"
          ? "Publish the Aviation Community on the live website?"
          : "Publish the Aviation Community?"
        : ask?.kind === "discard"
          ? "Discard the draft?"
          : "Load the Aviation Community from dev into the draft?";

  return (
    <div ref={rootRef} className={deskStack}>
      <div className={pageHeader}>
        <div>
          <p className="eyebrow">WEBSITE</p>
          <h1 ref={headingRef} tabIndex={-1} data-focus="heading">
            Aviation Community
          </h1>
          <p>The directory of partner sites on the website. Edit the draft, then publish.</p>
        </div>
        <div className={headerActions}>
          <Button icon={<ArrowClockwise />} disabled={locked} onClick={() => void reload()}>
            Reload
          </Button>
        </div>
      </div>

      {host && (
        <p className={`faq-desk-host faq-desk-host-${host}`} role="note">
          {hostText[host]}
        </p>
      )}

      <div ref={noticeRef} tabIndex={-1} className="empty:absolute" role={notice?.kind === "error" ? "alert" : "status"}>
        {notice && (
          <MessageBar intent={notice.kind}>
            <MessageBarBody>{notice.text}</MessageBarBody>
          </MessageBar>
        )}
      </div>
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>

      {!readOnly && source && state && (
        <div className={`${actions} faq-desk-toolbar`}>
          <Button appearance="primary" data-focus="publish" disabled={locked || changes.length === 0 || entries.length === 0} onClick={() => setAsk({ kind: "publish", changes, opener: "publish" })}>
            Publish
          </Button>
          <Button data-focus="discard" disabled={locked || changes.length === 0} onClick={() => setAsk({ kind: "discard", changes, opener: "discard" })}>
            Discard the draft
          </Button>
          {(host === "dev" || host === "local") && (
            <Button data-focus="download-for-live" disabled={locked || !state.liveVersion} onClick={() => void downloadForLive()}>
              Download for live
            </Button>
          )}
          {(host === "live" || host === "local") && (
            <>
              <Button data-focus="load-from-dev" disabled={locked} onClick={() => fileRef.current?.click()}>
                Load from dev file
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(event) => {
                  void pickImport(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </>
          )}
        </div>
      )}

      {body}

      <Dialog open={ask !== null} modalType="alert" onOpenChange={(_, data) => (!data.open ? closeAsk() : undefined)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{askTitle}</DialogTitle>
            <DialogContent>
              {ask?.kind === "remove" && (
                <p>
                  &ldquo;{ask.name}&rdquo; leaves the draft. The live website changes only when you publish.
                </p>
              )}
              {(ask?.kind === "publish" || ask?.kind === "discard" || ask?.kind === "import") && (
                <>
                  <p>
                    {ask.kind === "publish"
                      ? "These changes go to the website:"
                      : ask.kind === "discard"
                        ? "These unpublished changes are thrown away:"
                        : ask.changes.length
                          ? "Compared with what is live, the file from dev:"
                          : "The file from dev matches what is live."}
                  </p>
                  <ul className="faq-desk-changes">
                    {ask.changes.map((line, n) => (
                      <li key={n}>{line}</li>
                    ))}
                  </ul>
                  {ask.kind === "import" && (
                    <p>
                      The file holds {ask.count} entr{ask.count === 1 ? "y" : "ies"}. It replaces this Admin&apos;s draft; nothing is published until you publish.
                      {ask.unpublished > 0 &&
                        ` The draft here has ${ask.unpublished} unpublished change${ask.unpublished === 1 ? "" : "s"}, which will be thrown away.`}
                    </p>
                  )}
                </>
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" disabled={busy} onClick={() => void confirmAsk()}>
                {busy ? "Working…" : ask?.kind === "publish" ? "Publish" : ask?.kind === "discard" ? "Discard" : ask?.kind === "import" ? "Load into the draft" : "Remove"}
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
