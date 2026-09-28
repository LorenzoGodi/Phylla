import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react';

export interface CladogramEdgeData extends Record<string, unknown> {
  fromJunction: boolean;
  branchCompleteness?: 'complete' | 'partial';
  unresolved: boolean;
  sourceLabel?: string;
}

export type CladogramFlowEdge = Edge<CladogramEdgeData, 'cladogram'>;

export function CladogramEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  style
}: EdgeProps<CladogramFlowEdge>) {
  const path = data?.fromJunction
    ? `M ${sourceX} ${sourceY} V ${targetY} H ${targetX}`
    : Math.abs(sourceY - targetY) < 0.5
      ? `M ${sourceX} ${sourceY} H ${targetX}`
      : `M ${sourceX} ${sourceY} H ${(sourceX + targetX) / 2} V ${targetY} H ${targetX}`;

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
    <g
      aria-label={accessibleLabel}
      data-branch-completeness={data?.branchCompleteness}
    >
      {title && <title>{title}</title>}
      <BaseEdge id={id} path={path} style={style} interactionWidth={12} />
    </g>
  );
}
