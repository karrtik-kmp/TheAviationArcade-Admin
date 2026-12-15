"use client";

import { Button } from "@fluentui/react-components";
import { useState } from "react";
import type { ForumComment } from "@/lib/request/forum";
import { forumApi } from "@/lib/forum-source";
import { ActionDialog, Badge, Plain, perform, stamp, who, type ForumCtx } from "@/components/forum/shared";
import { actions } from "@/components/layout";

/**
 * One comment in any state, as plain text, with the actions its state allows (approve a waiting one; remove a waiting or
 * visible one; restore a removed one). Each answer replaces the comment, so the card always shows what the backend holds.
 */
export function CommentCard({
  ctx,
  comment,
  onChanged,
  onMessage,
}: {
  ctx: ForumCtx;
  comment: ForumComment;
  onChanged: (next: ForumComment) => void;
  onMessage: (kind: "error" | "success", text: string) => void;
}) {
  const [ask, setAsk] = useState<"remove" | "restore" | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `${forumApi}/comments/${comment.id}`;

  async function approve() {
    if (busy) return;
    setBusy(true);
    const done = await perform<ForumComment>(ctx, `${base}/approve`, "POST", undefined, "The comment could not be approved.");
    setBusy(false);
    if (!done.ok) return onMessage("error", done.message);
    onChanged(done.body);
    ctx.refreshSummary();
    onMessage("success", "Comment approved. It is now in the public thread.");
  }

  return (
    <li className="forum-card">
      <p className="forum-card-head">
        <Badge>{comment.state}</Badge> <b>{who(comment.author)}</b> · {stamp(comment.createdAt)} · {comment.likeCount} likes
      </p>
      {comment.state === "deleted" ? <p className="forum-text forum-empty">The author deleted this comment.</p> : <Plain text={comment.body} />}
      {comment.removedAt && (
        <div className="forum-removal">
          <p>
            Removed {stamp(comment.removedAt)} by <code className="store-id">{comment.removedBy ?? "unknown"}</code>. The member read:
          </p>
          <Plain text={comment.removalReason ?? ""} empty="No reason recorded." />
        </div>
      )}
      <div className={actions}>
        {comment.state === "pending" && (
          <Button appearance="primary" disabled={busy} onClick={() => void approve()}>
            Approve
          </Button>
        )}
        {(comment.state === "pending" || comment.state === "visible") && (
          <Button disabled={busy} onClick={() => setAsk("remove")}>
            {comment.state === "pending" ? "Reject" : "Remove"}
          </Button>
        )}
        {comment.state === "removed" && (
          <Button disabled={busy} onClick={() => setAsk("restore")}>
            Restore
          </Button>
        )}
      </div>
      {ask && (
        <ActionDialog
          title={ask === "remove" ? "Remove this comment?" : "Restore this comment?"}
          intro={
            <>
              <p>
                {ask === "remove"
                  ? "The comment leaves the thread. If it was shown before, a placeholder stays. The author can appeal."
                  : "The comment returns to the thread."}
              </p>
              <blockquote className="forum-quote">
                <Plain text={comment.body} />
              </blockquote>
            </>
          }
          confirmLabel={ask === "remove" ? "Remove comment" : "Restore comment"}
          danger={ask === "remove"}
          onClose={() => setAsk(null)}
          onSubmit={async (reason) => {
            const done = await perform<ForumComment>(ctx, `${base}/${ask}`, "POST", { reason }, "The comment could not be changed.");
            if (!done.ok) return done.message;
            onChanged(done.body);
            ctx.refreshSummary();
            setAsk(null);
            onMessage("success", ask === "remove" ? "Comment removed." : "Comment restored.");
            return "";
          }}
        />
      )}
    </li>
  );
}
