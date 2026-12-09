# Account and authentication flow review

Updated 2026-10-23. The initial audit at `69176cd` found that hosting authentication
had been mistaken for a complete product account journey. Two Luna audits and a
6.1 Sol medium review informed the correction. The user then selected Firebase
email/password and Google, and confirmed Callsign as the community player name tag.

## Implemented correction

| Surface                 | Current behavior                                                                                                | Remaining scope                                                            |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Product sign-in         | Email/password registration and sign-in, Google popup, password reset, email verification and resend            | Live Google account consent is a human check; emulator Google is simulated |
| Shared account controls | Desktop/mobile account menu, private display name, My account, My submissions, permitted editor link and logout | Authoritative game-account linkage                                         |
| Photographers           | Safe category/game return path, own proposal list, private photos, requested changes and owner revisions        | Public-launch onboarding, retention and deletion policy                    |
| Admin                   | Verified Firebase email plus server allowlist, explicit non-staff denial, account controls and logout           | Capability roles and enforced MFA                                          |
| Community / players     | Existing Callsign is the agreed public player name tag; account page explains pending linkage                   | Shared game principal, linking/recovery and Callsign claim service         |

Product identity remains separate from any hosting access gate. The direct Cloudflare
preview is publicly viewable; its private account and editorial actions still require
Firebase authentication. Product routes ignore hosting identity headers. No
“Sign in with ChatGPT” product action remains.

Editors sign in at `/admin/sign-in`; photographers and players share `/sign-in` and
pick their role there (preselected from `as` or the safe return destination). All use
the same website Firebase identity. `/sign-in?return_to=/admin` forwards to the admin
page. Neither the page nor the chosen role confers staff access.
The player area has sample data only and always shows app profile linking as
coming soon. It does not claim shared Unity identity or fabricate a linked date.

`SITE_BASE_PATH` is the build-time prefix for these routes. The role browser suite
passes seven workflows under the colliding `/play` prefix, including verification,
filter returns, role denial and logout. See `docs/evidence/role-auth/qa.json` and
README.md for commands and limits.

## Identity and session contract

- The server verifies Firebase tokens against the configured project, issuer,
  audience and fixed Google signing keys. Only password and Google providers are accepted.
- Content ownership uses `firebase:<projectId>:<uid>`. Editable names, contact email
  and photo credit cannot establish ownership or staff access. Legacy host-owned
  records are not reassigned by email.
- A verified session is stored in an HttpOnly, SameSite cookie with a lifetime
  bounded by token expiry and one hour. Production cookies use Secure and the
  `__Host-` prefix. Mutating auth requests require the same Origin.
- The shared account provider revalidates on identity/focus changes. Generation
  guards discard stale responses; a server-checked account fingerprint fences
  private requests. An account change cannot automatically retry a write.
- Client session exchanges and logout are serialized. Web Locks coordinate tabs
  where supported; the fallback only serializes inside each tab.
- Unsaved drafts survive ordinary revalidation in memory, with actions blocked
  until the account is confirmed. Lost/changed access clears private state. Draft
  versions are captured on open so a refetch cannot hide a concurrent-edit conflict.

## Session-cookie mode (T36 A2-A4, as built 2026-12-09)

Switch: `AUTH_SESSION_KIND` (`lib/auth-policy.ts`). Unset or `id-token` is the flow above, unchanged. `session-cookie`
is below. The server reads the setting per request; the browser learns the mode from `/api/auth/config`. Plan:
[SESSION_COOKIES_PLAN.md](SESSION_COOKIES_PLAN.md). Keys and rotation: [FIREBASE_SETUP.md](FIREBASE_SETUP.md).

Cookies (hosted host, `__Host-` prefix; a local dev host drops the prefix and the `Secure` flag). All are `HttpOnly`,
`SameSite=Lax`, `Path=/`.

| Cookie | Holds | Max-Age |
|---|---|---|
| `__Host-aa_admin_session` / `aa_admin_session` | Firebase session cookie, 24 h (`exp - iat` more than 24 h is refused) | its own `exp` |
| `__Host-aa_admin_refresh` / `aa_admin_refresh` | Opaque 256-bit token, replaced on every use | min(2 days, time to the absolute limit) |
| `__Host-aa_admin_session_meta` / `aa_admin_session_meta` | `familyId` + absolute limit (epoch seconds), HMAC-signed, no secret | as the refresh cookie |

The old `__Host-aa_session` is cleared once at sign-in on a hosted host. `aa_session` is never cleared locally: it is
the website's.

### Sign-in (`POST /api/auth/session`, `lib/session-signin.ts`)

