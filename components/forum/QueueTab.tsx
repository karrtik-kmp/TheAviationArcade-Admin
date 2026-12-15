"use client";

import { Button } from "@fluentui/react-components";
import { useState } from "react";
import { ActionDialog, ListFooter, Plain, perform, stamp, useNotice, usePaged, who, type ForumCtx } from "@/components/forum/shared";
import { forumQuery } from "@/lib/forum-desk";
import { forumApi } from "@/lib/forum-source";
import type { ForumQueueRow } from "@/lib/request/forum";
import { actions, panelHeader } from "@/components/layout";

/** Members' first comments, oldest first. Approve publishes; Reject removes with a reason the member reads. */
export function QueueTab({ ctx }: { ctx: ForumCtx }) {
  const notice = useNotice();
  const list = usePaged<ForumQueueRow>(ctx, "items", (cursor) => `${forumApi}/queue/comments${forumQuery({ cursor })}`);
  const [reject, setReject] = useState<ForumQueueRow | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const gone = (id: number) => {
    list.setRows((rows) => rows.filter((row) => row.id !== id));
    ctx.refreshSummary();
  };

  async function approve(row: ForumQueueRow) {
    if (busy !== null) return;
    setBusy(row.id);
    const done = await perform(ctx, `${forumApi}/comments/${row.id}/approve`, "POST", undefined, "The comment could not be approved.");
    setBusy(null);
    if (!done.ok) {
      notice.show("error", done.message);
      // Another admin may have decided it first: the row would be stale.
      if (done.code === "FORUM_STATE_CONFLICT") gone(row.id);
      return;
    }
    gone(row.id);
    notice.show("success", `Approved the comment by ${who(row.author)}.`);
  }

  return (
    <section className="admin-panel" aria-labelledby="forum-queue">
      <div className={panelHeader}>
        <div>
          <h2 id="forum-queue">Approval queue</h2>
          <p>A member&apos;s first comment waits here until an admin approves it. Oldest first.</p>
        </div>
        <Button onClick={list.reload}>Reload</Button>
      </div>
      {notice.node}
      <ul className="forum-list">
        {list.rows.map((row) => (
          <li className="forum-card" key={row.id}>
            <p className="forum-card-head">
              <b>{who(row.author)}</b> on “{row.topic.title}” ({row.topic.category.name}) · {stamp(row.createdAt)}
            </p>
            <p className="forum-meta">
              {row.memberHistory.approvedComments} approved, {row.memberHistory.removedComments} removed before
              {row.memberHistory.activeSanction ? ` · ${row.memberHistory.activeSanction.kind} in force` : ""}
            </p>
            <Plain text={row.body} />
            <div className={actions}>
              <Button appearance="primary" disabled={busy !== null} onClick={() => void approve(row)}>
                Approve
              </Button>
              <Button disabled={busy !== null} onClick={() => setReject(row)}>
                Reject
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ListFooter list={list} empty="Nothing is waiting." />
      {reject && (
        <ActionDialog
          title="Reject this comment?"
          intro={
            <>
              <p>It is never shown. The member can appeal.</p>
              <blockquote className="forum-quote">
                <Plain text={reject.body} />
              </blockquote>
            </>
          }
          confirmLabel="Reject comment"
          danger
          onClose={() => setReject(null)}
          onSubmit={async (reason) => {
            const done = await perform(ctx, `${forumApi}/comments/${reject.id}/remove`, "POST", { reason }, "The comment could not be rejected.");
            if (!done.ok) return done.message;
            gone(reject.id);
            setReject(null);
            notice.show("success", "Comment rejected.");
            return "";
          }}
        />
      )}
    </section>
  );
}
