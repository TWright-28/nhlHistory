import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { bfs } from "./bfs";

type Edge = [number, number];

const PLAYER_COUNT = 8;
const player = fc.integer({ min: 1, max: PLAYER_COUNT });

const scenario = fc.record({
  edges: fc.uniqueArray(
    fc.tuple(player, player).filter(([a, b]) => a !== b),
    { maxLength: 16, selector: ([a, b]) => `${Math.min(a, b)}-${Math.max(a, b)}` },
  ),
  from: player,
  to: player,
});

function bruteForceDistance(edges: Edge[], from: number, to: number): number | null {
  const distance = new Map<number, number>([[from, 0]]);
  for (let round = 0; round < PLAYER_COUNT; round++) {
    for (const [a, b] of edges) {
      for (const [near, far] of [[a, b], [b, a]] as const) {
        const viaNear = (distance.get(near) ?? Infinity) + 1;
        if (viaNear < (distance.get(far) ?? Infinity)) distance.set(far, viaNear);
      }
    }
  }
  return distance.get(to) ?? null;
}

describe("bfs on random small graphs", () => {
  test("finds a path exactly when brute force finds one", async () => {
    await fc.assert(
      fc.property(scenario, ({ edges, from, to }) => {
        expect(bfs(edges, from, to).found).toBe(bruteForceDistance(edges, from, to) !== null);
      }),
    );
  });

  test("a path starts at the start player and ends at the target", async () => {
    await fc.assert(
      fc.property(scenario, ({ edges, from, to }) => {
        const result = bfs(edges, from, to);
        if (!result.found) return;
        expect([result.path[0], result.path.at(-1)]).toEqual([from, to]);
      }),
    );
  });

  test("every step of a path is an edge of the graph", async () => {
    await fc.assert(
      fc.property(scenario, ({ edges, from, to }) => {
        const result = bfs(edges, from, to);
        if (!result.found) return;
        const linked = new Set(edges.flatMap(([a, b]) => [`${a}-${b}`, `${b}-${a}`]));
        const steps = result.path.slice(1).map((next, i) => `${result.path[i]}-${next}`);
        expect(steps.filter((step) => !linked.has(step))).toEqual([]);
      }),
    );
  });

  test("a path is as short as the brute-force shortest distance", async () => {
    await fc.assert(
      fc.property(scenario, ({ edges, from, to }) => {
        const result = bfs(edges, from, to);
        if (!result.found) return;
        const shortest = bruteForceDistance(edges, from, to);
        expect([result.path.length - 1, result.degrees]).toEqual([shortest, shortest]);
      }),
    );
  });
});
