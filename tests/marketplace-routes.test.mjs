// The Marketplace desk on the game backend (AD-MKT, openapi 0.38.0): the parsers against the contract, the routes' gate,
// what they send, and how refusals come back. The backend is a fake that records each call.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { BackendError } from "../lib/request/backend.ts";
import * as mkt from "../lib/request/marketplace.ts";
import { marketplaceRoutes } from "../lib/request/marketplace-routes.ts";
import { auditFileName } from "../lib/request/xlsx-upload.ts";
import { resolvePrincipal } from "../lib/request/principal.ts";
import { dispatch } from "../lib/request/router.ts";
import { routes } from "../lib/request/routes.ts";

const yaml = await readFile(new URL("../contracts/openapi.yaml", import.meta.url), "utf8");
const block = (name) => {
  const start = yaml.indexOf(`\n    ${name}:\n`);
  assert.ok(start >= 0, `${name} is in the contract`);
  const rest = yaml.slice(start + name.length + 7);
  const end = rest.search(/\n {4}[A-Za-z]/);
  return end < 0 ? rest : rest.slice(0, end);
};
const required = (text) => {
  const found = text.match(/\n {6}required: \[([^\]]*)\]/);
  assert.ok(found);
  return found[1].split(",").map((s) => s.trim()).sort();
};
const keys = (schema) => Object.keys(schema.shape).sort();

test("the Marketplace parsers list the contract's keys", () => {
  assert.match(yaml, /\n  version: 0.63.0\n/);
  const product = [...required(block("MarketplaceProduct")), ...required(block("MarketplaceAdminProduct"))].sort();
  // 0.60.0 requires linkByStaff and the report's three lists; the parser keeps them optional for an older dev backend.
  assert.deepEqual(product, keys(mkt.marketplaceProductSchema));
  assert.ok(mkt.marketplaceProductSchema.shape.linkByStaff.isOptional());
  const local = ["dryRun", "applied"];
  assert.deepEqual(required(block("MarketplaceImportReport")), keys(mkt.marketplaceImportReportSchema).filter((k) => !local.includes(k)));
  for (const k of ["categoryNamesKept", "categoryNameClashes", "staffOverwrites"]) assert.ok(mkt.marketplaceImportReportSchema.shape[k].isOptional(), k);
  assert.deepEqual(required(block("MarketplaceAdminCategories")), ["categories"]);
});

// The property names of a schema block (8-space keys under `properties:`), or of a planned-properties block.
const props = (text, marker = "properties:") => {
  const at = text.indexOf(`\n      ${marker}\n`);
  assert.ok(at >= 0, marker);
  return [...text.slice(at).matchAll(/\n {8}([A-Za-z]+):/g)].map((m) => m[1]).sort();
};

