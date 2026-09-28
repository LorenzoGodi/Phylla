import {
  Controls,
  getViewportForBounds,
  MiniMap,
  ReactFlow,
  useNodesState,
  type Edge,
  type EdgeTypes,
  type Node,
  type NodeTypes,
  type Viewport
} from '@xyflow/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { LoaderCircle, Map as MapIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { db, getOrCreatePosterLayout, seed } from '../db';
import { RANK_WATERMARK_PITCH } from '../constants';
import { buildBinaryCladogram } from '../cladogram';
import { activePlacements, buildRelations, visibleNodeIds } from '../domain';
import { calculateLayout } from '../layout';
import { useUiStore } from '../store';
import { buildAssignedTaxonTags } from '../tags';
import type { LayoutState } from '../types';
import { CladogramEdge, type CladogramEdgeData } from './CladogramEdge';
import { PhyllaNode, RankBand, type PhyllaNodeData, type RankBandData } from './PhyllaNode';

const nodeTypes: NodeTypes = {
  phylla: PhyllaNode,
  rankBand: RankBand
};

const edgeTypes: EdgeTypes = {
  cladogram: CladogramEdge
};

const MIN_ZOOM = 0.025;
const MAX_ZOOM = 2.4;
const AUTO_FIT_MAX_ZOOM = 0.85;
const AUTO_FIT_PADDING = 0.12;
const FOCUS_MAX_ZOOM = 1.35;
const FOCUS_PADDING = 0.4;

