import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";

const DATA_DIR = join(import.meta.dirname, "..", "public", "data");
const GRAPH_NAMES = ["teammate", "opponent", "point_connection", "goal_assist"] as const;
const SHOWN_PROBLEMS = 10;

interface Graph {
  players: Record<string, unknown>;
  edges: unknown[];
  positions: Record<string, unknown>;
}

interface PlayerRef {
  id: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseText(text: string): unknown {
  return JSON.parse(text);
}

function readData(relativePath: string): unknown {
  return parseText(readFileSync(join(DATA_DIR, relativePath), "utf8"));
}

function allFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? allFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

function asGraph(value: unknown): Graph {
  if (!isRecord(value) || !isRecord(value.players) || !Array.isArray(value.edges) || !isRecord(value.positions)) {
    throw new Error("a graph file must have players, edges and positions");
  }
  return { players: value.players, edges: value.edges, positions: value.positions };
}

function asPlayerRef(value: unknown): PlayerRef {
  if (!isRecord(value) || typeof value.id !== "number") throw new Error(`not a player reference: ${JSON.stringify(value)}`);
  return { id: value.id };
}

function asArray(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${what} must be an array`);
  return value;
}

function isSeasonId(value: number): boolean {
  const first = Math.floor(value / 10000);
  return value >= 10000000 && value <= 99999999 && value % 10000 === first + 1;
}

function edgeProblem(row: unknown, players: Record<string, unknown>): string | null {
  if (!Array.isArray(row) || row.length !== 5 || !row.every((cell) => Number.isInteger(cell))) {
    return "is not [a, b, total, firstSeason, lastSeason] of integers";
  }
  const [a, b, total, firstSeason, lastSeason] = row.map(Number);
  if (total === undefined || firstSeason === undefined || lastSeason === undefined) return "is too short";
  if (total < 1) return "has a total below 1";
  if (!isSeasonId(firstSeason) || !isSeasonId(lastSeason)) return "has a season ID that is not like 20242025";
  if (firstSeason > lastSeason) return "starts after it ends";
  if (!(String(a) in players)) return `points to missing player ${a}`;
  if (!(String(b) in players)) return `points to missing player ${b}`;
  return null;
}

function expectNoProblems(problems: string[]): void {
  expect(problems.slice(0, SHOWN_PROBLEMS), `${problems.length} problems`).toEqual([]);
}

const graphs = new Map<string, Graph>();
function graph(name: string): Graph {
  const cached = graphs.get(name);
  if (cached) return cached;
  const loaded = asGraph(readData(`graph/${name}.json`));
  graphs.set(name, loaded);
  return loaded;
}

function indexIds(): Set<number> {
  return new Set(asArray(readData("players/index.json"), "players/index.json").map((player) => asPlayerRef(player).id));
}

describe("every file", () => {
  test("every JSON file under web/public/data parses", () => {
    const problems: string[] = [];
    for (const file of allFiles(DATA_DIR)) {
      const name = relative(DATA_DIR, file).split(sep).join("/");
      if (!name.endsWith(".json")) continue;
      try {
        parseText(readFileSync(file, "utf8"));
      } catch (error) {
        problems.push(`${name}: ${String(error)}`);
      }
    }
    expectNoProblems(problems);
  });
});

describe("graphs", () => {
  test("edge-types.json lists exactly the graph files that exist", () => {
    const edgeTypes = readData("edge-types.json");
    if (!isRecord(edgeTypes)) throw new Error("edge-types.json must be an object");
    const listed = asArray(edgeTypes.types, "edge-types.json types")
      .map((entry) => (isRecord(entry) ? String(entry.type) : "not an object"))
      .sort();
    const files = readdirSync(join(DATA_DIR, "graph"))
      .map((name) => name.replace(/\.json$/, ""))
      .sort();
    expect(files).toEqual(listed);
  });

  test.each(GRAPH_NAMES)("every edge in %s is well formed and joins two known players", (name) => {
    const { players, edges } = graph(name);
    const problems = edges.flatMap((row, index) => {
      const problem = edgeProblem(row, players);
      return problem === null ? [] : [`edge ${index} ${JSON.stringify(row)} ${problem}`];
    });
    expectNoProblems(problems);
  });

  test.each(GRAPH_NAMES)("every player in %s has a position", (name) => {
    const { players, positions } = graph(name);
    const problems = Object.keys(players).flatMap((id) => {
      const position = positions[id];
      const placed = isRecord(position) && Number.isFinite(position.x) && Number.isFinite(position.y);
      return placed ? [] : [`player ${id} has no position`];
    });
    expectNoProblems(problems);
  });
});

describe("players", () => {
  test("the chunk map and the chunk files agree with players/index.json", () => {
    const chunkMap = readData("players/chunk-map.json");
    if (!isRecord(chunkMap)) throw new Error("players/chunk-map.json must be an object");
    const chunks = new Map<number, Record<string, unknown>>();
    for (const file of readdirSync(join(DATA_DIR, "players"))) {
      const match = /^chunk-(\d+)\.json$/.exec(file);
      if (!match) continue;
      const chunk = readData(`players/${file}`);
      if (!isRecord(chunk)) throw new Error(`players/${file} must be an object`);
      chunks.set(Number(match[1]), chunk);
    }
    const problems: string[] = [];
    for (const id of indexIds()) {
      const chunkNumber = chunkMap[String(id)];
      if (typeof chunkNumber !== "number") {
        problems.push(`player ${id} is not in the chunk map`);
      } else if (!(String(id) in (chunks.get(chunkNumber) ?? {}))) {
        problems.push(`player ${id} maps to chunk ${chunkNumber}, which does not contain them`);
      }
    }
    for (const [chunkNumber, chunk] of chunks) {
      for (const id of Object.keys(chunk)) {
        if (chunkMap[id] !== chunkNumber) problems.push(`player ${id} is in chunk ${chunkNumber} but the map does not say so`);
      }
    }
    expectNoProblems(problems);
  });

  test("every player in leaderboards and teams is in players/index.json", () => {
    const known = indexIds();
    const problems: string[] = [];
    const checkRef = (file: string, value: unknown) => {
      const { id } = asPlayerRef(value);
      if (!known.has(id)) problems.push(`${file}: player ${id} is not in players/index.json`);
    };
    for (const file of readdirSync(join(DATA_DIR, "leaderboard"))) {
      const board = readData(`leaderboard/${file}`);
      if (!isRecord(board)) throw new Error(`leaderboard/${file} must be an object`);
      for (const entry of asArray(board.entries, `leaderboard/${file} entries`)) {
        if (!isRecord(entry)) throw new Error(`leaderboard/${file} has an entry that is not an object`);
        const refs = [entry.player, entry.playerA, entry.playerB].filter((ref) => ref !== undefined);
        if (refs.length === 0) problems.push(`leaderboard/${file}: an entry names no player`);
        refs.forEach((ref) => checkRef(`leaderboard/${file}`, ref));
      }
    }
    for (const file of readdirSync(join(DATA_DIR, "teams"))) {
      const team = readData(`teams/${file}`);
      if (!isRecord(team)) throw new Error(`teams/${file} must be an object`);
      asArray(team.players, `teams/${file} players`).forEach((ref) => checkRef(`teams/${file}`, ref));
    }
    expectNoProblems(problems);
  });
});

function git(args: string[]): string | null {
  try {
    return execFileSync("git", args, {
      cwd: DATA_DIR,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 256 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

function counts(read: (relativePath: string) => unknown, loadGraph: (name: string) => Graph, graphNames: string[]): Map<string, number> {
  const result = new Map<string, number>();
  result.set("players/index.json players", asArray(read("players/index.json"), "players/index.json").length);
  for (const name of graphNames) {
    const { players, edges } = loadGraph(name);
    result.set(`graph/${name}.json players`, Object.keys(players).length);
    result.set(`graph/${name}.json edges`, edges.length);
  }
  return result;
}

describe("counts", () => {
  test("no player or edge count drops below the merge-base with main", (context) => {
    const mainRef = process.env.RATCHET_BASE ?? "origin/main";
    const base = git(["merge-base", "HEAD", mainRef])?.trim();
    const prefix = git(["rev-parse", "--show-prefix"])?.trim();
    if (!base || prefix === undefined) {
      const message = `${mainRef} is not available, so the counts cannot be compared. Fetch it with full history.`;
      if (process.env.CI) throw new Error(message);
      context.skip(message);
      return;
    }
    const readAtBase = (relativePath: string): unknown => {
      const text = git(["show", `${base}:${prefix}${relativePath}`]);
      if (text === null) throw new Error(`${relativePath} is missing at ${base}`);
      return parseText(text);
    };
    const baseGraphs = (git(["ls-tree", "--full-tree", "--name-only", base, `${prefix}graph/`]) ?? "")
      .split("\n")
      .filter((path) => path.endsWith(".json"))
      .map((path) => path.slice(`${prefix}graph/`.length).replace(/\.json$/, ""));
    if (baseGraphs.length === 0) throw new Error(`found no graph files under ${prefix}graph/ at ${base}`);
    const before = counts(readAtBase, (name) => asGraph(readAtBase(`graph/${name}.json`)), baseGraphs);
    const currentGraphs = new Set(readdirSync(join(DATA_DIR, "graph")).map((name) => name.replace(/\.json$/, "")));
    const problems = baseGraphs
      .filter((name) => !currentGraphs.has(name))
      .map((name) => `graph/${name}.json existed at ${base} and is gone`);
    const after = counts(readData, graph, baseGraphs.filter((name) => currentGraphs.has(name)));
    for (const [key, count] of before) {
      const now = after.get(key);
      if (now !== undefined && now < count) problems.push(`${key} went from ${count} to ${now}`);
    }
    expectNoProblems(problems);
  });
});
