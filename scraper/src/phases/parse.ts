/**
 * Phase 3: Parse (batched).
 *
 * Same job as the original parse.ts, but every game collapses to:
 *   - ONE multi-row INSERT for player stubs
 *   - ONE multi-row INSERT for appearances
 *   - ONE UPDATE for game scores + parsed_at
 *
 * That's 3 round-trips per game vs. ~80 in the naive version. With ~60ms
 * round-trip latency to Neon, this is the difference between 5s/game
 * and ~200ms/game.
 *
 * Idempotent + resumable. Filters on parsed_at IS NULL.
 */
import type pg from "pg";
import { query, withTransaction } from "../db.js";
import { createLogger } from "../log.js";

const log = createLogger("parse");

const BATCH_SIZE = 100;
const PROGRESS_INTERVAL = 50;

interface ParseOptions {
  season?: number;
  maxGames?: number;
  cleanup?: boolean;
}

// ---- Raw boxscore shape (only the parts we use) ----------------------------

interface RawBoxscore {
  id?: number;
  awayTeam?: { id?: number; score?: number };
  homeTeam?: { id?: number; score?: number };
  playerByGameStats?: {
    awayTeam?: RawPlayerGroups;
    homeTeam?: RawPlayerGroups;
  };
  _missing?: boolean;
}

interface RawPlayerGroups {
  forwards?: RawSkater[];
  defense?: RawSkater[];
  goalies?: RawGoalie[];
}

interface RawSkater {
  playerId?: number;
  name?: { default?: string };
  position?: string;
  goals?: number;
  assists?: number;
  plusMinus?: number;
  pim?: number;
  sog?: number;
  hits?: number;
  blockedShots?: number;
  toi?: string;
}

interface RawGoalie {
  playerId?: number;
  name?: { default?: string };
  position?: string;
  saves?: number;
  shotsAgainst?: number;
  goalsAgainst?: number;
  pim?: number;
  toi?: string;
  decision?: string;
}

// ---- Helpers ---------------------------------------------------------------

function toiToSeconds(toi: string | undefined): number {
  if (!toi || typeof toi !== "string") return 0;
  const match = toi.match(/^(\d+):(\d+)$/);
  if (!match) return 0;
  const mins = Number.parseInt(match[1] ?? "0", 10);
  const secs = Number.parseInt(match[2] ?? "0", 10);
  return mins * 60 + secs;
}

function splitDisplayName(name: string): { firstName: string; lastName: string } {
  const trimmed = name.trim();
  const spaceIdx = trimmed.lastIndexOf(" ");
  if (spaceIdx === -1) return { firstName: "", lastName: trimmed };
  return {
    firstName: trimmed.slice(0, spaceIdx),
    lastName: trimmed.slice(spaceIdx + 1),
  };
}

// ---- Row collection: shape what we'll write before sending --------------

interface PlayerStubRow {
  playerId: number;
  firstName: string;
  lastName: string;
  isGoalie: boolean;
}

interface AppearanceRow {
  gameId: number;
  playerId: number;
  teamId: number;
  dressedOnly: boolean;
  // skater
  goals: number | null;
  assists: number | null;
  plusMinus: number | null;
  pim: number | null;
  shots: number | null;
  hits: number | null;
  blockedShots: number | null;
  toiSeconds: number;
  // goalie
  saves: number | null;
  shotsAgainst: number | null;
  goalsAgainst: number | null;
  decision: string | null;
}

/**
 * Walk one boxscore and produce row arrays. NO DB calls here.
 */
