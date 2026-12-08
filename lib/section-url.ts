/** The open workspace section in the address bar (`?section=`), so reload, links and back/forward reach the same desk. */
import { navGroups, type Section } from "./srs-areas.ts";

const known = new Set<string>(navGroups.flatMap((group) => group.items));

/** The section a URL's search string asks for, if it is a known one this account may open; otherwise Overview. */
export function sectionFromSearch(search: string, mayOpen: (section: Section) => boolean): Section {
  const asked = new URLSearchParams(search).get("section");
  return asked && known.has(asked) && mayOpen(asked as Section) ? (asked as Section) : "Overview";
}

/** The search string for showing `section`, keeping any other params. Overview has no param. */
export function searchFor(search: string, section: Section): string {
  const params = new URLSearchParams(search);
  if (section === "Overview") params.delete("section");
  else params.set("section", section);
  const next = params.toString();
  return next ? `?${next}` : "";
}
