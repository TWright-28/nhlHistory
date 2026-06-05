/**
 * Renders the BFS path as a horizontal chain of player cards connected
 * by labeled arrows describing the edge meta.
 */
import { Avatar } from "./PlayerCard";
import { Link } from "react-router-dom";
import type { PathResponse } from "../lib/types";
import { connectionUnitShort } from "../lib/edgeLabels";

interface Props {
  result: PathResponse;
}

export function PathDisplay({ result }: Props) {
  if (!result.found) {
    return (
      <div className="card p-8 text-center">
        <div className="text-lg font-semibold text-ice-900">
          No path found
        </div>
        <div className="text-sm text-ice-500 mt-1">
          {result.reason === "same-node"
            ? "Pick two different players."
            : result.reason
              ? result.reason
              : "No connection found between these players."}
        </div>
        {result.reason && result.reason !== "same-node" && (
          <div className="text-xs text-ice-400 mt-2">
            Try the Teammate graph - it has the most complete data.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="card p-6">
      <div className="flex items-baseline justify-between mb-4">
        <h2 className="text-lg font-semibold text-ice-900">
          {result.degrees}{" "}
          {result.degrees === 1 ? "degree" : "degrees"} of separation
        </h2>
        <span className="text-xs text-ice-500">via {result.via}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        {result.path?.map((p, idx) => (
          <div key={p.id} className="flex items-center gap-2 sm:gap-3">
            <Link
              to={`/player/${p.id}`}
              className="flex flex-col items-center gap-1.5 no-underline w-24"
            >
              <Avatar player={p} className="w-16 h-16 ring-2 ring-rink" />
              <div className="text-xs font-medium text-ice-900 text-center leading-tight">
                {p.firstName} {p.lastName}
              </div>
              {p.position && (
                <span className="chip text-[10px] px-1.5 py-0">
                  {p.position}
                </span>
              )}
            </Link>

            {/* Arrow + count badge between nodes */}
            {idx < (result.steps?.length ?? 0) && (
              <Step counts={result.steps![idx]!.counts} unit={connectionUnitShort(result.via)} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function Step({
  counts,
  unit,
}: {
  counts: { total: number; regularSeason: number; playoff: number };
  unit: string;
}) {
  return (
    <div className="flex flex-col items-center text-[11px] text-ice-600">
      <svg
        width="48"
        height="20"
        viewBox="0 0 48 20"
        fill="none"
        className="text-ice-400"
        aria-hidden
      >
        <line
          x1="0"
          y1="10"
          x2="40"
          y2="10"
          stroke="currentColor"
          strokeWidth="2"
        />
        <polyline
          points="34,4 42,10 34,16"
          stroke="currentColor"
          strokeWidth="2"
          fill="none"
        />
      </svg>
      <div className="font-semibold text-ice-700">{counts.total.toLocaleString()}</div>
      <div className="text-[10px] text-ice-500">{unit}</div>
    </div>
  );
}
