import type { Node } from '@xyflow/react';
import { COVERAGE_DOTS, isDashedBranch } from './branchStroke';
import { cladogramAnchorBox, type CladogramGeometry, type VisualNode, type VisualPlacement } from './cladogram';
import { cladogramAnchors, cladogramEdgeLength, cladogramEdgePoints, type EdgeAnchors, type Point } from './edgePath';
import { edgeScaleFor, LOD_NEAR_ZOOM, LONE_COVERAGE_EDGE_SCALE } from './viewport';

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
   * sharp corner, a clean T, where the outer arms round their corners. So does
   * the lowest arm of a fork whose bar goes on into a coverage mark.
   */
  innerArm: boolean;
  /** Drawn dashed (see isDashedBranch). */
  dashed: boolean;
  /**
   * A dashed arm that shares its junction's bar with a longer dashed arm on the
   * same side: that arm's drawn length, whose dashes this arm repeats down the bar
   * as far as its T (see sharedBarDasharray), so the two coincide there.
   */
  barDashLength?: number;
}

/**
 * A coverage mark: the parent's group has members the poster does not show
 * (coverage `partial`). A column of `dots` hangs from world point (x, y), where
 * its branches leave: below the lowest arm of its fork, whose bar it continues,
 * or, for a lone child's branch, below that branch where a fork's bar would
 * stand, or next to the card. `dx` is in on-screen px, like the dots (see
 * COVERAGE_DOTS).
 */
export interface CoverageMark {
  parentId: string;
  x: number;
  y: number;
  dx: number;
  /** A lone child's: drawn only from about zoom 0.6 up (see LONE_COVERAGE_EDGE_SCALE). */
  lone: boolean;
  /**
   * Three, or two where the third would come near other ink at the largest stroke
   * factor that draws it. A mark whose first two dots would is not drawn at all.
   */
  dots: 2 | 3;
}

/** Where a layout draws its nodes, and each of its branches by edge id. */
export interface DrawnTree {
  positions: Readonly<Record<string, { x: number; y: number }>>;
  branches: ReadonlyMap<string, DrawnBranch>;
  /** Coverage marks by the id of the branch that draws them. */
  coverageMarks: ReadonlyMap<string, CoverageMark>;
}

// The largest stroke factor a fork's coverage mark is drawn at (it steps out at
// far level of detail), and the clearance a mark keeps from other ink, in
// on-screen px: half the heaviest stroke (a selection's path in forced colours)
// and one more.
const FORK_COVERAGE_EDGE_SCALE = edgeScaleFor(LOD_NEAR_ZOOM);
const MARK_CLEARANCE = 1.5 + 1;

/**
 * The branches of a laid-out visual tree, each with the anchors the canvas draws
 * it from, and whether it is an inner arm of its junction (see DrawnBranch), and
 * its coverage marks (see CoverageMark). A branch whose ends the layout does not
 * place is left out.
 */
