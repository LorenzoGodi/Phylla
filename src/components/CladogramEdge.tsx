import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react';
import { branchDasharray, COVERAGE_DOTS } from '../branchStroke';
import type { ForkStroke } from '../cladogram';
import { cladogramEdgeLength, cladogramEdgePath, type EdgeAnchors } from '../edgePath';
import type { CoverageMark } from '../relayout';

export interface CladogramEdgeData extends Partial<EdgeAnchors>, Record<string, unknown> {
  fromJunction: boolean;
  /** An inner arm of a rake: a sharp T on the shared bar (see DrawnBranch). */
  innerArm?: boolean;
  /** Drawn dashed (see isDashedBranch). */
  dashed: boolean;
  /** The stroke of the junction this arm leaves; none for a trunk or a lone child's branch. */
  stroke?: ForkStroke;
  override: boolean;
  /** The coverage mark this branch carries: its parent's group has more members than the poster shows. */
  coverage?: CoverageMark;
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
  // Colour, width and caps come from CSS classes (canvas.css), so selection can
  // restyle them. The dash stays inline, fitted to this arm's length: fine for a
  // fork, but not for a rake, whose arms share a bar and overlap out of phase
  // there (a dashed rake exists since rejected groupings dissolve).
  const style = data?.dashed ? { strokeDasharray: branchDasharray(cladogramEdgeLength(...ends)) } : undefined;

  // Branches are inert drawing (see TreeCanvas): no hit area, and nothing to
  // announce or hover, since the edge is hidden from assistive technology and
  // takes no pointer events. The data attributes are hooks for styles and tests.
  return (
    <g data-stroke={data?.stroke}>
      <BaseEdge id={id} path={path} style={style} interactionWidth={0} />
      {data?.coverage && <CoverageDots mark={data.coverage} />}
    </g>
  );
}
