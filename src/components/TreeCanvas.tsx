import {
  MiniMap,
  MiniMapNode,
  ReactFlow,
  useNodesState,
  useStore,
  type AriaLabelConfig,
  type Edge,
  type EdgeTypes,
  type MiniMapNodeProps,
  type Node,
  type NodeMouseHandler,
  type NodeTypes,
  type OnMove,
  type OnMoveStart,
  type ReactFlowState,
  type Viewport
} from '@xyflow/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CircleAlert, FilterX, LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { buildVisualCladogram, CladogramLayoutError, describeLayoutIssue } from '../cladogram';
import { BRANCH_DASH, capCompensatedDash, COVERAGE_DOTS, isDashedBranch, UNVERIFIED_RING } from '../branchStroke';
import { RANK_WATERMARK_PITCH } from '../constants';
import { db, getOrCreatePosterLayout, seed } from '../db';
import { isEditingTarget, isModalOpen } from '../dom';
import {
  buildRelations,
  cardAccessibleName,
  collapsedTaxaCount,
  emptyViewCause,
  hiddenBy,
  taxonDisplayName,
  visibleTree
} from '../domain';
import { roundedPath } from '../edgePath';
import {
  COLLAPSED_LEGEND,
  COVERAGE_LEGEND,
  DASHED_BRANCH_LEGEND,
  FILTERED_LEGEND,
  OVERRIDE_BRANCH_LEGEND,
  RAKE_LEGEND,
  SOLID_BRANCH_LEGEND,
  UNVERIFIED_LEGEND
} from '../forkLabels';
import { calculateLayout } from '../layout';
import {
  CONTENT_NODE_Z_INDEX,
  edgeClass,
  edgeZIndex,
  nodeLineageClass,
  RANK_BAND_Z_INDEX,
  traceLineage,
  type Lineage,
  type VisualParent
} from '../lineage';
import { prefersReducedMotion } from '../motion';
import { carryMeasurements, drawnTree, movedBranches, type DrawnTree } from '../relayout';
import { useUiStore, type ActiveOverlay } from '../store';
import { buildAssignedTaxonTags } from '../tags';
import type {
  AssignedTaxonTag,
  LayoutState,
  Placement,
  ScientificNode,
  Specimen,
  TagDefinition,
  TagTheme,
  TaxonTagAssignment
} from '../types';
import {
  anchorWorldPoint,
  boundsOf,
  easeInOutCubic,
  edgeScaleFor,
  fitBounds,
  LOD_NEAR_ZOOM,
  LONE_COVERAGE_EDGE_SCALE,
  positionsMoved,
  viewportPath,
  zoomAround,
  type NodeGeometry,
  type Rect
} from '../viewport';
import { CanvasControls } from './CanvasControls';
import { CladogramEdge, type CladogramEdgeData } from './CladogramEdge';
import {
  CollapsedWedge,
  FilterFunnel,
  PhyllaNode,
  RankBand,
  type PhyllaNodeData,
  type RankBandData
} from './PhyllaNode';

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
// How long the veil rises over the old tree (--dur-fast in canvas.css) before a
// relayout that reshapes the poster may swap it: the swap is never seen.
const VEIL_MS = 140;
// Longest wait for React Flow to measure a new tree before the veil lifts anyway.
const REVEAL_TIMEOUT_MS = 600;

type CanvasMotion = 'morphing' | null;
// How the next revealed layout is framed: the first tree is fitted as it is
// committed, a new appearance or rank filter re-frames the whole poster.
type Framing = 'first' | 'fit';

// Stable stand-ins while a live query loads: a fresh [] on every render would
// re-run whatever depends on it.
const NO_GRAPH: { nodes: ScientificNode[]; placements: Placement[] } = { nodes: [], placements: [] };
const NO_SPECIMENS: Specimen[] = [];
const NO_TAG_THEMES: TagTheme[] = [];
const NO_TAG_DEFINITIONS: TagDefinition[] = [];
const NO_TAG_ASSIGNMENTS: TaxonTagAssignment[] = [];
const NO_TAGS: AssignedTaxonTag[] = [];

// React Flow's own descriptions are English and offer dragging, arrow-key moves
// and deleting, none of which the canvas does. Cards say what Enter and Space do
// (see onCanvasKeyDown); React Flow shows the keyboardDisabled text while its
// keyboard handling is on, so both keys carry it. Branches are never focused.
// A module constant: React Flow re-merges the config whenever the prop changes.
const CARD_DESCRIPTION = 'Premi Invio o Spazio per aprire il taxon nell’inspector.';
const ARIA_LABEL_CONFIG: Partial<AriaLabelConfig> = {
  'node.a11yDescription.default': CARD_DESCRIPTION,
  'node.a11yDescription.keyboardDisabled': CARD_DESCRIPTION,
  'edge.a11yDescription.default': ''
};

// A branch's DOM attributes. data-moved marks one that a morph hides while its
// cards glide (see canvas.css): an attribute, not a class, since the selection
// rewrites the classes and would clear it mid-morph.
const STILL_BRANCH = { 'aria-hidden': 'true' } as const;
const MOVED_BRANCH = { 'aria-hidden': 'true', 'data-moved': '' } as const;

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

// Branch widths in on-screen px at zoom 1, as canvas.css sets them (--edge-w), and
// the heavier override its forced-colours block draws, legend key included: change
// them together.
const EDGE_WIDTH = 1.5;
const OVERRIDE_EDGE_WIDTH = 2.2;
const FORCED_OVERRIDE_EDGE_WIDTH = 2.6;

