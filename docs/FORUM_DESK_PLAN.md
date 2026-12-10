# Plan: Community forum moderation desk (T45, AD-COM-01)

**Status:** planned 2026-12-10 against `../docs/briefs/community-forum.md` (user ruling 2026-12-09, "Yes, build it").
Not started: it builds against Backend T43's contract (`/v1/admin/forum/*`), vendored once the integration session
sends the version. Route names, fields and error codes below are placeholders until then; the contract wins.

## Name

The Website nav group already has **Aviation Community** (the partner directory, T27). This desk is the
**Forum** desk (nav label "Forum", eyebrow WEBSITE), so the two are never confused. Its id is `forum`.

## Scope (from the brief; nothing invented)

One desk, admins only (`!readOnly && manageRoles`, like T27), hidden for the demo account and under mock roles
(404 with no backend call, like every backend desk). Five tabs:

1. **Topics** — by category (the four launch categories come from the Backend, not hard-coded): create, edit, lock /
   unlock. Only admins create topics (members only comment).
2. **Approval queue** — members' first comments: approve or reject with a reason.
3. **Reports** — open reports: dismiss, or remove the comment with a reason.
4. **Members** — sanctions: suspend until a date the admin picks (F-4), ban (no end date), lift; each with a reason.
   Find the member with the T15 player search (Callsign prefix or principal), not by email.
5. **Appeals** — private appeals: uphold or lift, with a reason.

Every action sends a reason (the member sees it) and is audited by the Backend; the desk shows the reason length
rule from the contract and never sends an action without one. Text only (F-3); comment text is shown as plain text,
never as HTML or links (F-8).

## Shape (the house desk pattern)

- `lib/request/forum.ts` (zod: Backend answers non-strict, browser requests `.strict()`),
  `lib/request/forum-routes.ts` (`/api/admin/forum/*`, registered in `lib/request/routes.ts`; error mapping as the
  other desks: 409 VERSION_CONFLICT where the contract versions a topic, 422, 429 with `Retry-After`, 503,
  502 off-contract), `lib/forum-source.ts`, `components/ForumDesk.tsx` (tabs may split into small components if it
  grows past ~600 lines).
- `srs-areas`: AD-COM-01 from not started to partial or built, as walked; WB-COM-01 and SH-13 stay with their repos.
- `WorkspaceMap` icon, nav entry after Aviation Community, both `deskVisible` hide-lists.
- Queues are paged the way the contract pages them; counts on the tab labels only if the contract returns them.
- Tests: `tests/forum-routes.test.mjs` (mock roles 404 no call, non-staff 403, reason required, every error mapping,
  paging params validated, a contract-shaped body per route, contract version pin) and pure-helper tests for the desk.

## Open until the contract lands

- Route list and shapes; whether topics carry versions (then draft base versions and 409 as the FAQ desk does).
- Whether a removed comment can be restored (then the desk offers it; otherwise not).
- Whether the Backend returns queue counts for the Overview card.
- Brief F-1…F-10 are the user's to rule; the desk follows whatever the contract encodes and invents no limits.

## Order

Vendor the contract → delegate the slice to a Sonnet implementer → review → typecheck, `npm test`, build → commit →
walk read-only on `dev.admin.` once `dev.api.` serves the version → writes on dev only with the user's yes, TEST
content only.
