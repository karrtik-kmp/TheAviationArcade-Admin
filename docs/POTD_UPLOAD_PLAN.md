# Staff photo upload in the Admin (T48a, AD-POD-01)

Status: plan, 2026-12-11. No contract change: Backend `POST /v1/admin/media` through the Admin's existing
`POST /api/media` (`lib/request/media-routes.ts`, `upload`).

## Why

Staff can only make a Plane of the Day entry from a photo a photographer sent from the website. The coordinator's
assignment (12-11) asks for a staff upload screen in the Admin, with the same rights, licence and review rules as a
submitted photo. The uploaded photo still has to be reviewed and published before the PotD desk can use it.

## What exists (reuse, don't rewrite)

- Route `POST /api/media`: checks `Idempotency-Key`, `X-Rights-Statement` (`v1_own` | `v1_authorised`), the
  content type (JPEG/PNG), declared and counted size (5 MiB); maps backend errors; answers the new media item (201,
  or 200 on an idempotent replay). Gate: photographer **or** staff; mock roles 404.
- `lib/media-form.ts` (browser-safe): `RIGHTS_STATEMENT` (question, two v1 options, consent text),
  `precheckImage` (sniffs JPEG/PNG, 5 MiB, 4096 px side), `createUploadKeys` (one key per file and target, reused
  on a retry, renewed on a different file), `mediaOutcome(status, code)`.
- The Media desk (`components/MediaDesk.tsx`), shown in the workspace's Media section (`!readOnly && manageRoles`),
  lists photos; a new upload appears in Submissions for review (licence, credit, publish).

## Build

1. **Upload panel at the top of the Media section** (not Submissions), staff only:
   - A file input (JPEG or PNG), `precheckImage` on choose: an empty, too-large, wrong-type or too-wide file is
     refused in the browser with a plain message, and nothing is sent.
   - The rights question as a radio group with `RIGHTS_STATEMENT.options` (v1; the Admin's upload stays on rights v1,
     as TASKS notes), and the consent text as a required checkbox. Upload is disabled until a valid file, a choice and
     the tick are present.
   - Send: `POST /api/media` with the file bytes as the body, `Content-Type` from the sniffed type,
     `Idempotency-Key` from `createUploadKeys` (`"create"` target), `X-Rights-Statement`, and the
     `X-Account-Session` fence the other desk writes send. Never retried automatically.
   - Outcome by `mediaOutcome`: ok → "Uploaded as photo <id>. Add its licence and credit and publish it in
     Submissions; then it can be used for Plane of the Day." and refresh the list and the review counts
     (`onWritten`); retryable → keep the key, say try again (Retry-After if given); keyReused → mint a new key and
     say try again; fileRejected → the route's message; conflict/error → the route's message; roleLost / fenced →
     the desk's existing blocked path (`onBlocked`). The form resets only on success.
   - Busy state while sending; the button says "Uploading…"; one request at a time.
2. **Pointer in the PotD desk:** under "New draft from a published photo", one line: "A new photo? Upload it in Media,
   then publish it in Submissions." (text only, no link logic beyond the existing section navigation if trivial).
3. **Who sees it:** the panel renders only for a staff principal. The workspace already hides Media from the demo
   admin (`readOnly`) and from accounts without backend roles. A photographer-only account never gets the panel; the
   route keeps its existing gate (it already serves photographers' versions and its tests cover that), so no server
   change.

## Tests

- A small pure helper for the upload request (headers from file type, key, statement) and for the outcome text, unit
  tested in `tests/` (node test runner, like `tests/media-form.test.mjs`).
- Typecheck, `npm test`, build, eslint on the touched files.

## Not in scope

New versions of an existing photo, rights v2, editing the licence at upload (done in Submissions after), drag and
drop, several files at once, a progress bar.

## Plan review (frontend-expert, 2026-12-11): approve with changes, all taken

Access confirmed: a photographer-only account is turned away at the workspace layout (`decideAccess`, `lib/account.ts`);
the demo admin is `readOnly`, which hides Media; `manageRoles` is per deployment (`ROLES_SOURCE`), not per account.

1. The panel lives **inside** `MediaDesk` behind a `staffUpload` prop (set only by the Media section), so success can
   call the desk's `reload()` and `onWritten`, and the desk key clears it on an account change.
2. Reuse the desk's write path: `callMedia` (widened to send a raw body and extra headers), `accountHeaders`,
   `blockStatus` → `onBlocked` (covers role lost and fenced), `failureText`, `NoticeBar`, and the `save()` busy/notice
   sequence.
3. Keys: `keys.keyFor(file, "create", statement)` and `keys.settle(mediaOutcome(...))` after every answer; the new
   photo's id is the answer's `id`.
4. No Retry-After handling; `failureText` words the retryable case.
5. A stale `precheckImage` result (the file changed meanwhile) is ignored.
6. Accessibility: a visible label on the file input; the precheck message tied by `aria-describedby` with
   `aria-invalid`; Fluent `RadioGroup` labelled with the question; a labelled consent checkbox; the button stays
   focusable (`disabledFocusable`) or the missing step is said on submit; the result through `NoticeBar`, focus moved
   to it.
7. PotD: correct the existing hint above "Open the Media desk" (photos are published in Submissions) instead of a new
   line.
8. Tests: one unit test of outcome → message and the key's settle order; a browser check of the panel at phone width.

Open question for the user (not blocking): the v1 rights options are worded as the uploader ("I took this photo…",
"I'm authorised by…"). Staff pick whichever is true; confirm Josh is content with that wording for staff uploads.
