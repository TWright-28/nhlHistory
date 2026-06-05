/**
 * Static data API - all data is served from pre-built JSON files under
 * /data/ (populated by `scraper/src/build-static.ts`).
 *
 * No API server required. All filtering (game types, seasons) happens
 * client-side from the pre-built data.
 */
import type {
  EdgeType,
  LeaderboardResponse,
  PlayerEdgesResponse,
  PlayerProfile,
  SearchResponse,
  TeamProfile,
  TeamSummary,
  TimelineResponse,
} from "./types";
import { getPlayerData } from "./playerChunks";
import { loadPlayerIndex, searchPlayers as searchLocally } from "./search";
import type { StaticGraphData } from "./graphTypes";

const DATA_BASE = "/data";

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) {
    const text = await res.text().catch(() => "<unreadable>");
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

// player chunk shape (mirrors build-static.ts output)

interface ChunkPlayerData {
  player: PlayerProfile["player"];
  careerTotals: Record<string, number>;
  seasonSplits: PlayerProfile["seasonSplits"];
  timeline: TimelineResponse["seasons"];
}

// search

export async function searchPlayers(query: string, limit = 10): Promise<SearchResponse> {
  await loadPlayerIndex();
  const players = searchLocally(query, limit);
  return { players };
}

// player profile

export async function getPlayer(id: number): Promise<PlayerProfile> {
  const data = (await getPlayerData(id)) as ChunkPlayerData;
  return {
    player: data.player,
    careerTotals: data.careerTotals,
    seasonSplits: data.seasonSplits,
  };
}

// player edges

export interface EdgesParams {
  type?: string;
  limit?: number;
}

export async function getPlayerEdges(
  id: number,
  params: EdgesParams = {},
): Promise<PlayerEdgesResponse> {
  const edgeType = params.type ?? "teammate";

  // Edges are derived from the pre-built graph JSON (already React Query cached
  // if the user visited /explore). No separate edge data in player chunks.
  const graph = await getStaticGraph(edgeType);

  type Edge = { partner: PlayerEdgesResponse["edges"][0]["partner"]; counts: PlayerEdgesResponse["edges"][0]["counts"]; firstSeason: number; lastSeason: number };

  // Merge by partner. For directed types (goal_assist) a player can appear as
  // both the source and target of edges with the same partner - combine them
  // into one row so the partner isn't listed twice and the total matches the
  // explore graph's view.
  const byPartner = new Map<number, Edge>();
  for (const [a, b, total, firstSeason, lastSeason] of graph.edges) {
    const partnerId = a === id ? b : b === id ? a : null;
    if (partnerId === null) continue;
    const existing = byPartner.get(partnerId);
    if (existing) {
      existing.counts.total += total;
      existing.firstSeason = Math.min(existing.firstSeason, firstSeason);
      existing.lastSeason = Math.max(existing.lastSeason, lastSeason);
      continue;
    }
    const p = graph.players[partnerId];
    if (!p) continue;
    const nameParts = p.name.split(" ");
    byPartner.set(partnerId, {
      partner: {
        id: partnerId,
        firstName: nameParts[0] ?? "",
        lastName: nameParts.slice(1).join(" "),
        position: p.pos,
        headshotUrl: p.headshotUrl,
        active: false,
      },
      counts: { total, regularSeason: 0, playoff: 0, preseason: 0 },
      firstSeason,
      lastSeason,
    });
  }
  const edges: Edge[] = Array.from(byPartner.values());
  edges.sort((a, b) => b.counts.total - a.counts.total);

  return {
    playerId: id,
    edgeType,
    edges: params.limit ? edges.slice(0, params.limit) : edges,
  };
}

// player timeline

export async function getPlayerTimeline(id: number): Promise<TimelineResponse> {
  const data = (await getPlayerData(id)) as ChunkPlayerData;
  return { playerId: id, seasons: data.timeline };
}

// static graph

export async function getStaticGraph(edgeType: string): Promise<StaticGraphData> {
  return getJson<StaticGraphData>(`${DATA_BASE}/graph/${edgeType}.json`);
}

// edge types

export function getEdgeTypes(): Promise<{ types: EdgeType[] }> {
  return getJson<{ types: EdgeType[] }>(`${DATA_BASE}/edge-types.json`);
}

// leaderboard

export function getLeaderboard(
  metric: "top_pairs" | "most_connected",
  type: "teammate" | "opponent",
): Promise<LeaderboardResponse> {
  return getJson<LeaderboardResponse>(
    `${DATA_BASE}/leaderboard/${metric}-${type}.json`,
  );
}

// teams

export function getTeams(): Promise<{ teams: TeamSummary[] }> {
  return getJson<{ teams: TeamSummary[] }>(`${DATA_BASE}/teams.json`);
}

export function getTeam(id: number): Promise<TeamProfile> {
  return getJson<TeamProfile>(`${DATA_BASE}/teams/${id}.json`);
}
