/**
 * CLI entry point.
 *
 * Usage:
 *   npm run scrape -- discover --season 20242025
 *   npm run scrape -- discover --from 20232024 --to 20242025
 *
 * Subcommands will grow as we add phases (fetch, parse, players, edges).
 */
import { closePool } from "./db.js";
import { createLogger } from "./log.js";
import { NhlClient } from "./nhl/client.js";
import { discoverRange, discoverSeason } from "./phases/discover.js";
import { fetchBoxscores } from "./phases/fetch.js";
import { parseBoxscores } from "./phases/parse.js";
import { buildEdges } from "./phases/edges.js";
import { backfillPlayers } from "./phases/players.js";
import { fetchPlayByPlay } from "./phases/pbp-fetch.js";
import { parsePlayByPlay } from "./phases/pbp-parse.js";

const log = createLogger("cli");

interface ParsedArgs {
  command: string | undefined;
  flags: Record<string, string | boolean>;
}

/**
 * Minimal argv parser. We accept `--key value` and `--key=value`.
 * Booleans (no value) are not used yet but are supported.
 */
function parseArgs(argv: string[]): ParsedArgs {
  const flags: Record<string, string | boolean> = {};
  const command = argv[0];
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (!arg.startsWith("--")) continue;
    const eqIdx = arg.indexOf("=");
    if (eqIdx > -1) {
      flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
    } else {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }
  return { command, flags };
}

function parseSeasonFlag(value: string | boolean | undefined, name: string): number {
  if (typeof value !== "string") {
    throw new Error(`Missing --${name} (expected 8-digit season ID, e.g. 20242025)`);
  }
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n) || value.length !== 8) {
    throw new Error(`Invalid --${name}: ${value} (expected 8-digit season ID)`);
  }
  return n;
}

async function runDiscover(flags: ParsedArgs["flags"]): Promise<void> {
  const client = new NhlClient();

  // Single season mode
  if (flags.season) {
    const season = parseSeasonFlag(flags.season, "season");
    await discoverSeason(client, season);
    return;
  }

  // Range mode
  if (flags.from && flags.to) {
    const from = parseSeasonFlag(flags.from, "from");
    const to = parseSeasonFlag(flags.to, "to");
    if (from > to) {
      throw new Error(`--from (${from}) must be <= --to (${to})`);
    }
    await discoverRange(client, from, to);
    return;
  }

  throw new Error(
    "discover requires either --season <id> or --from <id> --to <id>",
  );
}

/**
 * Optional --max <N> to cap the run. Useful for smoke tests:
 *   npm run scrape -- fetch --season 20242025 --max 10
 */
function parseMaxFlag(value: string | boolean | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return undefined;
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n) || n < 1) {
    throw new Error(`Invalid --max: ${value}`);
  }
  return n;
}

async function runFetch(flags: ParsedArgs["flags"]): Promise<void> {
  const client = new NhlClient();
  const season = flags.season ? parseSeasonFlag(flags.season, "season") : undefined;
  const maxGames = parseMaxFlag(flags.max);
  await fetchBoxscores(client, { season, maxGames });
}

async function runParse(flags: ParsedArgs["flags"]): Promise<void> {
  const season = flags.season ? parseSeasonFlag(flags.season, "season") : undefined;
  const maxGames = parseMaxFlag(flags.max);
  const cleanup = flags.cleanup === true;
  await parseBoxscores({ season, maxGames, cleanup });
}

async function runEdges(flags: ParsedArgs["flags"]): Promise<void> {
  const type = typeof flags.type === "string" ? flags.type : undefined;
  await buildEdges({ type });
}

async function runPlayers(flags: ParsedArgs["flags"]): Promise<void> {
  const client = new NhlClient();
  const maxPlayers = parseMaxFlag(flags.max);
  await backfillPlayers(client, { maxPlayers });
}

async function runPbpFetch(flags: ParsedArgs["flags"]): Promise<void> {
  const client = new NhlClient();
  const season = flags.season ? parseSeasonFlag(flags.season, "season") : undefined;
  const maxGames = parseMaxFlag(flags.max);
  await fetchPlayByPlay(client, { season, maxGames });
}

async function runPbpParse(flags: ParsedArgs["flags"]): Promise<void> {
  const season = flags.season ? parseSeasonFlag(flags.season, "season") : undefined;
  const maxGames = parseMaxFlag(flags.max);
  const cleanup = flags.cleanup === true;
  await parsePlayByPlay({ season, maxGames, cleanup });
}

function printUsage(): void {
  console.log(`Usage:
  npm run scrape -- discover   --season 20242025
  npm run scrape -- discover   --from 19171918 --to 20252026
  npm run scrape -- fetch      --season 20242025 [--max 10]
  npm run scrape -- parse      --season 20242025 [--max 10]
  npm run scrape -- players    [--max 50]
  npm run scrape -- edges      [--type teammate|opponent|goal_assist|point_connection]
  npm run scrape -- pbp-fetch  --season 20242025 [--max 10]
  npm run scrape -- pbp-parse  --season 20242025 [--max 10]

Phases:
  discover   Walk team schedules, write games/teams/team_seasons.
  fetch      Download boxscore JSON for each game with raw_boxscore IS NULL.
  parse      Read raw_boxscore, write appearances + player stubs.
  players    Enrich player stubs with full names, birth date, nationality, etc.
  edges      Rebuild the edges + edge_seasons tables from appearances/goals.
  pbp-fetch  Download play-by-play JSON for each game with raw_pbp IS NULL.
  pbp-parse  Read raw_pbp, write goals table rows.

Flags:
  --season ID    Limit to one 8-digit season ID (e.g. 20242025).
  --from / --to  Range of seasons (discover only).
  --max N        Cap the run (fetch/parse/pbp-fetch/pbp-parse/players). Useful for testing.
  --type NAME    Run a single edge type (edges only). Omit to run all.
  --cleanup      Null out raw_boxscore/raw_pbp after parsing to reclaim DB storage.
`);
}

async function main(): Promise<void> {
  const { command, flags } = parseArgs(process.argv.slice(2));

  if (!command || command === "help" || flags.help) {
    printUsage();
    return;
  }

  const started = Date.now();
  try {
    switch (command) {
      case "discover":
        await runDiscover(flags);
        break;
      case "fetch":
        await runFetch(flags);
        break;
      case "parse":
        await runParse(flags);
        break;
      case "players":
        await runPlayers(flags);
        break;
      case "edges":
        await runEdges(flags);
        break;
      case "pbp-fetch":
        await runPbpFetch(flags);
        break;
      case "pbp-parse":
        await runPbpParse(flags);
        break;
      default:
        log.error("unknown command", { command });
        printUsage();
        process.exitCode = 1;
        return;
    }
    log.info("done", { ms: Date.now() - started });
  } catch (err) {
    log.error("fatal", { message: (err as Error).message });
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}

void main();