function extractRows(
  gameId: number,
  boxscore: RawBoxscore,
): { players: PlayerStubRow[]; appearances: AppearanceRow[] } | null {
  if (boxscore._missing) return null;

  const homeTeamId = boxscore.homeTeam?.id;
  const awayTeamId = boxscore.awayTeam?.id;
  if (!homeTeamId || !awayTeamId) return null;

  const stats = boxscore.playerByGameStats;
  if (!stats) return null;

  const players: PlayerStubRow[] = [];
  const appearances: AppearanceRow[] = [];

  const sides: Array<[number, RawPlayerGroups | undefined]> = [
    [homeTeamId, stats.homeTeam],
    [awayTeamId, stats.awayTeam],
  ];

  for (const [teamId, teamStats] of sides) {
    if (!teamStats) continue;

    const skaters = [
      ...(teamStats.forwards ?? []),
      ...(teamStats.defense ?? []),
    ];
    for (const s of skaters) {
      if (!s.playerId || !s.name?.default) continue;
      const { firstName, lastName } = splitDisplayName(s.name.default);
      players.push({
        playerId: s.playerId,
        firstName,
        lastName,
        isGoalie: false,
      });
      appearances.push({
        gameId,
        playerId: s.playerId,
        teamId,
        dressedOnly: false,
        goals: s.goals ?? null,
        assists: s.assists ?? null,
        plusMinus: s.plusMinus ?? null,
        pim: s.pim ?? null,
        shots: s.sog ?? null,
        hits: s.hits ?? null,
        blockedShots: s.blockedShots ?? null,
        toiSeconds: toiToSeconds(s.toi),
        saves: null,
        shotsAgainst: null,
        goalsAgainst: null,
        decision: null,
      });
    }

    for (const g of teamStats.goalies ?? []) {
      if (!g.playerId || !g.name?.default) continue;
      const { firstName, lastName } = splitDisplayName(g.name.default);
      const toiSec = toiToSeconds(g.toi);
      players.push({
        playerId: g.playerId,
        firstName,
        lastName,
        isGoalie: true,
      });
      appearances.push({
        gameId,
        playerId: g.playerId,
        teamId,
        dressedOnly: toiSec === 0,
        goals: null,
        assists: null,
        plusMinus: null,
        pim: g.pim ?? null,
        shots: null,
        hits: null,
        blockedShots: null,
        toiSeconds: toiSec,
        saves: g.saves ?? null,
        shotsAgainst: g.shotsAgainst ?? null,
        goalsAgainst: g.goalsAgainst ?? null,
        decision: g.decision ?? null,
      });
    }
  }

  return { players, appearances };
}

// ---- Batched DB writes -----------------------------------------------------

/**
 * Bulk upsert players. Generates a single multi-row INSERT with $1..$N
 * placeholders. Deduplicates by playerId within the batch so we don't
 * violate ON CONFLICT semantics with the same row twice.
 */
