# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

NHL Graph — ingests historical NHL game data into Postgres, builds a player relationship graph, then **pre-builds the entire graph as static JSON** that a React SPA serves directly from a CDN. There is no runtime server: the browser does all path-finding, search, and filtering on the pre-built data.

Two sub-packages, each with their own `package.json`:
- `scraper/` — phase-based NHL data ingestion pipeline **and** the `build-static` step that emits all JSON to `web/public/data/`
- `web/` — React + Vite + Tailwind + Sigma.js/Cytoscape frontend (fully static)

> A legacy Fastify `api/` server used to back the frontend; it was removed once everything moved to static pre-built data. If you find references to `/api/*` or `localhost:3000`, they are stale.

## Commands

### Root
```bash
npm install              # installs nothing of substance; deps live in web/ and scraper/
npm run dev              # starts the web dev server (vite) at http://localhost:5173
npm run build            # production build of web/ → web/dist/
npm run build-data       # regenerate all static JSON (delegates to scraper build-static)
```

### Scraper (`cd scraper`)
```bash
npm install
npm run scrape -- discover --from 19171918 --to 20252026
npm run scrape -- fetch     [--season 20242025] [--max 10]
npm run scrape -- parse     [--season 20242025] [--max 10]
npm run scrape -- pbp-fetch [--season 20242025]      # play-by-play for goal edges
npm run scrape -- pbp-parse [--season 20242025]
npm run scrape -- players   [--max 50]
npm run scrape -- edges --type teammate|opponent|goal_assist|point_connection
npm run build-static        # emit all JSON + headshots to web/public/data + web/public/headshots
npm run typecheck
```

### Web (`cd web`)
```bash
npm install
npm run dev        # vite dev server at http://localhost:5173 (gzip-compressed; reads web/public/data)
npm run build      # typecheck + vite build to dist/
npm run typecheck
```

## Architecture

### Scraper Pipeline (phase-based, idempotent)

Phases run in order; each is resumable. All write to Postgres via `scraper/src/db.ts`.

1. **discover** — walks NHL standings API to enumerate teams, then fetches each team's schedule. Writes `teams`, `team_seasons`, `games` (stub rows, no boxscores yet).
2. **fetch** — downloads raw boxscore JSON for games where `raw_boxscore IS NULL`. Stores JSON in `games.raw_boxscore`.
3. **parse** — reads `raw_boxscore`, populates `appearances` and player stub rows in `players`.
4. **players** — enriches player stubs (names, birth date, headshot, etc.) from the NHL API.
5. **edges** — rebuilds `edges` and `edge_seasons` from `appearances`/`goals` using SQL-defined builders. Each edge type (`teammate`, `opponent`, `goal_assist`, `point_connection`) is a separate file in `scraper/src/edges/`. Adding a new type = add a file + register in `scraper/src/edges/index.ts`.

Rate limiting is handled by Bottleneck in `scraper/src/nhl/client.ts`. Config lives in `scraper/src/config.ts`.

6. **build-static** (`scraper/src/build-static.ts`) — the final phase. Loads everything from Postgres and writes static JSON to `web/public/data/`:
   - `graph/{type}.json` — `{ players, edges: [a,b,total,firstSeason,lastSeason][], positions }`. ForceAtlas2 layout is computed here at build time, so the browser never runs it. No build-time minimum-weight cap — all edges are included.
   - `players/chunk-NNNN.json` (500 players each, profile-only: bio + career totals + season splits + timeline) + `chunk-map.json`. Edges are **not** in chunks — the player page derives them from the graph JSON.
   - `players/index.json` (search index), `leaderboard/*.json`, `teams/*.json`, `edge-types.json`.
   - Headshots → `web/public/headshots/{id}.jpg`. Players whose NHL CDN URL 302-redirects to a default silhouette get **no** file (the `Avatar` component falls back to initials).

### Static Frontend (no server)

React SPA with React Router. Pages: Home, Player, Path, Leaderboards, Teams, Team, GraphExplorer. All data is fetched from `/data/*.json` via `web/src/lib/api.ts` — there is no API server.

- **Client-side BFS** (`web/src/lib/bfs.ts`) — shortest path over the cached graph edges.
- **Client-side search** (`web/src/lib/search.ts`) — Fuse.js over the preloaded player index.
- **Shared graph builder** (`web/src/lib/graphData.ts`) — `buildGraphData()` filters/merges edges; used by both GraphExplorer and the landing `HeroNetwork`. Directed `goal_assist` edges are canonically merged so the undirected renderer doesn't crash.
- **Edge unit labels** (`web/src/lib/edgeLabels.ts`) — per-type units ("games together", "goal feeds", …); use these instead of bare "g".
- **LargeGraphCanvas** — Sigma.js/WebGL (explorer + landing hero, pre-positioned). **EgoGraph** — Cytoscape per-player view.
- Large JSON (e.g. opponent ~41 MB) relies on gzip: production CDNs auto-compress; the Vite dev server gzips via a middleware in `web/vite.config.ts`.
- Data fetching via TanStack React Query (`staleTime: Infinity` for the static files).

### Database Schema

Postgres 14+ with `pg_trgm` extension. Key design decisions:

- `appearances` is the source of truth for who played where; `goals` for scoring events (phase 6, not yet built).
- `edges` is a single table for all relationship types. `edge_types.is_directed` controls semantics:
  - Undirected (`teammate`, `opponent`, `point_connection`): builders enforce `player_a_id < player_b_id` (canonical ordering via `LEAST`/`GREATEST`).
  - Directed (`goal_assist`): `player_a_id` = from (assister), `player_b_id` = to (scorer).
- `edge_seasons` is the per-season breakdown of every edge, used only when season filtering is applied. Unfiltered queries only touch `edges`.
- `games.game_type`: 1=preseason, 2=regular, 3=playoffs, 4=all-star. All-star games are excluded from edge calculations.

## Environment Variables

Only `scraper/` needs configuration (it reads a `.env` via `dotenv`). The web app has no runtime config — it ships static JSON.

**Scraper:**
| Variable | Required | Default |
|---|---|---|
| `DATABASE_URL` | yes | — |
| `NHL_API_MAX_CONCURRENT` | no | 4 |
| `NHL_API_MIN_INTERVAL_MS` | no | 250 |
| `NHL_API_REQUEST_TIMEOUT_MS` | no | 15000 |
| `LOG_LEVEL` | no | `info` |

## Season ID Format

Season IDs are 8-digit integers: start year concatenated with end year. Example: `20242025` = 2024-25 season. Increment by adding 1 to each 4-digit half (`20242025 → 20252026`).
