import { describe, expect, test } from "vitest";
import { bfs } from "./bfs";

type Edge = [number, number, ...number[]];

const chain: Edge[] = [
  [1, 2],
  [2, 3],
  [3, 4],
];

describe("bfs", () => {
  test("a player is zero degrees from themselves", () => {
    expect(bfs(chain, 2, 2)).toEqual({ found: true, path: [2], degrees: 0 });
  });

  test("two players who share an edge are one degree apart", () => {
    expect(bfs(chain, 1, 2)).toEqual({ found: true, path: [1, 2], degrees: 1 });
  });

  test("the path runs through every player in between", () => {
    expect(bfs(chain, 1, 4)).toEqual({ found: true, path: [1, 2, 3, 4], degrees: 3 });
  });

  test("edges work in both directions", () => {
    expect(bfs(chain, 4, 1)).toEqual({ found: true, path: [4, 3, 2, 1], degrees: 3 });
  });

  test("the shortest route wins over a longer one", () => {
    const withShortcut: Edge[] = [...chain, [1, 4]];
    expect(bfs(withShortcut, 1, 4)).toEqual({ found: true, path: [1, 4], degrees: 1 });
  });

  test("the extra numbers on an edge are ignored", () => {
    const weighted: Edge[] = [[1, 2, 40, 1990, 1995]];
    expect(bfs(weighted, 1, 2)).toEqual({ found: true, path: [1, 2], degrees: 1 });
  });

  test("players in separate groups have no path", () => {
    const islands: Edge[] = [
      [1, 2],
      [3, 4],
    ];
    expect(bfs(islands, 1, 4)).toEqual({ found: false, reason: "No path found between these players." });
  });

  test("a starting player with no edges is reported", () => {
    expect(bfs(chain, 99, 1)).toEqual({ found: false, reason: "Starting player has no connections in this graph." });
  });

  test("a target player with no edges is reported", () => {
    expect(bfs(chain, 1, 99)).toEqual({ found: false, reason: "Target player has no connections in this graph." });
  });
});
