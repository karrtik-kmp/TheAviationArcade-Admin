/** The modules the backend can import from a client sheet (openapi 0.40.0 `importContent`). Zod-free, for the desk. */
export const contentSheetModules = ["identifier", "aircraft-identifier-military", "airport-spotter", "code-search"] as const;
export type ContentSheetModule = (typeof contentSheetModules)[number];
