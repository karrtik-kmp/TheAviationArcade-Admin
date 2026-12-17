/**
 * The Admin's share of the SRS (`../docs/SRS.md` §4, 2026-11-26), as the workspace shows it: the sidebar groups,
 * the status pages for areas with no desk yet, and the Overview's coverage panel.
 *
 * Statuses follow this repo's own record (`docs/TASKS.md`, "SRS requirements owned by the Admin"), not the SRS copy.
 * When a requirement changes there, change it here too. Nothing here is client content: it names the requirement and
 * what it waits for, never a product, partner, price or threshold.
 */

export type RequirementStatus = "built" | "partial" | "backlog" | "blocked";

export type Requirement = {
  id: string;
  text: string;
  status: RequirementStatus;
  /** What exists, or what it waits for. */
  note?: string;
};

/** A workspace section that has a working desk. */
export type DeskSection =
  | "Overview"
  | "Submissions"
  | "Aircraft Identifier"
  | "Plane of the Day"
  | "Military readiness"
  | "Media"
  | "Store"
  | "Users"
  | "FAQ"
  | "Aviation Community"
  | "Forum"
  | "Marketplace"
  | "Content sheets"
  | "Content databases"
  | "Game documents"
  | "Progression"
  | "Activity";

/** A section with no desk yet: its page lists the area's requirements and what blocks each. */
export type PlannedSection =
  | "Gallery"
  | "First Class Pass"
  | "Player tools"
  | "Website content";

export type Section = DeskSection | PlannedSection;

export type SrsArea = {
  id: string;
  /** The SRS section, e.g. "§4.6". */
  ref: string;
  title: string;
  /** One line on what the area is for. */
  summary: string;
  /** The desks that serve it today. */
  desks: DeskSection[];
  /** Its status page, when part of it has no desk. */
  planned?: PlannedSection;
  /** Why it waits, when the whole area waits on one thing. */
  waitsOn?: string;
  requirements: Requirement[];
};

