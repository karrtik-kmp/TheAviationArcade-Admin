/** The modules the backend can import from a client sheet (openapi `importContent`; matching since 0.54.0). Zod-free, for the desk. */
export const contentSheetModules = ["identifier", "aircraft-identifier-military", "tail-identifier", "airport-spotter", "code-search", "atc-match", "call-sign-match", "runway-identifier"] as const;
export type ContentSheetModule = (typeof contentSheetModules)[number];
