import { describe, expect, test } from "vitest";
import type { StaticGraphData } from "./graphTypes";
import { partnerEdges } from "./partnerEdges";

type Row = StaticGraphData["edges"][number];

function season(startYear: number): number {
  return startYear * 10000 + startYear + 1;
}

function edge(a: number, b: number, total: number, fromYear: number, toYear: number): Row {
  return [a, b, total, season(fromYear), season(toYear)];
}

function graphOf(edges: Row[]): StaticGraphData {
  const players: StaticGraphData["players"] = {};
  for (const id of edges.flatMap(([a, b]) => [a, b])) {
    players[id] = { name: `Skater ${id}`, pos: "C", headshotUrl: null };
  }
  return { players, edges };
}

describe("partnerEdges", () => {
  test("a partner met as both source and target is one row with the totals added", () => {
    const graph = graphOf([edge(1, 2, 10, 2001, 2002), edge(2, 1, 5, 2001, 2002)]);
    expect(partnerEdges(graph, 1).map((row) => [row.partner.id, row.counts.total])).toEqual([[2, 15]]);
  });

  test("the merged row spans the seasons of both rows, in either order", () => {
    const early = edge(1, 2, 4, 2000, 2002);
    const late = edge(2, 1, 6, 2001, 2003);
    for (const edges of [[early, late], [late, early]]) {
      expect(partnerEdges(graphOf(edges), 1)).toMatchObject([
        { firstSeason: season(2000), lastSeason: season(2003) },
      ]);
    }
  });

  const threePartners = graphOf([
    edge(1, 2, 3, 2000, 2000),
    edge(1, 3, 9, 2000, 2000),
    edge(4, 1, 5, 2000, 2000),
  ]);

  test("partners are sorted by total, highest first", () => {
    expect(partnerEdges(threePartners, 1).map((row) => row.partner.id)).toEqual([3, 4, 2]);
  });

  test("a limit keeps only the partners with the highest totals", () => {
    expect(partnerEdges(threePartners, 1, 2).map((row) => row.partner.id)).toEqual([3, 4]);
  });
});
