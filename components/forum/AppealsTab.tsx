"use client";

import { Button, Field, Select } from "@fluentui/react-components";
import { useState } from "react";
import { ActionDialog, Badge, ListFooter, Plain, perform, stamp, useNotice, usePaged, who, type ForumCtx } from "@/components/forum/shared";
import { forumAppealStatuses, forumQuery } from "@/lib/forum-desk";
import { forumApi } from "@/lib/forum-source";
import type { ForumAppeal } from "@/lib/request/forum";
import { actions, panelHeader } from "@/components/layout";

/** What an appeal is about: the sanction, or the removed comment with the reason the member was given. */
export function AppealTarget({ appeal }: { appeal: ForumAppeal }) {
  return appeal.sanction ? (
    <p className="forum-meta">
      Appeals a {appeal.sanction.kind}
      {appeal.sanction.endsAt ? ` until ${stamp(appeal.sanction.endsAt)}` : ""} ({appeal.sanction.status}). The member read: {appeal.sanction.reason}
    </p>
  ) : appeal.comment ? (
    <div className="forum-removal">
      <p className="forum-meta">Appeals the removal of this comment. The member read: {appeal.comment.removalReason ?? "no reason recorded"}</p>
      <Plain text={appeal.comment.body} empty="No text." />
    </div>
  ) : null;
}

export function AppealCard({ appeal, onDecide }: { appeal: ForumAppeal; onDecide?: (decision: "accept" | "reject") => void }) {
  return (
    <li className="forum-card">
      <p className="forum-card-head">
        <b>{who(appeal.member)}</b> <Badge>{appeal.status}</Badge> · {stamp(appeal.createdAt)}
      </p>
      <AppealTarget appeal={appeal} />
      <Plain text={appeal.body} empty={appeal.erasedAt ? "The member deleted their account, so the appeal text was erased." : "No text."} />
      {appeal.decidedAt && (
        <p className="forum-meta">
          {appeal.status} {stamp(appeal.decidedAt)} by {appeal.decidedBy ?? "unknown"}
          {appeal.decisionReason ? `: ${appeal.decisionReason}` : ""}
        </p>
      )}
      {onDecide && appeal.status === "open" && (
        <div className={actions}>
          <Button appearance="primary" onClick={() => onDecide("accept")}>
            Accept
          </Button>
          <Button onClick={() => onDecide("reject")}>Reject</Button>
        </div>
      )}
    </li>
  );
}

export function AppealsTab({ ctx }: { ctx: ForumCtx }) {
  const notice = useNotice();
  const [status, setStatus] = useState("open");
  const list = usePaged<ForumAppeal>(ctx, "items", (cursor) => `${forumApi}/appeals${forumQuery({ status, cursor })}`);
  const [ask, setAsk] = useState<{ decision: "accept" | "reject"; appeal: ForumAppeal } | null>(null);

  return (
    <section className="admin-panel" aria-labelledby="forum-appeals">
      <div className={panelHeader}>
        <div>
          <h2 id="forum-appeals">Appeals</h2>
          <p>A member may appeal a sanction or a removed comment once. Accepting lifts the sanction or restores the comment; a rejection is final.</p>
        </div>
        <Button onClick={list.reload}>Reload</Button>
      </div>
      <Field label="Show">
        <Select value={status} onChange={(_, data) => setStatus(data.value)}>
          {forumAppealStatuses.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
      </Field>
      {notice.node}
      <ul className="forum-list">
        {list.rows.map((appeal) => (
          <AppealCard key={appeal.id} appeal={appeal} onDecide={(decision) => setAsk({ decision, appeal })} />
        ))}
      </ul>
      <ListFooter list={list} empty="No appeals with this status." />
      {ask && (
        <ActionDialog
          title={ask.decision === "accept" ? "Accept this appeal?" : "Reject this appeal? It is final."}
          intro={<Plain text={ask.appeal.body} empty="No text." />}
          confirmLabel={ask.decision === "accept" ? "Accept appeal" : "Reject appeal"}
          danger={ask.decision === "reject"}
          onClose={() => setAsk(null)}
          onSubmit={async (reason) => {
            const done = await perform<ForumAppeal>(
              ctx,
              `${forumApi}/appeals/${ask.appeal.id}/decide`,
              "POST",
              { decision: ask.decision, reason },
              "The appeal could not be decided.",
            );
            if (!done.ok) return done.message;
            setAsk(null);
            list.reload();
            ctx.refreshSummary();
            notice.show("success", ask.decision === "accept" ? "Appeal accepted." : "Appeal rejected.");
            return "";
          }}
        />
      )}
    </section>
  );
}
