/**
 * HTTP errors and JSON responses with no Worker or framework imports, so the router, the route
 * table and their tests can load them under plain `node --test`.
 */
export class HttpError extends Error {
  status: number;
  code?: string;
  /** Every reason a request was refused, for forms that list them (a release check). */
  errors?: string[];
  /** Whole seconds to wait, sent as `Retry-After` and `retryAfter` (rate limits, storage outages). */
  retryAfter?: number;
  /** Logged by the router, never sent: zod issue paths or the backend's status. Never values, tokens or URLs. */
  detail?: string;
  // Plain fields, not parameter properties: node --test strips types and cannot run those.
  constructor(status: number, message: string, code?: string, errors?: string[], retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.errors = errors;
    this.retryAfter = retryAfter;
  }
}
/**
 * A 502 for a backend answer off its contract. `cause` is the zod error (only its issue paths are kept) or the backend
 * status that has no meaning here; the router logs it with the method and route.
 */
export function backendContract(cause?: { issues: readonly { path: readonly PropertyKey[] }[] } | number) {
  const error = new HttpError(502, "The game backend answered off its contract.", "BACKEND_CONTRACT");
  if (typeof cause === "number") error.detail = `backend-status=${cause}`;
  else if (cause) error.detail = issuePaths(cause.issues);
  return error;
}
/** `roles.0.state,roles.1` style: where a parse failed, without the values that failed it. At most 10. */
export function issuePaths(issues: readonly { path: readonly PropertyKey[] }[]) {
  return issues
    .slice(0, 10)
    .map((issue) => issue.path.map(String).join(".") || "(root)")
    .join(",");
}
export function sameOrigin(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    throw new HttpError(403, "This request must come from this website.");
}
export function respond(data: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}
export function failure(error: unknown) {
  if (error instanceof HttpError)
    return respond(
      {
        error: error.message,
        ...(error.code ? { code: error.code } : {}),
        ...(error.errors?.length ? { errors: error.errors } : {}),
        ...(error.retryAfter !== undefined ? { retryAfter: error.retryAfter } : {}),
      },
      error.status,
      error.retryAfter !== undefined ? { "Retry-After": String(error.retryAfter) } : undefined,
    );
  console.error(
    "Content request failed",
    error instanceof Error ? error.name : "unknown",
  );
  return respond(
    {
      error:
        "Something went wrong. Your work has not been published. Please retry.",
    },
    500,
  );
}
export async function limitedForm(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader)
    throw new HttpError(400, "Choose a photograph and add its details.");
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new HttpError(413, "Keep each photograph under 12 MB.");
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return await new Request(request.url, {
      method: "POST",
      headers: { "Content-Type": request.headers.get("content-type") ?? "" },
      body: joined,
    }).formData();
  } catch {
    throw new HttpError(
      400,
      "The upload could not be read. Choose your photo and try again.",
    );
  }
}
