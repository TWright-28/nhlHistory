import { X, ExternalLink, GitBranch } from "lucide-react";
import type { SelectedNodeState } from "../../lib/graphTypes";
import { connectionUnitShort } from "../../lib/edgeLabels";

interface Props {
  state: SelectedNodeState;
  edgeType: string;
  pathFromNode: string | null;
  onClose: () => void;
  onNavigate: (id: string) => void;
  onFindPath: (id: string) => void;
  onFocusNeighbor: (id: string) => void;
}

export function NodeInspector({
  state,
  edgeType,
  pathFromNode,
  onClose,
  onNavigate,
  onFindPath,
  onFocusNeighbor,
}: Props) {
  const unit = connectionUnitShort(edgeType);
  const findPathLabel =
    pathFromNode && pathFromNode !== state.id
      ? "Find path from selected"
      : "Set as path origin";

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b border-ice-200 flex items-start justify-between gap-3 shrink-0">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold text-ice-900 leading-tight truncate">
            {state.label}
          </h2>
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {state.position && (
              <span className="chip">{state.position}</span>
            )}
            <span className="chip">{state.degree} connections</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-ice-400 hover:text-ice-900 transition-colors mt-0.5 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Top neighbors */}
      <div className="flex-1 overflow-y-auto p-4 min-h-0">
        <div className="text-xs font-semibold text-ice-500 uppercase tracking-wider mb-2">
          Top Connections
        </div>
        {state.topNeighbors.length === 0 ? (
          <p className="text-xs text-ice-400">No connections in current view.</p>
        ) : (
          <div className="space-y-0.5">
            {state.topNeighbors.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => onFocusNeighbor(n.id)}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left hover:bg-ice-50 group transition-colors"
              >
                <span className="text-sm text-ice-700 truncate group-hover:text-ice-900">
                  {n.label}
                </span>
                <span className="text-xs text-ice-400 shrink-0 group-hover:text-ice-600">
                  {n.weight.toLocaleString()} {unit}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="p-4 border-t border-ice-200 space-y-2 shrink-0">
        <button
          type="button"
          onClick={() => onNavigate(state.id)}
          className="btn-primary w-full flex items-center justify-center gap-2"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Open Player Profile
        </button>
        <button
          type="button"
          onClick={() => onFindPath(state.id)}
          className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors border ${
            pathFromNode && pathFromNode !== state.id
              ? "bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100"
              : "bg-white border-ice-200 text-ice-700 hover:bg-ice-50"
          }`}
        >
          <GitBranch className="w-3.5 h-3.5" />
          {findPathLabel}
        </button>
      </div>
    </div>
  );
}
