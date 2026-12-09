# Security and privacy review

## Review boundary

Updated 2026-10-22. This reviews the content API, Firebase token/session boundary,
validation helpers and account UI guards. Local browser checks use D1/R2 emulation
and Firebase Auth emulation. Cloud provisioning confirms Auth provider configuration;
it does not prove live user sign-in. This is not a penetration test or a claim of
public-launch readiness.

## Controls present in the reviewed code

- User-owned submission listing and editing are scoped to the authenticated stable user ID. Other users cannot fetch a private submission photo; unauthorized lookups return 404.
- Product routes use verified Firebase identity, independently of hosting headers. Admin routes require a verified email and an active `admin` role row read from the game backend (`GET /v1/me/roles`, member's own token), and fail closed (503) when the backend is unreachable. Local demo users authenticate through the loopback emulator; no unsigned token is accepted by a production build.
- Tokens require the configured project/issuer/audience, a valid fixed-Google-JWKS signature, current expiry and supported password/Google provider claims. Session cookies are HttpOnly, SameSite and expiry-bounded; production adds Secure and `__Host-`. Auth exchange/logout require the same Origin. Configuration and account responses use private/no-store caching.
- Ownership is namespaced by Firebase project and UID. Legacy host-owned data is not transferred by matching email. Public account snapshots expose a display name, verification status, staff flag and noncredential session fingerprint, not email or tokens.
- Account generations discard stale responses, server fences reject changed-account writes, and captured draft versions preserve optimistic concurrency. Session exchanges/logout are serialized, with cross-tab Web Locks where supported. The fallback only serializes within a tab.
- Write routes require a matching request origin. Submission edits include a version check, and new submissions require an idempotency key. Review and editorial updates also use version-checked database updates; audit inserts are tied to the successful mutation.
- Approval requires all five explicit review checks, rights evidence, an https factual source, and a non-generated image origin. Publishing rechecks approval and channel permissions. POTD additionally requires website/gallery permission.
- Public photo responses are limited to published/scheduled featured content whose source remains approved. Responses set `nosniff`, private/no-store caching for image bytes, and a restrictive content security policy. Editorial fields rendered through React receive normal text escaping.

## Findings and limits

1. **Medium: uploaded image validation checks headers, not full image decoding.** `imageInfo` recognizes a PNG signature/IHDR prefix or a JPEG SOF segment and extracts dimensions; it does not decode the full file, validate PNG chunk integrity, require end markers, or scan for malware. The API serves accepted bytes from R2 with an image MIME type. A malformed or polyglot file with a plausible header may therefore be stored and served. The 12 MB, dimensions, pixel-count, MIME-by-signature, `nosniff`, and CSP checks reduce exposure but do not make this a safe-media pipeline. Before public launch, fully decode/re-encode uploads in a trusted image service and add appropriate abuse scanning and operational limits.

2. **Resolved: concurrent retry response handling.** The route now rereads the winning record after a uniqueness conflict and returns that proposal when its payload and digest match. An uploaded object is not deleted until the database outcome is resolved; the winner's photograph is preserved. `scripts/api-qa.mjs` verified two concurrent creates, one durable record, a successful replay and readable photo bytes after the race.

3. **Operational privacy limit: contact details and original photographs have no retention/deletion workflow in the reviewed routes.** Proposal payloads include an email address, and there is no contributor delete endpoint or retention job in the reviewed API. Keep this as a private prototype with restricted editor access; set a retention policy and deletion path before accepting public submissions.

## Not established by this review

The review does not prove live Google consent, email delivery, MFA, granular staff
roles, edge rate limits, backups, logging access or final licensing. Signed JWTs
are checked on requests, but an already-issued token is not immediately invalidated
by Firebase user disable/revocation; its accepted lifetime is at most one hour.
Immediate revocation enforcement remains separate work. The owner-private hosting
audience is preserved. Contributor review consent does not establish final rights
to publish a photo.

## Session-cookie mode (T36, built 2026-12-09, not yet verified live)

Applies when `AUTH_SESSION_KIND=session-cookie`. Flow: [AUTH_FLOW_REVIEW.md](AUTH_FLOW_REVIEW.md). Keys:
[FIREBASE_SETUP.md](FIREBASE_SETUP.md). In this mode revocation works: the Backend checks every request, and a
disabled or revoked account is refused at the next renewal at the latest. Not a penetration test, and the real
Google, securetoken and Backend round trips are still to be run (A6).

1. **Accepted risk (D14): a Firebase refresh token is held at the Backend.** A Firebase refresh token never expires
   by itself and can mint ID tokens that work on game routes. The Backend stores one per sign-in, encrypted with
   AES-256-GCM (envelope `v1`, key id, random 96-bit IV, AAD = family id + uid) under a key the Admin holds
   (`ADMIN_REFRESH_KEY_FILE`). Using it needs both the Backend's envelope and the Admin's key. Someone with only the
   Backend database or only the Admin's key file cannot mint tokens; someone with both can, until the account's
   tokens are revoked in Firebase.
2. **Reuse detection.** A refresh cookie is replaced on every use. A used token presented again inside 60 s gets the
   same successor (the successor is derived, so two tabs agree). After 60 s, or with a different successor hash, the
   Backend revokes the whole family and logs `REFRESH_REUSE`; the Admin signs that browser out. A copied refresh
   cookie is caught only after the window, and only once the real owner or the thief renews second. The accepted
   cost: a reply lost on the network and retried after the window signs the family out.
3. **At most 20 live families per account at the Backend** (contract 0.36.0). A 21st sign-in evicts the oldest. An
   editor signed in on many browsers can lose the oldest one's renewal; that browser signs in again after at most
   24 h.
4. **D5, sign-out.** Sign-out revokes the family at the Backend (by the `familyId` in the signed meta cookie) and
   clears all three cookies. If the revoke fails, the cookies are still cleared and the family dies at its 2-day
   idle limit (14-day absolute limit). There is **no "sign out of all devices"** and no Firebase
   `revokeRefreshTokens`. Ending an account at the Backend (admin role revoked, account blocked or deleted) also
   ends its families.
5. **Shared Unix user.** The website's and the Admin's key files are owned by `root:aviation`, mode 0640, and both
   Node processes run as `aviation`. Either site's process can read the other's service-account key. One key per
   site limits the damage to rotation, not to reading. Accepted.
6. **D1 limit.** The Backend gives `admin` authority only to a session cookie with `exp - iat` of 24 h or less. Any
   holder of a service-account key with `createSession` (the website's too) can mint a 24-hour cookie for any uid
   and so act as an admin. The lifetime tells the two sites' cookies apart; it is not a barrier against a stolen key.
   A leaked key is deleted first (see the runbook).
7. **Internal routes.** The Backend's rotate, envelope and revoke routes answer only a loopback caller with
   `X-Internal-Key` and no forwarding header; anything else gets 404. The Admin calls `GAME_API_INTERNAL_URL`, which
   the server refuses unless it is loopback http. Possession of the opaque token is not enough on its own.
8. **No COOP header.** The Google sign-in popup needs `window.opener`; `Cross-Origin-Opener-Policy: same-origin`
   would break it. Clickjacking is covered by `frame-ancestors 'none'` and `X-Frame-Options: DENY`. A full CSP is
   still open work.
9. **Cookies.** HttpOnly, `SameSite=Lax`, Secure and `__Host-` on hosted hosts. `Lax` lets a top-level arrival from a
   link renew; renewal only sets cookies, and every non-GET still needs `sameOrigin` before the principal. The
   meta cookie holds a family id and a time, signed under an HKDF subkey; it is not a secret.
10. **Logs.** One `[auth]` line per event; never a token, cookie, ciphertext or key. Accounts appear as the first 12
    hex of SHA-256 of the uid, keys as the first 12 hex of their SHA-256 (start line only).
11. **Outages never make a guest.** Securetoken, Backend or certificate failures answer 503 with cookies kept; only
    the four named securetoken codes and the Backend's definitive reasons end a session.

## Integration fixes and verified behavior

The browser regression found that returning asynchronous route promises without awaiting them bypassed
the route's error handler. The dispatcher now awaits those operations. Stale editor versions return
JSON with HTTP 409; invalid timezone requests return JSON with HTTP 422. The complete local workflow
also checks unsigned access, foreign-origin rejection, returned proposals, owner resubmission,
approval, scheduling, future-date exclusion, private public projections and archive behavior.

Demo proposals are explicitly marked and cannot be published, even if a staff member later checks
their review boxes. Samples are not proof of contributor consent or photography permission.
