"use client";

import { Button, Field, Input } from "@fluentui/react-components";
import { useEffect, useRef, useState } from "react";
import { AppealCard } from "@/components/forum/AppealsTab";
import { CommentCard } from "@/components/forum/CommentCard";
import { PlayerSearch } from "@/components/PlayerSearch";
import { ActionDialog, Badge, Plain, perform, stamp, useNotice, type ForumCtx } from "@/components/forum/shared";
import { forumApi } from "@/lib/forum-source";
import { passEndsAt } from "@/lib/player-grants";
import type { ForumMember, ForumSanction } from "@/lib/request/forum";
import { actions } from "@/components/layout";

type Ask = { kind: "suspend" } | { kind: "ban" } | { kind: "lift"; sanction: ForumSanction } | null;

/** One member's forum record: standing, sanctions, last comments, appeals; suspend (until a date), ban and lift, each with a reason. */
function Member({ ctx, principal }: { ctx: ForumCtx; principal: string }) {
  const [loaded, setMember] = useState<ForumMember | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [ask, setAsk] = useState<Ask>(null);
  const [date, setDate] = useState("");
  const notice = useNotice();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const url = `${forumApi}/members/${encodeURIComponent(principal)}`;
  const load = () => setTick((t) => t + 1);

  useEffect(() => {
    let live = true;
    (async () => {
      const done = await perform<ForumMember>(ctx, url, "GET", undefined, "The member could not be loaded.");
      if (!live) return;
      if (done.ok) {
        setMember(done.body);
        setError("");
      } else setError(done.message);
    })();
    return () => {
      live = false;
    };
  }, [ctx, url, tick]);
  const member = loaded;
  const arrived = member?.principal;
  useEffect(() => {
    if (arrived) headingRef.current?.focus();
  }, [arrived]);

  if (error)
    return (
      <div className="admin-message error" role="alert">
        {error}{" "}
        <Button size="small" onClick={load}>
          Try again
        </Button>
      </div>
    );
  if (!member) return <p role="status">Loading the member…</p>;

  const endsAt = passEndsAt(date);
  const dateProblem = () =>
    !endsAt ? "Pick the last day of the suspension." : Date.parse(endsAt) <= Date.now() ? "The last day must be in the future." : "";
  const finish = (text: string) => {
    setAsk(null);
    notice.show("success", text);
    load();
  };
  const sanctionBody = (s: ForumSanction) => (
    <li className="forum-card" key={s.id}>
      <p className="forum-card-head">
        <b>{s.kind}</b> <Badge>{s.status}</Badge> · from {stamp(s.startsAt)} {s.endsAt ? `to ${stamp(s.endsAt)}` : "with no end date"}
      </p>
      <p className="forum-meta">Issued by {s.issuedBy}. The member read:</p>
      <Plain text={s.reason} />
      {s.liftedAt && (
        <p className="forum-meta">
          Lifted {stamp(s.liftedAt)} by {s.liftedBy ?? "unknown"}: {s.liftReason ?? ""}
        </p>
      )}
      {s.status === "active" && (
        <div className={actions}>
          <Button onClick={() => setAsk({ kind: "lift", sanction: s })}>Lift this {s.kind}</Button>
        </div>
      )}
    </li>
  );

  return (
    <div>
      <div className="admin-panel-header">
        <div>
          <h2 tabIndex={-1} ref={headingRef}>
            {member.callsign ?? "No Callsign"}
          </h2>
          <p>
            <code className="store-id">{member.principal}</code>
          </p>
        </div>
      </div>
      {notice.node}
      <dl className="store-facts">
        <div>
          <dt>Standing</dt>
          <dd>{member.standing.status}</dd>
        </div>
      </dl>
      <div className={actions}>
        <Button appearance="primary" disabled={member.standing.status !== "ok"} onClick={() => setAsk({ kind: "suspend" })}>
          Suspend
        </Button>
        <Button disabled={member.standing.status === "banned"} onClick={() => setAsk({ kind: "ban" })}>
          Ban
        </Button>
      </div>
      <h3>Sanctions</h3>
      <ul className="forum-list">{member.sanctions.map(sanctionBody)}</ul>
      {member.sanctions.length === 0 && <p>None.</p>}
      <h3>Last comments</h3>
      <ul className="forum-list">
        {member.recentComments.map((comment) => (
          <CommentCard
            key={comment.id}
            ctx={ctx}
            comment={comment}
            onMessage={notice.show}
            onChanged={(next) => setMember((m) => m && { ...m, recentComments: m.recentComments.map((c) => (c.id === next.id ? next : c)) })}
          />
        ))}
      </ul>
      {member.recentComments.length === 0 && <p>None.</p>}
      <h3>Appeals</h3>
      <ul className="forum-list">
        {member.appeals.map((appeal) => (
          <AppealCard key={appeal.id} appeal={appeal} />
        ))}
      </ul>
      {member.appeals.length === 0 && <p>None. Open appeals are decided in the Appeals tab.</p>}

      {ask?.kind === "suspend" && (
        <ActionDialog
          title={`Suspend ${member.callsign ?? "this member"}?`}
          intro={<p>They cannot comment, like or report until the end date. Existing comments stay.</p>}
          confirmLabel="Suspend member"
          danger
          problem={dateProblem}
          fields={
            <Field label="Last day of the suspension (ends 23:59:59 UTC that day)">
              <Input type="date" value={date} onChange={(_, data) => setDate(data.value)} />
            </Field>
          }
          onClose={() => setAsk(null)}
          onSubmit={async (reason) => {
            const done = await perform(ctx, `${url}/suspend`, "POST", { endsAt, reason }, "The suspension could not be made.");
            if (!done.ok) return done.message;
            finish("Member suspended.");
            return "";
          }}
        />
      )}
      {ask?.kind === "ban" && (
        <ActionDialog
          title={`Ban ${member.callsign ?? "this member"}?`}
          intro={<p>The ban has no end date and stays until it is lifted or an appeal is accepted.</p>}
          confirmLabel="Ban member"
          danger
          onClose={() => setAsk(null)}
          onSubmit={async (reason) => {
            const done = await perform(ctx, `${url}/ban`, "POST", { reason }, "The ban could not be made.");
            if (!done.ok) return done.message;
            finish("Member banned.");
            return "";
          }}
        />
      )}
      {ask?.kind === "lift" && (
        <ActionDialog
          title={`Lift this ${ask.sanction.kind}?`}
          confirmLabel="Lift sanction"
          onClose={() => setAsk(null)}
          onSubmit={async (reason) => {
            const done = await perform(ctx, `${forumApi}/sanctions/${ask.sanction.id}/lift`, "POST", { reason }, "The sanction could not be lifted.");
            if (!done.ok) return done.message;
            finish("Sanction lifted.");
            return "";
          }}
        />
      )}
    </div>
  );
}

export function MembersTab({ ctx }: { ctx: ForumCtx }) {
  const [principal, setPrincipal] = useState<string | null>(null);
  return (
    <section className="admin-panel" aria-labelledby="forum-members">
      <div className="admin-panel-header">
        <div>
          <h2 id="forum-members">Members</h2>
          <p>Find a member by Callsign or player id, then read their forum record and sanction them.</p>
        </div>
      </div>
      <PlayerSearch call={ctx.call} onBlocked={ctx.onBlocked} onOpen={setPrincipal} />
      {principal && <Member key={principal} ctx={ctx} principal={principal} />}
    </section>
  );
}
