"use client";

import { Button, Checkbox, Field, Input, MessageBar, MessageBarBody, Radio, RadioGroup, Textarea } from "@fluentui/react-components";
import { ArrowLeft, ImageSquare, Target } from "@phosphor-icons/react";
import { useMemo, useRef, useState } from "react";
import { LinkedPhoto, usePublishedPhotos } from "@/components/PhotoLink";
import { ranks } from "@/lib/catalog";
import { factualSourceText } from "@/lib/dev-waiver";
import {
  aircraftKeys,
  archiveOf,
  comparePotd,
  formOf,
  galleryErrors,
  galleryFormOf,
  galleryOrderMax,
  galleryPatch,
  hasGallery,
  isDirty,
  photosInUse,
  potdErrors,
  potdFieldLabels,
  potdStatusLabel,
  type GalleryForm,
  type PotdData,
  type PotdForm,
  type PotdItem,
  type PotdStatus,
} from "@/lib/potd-desk";
import { actions, formField, formGrid, pageHeader, toolbar } from "@/components/layout";

const statuses = Object.keys(potdStatusLabel) as PotdStatus[];
const statusClass: Record<PotdStatus, string> = {
  draft: "",
  scheduled: "status-pending",
  published: "status-published",
  archived: "status-archived",
};
const aircraftNames = { manufacturer: "Manufacturer", model: "Model", variant: "Variant" } as const;
type TextKey = keyof typeof potdFieldLabels;
const textFields: { key: TextKey; label: string; long?: boolean; hint?: string }[] = [
  { key: "title", label: potdFieldLabels.title },
  { key: "aircraft", label: potdFieldLabels.aircraft },
  { key: "credit", label: potdFieldLabels.credit, hint: "Never public. Players see the photo's licence credit." },
  { key: "factualSource", label: potdFieldLabels.factualSource, hint: "An https link. Needed before scheduling or publishing." },
  { key: "description", label: potdFieldLabels.description, long: true, hint: "At least 15 characters before scheduling or publishing." },
  { key: "correctAnswer", label: potdFieldLabels.correctAnswer, hint: "Editorial only; never shown to players." },
];

/**
 * Plane of the Day on the game backend (editorial kind `plane-of-the-day`): drafts made from published photos, their
 * text, and scheduling (`scheduled` with a date). Nothing is prefilled: staff type only what the client supplied. Every
 * save is checked and versioned by the backend. The "Aircraft and gallery" panel covers the T47 fields (openapi
 * 0.58.0); it has its own save (PATCH) and shows only a note on an older backend that does not send them.
 */
