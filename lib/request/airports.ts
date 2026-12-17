/**
 * Airport database and Runway layouts (AD-CNT-02, AD-CNT-06; openapi 0.61.0 PLANNED, built at 0.62.0, Backend T56): the staff list
 * of airport codes in use with OurAirports names (reference data, names only; ruling 2026-12-15) and the read of the Runway
 * Identifier items. Until the backend serves them both answer 404. Backend answers drop unknown keys. All text is plain.
 * Relative imports only.
 */
import { z } from "zod";

const httpsUrl = z.string().max(2048).refine((v) => { try { return new URL(v).protocol === "https:"; } catch { return false; } });
import { contentItemSchema } from "./military.ts";

export const runwayModule = "runway-identifier";

export const airportErrorCodes = {
  AIRPORTS_UNAVAILABLE: "AIRPORTS_UNAVAILABLE",
  /** 404 from the backend: the Runway module needs API 0.62.0, the airport list 0.63.0. */
  AIRPORTS_NOT_BUILT: "AIRPORTS_NOT_BUILT",
  BACKEND_NOT_CONNECTED: "BACKEND_NOT_CONNECTED",
  ROLES_UNAVAILABLE: "ROLES_UNAVAILABLE",
  BACKEND_UNAVAILABLE: "BACKEND_UNAVAILABLE",
  FORBIDDEN: "FORBIDDEN",
  SIGNED_OUT: "SIGNED_OUT",
  INVALID_REQUEST: "INVALID_REQUEST",
  NOT_FOUND: "NOT_FOUND",
  VERSION_CONFLICT: "VERSION_CONFLICT",
  RATE_LIMITED: "RATE_LIMITED",
} as const;

const nullableText = z.string().nullable();

/** openapi `AdminAirportList`. */
export const airportListSchema = z.object({
  // Both links land in an href: https only, so a bad answer can never become a javascript: link.
  source: z.object({ snapshot: z.string().regex(/^[0-9a-f]{40}$/), url: httpsUrl, license: httpsUrl }),
  airports: z
    .array(
      z.object({
        code: z.string().min(1),
        name: nullableText,
        municipality: nullableText,
        country: nullableText,
        modules: z.array(z.string().min(1)).min(1),
      }),
    )
    .max(20000),
});
export type AirportList = z.infer<typeof airportListSchema>;

/**
 * The Runway payload (API 0.67.0): `{ answer, wrong[4], sourceFile, names }`, `names` keyed by code. An item stored in the older
 * shape (3 wrong answers, plus `state` and `size`, which are dropped here) stays readable.
 */
export const runwayDataSchema = z.object({
  answer: z.string(),
  wrong: z.array(z.string()).min(3).max(4),
  sourceFile: z.string(),
  names: z.record(z.string(), z.string()),
});
export type RunwayData = z.infer<typeof runwayDataSchema>;

/** openapi `ContentItemChange` for any photo module: the item after a media link (its `data` is not read here). */
export const contentItemChangeSchema = z.object({ changed: z.boolean(), item: contentItemSchema(z.object({ sourceFile: z.string() })) });

export const runwayItemListSchema = z.object({ items: z.array(contentItemSchema(runwayDataSchema)).max(2000) });
export type RunwayItemList = z.infer<typeof runwayItemListSchema>;
