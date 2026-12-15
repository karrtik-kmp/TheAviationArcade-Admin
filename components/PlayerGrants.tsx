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
  Input,
  Select,
  Textarea,
} from "@fluentui/react-components";
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ranks } from "@/lib/catalog";
import { grantFailureText, grantReasonMax, passEndsAt, reasonLength, reasonProblem } from "@/lib/player-grants";
import { blockStatusOf } from "@/lib/store-form";
import { whenLabel, type Reply } from "@/lib/store-view";
import { actions, panelHeader } from "@/components/layout";

/**
 * Staff grants for one looked-up player (Backend API 0.43.0): a rank (credits Status Points) or a First Class
 * Pass end date. Grants are final; each goes through a confirm step and one request at a time, never resent.
 */

type Call = (path: string, method?: string, json?: unknown) => Promise<Reply>;
type Kind = "rank" | "pass";
type Ask = { kind: Kind; what: string; reason: string; body: Record<string, string> };
type Problem = { kind: Kind; field: "reason" | "date" | "rank" | null; text: string };

const grantable = ranks.filter((r) => r.id !== "trainee");

const num = (value: unknown) => (typeof value === "number" ? value.toLocaleString() : "?");
const rankName = (id: unknown) => ranks.find((r) => r.id === id)?.name ?? String(id);

function resultText(kind: Kind, body: Record<string, unknown>): string {
  const id = `Grant #${String(body.grantId)}`;
  const at = typeof body.createdAt === "string" ? ` at ${whenLabel(body.createdAt)}` : "";
  if (kind === "rank") {
    return (
      `${id}: ${rankName(body.fromRank)} to ${rankName(body.toRank)}. ${num(body.statusPointsGranted)} Status Points credited, ` +
      `new total ${num(body.statusPoints)}${at}. Recorded in Activity.`
    );
  }
  const until = typeof body.firstClassUntil === "string" ? whenLabel(body.firstClassUntil) : "?";
  const before = typeof body.previousUntil === "string" ? `Previous end: ${whenLabel(body.previousUntil)}.` : "No Pass was held before.";
  return `${id}: First Class Pass until ${until}. ${before} Written${at}. Recorded in Activity.`;
}

