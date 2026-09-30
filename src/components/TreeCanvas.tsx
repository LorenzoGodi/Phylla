import {
  MiniMap,
  MiniMapNode,
  ReactFlow,
  useNodesState,
  type Edge,
  type EdgeTypes,
  type MiniMapNodeProps,
  type Node,
  type NodeMouseHandler,
  type NodeTypes,
  type OnMoveStart,
  type Viewport
} from '@xyflow/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CircleAlert, LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildBinaryCladogram, cladogramAnchorBox, CladogramLayoutError, describeLayoutIssue } from '../cladogram';
import { RANK_WATERMARK_PITCH } from '../constants';
import { db, getOrCreatePosterLayout, seed } from '../db';
import { isEditingTarget, isModalOpen } from '../dom';
import { activePlacements, buildRelations, visibleNodeIds } from '../domain';
import { cladogramAnchors } from '../edgePath';
import { calculateLayout } from '../layout';
import {
  CONTENT_NODE_Z_INDEX,
  edgeClass,
  edgeZIndex,
  nodeLineageClass,
  RANK_BAND_Z_INDEX,
  traceLineage,
  type VisualParent
} from '../lineage';
import { prefersReducedMotion } from '../motion';
import { useUiStore, type ActiveOverlay } from '../store';
import { buildAssignedTaxonTags } from '../tags';
import type { LayoutState } from '../types';
import {
  anchorWorldPoint,
  boundsOf,
  easeInOutCubic,
  fitBounds,
  viewportPath,
  zoomAround,
  type NodeGeometry,
  type Rect
} from '../viewport';
import { CanvasControls } from './CanvasControls';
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
// Below this zoom card text is unreadable, so cards render as rank-coloured tiles.
const LOD_NEAR_ZOOM = 0.34;
const FOCUS_PADDING = 0.4;
const ZOOM_STEP = 1.4;
// Screen space covered by floating chrome, kept clear when framing content.
const SIDEBAR_INSET = 316;
const INSPECTOR_INSET = 364;
const BOTTOM_INSET = 56;
const FLY_MS = 680;
const FIT_MS = 520;
const ZOOM_MS = 240;
// Must match the card transform transition used while morphing in canvas.css.
const MORPH_MS = 420;

type CanvasMotion = 'entering' | 'fading' | 'morphing' | null;

const MINIMAP_HIDDEN_CLASS = 'minimap-node--hidden';

function minimapNodeClass(node: Node) {
  return node.type === 'rankBand' || (node.data as Partial<PhyllaNodeData>)?.node?.kind === 'branch'
    ? MINIMAP_HIDDEN_CLASS
    : 'minimap-node--taxon';
}

/** Rank bands and junctions are scaffolding: the minimap draws the cards only. */
function MinimapCard(props: MiniMapNodeProps) {
  return props.className === MINIMAP_HIDDEN_CLASS ? null : <MiniMapNode {...props} />;
}

