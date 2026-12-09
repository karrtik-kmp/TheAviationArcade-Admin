# Firebase Authentication setup

Firebase Authentication is the product account provider for contributors and staff.
The outer private Sites access gate remains separate. Product content routes use
Firebase identity and do not authorize requests from hosting headers.

**2026-11-16: the project is now `airplane-games-9fe1e`.** The Google account that owned the project below
changed, so it is retired and its accounts don't carry over. The new project's authorized domains (`dev.` and
`dev.admin.` first, per `firebase.json`, identical to the website's list), Google sign-in and web app config are
set again by the user. Record the new Web App id here once it exists. The paragraph below is history.

Provisioned on 2026-10-22: project `airplane-games-auth-20261022`, Web App
`1:657564884414:web:0aa58e8e36a6aa83f2adef` (`Airplane Games Website`). Auth configuration
deployment succeeded with email/password and Google enabled. The four production
Web SDK bindings and staff allowlist are configured through the Site's runtime
environment. No Firebase Hosting deployment or product domain change was performed.

The provisioner configures only these Firebase sign-in methods:

- Email and password
- Google

The checked-in [firebase.json](../firebase.json) remains the source for the Auth authorized domains and provider settings. The provisioner creates a generated deployment copy with the active owner's support email; it does not rewrite `firebase.json` or local `.dev.vars`.

## Requirements

- Node.js **22.13 or newer**, matching this website's `engines` requirement.
- A Google account authorized to create or administer the Firebase project. For an existing project, the account must have the project role needed to configure Auth and create/list Web Apps.
- Firebase CLI access through `node scripts/firebase-cli.mjs`. The wrapper invokes the current `firebase-tools@latest` using Node and npm's `npx-cli.js`; the local command help was checked with Firebase CLI **15.34.1**. Check the version resolved by the wrapper with:

  ```powershell
  node scripts/firebase-cli.mjs --version
  ```

The wrapper uses `.sites-runtime/firebase-cli-cache` as its npm cache by default, avoiding a damaged or incompatible global npm cache. `FIREBASE_NPX_PATH` can point to a different `npx-cli.js`, and `FIREBASE_NPM_CACHE` can select a different cache directory.

## Create or reuse the project and configure Auth

Run the login command in a local terminal. If the CLI displays an authorization code, enter it in the CLI/browser flow locally; do not put it in chat, a source file, or an output file.

```powershell
node scripts/firebase-cli.mjs login --no-localhost
node scripts/firebase-cli.mjs login:list
```

Then run the provisioner with the exact, non-demo project ID you intend to own. Omitting `--support-email` uses the active account at the top of `firebase login:list --json`; supplying it requires an email that matches that active CLI account.

```powershell
node scripts/provision-firebase.mjs --project-id airplane-games-9fe1e
# Or explicitly:
node scripts/provision-firebase.mjs --project-id airplane-games-9fe1e --support-email owner@example.com
```

The script checks the exact project ID in `firebase projects:list --json`. It reuses that ID when visible to the logged-in account, otherwise asks Firebase to create that exact project with display name `Airplane Games`, then confirms the same ID is visible. It preserves other `.firebaserc` keys and writes `projects.default` only after project creation or reuse succeeds.

The script lists Web Apps for that project. It reuses an app named `Airplane Games Website`, or a sole existing Web App; with no Web Apps, it creates one. If the Firebase CLI asks whether to create a Firebase Hosting site during Web App creation, choose **No**. Hosting is outside this setup.

It writes two ignored local files under `outputs/`:

- `firebase-web-config.json` contains the Firebase Web App's public client settings and the runtime binding names.
- `firebase-provision.json` contains a copy of the existing Firebase config with `supportEmail` set under Google sign-in. It retains the authorized domains from `firebase.json` and enables only email/password and Google.

Finally, it deploys only Auth configuration with `firebase deploy --only auth --project <exact-id> --config outputs/firebase-provision.json`. It does not deploy Hosting, rules, functions, or any other service. Review the generated config and the CLI's final response before treating Auth as provisioned.

Copy the four `runtimeBindings` values from `outputs/firebase-web-config.json` into the production runtime's normal configuration workflow:

- `FIREBASE_PROJECT_ID`
- `FIREBASE_WEB_API_KEY`
- `FIREBASE_AUTH_DOMAIN`
- `FIREBASE_APP_ID`

These are Web SDK client settings, not service-account credentials. Do not put Firebase refresh tokens, CLI credentials, private keys, or service-account JSON in either output. Leave `FIREBASE_AUTH_EMULATOR_HOST` unset in production. The provisioner does not edit Cloudflare/Sites variables or secrets.

## Local Auth Emulator

Use the literal demo project ID `demo-airplane-games`. The Auth emulator is fixed in [firebase.json](../firebase.json) to `127.0.0.1:9099`. Firebase demo project IDs have no live resources; with a `demo-` project, SDK calls should go only to configured emulators.

In a terminal, start only Auth:

```powershell
node scripts/firebase-cli.mjs emulators:start --only auth --project demo-airplane-games
```

In the ignored `.dev.vars` file, merge these local-only bindings with existing content. Preserve other local variables; do not replace the file. The API key and app ID below are emulator placeholders, not production settings.

```dotenv
FIREBASE_PROJECT_ID=demo-airplane-games
FIREBASE_WEB_API_KEY=fake-api-key
FIREBASE_AUTH_DOMAIN=demo-airplane-games.firebaseapp.com
FIREBASE_APP_ID=1:123:web:demo
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
```

In another terminal, run the site on a loopback URL:

```powershell
npm run dev
```

The server enables the emulator only in a development build, when the request host is loopback, the project ID starts with `demo-`, and the emulator host is a loopback host plus port. An invalid emulator setting fails closed; it does not silently redirect auth to the production Firebase service. Do not use these demo values on a deployed host.

Run `npm run demo:seed` after starting the emulator for the three local accounts
listed in README.md. The emulator's Google and email actions are simulated;
successful local checks do not prove live OAuth consent or email delivery.

## Session cookies (`AUTH_SESSION_KIND=session-cookie`)

Plan: [SESSION_COOKIES_PLAN.md](SESSION_COOKIES_PLAN.md). Everything here is read only when the mode is on.
Unset or `id-token` is today's sign-in and needs none of it. Never put a key, token or filled env file in git, a
chat or a log.

### What the user sets up

1. **Service account.** The Admin uses the same service account (`admin-session`) and custom role that the website
   session created (website plan, step S0). Do not make a second account. Make a **separate key** for the Admin:
   one key per site, so each can be rotated and deleted alone. The code calls `createSessionCookie` and `getUser`;
   the role needs what those two need (take the list from the website's S0, not from here).
2. **Refresh key.** Exactly 32 raw bytes: no newline, no base64, no hex.

   ```sh
   head -c 32 /dev/urandom > /tmp/admin-refresh.key
   ```
3. **Internal key.** The Backend's shared key for its internal refresh routes. Copy the file from
   `/var/www/dev.api.playairplanegames.com/envVar/admin-refresh-internal.key` (live: the live Backend's `envVar/`).
   Never print it. It must not be empty; one trailing newline is trimmed when the Admin reads it.
4. **`FIREBASE_SERVER_API_KEY`.** A Google Cloud API key used only on the server: restrict it to the **Token Service
   API** (`securetoken.googleapis.com`) and set **no referrer restriction** (a server call has no referrer). It is
   not the web key in `FIREBASE_WEB_API_KEY`, which is public and referrer-restricted.
5. **Install** each key file in the site's `envVar/` (dev: `/var/www/dev.admin.playairplanegames.com/envVar/`, live:
   `/var/www/admin.playairplanegames.com/envVar/`), then delete the temporary copy:

   ```sh
   install -o root -g aviation -m 0640 /tmp/admin-refresh.key /var/www/dev.admin.playairplanegames.com/envVar/admin-refresh.key
   install -o root -g aviation -m 0640 <service-account-key.json> /var/www/dev.admin.playairplanegames.com/envVar/firebase-admin-session.json
   install -o root -g aviation -m 0640 <copy-of-backend-internal-key> /var/www/dev.admin.playairplanegames.com/envVar/admin-refresh-internal.key
   ```
6. **Env file.** Set the keys listed in `web.env.example` ("Firebase session cookies") in `envVar/.env`:
   `FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE`, `ADMIN_REFRESH_KEY_FILE`, `ADMIN_REFRESH_INTERNAL_KEY_FILE`,
   `FIREBASE_SERVER_API_KEY`, `GAME_API_INTERNAL_URL` (the Backend's loopback `http://127.0.0.1:<port>`, never an
   `https://` or nginx URL), and last `AUTH_SESSION_KIND=session-cookie` with `ROLES_SOURCE=backend`.
7. **Authorized domains.** Firebase console, Authentication, Settings, Authorized domains: add `admin.` and
   `dev.admin.` (`admin.playairplanegames.com`, `dev.admin.playairplanegames.com`). Without them the Google popup
   and the verification email's return link fail.
8. Restart (`apm2 restart aviation-web-devadmin` or `aviation-web-admin`) and read the start log (next section).

### Start refusals and the start log line

With `AUTH_SESSION_KIND=session-cookie` the server (`scripts/node-server.mjs`) prints each problem, then
`Refusing to start.`, and exits 1. A bad value of `AUTH_SESSION_KIND` refuses in every mode; an **empty** value
(`AUTH_SESSION_KIND=`) is not "unset" and refuses too. Refusals:

| Message names | Meaning |
|---|---|
| `AUTH_SESSION_KIND must be id-token, session-cookie or unset` | Any other value, including empty |
| `needs ROLES_SOURCE=backend` | Mock roles would skip revocation (plan D3a) |
| `needs FIREBASE_PROJECT_ID` | Project id missing |
| `<KEY> is required` | One of the three `*_FILE` settings or `FIREBASE_SERVER_API_KEY` is unset |
| `GAME_API_INTERNAL_URL must be an http:// URL on 127.0.0.1, ::1 or localhost` | Not loopback http, or it carries credentials |
| `cannot read ... at <path>` | A key file is missing or unreadable by the process user |
| `readable by others; chmod it to 0640 or tighter` | `mode & 0o007` is set (skipped on Windows) |
| `FIREBASE_ADMIN_SERVICE_ACCOUNT_FILE is not a JSON object`, `"type" must be service_account`, `project_id is not FIREBASE_PROJECT_ID` | Wrong file, or a key from another project |
| `ADMIN_REFRESH_KEY_FILE must hold exactly 32 bytes (it has N)` | A newline, base64 or hex crept in |
| `ADMIN_REFRESH_INTERNAL_KEY_FILE is empty` | The copy is empty |

The file checks run only when the settings checks passed. When all pass, one line is logged:

```
Auth session: AUTH_SESSION_KIND=session-cookie client_email=<...> private_key_id=<...> refresh_key=<12 hex> internal_key=<12 hex> internal_url=http://127.0.0.1:<port>
```

`client_email` and `private_key_id` are public identifiers of the service account key. `refresh_key` and
`internal_key` are the first 12 hex characters of the file's SHA-256, so two copies can be compared without printing
a key. Check: `private_key_id` matches the key you made in IAM, `internal_key` matches the Backend's fingerprint,
`internal_url` is the loopback URL. A healthy `GET /api/health` means the keys loaded (a refusal means no process).

An Admin-to-Backend internal call that answers **404** is a configuration error, not "unknown token": wrong
`GAME_API_INTERNAL_URL` (through nginx, `/api/v1/internal` is 404 by design), wrong `X-Internal-Key`, or a proxy
header on the call. It shows in the log as `code=internal_404` and the visitor gets a 503, never a sign-out.

### Rotation runbooks

**Service-account key** (every 90 days; at once if it leaks):

1. IAM, the `admin-session` service account, Keys: create a new JSON key. (Leak: **delete the old key first**. New
   sign-ins and renewals then answer 503 until the new key is installed. That is intended.)
2. `install -o root -g aviation -m 0640 <new-key.json> .../envVar/firebase-admin-session.json`, replacing the file.
3. `apm2 restart aviation-web-<devadmin|admin>`. The key is read at start, so nothing changes until the restart.
4. Read the start log: `private_key_id` is the new key's. Do one sign-in.
5. IAM: delete the old key. Delete the temporary copies of the new file.

Signed-in editors are not affected: session cookies are verified against Google's public certificates, not this key.

**Refresh key** (`admin-refresh.key`): replacing it makes every stored refresh family undecryptable and every
`__Host-aa_admin_session_meta` cookie invalid. The next renewal of each family signs that editor out
(`code=envelope_undecryptable`, cookies cleared, family revoked), so **everyone signs in once**. Open drafts are
lost like on any other sign-out. Rotate only on a leak, or with notice to the editors. Steps: new key (32 bytes),
`install`, restart, check `refresh_key=` in the start log, sign in.

**Internal key** (`admin-refresh-internal.key`): rotate it **together with the Backend's copy**, because the Backend
answers 404 to any call without the matching key. Order: the Backend session installs the new key and restarts; the
user copies the new file to the Admin's `envVar/`; `apm2 restart` the Admin; compare the `internal_key=`
fingerprint with the Backend's. Between the two restarts renewals answer 503 (`internal_404`) with cookies kept; no
one is signed out. Nothing is stored under this key, so no one has to sign in again.

## References

- [Firebase CLI reference](https://firebase.google.com/docs/cli) — project, Web App, JSON output, and `deploy --only auth` commands.
- [Firebase Auth emulator connection guide](https://firebase.google.com/docs/emulator-suite/connect_auth) — demo projects and Web SDK emulator connection.
- [Firebase Web setup](https://firebase.google.com/docs/web/setup) — Web App configuration values.
