# NHL Graph Scraper

Ingests NHL game data into Postgres to build a player relationship graph.

## Phases

The scraper is split into independent phases. Each is restartable on its own;
each only does network or DB work it hasn't done before.

| Phase | What it does | Network heavy? |
|---|---|---|
| `discover` | Walks schedules, writes `teams`/`team_seasons`/`games`. No box scores. | Yes (small) |
| `fetch` _(next)_ | For each game in `games` with no box score, downloads the JSON. | Yes (big) |
| `parse` _(next)_ | Reads `games.raw_boxscore`, writes `appearances` + player stubs. | No |
| `players` _(next)_ | Fetches metadata for each known player. | Yes (medium) |
| `edges` _(next)_ | Rebuilds the `edges` and `edge_seasons` tables. Pure SQL. | No |
| `pbp` _(future)_ | Play-by-play ingestion for the `goals` table. | Yes |

Only `discover` is implemented so far.

## Prerequisites

- Node.js 20 or newer.
- A Neon (or any Postgres 14+) database with the `pg_trgm` extension available.

## Setup

```bash
# 1. Install deps
npm install

# 2. Apply the migration to your database
psql "$DATABASE_URL" -f migrations/001_initial_schema.sql

# 3. Copy the env template and fill in your DATABASE_URL
cp .env.example .env
$EDITOR .env
```

## Running discover

PoC target: the complete 2024-25 season.

```bash
npm run scrape -- discover --season 20242025
```

Or a range:

```bash
npm run scrape -- discover --from 20232024 --to 20242025
```

You should see log lines like:

```
2026-05-12T... [info] discover: season start season=20242025
2026-05-12T... [info] discover: season done season=20242025 teams=32 newGames=1402 schedulesScanned=4140
```

## What to verify after `discover` for 2024-25

```sql
-- ~1,400 games expected (preseason + regular + playoffs)
SELECT game_type, COUNT(*) FROM games WHERE season = 20242025 GROUP BY 1 ORDER BY 1;
-- Expected approx: type 1 (pre): ~200, type 2 (reg): 1312, type 3 (playoff): ~90

-- 32 teams expected
SELECT COUNT(*) FROM team_seasons WHERE season = 20242025;

-- Quick sanity check on a known game (Edmonton at season opener vs Winnipeg)
SELECT g.game_id, g.game_date, h.current_name, a.current_name, g.home_score, g.away_score
FROM games g
JOIN teams h ON h.team_id = g.home_team_id
JOIN teams a ON a.team_id = g.away_team_id
WHERE g.season = 20242025
ORDER BY g.game_date
LIMIT 5;
```

If the counts look right, we proceed to the `fetch` phase.

## Troubleshooting

- **Hangs at start**: your `DATABASE_URL` is wrong or Neon is asleep. Open the
  Neon console and confirm the project is awake.
- **Lots of 404 warnings**: expected for old seasons / defunct teams. Look for
  `error` lines instead; those are the real failures.
- **Rate-limit (429)**: lower `NHL_API_MAX_CONCURRENT` in `.env` to 2 or 3.

## Code layout

```
src/
  config.ts             Env vars and constants
  db.ts                 Postgres pool + transaction helper
  log.ts                Structured logger
  cli.ts                Entry point
  nhl/
    types.ts            Typed responses for the endpoints we use
    client.ts           Rate-limited HTTP client (Bottleneck + retries)
  phases/
    discover.ts         Phase 1
migrations/
  001_initial_schema.sql
```
