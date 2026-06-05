/**
 * Phase 6B: PBP Parse.
 *
 * Reads `games.raw_pbp` for games where `pbp_parsed_at IS NULL`, extracts
 * goal events, and bulk-inserts rows into the `goals` table.
 *
 * Each game is processed in its own transaction: goals are deleted for that
 * game, then re-inserted, then `pbp_parsed_at` is set - making the phase
 * fully idempotent at the game level.
 *
 * NOTE: The NHL play-by-play API field names were verified against the v1
 * `api-web.nhle.com` response shape as of 2024-25. If the API changes,
 * check `typeDescKey`, `details.scoringPlayerId`, `details.assist1PlayerId`,
 * `details.assist2PlayerId`, `details.eventOwnerTeamId`, `situationCode`.
 */
import { query, withTransaction } from "../db.js";
import { createLogger } from "../log.js";

const log = createLogger("pbp-parse");

const BATCH_SIZE = 100;
const PROGRESS_INTERVAL = 50;

interface ParseOptions {
  season?: number;
  maxGames?: number;
  cleanup?: boolean;
}

// ---- Raw PBP shape (only the parts we use) ---------------------------------

interface RawPbp {
  id?: number;
  homeTeam?: { id?: number };
  awayTeam?: { id?: number };
  plays?: RawPlay[];
  _missing?: boolean;
}

interface RawPlay {
  typeDescKey?: string;
  periodDescriptor?: { number?: number };
  timeInPeriod?: string;
  situationCode?: string;
  details?: {
    scoringPlayerId?: number;
    assist1PlayerId?: number;
    assist2PlayerId?: number;
    eventOwnerTeamId?: number;
  };
}

// ---- Helpers ---------------------------------------------------------------

/**
 * Decode strength from the NHL situation code.
 * Format: "{awayGoalie}{awaySkaters}{homeSkaters}{homeGoalie}"
 * e.g. "1551" = both goalies in, 5v5 (even strength)
 *      "1541" = both goalies in, 5v4 (away PP)
 *      "0551" = away goalie pulled (empty net for away)
 */
function decodeStrength(
  situationCode: string | undefined,
  scoringTeamIsHome: boolean,
): { strength: string; emptyNet: boolean } {
  if (!situationCode || situationCode.length < 4) {
    return { strength: "EV", emptyNet: false };
  }
  const awayGoalie = situationCode[0] === "1";
  const awaySkaters = Number.parseInt(situationCode[1] ?? "5", 10);
  const homeSkaters = Number.parseInt(situationCode[2] ?? "5", 10);
  const homeGoalie = situationCode[3] === "1";

  const emptyNet = !awayGoalie || !homeGoalie;
  if (emptyNet) return { strength: "EN", emptyNet: true };

  if (awaySkaters === homeSkaters) return { strength: "EV", emptyNet: false };

  const scoringSkaters = scoringTeamIsHome ? homeSkaters : awaySkaters;
  const opposingSkaters = scoringTeamIsHome ? awaySkaters : homeSkaters;
  const strength = scoringSkaters > opposingSkaters ? "PP" : "SH";
  return { strength, emptyNet: false };
}

// ---- Row shape -------------------------------------------------------------

interface GoalRow {
  gameId: number;
  teamId: number;
  period: number;
  timeInPeriod: string;
  scorerId: number;
  assist1Id: number | null;
  assist2Id: number | null;
  strength: string;
  emptyNet: boolean;
}

/**
 * Extract goal rows from one game's raw PBP JSON. No DB calls.
 */
function extractGoals(gameId: number, rawPbp: RawPbp): GoalRow[] | null {
  if (rawPbp._missing) return null;
  if (!rawPbp.plays) return [];

  const homeTeamId = rawPbp.homeTeam?.id;
  const awayTeamId = rawPbp.awayTeam?.id;

  const rows: GoalRow[] = [];

  for (const play of rawPbp.plays) {
    if (play.typeDescKey !== "goal") continue;

    const d = play.details;
    const scorerId = d?.scoringPlayerId;
    if (!scorerId) continue;

    const teamId = d?.eventOwnerTeamId;
    if (!teamId) continue;

    const period = play.periodDescriptor?.number;
    if (!period) continue;

    const timeInPeriod = play.timeInPeriod ?? "0:00";

    const scoringTeamIsHome = homeTeamId !== undefined && teamId === homeTeamId;
    const { strength, emptyNet } = decodeStrength(play.situationCode, scoringTeamIsHome);

    rows.push({
      gameId,
      teamId,
      period,
      timeInPeriod,
      scorerId,
      assist1Id: d?.assist1PlayerId ?? null,
      assist2Id: d?.assist2PlayerId ?? null,
      strength,
      emptyNet,
    });

    // Suppress unused variable lint - homeTeamId/awayTeamId used only for
    // strength calculation above.
    void awayTeamId;
  }

  return rows;
}

// ---- DB writes -------------------------------------------------------------

