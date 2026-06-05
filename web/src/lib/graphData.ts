/**
 * Builds a render-ready graph (nodes + edges + meta) from a static graph file,
 * applying an optional season range and a render budget.
 *
 * Shared by the GraphExplorer page and the landing-page HeroNetwork.
 *
 * The explorer locks to the full network: every player is a node, but drawing
 * every edge at once is impossible (opponent has 1.1M). So we render only the
 * strongest `maxEdges` connections in the wide view and expose a `neighbors()`
 * lookup - the canvas reveals a player's complete connections when focused.
 *
 * Performance: with 1.1M opponent edges, allocating an object per edge (and a
 * full adjacency map) on load costs many seconds of GC. Instead we keep the
 * raw edge rows, select the rendered top-N via a numeric index sort, and build
 * the full adjacency LAZILY on first focus (cached thereafter).
 */
import type { GraphResponse, StaticGraphData } from "./graphTypes";

export interface BuildGraphOptions {
  minWeight?: number;
  /** Cap the rendered edges to the strongest N (the full set stays reachable via neighbors()). */
  maxEdges?: number;
  /** 4-digit start year, e.g. 2018 for the 2018-19 season. */
  seasonFrom?: number | null;
  seasonTo?: number | null;
  /** Directed types (goal_assist) store both directions and must be merged. */
  directed?: boolean;
}

export type NeighborList = Array<{ partner: number; weight: number }>;

export interface BuiltGraph extends GraphResponse {
  /** A node's complete (season-filtered) neighbour list - built lazily on first call. */
  neighbors: (id: number) => NeighborList;
  /** Total edges before the render budget was applied. */
  totalEdges: number;
}

export function buildGraphData(
  data: StaticGraphData,
  { minWeight = 1, maxEdges, seasonFrom = null, seasonTo = null, directed = false }: BuildGraphOptions,
): BuiltGraph {
  const { players, edges: allEdges, positions } = data;

  // Season IDs are 8-digit: YYYY*(YYYY+1). Convert user-entered start year.
  const fromId = seasonFrom ? seasonFrom * 10000 + (seasonFrom + 1) : null;
  const toId = seasonTo ? seasonTo * 10000 + (seasonTo + 1) : null;
  const keep = (w: number, firstSeason: number, lastSeason: number) =>
    w >= minWeight && !(fromId && lastSeason < fromId) && !(toId && firstSeason > toId);

  // Directed (goal_assist) - small; merge both directions, build eagerly
  if (directed) {
    const m = new Map<string, { source: number; target: number; weight: number }>();
    for (const [s, t, w, fs, ls] of allEdges) {
      if (!keep(w, fs, ls)) continue;
      const a = Math.min(s, t), b = Math.max(s, t);
      const k = `${a}-${b}`;
      const ex = m.get(k);
      if (ex) ex.weight += w;
      else m.set(k, { source: a, target: b, weight: w });
    }
    const pairs = Array.from(m.values());
    const adj = new Map<number, NeighborList>();
    const degMap = new Map<number, number>();
    for (const { source, target, weight } of pairs) {
      (adj.get(source) ?? adj.set(source, []).get(source)!).push({ partner: target, weight });
      (adj.get(target) ?? adj.set(target, []).get(target)!).push({ partner: source, weight });
      degMap.set(source, (degMap.get(source) ?? 0) + 1);
      degMap.set(target, (degMap.get(target) ?? 0) + 1);
    }
    let edges = pairs;
    if (maxEdges && pairs.length > maxEdges) {
      edges = [...pairs].sort((a, b) => b.weight - a.weight).slice(0, maxEdges);
    }
    const nodes = nodesFrom(degMap, players);
    return {
      nodes, edges, positions, totalEdges: pairs.length,
      neighbors: (id) => adj.get(id) ?? [],
      meta: { nodeCount: nodes.length, edgeCount: edges.length, totalEdges: pairs.length },
    };
  }

  // Undirected - pairs are already unique; avoid per-edge allocation
  // Keep indices into allEdges that pass the filter; sort those by weight.
  const kept: number[] = [];
  const degMap = new Map<number, number>();
  for (let i = 0; i < allEdges.length; i++) {
    const e = allEdges[i]!;
    if (!keep(e[2], e[3], e[4])) continue;
    kept.push(i);
    degMap.set(e[0], (degMap.get(e[0]) ?? 0) + 1);
    degMap.set(e[1], (degMap.get(e[1]) ?? 0) + 1);
  }

  // Rendered wide-view edges: strongest `maxEdges` (or all when under budget).
  const order = maxEdges && kept.length > maxEdges
    ? [...kept].sort((a, b) => allEdges[b]![2] - allEdges[a]![2]).slice(0, maxEdges)
    : kept;
  const edges = order.map((i) => {
    const e = allEdges[i]!;
    return { source: e[0], target: e[1], weight: e[2] };
  });

  // Full adjacency built lazily on first focus (one scan of kept), then cached.
  let adj: Map<number, NeighborList> | null = null;
  const neighbors = (id: number): NeighborList => {
    if (!adj) {
      adj = new Map<number, NeighborList>();
      for (const i of kept) {
        const e = allEdges[i]!;
        (adj.get(e[0]) ?? adj.set(e[0], []).get(e[0])!).push({ partner: e[1], weight: e[2] });
        (adj.get(e[1]) ?? adj.set(e[1], []).get(e[1])!).push({ partner: e[0], weight: e[2] });
      }
    }
    return adj.get(id) ?? [];
  };

  const nodes = nodesFrom(degMap, players);
  return {
    nodes, edges, positions, neighbors, totalEdges: kept.length,
    meta: { nodeCount: nodes.length, edgeCount: edges.length, totalEdges: kept.length },
  };
}

function nodesFrom(
  degMap: Map<number, number>,
  players: StaticGraphData["players"],
): GraphResponse["nodes"] {
  return Array.from(degMap.entries()).map(([id, degree]) => {
    const p = players[id] ?? { name: String(id), pos: null, headshotUrl: null };
    return { id, label: p.name, position: p.pos, degree, headshotUrl: p.headshotUrl };
  });
}
