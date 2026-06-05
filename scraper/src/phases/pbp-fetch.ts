/**
 * Phase 6A: PBP Fetch.
 *
 * For each game in `games` where `raw_pbp IS NULL` (and the boxscore has
 * already been fetched), downloads the play-by-play JSON and stores it in
 * `games.raw_pbp`. No parsing here - same design as Phase 2 (fetch).
 *
 * Idempotent + resumable: filters on `raw_pbp IS NULL`, so re-running
 * continues from where it left off. All-star games (type=4) are excluded.
 */
import { query } from "../db.js";
import { createLogger } from "../log.js";
import { NhlClient, NhlApiError, NotFoundError } from "../nhl/client.js";

const log = createLogger("pbp-fetch");

const BATCH_SIZE = 200;
const PROGRESS_INTERVAL = 25;

interface FetchOptions {
  season?: number;
  maxGames?: number;
}

async function getRemainingCount(season?: number): Promise<number> {
  const sql = season
    ? `SELECT COUNT(*) AS n FROM games
       WHERE raw_pbp IS NULL AND parsed_at IS NOT NULL AND game_type != 4 AND season = $1`
    : `SELECT COUNT(*) AS n FROM games
       WHERE raw_pbp IS NULL AND parsed_at IS NOT NULL AND game_type != 4`;
  const params = season ? [season] : [];
  const res = await query<{ n: string }>(sql, params);
  return Number.parseInt(res.rows[0]?.n ?? "0", 10);
}

async function getBatch(season: number | undefined, limit: number): Promise<number[]> {
  const sql = season
    ? `SELECT game_id FROM games
       WHERE raw_pbp IS NULL AND parsed_at IS NOT NULL AND game_type != 4 AND season = $1
       ORDER BY game_date ASC, game_id ASC LIMIT $2`
    : `SELECT game_id FROM games
       WHERE raw_pbp IS NULL AND parsed_at IS NOT NULL AND game_type != 4
       ORDER BY game_date ASC, game_id ASC LIMIT $1`;
  const params = season ? [season, limit] : [limit];
  const res = await query<{ game_id: string }>(sql, params);
  return res.rows.map((r) => Number.parseInt(r.game_id, 10));
}

async function savePbp(gameId: number, pbp: unknown): Promise<void> {
  await query(
    `UPDATE games SET raw_pbp = $1::jsonb WHERE game_id = $2`,
    [JSON.stringify(pbp), gameId],
  );
}

async function logError(gameId: number, endpoint: string, message: string): Promise<void> {
  try {
    await query(
      `INSERT INTO scrape_errors (phase, game_id, endpoint, error_message)
       VALUES ('pbp-fetch', $1, $2, $3)`,
      [gameId, endpoint, message],
    );
  } catch (e) {
    log.error("could not record scrape error", {
      gameId,
      message: (e as Error).message,
    });
  }
}

export async function fetchPlayByPlay(
  client: NhlClient,
  options: FetchOptions = {},
): Promise<{ fetched: number; failed: number; skipped: number }> {
  const totalRemaining = await getRemainingCount(options.season);
  log.info("pbp-fetch start", {
    season: options.season ?? "all",
    toDo: totalRemaining,
  });

  let fetched = 0;
  let failed = 0;
  let skipped = 0;
  const cap = options.maxGames ?? Number.POSITIVE_INFINITY;

  while (fetched + failed + skipped < cap) {
    const remainingCap = Math.max(0, cap - (fetched + failed + skipped));
    const batchSize = Math.min(BATCH_SIZE, remainingCap);
    const batch = await getBatch(options.season, batchSize);
    if (batch.length === 0) break;

    for (const gameId of batch) {
      const endpoint = `/gamecenter/${gameId}/play-by-play`;
      try {
        const pbp = await client.getPlayByPlay(gameId);
        await savePbp(gameId, pbp);
        fetched++;
      } catch (err) {
        if (err instanceof NotFoundError) {
          log.warn("pbp not found", { gameId });
          await savePbp(gameId, { _missing: true });
          await logError(gameId, endpoint, "404 Not Found");
          skipped++;
        } else if (err instanceof NhlApiError) {
          log.error("api error", { gameId, status: err.status, message: err.message });
          await logError(gameId, endpoint, err.message);
          failed++;
        } else {
          log.error("unexpected error", { gameId, message: (err as Error).message });
          await logError(gameId, endpoint, (err as Error).message);
          failed++;
        }
      }

      const processed = fetched + failed + skipped;
      if (processed % PROGRESS_INTERVAL === 0) {
        const stats = client.getStats();
        log.info("progress", { processed, fetched, failed, skipped, queued: stats.queued });
      }
    }
  }

  log.info("pbp-fetch done", {
    season: options.season ?? "all",
    fetched,
    failed,
    skipped,
  });

  return { fetched, failed, skipped };
}
