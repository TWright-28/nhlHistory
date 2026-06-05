/**
 * Filters for the player network views:
 *   - Edge type tabs: dynamic (teammate, opponent, goal feeds, point connections)
 *   - Min connections: number input (label adapts to the edge type)
 *
 * Stateless - parent owns the filter state.
 */
import type { EdgeType } from "../lib/types";
import { minFilterLabel } from "../lib/edgeLabels";

interface Props {
  edgeType: string;
  edgeTypes: EdgeType[];
  minGames: number;
  onChange: (next: { edgeType?: string; minGames?: number }) => void;
}

const FALLBACK_EDGE_TYPES: EdgeType[] = [
  { type: "teammate", displayName: "Teammates", description: null, isDirected: false, isBuilt: true },
  { type: "opponent", displayName: "Opponents", description: null, isDirected: false, isBuilt: true },
];

export function FilterBar({ edgeType, edgeTypes, minGames, onChange }: Props) {
  const visibleTypes = edgeTypes.filter((et) => et.isBuilt);
  const typeList = visibleTypes.length > 0 ? visibleTypes : FALLBACK_EDGE_TYPES;

  return (
    <div className="flex flex-wrap items-center gap-4 p-4 bg-white rounded-lg border border-ice-200">
      {/* Edge type */}
      <div className="flex items-center gap-2">
        <span className="text-sm text-ice-600">Connection:</span>
        <div className="inline-flex bg-ice-100 rounded-lg p-1">
          {typeList.map((et) => (
            <button
              key={et.type}
              type="button"
              onClick={() => onChange({ edgeType: et.type })}
              className={`px-3 py-1 text-sm rounded-md transition-colors ${
                edgeType === et.type
                  ? "bg-white text-rink shadow-sm"
                  : "text-ice-600 hover:text-ice-900"
              }`}
            >
              {et.displayName}
            </button>
          ))}
        </div>
      </div>

      {/* Min connections */}
      <div className="flex items-center gap-2 ml-auto">
        <span className="text-sm text-ice-600">{minFilterLabel(edgeType)}:</span>
        <input
          type="number"
          min={0}
          value={minGames}
          onChange={(e) =>
            onChange({ minGames: Math.max(0, Number(e.target.value) || 0) })
          }
          className="w-16 px-2 py-1 rounded-md border border-ice-300 bg-white text-sm"
        />
      </div>
    </div>
  );
}
