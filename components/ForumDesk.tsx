"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ActionsTab } from "@/components/forum/ActionsTab";
import { AppealsTab } from "@/components/forum/AppealsTab";
import { MembersTab } from "@/components/forum/MembersTab";
import { QueueTab } from "@/components/forum/QueueTab";
import { ReportsTab } from "@/components/forum/ReportsTab";
import { TopicsTab } from "@/components/forum/TopicsTab";
import type { ForumCtx } from "@/components/forum/shared";
import { createForumCall, forumApi, forumBlocked } from "@/lib/forum-source";
import type { ForumSummary } from "@/lib/request/forum";
import { deskStack, pageHeader } from "@/components/layout";

/**
 * The Forum desk (AD-COM-01, API 0.53.0), admins only. The Backend holds the rules; this desk shows what members wrote as
 * plain text and sends each action once, with the reason the member will read. Six tabs: Topics, Approval queue, Reports,
 * Members, Appeals and the Action log (its own tab: it is read-only history across all of them). The counts on the
 * Approval queue, Reports and Appeals tabs come from `/summary`. There is no switch for member participation: that is the
 * owner's setting on the server (FORUM_PARTICIPATION); the desk only says what it is.
 */

type Tab = "topics" | "queue" | "reports" | "members" | "appeals" | "actions";

export function ForumDesk({ sessionKey, onBlocked }: { sessionKey: string; onBlocked: (status: number) => void }) {
  const call = useMemo(() => createForumCall(sessionKey), [sessionKey]);
  const [tab, setTab] = useState<Tab>("topics");
  const [summary, setSummary] = useState<ForumSummary | null>(null);
  const [open, setOpen] = useState<boolean | null>(null);
  const [tick, setTick] = useState(0);
  const refreshSummary = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let live = true;
    (async () => {
      const reply = await call(`${forumApi}/summary`);
      if (!live) return;
      const blocked = forumBlocked(reply);
      if (blocked !== null) return onBlocked(blocked);
      const b = reply.body;
      if (reply.status === 200 && typeof b.pendingComments === "number" && typeof b.openReports === "number" && typeof b.openAppeals === "number")
        setSummary({ pendingComments: b.pendingComments, openReports: b.openReports, openAppeals: b.openAppeals });
    })();
    return () => {
      live = false;
    };
  }, [call, onBlocked, tick]);

  useEffect(() => {
    let live = true;
    void call(`${forumApi}/participation`).then((reply) => {
      if (live && reply.status === 200 && typeof reply.body.participationOpen === "boolean") setOpen(reply.body.participationOpen);
    });
    return () => {
      live = false;
    };
  }, [call]);

  const ctx: ForumCtx = useMemo(() => ({ call, onBlocked, refreshSummary }), [call, onBlocked, refreshSummary]);
  const count = (n: number | undefined) => (n === undefined ? "" : ` (${n})`);
  const tabs: [Tab, string][] = [
    ["topics", "Topics"],
    ["queue", `Approval queue${count(summary?.pendingComments)}`],
    ["reports", `Reports${count(summary?.openReports)}`],
    ["members", "Members"],
    ["appeals", `Appeals${count(summary?.openAppeals)}`],
    ["actions", "Action log"],
  ];

  return (
    <div className={`${deskStack} forum-desk`}>
      <div className={pageHeader}>
        <div>
          <p className="eyebrow">WEBSITE</p>
          <h1>Forum</h1>
        </div>
      </div>
      <p className="store-view-intro empty:absolute" role="status">
        {open === null
          ? ""
          : open
            ? "Member participation is on."
            : "Member participation is off. Admins can set up topics and work the queue first."}
      </p>
      <p className="store-view-intro">
        Everything members write is shown here as plain text. A reason you give is shown to the member word for word, and is kept after
        they delete their account.
      </p>
      <div className="users-views" role="group" aria-label="Forum views">
        {tabs.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={tab === id} className={`users-view ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === "topics" && <TopicsTab ctx={ctx} />}
      {tab === "queue" && <QueueTab ctx={ctx} />}
      {tab === "reports" && <ReportsTab ctx={ctx} />}
      {tab === "members" && <MembersTab ctx={ctx} />}
      {tab === "appeals" && <AppealsTab ctx={ctx} />}
      {tab === "actions" && <ActionsTab ctx={ctx} />}
    </div>
  );
}