export const srsAreas: SrsArea[] = [
  {
    id: "pod",
    ref: "§4.1",
    title: "Plane of the Day",
    summary: "Schedule, describe and publish the daily aircraft photo.",
    desks: ["Plane of the Day", "Media"],
    requirements: [
      { id: "AD-POD-01", text: "Upload aircraft images", status: "built", note: "Staff upload in Media (rights v1); the photo is then reviewed and published in Submissions. Not yet walked on dev." },
      { id: "AD-POD-02", text: "Schedule future entries by date", status: "built", note: "Scheduled status with a date. Not yet walked against the backend seed." },
      { id: "AD-POD-03", text: "Manage photographer details", status: "built", note: "Built per OI-26 (ruled 12-01): staff edit only the entry's credit text; the photographer's own name and handle stay theirs." },
      { id: "AD-POD-04", text: "Manage photographer social media links", status: "partial", note: "Instagram only, shown with the photographer's consent. Which other networks is Josh's call; then a backend schema change." },
      { id: "AD-POD-05", text: "Manage aircraft information", status: "built", note: "Make, model and variant: the photographer's, or staff text on the entry (API 0.58.0). Not walked on dev." },
      { id: "AD-POD-06", text: "Preview a scheduled entry", status: "built", note: "An approximate preview of the saved entry, public fields only, in the Plane of the Day desk." },
      { id: "AD-POD-07", text: "Publish and unpublish entries", status: "partial", note: "Unpublish (published to archived) still to walk against the backend." },
      { id: "AD-POD-08", text: "Reorder the recent gallery (optional)", status: "built", note: "Gallery order on the entry (API 0.58.0). Not walked on dev." },
    ],
  },
  {
    id: "gallery",
    ref: "§4.2",
    title: "Gallery",
    summary: "Archived images, gallery order and featured images.",
    desks: ["Plane of the Day"],
    planned: "Gallery",
    requirements: [
      { id: "AD-GAL-01", text: "Manage archived images", status: "built", note: "The Archive filter in the Plane of the Day desk: entries past their date (OI-27, ruled 12-01)." },
      { id: "AD-GAL-02", text: "Set gallery order", status: "built", note: "With AD-POD-08, in the Plane of the Day desk. Not walked on dev." },
      { id: "AD-GAL-03", text: "Mark featured images", status: "built", note: "A featured flag on the entry, in the Plane of the Day desk (API 0.58.0). Not walked on dev." },
    ],
  },
  {
    id: "submissions",
    ref: "§4.3",
    title: "Photographer submissions",
    summary: "Every photo is reviewed before it is public.",
    desks: ["Submissions", "Media"],
    requirements: [
      { id: "AD-SUB-01", text: "Review photo submissions", status: "built" },
      { id: "AD-SUB-02", text: "Publish, request changes or decline with a reason", status: "built", note: "API 0.30.0. Not on dev yet." },
      { id: "AD-SUB-03", text: "Manage submission status", status: "built", note: "Review queues, reopen, withdraw a decision." },
      { id: "AD-SUB-04", text: "View the photographer's release acknowledgement", status: "built", note: "Photo Submission Agreement of 2026-12-01." },
      { id: "AD-SUB-05", text: "Feature an approved photo as the Plane of the Day", status: "built", note: "Start a Plane of the Day draft after publishing." },
    ],
  },
  {
    id: "content",
    ref: "§4.4",
    title: "Game content",
    summary: "Questions and reference data for the eight game modules.",
    desks: ["Aircraft Identifier", "Military readiness", "Content sheets", "Game documents", "Content databases"],
    requirements: [
      { id: "AD-CNT-01", text: "Manage questions", status: "built", note: "Answers come only from client sheets (OI-10, ruled 12-01); the desks check photos, rights and rank." },
      { id: "AD-CNT-02", text: "Airport database", status: "built", note: "Read-only list of the airport codes in use with OurAirports names (ruling 12-15, names only). Built against API 0.63.0 (Backend 14bdcb8); not on dev yet, not walked." },
      { id: "AD-CNT-03", text: "Aircraft database", status: "partial", note: "Aircraft tags and Clipper Card names are reviewed and published in Game documents. The attribute grid waits on Josh." },
      { id: "AD-CNT-04", text: "Call sign database", status: "built", note: "The client's Call Sign Match master, imported and exported in Content sheets (ATC Match the same). Answers stay the client's (OI-10)." },
      { id: "AD-CNT-05", text: "Tail identifier database", status: "blocked", note: "Waits on Josh's Tail content (Q7)." },
      { id: "AD-CNT-06", text: "Runway layouts", status: "built", note: "Runway sheet import/export in Content sheets and a read-only list; about 22 rows import until Josh sends the photos (photo-less rows skipped, ruling). Not dealt yet (no deal policy). Built against API 0.62.0 (Backend 3cc2438); not on dev yet, not walked." },
      { id: "AD-CNT-07", text: "Code Search data", status: "built", note: "Built (by ruling): import and export in Content sheets. No per-board editing, because answers are client content (OI-10)." },
      { id: "AD-CNT-08", text: "Import and export client sheets", status: "built", note: "Content sheets: dry run, confirm, apply and export for eight modules, Tail import and export only (Military applies on dev.admin. too, ruling 12-17); Field Awards in Game documents." },
    ],
  },
  {
    id: "progression",
    ref: "§4.5",
    title: "Progression",
    summary: "Status Points, Miles, rank thresholds, rewards and subscription settings.",
    desks: ["Progression"],
    requirements: [
      { id: "AD-PRG-01", text: "Configure Status Point awards", status: "built", note: "Read-only (OI-09): the live values and the order they apply in; values stay in backend code." },
      { id: "AD-PRG-02", text: "Configure Miles awards", status: "built", note: "Read-only (OI-09), with the streak Miles and the Pleasure Cruise cap." },
      { id: "AD-PRG-03", text: "Configure rank thresholds", status: "built", note: "Read-only (OI-09): the five ranks and their Status Points." },
      { id: "AD-PRG-04", text: "Configure rewards", status: "partial", note: "Read-only hints, Trips and dealing; the perfect-Trip bonus and the member daily hint are not in the backend yet." },
      { id: "AD-PRG-05", text: "Configure subscription settings", status: "partial", note: "Read-only First Class multiplier; prices wait on Josh." },
    ],
  },
  {
    id: "fcp",
    ref: "§4.6",
    title: "First Class Pass",
    summary: "Member benefits that grow over time, managed here.",
    desks: [],
    planned: "First Class Pass",
    requirements: [
      { id: "AD-FCP-01", text: "Manage subscription benefits", status: "blocked", note: "Waits on Josh: the Pass prices and benefits." },
      { id: "AD-FCP-02", text: "Manage premium downloadable content", status: "blocked", note: "Waits on Josh (OI-17): his wallpaper collections per aircraft type." },
      { id: "AD-FCP-03", text: "Manage exclusive member content", status: "blocked", note: "Waits on Josh: what the member content is." },
      { id: "AD-FCP-04", text: "Manage partner discount offers", status: "blocked", note: "Waits on Josh (OI-18): a partner with an offer." },
      { id: "AD-FCP-05", text: "Configure in-app premium benefits", status: "partial", note: "The First Class multiplier is shown read-only in Progression (OI-09); ad rules settled (OI-11)." },
      { id: "AD-FCP-06", text: "Manage membership tiers (future-ready)", status: "blocked", note: "Waits on Josh: tiers beyond the one Pass." },
    ],
  },
  {
    id: "marketplace",
    ref: "§4.7",
    title: "Marketplace",
    summary: "The affiliate marketplace the website shows: affiliate links only, no checkout.",
    desks: ["Marketplace"],
    requirements: [
      { id: "AD-MKT-01", text: "Manage product categories", status: "built", note: "From the Bookshop sheet, plus staff create and rename; the slug never changes (ruling M7, API 0.60.0). Not walked on dev." },
      { id: "AD-MKT-02", text: "Manage products", status: "built", note: "Bookshop sheet import with a dry run, plus staff create of one Bookshop product (M7). No delete: unpublish instead. Not walked on dev." },
      { id: "AD-MKT-03", text: "Edit product text in a rich content editor", status: "backlog", note: "Text is the client's, plain, and changes only by re-import (backend brief M5)." },
      { id: "AD-MKT-04", text: "Manage product images", status: "built", note: "The Bookshop cover, or an override from the published photos." },
      { id: "AD-MKT-05", text: "Manage affiliate links", status: "built", note: "From the sheet, plus a staff edit for the same book (M7); a re-import's dry run lists the staff links it would overwrite. Not walked on dev." },
      { id: "AD-MKT-06", text: "Mark featured products", status: "built" },
      { id: "AD-MKT-07", text: "Publish and unpublish products", status: "built" },
    ],
  },
  {
    id: "users",
    ref: "§4.8",
    title: "Players and staff",
    summary: "Find players, their purchases and Pass, and who holds which role.",
    desks: ["Users", "Store"],
    planned: "Player tools",
    requirements: [
      { id: "AD-USR-01", text: "Find and view players", status: "built", note: "Player search by Callsign prefix and a player view in the Store desk (API 0.47.0); the Users desk for roles. No email search (ruling)." },
      { id: "AD-USR-02", text: "Manage a player's rank", status: "built", note: "A rank grant from the Store desk's player view: required reason, confirm, audited, no undo (OI-25)." },
      { id: "AD-USR-03", text: "Monitor achievements", status: "built", note: "A player's awards in the Store desk's player view, matching their Logbook (API 0.47.0)." },
      { id: "AD-USR-04", text: "Statistics dashboard", status: "blocked", note: "OI-22: the metrics are not specified." },
      { id: "AD-USR-05", text: "Manage First Class Pass memberships", status: "built", note: "Entitlements and a Pass grant with an end date and a required reason, from the Store desk's player view (OI-25)." },
      { id: "AD-USR-06", text: "Grant and revoke staff; block and unblock photo submission", status: "built", note: "Backend roles only." },
    ],
  },
  {
    id: "website",
    ref: "§4.8–4.9",
    title: "Website content",
    summary: "What the public website shows that someone keeps up to date.",
    desks: ["FAQ", "Aviation Community", "Forum"],
    planned: "Website content",
    requirements: [
      { id: "AD-FAQ-01", text: "Edit and publish the FAQ and gameplay guides", status: "built", note: "API 0.33.0." },
      { id: "AD-FAQ-02", text: "Copy the FAQ from dev to live", status: "built", note: "Export on dev, import into the live draft, publish on live." },
      { id: "WB-PTR", text: "Aviation Community directory", status: "partial", note: "Admin desk and backend document built (API 0.45.0, featured flag per OI-19). The website pages are the Website's (WB-PTR-01…05). Entries wait on Josh (Q17)." },
      { id: "WB-CON", text: "Contact-form inbox", status: "backlog", note: "No inbox at launch: the backend mails atc@playairplanegames.com and logs each message (ruled 12-02)." },
      { id: "WB-HOM-07/08", text: "Homepage featured partners and ad placements", status: "backlog", note: "Featured partners = the Aviation Community featured flag. No website ads at launch (ruled 12-01)." },
      { id: "AD-COM-01", text: "Moderate the community forum", status: "partial", note: "Forum desk built in the Admin against API 0.53.0 (topics, approval queue, reports, members, appeals, action log). Walked once dev.api. serves 0.53.0; member participation is off until the owner switches it on." },
    ],
  },
];

