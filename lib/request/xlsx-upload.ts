/**
 * Shared by the sheet-import routes (Marketplace, content sheets, Field Awards): the query check, the audit file name and
 * reading the raw `.xlsx` body within the backend's 5 MB cap. The caller's own error codes and wording are passed in, so
 * each desk keeps its messages. Relative imports only.
 */
import { HttpError } from "../errors.ts";
import type { RouteContext } from "./router.ts";
import { readCounted } from "./store-routes.ts";

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const XLSX_MAX_BYTES = 5 * 1024 * 1024;
export const planHashPattern = /^[0-9a-f]{64}$/;

type Ctx = RouteContext<"member">;

/** Only the named query parameters, each at most once and matching its pattern; anything else is `invalid()`. */
export function allowedQuery(ctx: Ctx, allowed: Record<string, RegExp>, invalid: () => HttpError) {
  const params = new URL(ctx.request.url).searchParams;
  const out = new URLSearchParams();
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    if (!(key in allowed) || values.length !== 1 || !allowed[key].test(values[0])) throw invalid();
    out.set(key, values[0]);
  }
  return out;
}

/** The file name for the backend's audit row: printable ASCII only (a header value), at most 200 characters. */
export function auditFileName(value: string | null) {
  return (value ?? "").replace(/[^\x20-\x7e]/g, "_").trim().slice(0, 200);
}

/**
 * The request's `.xlsx` body and its cleaned `X-File-Name`. 415 for another type, 413 over the cap (declared or counted),
 * 400 when empty. `what` names the sheet in messages ("the Bookshop sheet").
 */
export async function readXlsxUpload(
  ctx: Ctx,
  what: string,
  codes: { UNSUPPORTED_TYPE: string; TOO_LARGE: string; INVALID_REQUEST: string },
): Promise<{ bytes: Uint8Array; fileName: string | undefined }> {
  const type = (ctx.request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== XLSX_MIME) throw new HttpError(415, `Choose ${what} as an .xlsx file.`, codes.UNSUPPORTED_TYPE);
  const declared = ctx.request.headers.get("content-length");
  if (declared !== null && /^[0-9]{1,15}$/.test(declared.trim()) && Number(declared) > XLSX_MAX_BYTES)
    throw new HttpError(413, "The sheet is over 5 MB.", codes.TOO_LARGE);
  const bytes = await readCounted(ctx.request, XLSX_MAX_BYTES);
  if (!bytes.byteLength) throw new HttpError(400, `Choose ${what} to import.`, codes.INVALID_REQUEST);
  return { bytes, fileName: auditFileName(ctx.request.headers.get("X-File-Name")) || undefined };
}
