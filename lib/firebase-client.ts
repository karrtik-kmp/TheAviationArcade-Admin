"use client";
import { getApps, initializeApp } from "firebase/app";
import {
  connectAuthEmulator,
  getAuth,
  signOut,
  type Auth,
  type User,
} from "firebase/auth";
import type { Audience } from "@/lib/account";
import { sitePath } from "@/lib/paths";

let client: Promise<Auth | null> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let generation = 0;
let owner: string | null | undefined;
let signingOut = false;
/**
 * Fingerprint (JWT signature tail, not a credential) of the ID token this tab last put in the session
 * cookie. Kept in sessionStorage so a page load does not re-post an unchanged token; the cookie lives
 * no longer than the token, and a missing cookie is re-mirrored by AccountSession's forced sync.
 */
const mirrorKey = "aa-mirrored-token";
const fingerprint = (token: string | null) => token?.slice(-32) ?? null;
const readMirrored = () => {
  try {
    return sessionStorage.getItem(mirrorKey);
  } catch {
    return null;
  }
};
const writeMirrored = (value: string | null) => {
  try {
    if (value) sessionStorage.setItem(mirrorKey, value);
    else sessionStorage.removeItem(mirrorKey);
  } catch {
    // Storage blocked: the next page load just re-posts the token.
  }
};
const channel =
  typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("airplane-games-product-auth")
    : null;
const announce = (name: string) => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(name));
};
channel?.addEventListener("message", (event) => {
  if (event.data === "logout")
    void performLogout(false).catch(() => announce("aa-auth-error"));
});

export function getFirebaseClient(): Promise<Auth | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (!client)
    client = (async () => {
      type Settings = {
        configured: boolean;
        config: {
          apiKey: string;
          authDomain: string;
          projectId: string;
          appId: string;
        } | null;
        emulatorUrl: string | null;
      };
      // Public settings that do not change during a visit: fetched once per tab.
      const configKey = "aa-auth-config";
      let settings: Settings | null = null;
      try {
        settings = JSON.parse(sessionStorage.getItem(configKey) ?? "null");
      } catch {
        settings = null;
      }
      if (typeof settings?.configured !== "boolean") {
        const response = await fetch(sitePath("/api/auth/config"), { cache: "no-store" });
        if (!response.ok)
          throw new Error("Sign-in setup could not be loaded. Please retry.");
        settings = (await response.json()) as Settings;
        try {
          sessionStorage.setItem(configKey, JSON.stringify(settings));
        } catch {
          // Storage blocked: fetched again on the next page.
        }
      }
      if (!settings.configured || !settings.config) return null;
      const app =
        getApps().find((entry) => entry.name === "airplane-games") ??
        initializeApp(settings.config, "airplane-games");
      const auth = getAuth(app);
      if (settings.emulatorUrl) {
        if (
          process.env.NODE_ENV === "production" ||
          !["localhost", "127.0.0.1", "[::1]"].includes(
            window.location.hostname,
          )
        )
          throw new Error(
            "Local authentication is not available on this host.",
          );
        connectAuthEmulator(auth, settings.emulatorUrl, {
          disableWarnings: true,
        });
      }
      await auth.authStateReady();
      return auth;
    })().catch((error) => {
      client = null;
      throw error;
    });
  return client;
}
function serialize<T>(run: () => Promise<T>): Promise<T> {
  const next = queue
    .catch(() => undefined)
    .then(async () => {
      if (typeof navigator !== "undefined" && navigator.locks) {
        const result = await navigator.locks.request(
          "airplane-games-session-cookie",
          run,
        );
        return result as T;
      }
      return await run();
    });
  queue = next.catch(() => undefined);
  return next;
}
/** Sent with a deliberate sign-in so the server can choose where to land. */
export type SignInIntent = {
  audience: Audience;
  returnTo: string;
  signup?: boolean;
};
async function exchange(
  user: User | null,
  intent?: SignInIntent,
  force = false,
): Promise<string | null> {
  const idToken = user ? await user.getIdToken() : null;
  // Same token as the cookie already holds: nothing for the server to learn.
  if (idToken && fingerprint(idToken) === readMirrored() && !intent && !force)
    return null;
  writeMirrored(null);
  const response = await fetch(
    sitePath("/api/auth/session"),
    idToken
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idToken, ...intent }),
        }
      : { method: "DELETE" },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(
      body.error || "Your account session could not be updated. Please retry.",
    );
  }
  writeMirrored(fingerprint(idToken));
  const body = (await response.json().catch(() => ({}))) as {
    destination?: string;
  };
  return typeof body.destination === "string" ? body.destination : null;
}
/**
 * Mirrors the Firebase user into the session cookie. With an intent, resolves to the app path to land on.
 * Without one, an unchanged token is not sent again unless `force` is set.
 */
export async function syncFirebaseSession(
  user: User | null,
  intent?: SignInIntent,
  force = false,
): Promise<string | null> {
  if (signingOut) return null;
  const uid = user?.uid ?? null;
  if (owner !== uid) {
    owner = uid;
    generation += 1;
  }
  const ticket = generation;
  return serialize(async () => {
    if (signingOut || ticket !== generation) return null;
    const auth = await getFirebaseClient();
    if ((auth?.currentUser?.uid ?? null) !== uid) return null;
    return exchange(user, intent, force);
  });
}
async function performLogout(broadcast: boolean): Promise<void> {
  signingOut = true;
  generation += 1;
  owner = null;
  announce("aa-auth-changing");
  if (broadcast) channel?.postMessage("logout");
  let failure: unknown;
  try {
    const auth = await getFirebaseClient();
    if (auth) await signOut(auth);
  } catch (error) {
    failure = error;
  }
  try {
    await serialize(() => exchange(null));
  } catch (error) {
    failure = error;
  }
  signingOut = false;
  if (failure) {
    announce("aa-auth-error");
    throw failure;
  }
  announce("aa-auth-changed");
}
export function logoutFirebase(): Promise<void> {
  return performLogout(true);
}
