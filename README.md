# NHL Graph - Six Degrees of the NHL

An interactive map of every NHL player connected by who they've shared the ice
with. Search a player to explore their network, find the shortest path between
any two players, or pan around the full league graph rendered in WebGL.

**▶ Live demo: https://your-app.vercel.app**  <!-- replace with your Vercel URL -->

![NHL Graph - the teammate network on the landing page](web/public/og-preview.png)
<!-- optional: drop a screenshot at web/public/og-preview.png, or delete this line -->

---

## What it does

- **Explore any player's network** - teammates, opponents, goal feeds (who set
  up whose goals), and shared-goal "point connections," each with headshot nodes
  in a force-directed graph.
- **Find the shortest path** between any two players ("six degrees"), computed in
  the browser with BFS over the in-memory graph.
- **Full-league explorer** - a WebGL canvas (Sigma.js) showing thousands of
  players at once; click anyone to reveal *all* of their connections.
- **Leaderboards & teams** - top teammate pairs, most-connected players, and
  every franchise's roster.

## How it's built

The interesting part: **there is no backend at runtime.** A scraper ingests
historical NHL data into Postgres and a build step pre-computes the entire graph
- including the force-directed layout - into static JSON. The React app loads
those files from a CDN and does everything else client-side.

```
NHL public API ──▶ scraper (TypeScript, phase-based, idempotent)
                        │  discover → fetch → parse → play-by-play → enrich → edges
                        ▼
                   Postgres  ──▶  build-static  ──▶  pre-built JSON + FA2 layout
                                                          │
                                                          ▼
                   React + Vite + Sigma.js/Cytoscape  (static, CDN-hosted)
                     · client-side BFS path-finding
                     · Fuse.js fuzzy search
                     · WebGL graph, lazy edge reveal on focus
```

**A few engineering decisions worth calling out:**

- **Static-first for zero server cost & instant scale.** Path-finding, search,
  and filtering all run in the browser over pre-built data, so the app is just
  files on a CDN - no servers, no per-request DB queries.
- **Pre-computed graph layout.** ForceAtlas2 runs once at build time and the
  node positions are baked into the JSON, so the graph appears instantly instead
  of animating into place on every visit.
- **Rendering a million-edge graph.** The opponent graph is too large to draw
  every edge at once, so the explorer renders the strongest connections in the
  wide view and reveals a player's complete edge set lazily when they're focused.
- **CORS-aware image pipeline.** Player photos render into a WebGL texture atlas,
  which requires CORS headers the raw NHL CDN doesn't send - they're proxied
  through an image CDN that adds CORS and resizes each mug to ~2 KB.

## Tech stack

**Frontend:** React, TypeScript, Vite, Tailwind, Sigma.js (WebGL), Cytoscape.js,
TanStack Query, Fuse.js
**Data:** TypeScript scraper, PostgreSQL, Bottleneck rate-limiting
**Hosting:** Vercel (static)

## Repository layout

```
scraper/   NHL data ingestion + the build-static step that emits all JSON
web/       React app (static frontend) - deploy this folder
```

The frontend reads pre-built JSON from `web/public/data/` (committed, so the repo
is self-contained). See [`web/README.md`](web/README.md) for the frontend details
and [`ARCHITECTURE.md`](ARCHITECTURE.md) for the full architecture notes.

## Run it locally

```bash
cd web
npm install
npm run dev        # http://localhost:5173
```

That's all you need to explore the app - the data ships with the repo. The
scraper (`scraper/`) is only needed to regenerate the dataset from a Postgres
database.

## Data

Sourced from the NHL's public API. The pre-built dataset covers recent seasons
(~3,800 players); the scraper supports the full history back to 1917.
