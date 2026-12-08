"use client";

import { Button, MessageBar, MessageBarBody } from "@fluentui/react-components";
import { ArrowClockwise, ShoppingBag } from "@phosphor-icons/react";
import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import { usePublishedPhotos } from "@/components/PhotoLink";
import { accountHeaders } from "@/lib/account";
import { sitePath } from "@/lib/paths";
import type { MarketplaceCategories, MarketplaceImportReport, MarketplaceProduct } from "@/lib/request/marketplace";
import { blockStatusOf, waitText } from "@/lib/store-form";
import { whenLabel as when, type Reply } from "@/lib/store-view";

/**
 * Marketplace desk (AD-MKT, openapi 0.38.0), staff only. Products come from the client's Bookshop sheet: a dry run shows
 * what the sheet would add, change and reject, and only then can it be applied. Staff publish, feature and set an override
 * image; titles, authors, links and descriptions are the client's and change only by a re-import. Every edit sends the
 * version the admin saw; when someone else changed it first the list reloads and nothing is resent.
 */

type Notice = { kind: "error" | "success"; text: string } | null;
type Edit = { published?: boolean; featured?: boolean; imageMediaId?: string | null };
const api = "/api/admin/marketplace";
const pageSize = 50;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function call(sessionKey: string, path: string, init: { method?: string; body?: BodyInit; type?: string; fileName?: string } = {}): Promise<Reply> {
  try {
    const headers: Record<string, string> = { ...accountHeaders(sessionKey) };
    if (init.type) headers["Content-Type"] = init.type;
    if (init.fileName) headers["X-File-Name"] = init.fileName.replace(/[^\x20-\x7e]/g, "_");
    const response = await fetch(sitePath(path), { method: init.method ?? "GET", cache: "no-store", headers, body: init.body });
    const parsed: unknown = await response.json().catch(() => ({}));
    const body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    return {
      status: response.status,
      code: typeof body.code === "string" ? body.code : "",
      error: typeof body.error === "string" ? body.error : "",
      retryAfter: response.headers.get("Retry-After"),
      body,
    };
  } catch {
    return { status: 0, code: "", error: "", retryAfter: null, body: {} };
  }
}

function failureText(reply: Reply, fallback: string) {
  if (reply.status === 0) return "The request could not be sent. Check your connection and try again.";
  if (reply.code === "RATE_LIMITED" || reply.status === 429) return waitText(reply.retryAfter);
  if (reply.code === "MARKETPLACE_UNAVAILABLE") return "The Marketplace desk runs on the game backend, which this server does not use yet.";
  if (reply.code === "BACKEND_UNAVAILABLE" || reply.status === 503) return "The game backend is busy or couldn't be reached. Try again in a moment.";
  const reasons = Array.isArray(reply.body.errors) ? reply.body.errors.filter((e): e is string => typeof e === "string") : [];
  const text = reply.error || fallback;
  return reasons.length ? `${text} ${reasons.join(" ")}` : text;
}