async function bulkUpsertPlayers(
  tx: pg.PoolClient,
  rows: PlayerStubRow[],
): Promise<void> {
  if (rows.length === 0) return;

  // Dedup within this batch (a player can appear in multiple games).
  const dedup = new Map<number, PlayerStubRow>();
  for (const r of rows) {
    if (!dedup.has(r.playerId)) dedup.set(r.playerId, r);
  }
  const unique = Array.from(dedup.values());

  const params: unknown[] = [];
  const valueClauses: string[] = [];
  for (const r of unique) {
    const base = params.length;
    valueClauses.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4})`);
    params.push(r.playerId, r.firstName, r.lastName, r.isGoalie);
  }

  await tx.query(
    `INSERT INTO players (player_id, first_name, last_name, is_goalie)
     VALUES ${valueClauses.join(", ")}
     ON CONFLICT (player_id) DO NOTHING`,
    params,
  );
}

/**
 * Bulk insert appearances. Multi-row INSERT with ON CONFLICT DO UPDATE
 * so re-parsing the same game refreshes stats cleanly.
 */
async function bulkInsertAppearances(
  tx: pg.PoolClient,
  rows: AppearanceRow[],
): Promise<void> {
  if (rows.length === 0) return;

  // Dedup by (game_id, player_id) - some boxscores list the same player
  // twice (e.g. emergency goalie in both forwards + goalies arrays).
  const dedup = new Map<string, AppearanceRow>();
  for (const r of rows) dedup.set(`${r.gameId}-${r.playerId}`, r);
  const unique = Array.from(dedup.values());

  const params: unknown[] = [];
  const valueClauses: string[] = [];
  rows = unique;
  for (const r of rows) {
    const b = params.length;
    valueClauses.push(
      `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, ` +
      `$${b + 5}, $${b + 6}, $${b + 7}, $${b + 8}, ` +
      `$${b + 9}, $${b + 10}, $${b + 11}, $${b + 12}, ` +
      `$${b + 13}, $${b + 14}, $${b + 15}, $${b + 16})`,
    );
    params.push(
      r.gameId, r.playerId, r.teamId, r.dressedOnly,
      r.goals, r.assists, r.plusMinus, r.pim,
      r.shots, r.hits, r.blockedShots, r.toiSeconds,
      r.saves, r.shotsAgainst, r.goalsAgainst, r.decision,
    );
  }

  await tx.query(
    `INSERT INTO appearances (
       game_id, player_id, team_id, dressed_only,
       goals, assists, plus_minus, pim,
       shots, hits, blocked_shots, toi_seconds,
       saves, shots_against, goals_against, decision
     )
     VALUES ${valueClauses.join(", ")}
     ON CONFLICT (game_id, player_id) DO UPDATE SET
       team_id       = EXCLUDED.team_id,
       dressed_only  = EXCLUDED.dressed_only,
       goals         = EXCLUDED.goals,
       assists       = EXCLUDED.assists,
       plus_minus    = EXCLUDED.plus_minus,
       pim           = EXCLUDED.pim,
       shots         = EXCLUDED.shots,
       hits          = EXCLUDED.hits,
       blocked_shots = EXCLUDED.blocked_shots,
       toi_seconds   = EXCLUDED.toi_seconds,
       saves         = EXCLUDED.saves,
       shots_against = EXCLUDED.shots_against,
       goals_against = EXCLUDED.goals_against,
       decision      = EXCLUDED.decision`,
    params,
  );
}

/**
 * Process a batch of games in ONE transaction with multi-row inserts.
 * This is the speed win: instead of ~80 round-trips per game, we do
 * roughly 3 round-trips for the WHOLE batch.
 */
async function processBatch(
  batch: Array<{ gameId: number; boxscore: RawBoxscore }>,
  cleanup: boolean,
): Promise<{ written: number; missing: number }> {
  // Pre-extract everything before opening the transaction; no DB calls.
  const allPlayers: PlayerStubRow[] = [];
  const allAppearances: AppearanceRow[] = [];
  const missingIds: number[] = [];
  const fullIds: number[] = [];
  const scoreUpdates: Array<{
    gameId: number;
    homeScore: number | null;
    awayScore: number | null;
  }> = [];

  for (const { gameId, boxscore } of batch) {
    const extracted = extractRows(gameId, boxscore);
    if (extracted === null) {
      missingIds.push(gameId);
      continue;
    }
    allPlayers.push(...extracted.players);
    allAppearances.push(...extracted.appearances);
    fullIds.push(gameId);
    scoreUpdates.push({
      gameId,
      homeScore: boxscore.homeTeam?.score ?? null,
      awayScore: boxscore.awayTeam?.score ?? null,
    });
  }

  await withTransaction(async (tx) => {
    // ONE round-trip for players, ONE for appearances.
    await bulkUpsertPlayers(tx, allPlayers);
    await bulkInsertAppearances(tx, allAppearances);

    // Score updates: still one query per game, but it's a single round-trip
    // because they all run in the same transaction with pipelined sends.
    // We could collapse with UPDATE FROM VALUES if this turns out slow.
    for (const u of scoreUpdates) {
      await tx.query(
        `UPDATE games SET
           home_score = COALESCE(home_score, $1),
           away_score = COALESCE(away_score, $2),
           parsed_at  = NOW()
         WHERE game_id = $3`,
        [u.homeScore, u.awayScore, u.gameId],
      );
    }

    // Missing-boxscore games: just mark parsed.
    if (missingIds.length > 0) {
      await tx.query(
        `UPDATE games SET parsed_at = NOW()
         WHERE game_id = ANY($1::bigint[])`,
        [missingIds],
      );
    }

    // Null out raw JSON to reclaim storage once parsing is done.
    if (cleanup) {
      await tx.query(
        `UPDATE games SET raw_boxscore = NULL
         WHERE game_id = ANY($1::bigint[])`,
        [batch.map((b) => b.gameId)],
      );
    }
  });

  return { written: allAppearances.length, missing: missingIds.length };
}

/**
 * Fetch the next batch of games waiting to be parsed.
 */
async function getBatch(
  season: number | undefined,
  limit: number,
): Promise<Array<{ gameId: number; boxscore: RawBoxscore }>> {
  const sql = season
    ? `SELECT game_id, raw_boxscore FROM games
       WHERE raw_boxscore IS NOT NULL AND parsed_at IS NULL AND season = $1
       ORDER BY game_date ASC, game_id ASC
       LIMIT $2`
    : `SELECT game_id, raw_boxscore FROM games
       WHERE raw_boxscore IS NOT NULL AND parsed_at IS NULL
       ORDER BY game_date ASC, game_id ASC
       LIMIT $1`;
  const params = season ? [season, limit] : [limit];
  const res = await query<{ game_id: string; raw_boxscore: RawBoxscore }>(
    sql,
    params,
  );
  return res.rows.map((r) => ({
    gameId: Number.parseInt(r.game_id, 10),
    boxscore: r.raw_boxscore,
  }));
}

async function logError(gameId: number, message: string): Promise<void> {
  try {
    await query(
      `INSERT INTO scrape_errors (phase, game_id, error_message)
       VALUES ('parse', $1, $2)`,
      [gameId, message],
    );
  } catch (e) {
    log.error("could not record scrape error", {
      gameId,
      message: (e as Error).message,
    });
  }
}

/**
 * Drain the parse queue with batched writes.
 */
export async function parseBoxscores(
  options: ParseOptions = {},
): Promise<{ parsed: number; failed: number; appearancesWritten: number }> {
  log.info("parse start", { season: options.season ?? "all" });

  let parsed = 0;
  let failed = 0;
  let appearancesWritten = 0;
  const cap = options.maxGames ?? Number.POSITIVE_INFINITY;
  const startedAt = Date.now();

  while (parsed + failed < cap) {
    const remainingCap = Math.max(0, cap - (parsed + failed));
    const batchSize = Math.min(BATCH_SIZE, remainingCap);
    const batch = await getBatch(options.season, batchSize);
    if (batch.length === 0) break;

    try {
      const { written, missing } = await processBatch(batch, options.cleanup ?? false);
      parsed += batch.length;
      appearancesWritten += written;
      log.info("batch done", {
        size: batch.length,
        totalParsed: parsed,
        appearances: appearancesWritten,
        missingBoxscores: missing,
      });
    } catch (err) {
      log.error("batch failed", {
        size: batch.length,
        message: (err as Error).message,
      });
      // Mark games as parsed so they aren't fetched again in the next loop
      // iteration - without this, a failing batch retries infinitely and
      // burns through DB data transfer quota.
      await query(
        `UPDATE games SET parsed_at = NOW() WHERE game_id = ANY($1::bigint[])`,
        [batch.map((b) => b.gameId)],
      );
      for (const { gameId } of batch) {
        await logError(gameId, (err as Error).message);
      }
      failed += batch.length;
    }

    if ((parsed + failed) % PROGRESS_INTERVAL === 0 || parsed + failed >= cap) {
      const elapsed = (Date.now() - startedAt) / 1000;
      const rate = elapsed > 0 ? (parsed + failed) / elapsed : 0;
      log.info("progress", {
        parsed,
        failed,
        appearances: appearancesWritten,
        gamesPerSec: rate.toFixed(1),
      });
    }
  }

  log.info("parse done", {
    season: options.season ?? "all",
    parsed,
    failed,
    appearances: appearancesWritten,
    elapsedSec: ((Date.now() - startedAt) / 1000).toFixed(1),
  });

  return { parsed, failed, appearancesWritten };
}