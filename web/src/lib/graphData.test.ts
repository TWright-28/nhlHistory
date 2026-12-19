import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { buildGraphData, type BuiltGraph } from "./graphData";
import type { StaticGraphData } from "./graphTypes";

type Row = StaticGraphData["edges"][number];
type SeasonRange = { seasonFrom: number | null; seasonTo: number | null };

function season(startYear: number): number {
  return startYear * 10000 + startYear + 1;
}

function edge(a: number, b: number, weight: number, fromYear = 2000, toYear = fromYear): Row {
  return [a, b, weight, season(fromYear), season(toYear)];
}

function graphOf(edges: Row[]): StaticGraphData {
  return { players: {}, edges };
}

function pairKey(a: number, b: number): string {
  return `${Math.min(a, b)}-${Math.max(a, b)}`;
}

function rendered(graph: BuiltGraph): string[] {
  return graph.edges.map(({ source, target, weight }) => `${pairKey(source, target)}:${weight}`).sort();
}

function degrees(graph: BuiltGraph): Record<number, number> {
  return Object.fromEntries(graph.nodes.map((node) => [node.id, node.degree]));
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

describe("buildGraphData", () => {
  test("a season start year selects the season that starts in that year", () => {
    const graph = graphOf([edge(1, 2, 5, 2009), edge(2, 3, 5, 2010), edge(3, 4, 5, 2011)]);
    expect(rendered(buildGraphData(graph, { seasonFrom: 2010, seasonTo: 2010 }))).toEqual(["2-3:5"]);
  });

  test("edges lighter than minWeight are left out and edges at minWeight are kept", () => {
    const graph = graphOf([edge(1, 2, 2), edge(2, 3, 3), edge(3, 4, 4)]);
    expect(rendered(buildGraphData(graph, { minWeight: 3 }))).toEqual(["2-3:3", "3-4:4"]);
  });

  test("maxEdges renders only the strongest edges", () => {
    const graph = graphOf([edge(1, 2, 5), edge(2, 3, 1), edge(3, 4, 9), edge(4, 5, 3)]);
    expect(rendered(buildGraphData(graph, { maxEdges: 2 }))).toEqual(["1-2:5", "3-4:9"]);
  });

  test("neighbors() lists every partner, including edges beyond the render budget", () => {
    const graph = buildGraphData(graphOf([edge(1, 2, 9), edge(1, 3, 1)]), { maxEdges: 1 });
    expect(rendered(graph)).toEqual(["1-2:9"]);
    expect(graph.neighbors(3)).toEqual([{ partner: 1, weight: 1 }]);
    expect([...graph.neighbors(1)].sort((x, y) => x.partner - y.partner)).toEqual([
      { partner: 2, weight: 9 },
      { partner: 3, weight: 1 },
    ]);
  });

  test("the directed merge combines both directions of a pair and adds their weights", () => {
    const graph = buildGraphData(graphOf([edge(1, 2, 3), edge(2, 1, 4), edge(1, 3, 2)]), { directed: true });
    expect(rendered(graph)).toEqual(["1-2:7", "1-3:2"]);
    expect(graph.neighbors(2)).toEqual([{ partner: 1, weight: 7 }]);
  });

  test("a player's degree is the number of partners they have", () => {
    const graph = graphOf([edge(1, 2, 5), edge(1, 3, 5), edge(1, 4, 5), edge(2, 3, 5)]);
    expect(degrees(buildGraphData(graph, {}))).toEqual({ 1: 3, 2: 2, 3: 2, 4: 1 });
  });

  test("in a directed graph a partner met in both directions counts once toward degree", () => {
    const graph = graphOf([edge(1, 2, 3), edge(2, 1, 4), edge(1, 3, 2)]);
    expect(degrees(buildGraphData(graph, { directed: true }))).toEqual({ 1: 2, 2: 1, 3: 1 });
  });

  test("a player missing from the player list is labelled with their ID", () => {
    const graph: StaticGraphData = {
      players: { 1: { name: "Test Skater", pos: "D", headshotUrl: "https://example.test/1.png" } },
      edges: [edge(1, 2, 5)],
    };
    expect([...buildGraphData(graph, {}).nodes].sort((x, y) => x.id - y.id)).toEqual([
      { id: 1, label: "Test Skater", position: "D", degree: 1, headshotUrl: "https://example.test/1.png" },
      { id: 2, label: "2", position: null, degree: 1, headshotUrl: null },
    ]);
  });
});

const playerId = fc.integer({ min: 1, max: 8 });
const startYear = fc.integer({ min: 2000, max: 2010 });

const row = fc
  .record({ a: playerId, b: playerId, weight: fc.integer({ min: 1, max: 50 }), years: fc.tuple(startYear, startYear) })
  .filter(({ a, b }) => a !== b)
  .map(({ a, b, weight, years: [y1, y2] }) => edge(a, b, weight, Math.min(y1, y2), Math.max(y1, y2)));

const undirectedRows = fc.uniqueArray(row, { maxLength: 20, selector: ([a, b]) => pairKey(a, b) });
const directedRows = fc.uniqueArray(row, { maxLength: 40, selector: ([a, b]) => `${a}>${b}` });

const graphFile = fc.oneof(
  undirectedRows.map((edges) => ({ directed: false, edges })),
  directedRows.map((edges) => ({ directed: true, edges })),
);

const seasonRange = fc.record({
  seasonFrom: fc.option(startYear),
  seasonTo: fc.option(startYear),
});

const budget = fc.integer({ min: 1, max: 10 });

function inRange([, , , firstSeason, lastSeason]: Row, { seasonFrom, seasonTo }: SeasonRange): boolean {
  return (
    (seasonFrom === null || lastSeason >= season(seasonFrom)) &&
    (seasonTo === null || firstSeason <= season(seasonTo))
  );
}

function keptWeights(edges: Row[], range: SeasonRange): Map<string, number> {
  const weights = new Map<string, number>();
  for (const [a, b, weight] of edges.filter((r) => inRange(r, range))) {
    const pair = pairKey(a, b);
    weights.set(pair, (weights.get(pair) ?? 0) + weight);
  }
  return weights;
}

describe("buildGraphData on random small graphs", () => {
  test("renders at most maxEdges edges, and no fewer while kept edges remain", async () => {
    await fc.assert(
      fc.property(graphFile, seasonRange, budget, ({ directed, edges }, range, maxEdges) => {
        const graph = buildGraphData(graphOf(edges), { directed, maxEdges, ...range });
        expect(graph.edges).toHaveLength(Math.min(maxEdges, keptWeights(edges, range).size));
      }),
    );
  });

  test("every rendered edge is at least as heavy as every kept edge left out", async () => {
    await fc.assert(
      fc.property(graphFile, seasonRange, budget, ({ directed, edges }, range, maxEdges) => {
        const graph = buildGraphData(graphOf(edges), { directed, maxEdges, ...range });
        const renderedPairs = new Set(graph.edges.map(({ source, target }) => pairKey(source, target)));
        const leftOut = [...keptWeights(edges, range)].filter(([pair]) => !renderedPairs.has(pair));
        const heaviestLeftOut = Math.max(...leftOut.map(([, weight]) => weight));
        expect(heaviestLeftOut).toBeLessThanOrEqual(Math.min(...graph.edges.map(({ weight }) => weight)));
      }),
    );
  });

  test("the directed merge keeps the total weight of the rows in the season range", async () => {
    await fc.assert(
      fc.property(directedRows, seasonRange, (edges, range) => {
        const graph = buildGraphData(graphOf(edges), { directed: true, ...range });
        const totalInRange = sum(edges.filter((r) => inRange(r, range)).map(([, , weight]) => weight));
        expect(sum(graph.edges.map(({ weight }) => weight))).toBe(totalInRange);
      }),
    );
  });

  test("renders every pair that played inside the season range and none outside it", async () => {
    await fc.assert(
      fc.property(graphFile, seasonRange, ({ directed, edges }, range) => {
        const graph = buildGraphData(graphOf(edges), { directed, ...range });
        const renderedPairs = graph.edges.map(({ source, target }) => pairKey(source, target)).sort();
        expect(renderedPairs).toEqual([...keptWeights(edges, range).keys()].sort());
      }),
    );
  });
});
