# Airplane Games Admin guide

Admin source: `H:/Work/TheAviationArcade/Admin`, split from the website repo on 2026-11-05. Start
with README.md (what was split and which modules are copies) and docs/TASKS.md, then check Git status.

## Commands

- Install: `npm run install:ci`
- Local auth: `npm run auth:emulator` (demo project, port 9099), then `npm run demo:seed`
- Admin: `npm run dev`, open `/admin/sign-in`
- Checks: `npm run typecheck`, `npm test`, `npm run build`, `npm run build:node`
- Hosted start: `node --env-file=envVar/.env dist-node/server.mjs` (README "Hosting")

## Durable boundaries

- Product authentication is Firebase email/password and Google only. Hosting gates and headers
  never authorize product actions.
- Cloud project is `airplane-games-9fe1e` (ruling 2026-11-16; `airplane-games-auth-20261022` is retired and
  its accounts don't carry over). Local tests use `demo-airplane-games` only.
  Never commit `.dev.vars*`, tokens, service-account keys or Bunny passwords.
- Server principal = Firebase project + UID. Never reassign content ownership by matching contact
  email, photo credit or display name.
- Roles come from the game backend (Backend ADR-0002) with `ROLES_SOURCE=backend`; `ROLES_SOURCE=mock`
  (default) reads `MOCK_ADMIN_EMAILS`/`MOCK_PHOTOGRAPHER_EMAILS`. Unreadable roles fail closed. No
  client-selected role grants privileges.
- Keep session-generation guards, the account-change fence and draft base versions. Never retry a
  failed write under a different account or overwrite another editor's version.
  (User 2026-11-27, `docs/SESSION_COOKIES_PLAN.md`: with server session cookies, the client's background
  cookie-mirroring tickets and locks may go; the `AccountSession` request serial, the `sessionKey` fence and draft
  base versions stay.)
- Publishing needs approval and usage offers; demo content is nonpublishable. Demo admin is view-only.
- App paths are unprefixed (`/admin`); use `SiteLink`, `sitePath`, `navigateTo`. Links to the public
  website use `PUBLIC_SITE_URL` (`lib/website-url.ts`), never paths on the admin host.
- The Admin runs as a Node server, not Cloudflare Workers. Server settings come from the process
  environment through `lib/settings.ts` only (`web.env.example`). There is no D1: its desks and routes are
  gone (A3.5); only the D1 backup export (`npm run media:export`) still reads it, until the backup is confirmed.
- The website repo has copies of the common modules (README.md lists them). A fix to auth, session,
  roles or the router goes to both repos.
- Use only client-supplied content; don't invent questions, answers, awards or thresholds.

Make focused commits, record actual verification, update docs/TASKS.md. Never rewrite published history.