export function drawnTree(
  nodes: readonly VisualNode[],
  placements: ReadonlyArray<
    Pick<VisualPlacement, 'id' | 'parentId' | 'childId'> &
      Partial<Pick<VisualPlacement, 'visualStroke' | 'visualPlacementUncertain'>>
  >,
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
  for (const placement of placements) {
    const { id, parentId, childId } = placement;
    const parent = boxOf(parentId);
    const child = boxOf(childId);
    if (!parent || !child) continue;
    const anchors = cladogramAnchors(parent, child);
    const dashed = isDashedBranch(placement);
    branches.set(id, { parentId, childId, anchors, fromJunction: parent.junction, innerArm: false, dashed });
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
  // Each mark with the node its branches leave, whose own branches it clears by design.
  const marks: Array<{ edgeId: string; sourceId: string; mark: CoverageMark }> = [];
  const branchesFrom = new Map<string, Array<[string, DrawnBranch]>>();
  for (const [edgeId, branch] of branches) {
    const leaving = branchesFrom.get(branch.parentId);
    if (leaving) leaving.push([edgeId, branch]);
    else branchesFrom.set(branch.parentId, [[edgeId, branch]]);
  }
  for (const node of nodes) {
    if (node.visualCoverage !== 'partial') continue;
    const parentId = node.visualOriginId ?? node.id;
    const leaving = branchesFrom.get(node.id) ?? [];
    if (node.kind === 'branch') {
      // A fork: the bar goes on past its lowest arm.
      const lowest = leaving.reduce<[string, DrawnBranch] | null>(
        (best, entry) => (!best || entry[1].anchors.ty > best[1].anchors.ty ? entry : best),
        null
      );
      if (!lowest) continue;
      const [edgeId, branch] = lowest;
      marks.push({
        edgeId,
        sourceId: node.id,
        mark: { parentId, x: branch.anchors.sx, y: branch.anchors.ty, dx: 0, lone: false, dots: 3 }
      });
    } else if (leaving.length === 1) {
      // A lone child: where a fork's bar would stand, in the lane just before its
      // card. Next to the parent card when the child is a junction, which stands
      // in a lane of its own, or when the branch steps down on its way.
      const [[edgeId, branch]] = leaving;
      const { sx, sy, tx, ty } = branch.anchors;
      const lane = tx - layout.metrics.bandPadding - layout.metrics.corridorMargin;
      const inLane = nodeById.get(branch.childId)?.kind !== 'branch' && Math.abs(ty - sy) < 0.5 && lane > sx;
      const mark = inLane
        ? { parentId, x: lane, y: sy, dx: 0, lone: true, dots: 3 as const }
        : { parentId, x: sx, y: sy, dx: COVERAGE_DOTS.gutter, lone: true, dots: 3 as const };
      marks.push({ edgeId, sourceId: node.id, mark });
    }
  }
  const drawnMarks = fitCoverageMarks(marks, branches, nodes, layout);
  // The bar goes on past a fork's lowest arm into its mark: that arm meets it in a T.
  for (const [edgeId, mark] of drawnMarks) if (!mark.lone) branches.get(edgeId)!.innerArm = true;
  shareBarDashes(branches);
  return { positions: layout.positions, branches, coverageMarks: drawnMarks };
}

/** Length of a branch as the canvas draws it, an inner arm with its sharp corner. */
const drawnLength = ({ anchors, fromJunction, innerArm }: DrawnBranch) =>
  cladogramEdgeLength(anchors.sx, anchors.sy, anchors.tx, anchors.ty, fromJunction, innerArm ? 0 : undefined);

/**
 * The arms of a rake that leave its junction on the same side run down one bar,
 * each as far as the T where it turns to its card. A dashed arm with a longer
 * dashed arm on its side repeats that arm's dashes down the bar (barDashLength):
 * from the junction, where each starts on half a dash, their dashes coincide, and
 * the bar keeps one rhythm whichever arm draws it, in a selection's path too.
 * From its T on, it fits its own run to the card, so it still ends on half a dash
 * there (see sharedBarDasharray). A solid arm draws no dashes to share, and a
 * fork's two arms leave on either side: nothing changes for them.
 */
function shareBarDashes(branches: ReadonlyMap<string, DrawnBranch>): void {
  const outermost = new Map<string, DrawnBranch>();
  const drop = ({ anchors }: DrawnBranch) => Math.abs(anchors.ty - anchors.sy);
  const sideOf = (branch: DrawnBranch) =>
    !branch.fromJunction || !branch.dashed || drop(branch) < STILL_TOLERANCE
      ? null
      : `${branch.parentId}:${Math.sign(branch.anchors.ty - branch.anchors.sy)}`;
  for (const branch of branches.values()) {
    const side = sideOf(branch);
    if (!side) continue;
    const longest = outermost.get(side);
    if (!longest || drop(branch) > drop(longest)) outermost.set(side, branch);
  }
  for (const branch of branches.values()) {
    const side = sideOf(branch);
    const longest = side ? outermost.get(side) : undefined;
    if (longest && longest !== branch) branch.barDashLength = drawnLength(longest);
  }
}

/**
 * The coverage marks that fit, by the id of the branch that draws them. A mark's
 * column of dots, taken with their radius, must keep MARK_CLEARANCE from every
 * card and from every branch but those leaving its own node, at the largest
 * stroke factor it is drawn at. Where the third dot, or the gap down to it, would
 * not, the mark is shortened to two dots; where the first two would not either,
 * it is left out, since the dots never lie on other ink. Branches are taken as
 * their unrounded corners, which covers the rounded ones.
 */
function fitCoverageMarks(
  marks: ReadonlyArray<{ edgeId: string; sourceId: string; mark: CoverageMark }>,
  branches: ReadonlyMap<string, DrawnBranch>,
  nodes: readonly VisualNode[],
  layout: Pick<CladogramGeometry, 'positions' | 'nodeWidths' | 'metrics'>
): Map<string, CoverageMark> {
  const fitted = new Map<string, CoverageMark>();
  if (!marks.length) return fitted;
  // Axis-aligned boxes of every branch segment, by the node it leaves, and of every card.
  type Box = { sourceId: string | null; x0: number; y0: number; x1: number; y1: number };
  const boxes: Box[] = [];
  for (const { parentId, anchors, fromJunction } of branches.values()) {
    const points: Point[] = cladogramEdgePoints(anchors.sx, anchors.sy, anchors.tx, anchors.ty, fromJunction);
    for (let index = 1; index < points.length; index += 1) {
      const [[ax, ay], [bx, by]] = [points[index - 1], points[index]];
      boxes.push({
        sourceId: parentId,
        x0: Math.min(ax, bx),
        y0: Math.min(ay, by),
        x1: Math.max(ax, bx),
        y1: Math.max(ay, by)
      });
    }
  }
  for (const node of nodes) {
    const position = layout.positions[node.id];
    if (node.kind === 'branch' || !position) continue;
    const { x, y, width, height } = cladogramAnchorBox(node, position, layout.metrics, layout.nodeWidths);
    boxes.push({ sourceId: null, x0: x, y0: y, x1: x + width, y1: y + height });
  }
  const { radius, pitch, first } = COVERAGE_DOTS;
  for (const { edgeId, sourceId, mark } of marks) {
    const k = mark.lone ? LONE_COVERAGE_EDGE_SCALE : FORK_COVERAGE_EDGE_SCALE;
    // The column from the top of the first dot to the bottom of the last of `dots`, and the clearance around it.
    const margin = (radius + MARK_CLEARANCE) * k;
    const left = mark.x + mark.dx * k - margin;
    const right = mark.x + mark.dx * k + margin;
    const top = mark.y + first * k - margin;
    const reaches = (dots: number) => {
      const bottom = mark.y + (first + (dots - 1) * pitch) * k + margin;
      return boxes.some(
        (box) => box.sourceId !== sourceId && box.x0 < right && box.x1 > left && box.y0 < bottom && box.y1 > top
      );
    };
    if (!reaches(3)) fitted.set(edgeId, mark);
    else if (!reaches(2)) fitted.set(edgeId, { ...mark, dots: 2 });
  }
  return fitted;
}

/**
 * The branches of `after` that a relayout from `before` moves: new ones, those
 * that join other nodes or run elsewhere, and those an end glides away from,
 * although the branch stays (a card that moves as it narrows keeps its right
 * border). A card that only changes width changes at once and keeps its left
 * border, where its branch arrives, so that branch stays drawn: a whole column
 * narrows when its widest name is collapsed away. With no `before`, all move.
 */
export function movedBranches(
  before: Pick<DrawnTree, 'positions' | 'branches'> | null,
  after: Pick<DrawnTree, 'positions' | 'branches'>
): string[] {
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
