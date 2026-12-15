/** The production TokenVerifier: Firebase ID tokens or session cookies checked against Google's keys (or the local emulator). */
import { decodeJwt, decodeProtectedHeader, type JWTVerifyGetKey } from "jose";
import {
  verifyFirebaseSessionCookie,
  verifyFirebaseToken,
  type FirebaseTokenOptions,
} from "../firebase-verifier.ts";
import { AuthUnavailable, type TokenVerifier } from "./principal.ts";

/**
 * True when Google's signing keys could not be fetched (network error, timeout, or a non-200 / unparseable key-set
 * answer, which jose throws as a plain JOSEError), so the token is unchecked rather than invalid.
 */
export function authServiceDown(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  return code === "ERR_JWKS_TIMEOUT" || code === "ERR_JOSE_GENERIC";
}

type Verify = typeof verifyFirebaseToken;

function verifierFor(verify: Verify, options: FirebaseTokenOptions, keys?: JWTVerifyGetKey): TokenVerifier {
  return {
    async verify(token) {
      try {
        decodeProtectedHeader(token);
        decodeJwt(token);
      } catch {
        return null;
      }
      try {
        return await verify(token, options, keys);
      } catch (error) {
        if (authServiceDown(error)) throw new AuthUnavailable();
        return null;
      }
    },
  };
}

export function firebaseTokenVerifier(options: FirebaseTokenOptions): TokenVerifier {
  return verifierFor(verifyFirebaseToken, options);
}

/** `AUTH_SESSION_KIND=session-cookie`. `keys` is a test seam; production uses Google's session-cookie certificates. */
export function firebaseSessionCookieVerifier(options: FirebaseTokenOptions, keys?: JWTVerifyGetKey): TokenVerifier {
  return verifierFor(verifyFirebaseSessionCookie, options, keys);
}
