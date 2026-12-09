/**
 * The Admin's only use of firebase-admin: minting a session cookie and reading the account. Server-only: import it
 * from route handlers and `proxy.ts`, never from a client component (tests/build-output.test.mjs checks the chunks).
 * Verification of the cookie is NOT done here (lib/firebase-verifier.ts), because verifySessionCookie reports
 * "Google unreachable" the same way as a forged cookie.
 */
import { cert, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth, type UserRecord } from "firebase-admin/auth";
import { firebaseSettings } from "@/lib/firebase-config";
import { setting } from "@/lib/settings";

const APP_NAME = "aa-admin-session";
let app: App | null = null;

/**
 * The named app, created on first use. `host` runs the D7 emulator guard (firebaseSettings throws unless the
 * emulator is local development with a demo- project). The emulator needs no credential; everything else needs
 * the service account file, whose checks (type, project, mode) are start refusals in scripts/node-server.mjs.
 */
function adminApp(host: string): App {
  const settings = firebaseSettings(host);
  if (!settings.configured || !settings.config) throw new Error("Firebase is not configured.");
  if (app) return app;
  const projectId = settings.config.projectId;
  if (settings.emulatorUrl) {
    app = initializeApp({ projectId }, APP_NAME);
  } else {
    const file = setting("FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE");
    if (!file) throw new Error("FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE is not set.");
    app = initializeApp({ credential: cert(file), projectId }, APP_NAME);
  }
  return app;
}

function adminAuth(host: string): Auth {
  return getAuth(adminApp(host));
}

/** A Firebase session cookie for a verified ID token; `expiresInMs` is 5 minutes to 2 weeks (we ask for 24 h). */
export function createSessionCookie(idToken: string, expiresInMs: number, host: string): Promise<string> {
  return adminAuth(host).createSessionCookie(idToken, { expiresIn: expiresInMs });
}

/** The account record: `disabled` and `tokensValidAfterTime` are the revocation checks. */
export function getUser(uid: string, host: string): Promise<UserRecord> {
  return adminAuth(host).getUser(uid);
}
