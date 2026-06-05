/**
 * Phase 5: Players (metadata enrichment).
 *
 * Each player appears in our `players` table as a STUB after the parse
 * phase: just their NHL ID and a "S. Noesen"-style display name split
 * naively into first/last. This phase fills in the proper data from
 * /v1/player/{id}/landing.
 *
 * Fields filled:
 *   - first_name           ("S." -> "Steven")
 *   - last_name            ("Noesen" -> "Noesen", but we use the landing's authoritative value)
 *   - birth_date
 *   - nationality          (3-letter ISO from birthCountry)
 *   - primary_position
 *   - shoots_catches
 *   - active
 *   - headshot_url
 *   - first_season         (derived from career stats if available)
 *   - last_season
 *   - metadata_fetched_at  = NOW()
 *
 * Idempotent + resumable: filters on `metadata_fetched_at IS NULL`.
 * Killing the script mid-run is safe; just re-run.
 */
import { query } from "../db.js";
import { createLogger } from "../log.js";
import { NhlClient, NhlApiError, NotFoundError } from "../nhl/client.js";

const log = createLogger("players");

const BATCH_SIZE = 100;
const PROGRESS_INTERVAL = 25;

interface PlayersOptions {
  /** Cap on players processed in this run. */
  maxPlayers?: number;
}

// ---- Raw landing shape (only the parts we use) -----------------------------

/**
 * The fields we read from /v1/player/{id}/landing. Localized strings
 * come back as `{default: "English version", fr: "French version"}`.
 * We always use `.default`.
 */
interface RawLanding {
  firstName?: { default?: string };
  lastName?: { default?: string };
  birthDate?: string;            // "1997-01-13"
  birthCountry?: string;         // "CAN"
  shootsCatches?: string;        // "L" / "R"
  position?: string;             // "C", "L", "R", "D", "G"
  isActive?: boolean;
  headshot?: string;             // URL
  /**
   * featuredStats and seasonTotals carry career history. We use these
   * to derive first/last season. Best-effort - old players may not have
   * complete data.
   */
  seasonTotals?: Array<{
    season?: number;
    leagueAbbrev?: string;       // "NHL", "AHL", "KHL", ...
    gameTypeId?: number;
  }>;
}

// ---- Helpers ---------------------------------------------------------------

/**
 * Extract the player's first and last NHL season from seasonTotals.
 * Only counts rows where leagueAbbrev = "NHL". Returns nulls if we
 * can't determine.
 */
function deriveSeasonRange(landing: RawLanding): {
  firstSeason: number | null;
  lastSeason: number | null;
} {
  const totals = landing.seasonTotals ?? [];
  const nhlSeasons = totals
    .filter((t) => t.leagueAbbrev === "NHL" && typeof t.season === "number")
    .map((t) => t.season as number);
  if (nhlSeasons.length === 0) {
    return { firstSeason: null, lastSeason: null };
  }
  return {
    firstSeason: Math.min(...nhlSeasons),
    lastSeason: Math.max(...nhlSeasons),
  };
}

// ---- DB queries ------------------------------------------------------------

async function getBatch(limit: number): Promise<number[]> {
  const res = await query<{ player_id: number }>(
    `SELECT player_id FROM players
     WHERE metadata_fetched_at IS NULL
     ORDER BY player_id ASC
     LIMIT $1`,
    [limit],
  );
  return res.rows.map((r) => r.player_id);
}

async function updatePlayer(
  playerId: number,
  landing: RawLanding,
): Promise<void> {
  const firstName = landing.firstName?.default ?? null;
  const lastName = landing.lastName?.default ?? null;
  const { firstSeason, lastSeason } = deriveSeasonRange(landing);

  // If the landing somehow lacks names, leave the stub intact but still
  // mark metadata_fetched_at so we don't retry forever.
  await query(
    `UPDATE players SET
       first_name        = COALESCE($1, first_name),
       last_name         = COALESCE($2, last_name),
       birth_date        = $3,
       nationality       = $4,
       primary_position  = $5,
       shoots_catches    = $6,
       active            = COALESCE($7, FALSE),
       headshot_url      = $8,
       first_season      = $9,
       last_season       = $10,
       metadata_fetched_at = NOW()
     WHERE player_id = $11`,
    [
      firstName,
      lastName,
      landing.birthDate ?? null,
      landing.birthCountry ?? null,
      landing.position ?? null,
      landing.shootsCatches ?? null,
      landing.isActive ?? null,
      landing.headshot ?? null,
      firstSeason,
      lastSeason,
      playerId,
    ],
  );
}

async function markMissing(playerId: number): Promise<void> {
  // Player landing returned 404 - mark fetched so we don't retry.
  // Keep the stub name/data intact.
  await query(
    `UPDATE players SET metadata_fetched_at = NOW() WHERE player_id = $1`,
    [playerId],
  );
}

async function logError(playerId: number, message: string): Promise<void> {
  try {
    await query(
      `INSERT INTO scrape_errors (phase, player_id, error_message)
       VALUES ('players', $1, $2)`,
      [playerId, message],
    );
  } catch (e) {
    log.error("could not record scrape error", {
      playerId,
      message: (e as Error).message,
    });
  }
}

// ---- Main loop -------------------------------------------------------------

export async function backfillPlayers(
  client: NhlClient,
  options: PlayersOptions = {},
): Promise<{ updated: number; failed: number; missing: number }> {
  log.info("players start");

  let updated = 0;
  let failed = 0;
  let missing = 0;
  const cap = options.maxPlayers ?? Number.POSITIVE_INFINITY;
  const startedAt = Date.now();

  while (updated + failed + missing < cap) {
    const remainingCap = Math.max(0, cap - (updated + failed + missing));
    const batch = await getBatch(Math.min(BATCH_SIZE, remainingCap));
    if (batch.length === 0) break;

    for (const playerId of batch) {
      try {
        const landing = (await client.getPlayerLanding(playerId)) as RawLanding;
        await updatePlayer(playerId, landing);
        updated++;
      } catch (err) {
        if (err instanceof NotFoundError) {
          log.warn("player not found", { playerId });
          await markMissing(playerId);
          missing++;
        } else if (err instanceof NhlApiError) {
          log.error("api error", {
            playerId,
            status: err.status,
            message: err.message,
          });
          await logError(playerId, err.message);
          failed++;
        } else {
          log.error("unexpected error", {
            playerId,
            message: (err as Error).message,
          });
          await logError(playerId, (err as Error).message);
          failed++;
        }
      }

      const processed = updated + failed + missing;
      if (processed % PROGRESS_INTERVAL === 0) {
        const elapsed = (Date.now() - startedAt) / 1000;
        const rate = elapsed > 0 ? processed / elapsed : 0;
        log.info("progress", {
          processed,
          updated,
          failed,
          missing,
          playersPerSec: rate.toFixed(1),
        });
      }
    }
  }

  log.info("players done", {
    updated,
    failed,
    missing,
    elapsedSec: ((Date.now() - startedAt) / 1000).toFixed(1),
  });

  return { updated, failed, missing };
}