export function TreeCanvas() {
  const nodes = useLiveQuery(() => db.nodes.toArray(), []) ?? [];
  const placements = useLiveQuery(() => db.placements.toArray(), []) ?? [];
  const specimens = useLiveQuery(() => db.specimens.toArray(), []) ?? [];
  const tagThemes = useLiveQuery(() => db.tagThemes.toArray(), []) ?? [];
  const tagDefinitions = useLiveQuery(() => db.tagDefinitions.toArray(), []) ?? [];
  const tagAssignments = useLiveQuery(() => db.taxonTagAssignments.toArray(), []) ?? [];
  const nodeAppearance = useUiStore((state) => state.nodeAppearance);
  const minimapOpen = useUiStore((state) => state.minimapOpen);
  const selectedNodeId = useUiStore((state) => state.selectedNodeId);
  const rankFilter = useUiStore((state) => state.rankFilter);
  const focusNonce = useUiStore((state) => state.focusNonce);
  const selectNode = useUiStore((state) => state.selectNode);
  const setZoom = useUiStore((state) => state.setZoom);
  const setMinimapOpen = useUiStore((state) => state.setMinimapOpen);
  const [layoutState, setLayoutState] = useState<LayoutState | null>(null);
  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<Node>([]);
  const [flowEdges, setFlowEdges] = useState<Edge[]>([]);
  const [junctionCorridorCount, setJunctionCorridorCount] = useState(0);
  const [layoutPending, setLayoutPending] = useState(true);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const lastAutoFitSignature = useRef('');
  const canvasRef = useRef<HTMLElement>(null);
  const nodeGeometry = useRef<{
    positions: Record<string, { x: number; y: number }>;
    widths: Record<string, number>;
    cardWidth: number;
    cardHeight: number;
  } | null>(null);
  // The viewport is controlled: React Flow's imperative helpers are not reliable
  // here, so every framing decision flows through this state instead.
  const [viewport, setViewportState] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });

  useEffect(() => {
    void getOrCreatePosterLayout()
      .then(setLayoutState)
      .catch((error) => {
        setLayoutError(error instanceof Error ? error.message : 'Layout Poster non disponibile');
        setLayoutPending(false);
      });
  }, []);

  const specimenCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const specimen of specimens) counts.set(specimen.taxonId, (counts.get(specimen.taxonId) ?? 0) + 1);
    return counts;
  }, [specimens]);

  const assignedTagsByTaxon = useMemo(
    () => buildAssignedTaxonTags(tagThemes, tagDefinitions, tagAssignments),
    [tagAssignments, tagDefinitions, tagThemes]
  );

  const autoFitSignature = useMemo(
    () =>
      [
        'poster',
        nodeAppearance,
        rankFilter ?? '',
        [...(layoutState?.collapsedIds ?? [])].sort().join(','),
        nodes.length,
        placements.length
      ].join('|'),
    [layoutState?.collapsedIds, nodeAppearance, nodes.length, placements.length, rankFilter]
  );

  const toggleCollapse = useCallback(
    async (id: string) => {
      if (!layoutState) return;
      const next = new Set(layoutState.collapsedIds);
      next.has(id) ? next.delete(id) : next.add(id);
      const updated = { ...layoutState, collapsedIds: [...next], updatedAt: new Date().toISOString() };
      setLayoutState(updated);
      await db.layoutStates.put(updated);
    },
    [layoutState]
  );

  useEffect(() => {
    if (!nodes.length || !layoutState) return;
    let cancelled = false;
    setLayoutPending(true);
    setLayoutError(null);
    const visible = visibleNodeIds({
      nodes,
      placements,
      collapsedIds: layoutState.collapsedIds,
      rankFilter
    });
    const visibleNodes = nodes.filter((node) => visible.has(node.id));
    const allActivePlacements = activePlacements(placements);
    const visiblePlacements = allActivePlacements.filter(
      (placement) => visible.has(placement.childId) && visible.has(placement.parentId)
    );
    const { children } = buildRelations(visiblePlacements);
    const visual = buildBinaryCladogram(visibleNodes, visiblePlacements, { allActivePlacements });

    void calculateLayout({
      appearance: nodeAppearance,
      nodes: visual.nodes,
      placements: visual.placements,
      ranks: seed.ranks
    })
      .then(({ positions, nodeWidths, rankBands, junctionCorridors, metrics }) => {
        if (cancelled) return;
        const rankMap = new Map(seed.ranks.map((rank) => [rank.key, rank]));
        const contentNodes: Node<PhyllaNodeData>[] = visual.nodes.map((node) => ({
          id: node.id,
          type: 'phylla',
          position: positions[node.id] ?? { x: 0, y: 0 },
          draggable: false,
          selectable: node.kind !== 'branch',
          focusable: node.kind !== 'branch',
          style:
            node.kind === 'branch'
              ? undefined
              : {
                  width: nodeWidths[node.id] ?? metrics.cardWidth,
                  height: metrics.cardHeight
                },
          data: {
            node,
            rank: node.rank ? (rankMap.get(node.rank) ?? null) : null,
            appearance: nodeAppearance,
            cardWidth: nodeWidths[node.id] ?? metrics.cardWidth,
            specimenCount: specimenCounts.get(node.id) ?? 0,
            tags: assignedTagsByTaxon.get(node.id) ?? [],
            collapsed: layoutState.collapsedIds.includes(node.id),
            hasChildren: (children.get(node.id)?.length ?? 0) > 0,
            onToggleCollapse: toggleCollapse
          }
        }));

        const bandNodes: Node<RankBandData>[] = [];
        if (visibleNodes.length) {
          const positionValues = Object.values(positions);
          const minY = Math.min(...positionValues.map((position) => position.y), 0) - 120;
          const maxY = Math.max(...positionValues.map((position) => position.y), 800) + metrics.cardHeight + 120;
          const bandHeight = maxY - minY;
          for (const band of rankBands) {
            bandNodes.push({
              id: `band-${band.key}`,
              type: 'rankBand',
              position: { x: band.x, y: minY },
              draggable: false,
              selectable: false,
              focusable: false,
              zIndex: -10,
              style: { width: band.width, height: bandHeight },
              data: {
                label: band.label,
                color: band.color,
                chip: band.chip,
                watermarkCount: Math.ceil(bandHeight / RANK_WATERMARK_PITCH)
              }
            });
          }
        }
        setFlowNodes([...bandNodes, ...contentNodes]);
        const visualNodeById = new Map(visual.nodes.map((node) => [node.id, node]));
        setFlowEdges(
          visual.placements.map((placement): Edge<CladogramEdgeData> => ({
            id: placement.id,
            source: placement.parentId,
            target: placement.childId,
            type: 'cladogram',
            data: {
              fromJunction: visualNodeById.get(placement.parentId)?.kind === 'branch',
              branchCompleteness: placement.visualBranchCompleteness,
              unresolved: placement.visualResolutionStatus === 'unresolved',
              sourceLabel: placement.resolutionSource
                ? `Risoluzione ${placement.resolutionSource.provider} ${placement.resolutionSource.datasetVersion}`
                : undefined
            },
            style: {
              stroke: placement.status === 'local_override' ? 'var(--canvas-edge-override)' : 'var(--canvas-edge)',
              strokeWidth: placement.status === 'local_override' ? 2.2 : 1.55,
              strokeDasharray: placement.visualBranchCompleteness === 'partial' ? '5 4' : undefined,
              strokeLinecap: 'square',
              strokeLinejoin: 'miter',
              vectorEffect: 'non-scaling-stroke'
            },
            animated: false
          }))
        );
        setLayoutPending(false);
        setJunctionCorridorCount(junctionCorridors.length);
        nodeGeometry.current = {
          positions,
          widths: nodeWidths,
          cardWidth: metrics.cardWidth,
          cardHeight: metrics.cardHeight
        };
        if (lastAutoFitSignature.current !== autoFitSignature && canvasRef.current) {
          lastAutoFitSignature.current = autoFitSignature;
          // The worker already hands us exact positions and widths, so frame the
          // poster from those instead of React Flow's own node measurements.
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (const node of visual.nodes) {
            const position = positions[node.id];
            if (!position) continue;
            minX = Math.min(minX, position.x);
            minY = Math.min(minY, position.y);
            maxX = Math.max(maxX, position.x + (nodeWidths[node.id] ?? metrics.cardWidth));
            maxY = Math.max(maxY, position.y + metrics.cardHeight);
          }
          if (Number.isFinite(minX)) {
            const { clientWidth, clientHeight } = canvasRef.current;
            setViewportState(
              getViewportForBounds(
                { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
                clientWidth,
                clientHeight,
                MIN_ZOOM,
                AUTO_FIT_MAX_ZOOM,
                AUTO_FIT_PADDING
              )
            );
          }
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setLayoutError(error instanceof Error ? error.message : 'Layout non disponibile');
        setLayoutPending(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    assignedTagsByTaxon,
    autoFitSignature,
    layoutState,
    nodeAppearance,
    nodes,
    placements,
    rankFilter,
    setFlowEdges,
    setFlowNodes,
    specimenCounts,
    toggleCollapse
  ]);

  useEffect(() => {
    if (!selectedNodeId || !focusNonce) return;
    const timer = window.setTimeout(() => {
      const geometry = nodeGeometry.current;
      const position = geometry?.positions[selectedNodeId];
      if (!geometry || !position || !canvasRef.current) return;
      const { clientWidth, clientHeight } = canvasRef.current;
      setViewportState(
        getViewportForBounds(
          {
            x: position.x,
            y: position.y,
            width: geometry.widths[selectedNodeId] ?? geometry.cardWidth,
            height: geometry.cardHeight
          },
          clientWidth,
          clientHeight,
          MIN_ZOOM,
          FOCUS_MAX_ZOOM,
          FOCUS_PADDING
        )
      );
    }, 120);
    return () => window.clearTimeout(timer);
  }, [focusNonce, selectedNodeId]);

  const saveViewport = useCallback(
    async (next: Viewport) => {
      if (!layoutState) return;
      setZoom(next.zoom);
      const updated = { ...layoutState, viewport: next, updatedAt: new Date().toISOString() };
      await db.layoutStates.put(updated);
    },
    [layoutState, setZoom]
  );

  return (
    <section
      ref={canvasRef}
      className={`tree-canvas tree-canvas--poster tree-canvas--${nodeAppearance}`}
      aria-label="Albero filogenetico"
      data-junction-corridors={junctionCorridorCount}
    >
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_event, node) => {
          if (node.id.startsWith('band-')) return;
          const scientificNode = (node.data as PhyllaNodeData).node;
          if (scientificNode.kind !== 'branch') selectNode(node.id);
        }}
        onPaneClick={() => selectNode(null)}
        viewport={viewport}
        onViewportChange={setViewportState}
        onMove={(_event, next) => setZoom(next.zoom)}
        onMoveEnd={(_event, next) => void saveViewport(next)}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        zoomOnScroll={false}
        panOnScroll
        panOnScrollSpeed={1}
        preventScrolling
        nodesConnectable={false}
        deleteKeyCode={null}
        elevateNodesOnSelect
        onlyRenderVisibleElements
        proOptions={{ hideAttribution: true }}
      >
        <Controls showInteractive={false} position="bottom-right" />
        {minimapOpen && (
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            ariaLabel="Mappa dell’albero"
            nodeClassName={(node) =>
              node.type === 'rankBand' || (node.data as Partial<PhyllaNodeData>)?.node?.kind === 'branch'
                ? 'minimap-node--hidden'
                : 'minimap-node--taxon'
            }
            nodeColor="#8aa093"
          />
        )}
      </ReactFlow>
      <div className="canvas-toolbar">
        <button
          className={`button button--secondary ${minimapOpen ? 'is-active' : ''}`}
          type="button"
          aria-pressed={minimapOpen}
          onClick={() => setMinimapOpen(!minimapOpen)}
        >
          <MapIcon size={14} /> Mappa
        </button>
      </div>
      {flowEdges.some(
        (edge) => (edge.data as Partial<CladogramEdgeData> | undefined)?.branchCompleteness === 'partial'
      ) && (
        <div className="cladogram-legend" aria-label="Legenda del cladogramma">
          <span aria-hidden="true" />
          Ramo parziale · sono mostrati solo alcuni figli
        </div>
      )}
      {layoutPending && (
        <div className="canvas-state">
          <LoaderCircle className="spin" /> Calcolo del layout…
        </div>
      )}
      {layoutError && <div className="canvas-state canvas-state--error">{layoutError}</div>}
    </section>
  );
}
