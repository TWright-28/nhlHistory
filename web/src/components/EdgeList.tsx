/**
 * Ranked list of a player's edges. Each row links to that partner's
 * profile and shows the connection count with a unit that matches the
 * edge type (e.g. "302 goal feeds", "67 games together").
 */
import { PlayerCard } from "./PlayerCard";
import type { PlayerEdge } from "../lib/types";
import { connectionUnit } from "../lib/edgeLabels";

interface Props {
  edges: PlayerEdge[];
  edgeType: string;
}

export function EdgeList({ edges, edgeType }: Props) {
  if (edges.length === 0) {
    return (
      <div className="py-8 text-center text-ice-500">
        No connections to show.
      </div>
    );
  }
  const unit = connectionUnit(edgeType);
  return (
    <div className="divide-y divide-ice-100">
      {edges.map((e, idx) => (
        <PlayerCard
          key={e.partner.id}
          player={e.partner}
          size="sm"
          meta={
            <div className="text-right">
              <div className="font-semibold text-ice-900">
                {e.counts.total.toLocaleString()}
              </div>
              <div className="text-xs text-ice-500 mt-0.5 leading-tight">
                {unit}
              </div>
              <div className="text-xs text-ice-400 mt-0.5">#{idx + 1}</div>
            </div>
          }
        />
      ))}
    </div>
  );
}
