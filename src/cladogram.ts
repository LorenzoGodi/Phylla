import type { AnchorBox } from './edgePath';
import { normalizeRank } from './ranks';
import type { NodeAppearance, Placement, RankDefinition, ScientificNode } from './types';
import { SOURCE_BACKED_RESOLUTIONS, type ResolutionTree, type SourceBackedResolution } from './scientific-resolutions';

export type VisualResolutionStatus = 'source_backed' | 'unresolved';
export type VisualBranchCompleteness = 'complete' | 'partial';

export interface VisualNode extends ScientificNode {
  visualOnly?: boolean;
  visualOriginId?: string;
  visualResolutionStatus?: VisualResolutionStatus;
  visualBranchCompleteness?: VisualBranchCompleteness;
}

export interface VisualPlacement extends Placement {
  visualOnly?: boolean;
  originalPlacementId?: string;
  /**
   * Placements into anonymous nodes the canvas passes through (see
   * `withoutPassThroughs`), merged into this arm, from the top down.
   */
  absorbedPlacementIds?: string[];
  visualResolutionStatus?: VisualResolutionStatus;
  visualBranchCompleteness?: VisualBranchCompleteness;
  resolutionSource?: SourceBackedResolution['source'];
}

export interface BinaryCladogram {
  nodes: VisualNode[];
  placements: VisualPlacement[];
}

export interface CladogramGeometry {
  positions: Record<string, { x: number; y: number }>;
  /** Effective width of every card. Junctions intentionally stay at 1 px. */
  nodeWidths: Record<string, number>;
  /**
   * Every rectangle reserved by the solver, including unpainted backbone and
   * post-genus columns. Vertical branches must never enter these intervals.
   */
  occupiedColumns: OccupiedColumnGeometry[];
  /** Painted Poster bands only (CLASSE through GENERE, inclusive). */
  rankBands: RankBandGeometry[];
  junctionCorridors: JunctionCorridor[];
  metrics: LayoutMetrics;
}

export const CLADOGRAM_JUNCTION_SIZE = 1;
/** Corridor key of the unpainted region after the last formal rank. */
export const TRAILING_RANK_KEY = 'oltre-ultimo-rango';

export type CladogramLayoutErrorCode =
  'multiple-parents' | 'no-root' | 'no-aligned-ranks' | 'unreachable' | 'cycle' | 'not-rightward' | 'unknown';

/** A solver failure as plain data, so it can cross the worker boundary. */
export interface CladogramLayoutIssue {
  code: CladogramLayoutErrorCode;
  message: string;
  parentId?: string;
  childId?: string;
  /** For a junction child: the card below it that sits furthest left. */
  descendantId?: string;
  nodeIds?: string[];
}

/** Thrown by the solver so callers can name the taxa involved instead of ids. */
export class CladogramLayoutError extends Error {
  readonly issue: CladogramLayoutIssue;

  constructor(issue: CladogramLayoutIssue) {
    super(issue.message);
    this.name = 'CladogramLayoutError';
    this.issue = issue;
  }
}

export function layoutIssueOf(error: unknown): CladogramLayoutIssue {
  if (error instanceof CladogramLayoutError) return error.issue;
  return { code: 'unknown', message: error instanceof Error ? error.message : 'Layout non disponibile' };
}

export interface LayoutMetrics {
  appearance: NodeAppearance;
  cardWidth: number;
  cardHeight: number;
  bandPadding: number;
  rowGap: number;
  corridorMargin: number;
  corridorLanePitch: number;
  minimumGutter: number;
}

export interface RankBandGeometry {
  key: string;
  label: string;
  color: string;
  chip: string;
  index: number;
  x: number;
  width: number;
  left: number;
  right: number;
}

export interface OccupiedColumnGeometry {
  key: string;
  rankKey: string | null;
  index: number;
  x: number;
  width: number;
  left: number;
  right: number;
  nodeIds: string[];
  visible: boolean;
}

export interface JunctionCorridor {
  id: string;
  beforeRankKey: string;
  left: number;
  right: number;
  centerX: number;
  laneXs: number[];
  junctionIds: string[];
}

const METRICS: Record<NodeAppearance, LayoutMetrics> = {
  compact: {
    appearance: 'compact',
    cardWidth: 148,
    cardHeight: 36,
    bandPadding: 16,
    rowGap: 56,
    corridorMargin: 36,
    corridorLanePitch: 30,
    minimumGutter: 72
  },
  detailed: {
    appearance: 'detailed',
    cardWidth: 244,
    cardHeight: 164,
    bandPadding: 16,
    rowGap: 172,
    corridorMargin: 44,
    corridorLanePitch: 36,
    minimumGutter: 88
  }
};

export function layoutMetricsFor(appearance: NodeAppearance): LayoutMetrics {
  return { ...METRICS[appearance] };
}

/**
 * Deterministic text measurement for the Web Worker, where DOM/canvas font
 * metrics are unavailable. Values deliberately err on the generous side so a
 * canonical name is not ellipsised after the corresponding width is applied
 * to the card by React Flow.
 */
