"use client";

import { Button, Field, Select } from "@fluentui/react-components";
import { useState } from "react";
import { ListFooter, Plain, stamp, usePaged, type ForumCtx } from "@/components/forum/shared";
import { forumActionKinds, forumActionText, forumQuery } from "@/lib/forum-desk";
import { forumApi } from "@/lib/forum-source";
import type { ForumAction } from "@/lib/request/forum";
import { panelHeader } from "@/components/layout";

/** The member-facing action log, newest first. Ids and counts only: the backend never puts comment text in it. */
export function ActionsTab({ ctx }: { ctx: ForumCtx }) {
  const [kind, setKind] = useState("");
  const list = usePaged<ForumAction>(ctx, "items", (cursor) => `${forumApi}/actions${forumQuery({ kind, cursor })}`);
  const refs = (a: ForumAction) =>
    ([["member", a.memberId], ["comment", a.commentId], ["topic", a.topicId], ["sanction", a.sanctionId], ["appeal", a.appealId], ["report", a.reportId]] as const)
      .filter(([, value]) => value !== null)
      .map(([name, value]) => `${name} ${value}`)
      .join(" · ");
  return (
    <section className="admin-panel" aria-labelledby="forum-actions">
      <div className={panelHeader}>
        <div>
          <h2 id="forum-actions">Action log</h2>
          <p>Every moderation action, newest first.</p>
        </div>
        <Button onClick={list.reload}>Reload</Button>
      </div>
      <Field label="Show">
        <Select value={kind} onChange={(_, data) => setKind(data.value)}>
          <option value="">All actions</option>
          {forumActionKinds.map((k) => (
            <option key={k} value={k}>
              {forumActionText(k)}
            </option>
          ))}
        </Select>
      </Field>
      <ol className="forum-list">
        {list.rows.map((a) => (
          <li className="forum-card" key={a.id}>
            <p className="forum-card-head">
              <b>{forumActionText(a.kind)}</b> · {stamp(a.createdAt)} · by <code className="store-id">{a.actor}</code>
            </p>
            <p className="forum-meta store-id">{refs(a)}</p>
            {a.reason && <Plain text={a.reason} />}
            {Object.keys(a.detail).length > 0 && <p className="forum-meta store-id">{JSON.stringify(a.detail)}</p>}
          </li>
        ))}
      </ol>
      <ListFooter list={list} empty="No actions yet." />
    </section>
  );
}