/** Part of the canvas not hidden behind the open drawer or inspector. */
function safeArea(width: number, height: number, overlay: ActiveOverlay): Rect {
  const left = overlay === 'search' ? SIDEBAR_INSET : 0;
  const right = overlay === 'inspector' ? INSPECTOR_INSET : 0;
  return { x: left, y: 0, width: Math.max(0, width - left - right), height: Math.max(0, height - BOTTOM_INSET) };
}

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
  const requestFocus = useUiStore((state) => state.requestFocus);
  const setMinimapOpen = useUiStore((state) => state.setMinimapOpen);
  const setRankFilter = useUiStore((state) => state.setRankFilter);
  const [layoutState, setLayoutState] = useState<LayoutState | null>(null);
  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<Node>([]);
  const [flowEdges, setFlowEdges] = useState<Edge[]>([]);
  const [junctionCorridorCount, setJunctionCorridorCount] = useState(0);
  const [layoutPending, setLayoutPending] = useState(true);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  // The viewport is controlled so that every framing decision (fits, flights,
  // anchored morphs) is computed from the worker's geometry, not from React
  // Flow's own measurements, which lag behind a fresh layout.
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [motion, setMotion] = useState<CanvasMotion>(null);
  const [focusOnCanvas, setFocusOnCanvas] = useState(false);
  // The latest layout state, written synchronously: collapse buttons keep the
  // callback of the last successful layout, so they must not read a stale copy.
  const layoutStateRef = useRef<LayoutState | null>(null);
  const visualParentsRef = useRef(new Map<string, VisualParent>());
  const canvasRef = useRef<HTMLElement>(null);
  const viewportRef = useRef(viewport);
  const geometryRef = useRef<NodeGeometry | null>(null);
  const structureSignatureRef = useRef('');
  const pendingAnchorRef = useRef<{ id: string; screenX: number; screenY: number } | null>(null);
  const pendingFocusRef = useRef<string | null>(null);
  const pendingFitRef = useRef(false);
  const handledFocusNonceRef = useRef(0);
  const handles = useRef({ animation: 0, motion: 0 });

  useEffect(() => {
    void getOrCreatePosterLayout()
      .then((state) => {
        layoutStateRef.current = state;
        setLayoutState(state);
      })
      .catch((error) => {
        setLayoutError(error instanceof Error ? error.message : 'Layout Poster non disponibile');
        setLayoutPending(false);
      });
  }, []);

  const applyViewport = useCallback((next: Viewport) => {
    viewportRef.current = next;
    setViewport(next);
  }, []);

  // While the viewport flies, cards and edges skip their own transitions and the
  // viewport is promoted to a layer, so each frame only rescales it.
  const setAnimating = useCallback((animating: boolean) => {
    canvasRef.current?.toggleAttribute('data-animating', animating);
  }, []);

  const stopAnimation = useCallback(() => {
    cancelAnimationFrame(handles.current.animation);
    handles.current.animation = 0;
    setAnimating(false);
  }, [setAnimating]);

  const animateTo = useCallback(
    (target: Viewport, duration: number, mode: 'smooth' | 'linear' = 'smooth') => {
      stopAnimation();
      const canvas = canvasRef.current;
      if (!canvas?.clientWidth || duration <= 0 || prefersReducedMotion() || document.hidden) {
        applyViewport(target);
        return;
      }
      const at = viewportPath(viewportRef.current, target, canvas.clientWidth, canvas.clientHeight, mode);
      const start = performance.now();
      setAnimating(true);
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        applyViewport(at(easeInOutCubic(t)));
        if (t < 1) {
          handles.current.animation = requestAnimationFrame(step);
        } else {
          handles.current.animation = 0;
          setAnimating(false);
        }
      };
      handles.current.animation = requestAnimationFrame(step);
    },
    [applyViewport, setAnimating, stopAnimation]
  );

  const flashMotion = useCallback((next: CanvasMotion, ms: number) => {
    window.clearTimeout(handles.current.motion);
    setMotion(next);
    handles.current.motion = window.setTimeout(() => setMotion(null), ms);
  }, []);

  useEffect(() => {
    const current = handles.current;
    return () => {
      cancelAnimationFrame(current.animation);
      window.clearTimeout(current.motion);
    };
  }, []);

  const fitAll = useCallback(
    (duration: number) => {
      const canvas = canvasRef.current;
      const geometry = geometryRef.current;
      if (!canvas || !geometry) return;
      const bounds = boundsOf(geometry);
      const area = safeArea(canvas.clientWidth, canvas.clientHeight, useUiStore.getState().activeOverlay);
      const target = bounds && fitBounds(bounds, area, MIN_ZOOM, AUTO_FIT_MAX_ZOOM, AUTO_FIT_PADDING);
      // A hidden or collapsed canvas has no size yet: frame it once it gets one.
      pendingFitRef.current = !target;
      if (target) animateTo(target, duration);
    },
    [animateTo]
  );

  const focusNode = useCallback(
    (id: string) => {
      const canvas = canvasRef.current;
      const geometry = geometryRef.current;
      const bounds = geometry && boundsOf(geometry, [id]);
      if (!canvas || !bounds) {
        // Not laid out yet (e.g. just added): focus it after the next layout.
        pendingFocusRef.current = id;
        return;
      }
      const area = safeArea(canvas.clientWidth, canvas.clientHeight, useUiStore.getState().activeOverlay);
      const target = fitBounds(bounds, area, MIN_ZOOM, FOCUS_MAX_ZOOM, FOCUS_PADDING);
      if (target) animateTo(target, FLY_MS);
    },
    [animateTo]
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const area = safeArea(canvas.clientWidth, canvas.clientHeight, useUiStore.getState().activeOverlay);
      const centerX = area.x + area.width / 2;
      const centerY = area.y + area.height / 2;
      animateTo(zoomAround(viewportRef.current, factor, centerX, centerY, MIN_ZOOM, MAX_ZOOM), ZOOM_MS, 'linear');
    },
    [animateTo]
  );

  const specimenCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const specimen of specimens) counts.set(specimen.taxonId, (counts.get(specimen.taxonId) ?? 0) + 1);
    return counts;
  }, [specimens]);

  const assignedTagsByTaxon = useMemo(
    () => buildAssignedTaxonTags(tagThemes, tagDefinitions, tagAssignments),
    [tagAssignments, tagDefinitions, tagThemes]
  );

  // Changes that reshape the whole poster: they crossfade and re-frame it.
  const structureSignature = useMemo(
    () => [nodeAppearance, rankFilter ?? '', nodes.length, placements.length].join('|'),
    [nodeAppearance, nodes.length, placements.length, rankFilter]
  );

  const saveCollapsedIds = useCallback((collapsedIds: string[]) => {
    const current = layoutStateRef.current;
    if (!current) return;
    const updated = { ...current, collapsedIds, updatedAt: new Date().toISOString() };
    layoutStateRef.current = updated;
    setLayoutState(updated);
    // Puts on one store run in issue order, so the last toggle always wins.
    void db.layoutStates.put(updated).catch(() => {
      useUiStore.getState().pushToast('Impossibile salvare i rami compressi', 'error');
    });
  }, []);

  const toggleCollapse = useCallback(
    (id: string) => {
      const current = layoutStateRef.current;
      if (!current) return;
      // Remember where the toggled card sits on screen so it stays put while
      // the rest of the tree morphs around it.
      const position = geometryRef.current?.positions[id];
      const view = viewportRef.current;
      if (position) {
        pendingAnchorRef.current = {
          id,
          screenX: position.x * view.zoom + view.x,
          screenY: position.y * view.zoom + view.y
        };
      }
      const next = new Set(current.collapsedIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveCollapsedIds([...next]);
    },
    [saveCollapsedIds]
  );

  const expandAll = useCallback(() => saveCollapsedIds([]), [saveCollapsedIds]);

  useEffect(() => {
    if (!nodes.length || !layoutState) return;
    let cancelled = false;
    const firstLayout = structureSignatureRef.current === '';
    const structureChanged = structureSignatureRef.current !== structureSignature;
    setLayoutPending(true);
    setLayoutError(null);
    if (structureChanged && !firstLayout) setMotion('fading');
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
    // Children in the full tree, not just the visible part: a collapsed branch
    // hides all its descendants but must keep its button to be expanded again.
    const { children } = buildRelations(allActivePlacements);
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
        const parents = new Map<string, VisualParent>(
          visual.placements.map((placement) => [
            placement.childId,
            { parentId: placement.parentId, edgeId: placement.id }
          ])
        );
        visualParentsRef.current = parents;
        const focusedId = useUiStore.getState().selectedNodeId;
        const lineage = traceLineage(focusedId, parents);
        const contentNodes: Node<PhyllaNodeData>[] = visual.nodes.map((node) => ({
          id: node.id,
          type: 'phylla',
          className: nodeLineageClass(node.id, focusedId, lineage),
          // The solver positions every node or throws, so there is no fallback.
          position: positions[node.id],
          draggable: false,
          selectable: node.kind !== 'branch',
          focusable: node.kind !== 'branch',
          zIndex: CONTENT_NODE_Z_INDEX,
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
              zIndex: RANK_BAND_Z_INDEX,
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
        const anchorBoxOf = (id: string) => {
          const node = visualNodeById.get(id);
          return node && positions[id] ? cladogramAnchorBox(node, positions[id], metrics, nodeWidths) : undefined;
        };
        setFlowEdges(
          visual.placements.map((placement): Edge<CladogramEdgeData> => {
            const onLineage = lineage.edges.has(placement.id);
            const parentBox = anchorBoxOf(placement.parentId);
            const childBox = anchorBoxOf(placement.childId);
            return {
              id: placement.id,
              source: placement.parentId,
              target: placement.childId,
              type: 'cladogram',
              // Colour and weight come from CSS classes so selection can restyle them.
              className: edgeClass(placement.status === 'local_override', onLineage),
              zIndex: edgeZIndex(onLineage),
              data: {
                ...(parentBox && childBox ? cladogramAnchors(parentBox, childBox) : undefined),
                fromJunction: visualNodeById.get(placement.parentId)?.kind === 'branch',
                branchCompleteness: placement.visualBranchCompleteness,
                unresolved: placement.visualResolutionStatus === 'unresolved',
                override: placement.status === 'local_override',
                sourceLabel: placement.resolutionSource
                  ? `Risoluzione ${placement.resolutionSource.provider} ${placement.resolutionSource.datasetVersion}`
                  : undefined
              },
              style: {
                strokeDasharray: placement.visualBranchCompleteness === 'partial' ? '5 4' : undefined,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
                vectorEffect: 'non-scaling-stroke'
              },
              animated: false
            };
          })
        );
        setLayoutPending(false);
        setJunctionCorridorCount(junctionCorridors.length);
        setFocusOnCanvas(lineage.edges.size > 0);
        geometryRef.current = {
          positions,
          widths: nodeWidths,
          cardWidth: metrics.cardWidth,
          cardHeight: metrics.cardHeight
        };

        const anchor = pendingAnchorRef.current;
        pendingAnchorRef.current = null;
        const focusId = pendingFocusRef.current;
        if (focusId && positions[focusId]) pendingFocusRef.current = null;

        if (structureChanged) {
          structureSignatureRef.current = structureSignature;
          if (firstLayout) {
            fitAll(0);
            flashMotion('entering', 700);
          } else {
            setMotion(null);
            if (focusId && positions[focusId]) focusNode(focusId);
            else fitAll(FIT_MS);
          }
        } else if (anchor && positions[anchor.id]) {
          flashMotion('morphing', MORPH_MS + 120);
          animateTo(
            anchorWorldPoint(viewportRef.current, positions[anchor.id], anchor.screenX, anchor.screenY),
            MORPH_MS,
            'linear'
          );
        } else if (focusId && positions[focusId]) {
          focusNode(focusId);
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setLayoutError(
          error instanceof CladogramLayoutError
            ? describeLayoutIssue(error.issue, visual)
            : error instanceof Error
              ? error.message
              : 'Layout non disponibile'
        );
        setLayoutPending(false);
        setMotion(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    animateTo,
    assignedTagsByTaxon,
    fitAll,
    flashMotion,
    focusNode,
    layoutState,
    nodeAppearance,
    nodes,
    placements,
    rankFilter,
    setFlowEdges,
    setFlowNodes,
    specimenCounts,
    structureSignature,
    toggleCollapse
  ]);

  // Highlight the path from the root to the selected taxon, restyling only the
  // nodes and edges whose state actually changes.
  useEffect(() => {
    const lineage = traceLineage(selectedNodeId, visualParentsRef.current);
    setFocusOnCanvas(lineage.edges.size > 0);
    setFlowNodes((current) =>
      current.map((node) => {
        if (node.type !== 'phylla') return node;
        const className = nodeLineageClass(node.id, selectedNodeId, lineage);
        return node.className === className ? node : { ...node, className };
      })
    );
    setFlowEdges((current) =>
      current.map((edge) => {
        const override = Boolean((edge.data as Partial<CladogramEdgeData> | undefined)?.override);
        const onLineage = lineage.edges.has(edge.id);
        const className = edgeClass(override, onLineage);
        const zIndex = edgeZIndex(onLineage);
        return edge.className === className && edge.zIndex === zIndex ? edge : { ...edge, className, zIndex };
      })
    );
  }, [selectedNodeId, setFlowEdges, setFlowNodes]);

  // Fly only on an explicit focus request (search, double click, lineage), not
  // whenever the selection changes: clicking a card must not move the view.
  useEffect(() => {
    if (!selectedNodeId || !focusNonce || focusNonce === handledFocusNonceRef.current) return;
    handledFocusNonceRef.current = focusNonce;
    focusNode(selectedNodeId);
  }, [focusNode, focusNonce, selectedNodeId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => {
      if (pendingFitRef.current && canvas.clientWidth > 0 && canvas.clientHeight > 0) fitAll(0);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [fitAll]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Only real keystrokes drive the canvas; events dispatched by scripts do not.
      if (!event.isTrusted) return;
      if (event.metaKey || event.ctrlKey || event.altKey || isEditingTarget(event.target) || isModalOpen()) return;
      // No preventDefault: these keys have no browser default worth blocking.
      if (event.key === 'f' || event.key === 'F') fitAll(FIT_MS);
      else if (event.key === '+' || event.key === '=') zoomBy(ZOOM_STEP);
      else if (event.key === '-' || event.key === '_') zoomBy(1 / ZOOM_STEP);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fitAll, zoomBy]);

  const onNodeClick: NodeMouseHandler = useCallback(
    (_event, node) => {
      if (node.type !== 'phylla' || (node.data as PhyllaNodeData).node.kind === 'branch') return;
      selectNode(node.id);
    },
    [selectNode]
  );

  const onNodeDoubleClick: NodeMouseHandler = useCallback(
    (_event, node) => {
      if (node.type !== 'phylla' || (node.data as PhyllaNodeData).node.kind === 'branch') return;
      requestFocus(node.id);
    },
    [requestFocus]
  );

  const onPaneClick = useCallback(() => selectNode(null), [selectNode]);

  // A real pan or zoom by the user takes over from a running animation. React
  // Flow also reports our own controlled-viewport syncs here, with a plain
  // `{ sync: true }` object instead of a DOM event, and those must not stop it.
  const onMoveStart: OnMoveStart = useCallback(
    (event) => {
      if (event instanceof Event) stopAnimation();
    },
    [stopAnimation]
  );

  const hasPartialBranches = useMemo(
    () =>
      flowEdges.some((edge) => (edge.data as Partial<CladogramEdgeData> | undefined)?.branchCompleteness === 'partial'),
    [flowEdges]
  );

  return (
    <section
      ref={canvasRef}
      className={`tree-canvas tree-canvas--poster tree-canvas--${nodeAppearance}`}
      aria-label="Albero filogenetico"
      data-junction-corridors={junctionCorridorCount}
      data-motion={motion ?? undefined}
      data-lod={viewport.zoom < LOD_NEAR_ZOOM ? 'far' : 'near'}
      data-focus={focusOnCanvas ? 'on' : undefined}
    >
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={onNodeClick}
        onNodeDoubleClick={onNodeDoubleClick}
        onPaneClick={onPaneClick}
        viewport={viewport}
        onViewportChange={applyViewport}
        onMoveStart={onMoveStart}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        zoomOnScroll={false}
        zoomOnDoubleClick={false}
        panOnScroll
        panOnScrollSpeed={1}
        preventScrolling
        nodesConnectable={false}
        deleteKeyCode={null}
        // Cards keep one stacking level (see CONTENT_NODE_Z_INDEX) whatever React Flow selects.
        elevateNodesOnSelect={false}
        onlyRenderVisibleElements
        proOptions={{ hideAttribution: true }}
      >
        {minimapOpen && (
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            ariaLabel="Mappa dell’albero"
            // No nodeColor: it would be an inline fill over the themed classes in canvas.css.
            nodeClassName={minimapNodeClass}
            nodeComponent={MinimapCard}
          />
        )}
      </ReactFlow>
      <CanvasControls
        zoom={viewport.zoom}
        canZoomIn={viewport.zoom < MAX_ZOOM - 0.001}
        canZoomOut={viewport.zoom > MIN_ZOOM + 0.001}
        minimapOpen={minimapOpen}
        onZoomIn={() => zoomBy(ZOOM_STEP)}
        onZoomOut={() => zoomBy(1 / ZOOM_STEP)}
        onFit={() => fitAll(FIT_MS)}
        onToggleMinimap={() => setMinimapOpen(!minimapOpen)}
      />
      {hasPartialBranches && (
        <div className="cladogram-legend" aria-label="Legenda del cladogramma">
          <span aria-hidden="true" />
          Ramo parziale · sono mostrati solo alcuni figli
        </div>
      )}
      {layoutPending && (
        <div className="canvas-state" role="status">
          <LoaderCircle className="spin" size={15} /> Calcolo del layout…
        </div>
      )}
      {layoutError && (
        <div className="canvas-state canvas-state--error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{layoutError}</span>
          {/* Recovery for states that persist or hide the only expand controls. */}
          {(layoutState?.collapsedIds.length ?? 0) > 0 && (
            <button type="button" className="canvas-state__action" onClick={expandAll}>
              Espandi tutto
            </button>
          )}
          {rankFilter && (
            <button type="button" className="canvas-state__action" onClick={() => setRankFilter(null)}>
              Mostra tutti i ranghi
            </button>
          )}
        </div>
      )}
    </section>
  );
}
