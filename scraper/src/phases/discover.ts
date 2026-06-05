/**
 * Phase 1: Discover.
 *
 * Walks each requested season, finds the set of teams that played in
 * that season, and fetches each team's schedule. Writes:
 *   - teams         (upsert; one row per franchise we encounter)
 *   - team_seasons  (one row per team per season, capturing names)
 *   - games         (one row per game ID we see)
 *
 * Idempotent: re-running picks up new games (e.g. tomorrow's schedule)
 * without touching existing rows. No box scores are fetched here -
 * that's phase 2.
 *
 * Discovery strategy:
 *   1. Call /standings/{date} for a date inside the season to enumerate
 *      teams that were active. For the current season we use /standings/now.
 *   2. For each team's abbrev, call /club-schedule-season/{abbrev}/{season}.
 *   3. Upsert teams, team_seasons, and games.
 *
 * Trade-off: this approach can miss teams that existed for only part of
 * a season (rare but real). For modern seasons it's reliable; for very
 * old ones we'll see gaps. We log warnings, never crash.
 */
import type pg from "pg";
import { withTransaction } from "../db.js";
import { createLogger } from "../log.js";
import { NhlClient, NotFoundError } from "../nhl/client.js";
import type { ScheduleGame, StandingsRow } from "../nhl/types.js";

const log = createLogger("discover");

/**
 * Heuristic: pick a date inside a season for the standings lookup.
 * Season ID 20242025 -> use "2025-01-15" (mid-season-ish).
 * For very old seasons this still works; the API treats it as a
 * historical lookup.
 */
function midSeasonDate(season: number): string {
  // Season IDs are YYYYYYYY; first half is start year. Mid-January
  // of the second year is reliably during the regular season for any
  // modern NHL schedule and well-covered for older ones too.
  const endYear = season % 10000;
  return `${endYear}-01-15`;
}

/**
 * Get the set of team abbreviations active in a given season.
 * Returns an empty array if the API has no record of the season.
 */
async function getTeamsForSeason(
  client: NhlClient,
  season: number,
): Promise<StandingsRow[]> {
  try {
    const date = midSeasonDate(season);
    const res = await client.getStandings(date);
    return res.standings ?? [];
  } catch (err) {
    if (err instanceof NotFoundError) {
      log.warn("no standings for season", { season });
      return [];
    }
    throw err;
  }
}

/**
 * Upsert a single team. Idempotent; updates the current name if it has
 * changed (e.g. franchise rebrand).
 */
async function upsertTeam(
  tx: pg.PoolClient,
  teamId: number,
  currentName: string,
  currentAbbrev: string,
): Promise<void> {
  await tx.query(
    `
    INSERT INTO teams (team_id, current_name, current_abbrev, active)
    VALUES ($1, $2, $3, TRUE)
    ON CONFLICT (team_id) DO UPDATE SET
      current_name   = EXCLUDED.current_name,
      current_abbrev = EXCLUDED.current_abbrev
    `,
    [teamId, currentName, currentAbbrev],
  );
}

/**
 * Upsert a (team, season) record so we can show historically accurate
 * team names later. Skips rows with missing IDs/abbrevs (some old data
 * is sparse).
 */
async function upsertTeamSeason(
  tx: pg.PoolClient,
  teamId: number,
  season: number,
  name: string,
  abbrev: string,
): Promise<void> {
  await tx.query(
    `
    INSERT INTO team_seasons (team_id, season, name, abbrev)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (team_id, season) DO UPDATE SET
      name   = EXCLUDED.name,
      abbrev = EXCLUDED.abbrev
    `,
    [teamId, season, name, abbrev],
  );
}

/**
 * Insert a game if we don't have it; do nothing if we do.
 * We do NOT overwrite existing rows - we'll only fill in scores during
 * the parse phase, and only when raw_boxscore is present.
 */
async function insertGameIfNew(tx: pg.PoolClient, game: ScheduleGame): Promise<boolean> {
  // Skip games that don't have proper home/away IDs (shouldn't happen,
  // but old data is unpredictable).
  if (!game.homeTeam?.id || !game.awayTeam?.id) {
    log.warn("skipping game with missing team ids", { gameId: game.id });
    return false;
  }

  // Skip cancelled games; postponed ones we keep (they may have a final
  // play date later).
  if (game.gameScheduleState === "CNCL") {
    log.debug("skipping cancelled game", { gameId: game.id });
    return false;
  }

  const result = await tx.query(
    `
    INSERT INTO games (
      game_id, season, game_type, game_date,
      home_team_id, away_team_id, home_score, away_score
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    ON CONFLICT (game_id) DO NOTHING
    `,
    [
      game.id,
      game.season,
      game.gameType,
      game.gameDate,
      game.homeTeam.id,
      game.awayTeam.id,
      game.homeTeam.score ?? null,
      game.awayTeam.score ?? null,
    ],
  );

  return (result.rowCount ?? 0) > 0;
}

