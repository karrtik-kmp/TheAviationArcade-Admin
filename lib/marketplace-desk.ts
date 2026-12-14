/** Pure helpers for the Marketplace desk (no zod, so the browser bundle stays small). Relative imports only. */

/** Exactly the backend's `slugify` (src/marketplace/bookshop-import.ts). The desk only previews it; the backend decides. */
export function slugify(value: string, max = 80): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
}

/** The product id a 409 `already_exists` message names, or null when none is found (the message is free text). */
export function existingIdFrom(message: string): number | null {
  // Only a number after the word "product": a stray number (a row, a count) must never open the wrong product.
  const found = /\bproduct\s+(?:id\s+)?#?([1-9][0-9]{0,14})(?![0-9])/i.exec(message);
  return found ? Number(found[1]) : null;
}
