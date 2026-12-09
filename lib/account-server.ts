import { headers } from "next/headers";
import { requestPrincipal } from "@/lib/request/worker";
import type { AccountSnapshot } from "@/lib/account";
import { sessionCookieMode, sessionEndsInFor } from "@/lib/session-server";

// A change detector for this Site's UI, never a credential or a shared game principal.
export { accountSessionKey } from "@/lib/request/principal";

/** The signed-in account for the UI, from the same single verification as the API. */
export async function accountSnapshot(): Promise<AccountSnapshot> {
  const requestHeaders = await headers();
  const viewer = await requestPrincipal(requestHeaders);
  if (viewer.kind === "guest") return { user: null, isStaff: false, sessionKey: null };
  const ends = sessionCookieMode()
    ? { sessionEndsIn: await sessionEndsInFor(requestHeaders.get("host") ?? "", requestHeaders) }
    : {};
  return {
    ...ends,
    user: { displayName: viewer.displayName, emailVerified: viewer.emailVerified },
    isStaff: viewer.staff,
    sessionKey: viewer.sessionKey,
  };
}
