"use client";

import { Button, Field, Input, Select, Textarea } from "@fluentui/react-components";
import { useEffect, useRef, useState } from "react";
import { CommentCard } from "@/components/forum/CommentCard";
import { ActionDialog, Badge, ListFooter, Plain, perform, stamp, useNotice, usePaged, type ForumCtx } from "@/components/forum/shared";
import {
  forumBodyProblem,
  forumCommentStates,
  forumLimits,
  forumNameProblem,
  forumQuery,
  forumSlugProblem,
  forumTitleProblem,
  nfcLength,
} from "@/lib/forum-desk";
import { forumApi } from "@/lib/forum-source";
import type { ForumCategory, ForumComment, ForumTopic } from "@/lib/request/forum";
import { actions, deskStack, panelHeader } from "@/components/layout";

/**
 * Topics: the categories (create, rename, reorder by position), the topics (create, edit, lock, hide) and, for one topic, its
 * comments in every state. Edits send the `updatedAt` the admin loaded; a 409 keeps what was typed and says to reload.
 * Only admins create topics: members only comment (brief F-1).
 */

type Dialog =
  | { kind: "category"; category: ForumCategory | null }
  | { kind: "topic"; topic: ForumTopic | null }
  | { kind: "state"; verb: "lock" | "unlock" | "hide" | "unhide"; topic: ForumTopic }
  | null;

const stateText = {
  lock: ["Lock this topic?", "Members can still read it, but cannot comment while it is locked.", "Lock topic"],
  unlock: ["Unlock this topic?", "Members can comment again.", "Unlock topic"],
  hide: ["Hide this topic?", "The topic and its comments disappear from the public website until it is unhidden.", "Hide topic"],
  unhide: ["Unhide this topic?", "The topic returns to the public website.", "Unhide topic"],
} as const;

function CategoryDialog({
  ctx,
  category,
  onDone,
  onClose,
}: {
  ctx: ForumCtx;
  category: ForumCategory | null;
  onDone: (saved: ForumCategory) => void;
  onClose: () => void;
}) {
  const [slug, setSlug] = useState("");
  const [name, setName] = useState(category?.name ?? "");
  const [position, setPosition] = useState(category ? String(category.position) : "");
  const positionBad = position !== "" && !(/^[0-9]{1,5}$/.test(position) && Number(position) <= 10000);
  const unchanged = !!category && name.trim() === category.name && position === String(category.position);
  return (
    <ActionDialog
      title={category ? `Edit ${category.name}` : "New category"}
      withReason={false}
      confirmLabel={category ? "Save category" : "Create category"}
      onClose={onClose}
      problem={() =>
        (!category && forumSlugProblem(slug)) ||
        forumNameProblem(name) ||
        (positionBad ? "The position is a whole number from 0 to 10000." : "") ||
        (unchanged ? "Change the name or the position first." : "")
      }
      fields={
        <>
          {category ? (
            <p>
              Slug <code className="store-id">{category.slug}</code> (fixed).
            </p>
          ) : (
            <Field label="Slug" hint="Used in the page address. Cannot be changed later.">
              <Input value={slug} autoComplete="off" spellCheck={false} onChange={(_, data) => setSlug(data.value)} />
            </Field>
          )}
          <Field label="Name" hint={`${nfcLength(name.trim())} / ${forumLimits.categoryName.max} characters. Plain text.`}>
            <Input value={name} onChange={(_, data) => setName(data.value)} />
          </Field>
          <Field label={category ? "Position" : "Position (optional)"} hint="Lower numbers come first. Empty puts a new category last.">
            <Input inputMode="numeric" value={position} onChange={(_, data) => setPosition(data.value.trim())} />
          </Field>
        </>
      }
      onSubmit={async () => {
        const json = category
          ? {
              updatedAt: category.updatedAt,
              ...(name.trim() !== category.name ? { name } : {}),
              ...(position !== String(category.position) ? { position: Number(position) } : {}),
            }
          : { slug, name, ...(position !== "" ? { position: Number(position) } : {}) };
        const done = await perform<ForumCategory>(
          ctx,
          category ? `${forumApi}/categories/${category.id}` : `${forumApi}/categories`,
          category ? "PATCH" : "POST",
          json,
          "The category could not be saved.",
        );
        if (!done.ok) return done.message;
        onDone(done.body);
        return "";
      }}
    />
  );
}

