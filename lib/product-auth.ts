import { AUTH_POLICY } from "./auth-policy.ts";
import type { FirebaseTokenIdentity } from "@/lib/firebase-verifier";

export type ProductUser = FirebaseTokenIdentity & { displayName: string };
function developmentBuild(): boolean {
  return typeof import.meta.env !== "undefined" && import.meta.env.DEV === true;
}
/** `development` is injectable for tests (plain node has no import.meta.env); the build's own flag by default. */
export function localAuthHost(host: string, development = developmentBuild()) {
  try {
    return (
      development &&
      ["127.0.0.1", "localhost", "::1"].includes(
        new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, ""),
      )
    );
  } catch {
    return false;
  }
}
export function productCookieName(host: string, development?: boolean) {
  const { local, hosted } = AUTH_POLICY.cookies.idToken;
  return localAuthHost(host, development) ? local : hosted;
}
/** Cookie names of the `session-cookie` mode, local or hosted by the same rule as `productCookieName`. */
export function sessionCookieNames(host: string, development?: boolean) {
  const key = localAuthHost(host, development) ? "local" : "hosted";
  const { session, refresh, meta } = AUTH_POLICY.cookies;
  return { session: session[key], refresh: refresh[key], meta: meta[key] };
}
/** The old ID-token cookie to clear once on a hosted host; null locally, where `aa_session` is the website's. */
export function legacyCookieToClear(host: string, development?: boolean) {
  return localAuthHost(host, development) ? null : AUTH_POLICY.cookies.idToken.hosted;
}
