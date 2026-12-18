/**
 * Player profile page: bio, stats, top connections, ego graph.
 *
 * Composes the smaller components. State lives here:
 *   - filters (edge type, game types, season)
 *   - which tab is active (list vs graph view of network)
 *
 * URL: /player/:id
 */
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getPlayer, getPlayerEdges, getPlayerTimeline, getEdgeTypes } from "../lib/api";
import { Avatar } from "../components/PlayerCard";
import { FilterBar } from "../components/FilterBar";
import { EdgeList } from "../components/EdgeList";
import { EgoGraph } from "../components/EgoGraph";
import { Loading, ErrorBlock } from "../components/Loading";
import { AppShell } from "../components/AppShell";
import type { TimelineSeason } from "../lib/types";

export function PlayerPage() {
  const params = useParams<{ id: string }>();
  const playerId = Number.parseInt(params.id ?? "", 10);

  // Filter state
  const [edgeType, setEdgeType] = useState("teammate");
  const [minGames, setMinGames] = useState(0);
  const [view, setView] = useState<"graph" | "list" | "timeline">("graph");

  // Graph view renders only the strongest connections for legibility (a force
  // layout of 1,000+ nodes is unreadable). The List view shows all of them.
  const GRAPH_RENDER_LIMIT = 250;

  const edgeTypesQuery = useQuery({
    queryKey: ["edge-types"],
    queryFn: getEdgeTypes,
    staleTime: Infinity,
  });

  const profileQuery = useQuery({
    queryKey: ["player", playerId],
    queryFn: () => getPlayer(playerId),
    enabled: !Number.isNaN(playerId),
  });

  const timelineQuery = useQuery({
    queryKey: ["timeline", playerId],
    queryFn: () => getPlayerTimeline(playerId),
    enabled: !Number.isNaN(playerId),
  });

  const edgesQuery = useQuery({
    queryKey: ["edges", playerId, edgeType],
    queryFn: () => getPlayerEdges(playerId, { type: edgeType }),
    enabled: !Number.isNaN(playerId),
  });

  if (Number.isNaN(playerId)) {
    return (
      <div className="container-app py-10">
        <ErrorBlock error={new Error("Invalid player ID")} />
      </div>
    );
  }

  return (
    <AppShell>
    <div className="container-app py-6 sm:py-10">
      <BackLink />

      {/* Header card */}
      <div className="mt-4">
        {profileQuery.isPending && <Loading label="Loading player..." />}
        {profileQuery.error && <ErrorBlock error={profileQuery.error} />}
        {profileQuery.data && (
          <PlayerHeader profile={profileQuery.data} />
        )}
      </div>

      {/* Filters - hidden in timeline view */}
      {view !== "timeline" && (
        <div className="mt-6">
          <FilterBar
            edgeType={edgeType}
            edgeTypes={edgeTypesQuery.data?.types ?? []}
            minGames={minGames}
            onChange={(next) => {
              if (next.edgeType !== undefined) setEdgeType(next.edgeType);
              if (next.minGames !== undefined) setMinGames(next.minGames);
            }}
          />
        </div>
      )}

      {/* View toggle */}
      <div className="mt-4 flex items-center gap-2">
        <span className="text-sm text-ice-600">View:</span>
        <div className="inline-flex bg-ice-100 rounded-lg p-1">
          {(["graph", "list", "timeline"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={`px-3 py-1 text-sm rounded-md transition-colors capitalize ${
                view === v
                  ? "bg-white text-rink shadow-sm"
                  : "text-ice-600 hover:text-ice-900"
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      <div className="mt-4">
        {view === "timeline" ? (
          <>
            {timelineQuery.isPending && <Loading label="Loading career timeline..." />}
            {timelineQuery.error && <ErrorBlock error={timelineQuery.error} />}
            {timelineQuery.data && (
              <TimelineView seasons={timelineQuery.data.seasons} />
            )}
          </>
        ) : (
          <>
            {edgesQuery.isPending && <Loading label="Loading connections..." />}
            {edgesQuery.error && <ErrorBlock error={edgesQuery.error} />}
            {edgesQuery.data && profileQuery.data && (
              <>
                {(() => {
                  const filteredEdges = edgesQuery.data.edges.filter(
                    (e) => e.counts.total >= minGames,
                  );
                  if (view === "graph") {
                    const graphEdges = filteredEdges.slice(0, GRAPH_RENDER_LIMIT);
                    return (
                      <>
                        {filteredEdges.length > GRAPH_RENDER_LIMIT && (
                          <p className="mb-2 text-xs text-ice-500">
                            Showing the strongest {GRAPH_RENDER_LIMIT.toLocaleString()} of{" "}
                            {filteredEdges.length.toLocaleString()} connections - switch to
                            List view to see them all.
                          </p>
                        )}
                        <EgoGraph
                          center={{
                            id: profileQuery.data.player.id,
                            firstName: profileQuery.data.player.firstName,
                            lastName: profileQuery.data.player.lastName,
                            position: profileQuery.data.player.position,
                            headshotUrl: profileQuery.data.player.headshotUrl,
                          }}
                          edges={graphEdges}
                          edgeType={edgeType}
                        />
                      </>
                    );
                  }
                  return (
                    <div className="card">
                      <EdgeList edges={filteredEdges} edgeType={edgeType} />
                    </div>
                  );
                })()}
              </>
            )}
          </>
        )}
      </div>
    </div>
    </AppShell>
  );
}

function BackLink() {
  return (
    <Link
      to="/"
      className="inline-flex items-center gap-1 text-sm text-ice-600 hover:text-rink no-underline"
    >
      ← Back to home
    </Link>
  );
}

function PlayerHeader({
  profile,
}: {
  profile: Awaited<ReturnType<typeof getPlayer>>;
}) {
  const p = profile.player;
  const totals = profile.careerTotals;
  return (
    <div className="card p-6 flex flex-col sm:flex-row gap-6 items-start">
      <Avatar
        player={{
          id: p.id,
          firstName: p.firstName,
          lastName: p.lastName,
          position: p.position,
          headshotUrl: p.headshotUrl,
        }}
        className="w-28 h-28 ring-2 ring-rink flex-shrink-0"
      />
      <div className="flex-1">
        <h1 className="text-3xl font-bold text-ice-900">
          {p.firstName} {p.lastName}
        </h1>
        <div className="mt-2 flex flex-wrap gap-2">
          {p.position && <span className="chip">{p.position}</span>}
          {p.nationality && <span className="chip">{p.nationality}</span>}
          {p.active ? (
            <span className="chip chip-active">active</span>
          ) : (
            <span className="chip">retired</span>
          )}
          {p.birthDate && (
            <span className="chip">born {formatDate(p.birthDate)}</span>
          )}
        </div>

        {/* Career totals - different shape for skater vs goalie */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {Object.entries(totals).map(([k, v]) => (
            <Stat key={k} label={prettyLabel(k)} value={v} />
          ))}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="text-xs text-ice-500 uppercase tracking-wide">
        {label}
      </div>
      <div className="text-xl font-bold text-ice-900">
        {value.toLocaleString()}
      </div>
    </div>
  );
}

function prettyLabel(camel: string): string {
  // "shotsAgainst" -> "Shots Against"
  return camel
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function seasonShort(s: number): string {
  const start = Math.floor(s / 10000);
  const end = s % 10000;
  return `${start}-${String(end).slice(-2)}`;
}

function TimelineView({ seasons }: { seasons: TimelineSeason[] }) {
  if (seasons.length === 0) {
    return (
      <div className="card p-6 text-center text-ice-500 text-sm">
        No season data available.
      </div>
    );
  }

  return (
    <div className="card divide-y divide-ice-100">
      {seasons.map((s) => (
        <div key={`${s.season}-${s.teamId}`} className="flex items-center gap-4 px-4 py-3">
          {/* Season label */}
          <div className="w-16 shrink-0">
            <span className="text-sm font-semibold text-ice-900">{seasonShort(s.season)}</span>
          </div>

          {/* Team badge */}
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <span className="chip shrink-0">{s.teamAbbrev}</span>
            <span className="text-sm text-ice-600 truncate">{s.teamName}</span>
          </div>

          {/* Games played */}
          <div className="text-right shrink-0">
            <span className="text-sm font-semibold text-ice-900">{s.gamesPlayed}</span>
            <span className="text-xs text-ice-400 ml-1">games</span>
          </div>
        </div>
      ))}
    </div>
  );
}
