/**
 * Phase 2: Fetch.
 *
 * For each game in `games` where `raw_boxscore IS NULL`, download the
 * boxscore JSON and store it in the column. No parsing here - we just
 * collect raw bytes so we can re-parse without re-fetching if the
 * parser changes.
 *
 * Idempotent + resumable: the query filters on `raw_boxscore IS NULL`,
 * so re-running picks up exactly what's missing. If we kill the script
 * mid-run, restarting continues from the next NULL row without any
 * state file or bookkeeping.
 *
 * Errors per game are logged to `scrape_errors` and the row's
 * raw_boxscore stays NULL, so a future run will retry it.
 *
 * Logs progress every N games so a long run is observable.
 */
import { query } from "../db.js";
import { createLogger } from "../log.js";
import { NhlClient, NhlApiError, NotFoundError } from "../nhl/client.js";

const log = createLogger("fetch");

// How many "still to do" rows we pull per batch. Big enough to amortize
// the SELECT cost; small enough that progress is visible in the DB.
const BATCH_SIZE = 200;

// How often we emit a progress log line (every N games processed).
const PROGRESS_INTERVAL = 25;

interface FetchOptions {
  /** Limit to one season. Omit to drain everything. */
  season?: number;
  /** Hard cap on games processed in this run. Useful for smoke tests. */
  maxGames?: number;
}

/**
 * Returns the count of games still needing a boxscore, optionally
 * filtered by season. Used for the "X of Y" progress display.
 */
async function getRemainingCount(season?: number): Promise<number> {
  const sql = season
    ? `SELECT COUNT(*) AS n FROM games WHERE raw_boxscore IS NULL AND season = $1`
    : `SELECT COUNT(*) AS n FROM games WHERE raw_boxscore IS NULL`;
  const params = season ? [season] : [];
  const res = await query<{ n: string }>(sql, params);
  return Number.parseInt(res.rows[0]?.n ?? "0", 10);
}

/**
 * Fetch the next batch of game IDs needing a boxscore.
 */
async function getBatch(season: number | undefined, limit: number): Promise<number[]> {
  const sql = season
    ? `SELECT game_id FROM games
       WHERE raw_boxscore IS NULL AND season = $1
       ORDER BY game_date ASC, game_id ASC
       LIMIT $2`
    : `SELECT game_id FROM games
       WHERE raw_boxscore IS NULL
       ORDER BY game_date ASC, game_id ASC
       LIMIT $1`;
  const params = season ? [season, limit] : [limit];
  const res = await query<{ game_id: string }>(sql, params);
  // game_id is BIGINT in Postgres; node-pg returns it as a string by default.
  return res.rows.map((r) => Number.parseInt(r.game_id, 10));
}

/**
 * Write a boxscore JSON to its game row. Uses pg's automatic JSONB
 * encoding by passing an object to a JSONB column.
 */
async function saveBoxscore(gameId: number, boxscore: unknown): Promise<void> {
  await query(
    `UPDATE games SET raw_boxscore = $1::jsonb WHERE game_id = $2`,
    [JSON.stringify(boxscore), gameId],
  );
}

/**
 * Log a fetch failure to scrape_errors. We never throw out of here -
 * the run continues with the next game.
 */
async function logError(gameId: number, endpoint: string, message: string): Promise<void> {
  try {
    await query(
      `INSERT INTO scrape_errors (phase, game_id, endpoint, error_message)
       VALUES ('fetch', $1, $2, $3)`,
      [gameId, endpoint, message],
    );
  } catch (e) {
    // If even error-logging fails, just print and continue.
    log.error("could not record scrape error", {
      gameId,
      message: (e as Error).message,
    });
  }
}

/**
 * Drain the fetch queue. Iterates batches until either the queue is empty
 * or we hit `maxGames` (if set).
 */
export async function fetchBoxscores(
  client: NhlClient,
  options: FetchOptions = {},
): Promise<{ fetched: number; failed: number; skipped: number }> {
  const totalRemaining = await getRemainingCount(options.season);
  log.info("fetch start", {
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
      const endpoint = `/gamecenter/${gameId}/boxscore`;
      try {
        const boxscore = await client.getBoxscore(gameId);
        await saveBoxscore(gameId, boxscore);
        fetched++;
      } catch (err) {
        if (err instanceof NotFoundError) {
          // 404 = boxscore doesn't exist. Mark with empty object so we
          // don't keep retrying. The parser will skip empty boxscores.
          log.warn("boxscore not found", { gameId });
          await saveBoxscore(gameId, { _missing: true });
          await logError(gameId, endpoint, "404 Not Found");
          skipped++;
        } else if (err instanceof NhlApiError) {
          log.error("api error", {
            gameId,
            status: err.status,
            message: err.message,
          });
          await logError(gameId, endpoint, err.message);
          failed++;
        } else {
          log.error("unexpected error", {
            gameId,
            message: (err as Error).message,
          });
          await logError(gameId, endpoint, (err as Error).message);
          failed++;
        }
      }

      const processed = fetched + failed + skipped;
      if (processed % PROGRESS_INTERVAL === 0) {
        const stats = client.getStats();
        log.info("progress", {
          processed,
          fetched,
          failed,
          skipped,
          queued: stats.queued,
        });
      }
    }
  }

  log.info("fetch done", {
    season: options.season ?? "all",
    fetched,
    failed,
    skipped,
  });

  return { fetched, failed, skipped };
}
