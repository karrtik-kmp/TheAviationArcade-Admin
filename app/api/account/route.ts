import { accountSnapshot } from "@/lib/account-server";
import { clearCookiesFor } from "@/lib/session-server";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const snapshot = await accountSnapshot();
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
      "X-Content-Type-Options": "nosniff",
    });
    // A guest that still sends a session cookie (e.g. revoked at the Backend): pages cannot clear it, so this does.
    if (!snapshot.user && /(^|;\s*)(__Host-)?aa_admin_session=/.test(request.headers.get("cookie") ?? ""))
      for (const line of clearCookiesFor(request)) headers.append("Set-Cookie", line);
    return Response.json(snapshot, { headers });
  } catch {
    return Response.json(
      { error: "Your account status could not be checked. Please try again." },
      {
        status: 503,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
