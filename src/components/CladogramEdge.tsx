import { BaseEdge, useStore, type Edge, type EdgeProps } from '@xyflow/react';
import { branchDasharray, COVERAGE_DOTS, sharedBarDasharray, UNVERIFIED_RING } from '../branchStroke';
import type { ForkStroke } from '../cladogram';
import { cladogramEdgeLength, cladogramEdgePath, type EdgeAnchors } from '../edgePath';
import type { CoverageMark } from '../relayout';
import { edgeScaleFor } from '../viewport';

export interface CladogramEdgeData extends Partial<EdgeAnchors>, Record<string, unknown> {
  fromJunction: boolean;
  /** An inner arm of a rake: a sharp T on the shared bar (see DrawnBranch). */
  innerArm?: boolean;
  /** Drawn dashed (see isDashedBranch). */
  dashed: boolean;
  /** The drawn length of the longer dashed arm whose dashes it repeats down the bar they share (see DrawnBranch). */
  barDashLength?: number;
  /** The stroke of the junction this arm leaves; none for a trunk or a lone child's branch. */
  stroke?: ForkStroke;
  /** Open Tree places its child elsewhere: dashed whatever its stroke (see isDashedBranch). */
  uncertain?: boolean;
  override: boolean;
  /** The coverage mark this branch carries: its parent's group has more members than the poster shows. */
  coverage?: CoverageMark;
  /** Whether it draws the ring of its unverified rake on the junction it leaves (see UNVERIFIED_RING). */
  unverifiedRing?: boolean;
}

export type CladogramFlowEdge = Edge<CladogramEdgeData, 'cladogram'>;

/**
 * A coverage mark: a column of dots, never dashed, painted with the branches. It
 * is placed in world px, and its dots are drawn in on-screen px, scaled by the
 * edge layer's --edge-k (canvas.css) like the strokes.
 */
function CoverageDots({ mark }: { mark: CoverageMark }) {
  const { radius, pitch, first } = COVERAGE_DOTS;
  return (
    <g
      className="coverage-mark"
      transform={`translate(${mark.x} ${mark.y})`}
      data-parent={mark.parentId}
      data-dots={mark.dots}
      data-lone={mark.lone || undefined}
      aria-hidden="true"
    >
      <g className="coverage-mark__dots">
        {Array.from({ length: mark.dots }, (_, index) => (
          <circle key={index} cx={mark.dx} cy={first + index * pitch} r={radius} />
        ))}
      </g>
    </g>
  );
}

/**
 * The ring on an unverified rake's junction, at world point (x, y), drawn in
 * on-screen px like the coverage dots. It is filled with the canvas, so the bar
 * and the trunk stop at its line.
 */
function UnverifiedRing({ x, y }: { x: number; y: number }) {
  return (
    <g className="unverified-ring" transform={`translate(${x} ${y})`} aria-hidden="true">
      <g className="unverified-ring__scale">
        <circle r={UNVERIFIED_RING.radius} strokeWidth={UNVERIFIED_RING.width} />
      </g>
    </g>
  );
}

export function CladogramEdge({ id, sourceX, sourceY, targetX, targetY, data }: EdgeProps<CladogramFlowEdge>) {
  // The layout's own anchors (see cladogramAnchors) make every fork meet exactly;
  // React Flow's handle coordinates are only a fallback.
  const ends = [
    data?.sx ?? sourceX,
    data?.sy ?? sourceY,
    data?.tx ?? targetX,
    data?.ty ?? targetY,
    Boolean(data?.fromJunction),
    data?.innerArm ? 0 : undefined
  ] as const;
  const path = cladogramEdgePath(...ends);
  // An arm that shares a rake's bar spells its dashes out for the zoom band (see
  // sharedBarDasharray), so it follows the band; every other edge reads a constant
  // here and is not drawn again on zoom.
  const barDashLength = data?.dashed ? data.barDashLength : undefined;
  const edgeScale = useStore((state) => (barDashLength ? edgeScaleFor(state.transform[2]) : 1));
  // Colour, width and caps come from CSS classes (canvas.css), so selection can
  // restyle them. The dash stays inline, fitted to this arm's length, or, on a
  // rake's bar, to the longer dashed arm's on its side as far as its T, so the arms
  // that share the bar draw the same dashes there (see shareBarDashes in relayout.ts).
  const style = !data?.dashed
    ? undefined
    : {
        strokeDasharray: barDashLength
          ? sharedBarDasharray(barDashLength, Math.abs(ends[3] - ends[1]), Math.abs(ends[2] - ends[0]), edgeScale)
          : branchDasharray(cladogramEdgeLength(...ends))
      };

  // Branches are inert drawing (see TreeCanvas): no hit area, and nothing to
  // announce or hover, since the edge is hidden from assistive technology and
  // takes no pointer events. The data attributes are hooks for styles and tests.
  return (
    <g data-stroke={data?.stroke} data-placement={data?.uncertain ? 'uncertain' : undefined}>
      <BaseEdge id={id} path={path} style={style} interactionWidth={0} />
      {data?.coverage && <CoverageDots mark={data.coverage} />}
      {data?.unverifiedRing && <UnverifiedRing x={ends[0]} y={ends[1]} />}
    </g>
  );
}