/**
 * Walk one team's schedule for one season. Returns the count of new
 * games we recorded.
 */
async function discoverTeamSeason(
  client: NhlClient,
  teamAbbrev: string,
  season: number,
): Promise<{ newGames: number; totalGames: number }> {
  let schedule;
  try {
    schedule = await client.getClubSchedule(teamAbbrev, season);
  } catch (err) {
    if (err instanceof NotFoundError) {
      // Common for relocated/defunct teams in seasons they didn't exist.
      log.debug("no schedule", { team: teamAbbrev, season });
      return { newGames: 0, totalGames: 0 };
    }
    throw err;
  }

  const games = schedule.games ?? [];
  if (games.length === 0) {
    return { newGames: 0, totalGames: 0 };
  }

  // One transaction per team per season - small enough to be cheap,
  // large enough that we don't pay round-trip cost per game.
  let newGames = 0;
  await withTransaction(async (tx) => {
    for (const game of games) {
      // Upsert both teams from this game. Even if we already saw them
      // in another team's schedule, the upsert is idempotent.
      if (game.homeTeam?.id) {
        await upsertTeam(
          tx,
          game.homeTeam.id,
          game.homeTeam.placeName?.default ?? game.homeTeam.abbrev,
          game.homeTeam.abbrev,
        );
        await upsertTeamSeason(
          tx,
          game.homeTeam.id,
          game.season,
          game.homeTeam.placeName?.default ?? game.homeTeam.abbrev,
          game.homeTeam.abbrev,
        );
      }
      if (game.awayTeam?.id) {
        await upsertTeam(
          tx,
          game.awayTeam.id,
          game.awayTeam.placeName?.default ?? game.awayTeam.abbrev,
          game.awayTeam.abbrev,
        );
        await upsertTeamSeason(
          tx,
          game.awayTeam.id,
          game.season,
          game.awayTeam.placeName?.default ?? game.awayTeam.abbrev,
          game.awayTeam.abbrev,
        );
      }

      const inserted = await insertGameIfNew(tx, game);
      if (inserted) newGames++;
    }
  });

  return { newGames, totalGames: games.length };
}

/**
 * Discover a single season across all of its teams.
 * @returns aggregate counts for logging
 */
export async function discoverSeason(
  client: NhlClient,
  season: number,
): Promise<{ teamsSeen: number; newGames: number; totalGames: number }> {
  log.info("season start", { season });

  const teams = await getTeamsForSeason(client, season);
  if (teams.length === 0) {
    log.warn("no teams found for season", { season });
    return { teamsSeen: 0, newGames: 0, totalGames: 0 };
  }

  // Deduplicate by abbrev (defensive - should already be unique).
  const abbrevs = Array.from(
    new Set(
      teams
        .map((t) => t.teamAbbrev?.default)
        .filter((a): a is string => typeof a === "string"),
    ),
  );

  let aggNew = 0;
  let aggTotal = 0;
  for (const abbrev of abbrevs) {
    try {
      const { newGames, totalGames } = await discoverTeamSeason(
        client,
        abbrev,
        season,
      );
      aggNew += newGames;
      aggTotal += totalGames;
    } catch (err) {
      log.error("team discover failed", {
        team: abbrev,
        season,
        message: (err as Error).message,
      });
      // Continue with other teams; one team's failure shouldn't kill the season.
    }
  }

  // Many games appear twice (home + away). Dedup happened in DB via
  // ON CONFLICT DO NOTHING, so totalGames double-counts but newGames is real.
  log.info("season done", {
    season,
    teams: abbrevs.length,
    newGames: aggNew,
    schedulesScanned: aggTotal,
  });

  return { teamsSeen: abbrevs.length, newGames: aggNew, totalGames: aggTotal };
}

/**
 * Discover a range of seasons inclusive.
 */
export async function discoverRange(
  client: NhlClient,
  fromSeason: number,
  toSeason: number,
): Promise<void> {
  // Season IDs: 19171918 < 19181919 etc. Walk by incrementing by 10001.
  // (e.g. 20242025 -> 20252026 is +10001.)
  let s = fromSeason;
  while (s <= toSeason) {
    await discoverSeason(client, s);
    // Compute next season ID by adding 1 to each year part.
    const start = Math.floor(s / 10000);
    const end = s % 10000;
    s = (start + 1) * 10000 + (end + 1);
  }
}
