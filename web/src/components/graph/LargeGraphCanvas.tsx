/**
 * WebGL graph canvas powered by Sigma.js + Graphology.
 *
 * Exposes an imperative handle so the parent can control the camera and
 * trigger node selection programmatically (e.g. from the search box).
 *
 * Layout: nodes are placed in a circle initially, then ForceAtlas2 runs in
 * requestAnimationFrame batches so the graph converges smoothly without
 * blocking the UI. For graphs larger than 2000 nodes FA2 is skipped.
 */
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import Sigma from "sigma";
import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";
import { NodeImageProgram } from "@sigma/node-image";
import type { GraphResponse, SelectedNodeState } from "../../lib/graphTypes";

// colours (light canvas theme)
const C_NODE      = "#2563eb"; // blue-600  - default (darker for contrast on white)
const C_SELECTED  = "#d97706"; // amber-600 - selected node
const C_HOVERED   = "#1e40af"; // blue-800  - hovered node
const C_NEIGHBOR  = "#3b82f6"; // blue-500  - neighbors of selected/hovered
const C_DIMMED    = "#cbd5e1"; // slate-300 - dimmed on white background
const C_EDGE      = "#94a3b8"; // slate-400 - light grey edges on white
const C_EDGE_HL   = "#2563eb"; // blue-600  - highlighted edge

// public handle
export interface LargeGraphCanvasHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  home: () => void;
  focusNode: (nodeId: string) => void;
  selectNode: (nodeId: string) => void;
  stopLayout: () => void;
}

// props
/** Looks up a node's complete neighbour list (built lazily by buildGraphData). */
export type NeighborFn = (id: number) => Array<{ partner: number; weight: number }>;

interface Props {
  graphData: GraphResponse;
  selectedNode: string | null;
  onNodeSelect: (id: string | null, state: SelectedNodeState | null) => void;
  showLabels: boolean;
  // Pre-computed FA2 positions from the build-static script.
  // When present, nodes are placed directly at these coords and FA2 is skipped.
  positions?: Record<number, { x: number; y: number }>;
  // Full per-node neighbour lookup. When present, the wide view renders only the
  // edges in `graphData`, but focusing a node reveals ALL of its connections.
  neighbors?: NeighborFn;
}

/** Neighbour set for highlighting - full lookup if available, else in-graph. */
function neighborsOf(graph: Graph, nodeId: string, neighbors?: NeighborFn): Set<string> {
  if (neighbors) return new Set(neighbors(Number(nodeId)).map((n) => String(n.partner)));
  return new Set(graph.neighbors(nodeId));
}

/** Add temporary edges so a focused node shows ALL its connections, even ones
 *  below the wide-view render budget. */
function revealEdges(graph: Graph, nodeId: string, neighbors: NeighborFn, into: string[]): void {
  for (const { partner, weight } of neighbors(Number(nodeId))) {
    const t = String(partner);
    if (!graph.hasNode(t) || graph.hasEdge(nodeId, t) || graph.hasEdge(t, nodeId)) continue;
    into.push(graph.addEdge(nodeId, t, { size: 1, color: C_EDGE, weight, temp: true }));
  }
}

function clearTempEdges(graph: Graph, keys: string[]): void {
  for (const k of keys) if (graph.hasEdge(k)) graph.dropEdge(k);
  keys.length = 0;
}

function buildSelectedState(graph: Graph, nodeId: string, neighbors?: NeighborFn): SelectedNodeState {
  const attrs = graph.getNodeAttributes(nodeId);
  const list = neighbors
    ? neighbors(Number(nodeId)).map((n) => ({
        id: String(n.partner),
        label: graph.hasNode(String(n.partner))
          ? (graph.getNodeAttribute(String(n.partner), "label") as string)
          : String(n.partner),
        weight: n.weight,
      }))
    : graph.neighbors(nodeId).map((n) => {
        const edgeKey = graph.edge(nodeId, n) ?? graph.edge(n, nodeId);
        const weight = edgeKey ? (graph.getEdgeAttribute(edgeKey, "weight") as number) : 0;
        return { id: n, label: graph.getNodeAttribute(n, "label") as string, weight };
      });
  list.sort((a, b) => b.weight - a.weight);
  return {
    id: nodeId,
    label: attrs["label"] as string,
    position: attrs["position"] as string | null,
    degree: attrs["degree"] as number,
    topNeighbors: list.slice(0, 15),
  };
}