1. `Origin` must match; JSON body at most 16 KB; the body must hold `idToken` and (this mode) `refreshToken`.
2. The ID token is verified (project, issuer, audience, signature, password or `google.com` only).
3. `getUser`: not disabled, `auth_time` not before `tokensValidAfterTime`. A failed `getUser` is 503.
4. `auth_time` within 300 s of now, else 401 "Sign in again to continue." This rule applies only to this posted token.
5. The posted Firebase refresh token is exchanged once at securetoken; its `user_id` must equal the ID token's `sub`.
6. `createSessionCookie` (24 h).
7. The refresh family is registered at the Backend (`POST /v1/me/admin-refresh-families`, the new session cookie as
   bearer). The Firebase refresh token is stored there, encrypted (AES-256-GCM) under `ADMIN_REFRESH_KEY_FILE`.
   Backend 401 or 409: no cookie, 503. Any other failure (unreachable, 5xx, 403): session cookie only, no refresh
   cookie, logged `code=register_<status>`; the editor signs in again after 24 h.
8. With an `audience`, roles are read with the **new session cookie**. A Backend 401 there: the just-registered family
   is revoked, no cookie is set, 503. Roles unavailable: cookies are set and the normal gate decides.

The session route never renews: sign-in replaces old cookies and sign-out must work during a Backend outage.

### Renewal (`proxy.ts`, `lib/session-renewal.ts`)

- **Trigger:** a valid-looking refresh cookie (43 chars, 32 bytes) and a session cookie that is missing, unreadable,
  expired or has under 2 h left. Every page and API path goes through `proxy.ts` except `/api/auth/session`.
- **Single-flight:** one run per old-token hash in the process. The successor is derived
  (`HMAC(HKDF(refreshKey), oldToken)`), so a second tab inside the 60 s grace window computes the same cookie.
- **Steps:** the Backend's `rotate` (uid, family, envelope, absolute limit) -> decrypt, with the uid in the AAD ->
  securetoken exchange (uid must match) -> if Google sent a new refresh token, `envelope` update at the Backend ->
  verify the new ID token -> absolute bound on `auth_time` (14 days) and `getUser` checks -> `createSessionCookie`.
- **Request header override:** the new session cookie is put into the request's `cookie` header, so the page or route
  that follows sees it; the response carries the `Set-Cookie` lines. Pages and `resolvePrincipal` stay read-only.
- **After `rotate` has committed, every reply carries the successor refresh and meta cookies, a 503 included.**
  Before it, a 503 carries none.
- **Definitive (guest, three cookies cleared, family revoked by `familyId` unless the Backend ended it):** securetoken
  400 `TOKEN_EXPIRED`, `USER_DISABLED`, `USER_NOT_FOUND`, `INVALID_REFRESH_TOKEN`; Backend 401 `idle_expired`,
  `absolute_expired`, `revoked`, `unknown`, `reused`; and the Admin's own: `envelope_undecryptable`, `uid_mismatch`,
  `invalid_id_token`, `absolute_expired`, `TOKENS_REVOKED`.
- **Outage (503, `Retry-After: 10`, cookies kept):** securetoken 4xx other than the four, 5xx, network, timeout; the
  Backend unreachable or any non-401 error; an internal 404 (configuration); `getUser` or `createSessionCookie`
  failing; Google's certificates unreachable. Never a guest.
- **503 shapes:** `/api/*` gets JSON `{ error, retryAfter }`; a page gets a small HTML page ("Your work is safe").
  Both carry the security headers and `Cache-Control: no-store`.
- After renewal, `proxy.ts` also checks that the session cookie can be verified at all. If Google's session-cookie
  certificates are unreachable, that is a 503 for pages and API alike (the plan had it only in the verifier).

### Every request and sign-out

- `dispatch` runs `sameOrigin` for every method but GET and HEAD **before** the principal: a cross-origin write is 403
  with no Backend call.
- `resolvePrincipal` verifies the session cookie (Google X.509 keys, RS256, `exp - iat` at most 24 h, `iat` at most
  60 s ahead) and sends it to the Backend as `Authorization: Bearer`.
- **Backend 401** on the roles read means guest (`readOwnRoles` -> `signed-out`), in both modes. A 401 reply from the
  API clears the three cookies whenever the mode is `session-cookie` (also the plain "Sign in to continue." 401). A
  page cannot set cookies while rendering, so a page that shows guest does not clear them; the next API 401 does.
- **Sign-out** (`DELETE /api/auth/session`): `Origin` check, revoke the family named by a valid meta cookie at the
  Backend, clear all three cookies. If the revoke fails it is logged and the cookies are cleared anyway; the family
  then dies at its 2-day idle limit. Without a valid meta cookie there is no family to revoke. Firebase's
  `revokeRefreshTokens` is not called and there is no "sign out of all devices".