// Every legend key is as wide as three dashes and two gaps of a dashed arm at
// zoom 1; the legend passes it on to its key column (canvas.css).
const LEGEND_KEY_WIDTH = 3 * BRANCH_DASH.on + 2 * BRANCH_DASH.off;
// Where a key's bar stands, in the rake and the coverage keys alike, and the
// radius of its rounded corners: the connectors' own, scaled to the key.
const LEGEND_BAR_X = 8;
const LEGEND_CORNER = 3;

/**
 * A legend key drawn with the branches' own stroke model at zoom 1: three
 * visible dashes of a dashed branch, with round caps and the cap-compensated
 * dash of its width, or a solid run as long. The caps reach half a stroke past
 * each end, inside the box, up to the heaviest stroke the key is drawn at
 * (`capWidth`).
 */
function LegendSwatch({
  dashed,
  strokeWidth,
  capWidth = strokeWidth
}: {
  dashed: boolean;
  strokeWidth: number;
  capWidth?: number;
}) {
  const dash = capCompensatedDash(strokeWidth);
  return (
    <svg className="cladogram-legend__stroke" width={LEGEND_KEY_WIDTH} height={6}>
      <line
        x1={capWidth / 2}
        y1={3}
        x2={LEGEND_KEY_WIDTH - capWidth / 2}
        y2={3}
        strokeWidth={strokeWidth}
        strokeDasharray={dashed ? `${dash.on} ${dash.off}` : undefined}
      />
    </svg>
  );
}

/**
 * The rake key: a trunk into a bar and three arms leaving it, the outer two
 * round their corners as a fork does, the inner one meets the bar in a T. With
 * `ring`, the unverified rake's key: its ring on the junction (UNVERIFIED_RING).
 */
function RakeSwatch({ ring = false }: { ring?: boolean }) {
  const cap = EDGE_WIDTH / 2;
  const [top, middle, bottom] = [cap + 0.5, 6, 11.5 - cap];
  const end = LEGEND_KEY_WIDTH - cap;
  const outerArm = (y: number) =>
    roundedPath(
      [
        [LEGEND_BAR_X, middle],
        [LEGEND_BAR_X, y],
        [end, y]
      ],
      LEGEND_CORNER
    );
  return (
    <svg className="cladogram-legend__stroke" width={LEGEND_KEY_WIDTH} height={12}>
      <path d={`${outerArm(top)} ${outerArm(bottom)} M ${cap} ${middle} H ${end}`} strokeWidth={EDGE_WIDTH} />
      {ring && (
        <circle
          className="cladogram-legend__ring"
          cx={LEGEND_BAR_X}
          cy={middle}
          r={UNVERIFIED_RING.radius}
          strokeWidth={UNVERIFIED_RING.width}
        />
      )}
    </svg>
  );
}

/**
 * The coverage key: the lowest arm of a fork, and the bar going on past it in
 * the coverage mark's dots, at their size and pitch at zoom 1 (COVERAGE_DOTS).
 */
function CoverageSwatch() {
  const { radius, pitch, first } = COVERAGE_DOTS;
  const cap = EDGE_WIDTH / 2;
  const arm = cap + 1.5;
  const height = Math.ceil(arm + first + 2 * pitch + radius);
  return (
    <svg className="cladogram-legend__stroke" width={LEGEND_KEY_WIDTH} height={height}>
      <path d={`M ${LEGEND_BAR_X} ${cap} V ${arm} H ${LEGEND_KEY_WIDTH - cap}`} strokeWidth={EDGE_WIDTH} />
      <g className="cladogram-legend__dots">
        {[0, 1, 2].map((index) => (
          <circle key={index} cx={LEGEND_BAR_X} cy={arm + first + index * pitch} r={radius} />
        ))}
      </g>
    </svg>
  );
}

/** Which encodings the canvas draws right now: the legend keys only those. */
interface LegendKeys {
  solid: boolean;
  dashed: boolean;
  rake: boolean;
  /**
   * A rake that claims no order since its children changed. A plain fork of two
   * claims none either, but it is drawn as any solid fork: the solid key covers it.
   */
  unverified: boolean;
  coverage: boolean;
  filtered: boolean;
  collapsed: boolean;
  override: boolean;
}

/**
 * The layout whose nodes React Flow has measured, or null while it measures.
 * Fresh nodes are drawn hidden and without branches until then; the layout
 * generation on their data tells them from the previous layout's nodes, which
 * the store still holds, measured, for a render after each commit.
 */
/**
 * The arms that draw the rings of the unverified rakes, from each rake's arms in
 * drawing order (see UnverifiedRing): the arm the selection's path takes through
 * its junction, so the ring is lit and raised with that path, or else the last
 * arm, over the arms drawn before it.
 */
function ringArmIdsFor(rakeArms: ReadonlyMap<string, readonly string[]>, lineage: Lineage): Set<string> {
  return new Set([...rakeArms.values()].map((arms) => arms.find((id) => lineage.edges.has(id)) ?? arms.at(-1)!));
}

function measuredLayoutGen(state: ReactFlowState): number | null {
  if (!state.nodesInitialized) return null;
  return (state.nodes.at(-1)?.data as Partial<PhyllaNodeData> | undefined)?.layoutGen ?? null;
}

/** Tells the canvas once the nodes of a layout are measured, so it can reveal them. */
function LayoutMeasuredProbe({ onMeasured }: { onMeasured: (gen: number) => void }) {
  const gen = useStore(measuredLayoutGen);
  useEffect(() => {
    if (gen !== null) onMeasured(gen);
  }, [gen, onMeasured]);
  return null;
}

