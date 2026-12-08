# The Flight Manual into the FAQ on dev (2026-12-02)

Brief: root `docs/briefs/admin-faq-flight-manual-on-dev.md`. Goal: Josh's Flight Manual (root `docs/flight-manual.md`,
his text, word for word) in the dev FAQ draft, reviewed and published, so `dev.playairplanegames.com/faq` stops showing
"Coming soon".

## How it loads

The FAQ desk has a **Start from the Flight Manual** button. It shows only on the dev Admin (and a local one), and only
while the draft has no categories, so it can never overwrite anyone's work. The admin picks `docs/flight-manual.md`. The
browser converts it (`lib/faq-manual.ts`) and shows a report before anything is sent. **Load into the draft** then sends
the questions through the desk's usual route in 5 requests. Each request carries the draft version the last answer gave.
They are saved under the signed-in admin's account, and the backend's draft history names that person. Nothing is
published until someone presses Publish.

Why not the other two ways in the brief:
- A script with the user's admin token: the token would have to be copied out of the browser, and a Google account has
  no password to sign in with from a script.
- An import file (`FaqExport`): the Admin would need the backend's canonical sha256 byte for byte. The file would also
  claim a dev publish (`sourceHost`, `sourceVersion`) that never happened.

Mapping: `##` and `###` headings become categories, `####` headings questions, and the text up to the next heading the
answer. Each game under "Individual Game FAQs" is its own category, so "What clues should I look for?" stays under Airport
Spotter. Bold markers (`**`) are dropped and the words kept, because the FAQ is plain text. List lines keep their "- ".
Result: **13 categories, 94 questions**.

Changed, by the rulings of 2026-12-01 (root `docs/PROJECT_STATE.md` §3), and nothing else:

| Line(s) | Change | Ruling |
|---|---|---|
| 45, 245, 251, 263, 300 | `atc@airplanegames.com` → `atc@playairplanegames.com` | Names, 12-01 ("Flight Manual corrected") |
| 278 | "- Refresh the page or restart the game." removed | A6: drop "refresh the page" |
| 153 | "[Photo Submission page – LINK TBD]" → "Photo Submission page (/contribute)" | A6: link the LINK TBD spots |
| 195 | "[Photo Submission Terms and Conditions – LINK TBD]" → "Photo Submission Terms and Conditions (/photo-submission-policy)" | A6 (the site's only submission terms: "Photo Submission Policy and Image License Agreement") |
| 137 (heading), 149, 205, 207, 211, 217, 219 | "Photo of the Day" → "Plane of the Day" | Names, 12-01 (added to the load 2026-12-02) |
| 215 | "Can I see previous Photos of the Day?" → "Can I see previous Planes of the Day?" | Names, 12-01 (added 2026-12-02) |
| 281 | "(CONTACT US FORM)" → "the contact form (/contact)" | User, 2026-12-08: link the website's `/contact` page (website `4dfa3f1`) |
| 279 | "Make sure your browser or app is up to date." → "Make sure your app is up to date." | A6: the games are app-only (added 2026-12-02) |
| 290 | "Your browser or app version, if available." → "Your app version, if available." | A6: the games are app-only (added 2026-12-02) |

Not loaded, because the FAQ has no place for it (the report lists each line): the conversion note (line 1), the title
and introduction (lines 3–11, including the intro's "(CONTACT US FORM)"), the "Individual Game FAQs" intro (302–304),
the seven game taglines (308, 347, 375, 410, 459, 502, 542; Call Sign Match's tagline was converted as a `####`
heading with no answer), and the whole "Still Have Questions?" section (580–590).

Left as Josh wrote it, to settle on the desk before publishing:
- Lines 127, 131: "[First Class Pass page – LINK TBD]". There's no First Class Pass page yet (WB-FCP-01).
- No Military Aircraft Identifier section. A6 asks for one, but the manual has no client text for it, so none was
  written. It is on Josh's list as Q20 and joins the FAQ when he sends it.

## Steps for the user (dev only)

**1. Deploy an Admin that has the desk.** `dev.admin.` deploys the `main` zip of `karrtik-kmp/TheAviationArcade-Admin`
(`ADMIN_ZIP_URL`). The user chose to merge first (2026-12-02): `feat/a3-desks` was fast-forwarded into `main`, which
now carries the connected FAQ desk (`9b24f4c`) and this loader. Before the deploy, `main` must be pushed to GitHub,
because the server downloads it from there. On the server, check what runs now, deploy, and check again:

```bash
sudo cat /var/www/dev.admin.playairplanegames.com/html/.deployed-from
sudo ./web-deploy.sh devadmin
sudo cat /var/www/dev.admin.playairplanegames.com/html/.deployed-from
```

`.deployed-from` records the zip's sha256, not the commit. Confirm the commit on GitHub (`main` at the commit given in the
Admin's report) at the time of the deploy. `admin.` also installs from `main`, so its next `sudo ./web-deploy.sh admin`
takes this build too. Deploy `admin` only when the live Admin should have it. The live backend must be on API 0.33.0 or
later for the FAQ desk.

**2. Check the dev Admin's env** (`/var/www/dev.admin.playairplanegames.com/envVar/.env`). The FAQ desk needs the backend
for roles:

```
SITE_URL=https://dev.admin.playairplanegames.com
PUBLIC_SITE_URL=https://dev.playairplanegames.com
ROLES_SOURCE=backend
GAME_API_BASE_URL=http://127.0.0.1:3001
DEV_DEMO_WAIVER=dev-demo
```

`3001` is the dev backend in `server/setup.conf.example`; use the port your `setup.conf` gives `dev`.
`DEV_DEMO_WAIVER` goes on the dev Admin only, never on `admin.`. Restart after editing: the deploy does it, or
`apm2 restart aviation-web-devadmin`. The FAQ routes are unchanged from API 0.33.0, so `dev.api` on 0.35.0 or 0.36.0 is fine.

**3. Load.** Sign in on `https://dev.admin.playairplanegames.com/admin` with your own admin account (not the demo
account; Josh's account once an admin grants him `admin` in Users). Open **Website → FAQ**. The host note should say
"Dev Admin". Press **Start from the Flight Manual**, choose `H:\Work\TheAviationArcade\docs\flight-manual.md`, read the
report, then press **Load into the draft**. It should say "13 categories, 94 questions". The report stays above the draft
until Reload or Discard. The same list is in this file.

If a part fails, the desk says how many parts were saved, reloads, and resends nothing. To start over, press **Discard the
draft**, then **Start from the Flight Manual** again.

**4. Review.** Settle the points under "Decide before publishing" by editing the answers on the desk, or leave them as
they are. Check the preview.

**5. Publish** on the desk. Within about a minute (the website caches for 60 s), `https://dev.playairplanegames.com/faq`
shows the FAQ. A check from the command line:

```bash
curl -s https://dev.api.playairplanegames.com/api/v1/public/faq | head -c 300
```

Copying to live is out of scope (AD-FAQ-02: Download FAQ for live, then load it on `admin.`).

**After Josh's first dev publish:** remove the button and `lib/faq-manual.ts` (with its test), or keep them for a new
manual from Josh. The button only shows on an empty draft, so it does no harm in the meantime.
