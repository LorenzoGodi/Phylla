import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react';
import { cladogramEdgePath, type EdgeAnchors } from '../edgePath';

export interface CladogramEdgeData extends Partial<EdgeAnchors>, Record<string, unknown> {
  fromJunction: boolean;
  branchCompleteness?: 'complete' | 'partial';
  unresolved: boolean;
  override: boolean;
  sourceLabel?: string;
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

  const partial = data?.branchCompleteness === 'partial';
  const accessibleLabel = partial
    ? 'Diramazione parziale: non sono rappresentati tutti i figli'
    : data?.unresolved
      ? 'Politomia irrisolta, biforcazione solo visiva'
      : data?.sourceLabel;
  const title = partial
    ? 'Ramo parziale · sono mostrati solo alcuni figli'
    : data?.unresolved
      ? 'Politomia irrisolta · biforcazione solo visiva'
      : data?.sourceLabel;

  return (
    <g aria-label={accessibleLabel} data-branch-completeness={data?.branchCompleteness}>
      {title && <title>{title}</title>}
      <BaseEdge id={id} path={path} style={style} interactionWidth={12} />
    </g>
  );
}
