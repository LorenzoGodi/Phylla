import type { Node } from '@xyflow/react';
import { cladogramAnchorBox, type CladogramGeometry } from './cladogram';
import { cladogramAnchors, type EdgeAnchors } from './edgePath';
import type { ScientificNode } from './types';

/** Half a world pixel: float noise between two layouts, not a move. */
const STILL_TOLERANCE = 0.5;

/**
 * Carries React Flow's measurement over to a relayout's fresh node objects.
 * Without `measured`, React Flow drops a node's handle bounds and measures it
 * again: it mounts every node for a frame, culled ones included, and draws no
 * branch until they are measured. A node drawn at the size it had keeps its
 * measurement instead: the handles sit where they did on its box. Cards and rank
 * bands are sized by their style; junctions carry none and are always a point.
 * A card whose size changes is measured again, so no branch keeps old handles. A
 * rank band has no handles, and its style is its size, so it takes its new
 * size from there: a collapse changes the height of every band.
 */
export function carryMeasurements<T extends Node>(previous: readonly T[], next: T[]): T[] {
  const previousById = new Map(previous.map((node) => [node.id, node]));
  return next.map((node) => {
    const before = previousById.get(node.id);
    if (!before?.measured || before.type !== node.type) return node;
    const width = node.style?.width;
    const height = node.style?.height;
    if (node.type === 'rankBand' && typeof width === 'number' && typeof height === 'number') {
      return { ...node, measured: { width, height } };
    }
    return before.style?.width === width && before.style?.height === height
      ? { ...node, measured: before.measured }
      : node;
  });
}

/** A branch as a layout draws it: the nodes it joins, and where and how its path runs. */
export interface DrawnBranch {
  parentId: string;
  childId: string;
  anchors: EdgeAnchors;
  /** From a junction the path drops first, then runs across (see cladogramEdgePath). */
  fromJunction: boolean;
  /**
   * An arm of a rake between its outermost arms: it leaves the shared bar with a
   * sharp corner, a clean T, where the outer arms round their corners.
   */
  innerArm: boolean;
}

/** Where a layout draws its nodes, and each of its branches by edge id. */
export interface DrawnTree {
  positions: Readonly<Record<string, { x: number; y: number }>>;
  branches: ReadonlyMap<string, DrawnBranch>;
}

/**
 * The branches of a laid-out visual tree, each with the anchors the canvas draws
 * it from, and whether it is an inner arm of its junction (see DrawnBranch). A
 * branch whose ends the layout does not place is left out.
 */
export function drawnTree(
  nodes: readonly ScientificNode[],
  placements: readonly { id: string; parentId: string; childId: string }[],
  layout: Pick<CladogramGeometry, 'positions' | 'nodeWidths' | 'metrics'>
): DrawnTree {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const boxOf = (id: string) => {
    const node = nodeById.get(id);
    const position = layout.positions[id];
    return node && position ? cladogramAnchorBox(node, position, layout.metrics, layout.nodeWidths) : undefined;
  };
  const branches = new Map<string, DrawnBranch>();
  // The span of each junction's arms: an arm strictly inside it is an inner arm.
  const armSpans = new Map<string, { top: number; bottom: number }>();
  for (const { id, parentId, childId } of placements) {
    const parent = boxOf(parentId);
    const child = boxOf(childId);
    if (!parent || !child) continue;
    const anchors = cladogramAnchors(parent, child);
    branches.set(id, { parentId, childId, anchors, fromJunction: parent.junction, innerArm: false });
    if (!parent.junction) continue;
    const span = armSpans.get(parentId);
    armSpans.set(parentId, {
      top: Math.min(span?.top ?? anchors.ty, anchors.ty),
      bottom: Math.max(span?.bottom ?? anchors.ty, anchors.ty)
    });
  }
  for (const branch of branches.values()) {
    const span = armSpans.get(branch.parentId);
    branch.innerArm = Boolean(span && branch.anchors.ty > span.top + 0.01 && branch.anchors.ty < span.bottom - 0.01);
  }
  return { positions: layout.positions, branches };
}

/**
 * The branches of `after` that a relayout from `before` moves: new ones, those
 * that join other nodes or run elsewhere, and those an end glides away from,
 * although the branch stays (a card that moves as it narrows keeps its right
 * border). A card that only changes width changes at once and keeps its left
 * border, where its branch arrives, so that branch stays drawn: a whole column
 * narrows when its widest name is collapsed away. With no `before`, all move.
 */
export function movedBranches(before: DrawnTree | null, after: DrawnTree): string[] {
  const glides = (id: string) => {
    const from = before?.positions[id];
    const to = after.positions[id];
    return !from || !to || Math.abs(to.x - from.x) > STILL_TOLERANCE || Math.abs(to.y - from.y) > STILL_TOLERANCE;
  };
  const moved: string[] = [];
  for (const [id, branch] of after.branches) {
    const previous = before?.branches.get(id);
    if (
      !previous ||
      previous.parentId !== branch.parentId ||
      previous.childId !== branch.childId ||
      previous.fromJunction !== branch.fromJunction ||
      previous.innerArm !== branch.innerArm ||
      (['sx', 'sy', 'tx', 'ty'] as const).some(
        (key) => Math.abs(branch.anchors[key] - previous.anchors[key]) > STILL_TOLERANCE
      ) ||
      glides(branch.parentId) ||
      glides(branch.childId)
    ) {
      moved.push(id);
    }
  }
  return moved;
}
