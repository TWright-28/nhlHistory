/**
 * Goal-assist edge builder.
 *
 * Definition: a directed edge from player A (assister) to player B (scorer)
 * for every goal where A recorded an assist on B's goal. Primary and
 * secondary assists are both included and tracked in `attributes`.
 *
 * DIRECTED - player_a_id = assister, player_b_id = scorer.
 * No LEAST/GREATEST canonicalization (direction carries meaning).
 *
 * Output:
 *   - edges        where edge_type='goal_assist'
 *   - edge_seasons where edge_type='goal_assist'
 *
 * All-star games (type=4) excluded. Source: `goals` table (written by
 * the pbp-parse phase).
 */
import type { EdgeBuilder } from "./index.js";

const EDGE_TYPE = "goal_assist";

const CLEAR_SQL = `DELETE FROM edges WHERE edge_type = '${EDGE_TYPE}';`;

/**
 * Shared CTE: flatten assist1 and assist2 into (assister, scorer) pairs,
 * tagged with whether the assist was primary (1) or secondary (0).
 */
const ASSISTS_CTE = `
  assists AS (
    SELECT g.assist1_id AS player_a_id, g.scorer_id AS player_b_id,
           gm.game_type, gm.season, 1 AS is_primary
    FROM goals g JOIN games gm USING (game_id)
    WHERE g.assist1_id IS NOT NULL AND gm.game_type != 4
    UNION ALL
    SELECT g.assist2_id, g.scorer_id, gm.game_type, gm.season, 0
    FROM goals g JOIN games gm USING (game_id)
    WHERE g.assist2_id IS NOT NULL AND gm.game_type != 4
  )
`;

const BUILD_EDGES_SQL = `
INSERT INTO edges (
  edge_type, player_a_id, player_b_id,
  regular_season_count, playoff_count, preseason_count,
  first_season, last_season, attributes
)
WITH ${ASSISTS_CTE}
SELECT
  '${EDGE_TYPE}',
  player_a_id,
  player_b_id,
  COUNT(*) FILTER (WHERE game_type = 2) AS regular_season_count,
  COUNT(*) FILTER (WHERE game_type = 3) AS playoff_count,
  COUNT(*) FILTER (WHERE game_type = 1) AS preseason_count,
  MIN(season) AS first_season,
  MAX(season) AS last_season,
  jsonb_build_object(
    'primary_assists',   COUNT(*) FILTER (WHERE is_primary = 1),
    'secondary_assists', COUNT(*) FILTER (WHERE is_primary = 0)
  ) AS attributes
FROM assists
GROUP BY player_a_id, player_b_id;
`;

const BUILD_SEASONS_SQL = `
INSERT INTO edge_seasons (
  edge_type, player_a_id, player_b_id, season,
  regular_season_count, playoff_count, preseason_count, attributes
)
WITH ${ASSISTS_CTE}
SELECT
  '${EDGE_TYPE}',
  player_a_id,
  player_b_id,
  season,
  COUNT(*) FILTER (WHERE game_type = 2) AS regular_season_count,
  COUNT(*) FILTER (WHERE game_type = 3) AS playoff_count,
  COUNT(*) FILTER (WHERE game_type = 1) AS preseason_count,
  jsonb_build_object(
    'primary_assists',   COUNT(*) FILTER (WHERE is_primary = 1),
    'secondary_assists', COUNT(*) FILTER (WHERE is_primary = 0)
  ) AS attributes
FROM assists
GROUP BY player_a_id, player_b_id, season;
`;

const MARK_BUILT_SQL = `
UPDATE edge_types
SET is_built = TRUE, last_built_at = NOW()
WHERE edge_type = '${EDGE_TYPE}';
`;

export const goalAssistBuilder: EdgeBuilder = {
  edgeType: EDGE_TYPE,
  displayName: "Goal assists",
  rebuildSql: [CLEAR_SQL, BUILD_EDGES_SQL, BUILD_SEASONS_SQL, MARK_BUILT_SQL],
};
