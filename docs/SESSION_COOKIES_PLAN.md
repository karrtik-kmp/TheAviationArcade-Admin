# Plan: Firebase session cookies for Admin sign-in

**Status:** decided 2026-11-30, after the review gate (2026-11-27, all four reviewers **approve with changes**,
folded in) and the user's answers (2026-11-30). The user's renewal design (D14) replaces the website plan's
"no server-held refresh token" for the Admin; it went through a second review round (see "Review").
**Built 2026-12-09 on `feat/a3-desks`: A2 (`66eabf5`), A3 (`4a3e345`), A4 (`2794606`) and A5 (docs).** Off unless
`AUTH_SESSION_KIND=session-cookie`. **Still open:** A0 (the user's keys and Authorized domains), A1 on live, A6
(emulator + Backend walk, `dev.admin.`, live). Where the build chose differently from the plan, a "Built:" note sits
next to the plan text.
**Why:** the user asked (2026-11-27, "update the admin with this too") to move the Admin to the same documented
Firebase session-cookie flow as the website.
**Brief:** `../docs/briefs/admin-session-cookies.md`. **Reference plan:** `../website/docs/SESSION_COOKIES_PLAN.md`
(website commit `adb6e58`, review gate passed, every default accepted by the user 2026-11-27); it is step S6 there.
**Backend:** `../docs/briefs/backend-session-cookie-credential.md` (item 3 needs the D1 correction below) and the new
`../docs/briefs/backend-admin-refresh-tokens.md` (D14). Both go to the Backend session through the website session,
which owns the first brief.

Everything the website plan decides applies here unless this plan says otherwise. "As the website" means: read that
plan's section; it is not repeated.

## Today (same as the website)

The Admin's auth is a copy of the website's (README "Copied common modules"): `lib/firebase-client.ts`,
`lib/request/principal.ts` and `app/api/auth/session/route.ts` are byte-identical to the website's;
`lib/firebase-verifier.ts` differs only in the provider list (no Apple); `components/AccountSession.tsx` differs in
the same-user check (no signed-out-visitor branch). `router.ts` and `AccessGate` already differ on purpose.

1. The Firebase client SDK (`getAuth`, IndexedDB) signs in with email/password or the Google popup (`AuthForm.tsx`;
   the form also has sign-up and password reset).
2. `syncFirebaseSession` posts the raw ID token to `POST /api/auth/session`, serialized by Web Locks and
   owner/generation tickets; `mirrored` skips unchanged tokens.
3. The route verifies it with `jose` and stores **that ID token** as `__Host-aa_session` (`aa_session` on a local
   dev host, `lib/product-auth.ts`), `Max-Age` ≤ 1 h. With an `audience`, it reads roles with the same token to pick
   the landing page.
4. `resolvePrincipal` verifies the cookie per request and wraps it in `Bearer`; every Backend call
   (`lib/request/*-routes.ts`, `roles.ts`, `store.ts`, `audit.ts`) sends it as `Authorization: Bearer`.
5. `AccountSession.tsx` re-mirrors from IndexedDB on focus/pageshow/visibility (`onIdTokenChanged`, "cookie gone,
   mirror once more").
6. Any 401 in a desk runs `blockAccess` (`AdminApp.tsx:223`): `clearPrivateData()` (`drafts.reset()`),
   `reportAccess(401)` → guest, and the gate replaces the workspace (`AdminApp.tsx:740`, "Private editorial data was
   cleared and pending writes were stopped"). Unsaved drafts are lost on purpose.

Same costs as the website: a guest flash after an hour away, two stores to reconcile, **no revocation** — for the
Admin this matters more: a disabled staff account keeps driving `/v1/admin/*` until its token expires.

## Target

The website plan's Target 1–7, with these values and the renewal in D14:

- **Providers** in the claim rules: `password` and `google.com` only.
- **Session cookie:** `createSessionCookie(idToken, { expiresIn: 24 h })` (D1), stored as
  `__Host-aa_admin_session; HttpOnly; Secure; SameSite=Lax; Path=/` on a hosted admin host, `aa_admin_session` on a
  local dev host (D12). `Max-Age` from the cookie's decoded `exp`. Size refusal > 4000 B per `Set-Cookie` line.
- **Refresh cookie (D14):** `__Host-aa_admin_refresh; HttpOnly; Secure; SameSite=Lax; Path=/`,
  `aa_admin_refresh` locally; an opaque 256-bit value, `Max-Age` 2 days, replaced on every use. `Lax`, not
  `Strict`, so a top-level arrival from a link (D8's email, the website) can renew; renewal only sets cookies, and
  every non-GET still needs `sameOrigin` (D6). With it, the signed companion cookie `__Host-aa_admin_session_meta`.
- **Sign-in order:** verify the ID token → claim rules → `getUser` (not disabled, `auth_time` ≥
  `tokensValidAfterTime`) → `auth_time` within 300 s → check the posted Firebase refresh token (D14) →
  `createSessionCookie` → register the refresh family at the Backend → (with an `audience`) read roles **with the new
  session cookie** for the landing page. If the roles read or the registration gets a **Backend 401** (e.g. the
  Backend is not on S1 yet): set no cookie, answer 503. If the roles read is `unavailable`: set the cookies, leave
  the landing page to the normal `/admin` gate. In `id-token` mode: today's flow, no refresh cookie.
- **Every request:** `jose` verify of the session cookie (session issuer, X.509 keys, RS256, fail closed), plus
  `exp − iat ≤ 24 h` and `iat` ≤ now + 60 s. The verifier plugs in at `lib/request/firebase-token-verifier.ts` (the
  existing `AuthUnavailable` mapping), so D3's 503 path is ported there. An expired or nearly expired session cookie
  with a refresh cookie present is renewed in `proxy.ts` before the request reaches a page or route (D14).

## Decisions

Taken from the website plan as they stand: **D3** (revocation and failure: 503 + `Retry-After` on outage, never
guest; Backend 401 → guest + cookies cleared; 4 s timeouts), **D4** (credentials), **D6** (`sameOrigin` on every
non-GET), **D7** (emulator guard), **D9** (old cookies cleared, `firebaseLocalStorageDb` deleted once), **D10**
(`AUTH_SESSION_KIND`). Below: what the Admin sets differently or adds.

| # | Decision | Choice | Why |
|---|---|---|---|
| D1 | Session length | **Session cookie 24 hours** (user 2026-11-30), renewed silently by D14. The Admin refuses its own cookie if `exp − iat` > 24 h. **At the Backend the cap is keyed to authority, not path** (user 2026-11-30): a session cookie with `exp − iat` > 24 h never gets `admin`-role authority on any route; owner-scoped photographer actions keep accepting the website's 5-day cookie (the website's photographer desk calls `/v1/admin/media*` and `/v1/admin/accounts/…/roles/…`, `website/lib/request/media-routes.ts:260–336`, `roles.ts:159–164`) | Staff cookies drive every staff action; revocation (D3) and the 2-day idle limit (D14) bound the rest. Accepted limit: any holder of `createSession` (the website's key too, same `aviation` user) can mint a 24-hour cookie; lifetime is what tells the two sites' cookies apart |
| D2 | What the Backend gets | The session cookie as `Authorization: Bearer` on `GET /v1/me/roles` and the `/v1/admin/*` prefixes below; providers password / google.com | As the website's D2 |
| D3a | Revocation needs the Backend | In `session-cookie` mode the server **refuses to start unless `ROLES_SOURCE=backend`** (start refusal in `scripts/node-server.mjs`). Local mock-role testing keeps working in `id-token` mode | With mock roles no request reaches the Backend, so nothing would check revocation |
| D3b | Backend 401 in one place | `readOwnRoles` gets its own case for a `BackendError` 401 (today `unavailable` → 503 `ROLES_UNAVAILABLE`, `roles.ts:126`, `router.ts:72`): it means guest. `dispatch`'s `failure()` attaches the clearing `Set-Cookie` lines (session + refresh) to every `SIGNED_OUT` reply, so each desk's 401 → `SIGNED_OUT` mapping (`audit-routes.ts:41`, `faq-routes.ts:58`, `media-routes.ts:65`, `role-routes.ts:46`, `store-routes.ts:46`, …) clears without per-desk code. Pages: `AuthUnavailable` from `currentPrincipal` (`lib/access.ts:25`) answers 503 + `Retry-After`, not a generic 500 | A cleared cookie and a guest answer must agree |
| D4 | Credentials | As the website, with the Admin's **own** service account `admin-session` (one key per site) and the same custom role. File `/var/www/dev.admin.playairplanegames.com/envVar/firebase-admin-session.json` (live: `admin.`), setting `FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE`. Plus D14's `ADMIN_REFRESH_KEY_FILE` (32 random bytes, same `install … 0640`) and `FIREBASE_SERVER_API_KEY` (server-only, restricted to the Token Service API, no referrer restriction). **Start refusals only when `AUTH_SESSION_KIND=session-cookie`** (missing file, not `service_account`, wrong `project_id`, readable by others `mode & 0o007`, refresh key not exactly 32 bytes, server API key missing); any `AUTH_SESSION_KIND` other than unset, `id-token` or `session-cookie` refuses. `startupProblems(env)` stays pure; file checks in a separate function taking a file reader, so `tests/node-hosting.test.mjs` stays hermetic. All keys in `SETTING_KEYS` and `web.env.example` (file settings commented out) | Both `admin` and `devadmin` deploy the same `main` zip; an unconditional refusal would crash-loop live before its key exists |
| D5 | Sign-out | Clears all three cookies **and revokes the refresh family at the Backend by `family_id`** (from the companion cookie, D14). If that call fails, the cookies are still cleared and the failure is logged; the family then dies at its 2-day idle limit. Still no Firebase `revokeRefreshTokens` and no "sign out of all devices" (website D5) | A refresh family must not outlive a deliberate sign-out |
| D8 | Email verified after sign-up | As the website, adapted: no account page, so `ActionCodeSettings.url` = `location.origin + sitePath("/admin/sign-in?verified=1")` ("Email confirmed. Sign in again to continue."). The gate (`app/admin/(workspace)/layout.tsx`) shows "Sign in again to confirm your email" instead of "no permission" when `emailVerified` is false and `principal.roles` holds an active `admin` row. `admin.` and `dev.admin.` must be on Firebase's Authorized domains (A0). With D14 a renewal mints a fresh ID token, so a changed `email_verified` (e.g. after the Backend's operator grant, 0.28.0) shows up at the next renewal, within 24 h, or at once on sign-in again | `isStaffIdentity` reads `emailVerified` from the cookie |
| D10a | Mode reaches the client at runtime | The client learns the mode from `/api/auth/config` (already fetched by `getFirebaseClient`) and keeps today's mirror path in `id-token` mode until the follow-up removes it. Never read the flag at build time (`server/web-deploy.sh:79` builds with the env file loaded): a flip takes effect with a restart. The D9 IndexedDB delete runs only in `session-cookie` mode (user 2026-11-30) | Otherwise the client change ships to live in `id-token` mode with no mirror. **The website plan has the same gap; sent to the website session** |
| D11 | Copied modules | `lib/auth-policy.ts` per repo holds providers, session length and cookie names; `product-auth.ts`, `firebase-verifier.ts` and `lib/request/worker.ts` read from it. The deliberate differences (`router.ts`, `AccountSession.tsx`, `AccessGate`, D14 renewal code) are listed in README "Copied common modules" (A5) | Keeps auth fixes copyable without claiming the copies are identical |
| D12 | Cookie names | `aa_admin_session` / `__Host-aa_admin_session` and `aa_admin_refresh` / `__Host-aa_admin_refresh`. On a hosted admin host the old `__Host-aa_session` is cleared once. **Never clear `aa_session` on a local host:** it is the website's live local cookie | Cookies ignore ports: the website and the Admin on two `localhost` ports would overwrite each other's cookies |
| D13 | Session ends mid-edit | **Today's rule stays:** a 401 clears private data and drafts (`blockAccess`), the gate says so and links to sign-in. With D14 this happens only after 2 days without use, at the absolute limit, or on revocation, reuse detection or sign-out — not at the 24-hour mark. A visible banner (`role="status"`, announced once, `toLocaleTimeString`) warns 15 minutes before the **absolute** limit, from `/api/account`'s `sessionEndsIn` (seconds, so client clock skew can't mislead; read from the D14 companion cookie) | An active editor is never signed out by the cookie's own lifetime |
| D14 | Renewal (user 2026-11-30) | **A rotating refresh token, 2 days, stored at the Backend; renewal in `proxy.ts`.** **Who gets one:** every Admin sign-in that passes the claim rules (user 2026-11-30; the reviewers had proposed active admins only). **At sign-in** the client also posts `credential.user.refreshToken` from the same sign-in call. The server exchanges it once at `securetoken.googleapis.com/v1/token` and refuses unless the returned `user_id` equals the verified ID token's `sub`. It generates a UUID `family_id` and the first opaque token (256-bit random). It encrypts the Firebase refresh token with AES-256-GCM under `ADMIN_REFRESH_KEY_FILE`: envelope `v1`, key id, 96-bit random IV, ciphertext; AAD length-prefixed `aa-admin-refresh`, `v1`, `family_id`, uid. It registers the family at the Backend with the new session cookie as bearer: `family_id`, token hash, envelope, `absolute_expires_at` = sign-in + 14 days (proposed). If the register call is unavailable: session cookie only (no refresh cookie), logged; the editor signs in again after 24 h. **Renewal runs only in `proxy.ts`**, which already matches every page and API path, when the session cookie is missing, expired or has < 2 h left and a refresh cookie is present. It sets the cookies on the response and passes the new session cookie downstream through `NextResponse.next({ request: { headers } })`, so `resolvePrincipal`, `/api/account` and `dispatch` stay read-only (pages cannot set cookies during render). The successor is **derived**, not random: `HMAC-SHA256(HKDF(refreshKey, "aa-refresh-successor"), oldToken)`, so a repeat inside the grace window computes the same cookie and hash; an in-process single-flight per old-token hash avoids duplicate securetoken calls. The Backend marks the old token used, stores the successor (idle limit now + 2 days, never past the absolute limit) and returns uid, envelope and limits. The Admin decrypts, checks that the Backend's uid, the AAD uid and securetoken's `user_id` match, gets a fresh ID token from securetoken (if the returned `refresh_token` differs, it re-encrypts and calls the Backend's update-ciphertext route with the successor), runs the claim rules plus its own bounds (now − `auth_time` ≤ the absolute limit; `auth_time` ≥ `tokensValidAfterTime` via `getUser`), then `createSessionCookie`. The 300 s `auth_time` rule applies only to the client-posted sign-in token. **Once the rotate call has committed, every reply carries the successor refresh cookie, a 503 included**, so an outage after rotation never turns the next try into reuse (accepted cost: a reply lost in the network and retried after the window signs the family out). **Reuse:** inside the 60 s grace window the Backend answers with the same successor (hash must match); after it, or with a different successor hash, it revokes the whole family and logs `REFRESH_REUSE`. **Definitive failures, only these:** securetoken 400 `TOKEN_EXPIRED`, `USER_DISABLED`, `USER_NOT_FOUND`, `INVALID_REFRESH_TOKEN`; Backend `idle_expired`, `absolute_expired`, `revoked`, `unknown` → guest, all cookies cleared, family revoked **by `family_id`**. Any other securetoken 4xx (`API_KEY_INVALID`, a key restriction, …), 5xx, network, quota or timeout → 503 + `Retry-After` + an error log, cookies kept. securetoken is called with a **server-only** API key (`FIREBASE_SERVER_API_KEY`), not the referrer-restricted web key. **Rotate and revoke** at the Backend take no bearer (possession of the opaque token, or `family_id` for revoke, is the credential) and are reachable only from loopback (the Admin calls `GAME_API_BASE_URL` on 127.0.0.1; nginx denies the paths on the public `api.` hosts). **Absolute limit between renewals:** a small signed, non-secret companion cookie `__Host-aa_admin_session_meta` (`family_id` + absolute limit, HMAC under an HKDF subkey of the refresh key) set with the refresh cookie; it feeds `sessionEndsIn` and sign-out's revoke. **Client:** the in-memory Firebase user is signed out right after the exchange as before; renewal needs no client code | The user's choice. Accepted risk, recorded in `SECURITY_REVIEW.md`: a Firebase refresh token never expires by itself and can mint ID tokens that work on game routes; using it needs both the Backend's envelope and the Admin's key, and reuse detection catches a copied refresh cookie after the grace window. Deliberately unlike the website plan (its D2 rejects a server-held refresh token, its D8 the refresh mode, its D5 is cookie-only); README "Copied common modules" records it so a copy-back doesn't undo it |

### Backend routes the Admin calls (D2)

Checked against `lib/request/*.ts` on 2026-11-27, as prefixes: `GET /v1/me/roles`; `/v1/admin/accounts/**`;
`/v1/admin/audit`; `/v1/admin/content/**` (identifier and military modules, `documents/faq`, their `items`,
`releases`, `draft`, `publish`, `export`, `import`); `/v1/admin/editorial/**`; `/v1/admin/media/**`;
`/v1/admin/role-requests`; `/v1/admin/store/players/**`, `/v1/admin/store/products/**`,
`/v1/admin/store/purchases`. No other `/v1/me/*` route. D14 adds the refresh-family routes in
`backend-admin-refresh-tokens.md`. A new Admin → Backend route outside these must reach the Backend's allowlist first.

## What the client keeps and removes (S4)

As the website plan's section, applied to the Admin's files, **in `session-cookie` mode only** (D10a):

**Removed:** in `lib/firebase-client.ts` — `mirrored`, `owner`/`generation`, `serialize` + Web Locks,
`syncFirebaseSession`, `getAuth`; in `components/AccountSession.tsx` — `firebaseAuth`, `confirmedFirebaseUid`,
`observedFirebaseUid`, the `onIdTokenChanged` subscription, the "mirror once more" retry. The `id-token` path keeps
them until the follow-up that removes it. (Renewal is server-side, so none of them comes back.)

**Kept unchanged:** `AccountSession`'s `serial` / `aborter` / `stale()`; `reportAccess` (401/403/409) and
`blockAccess`; the focus/pageshow/visibility recheck; the `aa-auth-*` events; `accountHeaders(sessionKey)` and the
server's `X-Account-Session` fence (409 `ACCOUNT_CHANGED`, `AdminApp.tsx:445`, `PhotoLink.tsx`); captured draft
base versions; `SignOutPage`'s single-attempt dedupe.

**Changed:** the exchange posts `refreshToken` too (D14); `sameUser` compares `/api/account`'s `sessionKey` with
the one on screen; the BroadcastChannel module (`signed-in`, `signed-out`, receivers never write; where
BroadcastChannel is missing the focus recheck covers it); failed exchange → `signOut(auth)`; the D13 banner; D8
gate copy; the Firebase SDK loads only in `AuthForm` (lazy). No COOP header.

**In-flight writes:** a write that gets a 401 shows "not saved" and is never re-sent. A network failure (status 0)
may have been applied, so the next Save can get a 409 version conflict: the existing conflict copy
(`AdminApp.tsx:360`) handles it.

## Steps

Rollout order: Backend S1 on dev (authority-keyed 24 h cap) and the D14 Backend release on dev →
website on dev (its own order) → Admin on dev with `AUTH_SESSION_KIND=session-cookie` → A6 on `dev.admin.` →
Backend on prod → live Admin keys → flip `admin.` → live check. The Admin may flip with the website or after it.
**Rollback:** Admin first, then the Backend; never the Backend alone. Flag back to `id-token` + `apm2 restart` (the
README alias): the `id-token` path reads and clears only `aa_session`/`__Host-aa_session`; the `session-cookie` path
only the `aa_admin_*` names (plus the one-time D12 clear), so a flip either way leaves no stale cookie; everyone
signs in once, and leftover refresh families die at their idle limit. Zip rollback: `web-deploy.sh admin --zip …`;
record the sha of the last pre-session-cookie zip in TASKS and keep a copy outside `releases/` (only the last 3 zips
are kept).

| Step | Repo | What | Done when |
|---|---|---|---|
| A0 | user | Service account `admin-session` + the custom role (website S0 creates it; reuse), dev key and a 32-byte refresh key (`head -c 32 /dev/urandom`) installed with `install -o root -g aviation -m 0640`, settings in the `dev.admin.` env file; `admin.` and `dev.admin.` on Firebase Authorized domains | Keys load; logged `private_key_id` and refresh-key fingerprint match |
| A1 | Backend | Backend S1 (Admin prefixes, authority-keyed 24 h cap) and `backend-admin-refresh-tokens.md` | Release on dev; version reported |
| A2 | Admin | Port the website's S2 result: `"firebase-admin": "14.5.1"` exact in **`dependencies`** + lockfile (registry 2026-11-27: engines `>=22`), external in the rsc/ssr builds, server-only `lib/firebase-admin.ts`; session-cookie verifier in `firebase-token-verifier.ts`; settings D4/D7/D10 and the D3a/D4 start refusals; `lib/auth-policy.ts` (D11); `lib/refresh-crypto.ts` (AES-256-GCM, Web Crypto, AAD); `.gitignore` key patterns. `npm ci --omit=dev` must never be introduced (the runtime already needs `vinext`). The spike also confirms: the emulator's securetoken endpoint refreshes and reports disabled accounts; whether securetoken returns a new `refresh_token`; that renewed ID tokens keep the original `auth_time`; and that `proxy.ts` can set cookies and override request headers under vinext 1.0.0-beta.5 (else renewal moves to the server entry, `scripts/node-server.mjs`) | Website S2 unit tests, plus: > 24 h cookie refused; future `iat` refused; all cookie names; every start refusal on its own and none in `id-token` mode; crypto round trip, wrong AAD and wrong key refused; a test that the server output keeps a bare `firebase-admin/app\|auth` import and no bundled copy; no client chunk contains firebase-admin; smoke: `npm run build:node`, start with `session-cookie` and fake keys of the right shape, `/api/health` 200 |
| A3 | Admin | Session route and `resolvePrincipal` as the website's S3, plus D3b, D5, D14 (sign-in registration; renewal in `proxy.ts` with request-header override; failure mapping); `dispatch` calls `sameOrigin` for every non-GET **before** `admit`; the session route keeps its own Origin checks; size check; structured one-line logs with a fixed prefix (exchange and renewal outcome + error code + uid hash, `PERMISSION_DENIED`, `REFRESH_REUSE`, D3 503s, timings; never a token, cookie or ciphertext). Start log prints `AUTH_SESSION_KIND`, `client_email`, `private_key_id`, refresh-key fingerprint on one line. `/api/health` stays no-auth liveness (unlike website S3; here a start refusal means "health up" = "keys loaded") | Website S3 route tests against the Admin's routes, plus: posted refresh token of another uid refused; renewal sets both cookies; parallel renewals within the grace window all succeed with one derived successor; a securetoken outage after rotation → 503 that still carries the successor, and the next try succeeds; a changed securetoken `refresh_token` is stored; an unnamed securetoken 4xx → 503, not a revocation; reuse after the window revokes the family and signs out; disabled account at renewal → guest + clear; securetoken or Backend outage at renewal → 503, cookies kept; absolute limit reached → guest; sign-out revokes the family; desk handler with a Backend 401 → 401 + clear; `readOwnRoles` 401 → guest; cross-origin non-GET 403 with no Backend call; page with `AuthUnavailable` → 503 |
| A4 | Admin | Client per the section above, behind D10a; D8 copy and `ActionCodeSettings`; D9 cleanup and the D12 clear; D13 banner; `/api/account` adds `sessionEndsIn` | `npm run typecheck`, `npm test`, `npm run build`, `npm run build:node`; unit tests: changed `sessionKey` is an account change; `id-token` mode still mirrors; banner announced once |
| A5 | Admin | Docs: `FIREBASE_SETUP.md` (service account, refresh key, install, **rotation runbooks**: service-account key → `install … 0640` → `apm2 restart aviation-web-<devadmin\|admin>` → check logged `private_key_id` + one sign-in → delete the old key in IAM, every 90 days, a leaked key deleted first with 503s on new sign-ins until the new key is in; refresh key rotation = every family becomes undecryptable → everyone signs in once, so rotate it only on leak or with notice), `AUTH_FLOW_REVIEW.md`, `SECURITY_REVIEW.md` (D14 risk, D5, shared Unix user, D1 limit, no COOP), `web.env.example`, README (copied-module list, `auth-policy.ts`). `server/` changes go to the design-docs session as a message (also: `install_from_zip` should refuse `*.json` holding `"type": "service_account"`) | Docs match the code |
| A6 | verify | Emulator + local Backend with S1 and D14: `npm run test:auth`, `browser-qa.mjs`, `api-qa.mjs`, `role-auth-qa.mjs`, `session-return-qa.mjs`, `demo-admin-qa.mjs`, plus the website's S7 (a)–(f) on the Admin, and: (g) a website 5-day cookie gets no `admin` authority at the Backend, while the website's photographer media routes still work with it; (h) website and Admin dev servers on localhost at once keep separate sessions and the Admin never clears `aa_session`; (i) renewal with an expired session cookie and a draft open: the next request renews, no 401, the draft stays; arriving from an outside link after > 24 h renews (Lax) and is never a cookie clear; two tabs renewing at once both stay signed in; a replayed old refresh cookie after the grace window signs everyone in that family out; (j) a disabled account is refused at the next renewal; (k) a different account still drops drafts with 409, a status-0 write then Save gets the conflict copy; (l) flag flip both ways leaves no stale cookie. **`dev.admin.`:** the user signs in with email and Google, closes the browser, returns after > 24 h (and < 2 days) and is still signed in; after > 2 days unused, signed out; a disabled **test** staff account is refused. **Live:** the user's own sign-in check after the flip | Evidence recorded; live Google claimed only after the user's check |

### As built (A2-A5), where the code differs from the text above

The code wins. Docs: `FIREBASE_SETUP.md`, `AUTH_FLOW_REVIEW.md`, `SECURITY_REVIEW.md`.

- **A3, proxy 503 shapes:** `/api/*` answers JSON `{ error, retryAfter }`, a page a small HTML page, both with
  `Retry-After: 10` and the successor `Set-Cookie` lines after a committed rotation.
- **A3, certificates:** `proxy.ts` also answers 503 when Google's session-cookie certificates are unreachable (D3 in
  the proxy, not only in the verifier), after renewal and before the request reaches a page or route.
- **A3, `/api/auth/session` never renews** (the proxy skips it), so sign-out works during a Backend outage.
- **A3, Backend 401:** `readOwnRoles` maps 401 to `signed-out` (guest) in **both** modes. In session-cookie mode
  every 401 reply clears the cookies, including the plain "Sign in to continue." 401. A page cannot set cookies, so a
  page showing guest does not clear them.
- **A3, meta cookie:** `absoluteExpiresAt` is epoch seconds. Refresh and meta `Max-Age` = min(2 days, time to the
  absolute limit), not a flat 2 days.
- **A3, sign-in:** register 401 or 409 gives 503 with no cookie; any other register failure (including 403 and 5xx)
  gives the session cookie only. A roles-read 401 after registering revokes that family.
- **A2, start log:** `Auth session: ... client_email= private_key_id= refresh_key= internal_key= internal_url=`
  (two fingerprints, the internal URL). The file checks run only when the settings checks passed.
- **A4, config:** `/api/auth/config` is fetched once per page load (`lib/auth-mode.ts`); there is no
  `sessionStorage` cache of the mode.
- **A4, SDK:** `AuthForm` still imports the Firebase SDK statically; it loads only in the sign-in route's chunk, not
  lazily from the desks.
- **A5:** `server/` changes (including refusing `*.json` with `"type": "service_account"` in `install_from_zip`)
  have not been sent to the design-docs session yet.

### Backend contract as shipped (API 0.36.0, live on `dev.api.` 2026-12-02, Backend `ff56752`)

Source: the Backend session's message of 2026-12-02; Backend `docs/openapi.yaml` 0.36.0,
`docs/plans/admin-session-refresh.md`, `docs/plans/dev-deploy-0.36.md`. A2–A4 build against this, not the brief.
Where it differs from D14 or the brief, **the contract wins**:

- **Session cookies:** every `/v1/admin/*` route accepts them, except `GET /v1/admin/me` (the Admin does not call
  it). A cookie with `exp − iat` > 86,400 s, or one that can't be read, carries no `admin` authority. Admin-only
  routes then answer 401. Mixed routes (the media desk) answer 403 unless the account is also a photographer, and
  the Admin maps that 403 to its permission-denied state, not to a sign-out.
- **Register** is `POST /v1/me/admin-refresh-families` (a `/v1/me` route, not `/v1/admin`). It takes a session
  cookie ≤ 24 h only: an ID token or a longer cookie gets 401, and blocked or demo accounts get 403. The body is
  strict: lowercase UUID `familyId`, lowercase hex token hash, canonical base64url envelope of 1–4096 bytes, ISO
  absolute expiry ≤ now + 14 days 5 minutes. It answers 201, or 409 `family_exists`. Past 20 live families per
  account the oldest are evicted, so an editor on many browsers can lose the oldest renewal; record that in
  `SECURITY_REVIEW.md`. Check the exact field names in the contract.
- **Internal routes:** `POST /v1/internal/admin-refresh/rotate` (200), `…/envelope` (204) and
  `…/families/{familyId}/revoke` (204). They answer only a **loopback** caller that sends **no**
  `X-Forwarded-For`, `X-Real-IP` or `Forwarded` header and does send **`X-Internal-Key`**. Anything else gets
  **404**. 401 answers carry `reason`: `idle_expired`, `absolute_expired`, `revoked`, `unknown` or `reused`.
  Reusing a used token outside the 60 s window revokes the family. An envelope update with a used token answers
  401 `reused` without revoking.
- **Change to D14:** possession of the opaque token is not the only credential, because the Backend added a
  shared internal key. New setting `ADMIN_REFRESH_INTERNAL_KEY_FILE`, installed like the other keys
  (`install -o root -g aviation -m 0640`). On dev, the user copies it from
  `/var/www/dev.api.playairplanegames.com/envVar/admin-refresh-internal.key` and never prints it. Add a start
  refusal in `session-cookie` mode when the setting is missing or unreadable. Log only its fingerprint. Add a rotation note to A5.
- **The Admin calls the internal routes on `http://127.0.0.1:3001` directly** (dev; prod uses its own loopback
  port). Use a separate base URL setting `GAME_API_INTERNAL_URL` that the server refuses unless it is loopback
  http. Never derive it from `GAME_API_BASE_URL` if that one ever points at `https://dev.api…`. Through nginx,
  `/api/v1/internal` is 404 by design, which looks exactly like a wrong key: the start log says which URL is used.
- **Mapping:** an internal 404 is a configuration error (503 + an error log), never "unknown token". `reused` is
  definitive (guest, cookies cleared). Account revocation ends families at the Backend too: revoking an admin
  role, or blocking or deleting an account.
- **Verified by the Backend on dev:** contract 0.36.0, health 200, every internal path 404 from outside, register
  without a cookie 401. **Not verified:** a real cookie and a full refresh round trip. That is runbook step 5, the
  Admin's A6 on `dev.admin.`.

## Sequencing

The Admin follows the website: A2–A4 start after the website's S3 is reviewed and, like the website, after Josh's
dev demo sign-off. A0 and A1 can happen any time; A0 needs the user in the cloud console, as do the live keys, the
`admin.` flip and deleting old keys.

## Review

- **Round 1 (2026-11-27), all four approve with changes, folded in:** senior-lead (D13 claim contradicted
  `blockAccess`; don't clear `aa_session` locally; D11 overclaimed; TASKS entry), backend-expert (path cap breaks
  website photographers → authority cap; mock roles skip revocation → D3a; Backend 401 in one place → D3b; D8 grant
  path; sign-in roles-read failures; `sameOrigin` before `admit`; route prefixes; page 503), frontend-expert (draft
  survival, focus and announcements, expiry warning not only in a menu, D8 gate copy, Authorized domains),
  devops-expert (start refusals only in `session-cookie` mode; client mode at runtime; rollback cookie names and zip
  retention; `dependencies` + output test + smoke; start-log line; rotation runbook).
- **User answers (2026-11-30):** cookie 24 h; cap `admin` authority, not path; renewal by a rotating 2-day refresh
  token (replaces the 8-hour, non-sliding proposal and D13's alternatives); refresh store at the Backend; client
  reads the mode at runtime.
- **Round 2 (2026-11-30, D14; backend-expert and senior-lead), both approve with changes, folded in:** renewal
  moved from `resolvePrincipal` to `proxy.ts` (pages can't set cookies during render); derived successor so the
  grace window works; successor cookie on every reply after rotation, the 503 included; only four named securetoken
  codes are definitive, with a server-only API key; Admin-generated `family_id`, versioned envelope and AAD, uid
  triple check; update-ciphertext when securetoken returns a new refresh token; rotate/revoke loopback-only;
  revoke by `family_id`; register unavailable → session cookie only; `auth_time` bound on renewal; refresh cookie
  `Lax`; absolute limit in a signed companion cookie; Admin-only
  differences recorded in README. Stale 8-hour text in the two source briefs: flagged to the website session.

## User decisions

Already decided for both sites (website plan, accepted 2026-11-27): after the dev demo; the rule narrowing in
`AGENTS.md`; Backend allowlist; sign in again after verifying; one key per site, shared `aviation` user accepted; no
"Sign out of all devices". For the Admin (2026-11-30): D1 24 h, authority-keyed cap, D14 renewal at the Backend,
D10a runtime mode.

Also decided 2026-11-30: D14 absolute limit **14 days**; refresh families for **every Admin sign-in** (not only
active admins); grace window **60 s**.

Open (default in bold):

1. **D12:** the Admin's own cookie names **`aa_admin_session` / `aa_admin_refresh`**?
