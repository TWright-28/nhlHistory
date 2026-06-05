export interface GraphNode {
  id: number;
  label: string;
  position: string | null;
  degree: number;
  headshotUrl: string | null;
}

export interface GraphEdge {
  source: number;
  target: number;
  weight: number;
}

export interface GraphResponse {
  nodes: GraphNode[];
  edges: GraphEdge[];
  positions?: Record<number, { x: number; y: number }>;
  meta: {
    nodeCount: number;
    edgeCount: number;
    edgeType?: string;
    minWeight?: number;
    totalEdges: number;
  };
}

export interface StaticGraphData {
  players: Record<number, { name: string; pos: string | null; headshotUrl: string | null }>;
  // [playerA, playerB, totalCount, firstSeason, lastSeason]
  edges: [number, number, number, number, number][];
  positions?: Record<number, { x: number; y: number }>;
}

export interface GraphFilters {
  edgeType: string;
  minWeight: number;
  nodeLimit: number;
}

export interface SelectedNodeState {
  id: string;
  label: string;
  position: string | null;
  degree: number;
  topNeighbors: Array<{ id: string; label: string; weight: number }>;
}
