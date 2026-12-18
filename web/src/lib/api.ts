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
import { partnerEdges } from "./partnerEdges";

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

  return { playerId: id, edgeType, edges: partnerEdges(graph, id, params.limit) };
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
