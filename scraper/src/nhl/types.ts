/**
 * Types for the NHL API responses we consume.
 *
 * The NHL Web API is undocumented and its shape varies subtly by era.
 * We type only the fields we actually use, and mark anything historical
 * as optional. This keeps us honest: if a field we expect is missing,
 * TypeScript and runtime checks both flag it.
 *
 * Source of truth for field names is reverse-engineering by the
 * community (Zmalski/NHL-API-Reference) and direct inspection.
 */

// ---- Schedule (per-team-per-season) -----------------------------------------

/**
 * Returned by GET /v1/club-schedule-season/{TEAM_ABBREV}/{SEASON}
 * Modern endpoint. Lists every game on a team's schedule for a season.
 */
export interface ClubScheduleResponse {
  /** Array of game entries. */
  games: ScheduleGame[];
}

export interface ScheduleGame {
  /** 10-digit NHL game ID. */
  id: number;
  /** Season in YYYYYYYY format, e.g. 20242025. */
  season: number;
  /**
   * 1 = preseason, 2 = regular, 3 = playoffs, 4 = all-star.
   * (We never include all-star in edges.)
   */
  gameType: number;
  /** ISO date string, e.g. "2024-10-08". */
  gameDate: string;
  /** UTC start time, ISO 8601. */
  startTimeUTC?: string;
  homeTeam: ScheduleTeam;
  awayTeam: ScheduleTeam;
  /**
   * State of the game. "OFF" = final, "FUT" = future, "LIVE" = in progress,
   * "PRE" = pregame. We only care about OFF for ingestion.
   */
  gameState?: string;
  /** "OK" usually; can be "PPD" (postponed), "CNCL" (cancelled), etc. */
  gameScheduleState?: string;
  /** Venue info, sometimes useful. */
  venue?: { default?: string };
}

export interface ScheduleTeam {
  /** NHL franchise ID. */
  id: number;
  /** Three-letter code, e.g. "TOR". */
  abbrev: string;
  /** Place name with localizations. */
  placeName?: { default: string };
  commonName?: { default: string };
  /** Score; present once the game is final or live. */
  score?: number;
}

// ---- Standings (used to enumerate active teams per season) ------------------

/**
 * Returned by GET /v1/standings/{date} or /v1/standings/now
 * For older seasons we need a date inside the season to ask "who was
 * playing then?" because there's no per-season standings endpoint.
 */
export interface StandingsResponse {
  standings: StandingsRow[];
}

export interface StandingsRow {
  teamAbbrev: { default: string };
  teamName?: { default: string };
  teamCommonName?: { default: string };
  /** NHL franchise ID - sometimes named differently across endpoints. */
  teamId?: number;
}

// ---- Season list -----------------------------------------------------------

/**
 * Returned by GET /v1/season - the canonical list of season IDs the API
 * knows about. We use this for the discover-everything walk.
 */
export type SeasonListResponse = number[];
