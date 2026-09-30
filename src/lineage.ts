/** The edge that links a node to its parent in the laid-out (binary) cladogram. */
export interface VisualParent {
  parentId: string;
  edgeId: string;
}

export interface Lineage {
  nodes: Set<string>;
  edges: Set<string>;
}

export const EMPTY_LINEAGE: Lineage = { nodes: new Set(), edges: new Set() };

/** Nodes and edges on the path from `nodeId` up to the root, including `nodeId` itself. */
export function traceLineage(nodeId: string | null, parents: Map<string, VisualParent>): Lineage {
  if (!nodeId) return EMPTY_LINEAGE;
  const nodes = new Set<string>();
  const edges = new Set<string>();
  let current: string | undefined = nodeId;
  while (current && !nodes.has(current)) {
    nodes.add(current);
    const parent = parents.get(current);
    if (!parent) break;
    edges.add(parent.edgeId);
    current = parent.parentId;
  }
  return { nodes, edges };
}

export function nodeLineageClass(id: string, focusId: string | null, lineage: Lineage): string | undefined {
  if (id === focusId) return 'is-focused';
  return lineage.nodes.has(id) ? 'is-lineage' : undefined;
}

export function edgeClass(override: boolean, onLineage: boolean): string {
  return ['cladogram-edge', override && 'cladogram-edge--override', onLineage && 'is-lineage']
    .filter(Boolean)
    .join(' ');
}

/**
 * Paint order of the canvas: rank bands, then branches, with the selection's path
 * above the dimmed siblings it shares a fork point with, then cards and junctions,
 * which cover every branch end cap. Stacking by z-index instead of reordering the
 * edges keeps their DOM nodes in place, so selection transitions are not cancelled.
 */
export const RANK_BAND_Z_INDEX = -10;
export const CONTENT_NODE_Z_INDEX = 2;

export function edgeZIndex(onLineage: boolean): number {
  return onLineage ? 1 : 0;
}
