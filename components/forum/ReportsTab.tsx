"use client";

import { Button, Field, Select } from "@fluentui/react-components";
import { useState } from "react";
import { ActionDialog, Badge, ListFooter, Plain, perform, stamp, useNotice, usePaged, who, type ForumCtx } from "@/components/forum/shared";
import { forumQuery, forumReportStatuses, reportReasonText } from "@/lib/forum-desk";
import { forumApi } from "@/lib/forum-source";
import type { ForumReport, ForumReportGroup } from "@/lib/request/forum";
import { actions, panelHeader } from "@/components/layout";

/** One row per reported comment. Dismiss the reports, or remove the comment; each takes a reason. */
function Reports({ ctx, commentId }: { ctx: ForumCtx; commentId: number }) {
  const [reports, setReports] = useState<ForumReport[] | null>(null);
  const [error, setError] = useState("");
  async function load() {
    const done = await perform<{ items: ForumReport[] }>(ctx, `${forumApi}/comments/${commentId}/reports`, "GET", undefined, "The reports could not be loaded.");
    if (done.ok) setReports(done.body.items);
    else setError(done.message);
  }
  if (!reports && !error)
    return (
      <Button size="small" onClick={() => void load()}>
        Show the individual reports
      </Button>
    );
  return (
    <div>
      {error && (
        <div className="admin-message error" role="alert">
          {error}
        </div>
      )}
      <ul className="forum-list">
        {reports?.map((r) => (
          <li key={r.id} className="forum-removal">
            <p>
              <b>{reportReasonText(r.reason)}</b> <Badge>{r.status}</Badge> · {r.reporter ? who(r.reporter) : "A member who deleted their account"} ·{" "}
              {stamp(r.createdAt)}
            </p>
            {r.note && <Plain text={r.note} />}
            {r.decidedAt && (
              <p className="forum-meta">
                Decided {stamp(r.decidedAt)} by {r.decidedBy ?? "unknown"}
                {r.decisionReason ? `: ${r.decisionReason}` : ""}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ReportsTab({ ctx }: { ctx: ForumCtx }) {
  const notice = useNotice();
  const [status, setStatus] = useState("open");
  const list = usePaged<ForumReportGroup>(ctx, "items", (cursor) => `${forumApi}/reports${forumQuery({ status, cursor })}`);
  const [ask, setAsk] = useState<{ kind: "dismiss" | "remove"; group: ForumReportGroup } | null>(null);

  return (
    <section className="admin-panel" aria-labelledby="forum-reports">
      <div className={panelHeader}>
        <div>
          <h2 id="forum-reports">Reports</h2>
          <p>One row per reported comment, with the reasons members gave. Report reasons are provisional wording until Josh confirms them.</p>
        </div>
        <Button onClick={list.reload}>Reload</Button>
      </div>
      <Field label="Show">
        <Select value={status} onChange={(_, data) => setStatus(data.value)}>
          {forumReportStatuses.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
      </Field>
      {notice.node}
      <ul className="forum-list">
        {list.rows.map((group) => (
          <li className="forum-card" key={group.comment.id}>
            <p className="forum-card-head">
              <b>{group.reportCount}</b> {group.reportCount === 1 ? "report" : "reports"}: {group.reasons.map((r) => `${reportReasonText(r.reason)} ×${r.count}`).join(", ")}
            </p>
            <p className="forum-meta">
              <Badge>{group.comment.state}</Badge> comment by {who(group.comment.author)} on “{group.comment.topic.title}” · first reported{" "}
              {stamp(group.firstReportedAt)}
            </p>
            <Plain text={group.comment.body} empty="No text." />
            <Reports ctx={ctx} commentId={group.comment.id} />
            {group.status === "open" && (
              <div className={actions}>
                <Button onClick={() => setAsk({ kind: "dismiss", group })}>Dismiss reports</Button>
                {(group.comment.state === "visible" || group.comment.state === "pending") && (
                  <Button onClick={() => setAsk({ kind: "remove", group })}>Remove comment</Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <ListFooter list={list} empty="No reports with this status." />
      {ask && (
        <ActionDialog
          title={ask.kind === "dismiss" ? "Dismiss these reports?" : "Remove the reported comment?"}
          intro={
            <>
              <p>
                {ask.kind === "dismiss"
                  ? "Every open report of this comment is closed. The comment stays."
                  : "The comment leaves the thread and its open reports are closed. The author can appeal."}
              </p>
              <blockquote className="forum-quote">
                <Plain text={ask.group.comment.body} />
              </blockquote>
            </>
          }
          confirmLabel={ask.kind === "dismiss" ? "Dismiss reports" : "Remove comment"}
          danger={ask.kind === "remove"}
          onClose={() => setAsk(null)}
          onSubmit={async (reason) => {
            const done = await perform(
              ctx,
              `${forumApi}/comments/${ask.group.comment.id}/${ask.kind === "dismiss" ? "reports/dismiss" : "remove"}`,
              "POST",
              { reason },
              "That could not be done.",
            );
            if (!done.ok) return done.message;
            setAsk(null);
            list.reload();
            ctx.refreshSummary();
            notice.show("success", ask.kind === "dismiss" ? "Reports dismissed." : "Comment removed.");
            return "";
          }}
        />
      )}
    </section>
  );
}
