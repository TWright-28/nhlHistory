/**
 * Leaderboards page - two views:
 *   Top Pairs:      the player pairs who have played the most games together
 *   Most Connected: players with the highest number of distinct connections
 *
 * URL: /leaderboards
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getLeaderboard } from "../lib/api";
import { Avatar } from "../components/PlayerCard";
import { Loading, ErrorBlock } from "../components/Loading";
import { AppShell } from "../components/AppShell";
import type { MostConnectedEntry, TopPairEntry } from "../lib/types";

type Metric = "top_pairs" | "most_connected";
type EdgeType = "teammate" | "opponent";

export function LeaderboardsPage() {
  const navigate = useNavigate();
  const [metric, setMetric] = useState<Metric>("top_pairs");
  const [edgeType, setEdgeType] = useState<EdgeType>("teammate");

  const query = useQuery({
    queryKey: ["leaderboard", metric, edgeType],
    queryFn: () => getLeaderboard(metric, edgeType),
  });

  return (
    <AppShell>
    <div className="container-app py-6 sm:py-10">
      <h1 className="text-2xl sm:text-3xl font-bold text-rink mb-1">Leaderboards</h1>
      <p className="text-ice-500 text-sm mb-6">Top player connections across the NHL network.</p>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3 mb-6">
        {/* Metric */}
        <div className="inline-flex bg-ice-100 rounded-lg p-1">
          {(
            [
              { value: "top_pairs", label: "Top Pairs" },
              { value: "most_connected", label: "Most Connected" },
            ] as { value: Metric; label: string }[]
          ).map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => setMetric(o.value)}
              className={`px-3 py-1.5 text-sm rounded-md font-medium transition-colors ${
                metric === o.value
                  ? "bg-white text-rink shadow-sm"
                  : "text-ice-600 hover:text-ice-900"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>

        {/* Edge type */}
        <div className="inline-flex bg-ice-100 rounded-lg p-1">
          {(
            [
              { value: "teammate", label: "Teammates" },
              { value: "opponent", label: "Opponents" },
            ] as { value: EdgeType; label: string }[]
          ).map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => setEdgeType(o.value)}
              className={`px-3 py-1.5 text-sm rounded-md font-medium transition-colors ${
                edgeType === o.value
                  ? "bg-white text-rink shadow-sm"
                  : "text-ice-600 hover:text-ice-900"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      {/* Results */}
      <div className="card">
        {query.isPending && <Loading label="Loading leaderboard..." />}
        {query.error && <ErrorBlock error={query.error} />}
        {query.data && metric === "top_pairs" && (
          <div className="divide-y divide-ice-100">
            {(query.data.entries as TopPairEntry[]).map((entry, idx) => (
              <div key={`${entry.playerA.id}-${entry.playerB.id}`} className="flex items-center gap-3 px-4 py-3">
                {/* Rank */}
                <span className="text-sm font-medium text-ice-400 w-7 shrink-0 text-right">
                  #{idx + 1}
                </span>

                {/* Player A */}
                <button
                  type="button"
                  className="flex items-center gap-2 hover:bg-ice-50 rounded-lg px-2 py-1 transition-colors min-w-0"
                  onClick={() => navigate(`/player/${entry.playerA.id}`)}
                >
                  <Avatar player={{ ...entry.playerA, position: null, active: true }} className="w-9 h-9 shrink-0" />
                  <span className="text-sm font-medium text-ice-900 truncate">
                    {entry.playerA.firstName} {entry.playerA.lastName}
                  </span>
                </button>

                {/* Connector */}
                <span className="text-ice-400 text-xs shrink-0">↔</span>

                {/* Player B */}
                <button
                  type="button"
                  className="flex items-center gap-2 hover:bg-ice-50 rounded-lg px-2 py-1 transition-colors min-w-0 flex-1"
                  onClick={() => navigate(`/player/${entry.playerB.id}`)}
                >
                  <Avatar player={{ ...entry.playerB, position: null, active: true }} className="w-9 h-9 shrink-0" />
                  <span className="text-sm font-medium text-ice-900 truncate">
                    {entry.playerB.firstName} {entry.playerB.lastName}
                  </span>
                </button>

                {/* Count */}
                <div className="text-right shrink-0">
                  <div className="text-sm font-semibold text-ice-900">{entry.totalGames.toLocaleString()}</div>
                  <div className="text-xs text-ice-400">games together</div>
                  <div className="text-xs text-ice-400 mt-0.5 leading-tight">
                    <div>{entry.regularSeasonGames.toLocaleString()} regular season</div>
                    {entry.playoffGames > 0 && <div>{entry.playoffGames.toLocaleString()} playoffs</div>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {query.data && metric === "most_connected" && (
          <div className="divide-y divide-ice-100">
            {(query.data.entries as MostConnectedEntry[]).map((entry, idx) => (
              <button
                key={entry.player.id}
                type="button"
                className="w-full flex items-center gap-3 px-4 py-3 hover:bg-ice-50 transition-colors text-left"
                onClick={() => navigate(`/player/${entry.player.id}`)}
              >
                <span className="text-sm font-medium text-ice-400 w-7 shrink-0 text-right">
                  #{idx + 1}
                </span>
                <Avatar player={{ ...entry.player, position: null, active: true }} className="w-9 h-9 shrink-0" />
                <span className="flex-1 text-sm font-medium text-ice-900 truncate">
                  {entry.player.firstName} {entry.player.lastName}
                </span>
                <div className="text-right shrink-0">
                  <div className="text-sm font-semibold text-ice-900">{entry.connectionCount}</div>
                  <div className="text-xs text-ice-400">connections</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
    </AppShell>
  );
}
