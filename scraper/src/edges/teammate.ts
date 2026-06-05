/**
 * Teammate edge builder.
 *
 * Definition: two players are teammates if they BOTH actually played
 * (not dressed_only) in at least one game on the same team.
 *
 * Output:
 *   - edges          where edge_type='teammate'
 *   - edge_seasons   where edge_type='teammate'  (FK -> edges)
 *
 * Order matters: edge_seasons has a FK to edges, so we must:
 *   1. DELETE from edges (cascades to edge_seasons)
 *   2. INSERT into edges  (parent rows must exist first)
 *   3. INSERT into edge_seasons (children, with parents now present)
 *   4. UPDATE edge_types to mark this type as built
 *
 * Both INSERTs derive directly from `appearances` rather than chaining
 * (edge_seasons -> edges). This is slightly more compute (two big joins
 * instead of one) but keeps the SQL straightforward and FK-safe.
 *
 * Storage rule: undirected. LEAST/GREATEST canonicalizes each pair.
 * All-star games (type=4) excluded by design.
 */
import type { EdgeBuilder } from "./index.js";

const EDGE_TYPE = "teammate";

/** Same JOIN predicate reused in both INSERTs. */
const JOIN_PREDICATE = `
  a1.game_id   = a2.game_id
  AND a1.team_id  = a2.team_id
  AND a1.player_id < a2.player_id
`;

const CLEAR_SQL = `DELETE FROM edges WHERE edge_type = '${EDGE_TYPE}';`;

/**
 * Build the parent edges rows: career totals per pair.
 */
const BUILD_EDGES_SQL = `
INSERT INTO edges (
  edge_type, player_a_id, player_b_id,
  regular_season_count, playoff_count, preseason_count,
  first_season, last_season, attributes
)
SELECT
  '${EDGE_TYPE}',
  LEAST(a1.player_id, a2.player_id)     AS player_a_id,
  GREATEST(a1.player_id, a2.player_id)  AS player_b_id,
  COUNT(*) FILTER (WHERE g.game_type = 2) AS regular_season_count,
  COUNT(*) FILTER (WHERE g.game_type = 3) AS playoff_count,
  COUNT(*) FILTER (WHERE g.game_type = 1) AS preseason_count,
  MIN(g.season) AS first_season,
  MAX(g.season) AS last_season,
  '{}'::jsonb
FROM appearances a1
JOIN appearances a2 ON ${JOIN_PREDICATE}
JOIN games g ON g.game_id = a1.game_id
WHERE g.game_type IN (1, 2, 3)
  AND NOT a1.dressed_only
  AND NOT a2.dressed_only
GROUP BY 2, 3;
`;

/**
 * Build the per-season detail rows. FK to edges is now satisfied
 * because the parent rows were inserted in the previous step.
 */
const BUILD_SEASONS_SQL = `
INSERT INTO edge_seasons (
  edge_type, player_a_id, player_b_id, season,
  regular_season_count, playoff_count, preseason_count
)
SELECT
  '${EDGE_TYPE}',
  LEAST(a1.player_id, a2.player_id)     AS player_a_id,
  GREATEST(a1.player_id, a2.player_id)  AS player_b_id,
  g.season,
  COUNT(*) FILTER (WHERE g.game_type = 2) AS regular_season_count,
  COUNT(*) FILTER (WHERE g.game_type = 3) AS playoff_count,
  COUNT(*) FILTER (WHERE g.game_type = 1) AS preseason_count
FROM appearances a1
JOIN appearances a2 ON ${JOIN_PREDICATE}
JOIN games g ON g.game_id = a1.game_id
WHERE g.game_type IN (1, 2, 3)
  AND NOT a1.dressed_only
  AND NOT a2.dressed_only
GROUP BY 2, 3, g.season;
`;

const MARK_BUILT_SQL = `
UPDATE edge_types
SET is_built = TRUE, last_built_at = NOW()
WHERE edge_type = '${EDGE_TYPE}';
`;

export const teammateBuilder: EdgeBuilder = {
  edgeType: EDGE_TYPE,
  displayName: "Teammates",
  rebuildSql: [CLEAR_SQL, BUILD_EDGES_SQL, BUILD_SEASONS_SQL, MARK_BUILT_SQL],
};