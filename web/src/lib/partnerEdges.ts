import type { StaticGraphData } from "./graphTypes";
import type { PlayerEdge } from "./types";

export function partnerEdges(graph: StaticGraphData, playerId: number, limit?: number): PlayerEdge[] {
  const byPartner = new Map<number, PlayerEdge>();
  for (const [a, b, total, firstSeason, lastSeason] of graph.edges) {
    const partnerId = a === playerId ? b : b === playerId ? a : null;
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
  const edges = Array.from(byPartner.values());
  edges.sort((a, b) => b.counts.total - a.counts.total);
  return limit ? edges.slice(0, limit) : edges;
}
