# Airplane Games — Admin

The editorial workspace for The Aviation Arcade: the photo-proposal review desk, the Aircraft
Identifier, Plane of the Day and Military desks, the Media desk, the Store desk and Users (roles).
It's the Admin that will run as `admin.playairplanegames.com` (`dev.admin.` for the dev copy).

This repo was split from the website repo (`H:\Work\TheAviationArcade\website`, commit `cb16530`)
on 2026-11-05. It holds the admin pages, the admin API routes and a **copy** of the shared modules
they need. The public website, its pages and its public API routes stay in the website repo.

Product login is **Firebase email/password and Google only**. Hosting gates and headers never
authorize actions.

## What came across and what didn't

| Here | Left in the website repo |
|---|---|
| `/admin`, `/admin/sign-in`, `/sign-out`; `/` redirects to `/admin` | Home, games, Plane of the Day, play, account, contribute, public sign-in |
| API: `admin/*`, `media/*`, `submissions/:id/photo`, `auth/*`, `account` | API: `featured`, `photos/:id`, member `submissions`, `me/roles*` |
| Admin desks: `AdminApp`, `MediaDesk`, `MilitaryWorkspace`, `StoreDesk`, `StorePlayer`, `StorePurchases`, `UsersDesk` | `AccountPage`, `Featured`, `Games`, `MediaContribute`, `PhotographerAccess`, `SubmissionForm` |
| `AdminShell` (brand, theme, account menu) | `PublicShell` (site navigation and footer) |

### Copied common modules

These exist in **both** repos. A fix to one (especially auth, session, roles or the request
router) must be made in the other as well until they're shared properly:

- Auth and session: `lib/firebase-client.ts`, `lib/firebase-config.ts`, `lib/firebase-verifier.ts`,
  `lib/product-auth.ts`, `lib/account.ts`, `lib/account-server.ts`, `lib/access.ts`,
  `app/api/auth/*`, `app/api/account`, `components/AccountSession.tsx`, `AccountControl.tsx`,
  `AccessGate.tsx`, `AuthForm.tsx`, `SignInRoute.tsx`, `SignOutPage.tsx`
- Requests and roles: `lib/request/{router,principal,roles,backend,worker,firebase-token-verifier}.ts`
  (the Admin's `router.ts` has no D1 deps and no `submissions/` member rule since A3.5; don't carry those back),
  `lib/errors.ts`, `lib/runtime/*`
- Content and data: `lib/catalog.ts`, `lib/rules.ts`, `lib/types.ts`, `lib/military.ts`,
  `lib/editorial/*`, `lib/bunny-storage.ts`, `lib/photo-storage.ts`,
  `lib/media-form.ts`, `lib/request/media*.ts`, `contracts/`
- Platform: `lib/paths.ts`, `lib/settings.ts`, `components/SiteLink.tsx`, `components/Providers.tsx`,
  `lib/demo-*`, `proxy.ts`, `scripts/node-server.mjs`, build/test `scripts/`, styles and fonts

**Deliberate Admin-only differences: a copy-back from the website must not undo them** (plan D11, D14):

- `lib/auth-policy.ts` exists in both repos but holds the Admin's values: providers `password` and `google.com`
  only (no Apple), the 24 h session, the 2-day refresh idle limit, the 14-day absolute limit, the `aa_admin_*` cookie
  names. Keep it in step with the website's by hand, value by value.
- The D14 renewal code, which the website does not have (it rejects a server-held refresh token): `lib/session-*.ts`
  (`session-signin`, `session-renewal`, `session-server`, `session-cookies`, `session-client`, `session-types`),
  `lib/refresh-*.ts` (`refresh-crypto`, `refresh-client`), `lib/auth-log.ts`, `lib/auth-mode.ts`,
  `lib/auth-client-logic.ts`, `lib/firebase-admin.ts`, and the renewal in `proxy.ts`.
