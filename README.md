# NHL Graph - Web Frontend

React + Vite + TypeScript + Tailwind + Cytoscape.

## Setup

```bash
npm install
```

The dev server proxies `/api/*` to `http://localhost:3000` (the Fastify API).
**Start the API first**, then:

```bash
npm run dev
```

Open http://localhost:5173.

## Pages

- `/` - home: search + path finder
- `/player/:id` - profile + network (ego graph or ranked list)
- `/path/:fromId/:toId` - BFS shortest-path result, shareable URL

## Project layout

```
src/
├── App.tsx                Router + QueryClient
├── main.tsx               entry
├── styles.css             tailwind + small utility classes
├── lib/
│   ├── api.ts             typed fetch wrappers
│   └── types.ts           response types
├── components/
│   ├── PlayerCard.tsx     headshot + name + position
│   ├── PlayerSearch.tsx   debounced autocomplete
│   ├── FilterBar.tsx      edge type / game type / season filters
│   ├── EdgeList.tsx       ranked neighbor list
│   ├── EgoGraph.tsx       Cytoscape network viz
│   ├── PathDisplay.tsx    chain of player cards
│   └── Loading.tsx        loading + error states
└── pages/
    ├── Home.tsx
    ├── Player.tsx
    └── Path.tsx
```

## Production build

```bash
npm run build
```

Output goes to `dist/`. Deploy that to any static host.

When deploying, set the API base URL:

```bash
VITE_API_BASE_URL=https://your-api-host.fly.dev npm run build
```
