/**
 * Opponent edge builder.
 *
 * Definition: two players are opponents if they BOTH actually played
 * (not dressed_only) in at least one game on OPPOSING teams.
 *
 * Structurally identical to teammate, only the join condition differs
 * (`!=` on team_id). See teammate.ts for the FK ordering rationale.
 *
 * Scale: ~10x more pairs than teammate. Build can take ~30-60 seconds
 * for one season; minutes for full historical scrape.
 */
import type { EdgeBuilder } from "./index.js";

const EDGE_TYPE = "opponent";

const JOIN_PREDICATE = `
  a1.game_id   = a2.game_id
  AND a1.team_id != a2.team_id
  AND a1.player_id < a2.player_id
`;

const CLEAR_SQL = `DELETE FROM edges WHERE edge_type = '${EDGE_TYPE}';`;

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
  MIN(g.season),
  MAX(g.season),
  '{}'::jsonb
FROM appearances a1
JOIN appearances a2 ON ${JOIN_PREDICATE}
JOIN games g ON g.game_id = a1.game_id
WHERE g.game_type IN (1, 2, 3)
  AND NOT a1.dressed_only
  AND NOT a2.dressed_only
GROUP BY 2, 3;
`;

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

export const opponentBuilder: EdgeBuilder = {
  edgeType: EDGE_TYPE,
  displayName: "Opponents",
  rebuildSql: [CLEAR_SQL, BUILD_EDGES_SQL, BUILD_SEASONS_SQL, MARK_BUILT_SQL],
};