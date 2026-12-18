/**
 * Home page.
 *
 * Layout:
 *   - Header + tagline
 *   - Full-width HeroNetwork: a live WebGL preview of the teammate network.
 *   - Two-column cards: single-player search + path finder
 *   - Explorer / Leaderboards / Teams CTAs
 *   - Footer
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getTeams } from "../lib/api";
import { PlayerSearch } from "../components/PlayerSearch";
import { PlayerCard } from "../components/PlayerCard";
import { HeroNetwork } from "../components/HeroNetwork";
import { AppShell } from "../components/AppShell";
import type { PlayerLite } from "../lib/types";

export function HomePage() {
  const navigate = useNavigate();
  const [fromPlayer, setFromPlayer] = useState<PlayerLite | null>(null);
  const [toPlayer, setToPlayer] = useState<PlayerLite | null>(null);

  const canFindPath =
    fromPlayer !== null && toPlayer !== null && fromPlayer.id !== toPlayer.id;

  const teamsQuery = useQuery({
    queryKey: ["teams"],
    queryFn: getTeams,
  });

  return (
    <AppShell>
      {/* Hero title */}
      <div className="container-app pt-8 pb-5 text-center">
        <h1 className="text-3xl sm:text-4xl font-bold text-rink tracking-tight">
          Six degrees of the NHL
        </h1>
        <p className="mt-2 text-ice-600">
          Explore the network connecting every player in hockey history.
        </p>
      </div>

      {/* Full-bleed network - no card chrome */}
      <section
        className="w-full border-y border-ice-200"
        style={{ height: "min(68vh, 620px)" }}
      >
        <HeroNetwork />
      </section>

    <div className="container-app py-10 space-y-6">
      {/* Search + path finder */}
      <div className="grid md:grid-cols-2 gap-6">
        {/* Single-player jump */}
        <div className="card p-6">
          <h2 className="text-lg font-semibold text-ice-900 mb-1">
            Explore a player
          </h2>
          <p className="text-sm text-ice-500 mb-4">
            Search for any NHL player and dive into their network.
          </p>
          <PlayerSearch
            onSelect={(p) => navigate(`/player/${p.id}`)}
            placeholder="e.g. Connor McDavid"
            autoFocus
          />
        </div>

        {/* Path finder */}
        <div className="card p-6">
          <h2 className="text-lg font-semibold text-ice-900 mb-1">
            Find the shortest path
          </h2>
          <p className="text-sm text-ice-500 mb-4">
            How are these two players connected?
          </p>
          <div className="space-y-3">
            <PlayerSearch
              onSelect={setFromPlayer}
              placeholder="First player..."
              initialValue={
                fromPlayer
                  ? `${fromPlayer.firstName} ${fromPlayer.lastName}`
                  : ""
              }
            />
            {fromPlayer && (
              <PlayerCard player={fromPlayer} size="sm" linkTo={false} />
            )}
            <PlayerSearch
              onSelect={setToPlayer}
              placeholder="Second player..."
              initialValue={
                toPlayer
                  ? `${toPlayer.firstName} ${toPlayer.lastName}`
                  : ""
              }
            />
            {toPlayer && (
              <PlayerCard player={toPlayer} size="sm" linkTo={false} />
            )}
            <button
              type="button"
              className="btn-primary w-full"
              disabled={!canFindPath}
              onClick={() =>
                navigate(`/path/${fromPlayer!.id}/${toPlayer!.id}`)
              }
            >
              {canFindPath
                ? "Find the path"
                : fromPlayer && toPlayer
                  ? "Pick two different players"
                  : "Pick two players"}
            </button>
          </div>
        </div>
      </div>

      {/* Graph Explorer CTA */}
      <div
        className="rounded-xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
        style={{ background: "linear-gradient(135deg, #0a2540 0%, #0d3560 100%)" }}
      >
        <div>
          <h2 className="text-lg font-semibold text-white mb-1">
            Large Graph Explorer
          </h2>
          <p className="text-sm" style={{ color: "#93c5fd" }}>
            Explore the full NHL network - thousands of players, WebGL-rendered and interactive.
          </p>
        </div>
        <button
          type="button"
          className="shrink-0 px-5 py-2 rounded-lg text-sm font-semibold bg-white text-rink hover:bg-ice-100"
          onClick={() => navigate("/explore")}
        >
          Open Explorer →
        </button>
      </div>

      {/* Leaderboards + Teams row */}
      <div className="grid md:grid-cols-2 gap-6">
        {/* Leaderboards */}
        <div className="card p-6 flex flex-col gap-3">
          <div>
            <h2 className="text-lg font-semibold text-ice-900 mb-1">Leaderboards</h2>
            <p className="text-sm text-ice-500">
              Top teammate pairs, most connected players, and more.
            </p>
          </div>
          <button
            type="button"
            className="btn-primary w-full mt-auto"
            onClick={() => navigate("/leaderboards")}
          >
            View Leaderboards
          </button>
        </div>

        {/* Browse Teams */}
        <div className="card p-6 flex flex-col gap-3">
          <div>
            <h2 className="text-lg font-semibold text-ice-900 mb-1">Browse Teams</h2>
            <p className="text-sm text-ice-500">
              Explore every NHL team's roster and player connections.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
            {teamsQuery.data?.teams.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => navigate(`/team/${t.id}`)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-left hover:bg-ice-100 transition-colors"
              >
                <span className="chip text-xs shrink-0">{t.abbrev}</span>
                <span className="text-xs text-ice-700 truncate">{t.name}</span>
              </button>
            ))}
            {teamsQuery.isPending && (
              <span className="text-xs text-ice-400 col-span-2 py-2">Loading teams...</span>
            )}
          </div>
        </div>
      </div>

      <footer className="pt-8 text-center text-xs text-ice-500">
        Data via NHL public API
      </footer>
    </div>
    </AppShell>
  );
}
