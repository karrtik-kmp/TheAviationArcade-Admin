import { firebaseSettings } from "@/lib/firebase-config";
import { verifyFirebaseToken } from "@/lib/firebase-verifier";
import { productCookieName, localAuthHost } from "@/lib/product-auth";
import { Bearer, isStaffIdentity } from "@/lib/request/principal";
import { rolesOf } from "@/lib/request/worker";
import { isDemoPrincipal } from "@/lib/demo-server";
import { afterSignIn, audiences, type Audience } from "@/lib/account";
import { decodeJwt, decodeProtectedHeader } from "jose";
import { authSessionKind } from "@/lib/auth-policy";
import { setting } from "@/lib/settings";
import { clearLines } from "@/lib/session-cookies";
import { createSession, SignInRefusal } from "@/lib/session-signin";
import {
  cookieEnv,
  revokeFamilyQuietly,
  revokeForSignOut,
  signInDeps,
} from "@/lib/session-server";
export const dynamic = "force-dynamic";
function reply(data: unknown, status = 200, cookie?: string | string[]) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  for (const line of cookie === undefined ? [] : [cookie].flat()) headers.append("Set-Cookie", line);
  return Response.json(data, { status, headers });
}
const sessionCookieMode = () => authSessionKind(setting("AUTH_SESSION_KIND")) === "session-cookie";
function originMatches(request: Request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}
const intentKeys = new Set(["idToken", "refreshToken", "audience", "returnTo", "signup"]);
function validBody(body: unknown): body is {
  idToken: string;
  refreshToken?: string;
  audience?: Audience;
  returnTo?: string;
  signup?: boolean;
} {
  if (!body || typeof body !== "object") return false;
  const value = body as Record<string, unknown>;
  return (
    typeof value.idToken === "string" &&
    (value.refreshToken === undefined ||
      (typeof value.refreshToken === "string" && value.refreshToken.length > 0 && value.refreshToken.length <= 4096)) &&
    Object.keys(value).every((key) => intentKeys.has(key)) &&
    (value.audience === undefined ||
      Object.hasOwn(audiences, value.audience as string)) &&
    (value.returnTo === undefined || typeof value.returnTo === "string") &&
    (value.signup === undefined || typeof value.signup === "boolean")
  );
}
function cookie(value: string, host: string, maxAge: number) {
  return `${productCookieName(host)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${localAuthHost(host) ? "" : "; Secure"}`;
}
export async function POST(request: Request) {
  if (!originMatches(request))
    return reply({ error: "Sign in from this website." }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return reply({ error: "A JSON sign-in request is required." }, 415);
  const host = new URL(request.url).host;
  try {
    const settings = firebaseSettings(host);
    if (!settings.configured || !settings.config)
      return reply(
        { error: "Email and Google sign-in are awaiting Firebase setup." },
        503,
      );
    const reader = request.body?.getReader();
    if (!reader) return reply({ error: "An ID token is required." }, 400);
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      size += result.value.byteLength;
      if (size > 16384) {
        await reader.cancel();
        return reply({ error: "The sign-in request is too large." }, 413);
      }
      chunks.push(result.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of chunks) {
      bytes.set(part, offset);
      offset += part.length;
    }
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (!validBody(body))
      return reply({ error: "An ID token is required." }, 400);
    try {
      decodeProtectedHeader(body.idToken);
      decodeJwt(body.idToken);
    } catch {
      return reply(
        { error: "Your sign-in could not be verified. Please sign in again." },
        401,
      );
    }
    const user = await verifyFirebaseToken(body.idToken, {
      projectId: settings.config.projectId,
      emulator: !!settings.emulatorUrl,
    });
    const productUser = {
      ...user,
      displayName: user.fullName?.trim().slice(0, 120) || "Account",
    };
    // Only a deliberate sign-in asks where to go; background cookie refreshes don't.
    const demo = isDemoPrincipal(productUser);
    if (sessionCookieMode()) return await signInWithSessionCookie(host, body, user, productUser, demo);
    const destination = body.audience
      ? afterSignIn({
          audience: body.audience,
          returnTo: body.returnTo,
          signup: body.signup,
          principal: {
            signedIn: true,
            displayName: productUser.displayName,
            emailVerified: user.emailVerified,
            // Staff comes from the account's backend roles, read with its own token.
            staff: !demo && isStaffIdentity(user, demo, await rolesOf(new Bearer(body.idToken), user)),
            demo,
          },
        })
      : undefined;
    return reply(
      { signedIn: true, ...(destination ? { destination } : {}) },
      200,
      cookie(
        body.idToken,
        host,
        Math.max(
          0,
          Math.min(3600, user.expiresAt - Math.floor(Date.now() / 1000)),
        ),
      ),
    );
  } catch (error) {
    const unavailable =
      error instanceof TypeError ||
      (error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ERR_JWKS_TIMEOUT");
    return reply(
      {
        error: unavailable
          ? "The sign-in service is unavailable. Please retry."
          : "Your sign-in could not be verified. Please sign in again.",
      },
      unavailable ? 503 : 401,
    );
  }
}
/** Plan "Sign-in order" from the account checks on: refresh-token exchange, session cookie, family, landing page. */
async function signInWithSessionCookie(
  host: string,
  body: { idToken: string; refreshToken?: string; audience?: Audience; returnTo?: string; signup?: boolean },
  user: Awaited<ReturnType<typeof verifyFirebaseToken>>,
  productUser: { displayName: string },
  demo: boolean,
) {
  if (!body.refreshToken) return reply({ error: "A refresh token is required." }, 400);
  let signed;
  try {
    signed = await createSession(await signInDeps(host), { idToken: body.idToken, refreshToken: body.refreshToken, identity: user });
  } catch (error) {
    if (error instanceof SignInRefusal) return reply({ error: error.message }, error.status);
    throw error;
  }
  let destination;
  if (body.audience) {
    // Roles are read with the new session cookie: a Backend 401 means it does not accept it (e.g. not on S1 yet).
    const roles = demo ? undefined : await rolesOf(new Bearer(signed.session), user);
    if (roles?.status === "signed-out") {
      if (signed.familyId) await revokeFamilyQuietly(signed.familyId);
      console.error("[auth] sign-in refused outcome=backend-401 code=roles");
      return reply({ error: "The sign-in service is unavailable. Please retry." }, 503);
    }
    destination = afterSignIn({
      audience: body.audience,
      returnTo: body.returnTo,
      signup: body.signup,
      principal: {
        signedIn: true,
        displayName: productUser.displayName,
        emailVerified: user.emailVerified,
        staff: !demo && !!roles && isStaffIdentity(user, demo, roles),
        demo,
      },
    });
  }
  return reply({ signedIn: true, ...(destination ? { destination } : {}) }, 200, signed.cookies);
}
export async function DELETE(request: Request) {
  if (!originMatches(request))
    return reply({ error: "Sign out from this website." }, 403);
  if (sessionCookieMode()) {
    const host = new URL(request.url).host;
    try {
      await revokeForSignOut(host, request.headers.get("cookie") ?? "");
    } catch {
      console.error("[auth] sign-out revoke-failed code=setup");
    }
    return reply({ signedOut: true }, 200, clearLines(cookieEnv(host)));
  }
  return reply(
    { signedOut: true },
    200,
    cookie("", new URL(request.url).host, 0),
  );
}