export const LargeGraphCanvas = forwardRef<LargeGraphCanvasHandle, Props>(
  function LargeGraphCanvas(
    { graphData, selectedNode, onNodeSelect, showLabels, positions, neighbors },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const sigmaRef = useRef<Sigma | null>(null);
    const graphRef = useRef<Graph | null>(null);
    const layoutRunningRef = useRef(false);

    // Mutable refs so reducers always see the latest value without
    // the useEffect that builds Sigma needing them as deps.
    const selectedRef = useRef<string | null>(selectedNode);
    const hoveredRef = useRef<string | null>(null);
    const neighborSetRef = useRef<Set<string>>(new Set());
    const tempEdgesRef = useRef<string[]>([]);
    const neighborsRef = useRef<NeighborFn | undefined>(neighbors);
    useEffect(() => { neighborsRef.current = neighbors; }, [neighbors]);
    const onNodeSelectRef = useRef(onNodeSelect);
    useEffect(() => { onNodeSelectRef.current = onNodeSelect; }, [onNodeSelect]);

    // Centralised selection: clears any revealed edges, then (for a real node)
    // reveals that node's full connections and highlights its neighbours.
    const applySelection = (node: string | null) => {
      const g = graphRef.current;
      if (!g) return;
      clearTempEdges(g, tempEdgesRef.current);
      selectedRef.current = node;
      if (node && g.hasNode(node)) {
        if (neighborsRef.current) revealEdges(g, node, neighborsRef.current, tempEdgesRef.current);
        neighborSetRef.current = neighborsOf(g, node, neighborsRef.current);
      } else {
        neighborSetRef.current = new Set();
      }
    };

    // Imperative handle
    useImperativeHandle(ref, () => ({
      zoomIn() {
        const cam = sigmaRef.current?.getCamera();
        if (!cam) return;
        void cam.animate({ ratio: cam.getState().ratio / 1.5 }, { duration: 200 });
      },
      zoomOut() {
        const cam = sigmaRef.current?.getCamera();
        if (!cam) return;
        void cam.animate({ ratio: cam.getState().ratio * 1.5 }, { duration: 200 });
      },
      fit() {
        void sigmaRef.current?.getCamera().animate(
          { x: 0.5, y: 0.5, ratio: 1 },
          { duration: 300 },
        );
      },
      home() {
        void sigmaRef.current?.getCamera().animate(
          { x: 0.5, y: 0.5, ratio: 1, angle: 0 },
          { duration: 300 },
        );
      },
      focusNode(nodeId: string) {
        const s = sigmaRef.current;
        const g = graphRef.current;
        if (!g || !s || !g.hasNode(nodeId)) return;
        const displayData = s.getNodeDisplayData(nodeId);
        if (!displayData) return;
        void s.getCamera().animate(
          { x: displayData.x, y: displayData.y, ratio: 0.05 },
          { duration: 400 },
        );
      },
      selectNode(nodeId: string) {
        const g = graphRef.current;
        const s = sigmaRef.current;
        if (!g || !s || !g.hasNode(nodeId)) return;
        applySelection(nodeId);
        s.refresh();
        onNodeSelectRef.current(nodeId, buildSelectedState(g, nodeId, neighborsRef.current));
      },
      stopLayout() {
        layoutRunningRef.current = false;
      },
    }));

    // Build graph + mount Sigma
    useEffect(() => {
      if (!containerRef.current || graphData.nodes.length === 0) return;
      let destroyed = false;

      const graph = new Graph({ type: "undirected", multi: false });
      tempEdgesRef.current = []; // fresh graph - drop any stale revealed-edge keys
      const nodeCount = graphData.nodes.length;
      const maxDeg = Math.max(...graphData.nodes.map((n) => n.degree), 1);

      // Degree-based radial layout: high-degree nodes near center, low-degree at edge.
      // This gives FA2 a semantically meaningful starting point and converges faster.
      const sortedByDegree = [...graphData.nodes].sort((a, b) => b.degree - a.degree);
      const rankOf = new Map(sortedByDegree.map((n, i) => [n.id, i]));

      // Use pre-computed positions when available (from build-static FA2 run);
      // otherwise fall back to degree-based radial placement.
      const hasPositions = positions && Object.keys(positions).length > 0;

      graphData.nodes.forEach((node, i) => {
        const prePos = hasPositions ? positions[node.id] : undefined;
        let x: number, y: number;
        if (prePos) {
          x = prePos.x;
          y = prePos.y;
        } else {
          const angle = (2 * Math.PI * i) / nodeCount;
          const rank = rankOf.get(node.id) ?? i;
          const maxR = 1 + Math.sqrt(nodeCount) * 0.3;
          const radius = maxR * 0.1 + maxR * 0.9 * (rank / Math.max(nodeCount - 1, 1));
          x = Math.cos(angle) * radius;
          y = Math.sin(angle) * radius;
        }
        const size = 3 + Math.sqrt(node.degree / maxDeg) * 10;
        graph.addNode(String(node.id), {
          label: node.label,
          x,
          y,
          size,
          color: C_NODE,
          image: node.headshotUrl ?? "",
          position: node.position,
          degree: node.degree,
        });
      });

      const maxWeight = Math.max(...graphData.edges.map((e) => e.weight), 1);
      for (const edge of graphData.edges) {
        const src = String(edge.source);
        const tgt = String(edge.target);
        if (!graph.hasNode(src) || !graph.hasNode(tgt)) continue;
        if (graph.hasEdge(src, tgt)) continue; // defensive guard against directed-type duplicates
        graph.addEdge(src, tgt, {
          size: 0.5 + Math.sqrt(edge.weight / maxWeight) * 1.5,
          color: C_EDGE,
          weight: edge.weight,
        });
      }

      graphRef.current = graph;

      const sigma = new Sigma(graph, containerRef.current, {
        nodeProgramClasses: { image: NodeImageProgram },
        defaultNodeType: "image",
        renderLabels: showLabels,
        labelRenderedSizeThreshold: 8,
        labelFont: "Inter, system-ui, sans-serif",
        labelSize: 12,
        defaultNodeColor: C_NODE,
        defaultEdgeColor: C_EDGE,
        // Clamp zoom: stop users from shrinking the graph into a speck (ratio
        // up = zoomed out) while still allowing a deep zoom-in.
        minCameraRatio: 0.05,
        maxCameraRatio: 1.2,
        nodeReducer: (node: string, data: Record<string, unknown>) => {
          const sel = selectedRef.current;
          const hov = hoveredRef.current;
          const nbrs = neighborSetRef.current;

          if (node === sel) {
            return { ...data, color: C_SELECTED, highlighted: true, size: (data["size"] as number) * 1.6 };
          }
          if (node === hov) {
            return { ...data, color: C_HOVERED, highlighted: true };
          }
          if (sel) {
            return nbrs.has(node)
              ? { ...data, color: C_NEIGHBOR }
              : { ...data, color: C_DIMMED, label: null };
          }
          if (hov) {
            return nbrs.has(node)
              ? { ...data, color: C_NEIGHBOR }
              : { ...data, color: C_DIMMED };
          }
          return data;
        },
        edgeReducer: (edge: string, data: Record<string, unknown>) => {
          const sel = selectedRef.current;
          const hov = hoveredRef.current;
          const [src, tgt] = graph.extremities(edge);
          if (sel) {
            if (src === sel || tgt === sel) return { ...data, color: C_EDGE_HL, size: (data["size"] as number) * 2 };
            return { ...data, hidden: true };
          }
          if (hov) {
            if (src === hov || tgt === hov) return { ...data, color: C_EDGE_HL };
            return { ...data, hidden: true };
          }
          return data;
        },
      });

      // Event handlers
      sigma.on("enterNode", ({ node }: { node: string }) => {
        hoveredRef.current = node;
        // Hover highlights neighbours from the full adjacency, but doesn't draw
        // hidden edges (that happens on click) - keeps hovering cheap.
        neighborSetRef.current = neighborsOf(graph, node, neighborsRef.current);
        sigma.refresh();
      });
      sigma.on("leaveNode", () => {
        hoveredRef.current = null;
        neighborSetRef.current = new Set();
        sigma.refresh();
      });
      sigma.on("clickNode", ({ node }: { node: string }) => {
        if (node === selectedRef.current) {
          applySelection(null);
          onNodeSelectRef.current(null, null);
        } else {
          applySelection(node);
          onNodeSelectRef.current(node, buildSelectedState(graph, node, neighborsRef.current));
        }
        sigma.refresh();
      });
      sigma.on("clickStage", () => {
        if (selectedRef.current) {
          applySelection(null);
          onNodeSelectRef.current(null, null);
          sigma.refresh();
        }
      });
      sigma.on("doubleClickNode", ({ node }: { node: string }) => {
        const displayData = sigma.getNodeDisplayData(node);
        if (!displayData) return;
        void sigma.getCamera().animate(
          { x: displayData.x, y: displayData.y, ratio: 0.05 },
          { duration: 400 },
        );
      });

      sigmaRef.current = sigma;

      // ForceAtlas2 progressive layout
      // Skip FA2 when pre-computed positions were supplied - nodes are already placed.
      if (!hasPositions && graph.order <= 6000) {
        const settings = {
          // LinLog mode: logarithmic attraction so densely-connected hubs
          // don't collapse the whole graph inward.
          linLogMode: true,
          // Distribute attraction by degree - high-degree players aren't
          // yanked to center by their many edges.
          outboundAttractionDistribution: true,
          // Very high repulsion - the primary knob for "spread".
          scalingRatio: 500,
          // Near-zero gravity so peripheral nodes can drift far out.
          gravity: 0.05,
          strongGravityMode: false,
          barnesHutOptimize: nodeCount > 100,
          barnesHutTheta: 0.5,
          slowDown: Math.max(10, 1 + Math.log(nodeCount)),
        };
        let iters = 0;
        const TOTAL = nodeCount <= 200  ? 500
                    : nodeCount <= 500  ? 300
                    : nodeCount <= 1000 ? 200
                    : nodeCount <= 2000 ? 150
                    : nodeCount <= 4000 ? 200
                    : 150;
        // Larger batches for big graphs = fewer full WebGL redraws per run.
        const BATCH = nodeCount > 1000 ? 50 : 20;

        layoutRunningRef.current = true;
        const runBatch = () => {
          if (destroyed || !sigmaRef.current || !layoutRunningRef.current) return;
          forceAtlas2.assign(graph, { iterations: BATCH, settings });
          iters += BATCH;
          sigmaRef.current.refresh();
          if (iters < TOTAL) requestAnimationFrame(runBatch);
          else layoutRunningRef.current = false;
        };
        requestAnimationFrame(runBatch);
      }

      return () => {
        destroyed = true;
        sigmaRef.current?.kill();
        sigmaRef.current = null;
        graphRef.current = null;
      };
    }, [graphData]); // eslint-disable-line react-hooks/exhaustive-deps

    // Sync external selection → sigma
    useEffect(() => {
      applySelection(selectedNode);
      sigmaRef.current?.refresh();
    }, [selectedNode]); // eslint-disable-line react-hooks/exhaustive-deps

    // Sync label toggle
    useEffect(() => {
      if (sigmaRef.current) {
        sigmaRef.current.setSetting("renderLabels", showLabels);
      }
    }, [showLabels]);

    return (
      <div
        ref={containerRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        style={{ background: "#f8fafc" }} // slate-50
      />
    );
  },
);
