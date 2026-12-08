# SRS wave (2026-12-08): what the Admin can build on Backend API 0.40.0 today

Source: `../docs/SRS.md` §4 and `docs/TASKS.md` "SRS requirements owned by the Admin". Only items the vendored
contract (`contracts/openapi.yaml`, 0.40.0) already serves are in this wave. Everything else waits on a Backend route
or on Josh (list at the end) and is **not** built here.

## Decisions

- Every new desk follows the Marketplace desk pattern: `lib/request/<x>.ts` (zod parsers, backend answers drop unknown
  keys, browser requests `.strict()`), `lib/request/<x>-routes.ts` (staff audience, `ROLES_SOURCE=mock` → 404
  `<X>_UNAVAILABLE` with no backend call, admin's own token, 409 reload never resend, 503 `BUSY` with `Retry-After`),
  `components/<X>Desk.tsx`, `tests/<x>-routes.test.mjs` with contract checks.
- Client sheets are the only source of question/answer/award text (rule 5, OI-10). The desks upload, preview, confirm and
  publish; they never type content.
- Implementers own only their new files. The lead (this session) wires `lib/request/routes.ts`, `components/AdminApp.tsx`
  and `lib/srs-areas.ts`, and updates `docs/TASKS.md`.

## Plan gate (2026-12-08): senior lead, backend expert, frontend expert — all APPROVE WITH CHANGES, adopted

- Lead foundation before the implementers: `BackendClient.getFile` (xlsx download) and `BackendError.body` (a 422
  import report) in `lib/request/backend.ts` (additive; copied module, the website copies it when needed); the upload
  helper moved to `lib/request/xlsx-upload.ts`, Marketplace refactored onto it.
- Imports: `dryRun` + `confirm` together is 400; an apply without `confirm` is allowed (create-only, admin export,
  replay); `import_in_progress` → 503 BUSY; a 422 with a report shows the rows, without one is "dry run first".
- T2: report and plan hash bound to the module they were made for; a retirement needs a confirm dialog; Military is
  dry-run only on `dev.admin.` (hosted dev stays on the 10-26 content, ruling 12-02).
- T3: Field Awards import is dry run → confirm too; `acknowledgeCardRemoval` for Clipper Cards; `nothing_to_publish` is
  not a reload. Lead's call on the senior lead's question: an award with `targetNeedsRuling` blocks Publish with a
  warning; staff never type a target (rule 5).
- T4: the preview shows public fields only (never `credit`, answers or distractors) and reuses `LinkedPhoto`; Archive =
  published or archived entries before today (UTC).
- Statuses: AD-CNT-03 and AD-CNT-07 become partial, not built.
- Open (Backend): when a stored draft is invalid the documents list answers 422 with no `draftVersion`, so the desk
  cannot offer a discard.

## Tasks

### T1 Labels and scope panel (lead) — XS
`lib/srs-areas.ts`: "Plane of the Day" everywhere; OI-09/10/19/25/26/27 rows show the 12-01 rulings (read-only economy
waits on a Backend route; AD-CNT-01 built per B4; AD-GAL-01 = PotD entries past their date; WB-PTR/WB-CON per B11/D2;
AD-COM-01 stays not in the proposal). `lib/catalog.ts`: drop the working-title comment. `docs/ASSET_PROVENANCE.md`:
drop the caveat. Accept: no "Picture of the Day" or "working title" left; typecheck and tests pass.

### T2 Content sheets desk (AD-CNT-08, AD-CNT-07) — M, implementer A
`POST /v1/admin/content/{module}/imports` (`dryRun=true` first; apply with `confirm=<planHash>` when the plan updates or
retires; 409 `plan_changed` drops the report) and `GET …/{module}/export` (xlsx download) for the four importable modules
`identifier`, `aircraft-identifier-military`, `airport-spotter`, `code-search`.
Files: `lib/request/content-sheet.ts`, `lib/request/content-sheet-routes.ts`, `components/ContentSheetsDesk.tsx`,
`tests/content-sheet-routes.test.mjs`.
Accept: dry-run report (counts, per-row actions, diffs, retirements, warnings, row errors) shown before any write;
apply sends the hash it showed; export downloads the backend's file; mock roles 404 without a backend call; tests pass.

### T3 Game documents desk (AD-CNT-03 aircraft tags; Field Awards; Clipper Cards) — M, implementer B
`GET /v1/admin/content/documents`, `GET …/{name}/draft`, `POST …/{name}/draft/discard`, `POST …/{name}/publish`, and
`POST …/field-awards/imports` (the client's Field Awards sheet into the draft) for `field-awards`, `clipper-cards`,
`aircraft-tags`. Read, review pending edits, discard, publish with a confirm dialog. **No hand editing in this wave**
(the PATCH forms are a follow-up if the user wants them).
Files: `lib/request/documents.ts`, `lib/request/documents-routes.ts`, `components/DocumentsDesk.tsx`,
`tests/documents-routes.test.mjs`.
Accept: publish sends the draft version read; 409 reloads; mock roles 404; tests pass.

### T4 Plane of the Day preview and archive (AD-POD-06, AD-GAL-01) — S, implementer C
In the PotD desk: a read-only preview of an entry as the website and game would show it (photo via the existing
`PhotoLink` preview, title, aircraft, credit, description, date); an "Archive" view listing entries whose `dateKey` is
before today (UTC), newest first. No new backend calls.
Files: `components/PotdDesk.tsx`, `lib/potd-desk.ts`, `tests/potd-desk.test.mjs` (new or existing).
Accept: preview works for draft and scheduled entries; archive filter unit-tested (date boundary); keyboard and 375 px OK.

### Checkpoint (lead)
Wire T2/T3 into `routes.ts` and `AdminApp.tsx` (admin-only sections, hidden on mock roles like Marketplace), update
`srs-areas.ts` statuses. `npm run typecheck`, `npm test`, `npm run build`. Then an independent `code-reviewer` pass on the
diff; fix its findings; re-run checks; record in `docs/TASKS.md`.

## Not in this wave (waits on others)

| Item | Waits on |
|---|---|
| AD-PRG-01…05, AD-FCP-05 read-only economy view | Backend read-only economy route (B3) |
| AD-USR-02, AD-USR-05 grants | Backend grant routes with reason and end date (B5) |
| AD-POD-03/04/05, airport field (OI-29) | Backend PotD fields (B8) |
| Aviation Community desk (WB-PTR) | Backend document with `featured` (B11, D1); entries: Josh Q17 |
| AD-GAL-02/03, AD-POD-08 | Backend order and featured fields |
| AD-USR-03 achievements, AD-USR-04 stats | Backend staff reads; metrics unspecified |
| AD-FCP-01…04, 06 | Backend tables (SH-11); content from Josh (Q6, Q19) |
| AD-CNT-02/04/05/06 | Client data |
| AD-MKT-01/02/03/05 beyond the sheet | Backend create/rename/edit routes |
| AD-COM-01 forum moderation | Not in the proposal (OI-04) |