- `lib/request/router.ts` (no D1, no `submissions/` rule, `sameOrigin` before the principal, cookie clearing on 401),
  `components/AccountSession.tsx` (mode switch, `sessionKey` compare, banner), `AccessGate` and
  `app/api/auth/session/route.ts` (refresh token, family registration, revoke on sign-out), `lib/firebase-verifier.ts`
  (no Apple, session-cookie verifier), `lib/request/roles.ts` (`signed-out` on a Backend 401).

Admin-only changes made to the copies: `accountSignInPath` always goes to `/admin/sign-in`, the
access gates drop the public `/account`, `/contribute` and `/play` links, sign-out lands on
`/admin/sign-in`. The account menu's "My account" and "Contribute" and the sign-in page's "Back to the
website" link to the public website (`PUBLIC_SITE_URL`, else derived from the admin host, else hidden;
`lib/website-url.ts`). Unlike the website, the Admin has no `SITE_SURFACE` switch (`lib/surface.ts`): its
pages and API routes are admin-only already; `proxy.ts` only sets the security headers.

### Shared state

Both apps read and write the **same** data: the Bunny photo zone and the game backend. The Node build
has no D1, and the Admin no longer has any D1 route: every desk reads the game backend (the old `/api/submissions/*` is
a plain 404). The D1 backup export and the last D1 code were removed on 2026-12-08 (T40).

## Commands

Use Node.js 24 (minimum 22.13).

- Install: `npm run install:ci`
- Local settings: copy `.dev.vars.example` to `.dev.vars` (never commit it)
- Auth emulator (terminal 1, port 9099): `npm run auth:emulator`; then `npm run demo:seed`
- Dev server (terminal 2): `npm run dev` at `http://127.0.0.1:5175`, then open `/admin/sign-in`. It has
  its own port, so it can run next to the website's dev server (`5173`).
- Checks: `npm run typecheck`, `npm test`, `npm run build`, `npm run build:node`

## Hosting

The Admin runs as a Node process on our Hostinger server (`docs/briefs/website-admin-hosting.md` and
`server/` in the design-docs folder): `admin.playairplanegames.com` on port 3200, `dev.admin.` on 3201.
There is no `deploy` script and no Cloudflare Worker any more.

- Build: `npm ci`, then `npm run build:node` (writes `dist/` and `dist-node/server.mjs`).
- Start, from the checkout: `node --env-file=envVar/.env dist-node/server.mjs`. Settings come from the
  process environment only (`lib/settings.ts`); `web.env.example` lists every key.
- The server refuses to start on a bad `PORT`, a `SITE_SURFACE` other than `admin` (optional), a
  `FIREBASE_AUTH_EMULATOR_HOST`, or a `PUBLIC_SITE_URL` that is not an http(s) origin. It listens on
  `HOST`/`PORT`, answers `GET /api/health` with 200 and no auth, trusts `X-Forwarded-Proto` from the one
  nginx hop (`VINEXT_TRUST_PROXY=1`; `X-Forwarded-Host` stays untrusted) and exits within 15 s on SIGTERM.
- `npm start` runs the built server locally with `.dev.vars`; a production build refuses the demo
  project and the emulator, so walk sign-in on `npm run dev` instead.

## Session cookies

`AUTH_SESSION_KIND` switches sign-in. Unset or `id-token`: the ID token is mirrored into a one-hour cookie, as
before. `session-cookie`: a 24-hour Firebase session cookie renewed in `proxy.ts` from a rotating refresh cookie
held at the Backend; the server refuses to start unless `ROLES_SOURCE=backend` and every key file is valid. An empty
value refuses to start. Switch it back and `apm2 restart` to roll back (everyone signs in once). Read:

- `docs/SESSION_COOKIES_PLAN.md` for the decisions and steps (A0 to A6; A6, the live checks, is open),
- `docs/FIREBASE_SETUP.md` for the keys, start refusals and rotation runbooks,
- `docs/AUTH_FLOW_REVIEW.md` for the flow as built, `docs/SECURITY_REVIEW.md` for the accepted risks.

The local Auth emulator (`npm run auth:emulator`) needs Java. If it is missing, put a JDK on `PATH`, e.g. Android
Studio's `jbr/bin`.

## Rules

See `AGENTS.md`. The website repo's rules apply here unchanged.