function TopicDialog({
  ctx,
  topic,
  categories,
  onDone,
  onClose,
}: {
  ctx: ForumCtx;
  topic: ForumTopic | null;
  categories: ForumCategory[];
  onDone: (saved: ForumTopic) => void;
  onClose: () => void;
}) {
  const [categoryId, setCategoryId] = useState(String(categories[0]?.id ?? ""));
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState(topic?.title ?? "");
  const [body, setBody] = useState(topic?.body ?? "");
  const unchanged = !!topic && title === topic.title && body === topic.body;
  return (
    <ActionDialog
      title={topic ? "Edit topic" : "New topic"}
      withReason={false}
      confirmLabel={topic ? "Save topic" : "Create topic"}
      onClose={onClose}
      problem={() =>
        (!topic && !categoryId ? "Choose a category." : "") ||
        (!topic && forumSlugProblem(slug)) ||
        forumTitleProblem(title) ||
        forumBodyProblem(body) ||
        (unchanged ? "Change the title or the text first." : "")
      }
      fields={
        <>
          {!topic && (
            <>
              <Field label="Category">
                <Select value={categoryId} onChange={(_, data) => setCategoryId(data.value)}>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Slug" hint="Used in the page address. Cannot be changed later.">
                <Input value={slug} autoComplete="off" spellCheck={false} onChange={(_, data) => setSlug(data.value)} />
              </Field>
            </>
          )}
          <Field label="Title" hint={`${nfcLength(title)} / ${forumLimits.title.max} characters. Plain text.`}>
            <Input value={title} onChange={(_, data) => setTitle(data.value)} />
          </Field>
          <Field
            label="Text"
            hint={`${nfcLength(body).toLocaleString("en-US")} / ${forumLimits.body.max.toLocaleString("en-US")} characters. Plain text: no formatting, no links are made. A blank line starts a new paragraph.`}
          >
            <Textarea value={body} rows={8} onChange={(_, data) => setBody(data.value)} />
          </Field>
        </>
      }
      onSubmit={async () => {
        const json = topic
          ? { updatedAt: topic.updatedAt, ...(title !== topic.title ? { title } : {}), ...(body !== topic.body ? { body } : {}) }
          : { categoryId: Number(categoryId), slug, title, body };
        const done = await perform<ForumTopic>(
          ctx,
          topic ? `${forumApi}/topics/${topic.id}` : `${forumApi}/topics`,
          topic ? "PATCH" : "POST",
          json,
          "The topic could not be saved.",
        );
        if (!done.ok) return done.message;
        onDone(done.body);
        return "";
      }}
    />
  );
}