export function MarketplaceDesk({ sessionKey, onBlocked }: { sessionKey: string; onBlocked: (status: number) => void }) {
  const uid = useId().replace(/:/g, "");
  const [categories, setCategories] = useState<MarketplaceCategories["categories"]>([]);
  const [rows, setRows] = useState<MarketplaceProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [categoryId, setCategoryId] = useState("");
  const [load, setLoad] = useState<"loading" | "ready" | "error">("loading");
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<MarketplaceImportReport | null>(null);
  const generation = useRef(0);
  const writeGeneration = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);

  /** A reply that means this account no longer holds the session: the workspace takes over. */
  const blocked = useCallback(
    (reply: Reply) => {
      const status = blockStatusOf(reply.status, reply.code);
      if (status === null) return false;
      onBlocked(status);
      return true;
    },
    [onBlocked],
  );

  // Bumped to read again; the effect reads the categories and the current page whenever it, the page or the filter moves.
  const [tick, setTick] = useState(0);
  function refresh(keepNotice = false) {
    setLoad("loading");
    if (!keepNotice) setNotice(null);
    setTick((n) => n + 1);
  }

  useEffect(() => {
    const mine = ++generation.current;
    (async () => {
      const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (categoryId) query.set("categoryId", categoryId);
      const [tree, list] = await Promise.all([call(sessionKey, `${api}/categories`), call(sessionKey, `${api}/products?${query}`)]);
      if (mine !== generation.current || blocked(tree) || blocked(list)) return;
      if (tree.status !== 200 || list.status !== 200 || !Array.isArray(tree.body.categories) || !Array.isArray(list.body.products)) {
        setLoad("error");
        const failed = tree.status !== 200 ? tree : list;
        setNotice({ kind: "error", text: failureText(failed, "The Marketplace could not be loaded.") });
        return;
      }
      setCategories(tree.body.categories as MarketplaceCategories["categories"]);
      setRows(list.body.products as MarketplaceProduct[]);
      setTotal(typeof list.body.total === "number" ? list.body.total : 0);
      setLoad("ready");
    })();
    return () => {
      generation.current += 1;
    };
  }, [sessionKey, page, categoryId, tick, blocked]);
  useEffect(
    () => () => {
      writeGeneration.current += 1;
    },
    [],
  );

  /** One write at a time; null when the answer is stale or the account fence took over. */
  async function write(path: string, init: Parameters<typeof call>[2]): Promise<Reply | null> {
    const mine = ++writeGeneration.current;
    setBusy(true);
    setNotice(null);
    const reply = await call(sessionKey, path, init);
    setBusy(false);
    if (mine !== writeGeneration.current || blocked(reply)) return null;
    return reply;
  }

  async function edit(product: MarketplaceProduct, change: Edit, done: string) {
    const reply = await write(`${api}/products/${product.id}`, {
      method: "PATCH",
      type: "application/json",
      body: JSON.stringify({ version: product.version, ...change }),
    });
    if (!reply) return;
    if (reply.status === 200) {
      const updated = reply.body as unknown as MarketplaceProduct;
      setRows((old) => old.map((row) => (row.id === updated.id ? updated : row)));
      setNotice({ kind: "success", text: done });
      // Published counts per category move with a publish.
      if (change.published !== undefined) {
        const tree = await call(sessionKey, `${api}/categories`);
        if (tree.status === 200 && Array.isArray(tree.body.categories)) setCategories(tree.body.categories as MarketplaceCategories["categories"]);
      }
      return;
    }
    const message = failureText(reply, "The change was not saved.");
    if (reply.code === "VERSION_CONFLICT" || reply.code === "NOT_FOUND") refresh(true);
    setNotice({ kind: "error", text: message });
  }

  async function runImport(apply: boolean) {
    if (!file) return;
    const query = apply && report ? `confirm=${report.planHash}` : "dryRun=true";
    const reply = await write(`${api}/imports?${query}`, { method: "POST", type: XLSX, body: file, fileName: file.name });
    if (!reply) return;
    if (reply.status === 200 || reply.status === 201) {
      const result = reply.body as unknown as MarketplaceImportReport;
      if (!apply) {
        setReport(result);
        return;
      }
      setReport(null);
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      setNotice({
        kind: "success",
        text: result.applied
          ? `Imported: ${result.counts.added} added, ${result.counts.changed} changed. New products start unpublished.`
          : "The sheet changes nothing; nothing was written.",
      });
      refresh(true);
      return;
    }
    if (reply.code === "PLAN_CHANGED") setReport(null);
    setNotice({ kind: "error", text: failureText(reply, apply ? "The import was not applied." : "The sheet could not be checked.") });
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const toApply = report ? report.counts.added + report.counts.changed : 0;

  return (
    <div>
      <div className="admin-heading">
        <div>
          <p className="eyebrow">WEBSITE</p>
          <h1>Marketplace</h1>
        </div>
      </div>
      <div className="admin-heading store-view-heading">
        <p>
          Affiliate products the website lists, from the client&apos;s Bookshop sheet. Titles, authors, links and descriptions
          change only by importing the sheet again. New products start unpublished. The website sells nothing here.
        </p>
        <div className="admin-heading-actions">
          <Button icon={<ArrowClockwise />} disabled={busy || load === "loading"} onClick={() => void refresh()}>
            Reload
          </Button>
        </div>
      </div>

      {notice && (
        <div key={`${notice.kind}:${notice.text}`} className={`admin-message ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
          <MessageBar intent={notice.kind === "error" ? "error" : "success"}>
            <MessageBarBody>{notice.text}</MessageBarBody>
          </MessageBar>
          <button className="admin-message-close" aria-label="Dismiss" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}

      <section className="admin-panel" aria-labelledby={`${uid}-import`}>
        <div className="admin-panel-header">
          <div>
            <h2 id={`${uid}-import`}>Import the Bookshop sheet</h2>
            <p>Check the sheet first. Nothing is written until you apply the check you reviewed.</p>
          </div>
        </div>
        <div className="marketplace-import">
          <label htmlFor={`${uid}-file`}>Sheet (.xlsx, at most 5 MB)</label>
          <input
            id={`${uid}-file`}
            ref={fileRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={busy}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setReport(null);
            }}
          />
          <Button disabled={busy || !file} onClick={() => void runImport(false)}>
            {busy && !report ? "Checking…" : "Check sheet"}
          </Button>
        </div>
        {report && (
          <div className="marketplace-report" role="status">
            <p>
              <b>{report.counts.rows}</b> rows: <b>{report.counts.added}</b> new, <b>{report.counts.changed}</b> changed,{" "}
              {report.counts.unchanged} unchanged, <b>{report.counts.rejected}</b> rejected. {report.counts.notInSheet} stored
              products are not in this sheet and stay as they are.
            </p>
            {report.affiliateIds.length > 1 && (
              <p className="marketplace-warning">
                The rows use more than one Bookshop affiliate id ({report.affiliateIds.join(", ")}). Check with the client before applying.
              </p>
            )}
            {report.categoriesAdded.length > 0 && (
              <p>New categories: {report.categoriesAdded.map((c) => `${c.category} › ${c.subcategory}`).join("; ")}</p>
            )}
            {report.rejected.length > 0 && (
              <details open>
                <summary>Rejected rows (not imported)</summary>
                <ul>
                  {report.rejected.map((r) => (
                    <li key={`${r.row}:${r.message}`}>
                      Row {r.row}: {r.message}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {report.changed.length > 0 && (
              <details>
                <summary>Changed products</summary>
                <ul>
                  {report.changed.map((r) => (
                    <li key={r.isbn}>
                      Row {r.row}: {r.title} ({r.fields.join(", ")})
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {report.added.length > 0 && (
              <details>
                <summary>New products</summary>
                <ul>
                  {report.added.map((r) => (
                    <li key={r.isbn}>
                      Row {r.row}: {r.title}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="admin-heading-actions">
              <Button appearance="primary" disabled={busy || toApply === 0} onClick={() => void runImport(true)}>
                {busy ? "Applying…" : toApply === 0 ? "Nothing to apply" : `Apply ${toApply} ${toApply === 1 ? "change" : "changes"}`}
              </Button>
              <Button disabled={busy} onClick={() => setReport(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </section>

      <section className="admin-panel admin-table-wrap" aria-labelledby={`${uid}-heading`} aria-busy={load === "loading"}>
        <div className="admin-panel-header">
          <div>
            <h2 id={`${uid}-heading`}>Products</h2>
            <p>
              {total} {total === 1 ? "product" : "products"}, by category and title
            </p>
          </div>
          <label className="marketplace-filter">
            <span>Category</span>
            <select
              value={categoryId}
              disabled={busy || load === "loading"}
              onChange={(event) => {
                setLoad("loading");
                setCategoryId(event.target.value);
                setPage(1);
                setOpenId(null);
              }}
            >
              <option value="">All categories</option>
              {categories.map((category) => (
                <optgroup key={category.id} label={`${category.name} (${category.published} of ${category.total} published)`}>
                  {category.subcategories.map((sub) => (
                    <option key={sub.id} value={String(sub.id)}>
                      {sub.name} ({sub.published} of {sub.total} published)
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        </div>
        {load === "loading" ? (
          <div className="admin-empty">
            <b>Loading products…</b>
          </div>
        ) : rows.length ? (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th>Updated</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <Fragment key={row.id}>
                    <tr>
                      <td data-label="Product">
                        <b>{row.title}</b>
                        <small>{row.author}</small>
                      </td>
                      <td data-label="Category">
                        {row.category.name} › {row.subcategory.name}
                      </td>
                      <td data-label="Status">
                        <span className={`status-badge ${row.published ? "status-published" : ""}`}>{row.published ? "Published" : "Unpublished"}</span>
                        {row.featured && <span className="status-badge status-pending">Featured</span>}
                      </td>
                      <td data-label="Updated">{when(row.updatedAt)}</td>
                      <td className="store-actions">
                        <Button
                          disabled={busy}
                          onClick={() => void edit(row, { published: !row.published }, `${row.title} is ${row.published ? "unpublished" : "published"}.`)}
                        >
                          {row.published ? "Unpublish" : "Publish"}
                        </Button>
                        <Button
                          disabled={busy}
                          onClick={() => void edit(row, { featured: !row.featured }, `${row.title} is ${row.featured ? "no longer featured" : "featured"}.`)}
                        >
                          {row.featured ? "Unfeature" : "Feature"}
                        </Button>
                        <Button aria-expanded={openId === row.id} disabled={busy} onClick={() => setOpenId(openId === row.id ? null : row.id)}>
                          Details
                        </Button>
                      </td>
                    </tr>
                    {openId === row.id && (
                      <tr className="store-form-row">
                        <td colSpan={5}>
                          <ProductDetails product={row} busy={busy} sessionKey={sessionKey} onBlocked={onBlocked} onImage={(id, done) => void edit(row, { imageMediaId: id }, done)} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="admin-empty">
            <ShoppingBag size={25} />
            <b>{load === "error" ? "The Marketplace is unavailable" : "No products yet. Import the Bookshop sheet above."}</b>
          </div>
        )}
        {pages > 1 && (
          <div className="admin-heading-actions marketplace-pages">
            <Button disabled={busy || load === "loading" || page <= 1} onClick={() => {
                setLoad("loading");
                setPage(page - 1);
              }}>
              Previous
            </Button>
            <span>
              Page {page} of {pages}
            </span>
            <Button disabled={busy || load === "loading" || page >= pages} onClick={() => {
                setLoad("loading");
                setPage(page + 1);
              }}>
              Next
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

/** The client's text as stored (plain text, never HTML), and the override image chosen from published photos. */
function ProductDetails({
  product,
  busy,
  sessionKey,
  onBlocked,
  onImage,
}: {
  product: MarketplaceProduct;
  busy: boolean;
  sessionKey: string;
  onBlocked: (status: number) => void;
  onImage: (id: string | null, done: string) => void;
}) {
  const photos = usePublishedPhotos(sessionKey, onBlocked);
  const [choice, setChoice] = useState(product.imageMediaId ?? "");
  const id = useId();
  return (
    <div className="marketplace-details">
      <p className="marketplace-description">{product.description}</p>
      <p>
        ISBN {product.isbn ?? "none"} · sheet row {product.sourceRow ?? "unknown"} · version {product.version} ·{" "}
        <a href={product.affiliateUrl} target="_blank" rel="noopener noreferrer">
          Open the affiliate link
        </a>
      </p>
      <p>
        Image:{" "}
        {product.imageMediaId
          ? `${product.imageMediaId}${product.imageLive ? "" : " (withdrawn: the website shows no image)"}`
          : "the Bookshop cover (no override)"}
      </p>
      <label htmlFor={id}>Override image</label>
      <select id={id} value={choice} disabled={busy || photos.loading} onChange={(event) => setChoice(event.target.value)}>
        <option value="">{photos.loading ? "Loading the published photos…" : "Choose a published photo"}</option>
        {photos.options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      {photos.error && <p className="marketplace-warning">{photos.error}</p>}
      <div className="admin-heading-actions">
        <Button disabled={busy || !choice || choice === product.imageMediaId} onClick={() => onImage(choice, `${product.title} uses ${choice}.`)}>
          Use this photo
        </Button>
        <Button disabled={busy || product.imageMediaId === null} onClick={() => onImage(null, `${product.title} shows the Bookshop cover again.`)}>
          Use the Bookshop cover
        </Button>
      </div>
    </div>
  );
}
