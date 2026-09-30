import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react';
import { cladogramEdgePath, type EdgeAnchors } from '../edgePath';

export interface CladogramEdgeData extends Partial<EdgeAnchors>, Record<string, unknown> {
  fromJunction: boolean;
  branchCompleteness?: 'complete' | 'partial';
  override: boolean;
}

export type CladogramFlowEdge = Edge<CladogramEdgeData, 'cladogram'>;

export function CladogramEdge({ id, sourceX, sourceY, targetX, targetY, data, style }: EdgeProps<CladogramFlowEdge>) {
  // The layout's own anchors (see cladogramAnchors) make every fork meet exactly;
  // React Flow's handle coordinates are only a fallback.
  const path = cladogramEdgePath(
    data?.sx ?? sourceX,
    data?.sy ?? sourceY,
    data?.tx ?? targetX,
    data?.ty ?? targetY,
    Boolean(data?.fromJunction)
  );

  // Branches are inert drawing (see TreeCanvas): no hit area, and nothing to
  // announce or hover, since the edge is hidden from assistive technology and
  // takes no pointer events.
  return (
    <g data-branch-completeness={data?.branchCompleteness}>
      <BaseEdge id={id} path={path} style={style} interactionWidth={0} />
    </g>
  );
}