export function PlayerGrants({
  call,
  onBlocked,
  principal,
  onGranted,
  onBusy,
}: {
  call: Call;
  onBlocked: (status: number) => void;
  /** The principal returned by the lookup, never the raw input. */
  principal: string;
  /** Re-reads the player's entitlements after a grant was written. */
  onGranted: () => void;
  /** Tells the lookup form a grant is in flight, so a lookup can't replace the player under it. */
  onBusy: (busy: boolean) => void;
}) {
  const uid = useId().replace(/:/g, "");
  const [rank, setRank] = useState(grantable[0].id as string);
  const [rankReason, setRankReason] = useState("");
  const [date, setDate] = useState("");
  const [passReason, setPassReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [done, setDone] = useState("");
  const generation = useRef(0);
  const inFlight = useRef(false);
  const rankRef = useRef<HTMLSelectElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const problemRef = useRef<HTMLDivElement>(null);
  const rankOpener = useRef<HTMLButtonElement>(null);
  const passOpener = useRef<HTMLButtonElement>(null);
  const rankReasonRef = useRef<HTMLTextAreaElement>(null);
  const passReasonRef = useRef<HTMLTextAreaElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    onBusy(busy);
  }, [busy, onBusy]);
  useEffect(() => () => onBusy(false), [onBusy]);

  // A newer lookup (another player) or leaving the view drops any answer still in flight.
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [principal],
  );

  function focusSoon(ref: { current: { focus(): void } | null }) {
    requestAnimationFrame(() => ref.current?.focus());
  }

  function open(event: FormEvent, kind: Kind) {
    event.preventDefault();
    if (busy) return;
    setDone("");
    const reason = (kind === "rank" ? rankReason : passReason).trim();
    const bad = reasonProblem(reason);
    if (bad) {
      setProblem({ kind, field: "reason", text: bad });
      focusSoon(kind === "rank" ? rankReasonRef : passReasonRef);
      return;
    }
    if (kind === "rank") {
      setProblem(null);
      setAsk({ kind, what: `Rank ${rankName(rank)}`, reason, body: { rank, reason } });
      return;
    }
    const endsAt = passEndsAt(date);
    if (!endsAt) {
      setProblem({ kind, field: "date", text: "Pick the last day of the Pass." });
      focusSoon(dateRef);
      return;
    }
    setProblem(null);
    setAsk({ kind, what: `First Class Pass until the end of ${date} (23:59:59 UTC)`, reason, body: { endsAt, reason } });
  }

  function cancel() {
    const kind = ask?.kind;
    setAsk(null);
    focusSoon(kind === "pass" ? passOpener : rankOpener);
  }

  async function confirm() {
    if (!ask || busy || inFlight.current) return;
    inFlight.current = true;
    const { kind, body } = ask;
    setAsk(null);
    setBusy(true);
    const mine = generation.current;
    const reply = await call(`/api/admin/players/${encodeURIComponent(principal)}/grants/${kind}`, "POST", body);
    inFlight.current = false;
    if (mine !== generation.current) return;
    setBusy(false);
    const blocked = blockStatusOf(reply.status, reply.code);
    if (blocked !== null) {
      onBlocked(blocked);
      return;
    }
    if (reply.status === 200 && reply.body.grantId !== undefined) {
      setProblem(null);
      setDone(resultText(kind, reply.body));
      if (kind === "rank") setRankReason("");
      else setPassReason("");
      requestAnimationFrame(() => doneRef.current?.focus());
      onGranted();
      return;
    }
    const code = reply.code.toLowerCase();
    const field = code.startsWith("reason_")
      ? "reason"
      : code.startsWith("end_date_") || code === "pass_not_extended"
        ? "date"
        : code === "rank_not_higher"
          ? "rank"
          : null;
    setDone("");
    setProblem({ kind, field, text: grantFailureText(reply, "The grant could not be written. Nothing was recorded unless it shows in Activity.") });
    const target = field === "reason" ? (kind === "rank" ? rankReasonRef : passReasonRef) : field === "date" ? dateRef : field === "rank" ? rankRef : problemRef;
    focusSoon(target);
  }

  const err = (kind: Kind, field: Problem["field"]) =>
    problem && problem.kind === kind && problem.field === field ? problem.text : "";
  const formAlert = (kind: Kind) =>
    problem && problem.kind === kind && problem.field === null ? (
      <div ref={problemRef} tabIndex={-1} role="alert" className="store-error">
        {problem.text}
      </div>
    ) : null;
  const fieldState = (kind: Kind, field: "reason" | "date" | "rank") =>
    err(kind, field) ? { validationState: "error" as const, validationMessage: err(kind, field) } : {};
  const count = (text: string) => {
    const n = reasonLength(text);
    return (
      <small className="field-hint" aria-live="off">
        {n} / {grantReasonMax} characters{n > grantReasonMax ? " (too long)" : ""}
      </small>
    );
  };

  return (
    <section className="admin-panel store-create" aria-labelledby={`${uid}-title`}>
      <div className={panelHeader}>
        <div>
          <h2 id={`${uid}-title`}>Grant to this player</h2>
          <p>
            Grants are final and recorded with your account; there is no undo. A rank grant credits Status Points up to that
            rank&apos;s threshold. A Pass end date is absolute and must be later than any Pass the player holds. A Pass can&apos;t be
            granted to a guest.
          </p>
        </div>
      </div>

      {done && (
        <div ref={doneRef} tabIndex={-1} role="status" className="admin-message success">
          {done}
        </div>
      )}

      <form className="store-form" noValidate aria-label="Grant a rank" onSubmit={(e) => open(e, "rank")}>
        <fieldset className="admin-fieldset" disabled={busy}>
          <legend>Grant a rank</legend>
          <Field label="Rank" {...fieldState("rank", "rank")}>
            <Select ref={rankRef} value={rank} onChange={(_, data) => setRank(data.value)}>
              {grantable.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.statusPoints.toLocaleString()} Status Points)
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Reason (required)" {...fieldState("rank", "reason")} hint={count(rankReason)}>
            <Textarea ref={rankReasonRef} value={rankReason} rows={3} onChange={(_, data) => setRankReason(data.value)} />
          </Field>
          {formAlert("rank")}
          <div className={`${actions} mt-4`}>
            <Button ref={rankOpener} type="submit" appearance="primary">
              Review rank grant
            </Button>
          </div>
        </fieldset>
      </form>

      <form className="store-form" noValidate aria-label="Grant a First Class Pass" onSubmit={(e) => open(e, "pass")}>
        <fieldset className="admin-fieldset" disabled={busy}>
          <legend>Grant a First Class Pass until</legend>
          <Field
            label="Last day of the Pass (ends 23:59:59 UTC that day)"
            {...fieldState("pass", "date")}
            hint="A date later than any Pass the player holds."
          >
            <Input ref={dateRef} type="date" value={date} onChange={(_, data) => setDate(data.value)} />
          </Field>
          <Field label="Reason (required)" {...fieldState("pass", "reason")} hint={count(passReason)}>
            <Textarea ref={passReasonRef} value={passReason} rows={3} onChange={(_, data) => setPassReason(data.value)} />
          </Field>
          {formAlert("pass")}
          <div className={`${actions} mt-4`}>
            <Button ref={passOpener} type="submit" appearance="primary">
              Review Pass grant
            </Button>
          </div>
        </fieldset>
      </form>
      {busy && <p role="status">Writing the grant…</p>}

      <Dialog open={ask !== null} modalType="alert" onOpenChange={(_, data) => (!data.open ? cancel() : undefined)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Grant this? It cannot be undone.</DialogTitle>
            <DialogContent>
              <dl className="store-facts">
                <div>
                  <dt>Player</dt>
                  <dd className="store-id">{principal}</dd>
                </div>
                <div>
                  <dt>Grant</dt>
                  <dd>{ask?.what}</dd>
                </div>
                <div>
                  <dt>Reason</dt>
                  <dd>{ask?.reason}</dd>
                </div>
              </dl>
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={() => void confirm()}>
                Grant
              </Button>
              <Button onClick={cancel}>Cancel</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </section>
  );
}
