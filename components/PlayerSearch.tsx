"use client";

import { Button, Input } from "@fluentui/react-components";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { AdminPlayerPage, AdminPlayerRow } from "@/lib/request/players";
import { blockStatusOf } from "@/lib/store-form";
import { readFailureText, whenLabel, type Reply } from "@/lib/store-view";
import { actions, formField } from "@/components/layout";

/**
 * Find a player by Callsign prefix or player id (Backend API 0.47.0). Searches as you type after a pause, only from 3
 * characters (the route shares the sign-in rate bucket); Enter searches now. Only the newest search writes results.
 */

type Call = (path: string, method?: string, json?: unknown) => Promise<Reply>;

const DEBOUNCE_MS = 400;

function parsePage(reply: Reply): AdminPlayerPage | null {
  const { body } = reply;
  if (reply.status !== 200 || !Array.isArray(body.players)) return null;
  return body as unknown as AdminPlayerPage;
}

export function PlayerSearch({
  call,
  onBlocked,
  onOpen,
}: {
  call: Call;
  onBlocked: (status: number) => void;
  /** Open this player in the lookup below. */
  onOpen: (principal: string) => void;
}) {
  const uid = useId().replace(/:/g, "");
  const [text, setText] = useState("");
  const [rows, setRows] = useState<AdminPlayerRow[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const searched = useRef("");

  const run = useCallback(
    async (raw: string, after?: string) => {
      const q = raw.trim();
      if (q.length < 3) return;
      const mine = ++generation.current;
      searched.current = q;
      setBusy(true);
      setError("");
      const params = new URLSearchParams({ q });
      if (after) params.set("cursor", after);
      const reply = await call(`/api/admin/players?${params}`);
      if (mine !== generation.current) return;
      setBusy(false);
      const blocked = blockStatusOf(reply.status, reply.code);
      if (blocked !== null) {
        onBlocked(blocked);
        return;
      }
      const page = parsePage(reply);
      if (!page) {
        setError(readFailureText(reply, "The search could not be completed."));
        return;
      }
      setRows((old) => (after && old ? [...old, ...page.players] : page.players));
      setCursor(page.nextCursor);
    },
    [call, onBlocked],
  );

  useEffect(() => () => void (generation.current += 1), []);
  useEffect(() => {
    const q = text.trim();
    if (q.length < 3 || q === searched.current) return;
    const timer = setTimeout(() => void run(q), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, run]);

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(text);
  }

  const inputId = `${uid}-find`;
  const status = busy ? "Searching…" : rows ? (rows.length ? `${rows.length}${cursor ? "+" : ""} players found` : "No players found") : "";
  return (
    <section className="admin-panel store-create" aria-label="Find a player">
      <form className="store-form" noValidate onSubmit={submit}>
        <div className={formField}>
          <label htmlFor={inputId}>
            <span>Find a player</span>
          </label>
          <Input
            id={inputId}
            value={text}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${inputId}-hint`}
            onChange={(_, data) => {
              setText(data.value);
              setError("");
            }}
          />
          <small className="field-hint" id={`${inputId}-hint`}>
            The start of a Callsign (3 to 16 letters or digits), or a full player id to find a guest. Email addresses are not searched.
          </small>
          {error && (
            <span className="store-error" role="alert">
              {error}
            </span>
          )}
        </div>
        <div className={actions}>
          <Button type="submit" appearance="secondary" disabled={busy}>
            Search
          </Button>
        </div>
      </form>
      <p className="store-view-intro" role="status" aria-live="polite">
        {status}
      </p>
      {rows && rows.length > 0 && (
        <ul className="store-player-list" aria-label="Players found">
          {rows.map((row) => (
            <li key={row.principal}>
              <Button appearance="subtle" onClick={() => onOpen(row.principal)}>
                <b>{row.callsign ?? "No Callsign"}</b>
                {row.anonymous && <span className="status-badge store-status retired">Guest</span>} joined {whenLabel(row.createdAt)}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {cursor && (
        <div className={`${actions} mt-4`}>
          <Button appearance="secondary" disabled={busy} onClick={() => void run(searched.current, cursor)}>
            Show more
          </Button>
        </div>
      )}
    </section>
  );
}
