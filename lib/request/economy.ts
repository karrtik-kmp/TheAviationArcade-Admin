/**
 * Economy settings contract (openapi 0.42.0, `GET /v1/admin/economy`, OI-09): the live numbers the game backend's rules use,
 * read only. Backend answers drop unknown keys (a new backend field must not lock staff out); a missing or mistyped field fails
 * closed. Relative imports only, so `node --test` loads it.
 */
import { z } from "zod";

export const economyErrorCodes = {
  ECONOMY_UNAVAILABLE: "ECONOMY_UNAVAILABLE",
  BACKEND_NOT_CONNECTED: "BACKEND_NOT_CONNECTED",
  ROLES_UNAVAILABLE: "ROLES_UNAVAILABLE",
  BACKEND_UNAVAILABLE: "BACKEND_UNAVAILABLE",
  FORBIDDEN: "FORBIDDEN",
  SIGNED_OUT: "SIGNED_OUT",
  INVALID_REQUEST: "INVALID_REQUEST",
  NOT_FOUND: "NOT_FOUND",
  RATE_LIMITED: "RATE_LIMITED",
} as const;

/** The ladder, lowest first (openapi `EconomySettings.ranks`). */
export const economyRankIds = ["trainee", "first-officer", "captain", "check-airman", "chief-pilot"] as const;

const int = z.number().int();

/** openapi `EconomySettings`. */
export const economySettingsSchema = z.object({
  format: z.literal("economy.v1"),
  scoring: z.object({
    perfectCompletionStatusPoints: int,
    standardCompletionStatusPoints: int,
    speedBonusStatusPoints: int,
    streakMilesPerPerfectRound: int,
    streakMilesCap: int,
    firstClassMultiplier: z.number(),
    pleasureCruiseCapPerRound: int,
    perfectTripBonusStatusPoints: int,
    perfectTripBonusMiles: int,
  }),
  ranks: z
    .array(z.object({ rank: z.enum(economyRankIds), minStatusPoints: int }))
    .refine((r) => r.length === economyRankIds.length && r.every((x, i) => x.rank === economyRankIds[i])),
  hints: z.object({ starterHints: int, hintsPerRound: int, milesHintPackHints: int, milesHintPackPriceMiles: int }),
  trips: z.object({
    flightsPerTrip: int,
    tripsPerEarnedHint: int,
    tripsPerEarnedHintWithPass: int,
    daysPerEarnedHint: int,
    memberHintsPerDay: int,
  }),
  adRewards: z.object({ hintsPerEvent: int, hintsPerDay: int, maxPer24Hours: int }),
  adRewardEvents24h: z.object({ granted: int.min(0), capped: int.min(0), orphan: int.min(0) }),
  dealing: z.object({ maxFlightsAtOwnRank: int, maxFlightsPerAirport: int }),
});
export type EconomySettings = z.infer<typeof economySettingsSchema>;