export const plannedSections: PlannedSection[] = srsAreas.flatMap((area) => (area.planned ? [area.planned] : []));

export function isPlanned(section: Section): section is PlannedSection {
  return (plannedSections as string[]).includes(section);
}

export function areaForPlanned(section: PlannedSection): SrsArea {
  const area = srsAreas.find((item) => item.planned === section);
  if (!area) throw new Error(`No SRS area for ${section}`);
  return area;
}

/** The sidebar, in SRS order. Planned items open a status page. */
export const navGroups: { caption: string; items: Section[] }[] = [
  { caption: "Workspace", items: ["Overview", "Activity"] },
  { caption: "Photos", items: ["Submissions", "Plane of the Day", "Media", "Gallery"] },
  { caption: "Game content", items: ["Aircraft Identifier", "Military readiness", "Content sheets", "Game documents", "Content databases"] },
  { caption: "Players", items: ["Users", "Store", "Player tools", "First Class Pass", "Progression"] },
  { caption: "Website", items: ["FAQ", "Aviation Community", "Forum", "Marketplace", "Website content"] },
];

export type Coverage = Record<RequirementStatus, number> & { total: number };

export function coverage(requirements: Requirement[]): Coverage {
  const counts: Coverage = { built: 0, partial: 0, backlog: 0, blocked: 0, total: requirements.length };
  for (const requirement of requirements) counts[requirement.status] += 1;
  return counts;
}

export const statusLabel: Record<RequirementStatus, string> = {
  built: "Built",
  partial: "Partial",
  backlog: "Not started",
  blocked: "Blocked",
};
