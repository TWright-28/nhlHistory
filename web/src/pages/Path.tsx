/**
 * Shortest-path result page. URL is /path/:fromId/:toId, which makes
 * any result shareable.
 *
 * Path-finding runs entirely client-side: load the static graph for the
 * selected edge type (React Query, staleTime: Infinity), then BFS over it.
 * No API server needed.
 */
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getStaticGraph } from "../lib/api";
import { bfs } from "../lib/bfs";
import { PathDisplay } from "../components/PathDisplay";
import { Loading, ErrorBlock } from "../components/Loading";
import { AppShell } from "../components/AppShell";
import type { PathResponse } from "../lib/types";

export function PathPage() {
  const params = useParams<{ fromId: string; toId: string }>();
  const fromId = Number.parseInt(params.fromId ?? "", 10);
  const toId = Number.parseInt(params.toId ?? "", 10);
  const [via, setVia] = useState<"teammate" | "opponent">("teammate");

  const graphQuery = useQuery({
    queryKey: ["static-graph", via],
    queryFn: () => getStaticGraph(via),
    staleTime: Infinity,
    enabled: !Number.isNaN(fromId) && !Number.isNaN(toId),
  });

  // Run BFS whenever the graph or player IDs change.
  const result = useMemo<PathResponse | null>(() => {
    if (!graphQuery.data) return null;
    const { players, edges } = graphQuery.data;
    const bfsResult = bfs(edges, fromId, toId);

    if (!bfsResult.found) {
      return { from: fromId, to: toId, via, found: false, reason: bfsResult.reason };
    }

    // Hydrate player IDs → PlayerLite from the static players dict.
    const hydrate = (id: number) => {
      const p = players[id];
      if (!p) return { id, firstName: "Unknown", lastName: "player", position: null, headshotUrl: null };
      const parts = p.name.split(" ");
      return {
        id,
        firstName: parts[0] ?? "",
        lastName: parts.slice(1).join(" "),
        position: p.pos,
        headshotUrl: p.headshotUrl,
      };
    };

    const path = bfsResult.path.map(hydrate);

    // Build edge-count steps between consecutive path nodes.
    // The static graph edges are [a, b, count]; look up the pair.
    const edgeMap = new Map<string, number>();
    for (const [a, b, count] of edges) {
      edgeMap.set(`${a}-${b}`, count);
      edgeMap.set(`${b}-${a}`, count);
    }

    const steps = bfsResult.path.slice(0, -1).map((a, i) => {
      const b = bfsResult.path[i + 1]!;
      const total = edgeMap.get(`${a}-${b}`) ?? 0;
      return {
        from: hydrate(a),
        to: hydrate(b),
        counts: { total, regularSeason: 0, playoff: 0 },
      };
    });

    return { from: fromId, to: toId, via, found: true, degrees: bfsResult.degrees, path, steps };
  }, [graphQuery.data, fromId, toId, via]);

  if (Number.isNaN(fromId) || Number.isNaN(toId)) {
    return (
      <AppShell>
        <div className="container-app py-10">
          <ErrorBlock error={new Error("Invalid player IDs in URL")} />
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="container-app py-6 sm:py-10">
        <Link
          to="/"
          className="inline-flex items-center gap-1 text-sm text-ice-600 hover:text-rink no-underline"
        >
          ← Back to home
        </Link>

        <div className="mt-4 flex items-center gap-2">
          <span className="text-sm text-ice-600">Connection type:</span>
          <div className="inline-flex bg-ice-100 rounded-lg p-1">
            {(["teammate", "opponent"] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setVia(v)}
                className={`px-3 py-1 text-sm rounded-md transition-colors capitalize ${
                  via === v
                    ? "bg-white text-rink shadow-sm"
                    : "text-ice-600 hover:text-ice-900"
                }`}
              >
                {v}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6">
          {graphQuery.isPending && <Loading label="Loading graph..." />}
          {graphQuery.error && <ErrorBlock error={graphQuery.error} />}
          {result && <PathDisplay result={result} />}
        </div>
      </div>
    </AppShell>
  );
}