- `/api/account` adds `sessionEndsIn` (seconds to the absolute limit, from the meta cookie) in this mode.

### The browser (`lib/auth-mode.ts`, `lib/session-client.ts`, `AccountSession.tsx`, `AuthForm.tsx`)

- The mode comes from `/api/auth/config`, fetched once per page load. It is not kept in `sessionStorage`, so a
  restart in the other mode takes effect on the next load.
- **`id-token` mode:** as before: the Firebase SDK stays signed in, `onIdTokenChanged` mirrors the ID token to the
  server (Web Locks, owner/generation tickets), "cookie gone, mirror once more".
- **`session-cookie` mode:** `AuthForm` signs in with the SDK, posts `idToken` + `refreshToken`, then signs the
  in-memory Firebase user out. No mirror, no `onIdTokenChanged`. `AccountSession` asks `/api/account` on load, focus,
  `pageshow` and visibility, and treats a changed `sessionKey` as an account change (drafts dropped, 409 on stale
  writes, as before). Other tabs hear `signed-in` / `signed-out` on a BroadcastChannel (`aa-admin-auth`) and re-check;
  they never write. The old `firebaseLocalStorageDb` is deleted once, in this mode only.
- `AuthForm` still imports the Firebase SDK statically; it reaches only the sign-in route's chunk, not the desks.
- **Sign-up:** the verification link returns to `/admin/sign-in?verified=1` ("Email confirmed. Sign in again to
  continue."). The gate shows "Sign in again to confirm your email" for an active admin whose cookie still says
  `emailVerified: false`.
- **Banner (D13):** a `role="status"` notice appears 15 minutes before the **absolute** limit (14 days after
  sign-in), from `sessionEndsIn`, with the end time fixed at first show so it is announced once. A 401 still clears
  private data and drafts (`blockAccess`); it now happens only after 2 days unused, at the absolute limit, or on
  revocation, reuse detection or sign-out.
- No COOP header is set (the Google popup needs `window.opener`).

### Logs

One line per event with the prefix `[auth]` and `key=value` words: `sign-in`, `renewal`, `sign-out`,
`session-check`, `REFRESH_REUSE`, `revoke-failed`. Fields: `outcome`, `code`, `uid` (first 12 hex of SHA-256 of the
uid), `ms`. Values are cut to `[\w.:-]` and 64 characters. No token, cookie, ciphertext or key is logged.

### Not verified yet (A6)

Run so far: unit and stub tests, a smoke of the built server against a stub Backend, and an emulator browser walk
(sign-in and sign-out in both modes; Backend unreachable, so session-only). **Not verified:**

- Real Google sign-in, real securetoken and real firebase-admin against `airplane-games-9fe1e`.
- The renewal round trip against the real Backend (rotate, envelope update, reuse after the window, revoke).
- `createSessionCookie` called at renewal with an ID token whose `auth_time` is days old. The plan assumes Firebase
  does not enforce 5 minutes there.
- Whether securetoken returns a new `refresh_token` in production; whether a disabled account is refused at renewal.
- The banner, the gate copy, cross-tab sign-out, two tabs renewing at once, a flag flip both ways.
- The Backend's rule that a session cookie of 24 h or less has `admin` authority and a longer one does not, with a
  real cookie.

## Requirements retained

The original [website requirements](C:/Unity/Projects/AviationArcade_v2/docs/website/WEBSITE_REQUIREMENTS.md:172)
and [client shared-account ruling](C:/Unity/Projects/AviationArcade_v2/docs/implementation/CLIENT_FEEDBACK_BACKLOG.md:595)
still require one app/web account. Website Firebase setup alone does not amend the
frozen game contract or link a device-bound Callsign. [ADR-0006](C:/Unity/Projects/AviationArcade_v2/docs/architecture/ADR-0006-account-identity.md:3)
remains Proposed for the wider topology, guests, linking, merging, migration and recovery policies.

Callsign is a public attribute, never a credential. Do not build a competing website
registry. Photographer credit may differ from Callsign; private contact details must
not become public account identity. Staff privileges must never be self-selected.

## Verification and limits

The complete unit suite passes 43 checks. The earlier full Firebase browser/emulator run recorded
13 passes and one skipped Google provider check, including actual registration, verification, password reset and logout,
plus distinct-contributor isolation and stale-account mutation rejection. Google
SDK loading is blocked by the local harness; its popup did not complete. No live
Google sign-in or real email delivery is claimed. Saved results are in `docs/evidence`.

Local evidence does not prove shared Unity identity, immediate token revocation,
capability roles or MFA. Already-issued JWTs remain valid until expiry unless an
additional revocation service is introduced. See [security review](SECURITY_REVIEW.md)
and [Firebase setup](FIREBASE_SETUP.md).