test("the T51 request schemas list the contract's keys and limits", () => {
  for (const [name, schema] of [
    ["MarketplaceCategoryCreateRequest", mkt.marketplaceCategoryCreateSchema],
    ["MarketplaceCategoryRenameRequest", mkt.marketplaceCategoryRenameSchema],
    ["MarketplaceProductCreateRequest", mkt.marketplaceProductCreateSchema],
  ]) {
    assert.deepEqual(props(block(name)), keys(schema), name);
    assert.ok(required(block(name)).every((k) => keys(schema).includes(k)), name);
  }
  assert.deepEqual(required(block("MarketplaceCategoryCreateRequest")), ["name"]);
  assert.deepEqual(required(block("MarketplaceCategoryRenameRequest")), ["name", "version"]);
  assert.deepEqual(required(block("MarketplaceProductCreateRequest")), ["affiliateUrl", "author", "description", "subcategoryId", "title"]);
  // The product PATCH body lists affiliateUrl next to the other edit keys (built in 0.60.0).
  assert.match(yaml, /imageMediaId: \{ oneOf:[^\n]*\n\s+affiliateUrl: \{ type: string, minLength: 1, maxLength: 2048/);
  assert.deepEqual(keys(mkt.marketplaceEditSchema.innerType()), ["affiliateUrl", "featured", "imageMediaId", "published", "version"]);
  // The T51 answer keys.
  assert.match(block("MarketplaceAdminProduct"), /linkByStaff: \{ type: boolean/);
  assert.match(block("MarketplaceImportReport"), /categoryNamesKept:[\s\S]*categoryNameClashes:[\s\S]*staffOverwrites:/);
  const { create } = { create: mkt.marketplaceCategoryCreateSchema };
  assert.ok(create.safeParse({ name: "x".repeat(80) }).success && !create.safeParse({ name: "x".repeat(81) }).success);
  assert.ok(!create.safeParse({ name: "  " }).success && !create.safeParse({ name: "A", parentId: 0 }).success);
  assert.ok(create.safeParse({ name: "A", parentId: null }).success && !create.safeParse({ name: "A", sortOrder: 1 }).success);
});

test("answers parse with and without the planned keys", () => {
  const node = { id: 1, slug: "books", name: "Books", published: 0, total: 0 };
  const tree = (extra) => ({ categories: [{ ...node, ...extra, subcategories: [{ ...node, id: 2, ...extra }] }] });
  assert.ok(mkt.marketplaceCategoriesSchema.safeParse(tree({})).success);
  const withVersion = mkt.marketplaceCategoriesSchema.parse(tree({ version: 3 }));
  assert.deepEqual([withVersion.categories[0].version, withVersion.categories[0].subcategories[0].version], [3, 3]);
  assert.ok(!mkt.marketplaceCategoriesSchema.safeParse(tree({ version: 0 })).success);
  assert.ok(mkt.marketplaceProductSchema.safeParse(product()).success);
  assert.equal(mkt.marketplaceProductSchema.parse(product({ linkByStaff: true })).linkByStaff, true);
  assert.ok(mkt.marketplaceImportReportSchema.safeParse(report()).success);
  const full = report({
    categoryNamesKept: [{ category: "Books", subcategory: null, stored: "Books", sheet: "BOOKS" }],
    categoryNameClashes: [{ category: "Books", subcategory: "Air", existingSlug: "air" }],
    staffOverwrites: [{ row: 2, isbn: "9780000000002", title: "A Book", fields: ["affiliateUrl"], reasons: ["staff_link"] }],
  });
  assert.equal(mkt.marketplaceImportReportSchema.parse(full).staffOverwrites.length, 1);
  assert.ok(!mkt.marketplaceImportReportSchema.safeParse(report({ staffOverwrites: [{ row: 2, isbn: "9780000000002", title: "A", fields: [], reasons: [] }] })).success);
});

test("slugify is the backend's: accents, punctuation, empty, and a cut that never ends in a dash", () => {
  assert.equal(mkt.slugify("Café Crème"), "cafe-creme");
  assert.equal(mkt.slugify("  Hello, World! -- 2nd Ed.  "), "hello-world-2nd-ed");
  assert.equal(mkt.slugify(""), "");
  assert.equal(mkt.slugify("!!! ???"), "");
  const long = `${"a".repeat(79)} b`;
  assert.equal(mkt.slugify(long), "a".repeat(79));
  assert.equal(mkt.slugify("abc def", 4), "abc");
  assert.equal(mkt.slugify("a".repeat(100)).length, 80);
});

const product = (over = {}) => ({
  id: 3,
  slug: "a-book-9780000000002",
  title: "A Book",
  author: "An Author",
  category: { slug: "books", name: "Books" },
  subcategory: { slug: "aviation", name: "Aviation" },
  retailer: "bookshop",
  affiliateUrl: "https://bookshop.org/a/123/9780000000002",
  isbn: "9780000000002",
  bookshop: { affiliateId: "123", isbn: "9780000000002" },
  description: "Text.",
  imageMediaId: null,
  featured: false,
  imageLive: false,
  published: false,
  version: 2,
  sourceRow: 2,
  createdAt: "2026-12-04T10:00:00.000Z",
  updatedAt: "2026-12-04T10:00:00.000Z",
  ...over,
});
const report = (over = {}) => ({
  planHash: "a".repeat(64),
  counts: { rows: 1, added: 1, changed: 0, unchanged: 0, rejected: 0, notInSheet: 0 },
  affiliateIds: ["123"],
  categoriesAdded: [],
  added: [{ row: 2, isbn: "9780000000002", title: "A Book" }],
  changed: [],
  rejected: [],
  ...over,
});

const project = "demo-airplane-games";
const origin = "http://site.test";
const adminRow = { role: "admin", state: "active", revision: 1, requestedAt: "2026-11-01T00:00:00.000Z", decidedAt: "2026-11-02T00:00:00.000Z" };

function harness({ reply = () => ({}), status = 200, roles = { status: "ok", roles: [adminRow] } } = {}) {
  const calls = [];
  const handle = dispatch(routes, {
    principal: (request) =>
      resolvePrincipal(request.headers, {
        verifier: {
          verify: async () => ({
            userId: `firebase:${project}:editor`,
            email: "editor@example.com",
            fullName: null,
            emailVerified: true,
            expiresAt: 9999999999,
            authTime: 1,
          }),
        },
        cookieName: "aa_session",
        roles: async () => roles,
        projectId: project,
        demoUid: "demo-uid",
      }),
    backend: () => {
      const run = async (method, path, body, contentType, options) => {
        calls.push({ method, path, body, contentType, options });
        return reply(method, path, body);
      };
      return {
        getJson: (path) => run("GET", path),
        send: (method, path, body, contentType, options) => run(method, path, body, contentType, options),
        sendWithStatus: async (method, path, body, contentType, options) => ({ status, body: await run(method, path, body, contentType, options) }),
      };
    },
  });
  async function call(method, path, body, headers = {}) {
    const all = { origin, cookie: "aa_session=staff", ...headers };
    if (body !== undefined && !all["Content-Type"]) all["Content-Type"] = "application/json";
    const raw = body === undefined || body instanceof Uint8Array ? body : JSON.stringify(body);
    const response = await handle(new Request(`${origin}/api/${path}`, { method, headers: all, body: raw }), path.split("?")[0].split("/"));
    return { status: response.status, body: await response.json().catch(() => null) };
  }
  return { call, calls };
}
const newProduct = { title: "A Book", author: "An Author", subcategoryId: 4, description: "Text.", affiliateUrl: "https://bookshop.org/a/123/9780000000002" };
const xlsx = { "Content-Type": mkt.XLSX_MIME, "X-File-Name": "Bookshop é.xlsx" };
const sheet = new Uint8Array([80, 75, 3, 4]);

test("the Marketplace routes are staff routes, and every write is a mutation", () => {
  assert.equal(marketplaceRoutes.length, 7);
  for (const r of marketplaceRoutes) {
    assert.equal(r.audience, "staff", r.path);
    assert.equal(!!r.mutation, r.method !== "GET", r.path);
  }
});

test("with mock roles every Marketplace route says why and makes no backend call", async () => {
  const mock = harness({ roles: { status: "ok", roles: [adminRow], source: "mock" } });
  for (const [method, path, body, headers] of [
    ["GET", "admin/marketplace/categories"],
    ["GET", "admin/marketplace/products"],
    ["PATCH", "admin/marketplace/products/3", { version: 2, published: true }],
    ["POST", "admin/marketplace/imports?dryRun=true", sheet, xlsx],
    ["POST", "admin/marketplace/categories", { name: "Books" }],
    ["PATCH", "admin/marketplace/categories/3", { version: 1, name: "Books" }],
    ["POST", "admin/marketplace/products", newProduct],
  ]) {
    const res = await mock.call(method, path, body, headers);
    assert.deepEqual([res.status, res.body.code], [404, "MARKETPLACE_UNAVAILABLE"], `${method} ${path}`);
  }
  assert.equal(mock.calls.length, 0);
});

test("the product list passes only its own query parameters", async () => {
  const h = harness({ reply: () => ({ products: [product()], page: 2, pageSize: 50, total: 51 }) });
  const ok = await h.call("GET", "admin/marketplace/products?categoryId=7&page=2&pageSize=50");
  assert.equal(ok.status, 200);
  assert.equal(h.calls[0].path, "/v1/admin/marketplace/products?categoryId=7&page=2&pageSize=50");
  for (const bad of ["categoryId=0", "page=1&page=2", "pageSize=101", "sort=title"]) {
    const res = await h.call("GET", `admin/marketplace/products?${bad}`);
    assert.deepEqual([res.status, res.body.code], [400, "INVALID_REQUEST"], bad);
  }
  assert.equal(h.calls.length, 1);
});

test("an extra key in the answer is tolerated and stripped", async () => {
  const h = harness({ reply: () => ({ products: [product({ extra: 1 })], page: 1, pageSize: 50, total: 1 }) });
  const res = await h.call("GET", "admin/marketplace/products");
  assert.deepEqual([res.status, res.body.products[0].extra], [200, undefined]);
});

test("an edit sends the version and the change only; text is never accepted", async () => {
  const h = harness({ reply: () => product({ published: true, version: 3 }) });
  const res = await h.call("PATCH", "admin/marketplace/products/3", { version: 2, published: true });
  assert.equal(res.status, 200);
  assert.deepEqual(h.calls[0], { method: "PATCH", path: "/v1/admin/marketplace/products/3", body: { version: 2, published: true }, contentType: undefined, options: undefined });
  for (const body of [{ version: 2 }, { version: 2, title: "New" }, { version: 2, description: "New" }, { published: true }, { version: 2, imageMediaId: "x" }, { version: 2, affiliateUrl: "" }]) {
    const bad = await h.call("PATCH", "admin/marketplace/products/3", body);
    assert.deepEqual([bad.status, bad.body.code], [400, "INVALID_REQUEST"], JSON.stringify(body));
  }
  const missing = await h.call("PATCH", "admin/marketplace/products/abc", { version: 2, published: true });
  assert.equal(missing.status, 404);
  assert.equal(h.calls.length, 1);
});

test("edit refusals: a conflict, a gone product and an unpublished photo", async () => {
  for (const [error, expected] of [
    [new BackendError(409, "version_conflict"), [409, "VERSION_CONFLICT"]],
    [new BackendError(404, "not_found"), [404, "NOT_FOUND"]],
    [new BackendError(422, "content_invalid"), [422, "CONTENT_INVALID"]],
    [new BackendError(429, "rate_limited", 3), [429, "RATE_LIMITED"]],
    [new BackendError(500, "boom"), [503, "BACKEND_UNAVAILABLE"]],
  ]) {
    const h = harness({ reply: () => { throw error; } });
    const res = await h.call("PATCH", "admin/marketplace/products/3", { version: 2, featured: true });
    assert.deepEqual([res.status, res.body.code], expected, error.code);
  }
});

test("an import is a dry run or an apply with the plan, of an xlsx body, with a header-safe file name", async () => {
  const h = harness({ reply: () => ({ dryRun: true, ...report() }) });
  const dry = await h.call("POST", "admin/marketplace/imports?dryRun=true", sheet, xlsx);
  assert.equal(dry.status, 200);
  assert.equal(h.calls[0].path, "/v1/admin/marketplace/imports?dryRun=true");
  assert.equal(h.calls[0].contentType, mkt.XLSX_MIME);
  assert.deepEqual([...h.calls[0].body], [...sheet]);
  assert.equal(h.calls[0].options.fileName, "Bookshop _.xlsx");

  for (const query of ["", "dryRun=false", `dryRun=true&confirm=${"a".repeat(64)}`, "confirm=nothex"]) {
    const res = await h.call("POST", `admin/marketplace/imports?${query}`, sheet, xlsx);
    assert.deepEqual([res.status, res.body.code], [400, "INVALID_REQUEST"], query);
  }
  const wrongType = await h.call("POST", "admin/marketplace/imports?dryRun=true", sheet, { "Content-Type": "text/csv" });
  assert.deepEqual([wrongType.status, wrongType.body.code], [415, "UNSUPPORTED_TYPE"]);
  const empty = await h.call("POST", "admin/marketplace/imports?dryRun=true", new Uint8Array(), xlsx);
  assert.equal(empty.status, 400);
  assert.equal(h.calls.length, 1);

  const apply = harness({ status: 201, reply: () => ({ applied: true, ...report() }) });
  const res = await apply.call("POST", `admin/marketplace/imports?confirm=${"a".repeat(64)}`, sheet, xlsx);
  assert.equal(res.status, 201);
  assert.equal(res.body.applied, true);
});

test("import refusals keep the sheet's reason and say what to do", async () => {
  const cases = [
    [new BackendError(400, "invalid_request", undefined, [], "Missing header Title."), [400, "INVALID_REQUEST"], ["Missing header Title."]],
    [new BackendError(409, "plan_changed"), [409, "PLAN_CHANGED"]],
    [new BackendError(422, "import_invalid"), [422, "CONFIRM_REQUIRED"]],
    [new BackendError(413, "invalid_request"), [413, "TOO_LARGE"]],
  ];
  for (const [error, expected, errors] of cases) {
    const h = harness({ reply: () => { throw error; } });
    const res = await h.call("POST", `admin/marketplace/imports?confirm=${"b".repeat(64)}`, sheet, xlsx);
    assert.deepEqual([res.status, res.body.code], expected, error.code);
    if (errors) assert.deepEqual(res.body.errors, errors);
    // A dry run taken before a backend deploy is plan_changed after it: staff are told to run it again.
    if (error.code === "plan_changed") assert.match(res.body.error, /run the dry run again/);
  }
  // A dry run answered as an apply is off the contract.
  const odd = harness({ reply: () => ({ applied: false, ...report() }) });
  const res = await odd.call("POST", "admin/marketplace/imports?dryRun=true", sheet, xlsx);
  assert.deepEqual([res.status, res.body.code], [502, "BACKEND_CONTRACT"]);
});

test("the audit file name is printable ASCII and at most 200 characters", () => {
  assert.equal(auditFileName("a\nbé.xlsx"), "a_b_.xlsx");
  assert.equal(auditFileName("x".repeat(300)).length, 200);
  assert.equal(auditFileName(null), "");
});

test("product text limits count code points, not UTF-16 units", () => {
  const plane = "\u{1F6E9}";
  const { title, description } = mkt.marketplaceProductSchema.shape;
  assert.ok(title.safeParse(plane.repeat(300)).success);
  assert.ok(!title.safeParse(plane.repeat(301)).success);
  assert.ok(description.safeParse(plane.repeat(10000)).success);
  assert.ok(!description.safeParse(plane.repeat(10001)).success);
});

test("a product edit passes the affiliate link through, trimmed", async () => {
  const h = harness({ reply: () => product({ linkByStaff: true, version: 3 }) });
  const res = await h.call("PATCH", "admin/marketplace/products/3", { version: 2, affiliateUrl: " https://bookshop.org/a/9/9780000000002 " });
  assert.deepEqual([res.status, res.body.linkByStaff], [200, true]);
  assert.deepEqual(h.calls[0].body, { version: 2, affiliateUrl: "https://bookshop.org/a/9/9780000000002" });
});

test("a category is created, and renamed with the version read", async () => {
  const created = harness({ reply: () => ({ id: 9, parentId: 1, slug: "cafe-creme", name: "Café Crème", version: 1 }) });
  const res = await created.call("POST", "admin/marketplace/categories", { name: " Café Crème ", parentId: 1 });
  assert.deepEqual([res.status, res.body.slug], [201, "cafe-creme"]);
  assert.deepEqual(created.calls[0], { method: "POST", path: "/v1/admin/marketplace/categories", body: { name: "Café Crème", parentId: 1 }, contentType: undefined, options: undefined });
  const renamed = harness({ reply: () => ({ id: 9, parentId: 1, slug: "cafe-creme", name: "Coffee", version: 2 }) });
  const ren = await renamed.call("PATCH", "admin/marketplace/categories/9", { version: 1, name: "Coffee" });
  assert.deepEqual([ren.status, ren.body.version], [200, 2]);
  assert.deepEqual(renamed.calls[0].body, { version: 1, name: "Coffee" });
  for (const [method, path, body] of [
    ["POST", "admin/marketplace/categories", { name: "A", slug: "a" }],
    ["POST", "admin/marketplace/categories", { name: "" }],
    ["PATCH", "admin/marketplace/categories/9", { name: "Coffee" }],
    ["PATCH", "admin/marketplace/categories/9", { version: 1, name: "C", parentId: 2 }],
  ]) {
    const bad = await created.call(method, path, body);
    assert.deepEqual([bad.status, bad.body.code], [400, "INVALID_REQUEST"], `${method} ${path}`);
  }
  assert.equal((await created.call("PATCH", "admin/marketplace/categories/abc", { version: 1, name: "C" })).status, 404);
  assert.equal(created.calls.length, 1);
});

test("a product is created from the five fields; a bad body is refused before the backend", async () => {
  const h = harness({ reply: () => product({ sourceRow: null, version: 1 }) });
  const res = await h.call("POST", "admin/marketplace/products", { ...newProduct, title: "  A Book " });
  assert.equal(res.status, 201);
  assert.deepEqual(h.calls[0].body, newProduct);
  for (const body of [{ ...newProduct, extra: 1 }, { ...newProduct, subcategoryId: "4" }, { ...newProduct, title: "" }, { ...newProduct, title: "x".repeat(301) }]) {
    const bad = await h.call("POST", "admin/marketplace/products", body);
    assert.deepEqual([bad.status, bad.body.code], [400, "INVALID_REQUEST"]);
  }
  assert.equal(h.calls.length, 1);
});

test("the three planned routes answer 404 as MARKETPLACE_EDIT_UNAVAILABLE", async () => {
  for (const [method, path, body] of [
    ["POST", "admin/marketplace/categories", { name: "Books" }],
    ["PATCH", "admin/marketplace/categories/3", { version: 1, name: "Books" }],
    ["POST", "admin/marketplace/products", newProduct],
  ]) {
    const h = harness({ reply: () => { throw new BackendError(404, "not_found"); } });
    const res = await h.call(method, path, body);
    assert.deepEqual([res.status, res.body.code], [404, "MARKETPLACE_EDIT_UNAVAILABLE"], path);
    assert.match(res.body.error, /API 0\.60\.0/);
  }
  // The built product PATCH keeps its own 404.
  const gone = harness({ reply: () => { throw new BackendError(404, "not_found"); } });
  assert.equal((await gone.call("PATCH", "admin/marketplace/products/3", { version: 1, affiliateUrl: "https://bookshop.org/a/1/9780000000002" })).body.code, "NOT_FOUND");
});

test("409 already_exists and version_conflict stay apart, and a taken ISBN names its product", async () => {
  const exists = (message) => harness({ reply: () => { throw new BackendError(409, "already_exists", undefined, [], message); } });
  for (const [method, path, body] of [
    ["POST", "admin/marketplace/categories", { name: "Books" }],
    ["PATCH", "admin/marketplace/categories/3", { version: 1, name: "Books" }],
  ]) {
    const res = await exists("A category with that name exists.").call(method, path, body);
    assert.deepEqual([res.status, res.body.code, res.body.error], [409, "ALREADY_EXISTS", "A category with that name exists."]);
  }
  const named = await exists("ISBN 9780000000002 is already stored as product 41.").call("POST", "admin/marketplace/products", newProduct);
  assert.deepEqual([named.status, named.body.code, named.body.existingId], [409, "ALREADY_EXISTS", 41]);
  assert.match(named.body.error, /already stored/);
  const unnamed = await exists("That ISBN is already stored.").call("POST", "admin/marketplace/products", newProduct);
  assert.deepEqual([unnamed.status, unnamed.body.code, "existingId" in unnamed.body], [409, "ALREADY_EXISTS", false]);
  const isbnOnly = await exists("ISBN 9780000000002 is already stored.").call("POST", "admin/marketplace/products", newProduct);
  assert.equal("existingId" in isbnOnly.body, false);
  const stray = await exists("Row 12 duplicates an ISBN that is already stored.").call("POST", "admin/marketplace/products", newProduct);
  assert.equal("existingId" in stray.body, false);
  // API 0.60.0: the structured sibling wins over the message; a bad value falls back to the message.
  const structured = (body, message) => harness({ reply: () => { throw new BackendError(409, "already_exists", undefined, [], message, body); } });
  const sent = await structured({ error: { code: "already_exists", message: "x" }, existingId: 7 }, "Already stored as product 41.").call("POST", "admin/marketplace/products", newProduct);
  assert.equal(sent.body.existingId, 7);
  const bad = await structured({ error: { code: "already_exists" }, existingId: "7" }, "Already stored as product 41.").call("POST", "admin/marketplace/products", newProduct);
  assert.equal(bad.body.existingId, 41);
  const conflict = harness({ reply: () => { throw new BackendError(409, "version_conflict"); } });
  for (const [method, path, body] of [
    ["PATCH", "admin/marketplace/categories/3", { version: 1, name: "Books" }],
    ["PATCH", "admin/marketplace/products/3", { version: 1, affiliateUrl: "https://bookshop.org/a/1/9780000000002" }],
  ]) {
    const res = await conflict.call(method, path, body);
    assert.deepEqual([res.status, res.body.code], [409, "VERSION_CONFLICT"], path);
  }
  // A create has no version: a conflict there is off the contract.
  assert.equal((await conflict.call("POST", "admin/marketplace/categories", { name: "Books" })).status, 502);
});

test("422 content_invalid passes the backend's reasons on, for every write", async () => {
  for (const [method, path, body] of [
    ["POST", "admin/marketplace/categories", { name: "Books" }],
    ["PATCH", "admin/marketplace/categories/3", { version: 1, name: "Books" }],
    ["POST", "admin/marketplace/products", newProduct],
    ["PATCH", "admin/marketplace/products/3", { version: 1, affiliateUrl: "https://bookshop.org/a/1/9780000000002" }],
  ]) {
    const h = harness({ reply: () => { throw new BackendError(422, "content_invalid", undefined, ["The link is for another book."], "msg"); } });
    const res = await h.call(method, path, body);
    assert.deepEqual([res.status, res.body.code, res.body.errors], [422, "CONTENT_INVALID", ["The link is for another book."]], path);
  }
  const msg = harness({ reply: () => { throw new BackendError(422, "content_invalid", undefined, [], "Only the message."); } });
  assert.deepEqual((await msg.call("POST", "admin/marketplace/categories", { name: "Books" })).body.errors, ["Only the message."]);
});