export function PotdDesk({
  items: unsorted,
  sessionKey,
  busy,
  devDemoWaiver,
  onOpen,
  onSave,
  onPatch,
  onCreate,
  onBlocked,
  onOpenMedia,
  initialOpenId,
}: {
  items: PotdItem[];
  sessionKey: string;
  busy: boolean;
  /** Dev Admin only: an empty factual source is allowed when scheduling or publishing (lib/dev-waiver.ts). */
  devDemoWaiver: boolean;
  /** Records the version later saves are based on (the draft session keeps it). */
  onOpen: (id: string, version: number) => void;
  onSave: (item: PotdItem, form: PotdForm) => Promise<PotdItem | null>;
  /** The aircraft/gallery PATCH: only the changed keys; the draft session adds the version. */
  onPatch: (item: PotdItem, patch: Record<string, unknown>) => Promise<PotdItem | null>;
  onCreate: (mediaId: string) => Promise<PotdItem | null>;
  /** A photo read was refused for the account: the workspace stops and clears private data. */
  onBlocked: (status: number) => void;
  /** Opens the Media desk; absent when this account can't see it. */
  onOpenMedia?: () => void;
  /** An item to open on arrival (a draft just made from the Submissions desk); its base version is already recorded. */
  initialOpenId?: string;
}) {
  const items = useMemo(() => [...unsorted].sort(comparePotd), [unsorted]);
  const inUse = useMemo(() => photosInUse(items), [items]);
  const photos = usePublishedPhotos(sessionKey, onBlocked);
  const [filter, setFilter] = useState<"current" | "archive" | PotdStatus>("current");
  const [preview, setPreview] = useState(false);
  // An arriving item opens at once. The workspace recorded its base version when it made it (see AdminApp `photoActions`).
  const arriving = initialOpenId ? (unsorted.find((each) => each.id === initialOpenId) ?? null) : null;
  const [openId, setOpenId] = useState(arriving?.id ?? "");
  const [form, setForm] = useState<PotdForm | null>(arriving ? formOf(arriving) : null);
  const [gallery, setGallery] = useState<GalleryForm | null>(arriving ? galleryFormOf(arriving) : null);
  const [newPhoto, setNewPhoto] = useState("");
  // The item open now, read after an await: a late answer must never fill another item's form.
  const openRef = useRef(arriving?.id ?? "");
  const open = items.find((item) => item.id === openId) ?? null;

  function choose(item: PotdItem) {
    openRef.current = item.id;
    setPreview(false);
    setOpenId(item.id);
    onOpen(item.id, item.version);
    setForm(formOf(item));
    setGallery(galleryFormOf(item));
  }
  function close() {
    openRef.current = "";
    setOpenId("");
  }
  async function save() {
    if (!open || !form) return;
    const id = open.id;
    const updated = await onSave(open, form);
    if (!updated || updated.id !== id || openRef.current !== id) return;
    setForm(formOf(updated));
  }
  async function saveGallery() {
    if (!open || !gallery) return;
    const id = open.id;
    const updated = await onPatch(open, galleryPatch(open, gallery));
    if (!updated || updated.id !== id || openRef.current !== id) return;
    setGallery(galleryFormOf(updated));
  }
  async function create() {
    if (!newPhoto) return;
    const created = await onCreate(newPhoto);
    if (!created) return;
    setNewPhoto("");
    choose(created);
  }

  const shown =
    filter === "archive"
      ? archiveOf(items, new Date())
      : items.filter((item) => (filter === "current" ? item.status !== "archived" : item.status === filter));
  const errors = form ? potdErrors(form, { devDemoWaiver }) : [];
  const dirty = !!open && !!form && isDirty(open, form);
  const galleryOn = !!open && hasGallery(open);
  const galleryProblems = galleryOn && gallery ? galleryErrors(gallery) : [];
  const galleryDirty = galleryOn && !!open && !!gallery && Object.keys(galleryPatch(open, gallery)).length > 0;
  const setData = (patch: Partial<PotdData>) => form && setForm({ ...form, data: { ...form.data, ...patch } });
  const scheduledCount = items.filter((item) => item.status === "scheduled").length;
  const activeCount = items.filter((item) => item.status !== "archived").length;
  const sourceText = open ? factualSourceText({ status: open.status, factualSource: open.data.factualSource }) : null;

  const creator = (
    <section className="admin-panel potd-create">
      <h2>New draft from a published photo</h2>
      <div className={formGrid}>
        <label className={`${formField} full`}>
          <span>Published photo</span>
          <select value={newPhoto} disabled={busy || photos.loading} onChange={(event) => setNewPhoto(event.target.value)}>
            <option value="">{photos.loading ? "Loading the published photos…" : "Choose a photo"}</option>
            {photos.options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
                {inUse.has(option.id) ? " · already has an item" : ""}
              </option>
            ))}
          </select>
          <small>
            {photos.error ||
              (!photos.loading && photos.options.length === 0
                ? "No published photos yet. Upload one in Media and publish it in Submissions first."
                : "The photo is fixed for the item's life. Nothing is filled in from it.")}
            {onOpenMedia && (
              <>
                {" "}
                <button type="button" className="admin-text-button" onClick={onOpenMedia}>
                  Open the Media desk
                </button>
              </>
            )}
          </small>
        </label>
        {newPhoto && <LinkedPhoto mediaId={newPhoto} sessionKey={sessionKey} onBlocked={onBlocked} use="players" subject="feature" />}
      </div>
      <div className={`${actions} editor-actions`}>
        <Button appearance="primary" disabled={busy || !newPhoto} onClick={() => void create()}>
          {busy ? "Creating…" : "Create draft"}
        </Button>
      </div>
    </section>
  );

  return (
    <>
      <div className={pageHeader}>
        <div>
          <p className="eyebrow">DAILY EXPERIENCE</p>
          <h1>Plane of the Day</h1>
          <p>
            Plane of the Day items on the game backend. Each one shows a published photo on its date. Every change is
            recorded with your account.
          </p>
        </div>
        <span className="admin-total">
          {activeCount} {activeCount === 1 ? "item" : "items"} · {scheduledCount} scheduled
        </span>
      </div>

      {items.length === 0 ? (
        <>
          <section className="admin-panel detail-placeholder">
            <ImageSquare size={28} />
            <b>No Plane of the Day drafts yet</b>
            <p>Start one below from a published photo, or from a photo you publish in Submissions.</p>
          </section>
          {creator}
        </>
      ) : (
        <>
          <div className={`${toolbar} content-toolbar`}>
            <select aria-label="Filter items" value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)}>
              <option value="current">All but archived</option>
              <option value="archive">Archive (past dates)</option>
              {statuses.map((status) => (
                <option key={status} value={status}>
                  {potdStatusLabel[status]}
                </option>
              ))}
            </select>
            <span>Scheduled and published items are listed by date. Several items may share a date.</span>
          </div>

          <div className="admin-split content-split">
            <section className={`admin-panel admin-record-list ${open ? "mobile-hidden" : ""}`}>
              {shown.length === 0 && (
                <div className="admin-empty">
                  <ImageSquare size={25} />
                  <b>Nothing here</b>
                  <span>No items have this status.</span>
                </div>
              )}
              {shown.map((item) => (
                <button
                  key={item.id}
                  className={`admin-record ${item.id === openId ? "selected" : ""}`}
                  aria-current={item.id === openId ? "true" : undefined}
                  disabled={busy}
                  onClick={() => choose(item)}
                >
                  <span>
                    <b>{item.data.title.trim() || "Untitled"}</b>
                    <small>
                      {item.id} · photo {item.mediaId}
                      {item.dateKey ? ` · ${item.dateKey}` : ""}
                    </small>
                  </span>
                  <span className={`status-badge ${statusClass[item.status]}`}>{potdStatusLabel[item.status]}</span>
                </button>
              ))}
            </section>

            {open && form ? (
              <section className="admin-panel content-editor">
                <div className="content-editor-head">
                  <div>
                    <button className="admin-back" disabled={busy} onClick={close}>
                      <ArrowLeft size={16} /> Close item
                    </button>
                    <p className="eyebrow">
                      {open.id} · PHOTO {open.mediaId}
                    </p>
                    <h2>{open.data.title.trim() || "Untitled"}</h2>
                    <span className={`status-badge ${statusClass[open.status]}`}>{potdStatusLabel[open.status]}</span>
                  </div>
                  <span className="editor-version">Version {open.version}</span>
                </div>
                {sourceText && open.data.factualSource.trim() === "" && (
                  <MessageBar intent="warning" layout="multiline">
                    <MessageBarBody>{sourceText}</MessageBarBody>
                  </MessageBar>
                )}

                <LinkedPhoto mediaId={open.mediaId} sessionKey={sessionKey} onBlocked={onBlocked} use="players" subject="feature" />

                <fieldset className={`${formGrid} admin-fieldset`} disabled={busy}>
                  <h3 className="military-legend full">Schedule</h3>
                  <label className={formField}>
                    <span>Status</span>
                    <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as PotdStatus })}>
                      {statuses.map((status) => (
                        <option key={status} value={status}>
                          {potdStatusLabel[status]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={formField}>
                    <span>Date</span>
                    <Input type="date" value={form.dateKey} onChange={(_, data) => setForm({ ...form, dateKey: data.value })} />
                  </label>

                  <h3 className="military-legend full">Feature</h3>
                  {textFields.map(({ key, label, long, hint }) => (
                    <label className={`${formField} ${long || key === "factualSource" ? "full" : ""}`} key={key}>
                      <span>{label}</span>
                      {long ? (
                        <Textarea value={form.data[key]} resize="vertical" onChange={(_, data) => setData({ [key]: data.value })} />
                      ) : (
                        <Input value={form.data[key]} onChange={(_, data) => setData({ [key]: data.value })} />
                      )}
                      {hint && <small>{hint}</small>}
                    </label>
                  ))}
                  <p className="field-hint full">
                    The photographer&apos;s name, link, airport and Instagram come from the photo&apos;s submission, not from this
                    form. Staff can clear the name and link in the Media desk.
                  </p>
                  {form.data.distractors.map((value, i) => (
                    <label className={formField} key={`distractor-${i}`}>
                      <span>Distractor {i + 1}</span>
                      <Input
                        value={value}
                        onChange={(_, data) =>
                          setData({ distractors: form.data.distractors.map((each, j) => (j === i ? data.value : each)) })
                        }
                      />
                    </label>
                  ))}
                  <label className={formField}>
                    <span>Difficulty</span>
                    <select value={form.data.difficulty} onChange={(event) => setData({ difficulty: event.target.value })}>
                      <option value="">None</option>
                      {ranks.map(({ id, name }) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                </fieldset>

                {(dirty || form.status === "scheduled" || form.status === "published") && errors.length > 0 && (
                  <div className="military-missing" role="status">
                    <Target size={16} />
                    <div>
                      <b>Before saving</b>
                      <ul>
                        {errors.map((m) => (
                          <li key={m}>{m}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
                {devDemoWaiver && (form.status === "scheduled" || form.status === "published") && !form.data.factualSource.trim() && (
                  <p className="field-hint">Dev demo: this item may go live without a factual source. It will read &quot;No source (dev demo)&quot;.</p>
                )}
                <div className={`${actions} editor-actions`}>
                  <Button appearance="secondary" aria-pressed={preview} onClick={() => setPreview(!preview)}>
                    {preview ? "Hide preview" : "Preview"}
                  </Button>
                  <Button appearance="primary" disabled={busy || !dirty || errors.length > 0} onClick={() => void save()}>
                    {busy ? "Saving…" : "Save item"}
                  </Button>
                  <Button appearance="subtle" disabled={busy || !dirty} onClick={() => setForm(formOf(open))}>
                    Undo changes
                  </Button>
                </div>
                {preview && (
                  <div className="admin-panel" role="region" aria-label="Preview of the saved item">
                    <p className="field-hint">Approximate preview: the website and game render their own layout.</p>
                    {dirty ? (
                      <p role="status">Save to preview your changes</p>
                    ) : (
                      <>
                        <LinkedPhoto mediaId={open.mediaId} sessionKey={sessionKey} onBlocked={onBlocked} use="players" subject="feature" credit />
                        <h3>{open.data.title.trim() || "Untitled"}</h3>
                        <p>{open.dateKey ?? "No date"}</p>
                        <p>
                          Aircraft:{" "}
                          {(hasGallery(open)
                            ? aircraftKeys
                                .map((key) => open[key] ?? open.submissionAircraft?.[key])
                                .filter(Boolean)
                                .join(" ")
                            : open.data.aircraft.trim()) || "None"}
                        </p>
                        <p>{open.data.description.trim() || "No description"}</p>
                      </>
                    )}
                  </div>
                )}
                <fieldset className={`${formGrid} admin-fieldset`} disabled={busy}>
                  <h3 className="military-legend full">Aircraft and gallery</h3>
                  {!galleryOn || !gallery ? (
                    <p className="field-hint full">
                      This game backend does not offer aircraft overrides, featured or gallery order yet. They need API 0.58.0.
                    </p>
                  ) : (
                    <>
                      <p className="field-hint full">The public sees staff text when set, otherwise the photographer&apos;s.</p>
                      {aircraftKeys.map((key) => (
                        <div className={`${formField} full`} key={key}>
                          <Field label={aircraftNames[key]}>
                            <RadioGroup
                              value={gallery[key].mode}
                              onChange={(_, data) => setGallery({ ...gallery, [key]: { ...gallery[key], mode: data.value as "follow" | "override" } })}
                            >
                              <Radio value="follow" label={`Follow the photographer: ${open.submissionAircraft?.[key] || "none given"}`} />
                              <Radio value="override" label="Use staff text" />
                            </RadioGroup>
                          </Field>
                          {gallery[key].mode === "override" && (
                            <Input
                              aria-label={`${aircraftNames[key]} (staff text)`}
                              value={gallery[key].text}
                              onChange={(_, data) => setGallery({ ...gallery, [key]: { ...gallery[key], text: data.value } })}
                            />
                          )}
                        </div>
                      ))}
                      <div className={`${formField} full`}>
                        <Checkbox
                          label="Featured"
                          checked={gallery.featured}
                          onChange={(_, data) => setGallery({ ...gallery, featured: data.checked === true })}
                        />
                        <small>A label on the website. Several items may be featured; it does not change the order.</small>
                      </div>
                      <label className={formField}>
                        <span>Gallery order</span>
                        <Input
                          type="number"
                          min={1}
                          max={galleryOrderMax}
                          value={gallery.galleryOrder}
                          onChange={(_, data) => setGallery({ ...gallery, galleryOrder: data.value })}
                        />
                        <small>1 shows first in the public list. Empty = after the ordered ones, newest date first. Not shown publicly.</small>
                      </label>
                    </>
                  )}
                </fieldset>
                {galleryProblems.length > 0 && (
                  <div className="military-missing" role="status">
                    <Target size={16} />
                    <div>
                      <b>Before saving the aircraft and gallery settings</b>
                      <ul>
                        {galleryProblems.map((m) => (
                          <li key={m}>{m}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
                {galleryOn && gallery && (
                  <div className={`${actions} editor-actions`}>
                    <Button
                      appearance="primary"
                      disabled={busy || !galleryDirty || galleryProblems.length > 0}
                      onClick={() => void saveGallery()}
                    >
                      {busy ? "Saving…" : "Save aircraft and gallery"}
                    </Button>
                    <Button appearance="subtle" disabled={busy || !galleryDirty} onClick={() => setGallery(galleryFormOf(open))}>
                      Undo aircraft and gallery
                    </Button>
                  </div>
                )}
                <p className="admin-demo-note">
                  The backend checks the photo again on every scheduled or published save: it must still be published with a
                  licence credit. Each change is versioned and recorded in its audit log with your account.
                </p>
              </section>
            ) : (
              <section className="admin-panel detail-placeholder">
                <ImageSquare size={28} />
                <b>Select an item</b>
                <p>Open an item to write its text and schedule it.</p>
              </section>
            )}
          </div>
          {creator}
        </>
      )}
    </>
  );
}
