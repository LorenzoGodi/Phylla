import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react';
import { branchDasharray } from '../branchStroke';
import type { ForkStroke } from '../cladogram';
import { cladogramEdgeLength, cladogramEdgePath, type EdgeAnchors } from '../edgePath';

export interface CladogramEdgeData extends Partial<EdgeAnchors>, Record<string, unknown> {
  fromJunction: boolean;
  /** An inner arm of a rake: a sharp T on the shared bar (see DrawnBranch). */
  innerArm?: boolean;
  /** Drawn dashed (see isDashedBranch). */
  dashed: boolean;
  /** The stroke of the junction this arm leaves; none for a trunk or a lone child's branch. */
  stroke?: ForkStroke;
  override: boolean;
}

export type CladogramFlowEdge = Edge<CladogramEdgeData, 'cladogram'>;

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
  // fork, but not for a rake, whose arms share a bar (no rake is dashed; see
  // branchSupport.test.ts).
  const style = data?.dashed ? { strokeDasharray: branchDasharray(cladogramEdgeLength(...ends)) } : undefined;

  // Branches are inert drawing (see TreeCanvas): no hit area, and nothing to
  // announce or hover, since the edge is hidden from assistive technology and
  // takes no pointer events. The data attributes are hooks for styles and tests.
  return (
    <g data-stroke={data?.stroke}>
      <BaseEdge id={id} path={path} style={style} interactionWidth={0} />
    </g>
  );
}