export function estimateCanonicalNameCardWidth(name: string | null, appearance: NodeAppearance): number {
  const metrics = METRICS[appearance];
  if (!name) return metrics.cardWidth;

  let em = 0;
  for (const glyph of Array.from(name.normalize('NFC'))) {
    if (/\p{Mark}/u.test(glyph)) continue;
    if (/\s/u.test(glyph)) em += 0.38;
    // Narrow glyphs. A '1' is not one of them: the card fonts give it about
    // 0.47 em, so it counts as a digit.
    else if (/[ilI|.,'`’]/u.test(glyph)) em += 0.38;
    else if (/[MW@%&ÆŒ]/u.test(glyph)) em += 1;
    // The widest lowercase letters: about 0.85 em in the card fonts, where the
    // default below would lose 2 px per letter (Cinnamomum, maxima).
    else if (/[mw]/u.test(glyph)) em += 0.86;
    else if (/[-_/():;]/u.test(glyph)) em += 0.48;
    else if (/\p{Lu}/u.test(glyph)) em += 0.78;
    else if (/\p{N}/u.test(glyph)) em += 0.64;
    else em += 0.64;
  }

  const fontSize = appearance === 'compact' ? 10.5 : 14;
  // Compact cards spend 40 px on the stripe, border and padding (the right
  // padding holds the collapse chevron) and keep 8 px spare, because the table
  // above only approximates the system font. Detailed cards also reserve the
  // verification icon and title-row gap.
  const chrome = appearance === 'compact' ? 48 : 76;
  return Math.max(metrics.cardWidth, Math.ceil(em * fontSize + chrome));
}

const syntheticPlacement = (
  id: string,
  parentId: string,
  childId: string,
  order: number,
  createdAt: string,
  resolutionStatus?: VisualResolutionStatus,
  resolutionSource?: SourceBackedResolution['source'],
  branchCompleteness?: VisualBranchCompleteness
): VisualPlacement => ({
  id,
  parentId,
  childId,
  order,
  status: 'active',
  sourceIds: [],
  createdAt,
  visualOnly: true,
  visualResolutionStatus: resolutionStatus,
  visualBranchCompleteness: branchCompleteness,
  resolutionSource
});

function sameCanonicalNames(
  placements: Placement[],
  nodeById: ReadonlyMap<string, ScientificNode>,
  expected: readonly string[]
) {
  const actual = placements.map((placement) => nodeById.get(placement.childId)?.canonicalName ?? '').sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((name, index) => name === wanted[index]);
}

interface ForkRule {
  sourceBacked: SourceBackedResolution | undefined;
  resolution: VisualResolutionStatus | null;
  completeness: VisualBranchCompleteness;
  hiddenChildCount: number;
}

/**
 * The one rule for how a parent's drawn children fork. A fork is complete only
 * for an anonymous clade with exactly its two active children: a named fork
 * stays partial until a source certifies its child set, even when OpenTree
 * resolves it. OpenTree resolves only a fork that draws every active child.
 */
function classifyFork(
  parent: ScientificNode,
  childPlacements: Placement[],
  activeChildIds: ReadonlySet<string> | undefined,
  nodeById: ReadonlyMap<string, ScientificNode>
): ForkRule {
  const visibleChildIds = new Set(childPlacements.map((placement) => placement.childId));
  const fullChildIds = activeChildIds ?? visibleChildIds;
  const hasAllActiveChildren =
    visibleChildIds.size === fullChildIds.size && [...visibleChildIds].every((childId) => fullChildIds.has(childId));
  const sourceBacked = hasAllActiveChildren
    ? SOURCE_BACKED_RESOLUTIONS.find(
        (candidate) =>
          candidate.parentCanonicalName === parent.canonicalName &&
          sameCanonicalNames(childPlacements, nodeById, candidate.childCanonicalNames)
      )
    : undefined;
  return {
    sourceBacked,
    resolution: sourceBacked ? 'source_backed' : childPlacements.length > 2 ? 'unresolved' : null,
    completeness: hasAllActiveChildren && parent.kind === 'branch' && fullChildIds.size === 2 ? 'complete' : 'partial',
    hiddenChildCount: [...fullChildIds].filter((childId) => !visibleChildIds.has(childId)).length
  };
}

/**
 * One arm for the placements into and out of an anonymous node the canvas
 * passes through. It takes the incoming placement's place in its parent's fork
 * (order, completeness, resolution) and the outgoing one's id and child, so the
 * edge and the lineage stay the child's; the incoming id is kept as absorbed.
 * It is a local override when either placement is.
 */
function mergeThrough(arm: VisualPlacement, child: VisualPlacement): VisualPlacement {
  return {
    ...child,
    parentId: arm.parentId,
    order: arm.order,
    status: arm.status === 'local_override' ? arm.status : child.status,
    originalPlacementId: child.originalPlacementId ?? child.id,
    absorbedPlacementIds: [
      ...(arm.absorbedPlacementIds ?? []),
      arm.originalPlacementId ?? arm.id,
      ...(child.absorbedPlacementIds ?? [])
    ],
    visualResolutionStatus: arm.visualResolutionStatus,
    visualBranchCompleteness: arm.visualBranchCompleteness,
    resolutionSource: arm.resolutionSource
  };
}

/**
 * Removes the anonymous nodes among `anonymousIds` that do not fork. One with no
 * child is dropped with the placement into it, which can leave its anonymous
 * parent childless in turn. With `mergeSingleChild`, one with a single child is
 * passed through (see `mergeThrough`); a root one is dropped and its child
 * becomes a root. A node with two parents, or a two-node cycle, is left for the
 * solver to name.
 */
function withoutPassThroughs(
  anonymousIds: ReadonlySet<string>,
  placements: VisualPlacement[],
  mergeSingleChild: boolean
): { placements: VisualPlacement[]; removedIds: Set<string> } {
  const into = new Map<string, VisualPlacement[]>();
  const out = new Map<string, VisualPlacement[]>();
  for (const placement of placements) {
    into.set(placement.childId, [...(into.get(placement.childId) ?? []), placement]);
    out.set(placement.parentId, [...(out.get(placement.parentId) ?? []), placement]);
  }
  const swap = (lists: Map<string, VisualPlacement[]>, key: string, from: VisualPlacement, to?: VisualPlacement) => {
    const list = lists.get(key) ?? [];
    lists.set(key, to ? list.map((item) => (item === from ? to : item)) : list.filter((item) => item !== from));
  };
  // The latest version of a placement by id, or null once it is gone.
  const latest = new Map<string, VisualPlacement | null>();
  const removedIds = new Set<string>();
  const pending = [...anonymousIds];
  while (pending.length) {
    const id = pending.pop()!;
    if (removedIds.has(id)) continue;
    const arms = into.get(id) ?? [];
    const children = out.get(id) ?? [];
    if (arms.length > 1 || children.length > 1 || (children.length === 1 && !mergeSingleChild)) continue;
    const [arm] = arms;
    const [child] = children;
    if (arm && child && arm.parentId === child.childId) continue;
    removedIds.add(id);
    into.delete(id);
    out.delete(id);
    if (arm && child) {
      const merged = mergeThrough(arm, child);
      swap(out, arm.parentId, arm, merged);
      swap(into, child.childId, child, merged);
      latest.set(arm.id, null);
      latest.set(child.id, merged);
    } else if (arm) {
      swap(out, arm.parentId, arm);
      latest.set(arm.id, null);
      if (anonymousIds.has(arm.parentId)) pending.push(arm.parentId);
    } else if (child) {
      swap(into, child.childId, child);
      latest.set(child.id, null);
    }
  }
  return {
    placements: placements.flatMap((placement) => {
      const current = latest.has(placement.id) ? latest.get(placement.id) : placement;
      return current ? [current] : [];
    }),
    removedIds
  };
}

interface TopologyOptions {
  /** Every active placement, when `scientificPlacements` are a view of them. */
  allActivePlacements?: Placement[];
  /** Every node, when `scientificNodes` are a view of them: tells hidden anonymous nodes apart. */
  allNodes?: ScientificNode[];
}

interface DrawnTopology {
  nodes: ScientificNode[];
  placements: VisualPlacement[];
  /** Every active child of each node in the same topology: what a fork is complete against. */
  allChildren: Map<string, Set<string>>;
}

/**
 * The scientific nodes and placements the canvas draws, where an anonymous node
 * is drawn only as a fork. First in every active placement: an anonymous node
 * left with a single child (by a move) is passed through, one left with none is
 * dropped, so each fork is classified against the same children in every view.
 * Then an anonymous node the view leaves without children is not drawn either.
 * One the view leaves with a single child is passed through only once the forks
 * are drawn (see `buildBinaryCladogram`): its parent's fork is classified with
 * the node itself, as the active placements still hold it.
 */
function drawnTopology(
  scientificNodes: ScientificNode[],
  scientificPlacements: Placement[],
  options: TopologyOptions
): DrawnTopology {
  const anonymousIds = new Set(
    (options.allNodes ?? scientificNodes).filter((node) => node.kind === 'branch').map((node) => node.id)
  );
  const active = withoutPassThroughs(anonymousIds, options.allActivePlacements ?? scientificPlacements, true);
  const allChildren = new Map<string, Set<string>>();
  for (const placement of active.placements) {
    const ids = allChildren.get(placement.parentId) ?? new Set<string>();
    allChildren.set(placement.parentId, ids.add(placement.childId));
  }
  const nodeIds = new Set(scientificNodes.filter((node) => !active.removedIds.has(node.id)).map((node) => node.id));
  // A merged arm is drawn when the view draws every placement it stands for.
  const shownIds = new Set(scientificPlacements.map((placement) => placement.id));
  const shown = withoutPassThroughs(
    new Set([...anonymousIds].filter((id) => nodeIds.has(id))),
    active.placements.filter(
      (placement) =>
        nodeIds.has(placement.parentId) &&
        nodeIds.has(placement.childId) &&
        [placement.id, ...(placement.absorbedPlacementIds ?? [])].every((id) => shownIds.has(id))
    ),
    false
  );
  return {
    nodes: scientificNodes.filter((node) => nodeIds.has(node.id) && !shown.removedIds.has(node.id)),
    placements: shown.placements,
    allChildren
  };
}

/** What the fork below a scientific node says, in the terms the canvas draws it with. */
export interface ForkDescription {
  /** Children drawn below the parent: two or more. */
  childCount: number;
  /** Active children the current view leaves out (a rank filter). */
  hiddenChildCount: number;
  resolution: VisualResolutionStatus | null;
  completeness: VisualBranchCompleteness;
  source: SourceBackedResolution['source'] | null;
  supportingStudies: number | null;
}

/**
 * Describes the fork `buildBinaryCladogram` draws below `parentId` from the same
 * inputs (the visible nodes and placements, every active placement and every
 * node), or returns null when fewer than two children are drawn there.
 */
export function describeFork(
  parentId: string,
  scientificNodes: ScientificNode[],
  scientificPlacements: Placement[],
  options: TopologyOptions = {}
): ForkDescription | null {
  const drawn = drawnTopology(scientificNodes, scientificPlacements, options);
  const nodeById = new Map(drawn.nodes.map((node) => [node.id, node]));
  const parent = nodeById.get(parentId);
  if (!parent) return null;
  const childPlacements = drawn.placements.filter(
    (placement) => placement.parentId === parentId && nodeById.has(placement.childId)
  );
  if (childPlacements.length < 2) return null;
  const fork = classifyFork(parent, childPlacements, drawn.allChildren.get(parentId), nodeById);
  const source = fork.sourceBacked?.source ?? null;
  return {
    childCount: childPlacements.length,
    hiddenChildCount: fork.hiddenChildCount,
    resolution: fork.resolution,
    completeness: fork.completeness,
    source,
    supportingStudies: source?.supportingStudies ?? null
  };
}

/**
 * Expands every multifurcation into deterministic, display-only junctions.
 * Original placements remain represented by the final arm leading to their
 * child, while the persisted scientific topology is never mutated. Anonymous
 * nodes are drawn only where they fork: an arm passing through one also
 * stands for the placements in its `absorbedPlacementIds`.
 */
export function buildBinaryCladogram(
  scientificNodes: ScientificNode[],
  scientificPlacements: Placement[],
  options: TopologyOptions = {}
): BinaryCladogram {
  const drawn = drawnTopology(scientificNodes, scientificPlacements, options);
  const nodeIds = new Set(drawn.nodes.map((node) => node.id));
  const nodeById = new Map(drawn.nodes.map((node) => [node.id, node]));
  const allChildren = drawn.allChildren;
  const children = new Map<string, VisualPlacement[]>();
  for (const placement of drawn.placements) {
    if (!nodeIds.has(placement.parentId) || !nodeIds.has(placement.childId)) continue;
    const list = children.get(placement.parentId) ?? [];
    list.push(placement);
    children.set(placement.parentId, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  const nodes: VisualNode[] = drawn.nodes.map((node) => ({ ...node }));
  const visualNodeById = new Map(nodes.map((node) => [node.id, node]));
  const placements: VisualPlacement[] = [];

  for (const parent of drawn.nodes) {
    const childPlacements = children.get(parent.id) ?? [];
    if (childPlacements.length <= 1) {
      for (const placement of childPlacements) {
        placements.push({ ...placement, originalPlacementId: placement.id });
      }
      continue;
    }

    let junctionCounter = 0;
    const createJunction = (
      resolutionStatus?: VisualResolutionStatus,
      branchCompleteness?: VisualBranchCompleteness
    ): VisualNode => {
      const id = `visual-split:${parent.id}:${junctionCounter++}`;
      const junction: VisualNode = {
        id,
        kind: 'branch',
        rank: null,
        canonicalName: null,
        authorship: null,
        commonNames: [],
        note: null,
        verificationStatus: resolutionStatus === 'source_backed' ? 'verified_source' : 'legacy_review',
        externalIds: {},
        sourceIds: [],
        createdAt: parent.createdAt,
        updatedAt: parent.updatedAt,
        visualOnly: true,
        visualOriginId: parent.id,
        visualResolutionStatus: resolutionStatus,
        visualBranchCompleteness: branchCompleteness
      };
      nodes.push(junction);
      return junction;
    };

    const connectLadder = (
      junctionId: string,
      remaining: Placement[],
      level: number,
      branchCompleteness: VisualBranchCompleteness
    ): void => {
      const first = remaining[0];
      placements.push({
        ...first,
        parentId: junctionId,
        order: 0,
        originalPlacementId: first.id,
        visualResolutionStatus: 'unresolved',
        visualBranchCompleteness: branchCompleteness
      });
      if (remaining.length === 2) {
        const second = remaining[1];
        placements.push({
          ...second,
          parentId: junctionId,
          order: 1,
          originalPlacementId: second.id,
          visualResolutionStatus: 'unresolved',
          visualBranchCompleteness: branchCompleteness
        });
        return;
      }
      const next = createJunction('unresolved', branchCompleteness);
      placements.push(
        syntheticPlacement(
          `visual-continuation:${parent.id}:${level}`,
          junctionId,
          next.id,
          1,
          parent.createdAt,
          'unresolved',
          undefined,
          branchCompleteness
        )
      );
      connectLadder(next.id, remaining.slice(1), level + 1, branchCompleteness);
    };

    const {
      sourceBacked,
      completeness: branchCompleteness,
      resolution
    } = classifyFork(parent, childPlacements, allChildren.get(parent.id), nodeById);

    const connectResolvedTree = (
      junctionId: string,
      tree: ResolutionTree,
      sourceRecord: SourceBackedResolution,
      path: string
    ): void => {
      if (typeof tree === 'string') {
        const original = childPlacements.find((placement) => nodeById.get(placement.childId)?.canonicalName === tree);
        if (!original) throw new Error(`Risoluzione OpenTree incompleta per ${parent.canonicalName}: ${tree}`);
        placements.push({
          ...original,
          parentId: junctionId,
          order: path.endsWith(':0') ? 0 : 1,
          originalPlacementId: original.id,
          visualResolutionStatus: 'source_backed',
          visualBranchCompleteness: branchCompleteness,
          resolutionSource: sourceRecord.source
        });
        return;
      }
      tree.forEach((branch, index) => {
        const branchPath = `${path}:${index}`;
        if (typeof branch === 'string') {
          connectResolvedTree(junctionId, branch, sourceRecord, branchPath);
          return;
        }
        const next = createJunction('source_backed', branchCompleteness);
        placements.push(
          syntheticPlacement(
            `visual-resolved:${parent.id}:${branchPath}`,
            junctionId,
            next.id,
            index,
            parent.createdAt,
            'source_backed',
            sourceRecord.source,
            branchCompleteness
          )
        );
        connectResolvedTree(next.id, branch, sourceRecord, branchPath);
      });
    };

    if (sourceBacked) {
      const rootJunction = parent.kind === 'branch' ? parent : createJunction('source_backed', branchCompleteness);
      const visualParent = visualNodeById.get(parent.id);
      if (visualParent && parent.kind === 'branch') {
        visualParent.visualResolutionStatus = 'source_backed';
        visualParent.visualBranchCompleteness = branchCompleteness;
      }
      if (parent.kind !== 'branch') {
        placements.push(
          syntheticPlacement(`visual-trunk:${parent.id}`, parent.id, rootJunction.id, 0, parent.createdAt)
        );
      }
      connectResolvedTree(rootJunction.id, sourceBacked.tree, sourceBacked, 'root');
      continue;
    }

    const isPolytomy = resolution === 'unresolved';

    if (parent.kind === 'branch') {
      const visualParent = visualNodeById.get(parent.id);
      if (visualParent) {
        visualParent.visualBranchCompleteness = branchCompleteness;
        // An anonymous polytomy is itself a junction its children fork from, so
        // it is marked, as an anonymous source-backed parent is the root of its
        // resolution above.
        if (isPolytomy) visualParent.visualResolutionStatus = 'unresolved';
      }
      if (isPolytomy) {
        connectLadder(parent.id, childPlacements, 0, branchCompleteness);
      } else {
        for (const placement of childPlacements) {
          placements.push({
            ...placement,
            originalPlacementId: placement.id,
            visualBranchCompleteness: branchCompleteness
          });
        }
      }
    } else {
      const rootJunction = createJunction(isPolytomy ? 'unresolved' : undefined, branchCompleteness);
      placements.push(syntheticPlacement(`visual-trunk:${parent.id}`, parent.id, rootJunction.id, 0, parent.createdAt));
      if (isPolytomy) {
        connectLadder(rootJunction.id, childPlacements, 0, branchCompleteness);
      } else {
        for (const placement of childPlacements) {
          placements.push({
            ...placement,
            parentId: rootJunction.id,
            originalPlacementId: placement.id,
            visualBranchCompleteness: branchCompleteness
          });
        }
      }
    }
  }

  // An anonymous node the view leaves with a single child is passed through
  // only now: its parent's fork is classified with it, hidden children included,
  // and the merged arm is drawn as that fork's arm.
  const passedThrough = withoutPassThroughs(
    new Set(drawn.nodes.filter((node) => node.kind === 'branch').map((node) => node.id)),
    placements,
    true
  );
  return {
    nodes: nodes.filter((node) => !passedThrough.removedIds.has(node.id)),
    placements: passedThrough.placements
  };
}

export function cladogramNodeWidth(
  node: ScientificNode,
  metrics = METRICS.detailed,
  nodeWidths?: Readonly<Record<string, number>>
): number {
  return node.kind === 'branch' ? CLADOGRAM_JUNCTION_SIZE : (nodeWidths?.[node.id] ?? metrics.cardWidth);
}

export function cladogramNodeHeight(node: ScientificNode, metrics = METRICS.detailed): number {
  return node.kind === 'branch' ? CLADOGRAM_JUNCTION_SIZE : metrics.cardHeight;
}

/**
 * The box edges anchor to (see `cladogramAnchors`), with the same sizes the canvas
 * gives the rendered card, so the drawn branches and the tests share one geometry.
 */
export function cladogramAnchorBox(
  node: ScientificNode,
  position: { x: number; y: number },
  metrics: LayoutMetrics,
  nodeWidths?: Readonly<Record<string, number>>
): AnchorBox {
  return {
    x: position.x,
    y: position.y,
    width: cladogramNodeWidth(node, metrics, nodeWidths),
    height: cladogramNodeHeight(node, metrics),
    junction: node.kind === 'branch'
  };
}

/**
 * Poster column of a node: the index of its formal rank from CLASSE onwards,
 * or null for flexible nodes (clades, junctions, unknown or higher ranks) that
 * the solver slots between the aligned columns. Shared with the placement
 * validator so both agree on where a subtree can be drawn. Ranks stored in a
 * source's vocabulary ('species') are read as their Poster key ('specie').
 */
export function createAlignedIndex(ranks: RankDefinition[]): (node: ScientificNode) => number | null {
  const rankIndex = new Map(ranks.map((rank) => [rank.key, rank.index]));
  const alignedIndexes = ranks.filter((rank) => rank.index >= 2).map((rank) => rank.index);
  const classIndex = rankIndex.get('classe') ?? (alignedIndexes.length ? Math.min(...alignedIndexes) : 2);
  return (node) => {
    // Angiosperme is the editorial anchor of the CLASSE column in the source
    // poster. This is a visual placement only: its scientific rank remains
    // `clade` everywhere else in the application.
    if (node.canonicalName === 'Angiosperme') return classIndex;
    if (node.kind === 'branch' || node.kind === 'clade' || !node.rank) return null;
    const { rank, kind } = normalizeRank(node.rank);
    if (kind === 'clade') return null;
    const index = rankIndex.get(rank);
    return index != null && index >= 2 ? index : null;
  };
}

/**
 * Computes a planar Poster tree. Every card lives in an occupied band and
 * every vertical split lives in a neutral corridor between occupied bands.
 * Independent junctions may share a lane; sequential junctions use ordered,
 * symmetric lanes centred inside their corridor.
 *
 * Flexible cards take backbone columns by how many flexible cards lie above
 * them in the same backbone region; junctions do not count, so the cards below
 * one fork line up. Each junction sits in the corridor just before the first
 * column that holds one of its cards (the rank column when they are all
 * aligned), next to its children rather than to its parent.
 *
 * A flexible node never targets a column at or before its nearest aligned
 * ancestor, so collapsing or filtering a clade cannot pull its bracket to the
 * left of the card it hangs from. Flexible nodes below the last formal rank
 * use a trailing, unpainted region after it. Failures throw a
 * `CladogramLayoutError` that names the placement or nodes involved.
 */
export function calculateCladogramGeometry(input: {
  appearance: NodeAppearance;
  nodes: ScientificNode[];
  placements: Placement[];
  ranks: RankDefinition[];
}): CladogramGeometry {
  const metrics = layoutMetricsFor(input.appearance);
  const nodeById = new Map(input.nodes.map((node) => [node.id, node]));
  const children = new Map<string, string[]>();
  const parent = new Map<string, string>();
  const childIds = new Set<string>();
  for (const placement of [...input.placements].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))) {
    if (!nodeById.has(placement.parentId) || !nodeById.has(placement.childId)) continue;
    if (parent.has(placement.childId)) {
      throw new CladogramLayoutError({
        code: 'multiple-parents',
        message: `Più genitori visuali per ${placement.childId}`,
        parentId: placement.parentId,
        childId: placement.childId
      });
    }
    parent.set(placement.childId, placement.parentId);
    childIds.add(placement.childId);
    const list = children.get(placement.parentId) ?? [];
    list.push(placement.childId);
    children.set(placement.parentId, list);
  }
  const roots = input.nodes.filter((node) => !childIds.has(node.id));
  if (!roots.length && input.nodes.length) {
    throw new CladogramLayoutError({ code: 'no-root', message: 'Il cladogramma non contiene una radice' });
  }
  // With one parent per node, a cycle can never be reached from a root. Reject
  // such nodes here instead of leaving them without a position.
  const reachable = new Set<string>();
  const reachStack = roots.map((root) => root.id);
  while (reachStack.length) {
    const id = reachStack.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    reachStack.push(...(children.get(id) ?? []));
  }
  if (reachable.size < input.nodes.length) {
    const nodeIds = input.nodes.filter((node) => !reachable.has(node.id)).map((node) => node.id);
    throw new CladogramLayoutError({
      code: 'unreachable',
      message: `Nodi non collegati alla radice: ${nodeIds.join(', ')}`,
      nodeIds
    });
  }

  const rankIndex = new Map(input.ranks.map((rank) => [rank.key, rank.index]));
  const alignedRanks = input.ranks.filter((rank) => rank.index >= 2).sort((a, b) => a.index - b.index);
  if (!alignedRanks.length && input.nodes.length) {
    throw new CladogramLayoutError({ code: 'no-aligned-ranks', message: 'Il Poster non contiene ranghi allineabili' });
  }
  const firstAlignedIndex = alignedRanks[0]?.index ?? 2;
  const lastAlignedIndex = alignedRanks.at(-1)?.index ?? firstAlignedIndex;
  // Unpainted region after the last formal rank, for flexible nodes that hang
  // below it (e.g. an unranked taxon added under a cultivar).
  const trailingIndex = lastAlignedIndex + 1;
  const classIndex = rankIndex.get('classe') ?? firstAlignedIndex;
  const genusIndex = rankIndex.get('genere') ?? lastAlignedIndex;
  const alignedIndex = createAlignedIndex(input.ranks);

  // First column a flexible child of `parentId` may target: the next formal
  // rank after its nearest aligned ancestor, or the first one without it.
  const floorBelow = new Map<string, number>();
  const floorOf = (id: string): number => {
    const parentId = parent.get(id);
    if (!parentId) return firstAlignedIndex;
    const cached = floorBelow.get(parentId);
    if (cached != null) return cached;
    const parentIndex = alignedIndex(nodeById.get(parentId)!);
    const floor =
      parentIndex == null
        ? floorOf(parentId)
        : (alignedRanks.find((rank) => rank.index > parentIndex)?.index ?? trailingIndex);
    floorBelow.set(parentId, floor);
    return floor;
  };

  const targetRank = new Map<string, number>();
  const targetVisiting = new Set<string>();
  const resolveTargetRank = (id: string): number => {
    const cached = targetRank.get(id);
    if (cached != null) return cached;
    // Invariant guard: the reachability check above already rejects cycles.
    if (targetVisiting.has(id)) {
      throw new CladogramLayoutError({
        code: 'cycle',
        message: 'Ciclo rilevato nel cladogramma visuale',
        nodeIds: [...targetVisiting]
      });
    }
    targetVisiting.add(id);
    const node = nodeById.get(id)!;
    const fixed = alignedIndex(node);
    const childTargets = (children.get(id) ?? []).map(resolveTargetRank);
    // A collapsed or filtered clade can temporarily become a visual leaf.
    // Keep it on the backbone before the next formal rank below its nearest
    // aligned ancestor, instead of sending it to the final (cultivar) column
    // merely because descendants are hidden, or left of its own ancestor.
    const resolved =
      fixed ?? Math.max(floorOf(id), childTargets.length ? Math.min(...childTargets) : Number.NEGATIVE_INFINITY);
    targetRank.set(id, Math.max(firstAlignedIndex, Math.min(trailingIndex, resolved)));
    targetVisiting.delete(id);
    return targetRank.get(id)!;
  };
  roots.forEach((root) => resolveTargetRank(root.id));

  // The parent of a flexible node when it is flexible too and targets the same
  // rank, so both are laid out in the same backbone region.
  const flexibleParentOf = (id: string): string | undefined => {
    const parentId = parent.get(id);
    if (!parentId || alignedIndex(nodeById.get(id)!) != null || alignedIndex(nodeById.get(parentId)!) != null) {
      return undefined;
    }
    return resolveTargetRank(parentId) === resolveTargetRank(id) ? parentId : undefined;
  };

  // Backbone column of a flexible card: how many flexible cards lie above it in
  // the same backbone region (see flexibleParentOf). Only cards open a column: a
  // junction draws a fork, not a level of nesting, so the cards below a fork
  // line up however it is drawn. A junction's own depth is the column its cards
  // take.
  const flexibleDepth = new Map<string, number>();
  const depthOf = (id: string): number => {
    const cached = flexibleDepth.get(id);
    if (cached != null) return cached;
    const parentId = flexibleParentOf(id);
    const depth = parentId ? depthOf(parentId) + (nodeById.get(parentId)!.kind === 'branch' ? 0 : 1) : 0;
    flexibleDepth.set(id, depth);
    return depth;
  };

  // A junction sits in the corridor just before the first column that holds
  // one of its cards, reached through junctions of the same target, or before
  // the rank column when they are all aligned: every fork is drawn next to its
  // children rather than next to its parent.
  interface JunctionSlot {
    /** Depth of the card column the junction's corridor precedes. */
    beforeCardDepth: number | 'rank';
    /** Junctions nested below it in the same corridor: outer ones take the lanes on the left. */
    height: number;
  }
  const junctionSlot = new Map<string, JunctionSlot>();
  const slotOf = (id: string): JunctionSlot => {
    const cached = junctionSlot.get(id);
    if (cached) return cached;
    const sameTarget = (children.get(id) ?? []).filter((childId) => flexibleParentOf(childId) === id);
    const junctionChildren = sameTarget.filter((childId) => nodeById.get(childId)!.kind === 'branch').map(slotOf);
    const cardDepths = [
      ...sameTarget.filter((childId) => nodeById.get(childId)!.kind !== 'branch').map(depthOf),
      ...junctionChildren.flatMap((child) => (child.beforeCardDepth === 'rank' ? [] : [child.beforeCardDepth]))
    ];
    const beforeCardDepth = cardDepths.length ? Math.min(...cardDepths) : 'rank';
    const nested = junctionChildren.filter((child) => child.beforeCardDepth === beforeCardDepth);
    const slot: JunctionSlot = {
      beforeCardDepth,
      height: nested.length ? 1 + Math.max(...nested.map((child) => child.height)) : 0
    };
    junctionSlot.set(id, slot);
    return slot;
  };

  interface CardSlot {
    depth: number;
    nodeIds: string[];
  }
  interface JunctionGroup extends JunctionSlot {
    nodeIds: string[];
  }
  const cardSlots = new Map<number, Map<number, CardSlot>>();
  const junctionGroups = new Map<number, Map<string, JunctionGroup>>();
  for (const node of input.nodes) {
    if (alignedIndex(node) != null) continue;
    const target = resolveTargetRank(node.id);
    if (node.kind === 'branch') {
      const slot = slotOf(node.id);
      const key = `${slot.beforeCardDepth}:${slot.height}`;
      const byKey = junctionGroups.get(target) ?? new Map<string, JunctionGroup>();
      const group = byKey.get(key) ?? { ...slot, nodeIds: [] };
      group.nodeIds.push(node.id);
      byKey.set(key, group);
      junctionGroups.set(target, byKey);
      continue;
    }
    const depth = depthOf(node.id);
    const byDepth = cardSlots.get(target) ?? new Map<number, CardSlot>();
    const slot = byDepth.get(depth) ?? { depth, nodeIds: [] };
    slot.nodeIds.push(node.id);
    byDepth.set(depth, slot);
    cardSlots.set(target, byDepth);
  }

  const positionsX = new Map<string, number>();
  const nodeWidths: Record<string, number> = {};
  const occupiedColumns: OccupiedColumnGeometry[] = [];
  const rankBands: RankBandGeometry[] = [];
  const junctionCorridors: JunctionCorridor[] = [];
  let occupiedRight = 0;
  let neutralBandCounter = 0;

  const placeCardColumn = (inputColumn: {
    key: string;
    rankKey: string | null;
    index: number;
    nodeIds: string[];
    visible: boolean;
    label?: string;
    color?: string;
    chip?: string;
  }): void => {
    const cardWidth = Math.max(
      metrics.cardWidth,
      ...inputColumn.nodeIds.map((nodeId) =>
        estimateCanonicalNameCardWidth(nodeById.get(nodeId)?.canonicalName ?? null, input.appearance)
      )
    );
    const width = cardWidth + metrics.bandPadding * 2;
    const column: OccupiedColumnGeometry = {
      key: inputColumn.key,
      rankKey: inputColumn.rankKey,
      index: inputColumn.index,
      x: occupiedRight,
      width,
      left: occupiedRight,
      right: occupiedRight + width,
      nodeIds: [...inputColumn.nodeIds],
      visible: inputColumn.visible
    };
    occupiedColumns.push(column);
    for (const nodeId of inputColumn.nodeIds) {
      nodeWidths[nodeId] = cardWidth;
      positionsX.set(nodeId, column.left + metrics.bandPadding);
    }
    if (inputColumn.visible) {
      rankBands.push({
        key: inputColumn.key,
        label: inputColumn.label ?? '',
        color: inputColumn.color ?? 'transparent',
        chip: inputColumn.chip ?? 'transparent',
        index: inputColumn.index,
        x: column.x,
        width: column.width,
        left: column.left,
        right: column.right
      });
    }
    occupiedRight = column.right;
  };

  const placeJunctionGroup = (groups: JunctionGroup[], beforeRankKey: string, left: number): number => {
    if (!groups.length) return left + metrics.minimumGutter;
    const laneXs = groups.map((_, index) => left + metrics.corridorMargin + index * metrics.corridorLanePitch);
    const right = left + metrics.corridorMargin * 2 + Math.max(0, groups.length - 1) * metrics.corridorLanePitch;
    const junctionIds = groups.flatMap((group) => group.nodeIds);
    groups.forEach((group, index) => {
      for (const nodeId of group.nodeIds) positionsX.set(nodeId, laneXs[index] - CLADOGRAM_JUNCTION_SIZE);
    });
    junctionCorridors.push({
      id: `corridor:${beforeRankKey}:${junctionCorridors.length}`,
      beforeRankKey,
      left,
      right,
      centerX: (left + right) / 2,
      laneXs,
      junctionIds
    });
    return right;
  };

  // The trailing rank has no cards of its own and is never painted: it only
  // hosts the corridors and backbone columns of nodes that target it.
  const trailingRank: RankDefinition = {
    key: TRAILING_RANK_KEY,
    label: '',
    color: 'transparent',
    chip: 'transparent',
    italic: false,
    index: trailingIndex
  };
  for (const rank of [...alignedRanks, trailingRank]) {
    const rankNodeIds = input.nodes.filter((node) => alignedIndex(node) === rank.index).map((node) => node.id);
    const groups = [...(junctionGroups.get(rank.index)?.values() ?? [])];
    const junctionsBefore = (depth: JunctionSlot['beforeCardDepth']) =>
      groups.filter((group) => group.beforeCardDepth === depth).sort((a, b) => b.height - a.height);
    const slots = [...(cardSlots.get(rank.index)?.values() ?? [])].sort((a, b) => a.depth - b.depth);
    for (const slot of slots) {
      occupiedRight = placeJunctionGroup(junctionsBefore(slot.depth), rank.key, occupiedRight);
      placeCardColumn({
        key: `backbone-${neutralBandCounter++}`,
        rankKey: null,
        index: rank.index - 0.5,
        nodeIds: slot.nodeIds,
        visible: false
      });
    }
    const rankJunctions = junctionsBefore('rank');
    if (rankJunctions.length || rankNodeIds.length) {
      occupiedRight = placeJunctionGroup(rankJunctions, rank.key, occupiedRight);
    }

    if (rankNodeIds.length) {
      placeCardColumn({
        key: rank.key,
        rankKey: rank.key,
        index: rank.index,
        nodeIds: rankNodeIds,
        visible: rank.index >= classIndex && rank.index <= genusIndex,
        label: rank.label,
        color: rank.color,
        chip: rank.chip
      });
    }
  }

  const positions: CladogramGeometry['positions'] = {};
  let leafCursor = 0;
  const visitingY = new Set<string>();
  const assignY = (id: string): { first: number; last: number } => {
    const node = nodeById.get(id)!;
    // Invariant guard, as in resolveTargetRank.
    if (visitingY.has(id)) {
      throw new CladogramLayoutError({
        code: 'cycle',
        message: 'Ciclo rilevato durante il posizionamento verticale',
        nodeIds: [...visitingY]
      });
    }
    visitingY.add(id);
    const childList = children.get(id) ?? [];
    let range: { first: number; last: number };
    if (!childList.length) {
      const center = leafCursor * metrics.rowGap + metrics.cardHeight / 2;
      leafCursor += 1;
      range = { first: center, last: center };
    } else {
      const childRanges = childList.map(assignY);
      range = { first: childRanges[0].first, last: childRanges.at(-1)!.last };
    }
    const center = (range.first + range.last) / 2;
    positions[id] = {
      x: positionsX.get(id) ?? 0,
      y: center - cladogramNodeHeight(node, metrics) / 2
    };
    visitingY.delete(id);
    return range;
  };
  roots.forEach((root, index) => {
    if (index) leafCursor += 1;
    assignY(root.id);
  });

  for (const placement of input.placements) {
    const source = nodeById.get(placement.parentId);
    const sourcePosition = positions[placement.parentId];
    const targetPosition = positions[placement.childId];
    if (!source || !sourcePosition || !targetPosition) continue;
    const minimumTargetX = sourcePosition.x + cladogramNodeWidth(source, metrics, nodeWidths);
    if (targetPosition.x + 0.01 <= minimumTargetX) {
      const target = nodeById.get(placement.childId);
      // A junction is pulled left by one of its cards: name the leftmost one.
      let descendantId: string | undefined;
      const stack = [...(children.get(placement.childId) ?? [])];
      while (stack.length) {
        const id = stack.pop()!;
        if (nodeById.get(id)?.kind !== 'branch' && (!descendantId || positions[id].x < positions[descendantId].x)) {
          descendantId = id;
        }
        stack.push(...(children.get(id) ?? []));
      }
      throw new CladogramLayoutError({
        code: 'not-rightward',
        message: `Il ramo ${placement.parentId} → ${placement.childId} non procede verso destra`,
        parentId: placement.parentId,
        childId: placement.childId,
        descendantId: target?.kind === 'branch' ? descendantId : undefined
      });
    }
  }

  return {
    positions,
    nodeWidths,
    occupiedColumns: occupiedColumns.sort((a, b) => a.x - b.x),
    rankBands: rankBands.sort((a, b) => a.x - b.x),
    junctionCorridors,
    metrics
  };
}

/**
 * Italian description of a solver failure that names taxa instead of ids.
 * Display-only junctions stand for the scientific node they expand, and
 * anonymous nodes are placed under their nearest named ancestor.
 */
export function describeLayoutIssue(issue: CladogramLayoutIssue, visual: BinaryCladogram): string {
  const nodeById = new Map<string, VisualNode>(visual.nodes.map((node) => [node.id, node]));
  const parentOf = new Map(visual.placements.map((placement) => [placement.childId, placement.parentId]));
  const namedAncestor = (id: string): string | null => {
    const seen = new Set<string>();
    for (let cursor = parentOf.get(id); cursor && !seen.has(cursor); cursor = parentOf.get(cursor)) {
      seen.add(cursor);
      const name = nodeById.get(cursor)?.canonicalName;
      if (name) return name;
    }
    return null;
  };
  const nameOf = (id: string): string => {
    const node = nodeById.get(id);
    if (!node) return id;
    if (node.visualOnly && node.visualOriginId && nodeById.has(node.visualOriginId)) {
      return nameOf(node.visualOriginId);
    }
    if (node.canonicalName) return node.canonicalName;
    const ancestor = namedAncestor(id);
    return ancestor ? `uno snodo anonimo sotto ${ancestor}` : 'uno snodo anonimo';
  };
  const list = (ids: string[] = []): string => {
    const names = [...new Set(ids.map(nameOf))];
    return names.length > 4 ? `${names.slice(0, 4).join(', ')} e altri ${names.length - 4}` : names.join(', ');
  };

  switch (issue.code) {
    case 'not-rightward': {
      if (!issue.parentId || !issue.childId) break;
      const parent = nameOf(issue.parentId);
      const child = nameOf(issue.descendantId ?? issue.childId);
      return parent === child
        ? `Impossibile disegnare la diramazione di ${parent}.`
        : `Impossibile disegnare il ramo ${parent} → ${child}.`;
    }
    case 'multiple-parents':
      if (!issue.childId) break;
      return `Impossibile disegnare ${nameOf(issue.childId)}: ha più di un genitore attivo.`;
    case 'unreachable':
      return `Nodi non collegati alla radice: ${list(issue.nodeIds)}.`;
    // Only reachable if the solver's invariant guards fire: cycles surface as 'unreachable'.
    case 'cycle':
      return `Ciclo rilevato nel cladogramma: ${list(issue.nodeIds)}.`;
    default:
      break;
  }
  return issue.message;
}

export interface PosterLayoutIssue extends CladogramLayoutIssue {
  description: string;
}

/**
 * Lays out a whole scientific tree in both appearances without rendering it,
 * to check a change before it is saved. Returns the first failure, or null
 * when the Poster can draw the tree.
 */
export function posterLayoutIssue(
  nodes: ScientificNode[],
  activePlacements: Placement[],
  ranks: RankDefinition[]
): PosterLayoutIssue | null {
  let visual: BinaryCladogram = { nodes, placements: activePlacements };
  try {
    visual = buildBinaryCladogram(nodes, activePlacements);
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      calculateCladogramGeometry({ appearance, nodes: visual.nodes, placements: visual.placements, ranks });
    }
    return null;
  } catch (error) {
    const issue = layoutIssueOf(error);
    return { ...issue, description: describeLayoutIssue(issue, visual) };
  }
}
