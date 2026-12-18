/**
 * Debounced autocomplete search box. Runs client-side Fuse.js search
 * against the pre-loaded player index (no network request per keystroke).
 *
 * onSelect is called when the user clicks a result or presses Enter.
 * The component manages its own input state; controlled via `value`
 * prop if needed.
 */
import { useEffect, useRef, useState } from "react";
import { searchPlayers } from "../lib/api";
import { loadPlayerIndex } from "../lib/search";
import type { PlayerLite } from "../lib/types";
import { Avatar } from "./PlayerCard";

interface Props {
  onSelect: (player: PlayerLite) => void;
  placeholder?: string;
  /** Optional initial value for the input. */
  initialValue?: string;
  /** Auto-focus when mounted. */
  autoFocus?: boolean;
}

const DEBOUNCE_MS = 200;

export function PlayerSearch({
  onSelect,
  placeholder = "Search players...",
  initialValue = "",
  autoFocus = false,
}: Props) {
  const [query, setQuery] = useState(initialValue);
  const [results, setResults] = useState<PlayerLite[]>([]);
  const [loading, setLoading] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Pre-load the Fuse.js search index so it's ready before the user types.
  useEffect(() => { loadPlayerIndex().catch(() => {}); }, []);

  // Debounced fetch
  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await searchPlayers(query.trim(), 10);
        setResults(res.players);
        setHighlightIdx(0);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  function pick(p: PlayerLite) {
    onSelect(p);
    setQuery(`${p.firstName} ${p.lastName}`);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const sel = results[highlightIdx];
      if (sel) pick(sel);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="relative" ref={wrapperRef}>
      <input
        type="text"
        className="input"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoComplete="off"
      />
      {open && query.trim().length >= 2 && (
        <div className="absolute z-20 mt-1 w-full bg-white border border-ice-200 rounded-lg shadow-lg max-h-80 overflow-auto">
          {loading && results.length === 0 && (
            <div className="px-4 py-3 text-sm text-ice-500">Searching...</div>
          )}
          {!loading && results.length === 0 && (
            <div className="px-4 py-3 text-sm text-ice-500">
              No matches for &quot;{query}&quot;
            </div>
          )}
          {results.map((p, idx) => (
            <button
              key={p.id}
              type="button"
              onClick={() => pick(p)}
              onMouseEnter={() => setHighlightIdx(idx)}
              className={`w-full flex items-center gap-3 px-3 py-2 text-left transition-colors ${
                idx === highlightIdx ? "bg-ice-100" : "bg-white"
              }`}
            >
              <Avatar player={p} className="w-9 h-9 flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="font-medium text-ice-900 truncate">
                  {p.firstName} {p.lastName}
                </div>
                <div className="text-xs text-ice-500 mt-0.5 flex gap-2">
                  {p.position && <span>{p.position}</span>}
                  {p.firstSeason && (
                    <span>
                      {seasonShort(p.firstSeason)}-
                      {p.active ? "now" : seasonShort(p.lastSeason ?? p.firstSeason)}
                    </span>
                  )}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 20242025 -> "24-25" */
function seasonShort(season: number): string {
  const end = season % 10000;
  const start = Math.floor(season / 10000);
  return `${String(start).slice(-2)}-${String(end).slice(-2)}`;
}
