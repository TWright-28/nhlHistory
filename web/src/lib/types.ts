/**
 * Types mirroring the API responses. Hand-maintained, not generated -
 * we keep them small and only model what the UI actually uses.
 */

export interface PlayerLite {
  id: number;
  firstName: string;
  lastName: string;
  position: string | null;
  active?: boolean;
  headshotUrl: string | null;
  firstSeason?: number | null;
  lastSeason?: number | null;
}

export interface EdgeType {
  type: string;
  displayName: string;
  description: string | null;
  isDirected: boolean;
  isBuilt: boolean;
}

export interface PlayerProfile {
  player: {
    id: number;
    firstName: string;
    lastName: string;
    birthDate: string | null;
    nationality: string | null;
    position: string | null;
    isGoalie: boolean;
    shootsCatches: string | null;
    active: boolean;
    firstSeason: number | null;
    lastSeason: number | null;
    headshotUrl: string | null;
  };
  careerTotals: Record<string, number>;
  seasonSplits: Array<{
    season: number;
    teamId: number;
    teamName: string;
    games: number;
    goals: number | null;
    assists: number | null;
    points: number | null;
    pim: number;
    saves: number | null;
    shotsAgainst: number | null;
    goalsAgainst: number | null;
  }>;
}

export interface EdgeCounts {
  total: number;
  regularSeason: number;
  playoff: number;
  preseason: number;
}

export interface PlayerEdge {
  partner: PlayerLite;
  counts: EdgeCounts;
  firstSeason: number;
  lastSeason: number;
}

export interface PlayerEdgesResponse {
  playerId: number;
  edgeType: string;
  edges: PlayerEdge[];
}

export interface PathStep {
  from: PlayerLite | null;
  to: PlayerLite | null;
  counts: {
    total: number;
    regularSeason: number;
    playoff: number;
  };
}

export interface PathResponse {
  from: number;
  to: number;
  via: string;
  found: boolean;
  reason?: string;
  degrees?: number;
  path?: PlayerLite[];
  steps?: PathStep[];
  nodesVisited?: number;
}

export interface SearchResponse {
  players: PlayerLite[];
}

// Leaderboard
export interface TopPairEntry {
  playerA: { id: number; firstName: string; lastName: string; headshotUrl: string | null };
  playerB: { id: number; firstName: string; lastName: string; headshotUrl: string | null };
  totalGames: number;
  regularSeasonGames: number;
  playoffGames: number;
}

export interface MostConnectedEntry {
  player: { id: number; firstName: string; lastName: string; headshotUrl: string | null };
  connectionCount: number;
}

export type LeaderboardEntry = TopPairEntry | MostConnectedEntry;

export interface LeaderboardResponse {
  metric: "top_pairs" | "most_connected";
  type: string;
  entries: LeaderboardEntry[];
}

// Teams
export interface TeamSummary {
  id: number;
  name: string;
  abbrev: string;
}

export interface TeamProfile {
  team: TeamSummary;
  players: PlayerLite[];
}

// Timeline
export interface TimelineSeason {
  season: number;
  teamId: number;
  teamName: string;
  teamAbbrev: string;
  gamesPlayed: number;
}

export interface TimelineResponse {
  playerId: number;
  seasons: TimelineSeason[];
}
