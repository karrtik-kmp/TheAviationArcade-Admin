/**
 * Content sheets contract (openapi 0.40.0, `POST /v1/admin/content/{module}/imports` and `GET .../export`): the staff import
 * and export of the client's content spreadsheets for the importable modules (`contentSheetModules`). The request is a raw `.xlsx` with an
 * allow-listed query, so nothing is parsed here on the way in. Backend answers drop unknown keys (a new backend field must
 * not lock staff out). Sheet text (ids, answers, messages) is the client's: render it as plain text. Relative imports only.
 */
import { z } from "zod";

export { XLSX_MIME, planHashPattern } from "./xlsx-upload.ts";

/** The modules that have an import mapping today (openapi: any other module is 404). */
import { contentSheetModules, type ContentSheetModule } from "../content-sheet-desk.ts";
export { contentSheetModules, type ContentSheetModule };

export const contentSheetErrorCodes = {
  CONTENT_SHEETS_UNAVAILABLE: "CONTENT_SHEETS_UNAVAILABLE",
  BACKEND_NOT_CONNECTED: "BACKEND_NOT_CONNECTED",
  ROLES_UNAVAILABLE: "ROLES_UNAVAILABLE",
  BACKEND_UNAVAILABLE: "BACKEND_UNAVAILABLE",
  FORBIDDEN: "FORBIDDEN",
  SIGNED_OUT: "SIGNED_OUT",
  INVALID_REQUEST: "INVALID_REQUEST",
  UNSUPPORTED_TYPE: "UNSUPPORTED_TYPE",
  NOT_FOUND: "NOT_FOUND",
  /** 404 on the Runway module: the backend predates API 0.62.0. */
  RUNWAY_NOT_BUILT: "RUNWAY_NOT_BUILT",
  PLAN_CHANGED: "PLAN_CHANGED",
  CONFIRM_REQUIRED: "CONFIRM_REQUIRED",
  IMPORT_INVALID: "IMPORT_INVALID",
  BUSY: "BUSY",
  TOO_LARGE: "TOO_LARGE",
  RATE_LIMITED: "RATE_LIMITED",
} as const;

const count = z.number().int().min(0);
const hash = z.string().regex(/^[0-9a-f]{64}$/);

/** openapi `ImportIssue`: `row` 0 means the whole file. */
export const importIssueSchema = z.object({
  row: count,
  id: z.string().optional(),
  level: z.enum(["error", "conflict", "warning"]),
  message: z.string(),
});
export type ImportIssue = z.infer<typeof importIssueSchema>;

/** openapi `ImportInvalid.report`. */
export const importInvalidReportSchema = z.array(importIssueSchema).min(1).max(10000);

const summarySchema = z.object({
  id: z.string(),
  module: z.string(),
  fileName: z.string(),
  sha256: hash,
  byteSize: z.number().int().min(1),
  created: count,
  updated: count,
  unchanged: count,
  retired: count,
  createdAt: z.string(),
});

/** openapi `ImportDryRun`. */
export const importDryRunSchema = z.object({
  dryRun: z.literal(true),
  replay: z.literal(false),
  kind: z.enum(["client_sheet", "admin_export"]),
  counts: z.object({ created: count, updated: count, unchanged: count, retired: count }),
  planHash: hash,
  requiresConfirm: z.boolean(),
  rows: z.array(
    z.object({
      row: z.number().int().min(1),
      id: z.string(),
      action: z.enum(["create", "update", "unchanged"]),
      diff: z.array(z.object({ field: z.string(), from: z.unknown(), to: z.unknown() })).optional(),
    }),
  ),
  retirements: z.array(z.object({ id: z.string(), naturalKey: z.string() })),
  warnings: z.array(importIssueSchema),
});
export type ImportDryRun = z.infer<typeof importDryRunSchema>;

/** openapi `ImportDryRunReplay`: the bytes would replay the latest import, so there is no plan. */
export const importDryRunReplaySchema = z.object({ dryRun: z.literal(true), replay: z.literal(true), import: summarySchema });
export type ImportDryRunReplay = z.infer<typeof importDryRunReplaySchema>;

/** openapi `ImportApplied` (201). */
export const importAppliedSchema = z.object({ replayed: z.literal(false), import: summarySchema, warnings: z.array(importIssueSchema) });
export type ImportApplied = z.infer<typeof importAppliedSchema>;

/** openapi `ImportReplayed` (200, a retry of the latest import). */
export const importReplayedSchema = z.object({ replayed: z.literal(true), import: summarySchema });
export type ImportReplayed = z.infer<typeof importReplayedSchema>;
