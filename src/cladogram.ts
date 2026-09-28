import type { NodeAppearance, Placement, RankDefinition, ScientificNode } from './types';
import {
  SOURCE_BACKED_RESOLUTIONS,
  type ResolutionTree,
  type SourceBackedResolution
} from './scientific-resolutions';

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
    else if (/[ilI1|.,'`’]/u.test(glyph)) em += 0.38;
    else if (/[MW@%&ÆŒ]/u.test(glyph)) em += 1;
    else if (/[-_/():;]/u.test(glyph)) em += 0.48;
    else if (/\p{Lu}/u.test(glyph)) em += 0.78;
    else if (/\p{N}/u.test(glyph)) em += 0.64;
    else em += 0.64;
  }

  const fontSize = appearance === 'compact' ? 10.5 : 14;
  // Compact cards reserve the hover collapse affordance; detailed cards also
  // reserve the verification icon and title-row gap.
  const chrome = appearance === 'compact' ? 44 : 76;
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

function sameCanonicalNames(placements: Placement[], nodeById: Map<string, ScientificNode>, expected: readonly string[]) {
  const actual = placements.map((placement) => nodeById.get(placement.childId)?.canonicalName ?? '').sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((name, index) => name === wanted[index]);
}

/**
 * Expands every multifurcation into deterministic, display-only junctions.
 * Original placements remain represented by the final arm leading to their
 * child, while the persisted scientific topology is never mutated.
 */
export function buildBinaryCladogram(
  scientificNodes: ScientificNode[],
  scientificPlacements: Placement[],
  options: { allActivePlacements?: Placement[] } = {}
): BinaryCladogram {
  const nodeIds = new Set(scientificNodes.map((node) => node.id));
  const nodeById = new Map(scientificNodes.map((node) => [node.id, node]));
  const allChildren = new Map<string, Set<string>>();
  for (const placement of options.allActivePlacements ?? scientificPlacements) {
    const ids = allChildren.get(placement.parentId) ?? new Set<string>();
    ids.add(placement.childId);
    allChildren.set(placement.parentId, ids);
  }
  const children = new Map<string, Placement[]>();
  for (const placement of scientificPlacements) {
    if (!nodeIds.has(placement.parentId) || !nodeIds.has(placement.childId)) continue;
    const list = children.get(placement.parentId) ?? [];
    list.push(placement);
    children.set(placement.parentId, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  const nodes: VisualNode[] = scientificNodes.map((node) => ({ ...node }));
  const visualNodeById = new Map(nodes.map((node) => [node.id, node]));
  const placements: VisualPlacement[] = [];

  for (const parent of scientificNodes) {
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
      placements.push(syntheticPlacement(
        `visual-continuation:${parent.id}:${level}`,
        junctionId,
        next.id,
        1,
        parent.createdAt,
        'unresolved',
        undefined,
        branchCompleteness
      ));
      connectLadder(next.id, remaining.slice(1), level + 1, branchCompleteness);
    };

    const visibleChildIds = new Set(childPlacements.map((placement) => placement.childId));
    const fullChildIds = allChildren.get(parent.id) ?? visibleChildIds;
    const hasAllActiveChildren = visibleChildIds.size === fullChildIds.size
      && [...visibleChildIds].every((childId) => fullChildIds.has(childId));
    const sourceBacked = hasAllActiveChildren
      ? SOURCE_BACKED_RESOLUTIONS.find((candidate) =>
        candidate.parentCanonicalName === parent.canonicalName
        && sameCanonicalNames(childPlacements, nodeById, candidate.childCanonicalNames))
      : undefined;
    const branchCompleteness: VisualBranchCompleteness = hasAllActiveChildren
      && parent.kind === 'branch'
      && fullChildIds.size === 2
      ? 'complete'
      : 'partial';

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
        placements.push(syntheticPlacement(
          `visual-resolved:${parent.id}:${branchPath}`,
          junctionId,
          next.id,
          index,
          parent.createdAt,
          'source_backed',
          sourceRecord.source,
          branchCompleteness
        ));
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
        placements.push(syntheticPlacement(
          `visual-trunk:${parent.id}`,
          parent.id,
          rootJunction.id,
          0,
          parent.createdAt
        ));
      }
      connectResolvedTree(rootJunction.id, sourceBacked.tree, sourceBacked, 'root');
      continue;
    }

    const isPolytomy = childPlacements.length > 2;

    if (parent.kind === 'branch') {
      const visualParent = visualNodeById.get(parent.id);
      if (visualParent) visualParent.visualBranchCompleteness = branchCompleteness;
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
      placements.push(syntheticPlacement(
        `visual-trunk:${parent.id}`,
        parent.id,
        rootJunction.id,
        0,
        parent.createdAt
      ));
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

  return { nodes, placements };
}

export function cladogramNodeWidth(
  node: ScientificNode,
  metrics = METRICS.detailed,
  nodeWidths?: Readonly<Record<string, number>>
): number {
  return node.kind === 'branch'
    ? CLADOGRAM_JUNCTION_SIZE
    : nodeWidths?.[node.id] ?? metrics.cardWidth;
}

export function cladogramNodeHeight(node: ScientificNode, metrics = METRICS.detailed): number {
  return node.kind === 'branch' ? CLADOGRAM_JUNCTION_SIZE : metrics.cardHeight;
}

/**
 * Computes a planar Poster tree. Every card lives in an occupied band and
 * every vertical split lives in a neutral corridor between occupied bands.
 * Independent junctions may share a lane; sequential junctions use ordered,
 * symmetric lanes centred inside their corridor.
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
    if (parent.has(placement.childId)) throw new Error(`Più genitori visuali per ${placement.childId}`);
    parent.set(placement.childId, placement.parentId);
    childIds.add(placement.childId);
    const list = children.get(placement.parentId) ?? [];
    list.push(placement.childId);
    children.set(placement.parentId, list);
  }
  const roots = input.nodes.filter((node) => !childIds.has(node.id));
  if (!roots.length && input.nodes.length) throw new Error('Il cladogramma non contiene una radice');

  const rankIndex = new Map(input.ranks.map((rank) => [rank.key, rank.index]));
  const alignedRanks = input.ranks.filter((rank) => rank.index >= 2).sort((a, b) => a.index - b.index);
  if (!alignedRanks.length && input.nodes.length) throw new Error('Il Poster non contiene ranghi allineabili');
  const firstAlignedIndex = alignedRanks[0]?.index ?? 2;
  const lastAlignedIndex = alignedRanks.at(-1)?.index ?? firstAlignedIndex;
  const classIndex = rankIndex.get('classe') ?? firstAlignedIndex;
  const genusIndex = rankIndex.get('genere') ?? lastAlignedIndex;
  const alignedIndex = (node: ScientificNode): number | null => {
    // Angiosperme is the editorial anchor of the CLASSE column in the source
    // poster. This is a visual placement only: its scientific rank remains
    // `clade` everywhere else in the application.
    if (node.canonicalName === 'Angiosperme') return classIndex;
    if (node.kind === 'branch' || node.kind === 'clade' || !node.rank) return null;
    const index = rankIndex.get(node.rank);
    return index != null && index >= 2 ? index : null;
  };

  const targetRank = new Map<string, number>();
  const targetVisiting = new Set<string>();
  const resolveTargetRank = (id: string): number => {
    const cached = targetRank.get(id);
    if (cached != null) return cached;
    if (targetVisiting.has(id)) throw new Error('Ciclo rilevato nel cladogramma visuale');
    targetVisiting.add(id);
    const node = nodeById.get(id)!;
    const fixed = alignedIndex(node);
    const childTargets = (children.get(id) ?? []).map(resolveTargetRank);
    // A collapsed or filtered clade can temporarily become a visual leaf.
    // Keep it on the backbone before the formal ranks instead of sending it
    // to the final (cultivar) column merely because descendants are hidden.
    const resolved = fixed ?? (childTargets.length ? Math.min(...childTargets) : firstAlignedIndex);
    targetRank.set(id, Math.max(firstAlignedIndex, Math.min(lastAlignedIndex, resolved)));
    targetVisiting.delete(id);
    return targetRank.get(id)!;
  };
  roots.forEach((root) => resolveTargetRank(root.id));

  const flexibleDepth = new Map<string, number>();
  const depthOf = (id: string): number => {
    const cached = flexibleDepth.get(id);
    if (cached != null) return cached;
    const node = nodeById.get(id)!;
    if (alignedIndex(node) != null) {
      flexibleDepth.set(id, -1);
      return -1;
    }
    const parentId = parent.get(id);
    const parentNode = parentId ? nodeById.get(parentId) : undefined;
    const depth = parentId && parentNode && alignedIndex(parentNode) == null
      && resolveTargetRank(parentId) === resolveTargetRank(id)
      ? depthOf(parentId) + 1
      : 0;
    flexibleDepth.set(id, depth);
    return depth;
  };
  input.nodes.forEach((node) => depthOf(node.id));

  interface CorridorSlot {
    depth: number;
    kind: 'card' | 'junction';
    nodeIds: string[];
  }
  const corridorSlots = new Map<number, Map<string, CorridorSlot>>();
  for (const node of input.nodes) {
    if (alignedIndex(node) != null) continue;
    const target = resolveTargetRank(node.id);
    const depth = depthOf(node.id);
    const kind = node.kind === 'branch' ? 'junction' : 'card';
    const key = `${depth}:${kind}`;
    const byKey = corridorSlots.get(target) ?? new Map<string, CorridorSlot>();
    const slot = byKey.get(key) ?? { depth, kind, nodeIds: [] };
    slot.nodeIds.push(node.id);
    byKey.set(key, slot);
    corridorSlots.set(target, byKey);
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
        estimateCanonicalNameCardWidth(nodeById.get(nodeId)?.canonicalName ?? null, input.appearance))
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

  const placeJunctionGroup = (
    slots: CorridorSlot[],
    beforeRankKey: string,
    left: number
  ): number => {
    if (!slots.length) return left + metrics.minimumGutter;
    const laneXs = slots.map((_, index) => left + metrics.corridorMargin + index * metrics.corridorLanePitch);
    const right = left + metrics.corridorMargin * 2
      + Math.max(0, slots.length - 1) * metrics.corridorLanePitch;
    const junctionIds = slots.flatMap((slot) => slot.nodeIds);
    slots.forEach((slot, index) => {
      for (const nodeId of slot.nodeIds) positionsX.set(nodeId, laneXs[index] - CLADOGRAM_JUNCTION_SIZE);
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

  for (const rank of alignedRanks) {
    const rankNodeIds = input.nodes
      .filter((node) => alignedIndex(node) === rank.index)
      .map((node) => node.id);
    const slots = [...(corridorSlots.get(rank.index)?.values() ?? [])]
      .sort((a, b) => a.depth - b.depth || (a.kind === b.kind ? 0 : a.kind === 'card' ? -1 : 1));
    let pendingJunctions: CorridorSlot[] = [];
    for (const slot of slots) {
      if (slot.kind === 'junction') {
        pendingJunctions.push(slot);
        continue;
      }
      occupiedRight = placeJunctionGroup(pendingJunctions, rank.key, occupiedRight);
      pendingJunctions = [];
      placeCardColumn({
        key: `backbone-${neutralBandCounter++}`,
        rankKey: null,
        index: rank.index - 0.5,
        nodeIds: slot.nodeIds,
        visible: false
      });
    }
    if (pendingJunctions.length || rankNodeIds.length) {
      occupiedRight = placeJunctionGroup(pendingJunctions, rank.key, occupiedRight);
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
    if (visitingY.has(id)) throw new Error('Ciclo rilevato durante il posizionamento verticale');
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
      throw new Error(`Il ramo ${placement.parentId} → ${placement.childId} non procede verso destra`);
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
