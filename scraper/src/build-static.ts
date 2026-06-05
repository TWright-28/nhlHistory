/**
 * Static build script - exports all DB data as pre-built JSON files
 * that can be served directly from a CDN (Vercel, Cloudflare Pages, etc.)
 * with no API server required.
 *
 * Outputs to web/public/data/ and web/public/headshots/.
 *
 * Usage:
 *   cd scraper && npm run build-static
 */
import { mkdir, writeFile, access } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";
import { query, closePool } from "./db.js";
import { createLogger } from "./log.js";

const log = createLogger("build-static");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_PUBLIC = path.resolve(__dirname, "../../web/public");
const DATA_DIR = path.join(WEB_PUBLIC, "data");

const CHUNK_SIZE = 500;

// Headshots are served through the weserv.nl image proxy (keeps the deploy tiny
// - no self-hosted images). The proxy fetches the NHL mug, resizes it to ~2 KB,
// and - crucially - adds `Access-Control-Allow-Origin`, which the raw NHL CDN
// does NOT: the WebGL graph renders node photos into a texture atlas and needs
// CORS. Missing players fall back to initials via the Avatar component.
const cdnHeadshot = (id: number | string) =>
  `https://images.weserv.nl/?url=assets.nhle.com/mugs/nhl/latest/${id}.png&w=96&h=96&fit=cover&output=jpg`;

const FA2_MIN_WEIGHT: Record<string, number> = {
  teammate:         1,
  opponent:         5,
  goal_assist:      1,
  point_connection: 1,
};

// Opponent is capped: at minWeight 1 every player faced nearly every contemporary
// (1.1M edges / 41 MB - too big for some hosts and slow to parse). A floor keeps
// all meaningful rivalries while making the file small and fast.
const GRAPH_MIN_WEIGHT: Record<string, number> = {
  teammate:         1,
  opponent:         5,
  goal_assist:      1,
  point_connection: 1,
};

// helpers

async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

