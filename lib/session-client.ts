"use client";
/** Session-cookie mode in the browser (plan S4): the exchange, sign-out and the cross-tab nudge. No Firebase SDK here. */
import { signInBody } from "@/lib/auth-client-logic";
import { sitePath } from "@/lib/paths";

const channelName = "aa-admin-auth";
type AuthMessage = "signed-in" | "signed-out";

/** Tells other tabs to re-check `/api/account`; they never write. Without BroadcastChannel the focus check covers it. */
export function broadcastAuth(message: AuthMessage) {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(channelName);
  channel.postMessage(message);
  channel.close();
}
export function listenAuth(onMessage: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(channelName);
  channel.onmessage = onMessage;
  return () => channel.close();
}

/** A failed exchange; the message is the server's own and is safe to show. */
export class SessionExchangeError extends Error {}

/** Posts the sign-in once. Resolves to the landing path, if the server chose one. */
export async function postSessionCookie(
  credentials: { idToken: string; refreshToken: string },
  intent: Record<string, unknown>,
): Promise<string | null> {
  const response = await fetch(sitePath("/api/auth/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(signInBody("session-cookie", credentials, intent)),
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string; destination?: string };
  if (!response.ok)
    throw new SessionExchangeError(body.error || "Your account session could not be updated. Please retry.");
  broadcastAuth("signed-in");
  return typeof body.destination === "string" ? body.destination : null;
}

/** Clears the cookies and revokes the refresh family (the server does both). Same events as the id-token sign-out. */
export async function logoutSessionCookie(): Promise<void> {
  window.dispatchEvent(new Event("aa-auth-changing"));
  try {
    const response = await fetch(sitePath("/api/auth/session"), { method: "DELETE" });
    if (!response.ok) throw new Error("Your account session could not be cleared. Please retry.");
  } catch (error) {
    window.dispatchEvent(new Event("aa-auth-error"));
    throw error;
  }
  broadcastAuth("signed-out");
  window.dispatchEvent(new Event("aa-auth-changed"));
}