async function processGame(gameId: number, rawPbp: RawPbp, cleanup: boolean): Promise<number> {
  const goals = extractGoals(gameId, rawPbp);

  await withTransaction(async (tx) => {
    // Clear any previously inserted goals for this game (idempotency).
    await tx.query(`DELETE FROM goals WHERE game_id = $1`, [gameId]);

    if (goals && goals.length > 0) {
      // Collect all referenced player IDs and filter to only those that exist
      // in players - some PBP entries reference players not in any boxscore.
      const refIds = new Set<number>();
      for (const r of goals) {
        refIds.add(r.scorerId);
        if (r.assist1Id !== null) refIds.add(r.assist1Id);
        if (r.assist2Id !== null) refIds.add(r.assist2Id);
      }
      const existsRes = await tx.query<{ player_id: string }>(
        `SELECT player_id FROM players WHERE player_id = ANY($1::int[])`,
        [Array.from(refIds)],
      );
      const validIds = new Set(existsRes.rows.map((r) => Number.parseInt(r.player_id, 10)));

      const validGoals = goals
        .filter((r) => validIds.has(r.scorerId))
        .map((r) => ({
          ...r,
          assist1Id: r.assist1Id !== null && validIds.has(r.assist1Id) ? r.assist1Id : null,
          assist2Id: r.assist2Id !== null && validIds.has(r.assist2Id) ? r.assist2Id : null,
        }));

      if (validGoals.length > 0) {
        const params: unknown[] = [];
        const valueClauses: string[] = [];
        for (const r of validGoals) {
          const b = params.length;
          valueClauses.push(
            `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8}, $${b + 9})`,
          );
          params.push(
            r.gameId, r.teamId, r.period, r.timeInPeriod,
            r.scorerId, r.assist1Id, r.assist2Id, r.strength, r.emptyNet,
          );
        }
        await tx.query(
          `INSERT INTO goals
             (game_id, team_id, period, time_in_period,
              scorer_id, assist1_id, assist2_id, strength, empty_net)
           VALUES ${valueClauses.join(", ")}`,
          params,
        );
      }
    }

    await tx.query(
      `UPDATE games SET pbp_parsed_at = NOW() WHERE game_id = $1`,
      [gameId],
    );

    if (cleanup) {
      await tx.query(
        `UPDATE games SET raw_pbp = NULL WHERE game_id = $1`,
        [gameId],
      );
    }
  });

  return goals?.length ?? 0;
}

// ---- Batch query -----------------------------------------------------------

async function getBatch(
  season: number | undefined,
  limit: number,
): Promise<Array<{ gameId: number; rawPbp: RawPbp }>> {
  const sql = season
    ? `SELECT game_id, raw_pbp FROM games
       WHERE raw_pbp IS NOT NULL AND pbp_parsed_at IS NULL AND game_type != 4 AND season = $1
       ORDER BY game_date ASC, game_id ASC LIMIT $2`
    : `SELECT game_id, raw_pbp FROM games
       WHERE raw_pbp IS NOT NULL AND pbp_parsed_at IS NULL AND game_type != 4
       ORDER BY game_date ASC, game_id ASC LIMIT $1`;
  const params = season ? [season, limit] : [limit];
  const res = await query<{ game_id: string; raw_pbp: RawPbp }>(sql, params);
  return res.rows.map((r) => ({
    gameId: Number.parseInt(r.game_id, 10),
    rawPbp: r.raw_pbp,
  }));
}

async function logError(gameId: number, message: string): Promise<void> {
  try {
    await query(
      `INSERT INTO scrape_errors (phase, game_id, error_message)
       VALUES ('pbp-parse', $1, $2)`,
      [gameId, message],
    );
  } catch (e) {
    log.error("could not record scrape error", {
      gameId,
      message: (e as Error).message,
    });
  }
}

// ---- Main export -----------------------------------------------------------

export async function parsePlayByPlay(
  options: ParseOptions = {},
): Promise<{ parsed: number; failed: number; goalsWritten: number }> {
  log.info("pbp-parse start", { season: options.season ?? "all" });

  let parsed = 0;
  let failed = 0;
  let goalsWritten = 0;
  const cap = options.maxGames ?? Number.POSITIVE_INFINITY;
  const startedAt = Date.now();

  while (parsed + failed < cap) {
    const remainingCap = Math.max(0, cap - (parsed + failed));
    const batchSize = Math.min(BATCH_SIZE, remainingCap);
    const batch = await getBatch(options.season, batchSize);
    if (batch.length === 0) break;

    for (const { gameId, rawPbp } of batch) {
      try {
        const count = await processGame(gameId, rawPbp, options.cleanup ?? false);
        goalsWritten += count;
        parsed++;
      } catch (err) {
        log.error("game failed", { gameId, message: (err as Error).message });
        await logError(gameId, (err as Error).message);
        // Mark as parsed outside the failed transaction so the game isn't
        // retried in an infinite loop - same pattern as boxscore parse.
        try {
          await query(
            `UPDATE games SET pbp_parsed_at = NOW() WHERE game_id = $1`,
            [gameId],
          );
        } catch (e2) {
          log.error("could not mark game after failure", { gameId, message: (e2 as Error).message });
        }
        failed++;
      }

      const processed = parsed + failed;
      if (processed % PROGRESS_INTERVAL === 0) {
        const elapsed = (Date.now() - startedAt) / 1000;
        const rate = elapsed > 0 ? processed / elapsed : 0;
        log.info("progress", {
          parsed,
          failed,
          goalsWritten,
          gamesPerSec: rate.toFixed(1),
        });
      }
    }
  }

  log.info("pbp-parse done", {
    season: options.season ?? "all",
    parsed,
    failed,
    goalsWritten,
    elapsedSec: ((Date.now() - startedAt) / 1000).toFixed(1),
  });

  return { parsed, failed, goalsWritten };
}
