/**
 * Landing-page hero: a live preview of the real teammate network.
 *
 * Reuses the WebGL LargeGraphCanvas with pre-computed FA2 positions, so the
 * dense core of the league (the most-connected ~1,200 players) renders
 * instantly. Hover highlights a player's neighbours; clicking opens their
 * profile. A CTA points to the full explorer.
 */
import { useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { getStaticGraph } from "../lib/api";
import { buildGraphData } from "../lib/graphData";
import {
  LargeGraphCanvas,
  LargeGraphCanvasHandle,
} from "./graph/LargeGraphCanvas";

// Only the strongest teammate bonds - keeps the hero dense but legible.
const HERO_MIN_WEIGHT = 60;

export function HeroNetwork() {
  const navigate = useNavigate();
  const canvasRef = useRef<LargeGraphCanvasHandle>(null);

  const graphQuery = useQuery({
    queryKey: ["graph-static", "teammate"],
    queryFn: () => getStaticGraph("teammate"),
    staleTime: Infinity,
  });

  const graphData = useMemo(() => {
    if (!graphQuery.data) return null;
    return buildGraphData(graphQuery.data, { minWeight: HERO_MIN_WEIGHT });
  }, [graphQuery.data]);

  return (
    <div className="relative w-full h-full bg-ice-50">
      {graphData && graphData.nodes.length > 0 ? (
        <LargeGraphCanvas
          ref={canvasRef}
          graphData={graphData}
          selectedNode={null}
          showLabels={false}
          positions={graphData.positions}
          onNodeSelect={(id) => {
            if (id) navigate(`/player/${id}`);
          }}
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
          {graphQuery.isError ? (
            <span className="text-sm text-ice-500">Network preview unavailable</span>
          ) : (
            <>
              <Loader2 className="w-7 h-7 text-rink animate-spin" />
              <span className="text-sm text-ice-500">Building the network...</span>
            </>
          )}
        </div>
      )}

      {/* Stat - bare text, top-left */}
      {graphData && (
        <div className="absolute top-4 left-5 text-xs font-medium text-ice-400 pointer-events-none">
          {graphData.meta.nodeCount.toLocaleString()} players ·{" "}
          {graphData.meta.edgeCount.toLocaleString()} connections
        </div>
      )}

      {/* Hint - bare text, bottom-center */}
      <div className="absolute bottom-4 left-0 right-0 text-center text-xs text-ice-400 pointer-events-none">
        Click any player to open their profile · scroll to zoom
      </div>
    </div>
  );
}
