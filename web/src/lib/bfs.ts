/**
 * Client-side BFS shortest-path using the pre-loaded static graph edges.
 *
 * The static graph is already in the browser's React Query cache when the
 * user visits /explore - path-finding on the same edge type costs nothing.
 * Falls back to loading the graph data fresh when needed (cached thereafter).
 */

export type PathResult =
  | { found: true; path: number[]; degrees: number }
  | { found: false; reason: string };

export function bfs(
  edges: [number, number, ...number[]][],
  fromId: number,
  toId: number,
): PathResult {
  if (fromId === toId) {
    return { found: true, path: [fromId], degrees: 0 };
  }

  // Build adjacency map
  const adj = new Map<number, number[]>();
  for (const [a, b] of edges) {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a)!.push(b);
    adj.get(b)!.push(a);
  }

  if (!adj.has(fromId)) return { found: false, reason: "Starting player has no connections in this graph." };
  if (!adj.has(toId)) return { found: false, reason: "Target player has no connections in this graph." };

  // Standard BFS with parent tracking
  const visited = new Set([fromId]);
  const parent = new Map<number, number>();
  const queue: number[] = [fromId];
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++]!;
    for (const neighbor of adj.get(cur) ?? []) {
      if (visited.has(neighbor)) continue;
      visited.add(neighbor);
      parent.set(neighbor, cur);
      if (neighbor === toId) {
        // Reconstruct path
        const path: number[] = [];
        let node: number | undefined = toId;
        while (node !== undefined) {
          path.unshift(node);
          node = parent.get(node);
        }
        return { found: true, path, degrees: path.length - 1 };
      }
      queue.push(neighbor);
    }
  }

  return { found: false, reason: "No path found between these players." };
}
