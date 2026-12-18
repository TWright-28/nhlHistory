/**
 * Full-screen graph explorer - same light design system as the rest of the app.
 *
 * Layout: left sidebar (filters/search) | Sigma.js canvas | right inspector
 * The inspector slides in when a node is selected.
 *
 * Keyboard shortcuts:
 *   Escape → clear selection
 *   F      → fit graph
 *   L      → toggle labels
 *   +/=    → zoom in
 *   -      → zoom out
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Network,
  Users,
  Swords,
  Target,
  GitBranch as GitBranchIcon,
  Search,
  Loader2,
  AlertCircle,
  Info,
} from "lucide-react";
import { getEdgeTypes, getStaticGraph, searchPlayers } from "../lib/api";
import { NavBar } from "../components/NavBar";
import {
  LargeGraphCanvas,
  LargeGraphCanvasHandle,
} from "../components/graph/LargeGraphCanvas";
import { NodeInspector } from "../components/graph/NodeInspector";
import { GraphControls } from "../components/graph/GraphControls";
import type { SelectedNodeState } from "../lib/graphTypes";
import type { PlayerLite } from "../lib/types";
import { buildGraphData } from "../lib/graphData";

// Strongest edges drawn in the wide view. Every player (node) is always shown;
// a player's full connections are revealed when they're focused. Drawing all of
// opponent's 1.1M edges at once hangs the browser, so the overview is capped.
const RENDER_BUDGET = 50_000;

// fallback edge types before data loads
const FALLBACK_TYPES = [
  { type: "teammate", displayName: "Teammates" },
  { type: "opponent", displayName: "Opponents" },
];

// helpers
function EdgeTypeIcon({ type, active }: { type: string; active: boolean }) {
  const cls = `w-4 h-4 shrink-0 ${active ? "text-white" : "text-ice-400"}`;
  if (type === "teammate") return <Users className={cls} />;
  if (type === "opponent") return <Swords className={cls} />;
  if (type === "goal_assist") return <Target className={cls} />;
  if (type === "point_connection") return <GitBranchIcon className={cls} />;
  return <Network className={cls} />;
}

function StatBadge({
  label,
  value,
  dim,
}: {
  label: string;
  value: string;
  dim?: boolean;
}) {
  return (
    <div className="flex items-baseline gap-1.5">
      <span className={`text-xs font-mono font-bold ${dim ? "text-ice-400" : "text-ice-900"}`}>
        {value}
      </span>
      <span className="text-xs text-ice-500">{label}</span>
    </div>
  );
}

function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!value)}
      className="w-full flex items-center justify-between px-1 py-1 group"
    >
      <span className="text-sm text-ice-600 group-hover:text-ice-900 transition-colors">
        {label}
      </span>
      <div
        className={`w-8 h-4 rounded-full transition-colors relative ${
          value ? "bg-rink" : "bg-ice-200"
        }`}
      >
        <div
          className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform shadow-sm ${
            value ? "translate-x-4" : "translate-x-0.5"
          }`}
        />
      </div>
    </button>
  );
}

// inline player search
function ExplorerSearch({ onSelect }: { onSelect: (p: PlayerLite) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PlayerLite[]>([]);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      const res = await searchPlayers(q.trim(), 10);
      setResults(res.players);
      setOpen(true);
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  return (
    <div className="relative" ref={wrapRef}>
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ice-400 pointer-events-none" />
      <input
        type="text"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        placeholder="Search players..."
        className="w-full bg-white border border-ice-300 rounded-lg pl-9 pr-3 py-1.5 text-sm text-ice-900 placeholder:text-ice-400 focus:outline-none focus:ring-2 focus:ring-rink focus:border-transparent transition-colors"
      />
      {open && results.length > 0 && (
        <div className="absolute z-30 mt-1 w-full bg-white border border-ice-200 rounded-lg shadow-lg max-h-64 overflow-auto">
          {results.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onSelect(p);
                setQ("");
                setOpen(false);
                setResults([]);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-ice-50 transition-colors"
            >
              <span className="text-sm text-ice-900 flex-1 truncate">
                {p.firstName} {p.lastName}
              </span>
              {p.position && (
                <span className="chip text-xs shrink-0">{p.position}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// overlay states
function GraphLoading({ edgeType }: { edgeType: string }) {
  // Opponent is the heavy one (~1.1M connections) - set expectations so the
  // first load doesn't look stuck.
  const heavy = edgeType === "opponent";
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ice-50">
      <Loader2 className="w-8 h-8 text-rink animate-spin" />
      <span className="text-sm text-ice-500">
        {heavy ? "Building the full opponent network..." : "Building the network..."}
      </span>
      {heavy && (
        <span className="text-xs text-ice-400">
          over a million connections - this one takes a few seconds
        </span>
      )}
    </div>
  );
}

function GraphError({ message }: { message?: string }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ice-50">
      <AlertCircle className="w-8 h-8 text-red-500" />
      <span className="text-sm text-ice-600">Failed to load graph</span>
      {message && <span className="text-xs text-ice-400 max-w-xs text-center">{message}</span>}
    </div>
  );
}

function GraphEmpty() {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ice-50">
      <Info className="w-8 h-8 text-ice-300" />
      <span className="text-sm text-ice-500">No connections in this range</span>
      <span className="text-xs text-ice-400 max-w-xs text-center">
        Widen or clear the season filter to show the network.
      </span>
    </div>
  );
}

// page
export function GraphExplorerPage() {
  const navigate = useNavigate();
  const canvasRef = useRef<LargeGraphCanvasHandle>(null);

  const [edgeType, setEdgeType] = useState("teammate");
  const [seasonFrom, setSeasonFrom] = useState<number | null>(null);
  const [seasonTo, setSeasonTo] = useState<number | null>(null);
  const [seasonFromInput, setSeasonFromInput] = useState("");
  const [seasonToInput, setSeasonToInput] = useState("");
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [selectedState, setSelectedState] = useState<SelectedNodeState | null>(null);
  const [showLabels, setShowLabels] = useState(false);
  const [pathFromNode, setPathFromNode] = useState<string | null>(null);

  // data
  const edgeTypesQuery = useQuery({
    queryKey: ["edge-types"],
    queryFn: getEdgeTypes,
    staleTime: Infinity,
  });

  const staticQuery = useQuery({
    queryKey: ["graph-static", edgeType],
    queryFn: () => getStaticGraph(edgeType),
    staleTime: Infinity,
  });

  const isDirected =
    edgeTypesQuery.data?.types.find((t) => t.type === edgeType)?.isDirected ?? false;

  const graphData = useMemo(() => {
    if (!staticQuery.data) return null;
    // Locked full network: every player is shown; the wide view draws only the
    // strongest RENDER_BUDGET edges (drawing all of opponent's 1.1M hangs the
    // browser). Focusing a player reveals all of their connections via adjacency.
    return buildGraphData(staticQuery.data, {
      maxEdges: RENDER_BUDGET,
      seasonFrom,
      seasonTo,
      directed: isDirected,
    });
  }, [staticQuery.data, seasonFrom, seasonTo, isDirected]);

  // keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      switch (e.key) {
        case "Escape": setSelectedNode(null); setSelectedState(null); break;
        case "f": case "F": e.preventDefault(); canvasRef.current?.fit(); break;
        case "l": case "L": e.preventDefault(); setShowLabels((v) => !v); break;
        case "+": case "=": canvasRef.current?.zoomIn(); break;
        case "-": canvasRef.current?.zoomOut(); break;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // handlers
  const handleNodeSelect = useCallback(
    (id: string | null, state: SelectedNodeState | null) => {
      setSelectedNode(id);
      setSelectedState(state);
    },
    [],
  );

  const handleSearchSelect = useCallback(
    (player: PlayerLite) => {
      const nodeId = String(player.id);
      const inGraph = graphData?.nodes.some((n) => n.id === player.id);
      if (inGraph) {
        canvasRef.current?.focusNode(nodeId);
        canvasRef.current?.selectNode(nodeId);
      } else {
        navigate(`/player/${player.id}`);
      }
    },
    [graphData, navigate],
  );

  const handleFindPath = useCallback(
    (id: string) => {
      if (pathFromNode && pathFromNode !== id) {
        navigate(`/path/${pathFromNode}/${id}`);
        setPathFromNode(null);
      } else {
        setPathFromNode(id);
      }
    },
    [pathFromNode, navigate],
  );

  const handleFocusNeighbor = useCallback((id: string) => {
    canvasRef.current?.focusNode(id);
    canvasRef.current?.selectNode(id);
  }, []);

  const edgeTypes =
    (edgeTypesQuery.data?.types ?? []).filter((t) => t.isBuilt).length > 0
      ? edgeTypesQuery.data!.types.filter((t) => t.isBuilt)
      : FALLBACK_TYPES.map((t) => ({
          ...t,
          description: null,
          isDirected: false,
          isBuilt: true,
        }));

  const meta = graphData?.meta;

  return (
    <div className="flex flex-col h-screen bg-ice-50 text-ice-900 overflow-hidden select-none" style={{ fontFamily: "Inter, system-ui, sans-serif" }}>
      <NavBar />

      <div className="flex flex-1 min-h-0 overflow-hidden">

        {/* Sidebar */}
        <aside className="w-64 bg-white border-r border-ice-200 flex flex-col overflow-hidden shrink-0">

          {/* Search */}
          <div className="p-3 border-b border-ice-100">
            <ExplorerSearch onSelect={handleSearchSelect} />
          </div>

          {/* Edge type */}
          <div className="p-3 border-b border-ice-100">
            <div className="text-xs font-semibold text-ice-500 uppercase tracking-wider mb-2">
              Connection
            </div>
            <div className="space-y-0.5">
              {edgeTypes.map((et) => (
                <button
                  key={et.type}
                  type="button"
                  onClick={() => setEdgeType(et.type)}
                  className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-sm transition-colors text-left ${
                    edgeType === et.type
                      ? "bg-rink text-white"
                      : "text-ice-600 hover:bg-ice-50 hover:text-ice-900"
                  }`}
                >
                  <EdgeTypeIcon type={et.type} active={edgeType === et.type} />
                  {et.displayName}
                </button>
              ))}
            </div>
          </div>

          {/* Filters */}
          <div className="p-3 border-b border-ice-100 space-y-3">
            <div className="text-xs font-semibold text-ice-500 uppercase tracking-wider">
              Season filter
            </div>

            {/* Season range - 4-digit start year e.g. 2018 = 2018-19 season */}
            <div>
              <span className="text-xs text-ice-500 block mb-1">Season range (start year)</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  placeholder="From"
                  min={1917}
                  max={2025}
                  value={seasonFromInput}
                  onChange={(e) => setSeasonFromInput(e.target.value)}
                  onBlur={() => {
                    const n = parseInt(seasonFromInput, 10);
                    if (!seasonFromInput || isNaN(n)) { setSeasonFrom(null); setSeasonFromInput(""); }
                    else { setSeasonFrom(n); setSeasonFromInput(String(n)); }
                  }}
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                  className="w-full bg-white border border-ice-300 rounded-md px-2 py-1.5 text-sm text-ice-900 placeholder:text-ice-400 focus:outline-none focus:ring-2 focus:ring-rink focus:border-transparent transition-colors"
                />
                <span className="text-ice-400 text-xs shrink-0">-</span>
                <input
                  type="number"
                  placeholder="To"
                  min={1917}
                  max={2025}
                  value={seasonToInput}
                  onChange={(e) => setSeasonToInput(e.target.value)}
                  onBlur={() => {
                    const n = parseInt(seasonToInput, 10);
                    if (!seasonToInput || isNaN(n)) { setSeasonTo(null); setSeasonToInput(""); }
                    else { setSeasonTo(n); setSeasonToInput(String(n)); }
                  }}
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                  className="w-full bg-white border border-ice-300 rounded-md px-2 py-1.5 text-sm text-ice-900 placeholder:text-ice-400 focus:outline-none focus:ring-2 focus:ring-rink focus:border-transparent transition-colors"
                />
              </div>
              {(seasonFrom || seasonTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setSeasonFrom(null); setSeasonTo(null);
                    setSeasonFromInput(""); setSeasonToInput("");
                  }}
                  className="mt-1 text-xs text-rink hover:underline"
                >
                  Clear season filter
                </button>
              )}
            </div>
          </div>

          {/* Display */}
          <div className="p-3 border-b border-ice-100">
            <div className="text-xs font-semibold text-ice-500 uppercase tracking-wider mb-2">
              Display
            </div>
            <Toggle label="Show Labels (L)" value={showLabels} onChange={setShowLabels} />
            {!graphData?.positions && (
              <button
                type="button"
                onClick={() => canvasRef.current?.stopLayout()}
                className="mt-1.5 w-full flex items-center justify-between px-1 py-1 text-sm text-ice-500 hover:text-ice-900 transition-colors"
              >
                Stop Layout
                <span className="text-xs text-ice-300 font-mono">auto-stops</span>
              </button>
            )}
          </div>

          {/* Top Nodes */}
          {graphData && graphData.nodes.length > 0 && (() => {
            const top5 = [...graphData.nodes]
              .sort((a, b) => b.degree - a.degree)
              .slice(0, 5);
            return (
              <div className="p-3 border-b border-ice-100">
                <div className="text-xs font-semibold text-ice-500 uppercase tracking-wider mb-2">
                  Top Nodes
                </div>
                <div className="space-y-0.5">
                  {top5.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        canvasRef.current?.focusNode(String(n.id));
                        canvasRef.current?.selectNode(String(n.id));
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md hover:bg-ice-50 text-left transition-colors"
                    >
                      <span className="text-xs text-ice-700 truncate">{n.label}</span>
                      <span className="text-xs text-ice-400 shrink-0 font-mono">{n.degree}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Path-finder banner */}
          {pathFromNode && (
            <div className="p-3 border-b border-ice-100">
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
                <div className="text-xs font-semibold text-amber-700 mb-1">
                  Path finder active
                </div>
                <div className="text-xs text-amber-600 mb-2">
                  From:{" "}
                  {graphData?.nodes.find(
                    (n) => String(n.id) === pathFromNode,
                  )?.label ?? pathFromNode}
                </div>
                <div className="text-xs text-amber-500 mb-2">
                  Click "Find path" on another player to navigate.
                </div>
                <button
                  type="button"
                  onClick={() => setPathFromNode(null)}
                  className="text-xs text-amber-600 hover:text-amber-800 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Keyboard shortcuts */}
          <div className="mt-auto p-3 border-t border-ice-100">
            <p className="text-xs text-ice-400 leading-relaxed px-1">
              <kbd className="font-mono">F</kbd> fit ·{" "}
              <kbd className="font-mono">L</kbd> labels ·{" "}
              <kbd className="font-mono">+/-</kbd> zoom ·{" "}
              <kbd className="font-mono">Esc</kbd> clear
            </p>
          </div>
        </aside>

        {/* Main */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {/* Top bar */}
          <header className="h-10 bg-white/80 backdrop-blur border-b border-ice-200 flex items-center px-4 gap-3 shrink-0">
            {staticQuery.isFetching ? (
              <div className="flex items-center gap-2 text-xs text-rink">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Loading...</span>
              </div>
            ) : meta ? (
              <>
                <StatBadge label="players" value={meta.nodeCount.toLocaleString()} />
                <div className="w-px h-3 bg-ice-200" />
                {meta.totalEdges > meta.edgeCount ? (
                  <StatBadge
                    label={`of ${meta.totalEdges.toLocaleString()} connections shown`}
                    value={meta.edgeCount.toLocaleString()}
                  />
                ) : (
                  <StatBadge label="connections" value={meta.edgeCount.toLocaleString()} />
                )}
                {selectedState && (
                  <>
                    <div className="flex-1" />
                    <div className="flex items-center gap-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                      <span className="text-xs font-medium text-amber-600">
                        {selectedState.label}
                      </span>
                    </div>
                  </>
                )}
              </>
            ) : null}
          </header>

          {/* Canvas */}
          <div className="flex-1 relative overflow-hidden">
            {staticQuery.isError ? (
              <GraphError message={(staticQuery.error as Error)?.message} />
            ) : staticQuery.isPending ? (
              <GraphLoading edgeType={edgeType} />
            ) : !graphData || graphData.nodes.length === 0 ? (
              <GraphEmpty />
            ) : (
              <LargeGraphCanvas
                ref={canvasRef}
                graphData={graphData}
                selectedNode={selectedNode}
                onNodeSelect={handleNodeSelect}
                showLabels={showLabels}
                positions={graphData.positions}
                neighbors={graphData.neighbors}
              />
            )}

            <GraphControls
              onZoomIn={() => canvasRef.current?.zoomIn()}
              onZoomOut={() => canvasRef.current?.zoomOut()}
              onFit={() => canvasRef.current?.fit()}
              onHome={() => canvasRef.current?.home()}
            />
          </div>
        </div>

        {/* Inspector */}
        {selectedState && (
          <aside className="w-72 bg-white border-l border-ice-200 flex flex-col overflow-hidden shrink-0">
            <NodeInspector
              state={selectedState}
              edgeType={edgeType}
              pathFromNode={pathFromNode}
              onClose={() => {
                setSelectedNode(null);
                setSelectedState(null);
              }}
              onNavigate={(id) => navigate(`/player/${id}`)}
              onFindPath={handleFindPath}
              onFocusNeighbor={handleFocusNeighbor}
            />
          </aside>
        )}
      </div>
    </div>
  );
}
