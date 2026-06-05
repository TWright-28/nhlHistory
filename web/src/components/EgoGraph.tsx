/**
 * Interactive ego graph: the center player + their top N neighbors,
 * laid out with a force-directed (cose) algorithm. Headshots fill nodes.
 * Labels are hidden by default and appear on hover. A bottom info panel
 * shows details for the hovered player without cluttering the graph.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import cytoscape from "cytoscape";
import type { Core, ElementDefinition } from "cytoscape";
import { useNavigate } from "react-router-dom";
import type { PlayerEdge, PlayerLite } from "../lib/types";
import { connectionUnit } from "../lib/edgeLabels";

interface Props {
  center: PlayerLite;
  edges: PlayerEdge[];
  edgeType: string;
}

interface HoverInfo {
  name: string;
  playerPosition: string | null;
  gamesCount: number | null;
  isCenter: boolean;
}

export function EgoGraph({ center, edges, edgeType }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const navigate = useNavigate();
  const [hovered, setHovered] = useState<HoverInfo | null>(null);

  const elements = useMemo<ElementDefinition[]>(() => {
    const els: ElementDefinition[] = [];

    // Use playerPosition (not position) - "position" is reserved by Cytoscape
    // for fixed coordinate objects.
    els.push({
      data: {
        id: String(center.id),
        label: `${center.firstName} ${center.lastName}`,
        image: center.headshotUrl ?? "",
        weight: 100,
        isCenter: true,
        playerPosition: center.position,
        gamesCount: null,
        size: 110,
      },
    });

    const maxCount = edges[0]?.counts.total ?? 1;
    for (const e of edges) {
      const normG = e.counts.total / maxCount;
      // Larger size for stronger connections - visually anchors important neighbors.
      const size = Math.round(28 + Math.sqrt(normG) * 32);
      els.push({
        data: {
          id: String(e.partner.id),
          label: `${e.partner.firstName} ${e.partner.lastName}`,
          image: e.partner.headshotUrl ?? "",
          weight: e.counts.total,
          isCenter: false,
          playerPosition: e.partner.position,
          gamesCount: e.counts.total,
          size,
        },
      });
      els.push({
        data: {
          id: `${center.id}-${e.partner.id}`,
          source: String(center.id),
          target: String(e.partner.id),
          width: 2 + Math.round(normG * 6),
          normGames: normG,
        },
      });
    }
    return els;
  }, [center, edges]);

  useEffect(() => {
    if (!containerRef.current) return;
    let destroyed = false;

    async function init() {
      // Pre-load all headshot images so Cytoscape renders them immediately
      // instead of showing gray circles while images trickle in.
      const urls = elements
        .filter((el) => el.data && !("source" in el.data) && el.data.image)
        .map((el) => el.data.image as string)
        .filter(Boolean);
      await Promise.race([
        Promise.allSettled(
          urls.map(
            (url) =>
              new Promise<void>((resolve) => {
                const img = new Image();
                img.onload = () => resolve();
                img.onerror = () => resolve();
                img.src = url;
              }),
          ),
        ),
        new Promise<void>((r) => setTimeout(r, 3000)),
      ]);
      if (destroyed || !containerRef.current) return;

      const cy = cytoscape({
        container: containerRef.current,
        elements,
        style: [
          {
            selector: "node",
            style: {
              "background-color": "#dbe3ed",
              "background-image": "data(image)",
              "background-fit": "cover",
              "background-clip": "node",
              "border-color": "#c4cfdc",
              "border-width": 2,
              label: "",
              width: "data(size)",
              height: "data(size)",
            },
          },
          {
            selector: "node[?isCenter]",
            style: {
              "border-color": "#c8102e",
              "border-width": 4,
            },
          },
          {
            selector: "node.hovered",
            style: {
              label: "data(label)",
              "font-size": 11,
              "font-weight": 600,
              color: "#1b2535",
              "text-valign": "bottom",
              "text-margin-y": 6,
              "text-background-color": "#ffffff",
              "text-background-opacity": 0.92,
              "text-background-padding": "3px",
              "text-background-shape": "roundrectangle",
              "border-color": "#0a2540",
              "border-width": 3,
            },
          },
          {
            selector: "node[?isCenter].hovered",
            style: {
              "border-color": "#c8102e",
              "border-width": 5,
            },
          },
          {
            selector: "edge",
            style: {
              "line-color": "#b0c0d4",
              "curve-style": "bezier",
              width: "data(width)",
              opacity: 0.45,
              label: "",
            },
          },
          {
            selector: "edge.hovered-adj",
            style: {
              "line-color": "#0a2540",
              opacity: 0.8,
            },
          },
        ],
        layout: {
          name: "cose",
          animate: edges.length < 60,
          animationDuration: 300,
          // randomize:true so nodes scatter from center before converging;
          // randomize:false with no preset positions piles everything at (0,0).
          randomize: true,
          fit: true,
          padding: 60,
          nodeRepulsion: 40000,
          // Stronger connections pull closer: top pair ~90px, weakest ~220px.
          // Min 90 keeps neighbors clear of the 110px center node (radius 55).
          idealEdgeLength: ((edge: cytoscape.EdgeSingular) =>
            Math.max(90, 220 * (1 - 0.65 * Math.sqrt((edge.data("normGames") as number) || 0)))
          ) as unknown as number,
          edgeElasticity: 65,
          numIter: 500,
          coolingFactor: 0.99,
          minTemp: 1.0,
          componentSpacing: 40,
        },
        wheelSensitivity: 0.2,
        minZoom: 0.3,
        maxZoom: 2.5,
      });

      cy.on("mouseover", "node", (evt) => {
        const node = evt.target;
        node.addClass("hovered");
        node.connectedEdges().addClass("hovered-adj");
        const d = node.data();
        setHovered({
          name: d.label as string,
          playerPosition: (d.playerPosition as string | null) ?? null,
          gamesCount: d.gamesCount as number | null,
          isCenter: d.isCenter as boolean,
        });
      });

      cy.on("mouseout", "node", (evt) => {
        const node = evt.target;
        node.removeClass("hovered");
        node.connectedEdges().removeClass("hovered-adj");
        setHovered(null);
      });

      cy.on("tap", "node", (evt) => {
        const id = evt.target.id();
        if (id !== String(center.id)) {
          navigate(`/player/${id}`);
        }
      });

      cyRef.current = cy;
    }

    void init();

    return () => {
      destroyed = true;
      cyRef.current?.destroy();
      cyRef.current = null;
    };
  }, [elements, center.id, navigate]);

  return (
    <div>
      <div
        ref={containerRef}
        className="w-full bg-transparent rounded-lg"
        style={{ height: "min(80vh, 720px)" }}
      />
      <div className="px-4 py-2.5 border-t border-ice-100 min-h-[2.75rem] flex items-center bg-white/80 backdrop-blur-sm rounded-b-lg">
        {hovered ? (
          <div className="flex items-center gap-2.5 text-sm">
            <span className="font-semibold text-ice-900">{hovered.name}</span>
            {hovered.playerPosition && (
              <span className="chip">{hovered.playerPosition}</span>
            )}
            {hovered.gamesCount !== null && (
              <span className="text-ice-500">{hovered.gamesCount} {connectionUnit(edgeType)}</span>
            )}
            {hovered.isCenter && (
              <span className="chip chip-active">viewing</span>
            )}
            {!hovered.isCenter && (
              <span className="text-xs text-ice-400 ml-auto">click to open profile →</span>
            )}
          </div>
        ) : (
          <span className="text-xs text-ice-500">
            Hover a player for details · click a neighbor to navigate · scroll to zoom
          </span>
        )}
      </div>
    </div>
  );
}