function Thread({ ctx, topic, onClose }: { ctx: ForumCtx; topic: ForumTopic; onClose: () => void }) {
  const [state, setState] = useState("");
  const notice = useNotice();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const list = usePaged<ForumComment>(ctx, "items", (cursor) => `${forumApi}/topics/${topic.id}/comments${forumQuery({ state, cursor })}`);
  useEffect(() => headingRef.current?.focus(), [topic.id]);
  return (
    <section className="admin-panel" aria-labelledby="forum-thread">
      <div className={panelHeader}>
        <div>
          <h2 id="forum-thread" tabIndex={-1} ref={headingRef}>
            Comments on “{topic.title}”
          </h2>
          <p>Every state, oldest first.</p>
        </div>
        <Button onClick={onClose}>Close comments</Button>
      </div>
      <details className="forum-topic-body">
        <summary>The topic text</summary>
        <Plain text={topic.body} />
      </details>
      <Field label="Show">
        <Select value={state} onChange={(_, data) => setState(data.value)}>
          <option value="">All states</option>
          {forumCommentStates.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
      </Field>
      {notice.node}
      <ul className="forum-list">
        {list.rows.map((comment) => (
          <CommentCard
            key={comment.id}
            ctx={ctx}
            comment={comment}
            onMessage={notice.show}
            onChanged={(next) => list.setRows((rows) => rows.map((row) => (row.id === next.id ? next : row)))}
          />
        ))}
      </ul>
      <ListFooter list={list} empty="No comments in this state." />
    </section>
  );
}

export function TopicsTab({ ctx }: { ctx: ForumCtx }) {
  const notice = useNotice();
  const [categories, setCategories] = useState<ForumCategory[] | null>(null);
  const [categoryError, setCategoryError] = useState("");
  const [filters, setFilters] = useState({ categoryId: "", status: "", locked: "" });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [open, setOpen] = useState<ForumTopic | null>(null);
  const topics = usePaged<ForumTopic>(ctx, "topics", (cursor) => `${forumApi}/topics${forumQuery({ ...filters, cursor })}`);

  const [categoryTick, setCategoryTick] = useState(0);
  const loadCategories = () => setCategoryTick((t) => t + 1);
  useEffect(() => {
    let live = true;
    (async () => {
      const done = await perform<{ categories: ForumCategory[] }>(ctx, `${forumApi}/categories`, "GET", undefined, "The categories could not be loaded.");
      if (!live) return;
      if (done.ok) {
        setCategories(done.body.categories);
        setCategoryError("");
      } else setCategoryError(done.message);
    })();
    return () => {
      live = false;
    };
  }, [ctx, categoryTick]);

  const replaceTopic = (next: ForumTopic) => {
    topics.setRows((rows) => rows.map((row) => (row.id === next.id ? next : row)));
    setOpen((old) => (old && old.id === next.id ? next : old));
  };

  return (
    <div className={deskStack}>
      {notice.node}
      <section className="admin-panel admin-table-wrap" aria-labelledby="forum-categories">
        <div className={panelHeader}>
          <div>
            <h2 id="forum-categories">Categories</h2>
            <p>Ordered by position. The slug is fixed once created.</p>
          </div>
          <Button appearance="primary" disabled={!categories} onClick={() => setDialog({ kind: "category", category: null })}>
            New category
          </Button>
        </div>
        {categoryError && (
          <div className="admin-message error" role="alert">
            {categoryError}{" "}
            <Button size="small" onClick={loadCategories}>
              Try again
            </Button>
          </div>
        )}
        {categories && (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <caption className="sr-only">Forum categories</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Position</th>
                  <th scope="col">Published topics</th>
                  <th scope="col">Last activity</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c.id}>
                    <th scope="row">
                      {c.name} <code className="store-id">{c.slug}</code>
                    </th>
                    <td data-label="Position">{c.position}</td>
                    <td data-label="Published topics">{c.topicCount}</td>
                    <td data-label="Last activity">{stamp(c.lastActivityAt) || "None yet"}</td>
                    <td className="store-actions">
                      <Button size="small" onClick={() => setDialog({ kind: "category", category: c })}>
                        Edit<span className="sr-only"> {c.name}</span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="admin-panel" aria-labelledby="forum-topics">
        <div className={panelHeader}>
          <div>
            <h2 id="forum-topics">Topics</h2>
            <p>Hidden topics are included. Newest activity first.</p>
          </div>
          <Button appearance="primary" disabled={!categories?.length} onClick={() => setDialog({ kind: "topic", topic: null })}>
            New topic
          </Button>
        </div>
        <div className="forum-filters">
          <Field label="Category">
            <Select value={filters.categoryId} onChange={(_, data) => setFilters((f) => ({ ...f, categoryId: data.value }))}>
              <option value="">All categories</option>
              {categories?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Status">
            <Select value={filters.status} onChange={(_, data) => setFilters((f) => ({ ...f, status: data.value }))}>
              <option value="">Published and hidden</option>
              <option value="published">Published</option>
              <option value="hidden">Hidden</option>
            </Select>
          </Field>
          <Field label="Locked">
            <Select value={filters.locked} onChange={(_, data) => setFilters((f) => ({ ...f, locked: data.value }))}>
              <option value="">Locked and unlocked</option>
              <option value="true">Locked</option>
              <option value="false">Unlocked</option>
            </Select>
          </Field>
        </div>
        <ul className="forum-list">
          {topics.rows.map((topic) => (
            <li className="forum-card" key={topic.id}>
              <p className="forum-card-head">
                <b>{topic.title}</b> <code className="store-id">{topic.categorySlug}/{topic.slug}</code>{" "}
                <Badge>{topic.status}</Badge> {topic.locked && <Badge>locked</Badge>}
              </p>
              <p className="forum-meta">
                {topic.commentCount} visible comments · last activity {stamp(topic.lastActivityAt)}
              </p>
              <div className={actions}>
                <Button onClick={() => setOpen(topic)}>Comments</Button>
                <Button onClick={() => setDialog({ kind: "topic", topic })}>Edit</Button>
                <Button onClick={() => setDialog({ kind: "state", verb: topic.locked ? "unlock" : "lock", topic })}>
                  {topic.locked ? "Unlock" : "Lock"}
                </Button>
                <Button onClick={() => setDialog({ kind: "state", verb: topic.status === "hidden" ? "unhide" : "hide", topic })}>
                  {topic.status === "hidden" ? "Unhide" : "Hide"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <ListFooter list={topics} empty="No topics match." />
      </section>

      {open && <Thread key={open.id} ctx={ctx} topic={open} onClose={() => setOpen(null)} />}

      {dialog?.kind === "category" && (
        <CategoryDialog
          ctx={ctx}
          category={dialog.category}
          onClose={() => setDialog(null)}
          onDone={(saved) => {
            setDialog(null);
            loadCategories();
            notice.show("success", `Category “${saved.name}” saved.`);
          }}
        />
      )}
      {dialog?.kind === "topic" && categories && (
        <TopicDialog
          ctx={ctx}
          topic={dialog.topic}
          categories={categories}
          onClose={() => setDialog(null)}
          onDone={(saved) => {
            setDialog(null);
            if (dialog.topic) replaceTopic(saved);
            else {
              topics.reload();
              loadCategories();
            }
            notice.show("success", dialog.topic ? "Topic saved." : "Topic created.");
          }}
        />
      )}
      {dialog?.kind === "state" && (
        <ActionDialog
          title={stateText[dialog.verb][0]}
          intro={
            <>
              <p>
                <b>{dialog.topic.title}</b>
              </p>
              <p>{stateText[dialog.verb][1]}</p>
            </>
          }
          confirmLabel={stateText[dialog.verb][2]}
          danger={dialog.verb === "hide"}
          onClose={() => setDialog(null)}
          onSubmit={async (reason) => {
            const done = await perform<ForumTopic>(
              ctx,
              `${forumApi}/topics/${dialog.topic.id}/${dialog.verb}`,
              "POST",
              { reason },
              "The topic could not be changed.",
            );
            if (!done.ok) return done.message;
            setDialog(null);
            replaceTopic(done.body);
            notice.show("success", "Topic updated.");
            return "";
          }}
        />
      )}
    </div>
  );
}
