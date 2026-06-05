/**
 * Client-side player search using Fuse.js.
 *
 * The full player index (~3,742-15,000 players) is loaded once from
 * /data/players/index.json and cached. All searches run locally with
 * zero network requests after the initial load.
 */
import Fuse from "fuse.js";
import type { PlayerLite } from "./types";

const DATA_BASE = "/data";

interface PlayerIndexEntry {
  id: number;
  name: string;
  pos: string | null;
  headshotUrl: string | null;
  active: boolean;
  firstSeason: number | null;
  lastSeason: number | null;
}

let indexCache: PlayerIndexEntry[] | null = null;
let fuseCache: Fuse<PlayerIndexEntry> | null = null;

export async function loadPlayerIndex(): Promise<PlayerIndexEntry[]> {
  if (indexCache) return indexCache;
  const res = await fetch(`${DATA_BASE}/players/index.json`);
  if (!res.ok) throw new Error(`player index fetch failed: ${res.status}`);
  indexCache = (await res.json()) as PlayerIndexEntry[];
  fuseCache = new Fuse(indexCache, {
    keys: ["name"],
    threshold: 0.35,
    includeScore: false,
    minMatchCharLength: 2,
  });
  return indexCache;
}

export function searchPlayers(query: string, limit = 10): PlayerLite[] {
  if (!fuseCache || !query.trim()) return [];
  return fuseCache
    .search(query.trim(), { limit })
    .map((r) => ({
      id: r.item.id,
      firstName: r.item.name.split(" ")[0] ?? "",
      lastName: r.item.name.split(" ").slice(1).join(" "),
      position: r.item.pos,
      headshotUrl: r.item.headshotUrl,
      active: r.item.active,
      firstSeason: r.item.firstSeason,
      lastSeason: r.item.lastSeason,
    }));
}