async function writeJson(filePath: string, data: unknown): Promise<void> {
  await ensureDir(path.dirname(filePath));
  await writeFile(filePath, JSON.stringify(data), "utf8");
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

// DB loaders

async function loadEdgeTypes() {
  const res = await query<{
    edge_type: string; display_name: string; description: string | null;
    is_directed: boolean; is_built: boolean;
  }>(`SELECT edge_type, display_name, description, is_directed, is_built
      FROM edge_types ORDER BY edge_type`);
  return res.rows;
}

async function loadPlayers() {
  const res = await query<{
    player_id: string; first_name: string; last_name: string;
    birth_date: string | null; nationality: string | null;
    primary_position: string | null; is_goalie: boolean;
    shoots_catches: string | null; active: boolean;
    first_season: number | null; last_season: number | null;
    headshot_url: string | null;
  }>(`SELECT player_id, first_name, last_name, birth_date, nationality,
             primary_position, is_goalie, shoots_catches, active,
             first_season, last_season, headshot_url
      FROM players ORDER BY player_id`);
  return res.rows;
}

async function loadCareerTotals() {
  const res = await query<{
    player_id: string; is_goalie: boolean;
    games: string; goals: string; assists: string; points: string;
    pim: string; hits: string; blocked_shots: string;
    wins: string; losses: string; ot_losses: string;
    saves: string; shots_against: string; goals_against: string;
  }>(`
    SELECT
      a.player_id,
      p.is_goalie,
      COUNT(*)                                        AS games,
      COALESCE(SUM(a.goals), 0)                       AS goals,
      COALESCE(SUM(a.assists), 0)                     AS assists,
      COALESCE(SUM(a.points), 0)                      AS points,
      COALESCE(SUM(a.pim), 0)                         AS pim,
      COALESCE(SUM(a.hits), 0)                        AS hits,
      COALESCE(SUM(a.blocked_shots), 0)               AS blocked_shots,
      COUNT(*) FILTER (WHERE a.decision = 'W')        AS wins,
      COUNT(*) FILTER (WHERE a.decision = 'L')        AS losses,
      COUNT(*) FILTER (WHERE a.decision = 'O')        AS ot_losses,
      COALESCE(SUM(a.saves), 0)                       AS saves,
      COALESCE(SUM(a.shots_against), 0)               AS shots_against,
      COALESCE(SUM(a.goals_against), 0)               AS goals_against
    FROM appearances a
    JOIN players p ON p.player_id = a.player_id
    GROUP BY a.player_id, p.is_goalie
  `);
  return res.rows;
}

async function loadSeasonSplits() {
  const res = await query<{
    player_id: string; season: number; team_id: string; team_name: string;
    games: string; goals: string; assists: string; points: string; pim: string;
    saves: string; shots_against: string; goals_against: string;
  }>(`
    SELECT
      a.player_id,
      g.season,
      a.team_id,
      COALESCE(ts.name, t.current_name)   AS team_name,
      COUNT(*)                            AS games,
      COALESCE(SUM(a.goals), 0)           AS goals,
      COALESCE(SUM(a.assists), 0)         AS assists,
      COALESCE(SUM(a.points), 0)          AS points,
      COALESCE(SUM(a.pim), 0)             AS pim,
      COALESCE(SUM(a.saves), 0)           AS saves,
      COALESCE(SUM(a.shots_against), 0)   AS shots_against,
      COALESCE(SUM(a.goals_against), 0)   AS goals_against
    FROM appearances a
    JOIN games g ON g.game_id = a.game_id
    JOIN teams t ON t.team_id = a.team_id
    LEFT JOIN team_seasons ts ON ts.team_id = a.team_id AND ts.season = g.season
    WHERE NOT a.dressed_only
    GROUP BY a.player_id, g.season, a.team_id, COALESCE(ts.name, t.current_name)
    ORDER BY a.player_id, g.season DESC, team_name
  `);
  return res.rows;
}

async function loadTimelines() {
  const res = await query<{
    player_id: string; season: number; team_id: string;
    team_name: string; team_abbrev: string; games_played: string;
  }>(`
    SELECT
      a.player_id,
      g.season,
      a.team_id,
      COALESCE(ts.name, t.current_name)     AS team_name,
      COALESCE(ts.abbrev, t.current_abbrev) AS team_abbrev,
      COUNT(DISTINCT g.game_id)             AS games_played
    FROM appearances a
    JOIN games g ON g.game_id = a.game_id
    JOIN teams t ON t.team_id = a.team_id
    LEFT JOIN team_seasons ts ON ts.team_id = a.team_id AND ts.season = g.season
    WHERE g.game_type = 2 AND NOT a.dressed_only
    GROUP BY a.player_id, g.season, a.team_id,
             ts.name, t.current_name, ts.abbrev, t.current_abbrev
    ORDER BY a.player_id, g.season DESC
  `);
  return res.rows;
}

async function loadAllEdges() {
  const res = await query<{
    edge_type: string; player_a_id: string; player_b_id: string;
    total_count: string; regular_season_count: string;
    playoff_count: string; preseason_count: string;
    first_season: string; last_season: string;
  }>(`
    SELECT edge_type, player_a_id, player_b_id,
           total_count, regular_season_count, playoff_count, preseason_count,
           first_season, last_season
    FROM edges
    ORDER BY edge_type, player_a_id, total_count DESC
  `);
  return res.rows;
}

async function loadTeams() {
  const res = await query<{
    team_id: string; current_name: string; current_abbrev: string;
  }>(`SELECT team_id, current_name, current_abbrev FROM teams ORDER BY current_name`);
  return res.rows;
}

async function loadTeamRosters() {
  const res = await query<{
    team_id: string; player_id: string; first_name: string;
    last_name: string; primary_position: string | null;
    headshot_url: string | null; active: boolean;
  }>(`
    SELECT DISTINCT
      a.team_id,
      p.player_id,
      p.first_name,
      p.last_name,
      p.primary_position,
      p.headshot_url,
      p.active
    FROM appearances a
    JOIN games g ON g.game_id = a.game_id
    JOIN players p ON p.player_id = a.player_id
    WHERE g.season = (SELECT MAX(season) FROM games WHERE game_type = 2)
      AND g.game_type = 2
      AND NOT a.dressed_only
    ORDER BY a.team_id, p.last_name, p.first_name
  `);
  return res.rows;
}

async function loadLeaderboards() {
  const topPairsRes = await query<{
    edge_type: string;
    a_id: string; a_first: string; a_last: string; a_headshot: string | null;
    b_id: string; b_first: string; b_last: string; b_headshot: string | null;
    total_count: string; regular_season_count: string; playoff_count: string;
  }>(`
    SELECT
      e.edge_type,
      pa.player_id::text AS a_id, pa.first_name AS a_first, pa.last_name AS a_last,
      pa.headshot_url AS a_headshot,
      pb.player_id::text AS b_id, pb.first_name AS b_first, pb.last_name AS b_last,
      pb.headshot_url AS b_headshot,
      e.total_count::text, e.regular_season_count::text, e.playoff_count::text
    FROM (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY edge_type ORDER BY total_count DESC) AS rn
      FROM edges
    ) e
    JOIN players pa ON pa.player_id = e.player_a_id
    JOIN players pb ON pb.player_id = e.player_b_id
    WHERE e.rn <= 100
    ORDER BY e.edge_type, e.total_count DESC
  `);

  const mostConnectedRes = await query<{
    edge_type: string; player_id: string;
    first_name: string; last_name: string;
    headshot_url: string | null; connection_count: string;
  }>(`
    WITH all_players AS (
      SELECT edge_type, player_a_id AS pid FROM edges
      UNION ALL
      SELECT edge_type, player_b_id FROM edges
    ),
    ranked AS (
      SELECT edge_type, pid, COUNT(*) AS cnt,
             ROW_NUMBER() OVER (PARTITION BY edge_type ORDER BY COUNT(*) DESC) AS rn
      FROM all_players GROUP BY edge_type, pid
    )
    SELECT r.edge_type, p.player_id::text, p.first_name, p.last_name,
           p.headshot_url, r.cnt::text AS connection_count
    FROM ranked r
    JOIN players p ON p.player_id = r.pid
    WHERE r.rn <= 100
    ORDER BY r.edge_type, r.cnt DESC
  `);

  return { topPairs: topPairsRes.rows, mostConnected: mostConnectedRes.rows };
}

// FA2 layout

type EdgeRow = Awaited<ReturnType<typeof loadAllEdges>>[number];

function computeLayout(
  edgeRows: EdgeRow[],
  minWeight: number,
): Map<number, { x: number; y: number }> {
  const graph = new Graph({ type: "undirected", multi: false });

  for (const e of edgeRows) {
    if (Number(e.total_count) < minWeight) continue;
    const a = e.player_a_id;
    const b = e.player_b_id;
    if (!graph.hasNode(a)) graph.addNode(a, { x: Math.random(), y: Math.random() });
    if (!graph.hasNode(b)) graph.addNode(b, { x: Math.random(), y: Math.random() });
    if (!graph.hasEdge(a, b)) graph.addEdge(a, b);
  }

  if (graph.order === 0) return new Map();

  // Degree-based radial initial placement: hubs near center.
  const nodes = graph.nodes();
  const sortedByDeg = [...nodes].sort((a, b) => graph.degree(b) - graph.degree(a));
  const rankOf = new Map(sortedByDeg.map((n, i) => [n, i]));
  const maxR = 1 + Math.sqrt(nodes.length) * 0.3;
  nodes.forEach((nodeId, i) => {
    const angle = (2 * Math.PI * i) / nodes.length;
    const rank = rankOf.get(nodeId) ?? i;
    const radius = maxR * 0.1 + maxR * 0.9 * (rank / Math.max(nodes.length - 1, 1));
    graph.setNodeAttribute(nodeId, "x", Math.cos(angle) * radius);
    graph.setNodeAttribute(nodeId, "y", Math.sin(angle) * radius);
  });

  forceAtlas2.assign(graph, {
    iterations: 300,
    settings: {
      linLogMode: true,
      outboundAttractionDistribution: true,
      scalingRatio: 500,
      gravity: 0.05,
      strongGravityMode: false,
      barnesHutOptimize: graph.order > 100,
      barnesHutTheta: 0.5,
      slowDown: Math.max(10, 1 + Math.log(graph.order)),
    },
  });

  const positions = new Map<number, { x: number; y: number }>();
  graph.forEachNode((nodeId) => {
    positions.set(Number(nodeId), {
      x: graph.getNodeAttribute(nodeId, "x") as number,
      y: graph.getNodeAttribute(nodeId, "y") as number,
    });
  });
  return positions;
}

// main

async function main(): Promise<void> {
  log.info("=== NHL static build starting ===");
  log.info(`output: ${DATA_DIR}`);

  // Phase A: Load all data from DB in parallel
  log.info("loading data from DB...");
  const [edgeTypes, players, careerTotals, seasonSplits, timelines,
         allEdges, teams, teamRosters, { topPairs, mostConnected }] =
    await Promise.all([
      loadEdgeTypes(), loadPlayers(), loadCareerTotals(),
      loadSeasonSplits(), loadTimelines(), loadAllEdges(),
      loadTeams(), loadTeamRosters(), loadLeaderboards(),
    ]);
  log.info(`loaded: ${players.length} players, ${allEdges.length} edges, ${teams.length} teams`);

  // Build lookup maps
  const playerMap = new Map(players.map((p) => [Number(p.player_id), p]));
  const careerMap = new Map(careerTotals.map((r) => [Number(r.player_id), r]));

  const splitsMap = new Map<number, typeof seasonSplits>();
  for (const r of seasonSplits) {
    const id = Number(r.player_id);
    if (!splitsMap.has(id)) splitsMap.set(id, []);
    splitsMap.get(id)!.push(r);
  }

  const timelineMap = new Map<number, typeof timelines>();
  for (const r of timelines) {
    const id = Number(r.player_id);
    if (!timelineMap.has(id)) timelineMap.set(id, []);
    timelineMap.get(id)!.push(r);
  }

  const rosterMap = new Map<number, typeof teamRosters>();
  for (const r of teamRosters) {
    const id = Number(r.team_id);
    if (!rosterMap.has(id)) rosterMap.set(id, []);
    rosterMap.get(id)!.push(r);
  }

  // Group edges by type
  const edgesByType = new Map<string, typeof allEdges>();
  for (const e of allEdges) {
    if (!edgesByType.has(e.edge_type)) edgesByType.set(e.edge_type, []);
    edgesByType.get(e.edge_type)!.push(e);
  }

  // Phase B: FA2 layouts per edge type
  log.info("computing FA2 layouts...");
  const layoutsByType = new Map<string, Map<number, { x: number; y: number }>>();
  for (const et of edgeTypes) {
    if (!et.is_built) continue;
    log.info(`  FA2 [${et.edge_type}]...`);
    const typeEdges = edgesByType.get(et.edge_type) ?? [];
    const positions = computeLayout(typeEdges, FA2_MIN_WEIGHT[et.edge_type] ?? 20);
    layoutsByType.set(et.edge_type, positions);
    log.info(`  → ${positions.size} nodes positioned`);
  }

  // Phase C: Write JSON files

  // edge-types.json
  await writeJson(path.join(DATA_DIR, "edge-types.json"), {
    types: edgeTypes.map((et) => ({
      type: et.edge_type,
      displayName: et.display_name,
      description: et.description,
      isDirected: et.is_directed,
      isBuilt: et.is_built,
    })),
  });

  // teams.json
  await writeJson(path.join(DATA_DIR, "teams.json"), {
    teams: teams.map((t) => ({ id: Number(t.team_id), name: t.current_name, abbrev: t.current_abbrev })),
  });

  // teams/{id}.json
  for (const team of teams) {
    const roster = rosterMap.get(Number(team.team_id)) ?? [];
    await writeJson(path.join(DATA_DIR, "teams", `${team.team_id}.json`), {
      team: { id: Number(team.team_id), name: team.current_name, abbrev: team.current_abbrev },
      players: roster.map((r) => ({
        id: Number(r.player_id),
        firstName: r.first_name, lastName: r.last_name,
        position: r.primary_position,
        headshotUrl: cdnHeadshot(r.player_id),
        active: r.active,
      })),
    });
  }
  log.info(`wrote ${teams.length} team files`);

  // graph/{edgeType}.json
  for (const et of edgeTypes) {
    if (!et.is_built) continue;
    const typeEdges = edgesByType.get(et.edge_type) ?? [];
    const minW = GRAPH_MIN_WEIGHT[et.edge_type] ?? 1;
    const positions = layoutsByType.get(et.edge_type) ?? new Map();

    const presentIds = new Set<number>();
    const filteredEdges: [number, number, number, number, number][] = [];
    for (const e of typeEdges) {
      if (Number(e.total_count) < minW) continue;
      const a = Number(e.player_a_id);
      const b = Number(e.player_b_id);
      presentIds.add(a);
      presentIds.add(b);
      filteredEdges.push([a, b, Number(e.total_count), Number(e.first_season), Number(e.last_season)]);
    }

    const playerDict: Record<number, { name: string; pos: string | null; headshotUrl: string | null }> = {};
    for (const id of presentIds) {
      const p = playerMap.get(id);
      if (p) playerDict[id] = {
        name: `${p.first_name} ${p.last_name}`.trim(),
        pos: p.primary_position,
        headshotUrl: cdnHeadshot(id),
      };
    }

    const positionsObj: Record<number, { x: number; y: number }> = {};
    for (const [id, pos] of positions) positionsObj[id] = pos;

    await writeJson(path.join(DATA_DIR, "graph", `${et.edge_type}.json`), {
      players: playerDict,
      edges: filteredEdges,
      positions: positionsObj,
    });
    log.info(`wrote graph/${et.edge_type}.json (${presentIds.size} nodes, ${filteredEdges.length} edges)`);
  }

  // leaderboard files
  const lbTypes = ["teammate", "opponent"];
  for (const edgeType of lbTypes) {
    const pairs = topPairs
      .filter((r) => r.edge_type === edgeType)
      .map((r) => ({
        playerA: { id: Number(r.a_id), firstName: r.a_first, lastName: r.a_last,
                   headshotUrl: cdnHeadshot(r.a_id) },
        playerB: { id: Number(r.b_id), firstName: r.b_first, lastName: r.b_last,
                   headshotUrl: cdnHeadshot(r.b_id) },
        totalGames: Number(r.total_count),
        regularSeasonGames: Number(r.regular_season_count),
        playoffGames: Number(r.playoff_count),
      }));
    await writeJson(
      path.join(DATA_DIR, "leaderboard", `top_pairs-${edgeType}.json`),
      { metric: "top_pairs", type: edgeType, entries: pairs },
    );

    const connected = mostConnected
      .filter((r) => r.edge_type === edgeType)
      .map((r) => ({
        player: { id: Number(r.player_id), firstName: r.first_name, lastName: r.last_name,
                  headshotUrl: cdnHeadshot(r.player_id) },
        connectionCount: Number(r.connection_count),
      }));
    await writeJson(
      path.join(DATA_DIR, "leaderboard", `most_connected-${edgeType}.json`),
      { metric: "most_connected", type: edgeType, entries: connected },
    );
  }
  log.info("wrote leaderboard files");

  // players/index.json
  await writeJson(path.join(DATA_DIR, "players", "index.json"),
    players.map((p) => ({
      id: Number(p.player_id),
      name: `${p.first_name} ${p.last_name}`.trim(),
      pos: p.primary_position,
      headshotUrl: cdnHeadshot(p.player_id),
      active: p.active,
      firstSeason: p.first_season,
      lastSeason: p.last_season,
    })),
  );
  log.info(`wrote players/index.json (${players.length} players)`);

  // players/chunk-*.json + chunk-map.json
  const chunkMap: Record<number, number> = {};
  const chunks: Array<Record<number, unknown>> = [];

  for (let i = 0; i < players.length; i++) {
    const chunkIdx = Math.floor(i / CHUNK_SIZE);
    if (!chunks[chunkIdx]) chunks[chunkIdx] = {};

    const p = players[i]!;
    const playerId = Number(p.player_id);
    chunkMap[playerId] = chunkIdx;

    const career = careerMap.get(playerId);
    const isGoalie = p.is_goalie;
    let careerTotalsObj: Record<string, number> = {};
    if (career) {
      careerTotalsObj = isGoalie
        ? {
            games: Number(career.games), wins: Number(career.wins),
            losses: Number(career.losses), otLosses: Number(career.ot_losses),
            saves: Number(career.saves), shotsAgainst: Number(career.shots_against),
            goalsAgainst: Number(career.goals_against),
          }
        : {
            games: Number(career.games), goals: Number(career.goals),
            assists: Number(career.assists), points: Number(career.points),
            pim: Number(career.pim), hits: Number(career.hits),
            blockedShots: Number(career.blocked_shots),
          };
    }

    const seasonSplitsArr = (splitsMap.get(playerId) ?? []).map((r) => ({
      season: r.season, teamId: Number(r.team_id), teamName: r.team_name,
      games: Number(r.games),
      goals: isGoalie ? null : Number(r.goals),
      assists: isGoalie ? null : Number(r.assists),
      points: isGoalie ? null : Number(r.points),
      pim: Number(r.pim),
      saves: isGoalie ? Number(r.saves) : null,
      shotsAgainst: isGoalie ? Number(r.shots_against) : null,
      goalsAgainst: isGoalie ? Number(r.goals_against) : null,
    }));

    const timelineArr = (timelineMap.get(playerId) ?? []).map((r) => ({
      season: r.season, teamId: Number(r.team_id),
      teamName: r.team_name, teamAbbrev: r.team_abbrev,
      gamesPlayed: Number(r.games_played),
    }));

    chunks[chunkIdx]![playerId] = {
      player: {
        id: playerId,
        firstName: p.first_name, lastName: p.last_name,
        birthDate: p.birth_date, nationality: p.nationality,
        position: p.primary_position, isGoalie: p.is_goalie,
        shootsCatches: p.shoots_catches, active: p.active,
        firstSeason: p.first_season, lastSeason: p.last_season,
        headshotUrl: cdnHeadshot(playerId),
      },
      careerTotals: careerTotalsObj,
      seasonSplits: seasonSplitsArr,
      timeline: timelineArr,
    };
  }

  for (let i = 0; i < chunks.length; i++) {
    const name = `chunk-${String(i).padStart(4, "0")}.json`;
    await writeJson(path.join(DATA_DIR, "players", name), chunks[i]);
  }
  await writeJson(path.join(DATA_DIR, "players", "chunk-map.json"), chunkMap);
  log.info(`wrote ${chunks.length} player chunks covering ${players.length} players`);

  // Headshots are served from the NHL CDN (see cdnHeadshot) - nothing to download.

  log.info("=== build complete ===");
  await closePool();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
