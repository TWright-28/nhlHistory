/**
 * Point-connection edge builder.
 *
 * Definition: an undirected edge between any two players who were both
 * credited on the same goal (scorer + assist1, scorer + assist2, or
 * assist1 + assist2). Captures "these two players made a play together."
 *
 * UNDIRECTED - LEAST/GREATEST canonicalizes each pair (smaller ID first).
 *
 * Output:
 *   - edges        where edge_type='point_connection'
 *   - edge_seasons where edge_type='point_connection'
 *
 * All-star games (type=4) excluded. Source: `goals` table (written by
 * the pbp-parse phase).
 */
import type { EdgeBuilder } from "./index.js";

const EDGE_TYPE = "point_connection";

const CLEAR_SQL = `DELETE FROM edges WHERE edge_type = '${EDGE_TYPE}';`;

/**
 * Shared CTE: generate all ordered pairs from each goal.
 *   - scorer  ↔ primary assister
 *   - scorer  ↔ secondary assister
 *   - primary ↔ secondary assister
 * LEAST/GREATEST ensures undirected canonical ordering.
 */
const PAIRS_CTE = `
  pairs AS (
    SELECT LEAST(scorer_id, assist1_id)    AS player_a_id,
           GREATEST(scorer_id, assist1_id) AS player_b_id,
           game_id
    FROM goals
    WHERE assist1_id IS NOT NULL
    UNION ALL
    SELECT LEAST(scorer_id, assist2_id),
           GREATEST(scorer_id, assist2_id),
           game_id
    FROM goals
    WHERE assist2_id IS NOT NULL
    UNION ALL
    SELECT LEAST(assist1_id, assist2_id),
           GREATEST(assist1_id, assist2_id),
           game_id
    FROM goals
    WHERE assist1_id IS NOT NULL AND assist2_id IS NOT NULL
  )
`;

const BUILD_EDGES_SQL = `
INSERT INTO edges (
  edge_type, player_a_id, player_b_id,
  regular_season_count, playoff_count, preseason_count,
  first_season, last_season, attributes
)
WITH ${PAIRS_CTE}
SELECT
  '${EDGE_TYPE}',
  p.player_a_id,
  p.player_b_id,
  COUNT(*) FILTER (WHERE gm.game_type = 2) AS regular_season_count,
  COUNT(*) FILTER (WHERE gm.game_type = 3) AS playoff_count,
  COUNT(*) FILTER (WHERE gm.game_type = 1) AS preseason_count,
  MIN(gm.season) AS first_season,
  MAX(gm.season) AS last_season,
  '{}'::jsonb
FROM pairs p
JOIN games gm USING (game_id)
WHERE gm.game_type != 4
GROUP BY p.player_a_id, p.player_b_id;
`;

const BUILD_SEASONS_SQL = `
INSERT INTO edge_seasons (
  edge_type, player_a_id, player_b_id, season,
  regular_season_count, playoff_count, preseason_count
)
WITH ${PAIRS_CTE}
SELECT
  '${EDGE_TYPE}',
  p.player_a_id,
  p.player_b_id,
  gm.season,
  COUNT(*) FILTER (WHERE gm.game_type = 2) AS regular_season_count,
  COUNT(*) FILTER (WHERE gm.game_type = 3) AS playoff_count,
  COUNT(*) FILTER (WHERE gm.game_type = 1) AS preseason_count
FROM pairs p
JOIN games gm USING (game_id)
WHERE gm.game_type != 4
GROUP BY p.player_a_id, p.player_b_id, gm.season;
`;

const MARK_BUILT_SQL = `
UPDATE edge_types
SET is_built = TRUE, last_built_at = NOW()
WHERE edge_type = '${EDGE_TYPE}';
`;

export const pointConnectionBuilder: EdgeBuilder = {
  edgeType: EDGE_TYPE,
  displayName: "Point connections",
  rebuildSql: [CLEAR_SQL, BUILD_EDGES_SQL, BUILD_SEASONS_SQL, MARK_BUILT_SQL],
};
