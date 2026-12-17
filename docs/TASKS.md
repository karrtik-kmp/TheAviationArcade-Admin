# Admin tasks

## Done

- 2026-11-05: Split from the website repo (commit `cb16530`). Admin pages, admin API routes and a
  copy of the common modules; public pages, public routes and their tests removed. `/` redirects to
  `/admin`; `AdminShell` replaces `PublicShell`. Verified locally: `npm run typecheck` passed,
  `npm test` 344/344 passed, `vinext build` completed. The Cloudflare packaging step after the build
  stopped for missing local Firebase settings (no `.dev.vars` in this new checkout). Not run in a
  browser yet.
- 2026-11-13: Server hosting A1 + A2 ported from the website (`cb16530`, `71592a7`; integration step 2,
  decision I-1: the Admin stays its own repo). A1 was already here from the split; A2 replaced it.
  - Node build: `npm run build:node` writes `dist/` and `dist-node/server.mjs` (from
    `scripts/node-server.mjs`); hosted start `node --env-file=envVar/.env dist-node/server.mjs`. Vinext
    builds without the Cloudflare plugin. Settings from the process environment via `lib/settings.ts`;
    `web.env.example` lists every key (adds `PUBLIC_SITE_URL`; drops the website's unused `PROGRESS_SOURCE`).
  - Server contract: listens on `HOST`/`PORT`; refuses to start on a bad `PORT`, a `SITE_SURFACE` other than
    `admin` (optional, so `public` is refused), `FIREBASE_AUTH_EMULATOR_HOST`, or a malformed
    `PUBLIC_SITE_URL`; `GET /api/health` 200 with no auth; SIGTERM closes within 15 s (contract: 20 s);
    `VINEXT_TRUST_PROXY=1` trusts `X-Forwarded-Proto` only (one nginx hop, `X-Forwarded-Host` untrusted).
  - No `SITE_SURFACE` switch or `lib/surface.ts`: the Admin's pages and API routes are admin-only already.
    `proxy.ts` sets `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`.
  - No D1, no R2: `database()` answers 503 until A3; photos are Bunny only. D1 store code, workers-types,
    Wrangler and `media:export` stay until A3.
  - Removed: `@cloudflare/vite-plugin`, `worker/index.ts`, `lib/runtime/*`, `cloudflare-env.d.ts`, `db/index.ts`,
    the Sites connector files, `scripts/deploy-cloudflare.mjs`, `scripts/prepare-cloudflare-deploy.mjs`,
    `npm run cloudflare:prepare`, `tests/cloudflare-deploy.test.mjs`, `tests/runtime.test.mjs`.
  - Account menu: "My account" and "Contribute" link to the public website (`PUBLIC_SITE_URL`, else
    derived from `admin.`/`dev.admin.` hosts, else hidden), not to `/account`/`/contribute` on the admin
    host. "Back to the website" on sign-in uses the same setting. Root layout passes it via `PublicSite`.
  - Verification (local, 2026-11-13, Windows, Node 24.22.0): `npm run typecheck` clean; `npm test`
    340/340 (new `tests/node-hosting.test.mjs`, `tests/public-site.test.mjs`); `npm run build` and
    `npm run build:node` complete. Production server (`dist-node/server.mjs`, env file outside the checkout,
    cloud project id with placeholder web key, mock roles, port 3201): `/api/health` 200; `/admin/sign-in`
    200 and renders with "Back to the website" → `https://dev.playairplanegames.com/`; `/admin` 307 to
    sign-in; `/` 307 to `/admin`; `/sign-out` 200; signed-out `/api/admin/audit` 401; `/account`,
    `/contribute` 404; security headers present; `POST /api/auth/session` from a foreign Origin 403, from
    `https://dev.admin…` with `X-Forwarded-Proto: https` past the origin check (400, no token). With
    `FIREBASE_AUTH_EMULATOR_HOST` set the server prints "Refusing to start" and exits 1. SIGTERM: Windows
    cannot deliver a real SIGTERM, so a preload emitted `SIGTERM` inside the running built server; it logged
    "SIGTERM: closing." and exited 0 within 3 ms. A real signal on Linux is not yet tested.
    Auth emulator (`npm run dev` on 5173, `.dev.vars` from the example, seeded users): the production build
    refuses the demo project and the emulator by design, so the emulator walk ran on the dev server.
    `/admin/sign-in` renders; `seedy@sites.test` signs in (API and in the browser) → `/admin`, `isStaff`
    true; the workspace shows "Could not load the workspace" (D1 503, expected until A3); account menu
    links: My account → `http://127.0.0.1:5174/account`, Contribute → `…/contribute`, Sign out →
    `/sign-out` which lands on `/admin/sign-in`. Browser QA suites were not run. Nothing deployed.

- 2026-11-16: Firebase project, contract 0.27.1, dev demo waiver (website brief
  `docs/briefs/admin-firebase-project-and-demo.md`, rulings in website `docs/intent/hosting-dev-demo.md`).
  - Firebase: `airplane-games-9fe1e` replaces the retired `airplane-games-auth-20261022` in `AGENTS.md`, `.firebaserc`,
    `web.env.example`, `docs/FIREBASE_SETUP.md` (including the provisioner commands) and `docs/BACKEND_SYNC_PLAN.md`.
    `firebase.json` `authorizedDomains` are `localhost`, `127.0.0.1`, `dev.playairplanegames.com`,
    `dev.admin.playairplanegames.com`, identical to the website's (compared). The D1 export keeps the old project
    (`scripts/media-export/bundle.mjs` `REMOTE_PROJECT`, its test, `MEDIA_PLAN.md` line 219); Cloudflare-era docs are history.
  - Contract: `contracts/openapi.yaml` is Backend API 0.27.1 (`6e3512a`), same blob hash. No parser changes were needed.
    `.gitattributes` now pins it to LF: a CRLF checkout (Windows, `core.autocrlf=true`) failed 6 contract tests.
  - Dev demo waiver (`lib/dev-waiver.ts`): `DEV_DEMO_WAIVER=dev-demo` on the dev Admin relaxes only the browser checks
    for a missing licence name (`publishBlockers`) and an empty Plane of the Day source (`editorialErrors`). The server
    refuses to start with any other value or unless `SITE_URL` is a `dev.admin.` origin. The layout ignores it on any
    host other than `dev.admin.<domain>` or loopback. Labels are inferred from records: "Published without a licence
    (dev demo)" for a published version with `licenceName: null` (Media desk versions and list) and "No source (dev
    demo)" for a live Plane of the Day item with no source. The publish confirmation no longer quotes an empty licence name.
  - A3 planned in `docs/A3_PLAN.md`.
  - Verification (local, Windows, Node 24.22.0): `npm run typecheck` clean; `npm test` 347/347 (new
    `tests/dev-waiver.test.mjs`, 7 tests); `npm run build` and `npm run build:node` complete; eslint on the changed
    files reports the same findings as before the change, none new. Not run in a browser; nothing deployed.

- 2026-11-18: A3.0, per-desk loading (`docs/A3_PLAN.md`). The workspace loads submissions, content, audit and Military
  each on its own (`lib/workspace-load.ts`); a desk that needs a failed source shows "Could not load <desk>" with each
  source's message and Retry, and the rest keep working. The Overview renders with what loaded, lists what didn't and
  shows "—" for those counts. Media, Store and Users read none of these sources, so a D1 503 no longer hides them. A
  401/403 or `ACCOUNT_CHANGED` from any one source still blocks the whole workspace before any data is applied; the
  generation guard is unchanged. Demo (read-only) loading is unchanged.
  - Verification (local, Windows, Node 24.22.0): `npm run typecheck` clean; `npm test` 355/355 (new
    `tests/workspace-load.test.mjs`, 8 tests); `npm run build` and `npm run build:node` complete; eslint on
    `AdminApp.tsx` reports the same 13 findings before and after, none new. Browser, auth emulator,
    mock roles, Vite dev server on 5180 (another session held 5173): `seedy@sites.test` signs in → Overview shows "Some
    desks could not load" listing Submissions, Aircraft Identifier and Plane of the Day, Activity with the D1 503
    message, counts "—"; Military readiness shows "Could not load Military readiness" for Military and Submissions.
    Console errors: only the four D1 503s. Not checked: Media, Store and Users with `ROLES_SOURCE=backend` (no local
    Backend was running; in mock mode those desks are hidden by design). Nothing deployed.

- 2026-11-19: A3.1, the Military desk on the game backend (`docs/A3_PLAN.md`; contract 0.24.0 preparation, 0.25.0
  releases, API 0.27.1). `admin/military` routes (`lib/request/military-routes.ts`) replace the D1 ones: `GET` reads the
  `aircraft-identifier-military` items and the release state together; `PUT admin/military/:id/preparation`, `POST
  admin/military/releases`, `POST …/releases/:number/activate` and `POST …/releases/restore` forward to the backend with
  the admin's own token. Strict parsers in `lib/request/military.ts`. With mock roles every route is 404
  `MILITARY_UNAVAILABLE` and no backend call is made. A busy release or module lock is 503 `BUSY` with `Retry-After`
  (nothing changed, so the form stays); a version conflict is 409 and reloads the desk in place (the open question keeps
  its typed form, the base version is not moved); `content_invalid` passes the backend's `errors[]` through as given.
  `BackendError` now carries `errors[]` (additive; `lib/request/backend.ts` is a copied module, see below).
  - Desk (`components/MilitaryWorkspace.tsx`, `lib/military-prep.ts`): questions come from the backend items, not the
    local roster; a photo is linked by `med-` id from the published photos (Media routes) with a preview of the linked
    one; stage pre-checks mirror the backend's rules in its words; stale preparations say "prepare again". Releases:
    choose every question (batch) or only the approved, current, photographed ones (R-3), preview sample Trips, upload,
    then make live; restore steps back. Nothing is delivered. The Military section no longer waits on D1 submissions.
  - The D1 Military routes are gone; their store code (`lib/military.ts` roster and package rules, the editorial
    store's `military` kind) stays until A3.5 removes D1.
  - Independent review (code-reviewer agent) found, and this change fixes: a late save could fill another open
    question's form (the result now applies only to the question still open; the roster is locked while saving); an
    approved question with a withdrawn photo could not be stepped back (every earlier stage is offered now); the crop
    preview was the photo's draft, not the published version a release freezes (the desk now says so when they differ);
    an older upload could be offered as "make live"; reloads could land out of order (sequenced, and an item never goes
    back to an older version); a failed reload after a release step was hidden; a desk-read 404 said "question not
    found". A photo known to be unpublished now blocks the forward stage with a link to the Media desk.
  - Verification (local, Windows, Node 24.22.0): `npm run typecheck` clean; `npm test` 377/377 (new
    `tests/military-routes.test.mjs` with contract checks of every parser, `tests/military-prep.test.mjs`; router tests
    moved off the D1 Military routes); `npm run build` and `npm run build:node` complete; eslint: no new findings.
    Browser walk on the Vite dev server (5179) with the auth emulator and `ROLES_SOURCE=backend` against a LOCAL FAKE
    backend (a scratch script answering the contract's Military and Media routes from the client's sheet rows; not the
    real Backend): 31 questions by rank; link a photo and mark Rights checked (version 2); a change made behind the desk
    gives the conflict notice, reloads the list and keeps the typed text; upload a one-question release and make it live;
    after the fixes, step an approved question straight back to Missing photo.
    Media, Store and Users appear with backend roles. Not checked: the real Backend (none running here), the photo
    preview with a real signed link, and Google sign-in. Nothing deployed.

- 2026-11-19: A3.2, the Aircraft Identifier desk on the game backend (`docs/A3_PLAN.md`; content module `identifier`,
  API 0.27.1). `admin/identifier` routes (`lib/request/identifier-routes.ts`, parsers in `lib/request/identifier.ts` on a
  `contentItemSchema` factory shared with Military): `GET` lists the items; `PATCH :id` edits rank and the whole payload
  (`{ answer, wrong[3], sourceFile }`, the file name sent back unchanged); `POST :id/retire`, `POST :id/restore`; `PUT
  :id/media` links or unlinks a photo (`expectedVersion`). Mock roles: 404 `IDENTIFIER_UNAVAILABLE`, no backend call. An
  edit's 422 `import_invalid` shows the backend's own reasons, which it puts in `error.message`: `BackendError` gained
  `detail` for that (additive; copied module, see below). A lock is 503 `BUSY`; a conflict is 409 and reloads in place.
  - Desk (`components/IdentifierDesk.tsx`, `lib/identifier-desk.ts`): questions by rank; rank and answers editable with
    the backend's payload rules as pre-checks; the client file name is read-only; photo link from the published photos
    with a preview; retire and restore. Questions on one client photo (`ai-a11`/`ai-a11-2`, `ai-a18`/`ai-a18-2`) are
    marked, and one backend photo linked to two different client photos is flagged "Check photo". The photo picker and
    preview moved to `components/PhotoLink.tsx` (shared with Military; the preview's warning is worded per desk).
  - The workspace has an `identifier` source; the Overview's Aircraft Identifier shortcut counts the backend questions.
    The view-only demo account still sees the sample drafts (D1 sample records), as before.
  - Not built (open question in A3_PLAN): the backend's separate editorial kind `identifier` (W1). Ask before adding a
    second Identifier view.
  - Independent review (code-reviewer agent): ship; its four minor findings are fixed (two more malformed-edit cases,
    unreadable roles and a non-admin on these routes, the section erroring on its own source, the preview wording).
  - Verification (local, Windows, Node 24.22.0): `npm run typecheck` clean; `npm test` 388/388 (new
    `tests/identifier-routes.test.mjs`); `npm run build` and `npm run build:node` complete; eslint: no new findings. Browser
    walk on the Vite dev server with the auth emulator and `ROLES_SOURCE=backend` against the LOCAL FAKE backend (scratch
    script; Identifier rows from the Backend's frozen `identifier-v1` fixture): 31 questions, the ai-a11 pair marked; link
    a photo, then save a rank change on the returned version (2 → 3), retire; a change made behind the desk gives the
    conflict notice and reloads. Not checked: the real Backend, a real photo preview, Google sign-in. Nothing deployed.

- 2026-11-19: Unverified editors no longer land on a 404 (client report: "This destination is unavailable." after
  sign-in). `afterSignIn` sent every unverified account to `/account?verify_email=1`, a public-website page the Admin
  doesn't have. For the `admin` audience it now returns the workspace destination (`lib/account.ts`, a copied module:
  the website's other audiences are unchanged), and the workspace's existing access gate decides. Ruling (user,
  2026-11-19): no verify-email step on the Admin; editor access is requested from Admin Support. A verify step was
  built and walked, then removed on that ruling.
  - Verification (local, Windows, Node 24.22.0): `npm run typecheck` clean; `npm test` 388/388 (two new `afterSignIn`
    cases); `npm run build` and `npm run build:node` complete. The earlier emulator walk confirmed an unverified
    sign-in now reaches `/admin` instead of the 404; with the step removed it shows the existing "Access unavailable"
    gate (not re-walked). Nothing deployed.
  - Found while checking: the dev backend is live at `https://dev.api.playairplanegames.com` (routes under `/api/`,
    Swagger at `/api/docs/`), API 0.27.3. 0.27.2 and 0.27.3 change only `servers`, so A3.0–A3.2 match it. Local walks
    still use the demo project, which the real backend does not accept.

- 2026-11-19: A3.4, the Activity desk on the game backend (`docs/A3_PLAN.md`; `GET /v1/admin/audit`, API 0.26.0,
  unchanged through the vendored 0.28.0). `admin/audit` (`lib/request/audit-routes.ts`, parser in `lib/request/audit.ts`)
  replaces the D1 `SELECT … FROM audit_events` route in `lib/request/routes.ts` (same path, so the workspace's `audit`
  source is unchanged). It sends no query (the backend refuses any key) and passes the newest 50 events on as parsed:
  `{ id, entity, action, actor, detail, createdAt }`, strict, the 31 actions pinned to the contract, `detail` an open
  object. Mock roles: 404 `AUDIT_UNAVAILABLE`, no backend call; a 400 or 409 from the backend is off the contract (502).
  - Desk (`components/ActivityDesk.tsx`, `lib/audit-desk.ts`; the old `Activity` in `AdminApp.tsx` is removed): action,
    entity, the actor as the stored principal string with only its prefix kind (account, operator, system), never an
    email or a name; the waiver flags `licenceWaived`, `factualSourceWaived` and `creditWaived` with the value the record
    gives (looked for on every event's own detail keys, not inferred); the stored detail as JSON behind a disclosure;
    the event id and time. No paging. A failed load shows the desk's own error (A3.0); the Overview's "Recent activity"
    count reads "—" then.
  - `creditWaived` is not named in the contract: it is a `media_import` detail key the Backend demo seed writes
    (`"dev-demo"`). `detail` is open in the contract, so the desk shows it like the other two.
  - Independent review (code-reviewer agent): ship after fixes, no blockers. Fixed: the workspace test no longer
    hard-codes the other sources (merge-safe with A3.3); `actor` accepts any string (the contract gives no minimum; the
    500-character caps stay as this website's bound, commented); list roles kept under `list-style: none`; each
    "Detail" disclosure names its event for screen readers. Not changed: the date formatter duplicates `prettyDate`.
  - Verification (local, Windows, Node 24.22.0): `npm run typecheck` clean; `npm test` 398/398 (new
    `tests/audit-routes.test.mjs`, 10 tests: contract keys, actions, limits and no-query; mock, unreadable and
    photographer gates with no backend call; events passed on unchanged with no email or name; off-contract answers;
    each refusal; waiver and actor rules; the desk's own error); `npm run build` and `npm run build:node` complete
    (all four re-run after the review fixes). Not walked in a browser, not against a
    real or fake backend, no Google sign-in. Nothing deployed.
  - Disk: the H: drive (TOSHIBA DT01ACA100) logged I/O errors and a S.M.A.R.T. failure prediction during this slice;
    the user ruled to finish here. `node_modules` in this worktree is a junction to the main checkout's (same lockfile)
    instead of a second install.

- 2026-11-23: Cross-device layout pass on the workspace (320, 768, 1024, 1440px).
  - `refactor(admin)` (`7705c21`): every workspace rule now lives in `components/admin.css` only; `globals.css` had
    restated the same selectors and admin.css, loading later, cancelled its breakpoints. Pure move plus removal of
    provably overridden declarations; `tests/admin-css.test.mjs` guards it.
  - Fixes: Overview panels stack below 1200px and stats go 2×2 below 1024px; 200px tablet sidebar (brand at 15px so
    it stays on one line); phone header drops the sidebar footer (141px → 68px); "View all →" no longer wraps into a
    column; the Store table no longer widens the page at 768px (`.admin-table-scroll` contains its `.sr-only` header
    label, also on Users) or breaks words mid-word (`overflow-wrap: break-word`); the phone section strip scrolls to
    the current section (`AdminApp.tsx`); 24px minimum for `.admin-back` / `.admin-text-button`; "0 / 31 approved"
    stays on one line.
  - Verification (local, Windows): Auth emulator + local Backend (`ROLES_SOURCE=backend`, a local test admin, the
    client's Military and Aircraft Identifier sheets, 31 each, and 6 seeded store products). Swept every section with
    a script (page overflow, off-screen elements, small targets) and by eye, including both question editors and the
    New product form. Computed styles were compared before and after the refactor. `npm test` 389/389, typecheck
    clean, `npm run build` complete. Not checked: Media with photos (needs Bunny), Submissions / Plane of the Day /
    Activity (D1 desks answer 503), real iOS/Android devices. Nothing deployed.

- 2026-11-24: A3.3, the Plane of the Day desk on the game backend (`docs/A3_PLAN.md`; editorial kind `plane-of-the-day`,
  openapi 0.23.0, vendored API 0.28.0), plus the A3.4 branch merged (`feat/a3-desks`).
  - Routes (`lib/request/potd-routes.ts`, strict parsers in `lib/request/potd.ts`): `GET admin/plane-of-the-day` lists
    the items, `POST` creates a draft from a published photo (`{ mediaId }`, nothing prefilled), `PUT :id` saves the
    whole editable state (`version`, `status`, `data`, `dateKey`). The backend kind becomes the Admin's `potd` at the
    edge only. Mock roles: 404 `POTD_UNAVAILABLE`, no backend call. A 422 `content_invalid` passes `errors[]` on as given;
    a save's 409 is a conflict and reloads the desk in place (form kept, base version not moved); a 409 on create or a
    read is off the contract (502).
  - Desk (`components/PotdDesk.tsx`, `lib/potd-desk.ts`): items by date (scheduled/published) then by last update;
    status and date; every `EditorialData` field (the staff credit note is marked never public); exactly three
    distractors; difficulty empty or a rank id. Pre-checks mirror the save route's rules: title 3+, description 15+,
    https source, a date for scheduled/published, instagram handle or https link, a real calendar date. The dev waiver
    allows only an EMPTY source; a live item without one reads "No source (dev demo)". The empty state is the plan's
    text. A new workspace source `potd`; the Overview shortcut counts backend items. The view-only demo keeps the
    sample drafts. `LinkedPhoto` takes a `subject` so its warning says "feature" here.
  - Recovery: the A3.3 worktree (`claude/a3-3-plane-of-the-day-2a2316`) had a zeroed git index and its edits to
    `routes.ts`, `rules.ts` and `workspace-load.ts` were all-NUL files (the failing H: drive); `potd.ts` and
    `potd-routes.ts` were intact and are used as found. The lost edits were rewritten; `rules.ts` is unchanged (the
    desk's rules live in `lib/potd-desk.ts`). That worktree is left as it was.
  - Verification (local, Windows, Node 24.22.0): `npm run typecheck` clean; `npm test` 410/410 (new
    `tests/potd-routes.test.mjs`, 11 tests: contract keys/enums, gates with no backend call, what is sent, malformed
    writes never leave, each refusal, the desk's rules and the waiver); `npm run build` and `npm run build:node`
    complete; eslint on the new files clean. Browser walk on the Vite dev server (5179) with the auth emulator and
    `ROLES_SOURCE=backend` against a LOCAL FAKE backend (scratch script, test data, not the real Backend): the
    pre-checks list the four missing fields; schedule ed-1 for 2026-12-01 (version 1 → 2); a change made behind the
    desk gives the conflict notice, reloads to version 3 and keeps the typed text; create a draft from med-2; Overview
    counts 2 items; no page overflow at 375px. Not checked: the real Backend, a real photo preview, the dev waiver on
    `dev.admin.`, Google sign-in. Nothing deployed.
- 2026-11-25: A3 fix wave, commit 1, which fixes the review of A3.3 and A3.4. The plan is `docs/A3_FIX_WAVE.md`, revision
  4, approved at the plan gate.
  - Plane of the Day text over 2400 characters now reaches the backend, which refuses it with a 422 that names the
    field. Before, the Admin refused it with a 400 that named nothing.
    - The request schemas take plain strings, and the response schema keeps the bound.
    - The desk's pre-check measures length the way the backend does (CRLF becomes LF, then trim, then count code
      points). It names the field with the label the form shows.
  - The Activity desk accepts any well-formed audit action (`^[a-z][a-z0-9_]{0,63}$`). This is deliberately looser
    than the contract's closed list, so a new backend action no longer turns the whole log into a 502. The drift test
    still pins the known list.
  - A 400 or 413 when loading the Plane of the Day list is now BACKEND_CONTRACT, since that read takes no input.
  - Verification:
    - typecheck clean; `npm test` 413/413; `npm run build` and `npm run build:node` complete; eslint clean on the
      changed files.
    - Code review: SHIP.
    - No browser walk. The changes are server-side mapping and a pre-check, and unit tests cover them.
- 2026-11-25: A3 fix wave, commit 2 (B1a). Submissions is now the Media desk in review mode, on the game backend's
  media. It replaces the D1 desk, whose code is removed in commit 4.
  - The desk lists "Unverified" and "Changes waiting". The Media desk keeps Published, Withdrawn and All (decision D2).
  - Review checks (D3): five boxes gate Publish. They belong to one revision of the photo, so any change to it starts
    them again (`reviewKey`, `reviewReady` in `lib/media-form.ts`). Publish re-checks them at confirm.
  - Rights are the photographer's to state (`PUT .../rights` is owner-only, and an admin's 403 would sign them out).
    The reviewer sees "Only the photographer can state the rights; this photo can't be published until they do."
  - After a publish the desk offers two actions, shown only while the photo is still published:
    - "Start a Plane of the Day draft" creates the draft, records its base version (`openPotd`), then opens it on
      the Plane of the Day desk.
    - "Link to an Aircraft Identifier question" goes to that desk with a note (D4).
  - Account change:
    - Submissions, Media and Plane of the Day remount per account (`key={sessionKey}`).
    - The arrival draft is cleared with the other private data.
  - Media routes drop `owner` for non-staff callers as defence in depth; the backend already omits it.
  - The Submissions nav entry shows only with backend roles (D1).
  - Verification:
    - typecheck clean; `npm test` 422/422.
    - eslint: no new errors; the react-hooks errors in AdminApp and MediaDesk are already at HEAD.
    - Browser walk on Vite (5179) with the auth emulator, `ROLES_SOURCE=backend` and a LOCAL FAKE backend (a
      scratch script with test data, not the real Backend):
      - med-2, with no rights, shows the five checks and the owner-only blocker, and Publish stays blocked.
      - A revision bump behind the desk gives the conflict notice and resets the checks.
      - Publishing med-1 removes it from the queue.
      - "Start a Plane of the Day draft" creates ed-1 and opens it, and the next save sent `version: 1`.
      - At 375px there is no overflow, and each check row is at least 44px high.
    - Code review: SHIP AFTER FIXES. Fixed: the arrival draft outlived an account change, and the photo actions
      stayed after a withdraw. The checklist rule was moved out of the component so it can be tested.
    - Not covered by tests: the component flow itself (the repo has no React harness). The walk above covers it.
- 2026-11-25: A3 fix wave, commit 3 (B1b). The staff Overview now counts from the game backend.
  - **Stats.**
    - Staff see "Photos to review", "Changes waiting" and "Recent activity". The demo keeps its one sample stat.
    - The counts come from the first page of each list, shown as "50+" (or "100+" for photographer requests) when
      there is more. The backend gives no totals.
  - **Removed for staff.** The D1 "Content records" stat, "Load demo data", the D1 queue and the "does not publish
    into the game backend" note. The Overview no longer reads or reports the D1 sources.
  - **Queue and badge.**
    - The queue lists the first five photo ids to review.
    - The nav badge shows the photos-to-review count, with screen-reader text.
  - **Submissions panel.** A "New photographers" panel shows the count of pending photographer requests and links
    to Users.
  - **How the counts load.** This departs from the plan: they come from a small hook (`components/useReviewCounts.ts`)
    instead of workspace-load sources, because those are fetched for every section and a refresh would unmount the
    open editor.
    - They load only for an admin on backend roles whose account is confirmed.
    - They reload when the Overview or Submissions opens, and after a save, publish or withdraw.
    - A 401, 403 or ACCOUNT_CHANGED from any list blocks, and no count is applied (`reviewBlock`).
    - Counts read for one account are never rendered for another.
  - **Stats grid.**
    - The row sizes to its stats (`auto-fit`) and draws its dividers with a 1px gap.
    - At 1023px and below, an odd last stat spans the row.
    - The fixed `nth-child` border rules are gone.
  - **Verification.**
    - typecheck clean; `npm test` 425/425; eslint has no new errors.
    - Browser walk against the LOCAL FAKE backend:
      - counts 2 and 1, the badge shows 2, and the queue lists med-2 and med-1;
      - the panel reads "2 waiting for approval";
      - no empty stat cell and no horizontal overflow at 1280, 1100, 900 and 375 px;
      - opening Submissions read the counts again.
    - Code review: SHIP. Its four minors are fixed: counts tied to the account at render time, a reload on opening
      the section, the confirmed-account gate, and a tested block rule.
    - Not walked: mock roles, the demo Overview, and a count refresh after a publish.

- 2026-11-25: A3 fix wave, commit 4 (B2): D1 is removed from the Admin (A3.5). This finishes the A3 plan's desk moves.
  - **Removed.** Done by an implementer subagent and reviewed by the lead.
    - Every D1 route: submissions, `submissions/:id/photo`, admin/submissions, admin/content, admin/demo, and
      admin/references, which had no UI user.
    - The D1 route deps (`db`, `photos`, `editorial`, `content`, `references`) and the `submissions/` member rule
      in the router. An unknown `submissions/...` path is now a plain 404.
    - `lib/server.ts`, `lib/editorial/{content-d1,d1-store,memory-store,store,content}.ts`, `db/`,
      `drizzle.config.ts`, the `db:generate` script, and the drizzle copy in the sites vite plugin.
    - The `submissions` and `content` workspace sources, and the dead D1 code in AdminApp. ContentWorkspace stays
      as the view-only demo of the samples.
    - The D1 store tests.
    - `scripts/military-qa.mjs`, and `scripts/military-release-qa.mjs`, which was built on D1 fixtures and the
      pre-A3.1 API. `tests/military-routes.test.mjs` covers releases.
  - **QA scripts.**
    - The D1 steps are removed.
    - The admin probes now use surviving staff routes.
    - `/api/submissions*` is expected to answer a plain 404.
    - A real cross-origin write check (POST to Plane of the Day, 403) replaces the D1 one.
    - The stale-fence check is a real Plane of the Day PUT, which answers 409.
  - **Kept until the user confirms the D1 backup (decision D5).**
    - The export tool: `npm run media:export`, `scripts/media-export/*` and `lib/submissions/export.ts`.
    - Its test fixtures: `lib/submissions/d1.ts`, `lib/d1/kernel.ts`, `drizzle/0000_*.sql` and
      `tests/support/d1-sqlite.mjs`.
    - Bunny storage.
    - Wrangler and miniflare, workers-types, and the Cloudflare config and settings.
    - `drizzle-orm` and `drizzle-kit` stay in package.json, unused. The implementer's lockfile rewrite was too
      large to take on this drive, so they go with media-export.
  - **Guard test.** `tests/node-hosting.test.mjs` checks that no `D1Database` appears under `lib/` outside the two
    fixtures.
  - **Verification.**
    - typecheck clean; `npm test` 389/389 (the D1 store tests are gone); `npm run build` and `npm run build:node`
      complete.
    - The export tests pass 66/66 offline.
    - eslint: no new errors, and 7 old unused-variable warnings are gone.
    - The browser walk on the local fake backend shows the Overview, Submissions, Plane of the Day, Activity and Media
      unchanged.
    - Code review: SHIP. Its minors are fixed: the fence comment, the cross-origin check, these TASKS entries, the
      router-copy note in the README, and the comment wrap.
    - The QA scripts were parse-checked only, not run.

- 2026-11-25: A3 fix wave, commit 5. Vendored Backend API 0.29.0 (photo submission v2, Backend `ef16242`; notice
  `../docs/briefs/website-photo-submission-v2-contract.md`).
  - **Contract.** `contracts/openapi.yaml` is a byte copy of Backend `ef16242` `docs/openapi.yaml` (same sha256).
  - **Parsers widened.**
    - The statement enum gains `v2_agreement_2026-12-01`.
    - `MediaVersion.title` (1..200 code points, or null).
    - `MediaItem.submission` (`fullName`, `instagramHandle`, `instagramDisplayConsent`, or null).
    - `MediaEditRequest` gains `title`, `fullName` and `instagram`.
    - The Admin's own upload and `PUT .../rights` stay v1-only, since photographers accept v2 on the website.
  - **Media and Submissions desks.**
    - A v2 draft is publishable. Its rights line names the agreement, and its title shows.
    - The licence name and link are read-only on v2, and the credit-required toggle is disabled.
    - A v2 credit can't be cleared.
    - The review check reads "The credit and title match the submission."
    - A v2 draft whose name was removed is blocked from publishing, with the reason.
  - **Photographer's details panel.** Private, for staff only. It offers only removals, because a non-owner admin may
    not set these values (the backend answers 403):
    - "Remove full name";
    - "Remove Instagram handle";
    - "Stop showing the handle".
    Each one is confirmed and fenced by the revision.
  - **Verification.**
    - typecheck clean; `npm test` 393/393; `npm run build:node` complete; eslint has no new errors.
    - Browser walk against the LOCAL FAKE backend, updated to the 0.29.0 shapes:
      - the v2 item's facts, locks and check wording show;
      - "Remove full name" sent exactly `{"revision":1,"fullName":null}`;
      - the desk then showed "Removed" and the name-removed blocker.
    - Code review: SHIP AFTER FIXES. All five minors are fixed:
      - a v1→v2 move under the editor no longer leaves typed values in the locked fields;
      - an empty v2 credit is refused at the field;
      - the publish re-check gives the real reason;
      - the request lengths count code points;
      - there are tests for 200 and 201 emoji.
    - Not run against the real Backend 0.29.0, which is not on `dev.api`.
- 2026-11-25: Backend API 0.30.0, photo review feedback (`docs/A3_REVIEW_WAVE.md`; Backend `62ff2bb`).
  - **R1, the contract and parsers (`01ae284`).**
    - `contracts/openapi.yaml` is a byte copy of 0.30.0.
    - `MediaItem.review` is required.
    - `POST media/:id/review` is admin only, and the reason is normalised as the backend does.
    - `GET media` accepts `review=none|changes_requested|declined`.
    - The backend's `media_declined` maps to `MEDIA_DECLINED`, and the message never carries the reason.
    - `review.decidedBy` is dropped for callers who aren't staff.
    - The audit actions gain `media_review`.
  - **R2, the desks.**
    - Submissions shows four views: To review (`review=none`), Changes waiting (`review=none`), Changes requested and
      Declined. The rows carry a decision badge.
    - The photo detail has a "Review decision" panel. It shows the decision, the reason as plain text, when and by
      whom it was made, and the version it was made on.
    - The panel offers the actions `reviewActions` allows: Request changes, Change the reason, Reopen, Decline and
      Withdraw the decision.
    - The reason is checked and counted before sending. An identical decision says "Nothing changed", and a 409
      reloads with neutral wording.
    - The Overview counts read the `review=none` queues.
  - **Verification.**
    - typecheck clean; `npm test` 400/400; `npm run build` and `npm run build:node` complete; no new lint errors.
    - Browser walk against the LOCAL FAKE backend with 0.30.0 rules:
      - an empty reason is refused at the field;
      - Request changes sent the trimmed reason;
      - the same reason gave "Nothing changed";
      - Decline with a line break rendered as two lines;
      - Reopen after a revision bump gave the neutral 409 and a reload;
      - Withdraw the decision erased the decision;
      - the declined photo left To review and showed under Declined.
    - Code review: SHIP AFTER FIXES. Fixed:
      - Cancel returns focus to its button;
      - a 409 keeps the form and the typed reason;
      - the withdraw wording fits a withdrawn photo;
      - a reason error moves focus to the field;
      - the test shows U+2028 as an escape.
    - The reviewer also noted that `decideReview` is covered only by the browser walk, with no unit test.
    - Not run against the real Backend 0.30.0, which is not on `dev.api`.
- 2026-11-26: Backend 0.32.0 and 0.33.0 vendored (Backend `c0a2b62`).
  - 0.31.0 (Code Search) needs nothing in the Admin.
  - 0.32.0, self-serve photographers (`docs/briefs/self-serve-photographer.md`):
    - photographer approve/reject are gone from `roleActions` and the Users desk, which now opens on Active;
    - the Submissions "New photographers" panel and its count are gone;
    - the role list defaults to `active`;
    - the audit actions gain `role_self_activate`;
    - the media upload's 429 `submission_limit` is `SUBMISSION_LIMIT` (not retryable).
  - 0.33.0: the FAQ desk is connected (see the FAQ entry under "Next").
- 2026-11-26: Workspace laid out by the SRS's Admin areas (user's choice: status pages, shell and Overview only).
  - `lib/srs-areas.ts` holds the SRS §4 areas, each requirement's status (from the list below, not the SRS copy), the
    sidebar groups (Workspace, Photos, Game content, Players, Website) and seven planned pages: Gallery, Content
    databases, Player tools, First Class Pass, Progression, Marketplace, Website content. **Keep it in step with the
    "SRS requirements" list below.**
  - `components/WorkspaceMap.tsx`: the grouped sidebar (planned items muted, with a dashed ring), the status page
    (requirements, what each waits on, the desks that already cover part of the area) and the Overview's "Admin scope"
    panel (per-area bars that open to the requirement list). Planned pages read nothing and invent no content.
  - `AdminApp`: the section type comes from `lib/srs-areas.ts`; the top bar shows the group and the section; the
    Overview has a new heading, Military and FAQ shortcuts, and the scope panel. Desk visibility rules are unchanged
    (`deskVisible`). Desk internals and every write path are untouched.
  - `admin.css`: one appended block for the shell, Overview and status pages; the shell's 9–11 px text raised to 11–15 px.
  - Verification: typecheck clean; `npm test` 428/428 (new `tests/srs-areas.test.mjs`); `npm run build:node` complete;
    lint unchanged (the one error is the existing `set-state-in-effect` in `fetchAll`). Walked in the browser with
    `ROLES_SOURCE=mock` as the mock admin: Overview, scope panel, First Class Pass and Marketplace pages, dark and
    light, 1440 and 390 (no sideways scroll). Not walked: backend roles (Submissions badge, Media, Store, Users in the
    new nav), the view-only demo, keyboard-only use of the scope panel.
- 2026-11-26: Sign-in page fixes (copied modules `components/AuthForm.tsx`, `components/account.css`).
  - The Google button follows Google's branding guidelines: the standard colour "G" (inline SVG), 40 px, 14 px
    medium, 12 px padding, 10 px gap, 4 px radius, light `#FFFFFF`/`#747775`/`#1F1F1F`, dark `#131314`/`#8E918F`/
    `#E3E3E3`, 8% hover layer. Accessible name and `.auth-google` unchanged (the QA scripts use both).
  - Roboto Medium is self-hosted for that button only (user's go): `public/fonts/Roboto-Medium-latin.woff2` (Google
    Fonts v51, Latin subset, 22 KB) with `OFL-Roboto.txt`; `@font-face` in `app/globals.css`; listed in
    `docs/ASSET_PROVENANCE.md`. Checked: loads with 200 and renders on the sign-in page; in `dist/client/fonts`.
  - With the emulator on, a wrong email or password also says the emulator holds only the seeded test accounts (a
    live-project account such as a real tester's email can't sign in locally).
  - The show-password toggle is centred with auto margins; the global `button:active` translate used to replace its
    `translateY(-50%)` and drop the icon to the bottom of the field while pressed.
  - Verification: typecheck clean, `npm test` 428/428; in the browser (mock roles, port 5181): the new error text, the
    button's computed values in light and dark, the toggle 0 px off centre. Google sign-in itself not walked.
  - [ ] Website session: copy the same `AuthForm.tsx` and `account.css` changes, plus the Roboto font, its licence
        and its `@font-face` (README "Copied common modules").
- 2026-12-08: Collapsible sidebar and layout fixes (`AdminApp.tsx`, `WorkspaceMap.tsx`, `admin.css`).
  - Sidebar toggle in the top bar (`aria-expanded`/`aria-controls`, APG disclosure): 72 px icon rail, choice kept in
    `localStorage` (`admin-sidebar`) via `useSyncExternalStore`; nav items get a `title`, labels stay for screen
    readers. ≥768 px only; the phone strip is unchanged.
  - The Media table's rules (60 px first column, column-2 ellipsis, column 3 hidden on narrow screens) were on every
    `.admin-table`; now scoped to `.media-desk-table`. Marketplace lost its Status column below 1150 px.
  - The website's global `h2` (up to 60 px) leaked into desk panels: `:where(.admin-content) h2` is 24 px. Field labels
    10→13 px, hints 9→12 px. `.admin-content` gets `grid-template-columns: minmax(0, 1fr)` (grid blowout).
  - Verification: typecheck clean, `npm test` 454/454, lint unchanged (the existing `set-state-in-effect` error). In
    the demo preview (port 5187) at 1440/1280/1024/375: toggle, persistence over reload, no sideways scroll on phone;
    tables and the PotD create panel checked with injected copies of their markup. Not walked: the staff desks with
    real data, light theme, keyboard-only use of the toggle.
  - Follow-up: the PotD "New draft" panel had no padding (`.admin-panel` sets none), so its content sat on the border;
    `.potd-create` now has 24 px padding and a 16 px grid gap. Checked with the panel's markup in the demo at 1280.
  - Review follow-up (ponytail-review): `:where(.admin-content) h3` is 18 px (Player pass "Subscriptions" and the FAQ
    "theirs" question were 30 px from the website's global h3). Every font size under 11 px in `admin.css` (53) is
    now 11 px. The nav "planned" dot is visually hidden at ≤900 px instead of `display: none`, so its screen-reader
    text stays; in the collapsed sidebar it sits in the icon's corner. Two Users-table undo rules removed. Checked in
    the demo at 1280 (open and collapsed), 860 and 375 (no sideways scroll); typecheck clean, `npm test` 454/454.

- 2026-12-08: SRS wave on Backend API 0.40.0 (`docs/SRS_WAVE_PLAN.md`; plan gate: senior lead, backend and frontend
  experts, all APPROVE WITH CHANGES, adopted; built by three parallel implementers, wired by the lead).
  - **Content sheets desk** (AD-CNT-08, AD-CNT-07): `components/ContentSheetsDesk.tsx`, `lib/request/content-sheet{,-routes}.ts`,
    `lib/content-sheet-desk.ts`. Import a client sheet for `identifier`, `aircraft-identifier-military`, `airport-spotter`,
    `code-search` (dry run → report with row errors, diffs, retirements, warnings → apply, with `confirm=<planHash>` only when
    the plan asks; a retirement needs a confirm dialog; `plan_changed` drops the report; `import_in_progress` is 503 BUSY), and
    export the backend's xlsx. Military is dry-run only on `dev.admin.` (ruling 12-02), refused by the route too.
  - **Game documents desk** (AD-CNT-03 partial): `components/DocumentsDesk.tsx`, `lib/request/documents{,-routes}.ts`,
    `lib/documents-desk.ts`. `field-awards`, `clipper-cards`, `aircraft-tags`: pending changes as plain lines, discard, publish
    (draft version fenced; `acknowledgeCardRemoval` checkbox for a Card removal; `nothing_to_publish` is not a reload), and the
    Field Awards sheet import (dry run → apply, on top of pending edits). No hand editing. An applied award with
    `targetNeedsRuling` disables Publish with a warning; staff never type a target.
  - **Plane of the Day** (AD-POD-06, AD-GAL-01): an approximate preview of the saved entry (public fields only, `LinkedPhoto`
    for players; never the staff credit note or answers) and an "Archive (past dates)" filter (published or archived, before
    today UTC, newest first; `isPast`/`archiveOf` in `lib/potd-desk.ts`).
  - Shared: `BackendClient.getFile` and `BackendError.body` in `lib/request/backend.ts` (additive; copied module, the website
    copies them when needed); `lib/request/xlsx-upload.ts` (query check, audit file name, xlsx body), Marketplace moved onto it
    unchanged. Labels: "Plane of the Day", "Military Aircraft Identifier" final; the scope panel shows the 12-01/12-02 rulings
    (only AD-COM-01 stays blocked).
  - Code review (code-reviewer agent): SHIP AFTER FIXES. Fixed: the Field Awards import dialog said it "replaces" pending
    edits (it merges); the ruling block came from an unapplied dry run; the apply dialog did nothing when the draft read had
    failed; the apply answer passed the backend's storage path (`blobKey`) to the browser; `getFile` had no client test;
    the dev Military rule was browser-only.
  - Verification (local, Windows): `npx tsc --noEmit` clean; `npm test` 492/492 (new `tests/content-sheet-routes.test.mjs`,
    `tests/documents-routes.test.mjs`, `tests/potd-desk.test.mjs`, two `getFile` cases); eslint clean on every changed file;
    `npm run build` and `npm run build:node` complete. **Not walked in a browser** (the desks need `ROLES_SOURCE=backend` and a
    Backend with 0.40.0; none running here). Not deployed.
  - **Browser walk (2026-12-08)** on the Vite dev server (`admin-dev-srswalk`, 5184) with the Auth emulator,
    `seedy@sites.test`, `ROLES_SOURCE=backend` against a LOCAL FAKE backend (scratch script answering the 0.40.0 shapes;
    not the real Backend). Content sheets: names from the catalog; Check → one-line status, focus on the report heading,
    diff, retirement and warning lists; Apply opens "Retire 1 item?", Escape and Cancel close it and return focus to
    Apply; confirm sent `?confirm=<planHash>` after `?dryRun=true`; Export saved `identifier-2026-12-08.xlsx` (the
    backend's 7 bytes). Game documents: three documents listed; Clipper Cards Publish stays disabled until the Card-removal
    box is ticked, then publishes (version 1 → 2); Field Awards import: check, "Apply on top of the pending edits?"
    (merge wording), apply, then the ruling warning for `fleet-mix` and Publish disabled. Plane of the Day: Archive shows
    only past published/archived entries, newest first (not today, future or a past-dated draft); the preview shows
    title, date, aircraft, photographer, Instagram and description, never the staff credit or answers. 375 px: no
    sideways page scroll on the three desks (the documents table scrolls in its own box, like the other tables).
    Fixed from the walk: the document dialogs' text switched to the "Apply on top…" wording during the closing
    animation (the shown kind is now kept); "1 warnings" / "1 changes" plurals. Not walked: the real Backend, a 409 or
    `plan_changed` in the browser, the photo inside the preview (the fake has no media), Google sign-in.
  - Backend asks: put `targetNeedsRuling` on the Field Awards draft (the Publish block is lost on reload); when a stored
    draft is invalid the documents list answers 422 with no `draftVersion`, so the desk cannot offer a discard.

- 2026-12-08: Cleanup wave (Backend still 0.40.0, so no SRS item could move; "Next" items that need nobody). Built by
  delegated implementers (Haiku: deletions and port; Sonnet: code points; Sonnet: QA scripts), reviewed by a Sonnet
  `code-reviewer` (SHIP AFTER FIXES; both script blockers fixed by the lead).
  - Deleted `data/reference-airports.json`, `data/OURAIRPORTS-LICENSE.txt`, `scripts/fetch-reference-data.py` (no reader
    since A3.5; the website keeps its own copy).
  - The Admin dev server is on **5175** (website stays 5173): `scripts/run-framework.mjs`, the QA scripts' default origin,
    `signInDemoEditor`, README.
  - String limits in `lib/request/*.ts` count code points where the contract gives `maxLength` (military, identifier,
    marketplace, media, documents, faq, store), using `codePoints` from `media.ts`; astral-character tests at limit and
    limit+1. Left as UTF-16: ASCII ids and principals, `basis`, the Instagram handle (no contract length).
  - `test:auth` (`scripts/firebase-auth-qa.mjs`) and `scripts/api-qa.mjs` now test the Admin's pages instead of the
    website's (`/admin/sign-in`, `/sign-out`, the access gate, "Admin sections"); website-only checks (submissions,
    `/contribute`, `/account`, registration) dropped. `signInDemoEditor` goes to `/admin/sign-in`; `browser-qa.mjs`
    waits for the "Admin sections" nav, not the website's "Good to have you back." heading. Both scripts need
    `ROLES_SOURCE=mock` with the demo editor in `MOCK_ADMIN_EMAILS` (noted at the top of each).
  - Verified: `npx tsc --noEmit` clean; `npm test` 499/499; `node --check` on the changed scripts. **Not run:** the
    Playwright suites (no Playwright package and no Java for the Auth emulator on this machine), so the rewritten QA
    scripts are checked by reading the source only. `npm run build` completes. Not deployed.

- 2026-12-08: Backend API 0.41.0, Plane of the Day gallery (T17; Backend `f5020b6`). Contract re-vendored. Built by two
  Sonnet implementers, reviewed by a Sonnet `code-reviewer` (SHIP; the Media desk privacy note reworded by the lead).
  - PotD desk: staff edit only the staff credit note (ruling B8). The Photographer and Instagram inputs and the Instagram
    check are gone; a save sends both as stored (a new draft blank), so the 0.41.0 422 `content_invalid` never fires.
    The preview takes the public name (linked, `rel="nofollow noopener noreferrer ugc"`), airport and consented Instagram
    handle from the photo's submission (`LinkedPhoto credit`, no new backend call).
  - Media desk: `MediaItem.submission` reads `airport`, `publicName`, `publicLink` (null when absent, so a 0.40.0 dev
    backend still parses); shown read-only, with "Clear public name and link" (`PATCH { revision, publicLink: null }`,
    same fencing and confirm as the other removals; only shown when a link is set). The edit request also accepts
    `airport`, with no UI yet.
  - Verified: `npx tsc --noEmit` clean; `npm test` 502/502; `npm run build` completes; eslint shows no new problems (the
    4 errors and 3 warnings in `MediaDesk.tsx`/`media.ts` were there before). Not walked in a browser; not deployed.
  - Known during the switch: while dev runs 0.40.0 the public site still shows staff-typed photographer text, which the
    preview no longer shows; staff can no longer clear a stored staff-typed photographer/Instagram from this desk.

- 2026-12-08: Backend API 0.42.0, read-only economy view (T10; Backend `547f534`; OI-09). Contract re-vendored. Built by a
  Sonnet implementer, wired by the lead, reviewed by a Sonnet `code-reviewer` (SHIP; one label reworded).
  - `components/EconomyDesk.tsx`, `lib/request/economy{,-routes}.ts`: `GET /v1/admin/economy` (`economy.v1`) shown as the
    **Progression** desk (was a planned page): scoring, the order the bonuses apply in for one Round (from the contract),
    ranks with their Status Points, hints, Trips and dealing. No edit controls; no rows for the perfect-Trip bonus or the
    member daily hint (not in the body yet). Admin only, like Marketplace: mock roles 404 `ECONOMY_UNAVAILABLE` with no
    backend call, hidden for the demo. Backend answers drop unknown keys; a missing or mistyped field or ranks out of
    ladder order is 502.
  - SRS: AD-PRG-01..03 built (read-only), AD-PRG-04/05 and AD-FCP-05 partial.
  - Verified: `npx tsc --noEmit` clean; `npm test` 509/509; eslint clean on the new files; `npm run build` completes.
    Not walked in a browser (needs a 0.42.0 Backend); not deployed.

- 2026-12-08: Backend API 0.43.0, staff rank and Pass grants (T13; Backend `55e7612`; OI-25, AD-USR-02/05). Contract
  re-vendored. Built by two Sonnet implementers (routes; UI) and a Haiku one (audit actions), reviewed by a Sonnet
  `code-reviewer` (SHIP AFTER FIXES; all three major and two minor UI findings fixed).
  - `lib/request/grants{,-routes}.ts`: `POST /api/admin/players/{principal}/grants/rank|pass`, admin only, mock roles 404
    `GRANTS_UNAVAILABLE` with no backend call, the principal resolved like the Store player view (same project only),
    reason trimmed 1..500 code points, no retry; every backend refusal (`rank_not_higher`, `pass_not_extended`,
    `grant_target_guest`, `player_not_found`, `reason_*`, `end_date_*`) comes back with a plain message.
  - `components/PlayerGrants.tsx` in the Store desk's player view: "Grant a rank" and "Grant a First Class Pass until"
    (a date = 23:59:59 UTC that day), reason required with a live counter, a confirm dialog, the result panel (ranks,
    Status Points credited, Pass end and previous end, grant #) and the entitlements re-read. The lookup is disabled
    while a grant is in flight; status 0/502/503 says "The result is unknown. Check Activity before trying again."
  - Audit actions `rank_grant`, `pass_grant` parsed (Activity shows them as "rank grant", "pass grant").
  - SRS: AD-USR-02 and AD-USR-05 built.
  - Verified: `npx tsc --noEmit` clean; `npm test` 523/523; eslint clean on the changed files; `npm run build`
    completes. Not walked in a browser (dialog focus, 375 px unverified); not run against a real 0.43.0 Backend.
  - Left as is: a Backend 403 (also an admin cookie older than 24 h) shows inline as "needs an active admin role", not
    the re-sign-in path; the Economy desk does the same. Revisit with the session-cookie work (T36).

- 2026-12-08: Flight Manual loaded into the FAQ draft on `dev.admin.` (T5; Admin `34dae3e` deployed by the user, Backend
  0.44.0 on dev). The user signed in and chose `../docs/flight-manual.md` on the desk; the desk's report showed 13
  categories, 94 questions, sent in 5 parts, every ruling applied (line 281 "(CONTACT US FORM)" → "the contact form
  (/contact)"), "Decide before publishing": the First Class Pass LINK TBD lines 127 and 131, no Military section (Q20),
  the per-game categories, the text not loaded. The FAQ draft is **version 5, not published, nothing live**.
  - Check: the draft read back from `GET /api/admin/faq` (title, questions and answers per category) has the same SHA-256
    as `convertFlightManual(docs/flight-manual.md)` run locally, overall and for each of the 13 categories (8, 9, 6, 15,
    5, 6, 6, 6, 5, 7, 7, 7, 7 questions). `tests/faq-manual.test.mjs` checks that this output is the source word for word
    apart from the listed rulings, so no difference outside the listed edits.
  - Left for Josh on the desk: review and publish; the two LINK TBD lines stay as he wrote them.

- 2026-12-08: read-only desk walk on `dev.admin.` (T6), signed in as the dev admin, built-in browser. No write sent.
  - Media: 30 published photos. Detail loads; the image comes from `airplanegames-dev.b-cdn.net`. med-12, 26, 27 and 30
    have no credit.
  - Submissions: "To review" lists 36 (med-35…med-66 and others), all Unverified, "Licence needed".
  - Plane of the Day: 0 entries. The picker lists med-1…30. Nothing scheduled (needs the user's approval and client text).
  - Marketplace: 56 products, all published. Progression: `GET /api/admin/economy` 200, numbers as in
    `../docs/points-progression.md` (ranks 0 / 10,000 / 50,000 / 100,000 / 400,000). Users: 3 active rows (2 accounts).
  - Store → Player pass: both dev accounts answer "No player with that id", so the grant forms (T13) could not be shown
    on dev. They need a player who has played a Round on dev; until then they are covered only by the unit tests.
  - No console errors other than the expected 404 from a player lookup.
  - Findings, fixed the same day (`ed1f9f3`, `58fae44`; `main` and both remotes at `58fae44`, deployed to `dev.admin.` by
    the user):
    - Media → Submissions kept the open Media detail. Both desks are `<MediaDesk key={sessionKey}>` among the same
      children, so React matched them by key and reused one instance. Each now has its own key (`media:…`,
      `submissions:…`). Re-walked on `dev.admin.` after the deploy (below).
    - The Admin ignored `?section=`, so the address bar kept whatever it was opened with and a reload always went to
      Overview. Now `lib/section-url.ts` reads it on arrival and on back/forward (only a known section this account
      may open; anything else opens Overview and the URL is corrected with `replaceState`), and each desk change adds
      a history entry with `pushState` (Overview has no param). `tests/section-url.test.mjs` covers the parsing.
      Walked locally (mock roles, Auth emulator, `seedy@sites.test`): FAQ, Military readiness and Overview update the
      URL; the browser's Back and Forward step FAQ ↔ Military readiness; `?section=FAQ` opens FAQ;
      `?section=Users` (not allowed under mock roles) and `?section=constructor` open Overview and clear the param;
      `?section=Gallery` opens the planned page.
    - Plane of the Day's empty state now says to start a draft below from a published photo, not "run the content seed
      again".
    - Marketplace, Progression, Content sheets and Game documents had no `<h1>`; each now has an eyebrow and heading
      like the Store desk. Seen on `dev.admin.` after the deploy (below).
    - Checks: `npm run typecheck` clean; `npm test` 526 pass; `npm run build` completes; eslint on the changed files leaves
      only the error at `AdminApp.tsx:362` (was 356) that was there before.
  - Re-walked on `dev.admin.` after the deploy (`58fae44`, the dev admin signed in, read only, no write sent):
    - `?section=Media` opens Media. med-30's detail, then Submissions, shows the "To review" list (not the detail); Back
      returns to Media's list with `?section=Media`.
    - Marketplace (WEBSITE), Progression (GAME ECONOMY), Content sheets and Game documents (GAME CONTENT) show their
      eyebrow and `<h1>`, and the URL follows each desk.
    - Plane of the Day shows the new empty-state copy; a reload stays on Plane of the Day.
    - No console errors on the walked loads. Right after the restart every page answered 500 for a short while (the API
      answered 200); it cleared without a change. A local `build:node` of `58fae44` and of `34dae3e` both serve
      `/admin/sign-in`, so it was the restart, not the code.

- 2026-12-08: Aviation Community desk (T27; Backend 0.45.0 `3655ab8`; dev.api. serves 0.46.0). Contract vendored at
  0.45.0 (version pins bumped in four route tests; `StoredDocumentName` now lists `aviation-community`).
  - New: `lib/community-desk.ts` (categories with the client's labels, limits, text and https rules, change list),
    `lib/request/community.ts` and `community-routes.ts` (`/api/admin/aviation-community`: read, PATCH, discard, publish,
    export, import; 3 MB on import only; mock roles 404 with no backend call; same error mapping as the FAQ),
    `lib/community-source.ts`, `components/CommunityDesk.tsx` (entries in order, new/edit form with up to 5 links and
    Featured, move, remove, publish, discard, download for live, load from a dev file with a change list). Website nav
    group, after FAQ; hidden for the demo and under mock roles. `faqTextError` now calls a shared `textRuleError` (FAQ
    behaviour unchanged). WB-PTR is `partial`: the website pages are the Website's.
  - Built by a Sonnet implementer; code review SHIP AFTER FIXES, all fixed: a malformed import file no longer throws
    silently (entries are shape-checked first); `HTTPS://` and URLs with whitespace are refused like the contract's
    `^https://`; tests now cover discard under mock roles, `retryAfter` on 429 and the 3 MB import ceiling. Kept:
    `applyCommunityOp` (only the tests use it, to build fixtures) and the desk's unreachable demo/mock branches.
  - Checks: typecheck clean; `npm test` 541 pass; build completes; eslint only the old `AdminApp.tsx:365` error.
  - **Not walked in a browser** (needs the backend desks): walk it on `dev.admin.` after the deploy. Entries wait on
    Josh (Q17); nothing to publish until then.
  - Read-only walk on `dev.admin.` (`3b63f6a`, the second redeploy; the first still served `58fae44`), the dev admin
    signed in, no write sent:
    - `GET /api/admin/aviation-community` 200: empty draft, version 0, nothing published. The Website group lists
      Aviation Community after FAQ; the coverage panel shows WB-PTR Partial with the new note.
    - The desk loads empty with the "entries come from the client" state; Publish, Discard and Download are disabled.
    - New entry: the seven categories with the client's labels in order. Save with an empty name and an `http://` link
      shows a message on each of the four fields, focuses the name, and sends no PATCH (network log: GETs only).
      Cancel returns focus to New entry.
    - Fixed: the status line said "The draft matches what is live. Nothing is published yet." before the first
      publish; now only "Nothing is published yet." (The FAQ desk says the same for an empty, never-published draft;
      left.)
    - No console errors on this load; no 500 after this redeploy.
    - Not walked: saving, editing, moving or featuring an entry, the draft base version, discard, export/import (writes
      on dev, waiting for the user's yes); the demo account (it can't be signed in from here).
  - Write walk on `dev.admin.` (the user's yes, 2026-12-08; test entries only, never published):
    - Added TEST entries A (Plane Spotting, one https://example.com/ link), B (Simulators), C (Travel Sites): draft
      versions 1, 2, 3; ids from the names (`test-entry-a-walk-delete`…); each shows in the list with its category and
      link count. Move up/down are icon buttons with labels, disabled at the ends.
    - Moved C up: order A, C, B, version 4; focus stays on the moved button. Edited B (Featured, new description):
      version 5, the list shows "Featured".
    - A PATCH with the stale version 3 answered 409 VERSION_CONFLICT ("Someone changed the Aviation Community first.")
      and changed nothing (still version 5, A, C, B).
    - Discard: the dialog lists the three new entries; after it the draft is empty, version 6, `changed: false`,
      nothing live. Fixed: its notice said "it matches what is live again" with nothing published; now "The draft was
      discarded. Nothing is published yet." (not deployed).
    - Not walked: publish and the dev → live copy (need the user's approval and client content), the demo account.

- 2026-12-08: Player view (T15; Backend 0.47.0 `8f7c9f1`; dev.api. serves 0.46.0). Contract vendored at 0.47.0
  (version pins bumped in five route tests).
  - New: `lib/request/players.ts` and `players-routes.ts` (`GET /api/admin/players?q=&cursor=&limit=`,
    `GET /api/admin/players/:principal/awards`; staff only; mock roles 404 with no backend call; `q` is a 3–16
    letter/digit Callsign prefix, a principal of this project, or a 17+ character bare uid, otherwise 400 with no call),
    `components/PlayerSearch.tsx` (Store desk player panel: searches 400 ms after typing stops, from 3 characters;
    newest search wins; "Show more" pages; a row opens the existing lookup, so the T13 rank and Pass grant forms
    show for that player), `components/PlayerAwards.tsx` (read-only Clipper Cards and Field Award board under the
    lookup).
  - Known limits: a bare uid of 16 characters or fewer must be entered as a full principal; Awards is not re-read
    after a grant (it reloads with the lookup); backend 503 "content not seeded" and an outage show one message.
  - Checks: typecheck clean; `npm test` 481 pass; build completes; eslint clean on the changed files.
  - **Not walked in a browser**: needs Backend 0.47.0 on `dev.api.`.
- 2026-12-15: Layout system: page layout on Tailwind recipes (user-approved plan, approach (a)). Commits
  `484a3a8`, `8870ec7`, `d63852d`, `4f1e79d`, `ef7a6a3`, `555f693`, `0262e82`, `98e8e3a`.
  - `components/layout.ts` holds class-string recipes that keep the old semantic class first: `pageContainer`,
    `pageHeader`, `headerActions`, `toolbar`, `actions`, `formGrid`, `formField`, `panelHeader`. Scale: page inset
    16/32px, section gap 24/32px, cluster gap 8px, form gap 16px, field gap 8px. The layout properties those recipes
    set were deleted from `admin.css` (unlayered CSS beats Tailwind's utilities layer, so they can't live in both).
  - `admin.css` breakpoints collapsed to Tailwind's (639/767/1023/1279 max, 768/1280 min); the 380/390px rules are
    phone type sizes only. Unused global `.form-grid` removed; ContentSheets inline style and the sidebar `<br>` gone.
  - Checks: typecheck clean; `npm test` 597 pass; build completes; lint on `components app lib tests` 34 findings
    before and after (pre-existing). Browser: every desk compared with `e8f4f3a` against the local backend and auth
    emulator at 375/768/1280: only the planned spacing changes, no horizontal scroll (the Marketplace 768px scroll
    while the "backend busy" banner shows is pre-existing). Light and dark share the layout (theme rules are colors only).
  - `0262e82`: the `actions` recipe has no margin; gap parents space it, block parents say `mt-4` at the call site.
  - `98e8e3a`: nine desks wrapped their page in a plain `<div>`, so their sections relied on sibling margins and on
    Content sheets, Game documents, Content databases, Progression and Marketplace touched edge to edge (pre-existing).
    `deskStack` (`display: contents`) puts those sections on the page grid (24/32px like every other desk); dead
    section margins deleted.
  - The "Checking account…" card on reload is the sign-in gate (server HTML cannot know the Firebase user). Under
    `npm run dev` it stays ~5–12 s because Vite compiles ~200 modules on request; production ships 23 prebuilt chunks.
  - `9731b7f`, `46cad72`, `39a6c5f`: Progression rebuilt as aligned label/value rows in a two-column grid; one page
    header on Content sheets, Game documents and Marketplace; Store and Forum sub-views on the page grid (0px gaps
    fixed); Fluent MessageBars wrap (the busy banner overflowed at 768). Checked on all 21 desks at 375/768/1280.
  - Left: off-grid
    margins inside components (147 margin declarations, mostly typography) untouched; `.review-panel`'s
    `calc(100dvh - 120px)` cap kept on purpose (it scrolls beside the queue); editors opened only for Store's
    New product form, so the other editors' forms were not walked.

## Priority (2026-12-08)

Ranked after the SRS wave. "Admin" = this repo can do it now; the rest waits on someone named.

1. ~~**Admin:** walk the new desks in the browser~~ **Done 2026-12-08** (see the SRS wave entry above). Still to walk
   against the real Backend once it runs locally with the emulator.
2. **User:** the joint dev window (Backend 0.29.0+ with the website and the Admin), then push this branch; until then
   nothing here deploys.
3. **Backend** (brief `../docs/briefs/admin-backend-asks-2026-12-08.md`, in its order): Field Awards ruling flag on the
   draft; discard for an invalid draft; read-only economy (→ Progression desk); staff grants (→ Player tools); Plane of
   the Day fields; Aviation Community document; gallery order and featured. `admin-contract-watch` reports when they land.
4. ~~**Admin:** small clean-ups below ("Next")~~ **Done 2026-12-08** (cleanup wave): code-point limits, port 5175, the
   reference data deleted.
5. **User:** D1 backup confirmation (then remove media-export), the GitHub repo and remote, the `server/` Admin settings.
6. **Josh:** content for the databases (airports, call signs, tails, runways), Aviation Community entries (Q17), Pass
   downloads (Q6), partner offers (Q19).

- 2026-12-10: Forum moderation desk (T45, AD-COM-01; Backend 0.53.0 `99b54b7`, not on dev.api. yet). Contract vendored
  at 0.53.0 (pins bumped in six route tests). Plan: `docs/FORUM_DESK_PLAN.md`; Backend brief
  `forum-contract-0.53.0.md`; user rulings U-1…U-4 (2026-12-10).
  - Drift 0.47 → 0.53 fixed: audit actions `forum_action`, `store_refund`; Economy settings gained the perfect-trip
    bonus, `tripsPerEarnedHintWithPass`, `memberHintsPerDay`, `adRewards` and `adRewardEvents24h`, shown read-only.
  - New: `lib/request/forum.ts`, `forum-routes.ts` (26 routes, one per admin operation, plus a server-side read of the
    public `participationOpen`; mock roles 404 with no call; reasons, titles, bodies and names checked in NFC code
    points before any call; `version_conflict`, every `forum_state_conflict` reason, `forum_text_invalid`, 429, 503,
    502 mapped), `lib/forum-desk.ts`, `lib/forum-source.ts`, `components/ForumDesk.tsx` + `components/forum/*`: tabs
    Topics, Approval queue, Reports, Members (T15 search), Appeals, Action log; counts from `/summary`. Every reason
    field warns the member sees it word for word and it outlives account deletion. Report-reason labels marked
    provisional (U-4). Participation shown as text only, no switch (U-3). All member text rendered as plain text.
  - Checks: typecheck, `npm test` 568 pass, build.
  - Dev walk 2026-12-10, read only (devadmin at `4e2922b`, dev.api. 0.53.0): all 8 desk reads 200 (topics, categories,
    summary, participation, queue, reports, appeals, actions); the 4 client categories listed in order; "Member
    participation is off" shown; every count 0, every list empty; Members tab shows the T15 search. No writes.
  - Topic writes (user's yes): created topic 1 `game-feedback-help/test-walk-topic` (TEST), edited its title, locked,
    unlocked and hid it, each with a TEST reason; each shows in the Action log with the reason and details. Public
    read: the category lists no topics and the topic answers 404. It stays on dev hidden (no delete in the API).
  - Padding fix (user report, 2026-12-10): Forum panels had no inner padding (`.admin-panel` sets none), so filters,
    selects and cards sat on the panel edge and the slug ran past it. Now every block sits on the header's 20px lines
    with a 16px gap, filters wrap (one row at 1280, stacked at 375), slugs in topic cards wrap, an empty list footer
    adds no gap. Previewed on dev.admin. by injecting the CSS; equal 20px edges at 544, 1280 and 375. The earlier
    padding fix `0fa3237` (Plane of the Day) was already deployed; the Forum desk never had one.
- 2026-12-10: dev walk on `dev.admin.` (devadmin redeployed to `3d3d37f`, `/api/auth/config` says `id-token`).
  - T15, read only: the search sends nothing at 2 characters and one request after the third; `a@b.com`, `ab`,
    `x!yz` and another project's principal → 400 with the plain message; `kar` finds KARRTIK and KARRTIK159 (both
    Guest); a full principal finds exactly that player; an unknown player's awards → 404 PLAYER_NOT_FOUND; opening
    KARRTIK159 shows the pass, 4 Clipper Cards, Field Awards 2 of 28, and the rank and Pass grant forms. Finding: a
    burst of 12 quick searches made the next one 503 ROLES_UNAVAILABLE (the roles read is rate limited and is
    reported as "unavailable", not 429); it cleared within a minute.
  - Plane of the Day writes (user's yes): a draft from `med-30` could not be scheduled ("licence needs a credit",
    correct); `ed-2` from `med-29` with TEST content scheduled for 2026-12-31, then published for 2026-12-10 (the
    public read showed it), then archived; `ed-1` archived. Public read empty again.
  - Rank and Pass grants: not done. The only players found are guests (a Pass can't go to a guest) and the grant is
    final; waiting for the user to name a test player.

- 2026-12-11: Staff photo upload (T48a, AD-POD-01; coordinator assignment 12-11). Plan `docs/POTD_UPLOAD_PLAN.md`,
  reviewed (frontend-expert: approve with changes, all taken; access confirmed: photographer-only accounts are refused
  at the workspace layout, the demo admin never sees Media). Built by an implementer; code review: ship after fixes,
  three minor fixes taken (an unreadable file no longer leaves the form stuck on "still being checked"; an answer after
  an account change or unmount is ignored; an ok answer without an id still reads as uploaded, so no duplicate).
  - `MediaDesk` `staffUpload` panel (Media section only): file input with `precheckImage`, rights v1 radio group and
    consent checkbox, `POST /api/media` with the sniffed type, `Idempotency-Key` (`keyFor`/`settle`) and
    `X-Rights-Statement`, result in the notice bar with focus; success resets the form and reloads. `callMedia` takes a
    raw body. PotD hint points to Media then Submissions. Route unchanged (it still serves photographers' versions).
  - Checks: typecheck, `npm test` 572 pass (2 new in `tests/staff-upload.test.mjs`), build. **Not walked**: the panel
    needs backend roles, so it renders only on `dev.admin.` after a redeploy; a phone-width check and a real upload are
    still to do there (an upload is a write and needs the user's yes).
  - Open for Josh: the v1 rights options speak as the uploader; confirm that wording for staff uploads.
- 2026-12-11: PotD aircraft overrides, featured and gallery order (T48b; Backend T47 PLANNED contract, API 0.56.0,
  Backend `c1fba5d`). Contract vendored byte-identical at 0.56.0 (pins bumped in seven route tests; `tests/media.test.mjs`
  ignores `MediaEditRequest`'s planned keys). User ruling 12-11: the entry's `manufacturer`/`model`/`variant` are staff
  overrides, null follows the submission.
  - Item parser reads the six planned keys as optional. New Admin route `PATCH /api/admin/plane-of-the-day/:id`
    (strict body, at least one of the five) to `PATCH /v1/admin/editorial/plane-of-the-day/items/{id}`; 404 is
    `GALLERY_UNAVAILABLE` ("not offered yet, or removed"), 409 version conflict, 422 keeps the reasons.
  - PotD editor: an "Aircraft and gallery" panel with its own save and undo. Each aircraft field is "Follow the
    photographer: <submission value>" or "Use staff text" (no blank option); Featured checkbox; gallery order 1–10000
    or empty. Sends only the changed keys. Same draft key as the PUT, so the base version advances and a later PUT is
    not stale; a conflict reloads and resends nothing. Until the backend sends the fields the panel shows a note only.
  - Not built: aircraft fields on the Media desk (owner-only PATCH; staff never edit others' photos there).
  - Checks: typecheck, `npm test` 576 pass, build. **Not walked**: the backend answers the PATCH 404 and sends none of
    the fields until T47 is built (migration 0049), so the panel shows only its note on dev today.
  - 2026-12-14: Backend built T47 (`fb6fb4d`, API 0.58.0, migration 0049; not on hosted dev yet). Contract re-vendored
    byte-identical; pins bumped to 0.58.0. The contract now requires the six item keys, but the parser keeps them
    optional so the desk still works against a dev backend older than 0.58.0 (the panel then says they need API
    0.58.0; the PATCH's 404 still reads "not offered yet"). `MediaItem.submission` reads the three aircraft keys,
    null when an older backend omits them (the Media desk does not show or edit them). Checks: typecheck,
    `npm test` 576 pass, build. Walk waits for the user to deploy the backend and dev.admin.
  - 2026-12-14: Contract re-vendored at 0.58.1 (Backend `7d6b64b`, contract fix only: `MediaEditRequest`'s anyOf lists the
    aircraft keys; an aircraft-only edit makes no photo version). The Admin never sends them; pins bumped. typecheck,
    `npm test` 576 pass, build.
- 2026-12-14: Marketplace staff create, rename and link edit (T52; Backend T51 PLANNED contract, API 0.59.0, Backend
  `50cccc9`; ruling M7 lifts M5 for these three). Contract vendored byte-identical; pins bumped to 0.59.0 in seven route tests.
  - Parser: category `version`, product `linkByStaff` and the import report's `categoryNamesKept`, `categoryNameClashes`,
    `staffOverwrites` read as optional. Strict request schemas for category create/rename and product create; the
    product PATCH gains `affiliateUrl` (title and description still refused). `lib/marketplace-desk.ts` holds the
    backend's `slugify` (preview only) and `existingIdFrom` (only a number after "product", else no link).
  - Routes `POST /api/admin/marketplace/categories`, `PATCH .../categories/:id`, `POST .../products`. 404 on these is
    `MARKETPLACE_EDIT_UNAVAILABLE` ("needs API 0.60.0"), 409 `already_exists` is `ALREADY_EXISTS` (product create also
    returns `existingId` when the message names it), 409 version conflict, 422 keeps the backend's reasons.
  - Desk: Categories panel (add with the permanent slug shown and a confirm step; rename per node with "the slug stays");
    Add Bookshop product (subcategories only, starts unpublished; an existing ISBN offers "Show product N", never a
    retry); affiliate link on the product edit with the same version fence, "Link set by staff" badge and the re-import
    warning; dry run lists staff overwrites, kept names and name clashes. Conflict or 404 after a write reloads and
    resends nothing. Demo admin never mounts the desk (view-only already).
  - Checks: typecheck, `npm test` 585 pass, build. **Not walked**: the routes answer 404 until Backend 0.60.0 ships;
    the new `marketplace-form` class has no CSS yet, so the layout is unchecked. Confirm the real 409 wording names
    the product id once built.
  - 2026-12-14: Form CSS in `components/admin.css`: one column up to 640px, buttons at their own width, the confirm
    sentence on its own line (long slugs wrap), category tree without bullets and indented subcategories, 44px buttons
    under 640px. The Create button now reads "Create" (the slug is in the sentence above it). Focus rings are Fluent's
    own. Checked with sample markup on the local sign-in page at 1024px and 375px (no sideways scroll); the real desk
    still needs the dev walk. typecheck, `npm test` 585 pass, build.
  - 2026-12-14: Backend built T51 (`2124259`, API 0.60.0, migration 0050; not on hosted dev yet). Contract re-vendored
    byte-identical; pins bumped to 0.60.0. The product-create 409 now reads the top-level `existingId`
    (`MarketplaceProductConflict`); the "product <id>" message parse stays only for a 0.59.0 backend. The new answer
    keys stay optional in the parser for an older dev backend. `plan_changed` now says "The products, or the game
    backend, changed since this dry run … run the dry run again" (a dry run taken before the deploy hits it).
    typecheck, `npm test` 585 pass, build. Walk waits for the user to deploy the backend and dev.admin.
- 2026-12-15: Content databases desk (T57; Backend T56 PLANNED contract, API 0.61.0, Backend `a074866`). Contract vendored
  byte-identical; pins bumped to 0.61.0. "Content databases" is now a desk (admins, not the demo): Airport database
  (`GET /api/admin/airports` → `/v1/admin/airports`; OurAirports source and licence links, https only; a null name reads
  "No name in OurAirports"; code search and module filter), Runway layouts (`GET /api/admin/runway/items`, read only, no
  rank/retire/restore yet) and the requirements still waiting (Tail: Josh Q7; aircraft grid: Josh). `runway-identifier`
  joins Content sheets; a backend 404 on any of these reads "needs API 0.62.0". Checks: typecheck, `npm test` 597 pass,
  build. **Not walked**: the backend serves none of it until 0.62.0 is on dev.
  - 2026-12-15: Backend built the Runway importer (`3cc2438`, API 0.62.0, not deployed). Contract re-vendored
    byte-identical; pins bumped to 0.62.0. `GET /v1/admin/airports` is still planned (it waits on approval of the
    OurAirports download), so its 404 now reads "Airport names aren't available on this game backend yet." with no
    version promise; the Runway reads keep "needs API 0.62.0". AD-CNT-02 back to partial (page built, backend read
    waiting); AD-CNT-06 built against 0.62.0. typecheck, `npm test` 597 pass, build.
  - 2026-12-15: Backend built the airport list (`14bdcb8`, API 0.63.0, no migration, not deployed; any query is 400).
    Contract re-vendored byte-identical; pins bumped to 0.63.0. The Admin never sends a query (the route refuses one, a
    test checks no backend call is made). The airport 404 now reads "… They need API 0.63.0." AD-CNT-02 built.
  - 2026-12-16: Bulk photo linking (wave 12-18; no backend change, Backend can't match by upload name). Runway layouts
    gets "Link photos from a folder": staff pick the client's folder, files match items by `sourceFile` exactly, with
    or without `.jpg`/`.jpeg`/`.png` (no rename, trim or case folding: misspelt names, RI-1, stay unmatched); preview of
    to link, already linked, unmatched files, ambiguous files, unmatched items. On confirm, one at a time: staff upload
    (`POST /api/media`, one rights statement and consent for the run, one Idempotency-Key per file and statement so a
    re-run replays instead of uploading twice), then the new generic `PUT /api/admin/content-items/:module/:id/media`
    on the item's version. Items with a photo are skipped; 409 VERSION_CONFLICT is shown as stale, never retried; 429 and
    a busy module wait `Retry-After` and resend the same request (at most 5 times). Photo modules: identifier,
    runway-identifier (`lib/photo-link.ts`; Military left out, its prepared items take only published photos; a file several items share is ambiguous). Linked photos still need licence, credit and review in
    Submissions before players see them. Runway list shows each item's photo id.
  - 2026-12-17: Wave 12-20, Admin slice (`../docs/ideas/wave-12-20.md`).
    - Scope chart: rows waiting on Josh or an open issue are now **blocked**, not backlog: AD-CNT-05, AD-FCP-01/02/03/04/06,
      AD-USR-04. Overview reads 36 of 54 built, 8 partial, 7 blocked. A test keeps a "waits on" or open-OI note out of backlog.
    - NFR-07 option B: Backend's 409 `version_conflict` "This photo belongs to a deleted account." becomes
      `MEDIA_ACCOUNT_DELETED` with its own message on publish, review and edit. The desk shows it instead of "someone changed
      this photo" and doesn't treat it as stale. Matched on the message text (Backend has no separate code). Media create's new 404
      still reads "That photo was not found." (only a deleted admin's own upload could hit it).
    - Content and release desks against the contract: content routes are unchanged from 0.63.0 to 0.65.0 (leaderboards only),
      and the contract is not re-vendored. The new Identifier columns are not in the contract yet. Desks drop unknown keys, so
      they won't break, and the columns show once Backend documents them (read-only, OI-10). Military apply on dev.admin. is
      still refused (ruling 12-02) and needs a ruling if the 11-24 import goes through the Admin.
    - Checks: `npm run typecheck` clean, `npm test` 612 pass. Build not run (no build or server change). **Not walked on dev:** waits on the user's dev import. The walk list is in the
      coordinator notes, `admin-wave-12-20.md`.
    - Backend API 0.66.0 (`24a1de5`, NFR-07 slice 1, not deployed): contract re-vendored byte-identical, pins bumped to 0.66.0.
      409 `account_deleted` now maps to `MEDIA_ACCOUNT_DELETED`. The `version_conflict` plus "deleted account" text match stays
      until dev runs 0.66.0 (a `shortcut:` comment marks it). A new-photo 404 now reads "This account can't upload photos: it
      was deleted." A photo-link 422 `media_invalid` also names an unpublished photo of a deleted account. The audit list
      knows `account_media_erasure`, shown as "account media erasure" by actor System (`system:media_erasure`). Checks:
      typecheck clean, `npm test` 612 pass. The website's copy of `lib/request/media-routes.ts` needs the same create-404
      and 409 mapping (left for the Website session).
    - Ruling 2026-12-17 (user, via the coordinator): hosted dev moves to the 11-24 Military sheet, lifting the 12-02 "hosted dev
      stays on the 10-26 content" rule. The dev-only refusal of a Military apply (`lib/request/content-sheet-routes.ts`) and
      the desk's note and disabled Apply (`components/ContentSheetsDesk.tsx`) are removed, so dev.admin. can dry-run and apply.
      Production is unchanged because the refusal never applied there. AD-CNT-08 note updated. typecheck clean, `npm test` 612
      pass, eslint clean on the changed files.
    - Backend API 0.67.0 (`8ff07fb`, Josh's 12-17 snapshot, migration 0053, not deployed): contract re-vendored byte-identical,
      pins bumped to 0.67.0. Identifier and Military read 3 to 5 wrong answers (Airport Spotter stays at 3). The Identifier
      desk shows family, body type, engine count (an integer or empty) and category read-only. They are optional because
      items in the old shape stay readable. Runway reads 4 wrong codes with `names` keyed by code. State and Size are
      gone from the list, and a legacy item (3 wrong answers, `state`, `size`) still reads. Tail Identifier joins Content
      sheets for import and export only (not dealt, no photo link). `content_purge_module` joins the audit actions. Export
      columns need no change because the Admin passes the backend's file through. The rank-only save is unchanged: 0.67.0
      doesn't re-validate unchanged `data`, and the Admin never sends `data`. typecheck clean, `npm test` 615 pass, eslint
      clean on the changed files. **Deploy order:** dev.admin. must run this with or before the dev import. The old parsers
      refuse 4–5 wrong answers and a Runway item without `state`, and would fail those lists with 502.

## Next

- [ ] **Firebase session cookies (user 2026-11-27, "update the admin with this too").** Plan:
      `docs/SESSION_COOKIES_PLAN.md` (review gate passed with changes, folded in 2026-11-27; brief
      `../docs/briefs/admin-session-cookies.md`; reference `../website/docs/SESSION_COOKIES_PLAN.md`). Replaces the
      ≤ 1 h ID-token cookie with a 24-hour Firebase session cookie (`aa_admin_session`), renewed server-side by a
      rotating 2-day refresh token stored at the Backend (user 2026-11-30, D14), Backend as revocation authority,
      in-memory client, `AUTH_SESSION_KIND` switch read at runtime. Docs only so far; `AGENTS.md` rule note added.
      Waits on: the cookie-name default (D12), Josh's dev demo sign-off, the website's S3 review, the `admin-session`
      key and refresh key (user), and the internal key copied to the `dev.admin.` env (user). **Backend done on dev:**
      API 0.36.0 (`ff56752`, 2026-12-02) has the 24 h admin cap and the refresh store; the plan's "Backend contract as
      shipped" section records how it differs from the brief (`X-Internal-Key`, `POST /v1/me/admin-refresh-families`,
      loopback-only internal routes on `http://127.0.0.1:3001`). Full refresh round trip not yet run (runbook step 5 = A6).
  - **A2 done 2026-12-09 (T36, D12 default names; nothing wired, everything off unless `session-cookie`).**
    `firebase-admin` 14.5.1 (exact, external in the server build), `lib/auth-policy.ts`, `lib/firebase-admin.ts`,
    session-cookie verifier (X.509 keys, ≤ 24 h, `iat` ≤ now + 60 s, same claim rules), `lib/refresh-crypto.ts`
    (AES-256-GCM envelope with AAD, HKDF subkeys, derived successor, signed meta; token hash = sha256 of the 32
    decoded bytes, per the contract), settings + start refusals (D3a/D4, `GAME_API_INTERNAL_URL` loopback http),
    one start log line with fingerprints, `.gitignore` key patterns. Checks: typecheck, `npm test` 511 pass, build,
    `build:node`; smoke in `session-cookie` mode with throwaway keys: `/api/health` 200, a missing key refuses.
    Spike: vinext beta.5 `proxy.ts` can set cookies and override request headers (pages and routes see them), so
    renewal stays in `proxy.ts`. Auth emulator: securetoken refreshes, keeps `auth_time`, returns the same
    `refresh_token`, answers `USER_DISABLED`; a deleted user is `INVALID_REFRESH_TOKEN` (both definitive in A3).
    Emulator session cookies are unsigned (`alg: none`), accepted only in a dev build with the emulator.
  - **A3 done 2026-12-09 (server side; off unless `session-cookie`).** `lib/session-signin.ts` (sign-in order,
    one-time securetoken exchange with the uid check, family register: 401/409 → 503 with no cookie, unreachable →
    session cookie only), `lib/session-renewal.ts` (renewal in `proxy.ts`, single-flight, successor cookie on every
    reply after rotate, definitive vs outage mapping, revoke by `familyId`, `sessionEndsIn`), `lib/refresh-client.ts`
    (securetoken + loopback internal routes with `X-Internal-Key`), `lib/session-cookies.ts`, `lib/auth-log.ts`
    (`[auth]` lines, uid hash only), `lib/session-server.ts` (wiring). `dispatch` checks `sameOrigin` on every
    non-GET before the principal; a 401 carries the clearing cookies; `readOwnRoles` maps a Backend 401 to
    `signed-out` → guest (in both modes). Proxy 503: JSON for `/api/*`, a minimal page otherwise, `Retry-After: 10`;
    it also answers 503 when Google's session-cookie certificates are unreachable. `/api/auth/session` never renews.
    Checks: typecheck, `npm test` 540 pass, build, `build:node`; smoke of the built server in `session-cookie` mode
    against a stub Backend (rotate 401 → guest + three clears; 503 → 503 with `Retry-After`; internal 404 → 503,
    cookies kept; sign-out clears even when revoke fails; cross-origin POST 403). **Not run:** the Auth emulator (no
    Java on this machine), real securetoken / firebase-admin. Check in A6: `createSessionCookie` at renewal with an
    `auth_time` days old (the plan assumes Firebase does not enforce 5 minutes there). Until A4 the client posts no
    refresh token, so `session-cookie` sign-in answers 400.
  - **A4 done 2026-12-09 (client; mode read at run time from `/api/auth/config`).** `lib/auth-client-logic.ts` (pure
    helpers), `lib/auth-mode.ts`, `lib/session-client.ts` (exchange, sign-out, BroadcastChannel `aa-admin-auth`),
    `AccountSession` (session-cookie: `/api/account` only, `sessionKey` compare, D9 delete once, D13 banner at
    ≤ 15 min), `AuthForm` (posts `refreshToken`, in-memory Firebase user signed out after the exchange, D8
    `ActionCodeSettings`), sign-in `?verified=1` notice, D8 gate copy, `SignOutPage` by mode. id-token mode keeps the
    mirror path. Checks: typecheck, `npm test` 545 pass, build, `build:node`; eslint adds nothing (6 old findings in
    `AccountSession`/`SignOutPage`, same count before).
  - Browser walk on the Auth emulator (Java from Android Studio's `jbr`), mock roles, no Backend:
    - id-token (port 5187): `seedy@sites.test` signs in, the workspace loads, `firebaseLocalStorageDb` exists as
      before; sign-out → guest.
    - session-cookie (port 5186): sign-in exchanges the refresh token at the emulator's securetoken, mints the
      session cookie with firebase-admin, the unsigned emulator cookie is accepted, the workspace loads as Local QA
      Editor; no cookie readable from script; `firebaseLocalStorageDb` deleted; log `[auth] sign-in
      outcome=signed-in code=session-only` (register unreachable: no Backend, as designed); sign-out → guest.
    - Not walked: renewal, the banner, the gate copy, cross-tab (need a Backend with the refresh routes: A6).
  - **A5 done 2026-12-09 (docs).** `FIREBASE_SETUP.md` (setup, start refusals, rotation runbooks),
    `AUTH_FLOW_REVIEW.md` (the flow as built, what A6 must verify), `SECURITY_REVIEW.md` (D14 risk, reuse window,
    20-family eviction, D5, shared Unix user, D1 limit, no COOP), `web.env.example` (`CHANGE_ME` placeholders with
    their sources), README (copied modules, Admin-only differences, emulator needs Java), plan status and an
    "As built" block. Review fixes in the same pass: the internal key file is read once (the proxy built its deps
    per request); `/api/account` clears the session cookies when it answers guest to a request that still carries
    one (a Backend-revoked editor; pages cannot set cookies). Checks: typecheck, `npm test` 545 pass, build,
    `build:node`.
  - Left for A6: the `/sign-out` page goes through renewal, so a Backend outage there shows the 503 page (the
    DELETE itself never renews); a 403 at register (blocked or demo account) signs in with the session cookie only,
    with no message. Not sent yet: `install_from_zip` should refuse service-account JSON (already in `server/` per
    the integration session).
- [x] A3: move the desks off D1 onto the backend, per `docs/A3_PLAN.md`. A3.0 to A3.5 are done on `feat/a3-desks`
      (with the A3 fix wave, `docs/A3_FIX_WAVE.md`). Not pushed.
- [x] **Done 2026-12-08 (T40, user's ruling: "cloudflare d1 export code can be removed").** Removed as listed below, plus
      `tests/support/fixtures.mjs` and `scripts/check-bunny-storage.mjs` (only the removed tooling used them; `bunny:check`
      went with it), `reviewError`, the `miniflare.sharp` override and the D1Database hosting test. Kept: the
      `ReviewChecks` type (the live `Submission` type uses it), `lib/bunny-storage.ts`, the `.wrangler` ignores.
      Checks: typecheck clean; `npm test` 473 pass (68 media-export, review and D1 tests removed); `npm run build` and
      `npm run build:node` complete. `.wrangler/state` untouched.
      Was: once the user confirms the D1 backup exists: remove media-export and its whole keep list in one commit
      (`scripts/media-export/*`, `scripts/export-d1-media.mjs`, `lib/submissions/{export,d1}.ts`, `lib/d1/`,
      `drizzle/`, `tests/support/d1-sqlite.mjs`, the media-export tests, `reviewError`/`ReviewChecks` if unused,
      wrangler and miniflare, `@cloudflare/workers-types`, `drizzle-orm`, `drizzle-kit`,
      `config/cloudflare-prototype.json`, `scripts/cloudflare-local-settings.mjs`, `.dev.vars.cloudflare.example`,
      `docs/MEDIA_PLAN.md:219`). Never touch `.wrangler/state` or the D1 database itself.
- [x] `data/reference-airports.json` and `scripts/fetch-reference-data.py`: deleted 2026-12-08 (cleanup wave).
- [ ] Run `npm run test:auth`, `node scripts/api-qa.mjs` and `node scripts/browser-qa.mjs` on a machine with
      Playwright and Java (rewritten 2026-12-08, never run).
- [x] Backend 0.30.0, photo review feedback: done on `feat/a3-desks` (`docs/A3_REVIEW_WAVE.md`).
- [ ] The joint dev window: Backend 0.29.0 + 0.30.0 (migrations 0028, 0029), the website and the Admin to dev together,
      after the website has vendored 0.30.0, with the user's sign-off and a backend backup first. Until then this branch
      must not deploy: a strict 0.30.0 reader fails against the dev.api of today. Then walk the review desk on `dev.admin.`.
- [ ] `lib/request/military.ts:51,57`: `.max(2400)` counts UTF-16 units on the raw text; check against the Military
      contract wording.
- [ ] Walk mock roles (Submissions hidden, no review counts) and the demo Overview (one stat, full row).
- [ ] Walk the Plane of the Day desk against the real Backend's demo seed (`pod-4` … `pod-8`): publish the photos in
      Media, re-run the seed, then schedule one; and with `DEV_DEMO_WAIVER=dev-demo` on `dev.admin.`.
- [ ] Walk the Activity desk with `ROLES_SOURCE=backend` against a local or the dev backend: waiver flags on a waived
      photo publish and a Plane of the Day save, and the actor shown as a principal.
- [x] `scripts/military-qa.mjs` was stale since A3.1; removed in A3.5 with `scripts/military-release-qa.mjs`.
- [ ] Ask (user): keep the backend's editorial `identifier` kind (W1) as a second Identifier view, or drop it?
- [ ] Walk the Military and Aircraft Identifier desks on `dev.admin.` against the live dev backend after deploy (the
      dev Admin's `GAME_API_BASE_URL` is the loopback backend, or `https://dev.api.playairplanegames.com/api`).
- [ ] Website session: `afterSignIn` in `lib/account.ts` now keeps the `admin` audience on the Admin (no
      `/account?verify_email=1`); copy it when convenient (the website's own audiences are unaffected).
- [ ] Editor access still needs a verified email (backend ADR-0002 and the mock lists). If Admin Support creates
      email/password accounts, their emails start unverified: they need Google sign-in or a verified email to get in.
- [ ] Website session: `lib/request/backend.ts` gained `BackendError.errors` and `BackendError.detail` (both additive)
      here; copy them there when the website needs the backend's reasons.
- [ ] Walk Media, Store and Users with `ROLES_SOURCE=backend` against a local Backend now that A3.0 lets them load.
- [ ] Open question (Backend/user), still open after A3.1: Military `rights_checked` needs a permission note and
      attribution, and `content_prepared` an https `referenceUrl`. Josh's sheet has no reference URL and the dev waiver
      doesn't cover it. The desk only offers the fields; it never fills them.
- [ ] Set `DEV_DEMO_WAIVER=dev-demo` and `SITE_URL=https://dev.admin.playairplanegames.com` in the dev Admin's env
      file at deploy (user / `server/`), never on the prod Admin.
- [ ] Real SIGTERM on Linux and the hosted start (`dev.admin.`) once `server/` has the Admin repo.

- [ ] Run the Admin locally against the auth emulator and walk sign-in, each desk and sign-out.
- [ ] `server/` (design-docs session): an Admin repo/branch setting, a third deploy key `id_admin`, and the
      Admin's env keys from `web.env.example` (the hosting brief assumed one repo).
- [ ] Create the GitHub repo and add the remote (user).
- [ ] Remove the copied modules the Admin doesn't use once the website side is trimmed: community
      branches in `AuthForm`, `audiences.photographer/player`, `lib/submissions/export.ts`.
- [x] Give the Admin's dev server its own port: 5175 (2026-12-08, cleanup wave).
- [ ] Decide how the copied common modules are kept in step (README lists them).

## SRS requirements owned by the Admin (from `../docs/SRS.md`, 2026-11-26; scope final 2026-12-01)

These come from Kmphitech's proposal, numbered in the root SRS. **Blocked** means waiting on an open issue or on content only Josh can supply
(wave 12-20: the scope chart counts these), so don't build it. **Backlog** has no order yet. The status after each ID was checked against this repo's code on `main` at
`11a7fcf`, not copied from the SRS. **Refreshed 2026-12-15 (T54)** against `../docs/SRS.md` (rows of 12-15) and this
repo's code at `5db2675`; `lib/srs-areas.ts` carries the same statuses.

**Scope final (2026-12-01).** The user decided every remaining open issue
(`../docs/briefs/scope-final-2026-12-01.md`, "Shared" and "Admin"; root `PROJECT_STATE.md` §3, 12-01 rows). No item
below is blocked on a ruling any more. What only Josh can supply is `../docs/questionnaire-2026-12-01.md` Q1–Q19,
marked "waits on Josh Qn". The Admin's six items, each built through the normal plan and review gates:

- [x] **Labels (shared names).** Done 2026-12-08 (SRS wave). "Plane of the Day" everywhere: `lib/srs-areas.ts` still titles §4.1 "Picture of the
      Day" (and AD-GAL-01 / AD-SUB-05 notes say it). "Military Aircraft Identifier" is final: drop the working-title
      comment in `lib/catalog.ts` and the caveat in `docs/ASSET_PROVENANCE.md`. "Tail Identifier" wherever the Tail game
      is named. Contact `atc@playairplanegames.com`.
- [x] **Scope panel.** Done 2026-12-08 (SRS wave). `lib/srs-areas.ts` still shows OI-09/10/19/25/26/27 items as blocked or open; move them to
      backlog with the 12-01 ruling as the note.
- [x] **Economy settings: read-only view (B3, OI-09).** Done 2026-12-08 (Progression desk, API 0.42.0). Values stay in Backend code; later versioned settings never
      re-rank players. Needs the Backend's read-only economy route.
- [x] **No editing of client answers (B4, OI-10).** Content desks never edit answers; corrections come through a
      client sheet import. The Backend refuses the edit on `PATCH /v1/admin/content/{module}/items/{id}`.
      **Done 2026-12-08 (audit finding 3):** the Identifier desk shows the sheet's answers as text and sends only
      `{ rank, version }`; `identifierEditRequestSchema` has no `data`, so the route answers 400 to a body with it.
      Military was already read-only; no other content desk edits answers. Backend API 0.40.0 (`8f722af`) refuses a
      changed `data` with 422 `client_answer_not_editable`; the contract is re-vendored at 0.40.0 and the route shows it
      as "Answers come from Josh's sheet. Fix them there and re-import." (`CLIENT_ANSWER_NOT_EDITABLE`). Verified locally: `npm run typecheck`, `npm test` (452 pass), `npm run build`, eslint on changed
      files (no new problems; one pre-existing error in `AdminApp.tsx`). Not deployed.
- [x] **Backend answers tolerate new fields (audit 2026-12-08 finding 5).** Every schema that parses a backend answer
      drops unknown keys instead of refusing them (`.strict()` stays on browser requests); a missing or mistyped field
      still fails closed. `readOwnRoles` and the router log `method route status issue-paths` for an off-contract
      answer (`backendContract` in `lib/errors.ts`), never values or tokens. Tests: `tests/backend-contract.test.mjs`
      plus the desks' extra-key cases flipped. The website makes the same `roles.ts` change in its own repo. Same
      verification as above. Not deployed.
- [x] **Fewer auth requests per page load (2026-12-08, from the Website's 182af89).** Every link is a full page load,
      so each page re-ran `/api/auth/config`, `POST /api/auth/session` and `/api/account` behind "Checking…". Now, per
      tab in `sessionStorage`: the auth config is fetched once (`aa-auth-config`); the session cookie is re-posted only
      when the ID token changed (`aa-mirrored-token` keeps a 32-char signature-tail fingerprint, not the token); the
      last confirmed account (`aa-account`) is shown at once, and if confirmed under 60 min ago (`accountCacheMs`) no
      check runs on page load. A different Firebase user on load, or a renewed token, still checks or mirrors;
      401/403/409, sign-out and errors drop the saved account. Tab return keeps its 60 s re-check. UI only: the server
      still authorizes every request, and roles still fail closed there. Verified locally: `npm run typecheck`,
      `npm test` (453 pass, new `isAccountCacheFresh` test), eslint on changed files (no new problems; the mount-time
      setState is marked), and in the browser on the mock-roles dev server with the Auth emulator: after sign-in a
      reload made no `/api/auth/*` or `/api/account` request and showed the workspace; a saved account aged past
      60 min made one `/api/account` check; sign-out cleared the staff account and the fingerprint. Not run:
      `test:auth`, `browser-qa.mjs`, Google sign-in, or a hosted check. Not deployed.
      **Sign-out race fix (from the Website's 475314e):** `signOut` fires `onIdTokenChanged` before the cookie DELETE
      finishes, so a check could read the old user with no Firebase uid and save it; the next page trusted it. Now
      only an answer that agrees with Firebase is saved (`accountMatchesFirebase` in `lib/account.ts`, unit-tested);
      the other is shown for that page only. Verified: typecheck, `npm test` (454 pass), eslint (no new problems), and
      a Playwright run on the emulator (sign in, sign out through the menu, fresh `/admin` load) 5/5 clean with the
      fix. The same run was also 5/5 clean without it, so the race did not reproduce here; the unit test covers the
      rule. `npm run test:auth` is stale in this repo: it waits for the Website's "Photo submissions aren't open
      yet" page, which the Admin does not have, so it fails at its second check on any code (left as is).
- [x] **Staff rank and Pass grants (B5, OI-25).** Done 2026-12-08 (API 0.43.0, Store desk player view). Grants only, never an edit in place: a required reason, audited; a
      Pass grant has an end date. Needs the Backend grant routes.
- [ ] **Plane of the Day desk (B8, B9, OI-26, OI-27, OI-29).** Staff edit only the entry's credit text (the
      photographer's own name and handle stay theirs; staff may only remove them). The archive is entries past their
      date. Add the optional "airport where taken" field. Needs the Backend fields.
- [x] **Aviation Community desk (B11, OI-19).** Built 2026-12-08 (API 0.45.0; see the log above). Like the FAQ desk: a site-only CMS document, admin-only, draft →
      publish, with the same dev → live copy (export on dev, import into the live draft, publish on live). Needs the
      Backend document. Entries: waits on Josh Q17. Name and the seven categories are the client's (2026-11-25); see
      §4.9. **D1 (2026-12-02):** each entry carries a staff-set "featured" flag (Backend adds it to the document
      shape; the website shows featured entries).

### §4.1 Plane of the Day (AD-POD), with MG-POD-11/12

- [x] AD-POD-02 / MG-POD-11 Schedule future entries by date. Built: the PotD desk (A3.3), `status: "scheduled"` with a
      `dateKey`. Not yet walked against the real Backend's demo seed (see "Next").
- [x] AD-POD-01 Upload aircraft images. Built 2026-12-11 (T48a, `docs/POTD_UPLOAD_PLAN.md`): a staff-only "Upload a
      photo" panel in the Media section (`MediaDesk` `staffUpload`), JPEG/PNG to `POST /api/media` with rights v1 and the
      consent, then reviewed and published in Submissions like a photographer's photo. Not yet walked on `dev.admin.`.
- [x] AD-POD-03 Manage photographer details. Built per OI-26 (credit text only). The PotD entry holds the photographer and Instagram text that staff
      type. The photo's private submission details can only be removed by an admin (0.29.0); only the photographer can
      set them. **Ruled 12-01 (B8, OI-26):** staff edit only the entry's credit text; see the scope-final list above.
- [ ] AD-POD-04 Manage photographer social media links. Partial: one Instagram handle only. Which other networks is
      Josh's call; then a Backend schema change.
- [x] AD-POD-05 Manage aircraft information. Built (T48b, API 0.58.0): make, model and variant follow the photographer
      or take staff text on the entry. Not walked on dev.
- [x] AD-POD-06 Preview a scheduled entry. Built (SRS wave 12-08): an approximate preview of the saved entry, public
      fields only.
- [x] AD-POD-07 Publish and unpublish entries. Built: the PotD statuses are draft, scheduled, published and archived.
      Unpublish walked on dev 12-10 (audit `aud-236`: `ed-2` published → archived); 12-16: the public dev page no longer shows it.
- [x] AD-POD-08 *Optional:* reorder the recent gallery. Built (T48b, API 0.58.0): gallery order on the entry. Not
      walked on dev.
- [ ] MG-POD-12 / MG-ADS-05 A sponsor on the Plane of the Day. Backlog. No sponsors are supplied; needs a Backend
      sponsor model.

### §4.2 Gallery (AD-GAL)

- [x] AD-GAL-01 Manage archived images. Built: the PotD desk's Archive filter. **Ruled 12-01 (B9, OI-27):** the
      archive is PotD entries past their date, not withdrawn photos.
- [x] AD-GAL-02 Set gallery order. Built with AD-POD-08 (T48b). Not walked on dev.
- [x] AD-GAL-03 Mark featured images. Built (T48b): a featured flag on the PotD entry. Not walked on dev.

### §4.3 Photographer submissions (AD-SUB)

- [x] AD-SUB-01 Review photo submissions: the Submissions desk on backend media (fix wave B1a).
- [x] AD-SUB-02 Approve or reject: publish, request changes or decline with a reason (API 0.30.0, `11a7fcf`). Not yet
      on dev.
- [x] AD-SUB-03 Manage submission status: the review queues (To review, Changes waiting, Changes requested, Declined),
      reopen, and withdraw the decision.
- [x] AD-SUB-04 View the release acknowledgement: the rights line shows "Photo Submission Agreement of 2026-12-01"
      (API 0.29.0, `18cbe75`).
- [x] AD-SUB-05 Feature an approved photo as the PotD: "Start a Plane of the Day draft" after publishing creates a PotD
      entry with that `mediaId` (B1a).

### §4.4 Game content (AD-CNT)

- [ ] AD-CNT-01 Manage questions. **Ruled 12-01 (B4, OI-10):** no editing of client answers; corrections come through
      a client sheet import, and the Backend refuses answer edits. Today: the Aircraft Identifier and Military desks
      check photographs and rights; question text and answers come only from client sheets.
  - ⚠️ `mil-a7` (Rockwell B-1B Lancer, `lib/military.ts`) points at `MA_B1b_102326_1.jpg`, which is a C-17 photo
    (brief `../docs/briefs/client-answers-2026-11-25.md` §2.1 finding 1). The Backend session has been asked to hide
    it until a real B-1B photo arrives; the C-17 row is re-pointed only after Josh confirms. The Admin follows the
    Backend; no local fix.
- [x] AD-CNT-02 Airport database. Built (T57; Backend `14bdcb8`, API 0.63.0, not on dev yet): the airport codes in use
      with OurAirports names (user ruling 12-15, names only); source and licence; search by code and filter by module,
      both on the client (the backend refuses any query). Walked on `dev.admin.` 12-16: 421 airports, source and licence
      links, code search (`LH` → LHR) and the game filter (only Code Search codes are on dev).
- [ ] AD-CNT-03 Aircraft database. Partial: aircraft tags and Clipper Card names in Game documents; the attribute grid
      waits on Josh.
- [x] AD-CNT-04 Call sign database. Built (T55, 2026-12-15): `call-sign-match` (and `atc-match`) in the Content sheets
      desk, import and export of the client's masters (API 0.54.0). Answers stay the client's (OI-10). Not walked on dev.
- [ ] AD-CNT-05 Tail identifier database. Blocked; waits on Josh's Tail content (Q7).
- [x] AD-CNT-06 Runway layouts. Built 2026-12-15 (T57; Backend importer `3cc2438`, API 0.62.0, not on dev yet): `runway-identifier` import and export in
      Content sheets, a Runway list in Content databases, and bulk photo linking from a folder (2026-12-16). Rows without a photo are skipped (ruling), so
      about 22 rows import until Josh sends the images. Not dealt to players yet (no deal policy). Not walked on dev.
- [x] AD-CNT-07 Code Search data. Built (by ruling): import and export in Content sheets; no per-board editing, because
      answers are client content (OI-10).
- [x] AD-CNT-08 Import and export client sheets. Built: the Content sheets desk (12-08) imports (dry run, confirm, apply)
      and exports the six importable modules (ATC Match and Call Sign Match added by T55); Military is dry-run only on
      `dev.admin.` (ruling 12-02).

### §4.5 Progression (AD-PRG): read-only at launch (B3, OI-09 ruled 12-01)

- [ ] AD-PRG-01 … AD-PRG-05 (Status Point awards, Miles awards, rank thresholds, rewards, subscription settings).
      **A read-only view** at launch; values stay in Backend code per `points-progression.md`. No editing: later
      versioned settings that never re-rank players. Needs the Backend's read-only route.

### §4.6 First Class Pass (AD-FCP)

- [ ] AD-FCP-01 Subscription benefits. Blocked; waits on Josh (prices and benefits).
- [ ] AD-FCP-02 Premium downloadable content. Blocked. **OI-17 decided by the client (2026-11-25, CQ-6; brief
      `../docs/briefs/client-answers-2026-11-25.md` §1, §1.2):** the downloads are Josh's own photos only, no
      photographer-submitted photos. They are wallpapers in desktop and phone sizes, downloaded as a collection per
      aircraft type (his examples: 737, 747, A320). So the desk manages **collections, not single photos**: one
      collection per aircraft type, each holding Josh's photos in both sizes. Needs Backend tables (SH-11). Which types
      and the photos and sizes wait on Josh Q6; none supplied yet.
- [ ] AD-FCP-03 Exclusive member content. Blocked; waits on Josh.
- [ ] AD-FCP-04 Partner discount offers. Blocked; stays "coming soon" until a partner offers one (waits on Josh Q19).
- [ ] AD-FCP-05 In-app premium benefits. Read-only with the economy view (B3); the +50% multiplier and the ad rules
      (OI-11, settled) stay in code.
- [ ] AD-FCP-06 *Future-ready:* membership tiers. Blocked; waits on Josh.

### §4.7 Marketplace (AD-MKT): in scope, affiliate links out (OI-02 decided 2026-11-26)

- [ ] AD-MKT-01 … AD-MKT-07 (categories, products, rich text, images, affiliate links, featured, publish).
  - **Status 2026-12-15 (T54):** 01, 02, 04, 05, 06, 07 built (01/02/05 by T52 under ruling M7, API 0.60.0; not walked
    on dev); 03 backlog (text stays the client's, M5 still stands for it).
  - **Marketplace desk built 2026-12-05 (Backend API 0.38.0, local only).** `components/MarketplaceDesk.tsx`,
    `lib/request/marketplace{,-routes}.ts`: import Josh's Bookshop sheet (dry run, then apply with its `planHash`; a
    `plan_changed` 409 drops the report), category filter with published/total counts, paged product list, publish /
    unpublish, feature / unfeature, override image from the published photos (or back to the Bookshop cover). Every edit
    sends the version read; a conflict reloads and nothing is resent. Staff only, `ROLES_SOURCE=backend` only
    (404 `MARKETPLACE_UNAVAILABLE` on mock roles). Status: 04, 06, 07 built; 01, 02, 05 partial (categories, products
    and links come only from the sheet: the backend has no create, delete, rename or link-edit route); 03 backlog (text is
    the client's, plain, changed only by re-import, backend brief M5). Anything more needs new Backend routes.
  - `contracts/openapi.yaml` re-copied at Backend `a489df7` (0.38.0). The audit parser gained `refresh_reuse`,
    `marketplace_import`, `marketplace_edit`; the FAQ contract pin moved to 0.38.0.
  - Verification: typecheck clean; `npm test` 445/445 (new `tests/marketplace-routes.test.mjs`); `npm run build`
    complete; eslint clean on the new files. **Not run against a backend with 0.38.0, and not walked in the browser**: the
    Backend's local `.env` is not set up for the auth emulator, and with mock roles the desk is hidden.
  - Original note: products waited on Josh Q16 (delivered 2026-12-04, 56 Bookshop books). No member-only items apart
      from the future discounts.
  - **Client answers 2026-11-25 (CQ-2/CQ-8; brief `../docs/briefs/client-answers-2026-11-25.md` §1, §1.1, §5):**
    affiliate links only, **no checkout**; the site sells nothing but game items (the Pass). Josh can't set up
    affiliate programmes until the site is live, because retailers want to see it first. No products and no affiliate
    accounts yet.
  - Product fields (Josh): an image (from the link or uploaded), a description / product information, and an outbound
    "Check it out" link.
  - Categories, preliminary (Josh: more later). Seed the desk with exactly these, subcategories after the colon:
    - Apparel: Shirts & Polos; Hats; Sweatshirts and Hoodies
    - Books: Children's; Historical; Travel; Aviation; Picture
    - Posters & Prints
    - Model Aircraft
    - Gifts & Accessories
    - Collectables
    - Aviation Décor
    - Pilot Equipment
    - Travel Gear: Luggage; Accessories
    - Spotter Gear
    - Travel Credit Cards
  - ⚠️ Travel Credit Cards is a financial product (brief §1.1): card programmes carry their own disclosure and
    advertiser-approval wording. Keep the category, but nothing is published in it until Josh has a programme and its
    required wording.
  - Needs Backend tables for categories and products (SH-11).

### §4.8 Users (AD-USR)

- [x] AD-USR-01 Find and view players. Built: player search by Callsign prefix and a player view in the Store desk (API
      0.47.0); the Users desk for roles. No email search (ruling).
- [x] AD-USR-02 Manage a player's rank. Built: a grant with a required reason, audited, never an edit in place (B5,
      OI-25; API 0.43.0).
- [x] AD-USR-03 Monitor achievements. Built: a player's awards in the Store player view (API 0.47.0).
- [ ] AD-USR-04 Statistics dashboard. Blocked; the metrics are still not specified (OI-22; B12 set only website targets).
- [x] AD-USR-05 First Class Pass memberships. Built: entitlements in the Store player view and a Pass grant with a reason
      and an end date (B5, OI-25; API 0.43.0).
- [x] AD-USR-06 Grant and revoke staff and photographer roles: the Users desk and role requests (with
      `ROLES_SOURCE=backend`).

### §3.9 Sponsors (MG-ADS-04/05)

- [ ] MG-ADS-04 A sponsor on a game module ("Presented by …"). Backlog. No sponsors are supplied; needs a Backend model.
- [ ] MG-ADS-05: see MG-POD-12 above.

### §4.9 Content the website needs (OI-19 ruled 12-01)

- [ ] Partner directory (WB-PTR, "Aviation Community"): an Admin desk like the FAQ desk (B11); see the scope-final
      list above. Featured partners (WB-HOM-07) = the entries' "featured" flag (D1, 2026-12-02). **D2 (2026-12-02):**
      the contact form posts to a Backend route that sends over SMTP with Josh's account to
      `atc@playairplanegames.com` and logs each message (kept 12 months); no Admin inbox view at launch (SMTP details:
      Josh Q15). No website ads at launch, so WB-HOM-08 has no Admin work.
  - **Client answer 2026-11-25 (CQ-3; brief `../docs/briefs/client-answers-2026-11-25.md` §1, §1.2):** the partner
    directory is renamed **"Aviation Community"**, with seven categories: Plane Spotting, Simulators, Mobile Games,
    Travel Forums, Aviation Events, Travel Sites, Airplane Information. No entries yet (Josh Q17).
  - Staff upkeep: the 11-25 brief left it open and proposed yes (Josh wants to edit content himself, as with the FAQ).
    The 12-01 scope ruling (B11) settles it: a staff-edited CMS document, as in the scope-final list above.
- [ ] **FAQ desk (WB-FAQ; client request 2026-11-26).** Plan: `../website/docs/briefs/faq-cms-plan.md`, section "Admin".
      **Blocked on Backend contract 0.33.0**, which the Backend builds after the joint dev deploy and announces by commit.
      Don't start until the user says go. **Started 2026-11-26 (user's go).** Built before the contract and not
      connected: `components/FaqDesk.tsx` and `lib/faq-desk.ts`, which has a provisional op shape and the `FaqSource`
      interface. `AdminApp` passes `source={null}`, so the desk explains it isn't connected. The renderer is copied
      byte-identical from website `4421f57` (`lib/faq-answer.ts`, `components/FaqAnswer.tsx`, `tests/faq-answer.test.mjs`).
      - Verification: typecheck clean, `npm test` 415/415, `npm run build:node` complete.
      - A browser walk with a temporary in-memory source (removed) covered: add, preview, keyboard reorder with
        focus and announcement, the 409 keeping typed text, the Publish dialog with Escape returning focus, publish,
        and 375 px.
      - Code review: SHIP AFTER FIXES; the three majors and four minors are fixed. The fixes are not re-walked.
      - Not walked: the Load-from-dev upload, the Remove dialogs, the demo view.
      - **Connected 2026-11-26 on Backend 0.33.0 (`c0a2b62`).**
        - The contract is vendored. `lib/request/faq.ts` and `faq-routes.ts` provide `/api/admin/faq`, `/discard`,
          `/publish`, `/export` and `/import`; only `/import` takes 3 MB.
        - Every write is followed by a fresh read. A write that succeeded but whose read then failed answers
          `{saved:true}`, and the desk reads again.
        - `lib/faq-source.ts` runs over the draft session. The desk's ops, text rule (bidi controls) and empty-category
          rule match the contract.
        - Verification: typecheck clean, `npm test` 423/423, `npm run build:node` complete.
        - Browser walk against a LOCAL FAKE with 0.33.0 rules: add a category and a question; Remove is disabled on a
          non-empty category; the 409 kept the text; the same item changed by someone else showed theirs with
          "Replace with mine" / "Keep theirs"; publish; Load from dev showed the change list and replaced the draft;
          Download for live saved `faq-v1.json`.
        - Code review: SHIP AFTER FIXES; the major and five minors are fixed.
        - Not run against the real Backend 0.33.0, which is not on dev.api; it has its own deploy sign-off.
  - The desk is staff only (admin role), and the demo admin sees an empty explanatory desk with the controls disabled
    and no sample questions.
  - It edits a draft of categories and entries: add, rename and remove, one PATCH operation per change.
  - Move up and Move down work by keyboard. Focus stays on the moved item, and a polite live region announces
    "Moved to position n of m" (the `StoreDesk.tsx` pattern).
  - Answers are plain text, with a live preview from the website's renderer module, copied byte-identical with its
    fixture tests.
  - Save sends the base version. There is Discard, Publish with a confirm dialog listing the changes, and a view of what
    is live. The dialogs trap focus, return it to the trigger and close on Escape.
  - A 409 keeps the typed text, shows a `role="alert"` notice, reloads in place and never resends. A version conflict is
    told apart from ACCOUNT_CHANGED, 401 and 403 (those go to `blockAccess`). Use `drafts.open("faq", version)` and
    `drafts.isCurrent(generation)`.
  - Checks: typecheck, test and build, then in the browser a keyboard reorder, the 409 path and a 375 px width.
  - Ruled 2026-11-26 (website `803c8fc`): Josh gets full `admin`, so the desk stays admin-only and needs no new role. An
    existing admin grants it in the Users desk on each host he uses.
  - Ruled 2026-11-26: Josh edits on the dev Admin, and the FAQ is copied to live. "Copy to live" uses the Backend's
    export and import routes (item 10 in 0.33.0):
    - On dev, "Download FAQ for live" saves the published FAQ file.
    - On the live Admin, "Load FAQ from dev" uploads it into the draft and shows the changes against what is live; the
      editor then publishes as usual.
    - Every FAQ screen shows which host it is on, so nobody publishes on the wrong one.
  - [ ] **Flight Manual into the dev draft (2026-12-02, brief `../docs/briefs/admin-faq-flight-manual-on-dev.md`).**
    Steps, mapping and every change: `docs/FAQ_FLIGHT_MANUAL.md`. The desk gained "Start from the Flight Manual"
    (dev/local, empty draft only): `lib/faq-manual.ts` converts root `docs/flight-manual.md` in the browser, shows a
    report, and sends 5 PATCH requests (`FaqSource.changeMany`) under the admin's own session. 13 categories, 94
    questions; only the 12-01 edits (contact address ×5, refresh line dropped, `/contribute`, `/photo-submission-policy`).
    **2026-12-02 (root session, under the 12-01 rulings):** the load also renames "Photo(s) of the Day" → "Plane(s) of
    the Day" (8 lines, heading included) and makes the two "browser or app" lines "app" only (279, 290). The Military
    section stays out until Josh sends it (Q20). Verification: typecheck clean, `npm test` 435/435 (the full-manual test
    checks the new edits word for word and that no "Photo of the Day" or "browser" is left). Not walked in the browser.
    Plan gate: senior lead and frontend expert, both APPROVE WITH CHANGES, all adopted.
    - Code review: SHIP AFTER FIXES. Fixed: a stale answer mid-load now closes the dialog and a load runs only into an
      empty draft (it could have resent the manual under another account); a drop ruling counts only when it applies;
      "C#" in a heading is kept; comments mixed with text stop the load; the progress text isn't announced twice. Fixes
      re-walked: the full load gives the same SHA-256. The stale path is not walked.
    - Verified locally: typecheck clean, `npm test` 435/435 (7 new), `npm run build:node` complete. Dry run against the
      REAL Backend (local `dist`, API 0.36.0 era, throwaway DB `airplane_games_faqdry_test` on the Backend's Postgres
      container, emulator project, `seedy@sites.test` granted admin via `roles:grant`), Admin dev server with
      `ROLES_SOURCE=backend`. The stored draft's SHA-256 equals the converter's output (twice). Desktop 1440 px and
      375 px: no horizontal overflow, the dialog scrolls in one region and scrolls by keyboard. A simulated 409 on part
      3 stopped after 3 requests with 2 parts kept, reloaded, focused the alert. Discard cleared the report. No console
      errors.
    - Not verified: anything hosted. `dev.admin.` deploys `main` (`11a7fcf`, API 0.30.0), which lacks the connected desk.
      Its deployed commit can't be seen from outside (`/api/admin/*` answers 401 before routing). Also not verified:
      Google sign-in, a real (not simulated) mid-load conflict, the dev backend's own history row naming the admin
      (from the code: `withHistory(..., principal, "edit")`).
    - Open for the user: the First Class Pass LINK TBD text (lines 127, 131), "(CONTACT US FORM)" (line 281; linked to /contact 2026-12-08), renaming
      "Photo of the Day" inside Josh's text, the "browser" lines 279/290, per-game categories, deploying from `main` or a
      branch zip. The Military Aircraft Identifier section has no client text: client question sent to the website
      session for `CLIENT_CONTENT_IMPORT.md`.
    - Remove the button and `lib/faq-manual.ts` after Josh's first dev publish, unless he'll send new manuals.
    - The user's step: deploy, load, review and publish on dev (`docs/FAQ_FLIGHT_MANUAL.md`).
    - 2026-12-02, the user's choice "Merge to main first": `feat/a3-desks` fast-forwarded into `main` locally (no
      merge commit); typecheck, `npm test` and `build:node` re-run on it. Push of `main` waits for the user's go.
  - **Content (client, 2026-11-25 CQ-5, delivered 2026-11-30):** the FAQ text is Josh's Flight Manual,
    `../docs/flight-manual.md` (95 Q&As, converted verbatim). Josh edits it himself in the Admin, as planned ("I would
    love the ability to change this myself"). Brief `../docs/briefs/client-answers-2026-11-25.md` §1, §2.4, §3. The
    brief's review notes on the Manual (§2.4: contact email `atc@airplanegames.com` vs `atc@playairplanegames.com`,
    "LINK TBD" placeholders, browser wording, no Military section, "Photo of the Day") are client questions; don't
    reword his text beyond the recorded rulings.

## Footer stays at the bottom of short pages (2026-11-26)

`AdminShell` wraps header, `main` and footer in `.page-frame` (a flex column, `min-height: 100dvh`; `main`
grows and keeps full width when it is `.wrap`), so on short pages (gates, sign-out, 404) the footer sits at
the bottom of the window instead of under the content. The workspace (`.admin-app`) is unchanged. Same change
in the website repo (`PublicShell`).

Verification: typecheck, `npm test` 428/428; local 404 at 1440x900 puts the footer on the window's bottom
edge. Not verified on the deployed dev Admin until it is redeployed.
