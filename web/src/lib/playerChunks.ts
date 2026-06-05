/**
 * Loads player data from pre-built chunk files under /data/players/.
 *
 * The build script splits all players into chunks of 500. A chunk-map.json
 * file maps each playerId to its chunk index so we can fetch exactly one
 * file per player rather than scanning the whole dataset.
 *
 * Both the chunk map and individual chunks are cached in module-level Maps
 * after their first fetch, so navigating between players on the same team
 * (same chunk) costs zero network requests after the first.
 */

const DATA_BASE = "/data";

// Module-level caches - survive React re-renders and query invalidations.
let chunkMapCache: Record<number, number> | null = null;
const chunkCache = new Map<number, Record<number, unknown>>();

async function getChunkMap(): Promise<Record<number, number>> {
  if (chunkMapCache) return chunkMapCache;
  const res = await fetch(`${DATA_BASE}/players/chunk-map.json`);
  if (!res.ok) throw new Error(`chunk-map fetch failed: ${res.status}`);
  chunkMapCache = (await res.json()) as Record<number, number>;
  return chunkMapCache;
}

async function getChunk(chunkIdx: number): Promise<Record<number, unknown>> {
  if (chunkCache.has(chunkIdx)) return chunkCache.get(chunkIdx)!;
  const name = `chunk-${String(chunkIdx).padStart(4, "0")}.json`;
  const res = await fetch(`${DATA_BASE}/players/${name}`);
  if (!res.ok) throw new Error(`chunk ${name} fetch failed: ${res.status}`);
  const data = (await res.json()) as Record<number, unknown>;
  chunkCache.set(chunkIdx, data);
  return data;
}

export async function getPlayerData(id: number): Promise<unknown> {
  const map = await getChunkMap();
  const chunkIdx = map[id];
  if (chunkIdx === undefined) throw new Error(`Player ${id} not in chunk map`);
  const chunk = await getChunk(chunkIdx);
  const data = chunk[id];
  if (!data) throw new Error(`Player ${id} not found in chunk ${chunkIdx}`);
  return data;
}