/** A rank as a sentence names it: 'sottogenere'. */
const rankLabel = (key: string) => (seed.ranks.find((rank) => rank.key === key)?.label ?? key).toLocaleLowerCase('it');

/** Part of the canvas not hidden behind the open drawer or inspector. */
function safeArea(width: number, height: number, overlay: ActiveOverlay): Rect {
  const left = overlay === 'search' ? SIDEBAR_INSET : 0;
  const right = overlay === 'inspector' ? INSPECTOR_INSET : 0;
  return { x: left, y: 0, width: Math.max(0, width - left - right), height: Math.max(0, height - BOTTOM_INSET) };
}

export function TreeCanvas() {
  // Nodes and placements in one snapshot. Read apart, the nodes of an addition
  // could arrive a render before its placements, and the new taxon would be
  // laid out once as a second root.
  const graph =
    useLiveQuery(
      () =>
        db.transaction('r', db.nodes, db.placements, async () => ({
          nodes: await db.nodes.toArray(),
          placements: await db.placements.toArray()
        })),
      []
    ) ?? NO_GRAPH;
  const { nodes, placements } = graph;
  const specimens = useLiveQuery(() => db.specimens.toArray(), []) ?? NO_SPECIMENS;
  const tagThemes = useLiveQuery(() => db.tagThemes.toArray(), []) ?? NO_TAG_THEMES;
  const tagDefinitions = useLiveQuery(() => db.tagDefinitions.toArray(), []) ?? NO_TAG_DEFINITIONS;
  const tagAssignments = useLiveQuery(() => db.taxonTagAssignments.toArray(), []) ?? NO_TAG_ASSIGNMENTS;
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
  // The view leaves no card to draw, and why (see emptyViewCause).
  const [viewEmpty, setViewEmpty] = useState<'rank' | 'collapsed' | null>(null);
  // The viewport is controlled so that every framing decision (fits, flights,
  // anchored morphs) is computed from the worker's geometry, not from React
  // Flow's own measurements, which lag behind a fresh layout.
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [motion, setMotion] = useState<CanvasMotion>(null);
  // The veil covers the tree while a relayout that reshapes the poster swaps
  // it, and from the first render until the first tree is drawn.
  const [veiled, setVeiled] = useState(true);
  const [focusOnCanvas, setFocusOnCanvas] = useState(false);
  // The latest layout state, written synchronously: collapse buttons keep the
  // callback of the last successful layout, so they must not read a stale copy.
  const layoutStateRef = useRef<LayoutState | null>(null);
  const visualParentsRef = useRef(new Map<string, VisualParent>());
  // The arms of each unverified rake, in drawing order (see ringArmIdsFor).
  const unverifiedRakeArmsRef = useRef(new Map<string, string[]>());
  const canvasRef = useRef<HTMLElement>(null);
  // React Flow's edge layer, where the branch weight factor is set (see syncEdgeScale).
  const edgeLayerRef = useRef<HTMLElement | null>(null);
  const viewportRef = useRef(viewport);
  const geometryRef = useRef<NodeGeometry | null>(null);
  // Where the last layout drew each branch, for the next one to tell those it moves.
  const drawnTreeRef = useRef<DrawnTree | null>(null);
  const structureSignatureRef = useRef('');
  const pendingAnchorRef = useRef<{ id: string; screenX: number; screenY: number } | null>(null);
  const pendingFocusRef = useRef<string | null>(null);
  const pendingFitRef = useRef(false);
  const handledFocusNonceRef = useRef(0);
  const handles = useRef({ animation: 0, motion: 0, reveal: 0 });
  // Branches the running morph hides; empty while none runs. They carry the mark
  // only meanwhile: the canvas's motion reaches the DOM a render before React
  // Flow's edges do, so a mark left over would hide a branch for that frame.
  const morphHiddenRef = useRef<ReadonlySet<string>>(new Set());
  // The data the canvas last received, for focus requests to tell a taxon not
  // laid out yet from one the view hides.
  const graphRef = useRef(graph);
  const layoutGenRef = useRef(0);
  // Set while a layout is computed and, when it reshapes the poster, until it is
  // revealed: the geometry is about to change, so focus requests wait for it.
  const layoutInFlightRef = useRef(false);
  const framingRef = useRef<Framing | null>(null);
  // The layout waiting under the veil for React Flow to measure it.
  const revealRef = useRef<{ gen: number; framing: Framing } | null>(null);
  // A pan or zoom of the user's own while a relayout was veiled: it keeps the view.
  const userMovedRef = useRef(false);
  // A fit the user asked for while a layout was on its way, made once it is drawn.
  const fitRequestedRef = useRef(false);

  useEffect(() => {
    graphRef.current = graph;
  }, [graph]);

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

  // Gives the branches their on-screen weight for `zoom` (see edgeScaleFor). The
  // factor changes only when a zoom band is crossed, so it is written only then,
  // and only on the edge layer: on the canvas it would restyle every card. React
  // Flow owns that element, so it is looked up again if it was replaced.
  const syncEdgeScale = useCallback((zoom: number) => {
    let layer = edgeLayerRef.current;
    if (!layer?.isConnected) {
      layer = canvasRef.current?.querySelector<HTMLElement>('.react-flow__edges') ?? null;
      edgeLayerRef.current = layer;
    }
    const factor = edgeScaleFor(zoom);
    const scale = String(factor);
    if (!layer || layer.style.getPropertyValue('--edge-k') === scale) return;
    layer.style.setProperty('--edge-k', scale);
    // A lone child's coverage mark shows from about zoom 0.6 up (canvas.css).
    layer.toggleAttribute('data-lone-coverage', factor <= LONE_COVERAGE_EDGE_SCALE);
  }, []);

  // Every flight, gesture and controlled sync of the view passes here.
  const applyViewport = useCallback((next: Viewport) => {
    viewportRef.current = next;
    setViewport(next);
  }, []);
  // The weight follows each committed view, and an edge layer mounted (or
  // replaced) since. It is written with the commit, not from the gesture: a
  // restyle of the edge layer ahead of it made WebKit ease every card into the new
  // level of detail, stalling a zoom across it for seconds.
  useLayoutEffect(() => syncEdgeScale(viewport.zoom), [flowEdges, viewport.zoom, syncEdgeScale]);

  // While the viewport flies, cards and edges skip their own transitions, so each
  // frame only moves the viewport.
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
      // The clock starts at the first frame, so work done before it (e.g. a new
      // tree drawn as it is revealed) does not swallow the start of the motion.
      let start = 0;
      setAnimating(true);
      const step = (now: number) => {
        start ||= now;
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

  // The cards have landed (or jump there): the hidden branches fade back in.
  const endMorph = useCallback(() => {
    window.clearTimeout(handles.current.motion);
    setMotion(null);
    if (!morphHiddenRef.current.size) return;
    morphHiddenRef.current = new Set();
    setFlowEdges((current) =>
      current.map((edge) => (edge.domAttributes === MOVED_BRANCH ? { ...edge, domAttributes: STILL_BRANCH } : edge))
    );
  }, []);

  // Cards glide to their new places while the branches whose ends move stay
  // hidden. A morph still running keeps its own branches hidden too: their cards
  // may still be on their way.
  const startMorph = useCallback(
    (moved: Iterable<string>) => {
      window.clearTimeout(handles.current.motion);
      const hidden = new Set([...morphHiddenRef.current, ...moved]);
      morphHiddenRef.current = hidden;
      setMotion('morphing');
      setFlowEdges((current) =>
        current.map((edge) =>
          hidden.has(edge.id) && edge.domAttributes !== MOVED_BRANCH ? { ...edge, domAttributes: MOVED_BRANCH } : edge
        )
      );
      handles.current.motion = window.setTimeout(endMorph, MORPH_MS + 120);
    },
    [endMorph]
  );

  useEffect(() => {
    const current = handles.current;
    return () => {
      cancelAnimationFrame(current.animation);
      window.clearTimeout(current.motion);
      window.clearTimeout(current.reveal);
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

  const focusNode = useCallback(
    (id: string) => {
      // A layout on its way will move the taxon: frame it once that layout is drawn.
      if (layoutInFlightRef.current) {
        pendingFocusRef.current = id;
        fitRequestedRef.current = false;
        return;
      }
      const canvas = canvasRef.current;
      const geometry = geometryRef.current;
      const bounds = geometry && boundsOf(geometry, [id]);
      if (canvas && bounds) {
        pendingFocusRef.current = null;
        const area = safeArea(canvas.clientWidth, canvas.clientHeight, useUiStore.getState().activeOverlay);
        const target = fitBounds(bounds, area, MIN_ZOOM, FOCUS_MAX_ZOOM, FOCUS_PADDING);
        if (target) animateTo(target, FLY_MS);
        return;
      }
      // Not drawn: laid out by the next layout (e.g. just added), or hidden by the view.
      pendingFocusRef.current = id;
      const layout = layoutStateRef.current;
      if (!geometry || !layout) return;
      const store = useUiStore.getState();
      const hidden = hiddenBy(id, {
        ...graphRef.current,
        collapsedIds: layout.collapsedIds,
        rankFilter: store.rankFilter
      });
      if (!hidden) return;
      if (hidden.byRankFilter) {
        // The filter is the user's choice: offer to lift it rather than lift it for them.
        pendingFocusRef.current = null;
        const node = graphRef.current.nodes.find((candidate) => candidate.id === id);
        store.pushToast(`${node ? taxonDisplayName(node) : 'Il taxon'} è nascosto dal filtro per rango.`, 'info', {
          label: 'Mostra nell’albero',
          run: () => {
            const { setRankFilter, requestFocus } = useUiStore.getState();
            setRankFilter(null);
            requestFocus(id);
          }
        });
      } else if (hidden.collapsedAncestors.length) {
        // Expanding them lays it out, and the pending focus then frames it.
        const expanded = new Set(hidden.collapsedAncestors);
        saveCollapsedIds(layout.collapsedIds.filter((collapsedId) => !expanded.has(collapsedId)));
      }
    },
    [animateTo, saveCollapsedIds]
  );

  // A fit the user asks for replaces a focus still waiting for its layout, and
  // itself waits for a layout on its way, which changes what there is to frame.
  const fitView = useCallback(
    (duration: number) => {
      pendingFocusRef.current = null;
      if (layoutInFlightRef.current) fitRequestedRef.current = true;
      else fitAll(duration);
    },
    [fitAll]
  );

  // Lifts the veil once React Flow has measured the layout under it, and frames
  // the new tree: a focus or a fit asked for meanwhile wins, then the user's own pan.
  const reveal = useCallback(
    (gen: number) => {
      const pending = revealRef.current;
      if (!pending || pending.gen !== gen) return;
      window.clearTimeout(handles.current.reveal);
      revealRef.current = null;
      framingRef.current = null;
      layoutInFlightRef.current = false;
      setLayoutPending(false);
      setVeiled(false);
      const focusId = pendingFocusRef.current;
      const fitRequested = fitRequestedRef.current;
      fitRequestedRef.current = false;
      if (focusId) focusNode(focusId);
      // The first tree was fitted when it was committed, under the veil.
      else if (fitRequested || (pending.framing === 'fit' && !userMovedRef.current)) fitAll(FIT_MS);
    },
    [fitAll, focusNode]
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

  // Specimens and tags change what a card shows, never where it sits: the layout
  // reads them from here, and later changes are patched into the drawn cards.
  const cardContentRef = useRef({ specimenCounts, assignedTagsByTaxon });
  useEffect(() => {
    cardContentRef.current = { specimenCounts, assignedTagsByTaxon };
    setFlowNodes((current) => {
      let changed = false;
      const next = current.map((node) => {
        if (node.type !== 'phylla') return node;
        const data = node.data as PhyllaNodeData;
        const specimenCount = specimenCounts.get(node.id) ?? 0;
        const tags = assignedTagsByTaxon.get(node.id) ?? NO_TAGS;
        if (data.specimenCount === specimenCount && data.tags === tags) return node;
        changed = true;
        return { ...node, data: { ...data, specimenCount, tags } };
      });
      return changed ? next : current;
    });
  }, [assignedTagsByTaxon, setFlowNodes, specimenCounts]);

  // Changes that reshape the whole poster: the veil hides the swap, and the
  // poster is re-framed. Data edits (an addition, a move) keep the view instead.
  const structureSignature = `${nodeAppearance}|${rankFilter ?? ''}`;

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
  // From an empty view there is no place to keep: the taxa the expansion brings back are framed whole.
  const expandAllToFit = useCallback(() => {
    fitRequestedRef.current = true;
    expandAll();
  }, [expandAll]);

  useEffect(() => {
    if (!nodes.length || !layoutState) {
      layoutInFlightRef.current = false;
      return;
    }
    let cancelled = false;
    const gen = (layoutGenRef.current += 1);
    // A layout still waiting under the veil is replaced by this one, which
    // inherits its framing.
    window.clearTimeout(handles.current.reveal);
    revealRef.current = null;
    if (!framingRef.current) {
      if (!geometryRef.current) framingRef.current = 'first';
      else if (structureSignatureRef.current !== structureSignature) framingRef.current = 'fit';
      userMovedRef.current = false;
    }
    structureSignatureRef.current = structureSignature;
    const framing = framingRef.current;
    layoutInFlightRef.current = true;
    setLayoutPending(true);
    setLayoutError(null);
    if (framing) setVeiled(true);
    const {
      nodes: visibleNodes,
      placements: visiblePlacements,
      allActivePlacements
    } = visibleTree({ nodes, placements, collapsedIds: layoutState.collapsedIds, rankFilter });
    setViewEmpty(
      visibleNodes.length
        ? null
        : emptyViewCause({ nodes, placements, collapsedIds: layoutState.collapsedIds, rankFilter })
    );
    // Children in the full tree, not just the visible part: a collapsed branch
    // hides all its descendants but must keep its button to be expanded again,
    // and names how many taxa it hides.
    const { children } = buildRelations(allActivePlacements);
    const collapsedIds = new Set(layoutState.collapsedIds);
    const kindById = new Map(nodes.map((node) => [node.id, node.kind]));
    const visual = buildVisualCladogram(visibleNodes, visiblePlacements, {
      allActivePlacements,
      allNodes: nodes,
      collapsedIds: layoutState.collapsedIds
    });

    // The veil gets the time to rise before the old tree is swapped.
    const veilRisen =
      framing === 'fit' && !prefersReducedMotion()
        ? new Promise((resolve) => window.setTimeout(resolve, VEIL_MS))
        : undefined;
    void Promise.all([
      calculateLayout({
        appearance: nodeAppearance,
        nodes: visual.nodes,
        placements: visual.placements,
        ranks: seed.ranks
      }),
      veilRisen
    ])
      .then(([{ positions, nodeWidths, rankBands, junctionCorridors, metrics }]) => {
        if (cancelled) return;
        const { specimenCounts, assignedTagsByTaxon } = cardContentRef.current;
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
          // The store's selectedNodeId is the only selection: a click or a key
          // selects through onNodeClick / onCanvasKeyDown, never React Flow's own.
          selectable: false,
          focusable: node.kind !== 'branch',
          zIndex: CONTENT_NODE_Z_INDEX,
          ...(node.kind === 'branch'
            ? {
                // A junction is a point on the drawing: no hit target (see the
                // rank bands below), nothing to announce.
                style: { pointerEvents: 'none' },
                domAttributes: { 'aria-hidden': 'true' }
              }
            : {
                style: {
                  width: nodeWidths[node.id] ?? metrics.cardWidth,
                  height: metrics.cardHeight
                },
                // The wrapper, not the article, is the Tab stop, so it carries the name.
                ariaLabel: cardAccessibleName(node),
                domAttributes: { 'aria-roledescription': 'taxon' }
              }),
          data: {
            node,
            rank: node.rank ? (rankMap.get(node.rank) ?? null) : null,
            appearance: nodeAppearance,
            cardWidth: nodeWidths[node.id] ?? metrics.cardWidth,
            specimenCount: specimenCounts.get(node.id) ?? 0,
            tags: assignedTagsByTaxon.get(node.id) ?? NO_TAGS,
            collapsed: collapsedIds.has(node.id),
            hasChildren: (children.get(node.id)?.length ?? 0) > 0,
            hiddenCount: collapsedIds.has(node.id) ? collapsedTaxaCount(children, node.id, kindById) : 0,
            // A collapse hides every child: the collapsed marker says so instead.
            filteredCount: collapsedIds.has(node.id) ? 0 : (node.visualHiddenChildCount ?? 0),
            fork:
              node.kind === 'branch'
                ? {
                    stroke: node.visualStroke,
                    shape: node.visualShape,
                    status: node.visualStatus,
                    planRef: node.visualPlanRef
                  }
                : undefined,
            onToggleCollapse: toggleCollapse,
            layoutGen: gen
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
              // React Flow gives every node wrapper pointer-events: all while
              // onNodeClick is set, whatever .rank-band says, so a click on an
              // empty rank column would hit the band and never reach the pane
              // (which clears the selection). Inline, this comes after its value.
              style: { width: band.width, height: bandHeight, pointerEvents: 'none' },
              // Scenery: its watermark is already hidden from assistive technology.
              domAttributes: { 'aria-hidden': 'true' },
              data: {
                label: band.label,
                color: band.color,
                chip: band.chip,
                watermarkCount: Math.ceil(bandHeight / RANK_WATERMARK_PITCH)
              }
            });
          }
        }
        // Nodes drawn at the size they had keep React Flow's measurement: it
        // neither mounts the whole tree again nor drops every branch meanwhile.
        setFlowNodes((current) => carryMeasurements(current, [...bandNodes, ...contentNodes]));
        const drawn = drawnTree(visual.nodes, visual.placements, { positions, nodeWidths, metrics });
        // One arm out of each unverified rake draws its ring.
        const rakeArms = new Map<string, string[]>();
        const unverifiedRakes = new Set(
          visual.nodes
            .filter((node) => node.visualShape === 'rake' && node.visualStatus === 'unverified')
            .map((node) => node.id)
        );
        for (const placement of visual.placements) {
          if (!unverifiedRakes.has(placement.parentId)) continue;
          const arms = rakeArms.get(placement.parentId);
          if (arms) arms.push(placement.id);
          else rakeArms.set(placement.parentId, [placement.id]);
        }
        unverifiedRakeArmsRef.current = rakeArms;
        const ringArmIds = ringArmIdsFor(rakeArms, lineage);
        setFlowEdges(
          visual.placements.map((placement): Edge<CladogramEdgeData> => {
            const onLineage = lineage.edges.has(placement.id);
            const branch = drawn.branches.get(placement.id);
            return {
              id: placement.id,
              source: placement.parentId,
              target: placement.childId,
              type: 'cladogram',
              // Branches are drawing only. Unselectable, and with no onEdgeClick,
              // React Flow marks them inactive (pointer-events: none), so a click
              // or a drag on one reaches the pane like any empty spot. Unfocusable,
              // they are no Tab stops, and hidden: the cards already carry the
              // tree for assistive technology.
              selectable: false,
              focusable: false,
              domAttributes: morphHiddenRef.current.has(placement.id) ? MOVED_BRANCH : STILL_BRANCH,
              // Colour and weight come from CSS classes so selection can restyle them.
              className: edgeClass(placement.status === 'local_override', onLineage),
              zIndex: edgeZIndex(onLineage),
              data: {
                ...branch?.anchors,
                fromJunction: branch?.fromJunction ?? false,
                innerArm: branch?.innerArm ?? false,
                dashed: isDashedBranch(placement),
                barDashLength: branch?.barDashLength,
                stroke: placement.visualStroke,
                uncertain: placement.visualPlacementUncertain,
                override: placement.status === 'local_override',
                coverage: drawn.coverageMarks.get(placement.id),
                unverifiedRing: ringArmIds.has(placement.id) || undefined
              },
              animated: false
            };
          })
        );
        setJunctionCorridorCount(junctionCorridors.length);
        setFocusOnCanvas(lineage.edges.size > 0);
        const previous = geometryRef.current;
        const geometry: NodeGeometry = {
          positions,
          widths: nodeWidths,
          cardWidth: metrics.cardWidth,
          cardHeight: metrics.cardHeight
        };
        geometryRef.current = geometry;
        const previousDrawn = drawnTreeRef.current;
        drawnTreeRef.current = drawn;
        const anchor = pendingAnchorRef.current;
        pendingAnchorRef.current = null;

        if (framing) {
          // Under the veil, cards still gliding from a morph jump to their places.
          endMorph();
          // The new tree stays under the veil, at the old view, until React Flow
          // has measured it (LayoutMeasuredProbe), or for a bounded wait.
          revealRef.current = { gen, framing };
          handles.current.reveal = window.setTimeout(() => reveal(gen), contentNodes.length ? REVEAL_TIMEOUT_MS : 0);
          if (framing === 'first') fitAll(0);
          return;
        }

        layoutInFlightRef.current = false;
        setLayoutPending(false);
        const focusId = pendingFocusRef.current;
        const fitRequested = fitRequestedRef.current;
        fitRequestedRef.current = false;
        // Asked for while this layout was computed, a focus or a fit wins over
        // keeping the view, and the cards jump to their places.
        if (focusId || fitRequested) {
          endMorph();
          return focusId ? focusNode(focusId) : fitAll(FIT_MS);
        }
        if (previous && !positionsMoved(previous.positions, positions)) return;
        // With reduced motion the cards jump, and their branches with them: there
        // is no glide to hide them from. Otherwise a branch stays drawn where it
        // was, between cards that stay put; any other one is new, or would lag
        // behind its cards.
        if (!prefersReducedMotion()) startMorph(movedBranches(previousDrawn, drawn));
        // One card stays put on screen while the tree re-forms around it: the one
        // just collapsed or expanded, else the selected one, e.g. just moved or
        // restored in the inspector.
        const selectedId = useUiStore.getState().selectedNodeId;
        const selectedBefore = selectedId ? previous?.positions[selectedId] : undefined;
        const view = viewportRef.current;
        const pinned =
          anchor && positions[anchor.id]
            ? anchor
            : selectedId && selectedBefore && positions[selectedId]
              ? {
                  id: selectedId,
                  screenX: selectedBefore.x * view.zoom + view.x,
                  screenY: selectedBefore.y * view.zoom + view.y
                }
              : null;
        if (pinned) {
          animateTo(anchorWorldPoint(view, positions[pinned.id], pinned.screenX, pinned.screenY), MORPH_MS, 'linear');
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
        layoutInFlightRef.current = false;
        setLayoutPending(false);
        // The last tree that could be drawn stays readable under the error.
        setVeiled(false);
        pendingAnchorRef.current = null;
        const focusId = pendingFocusRef.current;
        if (focusId && geometryRef.current?.positions[focusId]) focusNode(focusId);
        else if (fitRequestedRef.current) fitAll(FIT_MS);
        fitRequestedRef.current = false;
      });
    return () => {
      cancelled = true;
    };
  }, [
    animateTo,
    endMorph,
    fitAll,
    focusNode,
    layoutState,
    nodeAppearance,
    nodes,
    placements,
    rankFilter,
    reveal,
    setFlowEdges,
    setFlowNodes,
    startMorph,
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
    const ringArmIds = ringArmIdsFor(unverifiedRakeArmsRef.current, lineage);
    setFlowEdges((current) =>
      current.map((edge) => {
        const data = edge.data as CladogramEdgeData | undefined;
        const onLineage = lineage.edges.has(edge.id);
        const className = edgeClass(Boolean(data?.override), onLineage);
        const zIndex = edgeZIndex(onLineage);
        const unverifiedRing = ringArmIds.has(edge.id) || undefined;
        if (edge.className === className && edge.zIndex === zIndex && data?.unverifiedRing === unverifiedRing) {
          return edge;
        }
        return { ...edge, className, zIndex, data: data && { ...data, unverifiedRing } };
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
      if (event.key === 'f' || event.key === 'F') fitView(FIT_MS);
      else if (event.key === '+' || event.key === '=') zoomBy(ZOOM_STEP);
      else if (event.key === '-' || event.key === '_') zoomBy(1 / ZOOM_STEP);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fitView, zoomBy]);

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

  // Enter or Space on a focused card selects it, as a click does. Focus sits on
  // React Flow's wrapper around the card, so the key is caught as it bubbles up
  // to the canvas; keys on the card's collapse button, another target, stay its own.
  const onCanvasKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if ((event.key !== 'Enter' && event.key !== ' ') || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.classList.contains('react-flow__node-phylla')) return;
      const id = target.dataset.id;
      if (!id) return;
      // Space would scroll.
      event.preventDefault();
      selectNode(id);
    },
    [selectNode]
  );

  // A real pan or zoom by the user takes over from a running animation. React
  // Flow also reports our own controlled-viewport syncs here, with a plain
  // `{ sync: true }` object instead of a DOM event, and those must not stop it.
  const onMoveStart: OnMoveStart = useCallback(
    (event) => {
      if (event instanceof Event) stopAnimation();
    },
    [stopAnimation]
  );

  // Once the user moves the view, a focus or a fit still waiting for its layout
  // is dropped, and a relayout being revealed keeps their view instead of re-framing.
  const onMove: OnMove = useCallback((event) => {
    if (!(event instanceof Event)) return;
    pendingFocusRef.current = null;
    fitRequestedRef.current = false;
    userMovedRef.current = true;
  }, []);

  // The legend keys only the encodings the canvas draws right now. From afar
  // the coverage marks, the filter cues and an unverified rake's ring are not
  // drawn (canvas.css): such a rake is drawn, and keyed, as a rake. A lone
  // child's coverage mark shows only from the zoom that draws it (syncEdgeScale).
  const near = viewport.zoom >= LOD_NEAR_ZOOM;
  const loneCoverageShown = edgeScaleFor(viewport.zoom) <= LONE_COVERAGE_EDGE_SCALE;
  const legend = useMemo(() => {
    const keys: LegendKeys = {
      solid: false,
      dashed: false,
      rake: false,
      unverified: false,
      coverage: false,
      filtered: false,
      collapsed: false,
      override: false
    };
    // Rakes, whose arms the rake and unverified keys explain instead of the solid one.
    const rakes = new Set<string>();
    for (const node of flowNodes) {
      const data = node.data as Partial<PhyllaNodeData>;
      if (data.fork?.shape === 'rake') {
        rakes.add(node.id);
        if (near && data.fork.status === 'unverified') keys.unverified = true;
        else keys.rake = true;
      }
      // As the card draws its markers: a collapse's wedge wins over the filter cue.
      if (data.collapsed && (data.hiddenCount ?? 0) > 0) keys.collapsed = true;
      else if (near && (data.filteredCount ?? 0) > 0) keys.filtered = true;
    }
    for (const edge of flowEdges) {
      const data = edge.data as Partial<CladogramEdgeData> | undefined;
      // A rake's arms are solid, but the rake key says what they mean.
      if (data?.stroke === 'solid' && !data.dashed && !rakes.has(edge.source)) keys.solid = true;
      if (data?.dashed) keys.dashed = true;
      if (near && data?.coverage && (loneCoverageShown || !data.coverage.lone)) keys.coverage = true;
      if (data?.override) keys.override = true;
    }
    return keys;
  }, [flowEdges, flowNodes, near, loneCoverageShown]);

  return (
    <section
      ref={canvasRef}
      className={`tree-canvas tree-canvas--poster tree-canvas--${nodeAppearance}`}
      aria-label="Albero filogenetico"
      data-junction-corridors={junctionCorridorCount}
      data-motion={motion ?? undefined}
      data-lod={viewport.zoom < LOD_NEAR_ZOOM ? 'far' : 'near'}
      data-focus={focusOnCanvas ? 'on' : undefined}
      onKeyDown={onCanvasKeyDown}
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
        onMove={onMove}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        zoomOnScroll={false}
        zoomOnDoubleClick={false}
        panOnScroll
        panOnScrollSpeed={1}
        preventScrolling
        nodesConnectable={false}
        deleteKeyCode={null}
        // The app's selection (selectedNodeId) is the only one: React Flow's
        // would draw rings and raise cards the rest of the canvas knows nothing of.
        elementsSelectable={false}
        edgesFocusable={false}
        // Cards keep one stacking level (see CONTENT_NODE_Z_INDEX).
        elevateNodesOnSelect={false}
        ariaLabelConfig={ARIA_LABEL_CONFIG}
        onlyRenderVisibleElements
        proOptions={{ hideAttribution: true }}
      >
        {/* Over the tree, under React Flow's panels (the minimap). */}
        <div className="canvas-veil" data-motion={veiled ? 'fading' : undefined} aria-hidden="true" />
        <LayoutMeasuredProbe onMeasured={reveal} />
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
        onFit={() => fitView(FIT_MS)}
        onToggleMinimap={() => setMinimapOpen(!minimapOpen)}
      />
      {Object.values(legend).some(Boolean) && (
        // role="list" survives list-style: none in WebKit. The keys repeat what
        // the rows say, so assistive technology reads the rows alone.
        <ul
          className="cladogram-legend"
          role="list"
          aria-label="Legenda del cladogramma"
          style={{ '--legend-key-width': `${LEGEND_KEY_WIDTH}px` } as React.CSSProperties}
        >
          {legend.solid && (
            <li className="cladogram-legend__solid">
              <span className="cladogram-legend__swatch" aria-hidden="true">
                <LegendSwatch dashed={false} strokeWidth={EDGE_WIDTH} />
              </span>
              <span>{SOLID_BRANCH_LEGEND}</span>
            </li>
          )}
          {legend.dashed && (
            <li className="cladogram-legend__dashed">
              <span className="cladogram-legend__swatch" aria-hidden="true">
                <LegendSwatch dashed strokeWidth={EDGE_WIDTH} />
              </span>
              <span>{DASHED_BRANCH_LEGEND}</span>
            </li>
          )}
          {legend.rake && (
            <li className="cladogram-legend__rake">
              <span className="cladogram-legend__swatch" aria-hidden="true">
                <RakeSwatch />
              </span>
              <span>{RAKE_LEGEND}</span>
            </li>
          )}
          {legend.unverified && (
            <li className="cladogram-legend__unverified">
              <span className="cladogram-legend__swatch" aria-hidden="true">
                <RakeSwatch ring />
              </span>
              <span>{UNVERIFIED_LEGEND}</span>
            </li>
          )}
          {legend.coverage && (
            <li className="cladogram-legend__coverage">
              <span className="cladogram-legend__swatch" aria-hidden="true">
                <CoverageSwatch />
              </span>
              <span>{COVERAGE_LEGEND}</span>
            </li>
          )}
          {legend.filtered && (
            <li className="cladogram-legend__filtered">
              <span className="cladogram-legend__swatch cladogram-legend__cue" aria-hidden="true">
                <FilterFunnel />
                <span>+N</span>
              </span>
              <span>{FILTERED_LEGEND}</span>
            </li>
          )}
          {legend.collapsed && (
            <li className="cladogram-legend__collapsed">
              <span className="cladogram-legend__swatch cladogram-legend__cue" aria-hidden="true">
                <CollapsedWedge appearance="compact" />
                <span>+N</span>
              </span>
              <span>{COLLAPSED_LEGEND}</span>
            </li>
          )}
          {legend.override && (
            <li className="cladogram-legend__override">
              <span className="cladogram-legend__swatch" aria-hidden="true">
                <LegendSwatch dashed={false} strokeWidth={OVERRIDE_EDGE_WIDTH} capWidth={FORCED_OVERRIDE_EDGE_WIDTH} />
              </span>
              <span>{OVERRIDE_BRANCH_LEGEND}</span>
            </li>
          )}
        </ul>
      )}
      {layoutPending && (
        <div className="canvas-state" role="status">
          <LoaderCircle className="spin" size={15} /> Calcolo del layout…
        </div>
      )}
      {viewEmpty && rankFilter && !layoutPending && !layoutError && (
        <div className="canvas-state canvas-state--empty" role="status">
          <FilterX size={15} aria-hidden="true" />
          <span>
            {viewEmpty === 'collapsed'
              ? `I taxa di rango ${rankLabel(rankFilter)} sono tutti nei rami compressi.`
              : `Nessun taxon di rango ${rankLabel(rankFilter)} nel poster.`}
          </span>
          {/* The rank's taxa are there, behind collapses: expanding brings them back under the filter. */}
          {viewEmpty === 'collapsed' && (
            <button type="button" className="canvas-state__action" onClick={expandAllToFit}>
              Espandi tutto
            </button>
          )}
          <button type="button" className="canvas-state__action" onClick={() => setRankFilter(null)}>
            Mostra tutti i ranghi
          </button>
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
