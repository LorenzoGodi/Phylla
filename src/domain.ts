import { posterRankOf } from './ranks';
import type { Placement, ScientificNode } from './types';

export function activePlacements(placements: Placement[]): Placement[] {
  return placements.filter((placement) => placement.status === 'active' || placement.status === 'local_override');
}

export function buildRelations(placements: Placement[]) {
  const children = new Map<string, string[]>();
  const parent = new Map<string, string>();
  for (const placement of activePlacements(placements).sort((a, b) => a.order - b.order)) {
    parent.set(placement.childId, placement.parentId);
    const list = children.get(placement.parentId) ?? [];
    list.push(placement.childId);
    children.set(placement.parentId, list);
  }
  return { children, parent };
}

/** Order that appends a new child after the active children of `parentId`. */
export function nextChildOrder(placements: Placement[], parentId: string): number {
  const orders = activePlacements(placements)
    .filter((placement) => placement.parentId === parentId)
    .map((placement) => placement.order);
  return orders.length ? Math.max(...orders) + 1 : 0;
}

export function visibleNodeIds(options: {
  nodes: ScientificNode[];
  placements: Placement[];
  collapsedIds: string[];
  rankFilter: string | null;
}): Set<string> {
  const { children, parent } = buildRelations(options.placements);
  const allIds = new Set(options.nodes.map((node) => node.id));
  let visible = new Set(allIds);

  // Both walks track visited ids, so corrupted data with a cycle still returns.
  const hidden = new Set<string>();
  for (const collapsedId of options.collapsedIds) {
    const stack = [...(children.get(collapsedId) ?? [])];
    while (stack.length) {
      const id = stack.pop()!;
      // Inside a cycle the collapsed node is its own descendant: keep it.
      if (id === collapsedId || hidden.has(id)) continue;
      hidden.add(id);
      visible.delete(id);
      stack.push(...(children.get(id) ?? []));
    }
  }

  if (options.rankFilter) {
    const matches = new Set(
      options.nodes.filter((node) => posterRankOf(node) === options.rankFilter).map((node) => node.id)
    );
    const keep = new Set<string>();
    for (const id of matches) {
      if (!visible.has(id)) continue;
      keep.add(id);
      let current = id;
      while (parent.has(current)) {
        current = parent.get(current)!;
        // Every kept node already has its ancestors kept.
        if (keep.has(current)) break;
        keep.add(current);
      }
    }
    visible = new Set([...visible].filter((id) => keep.has(id)));
  }

  return visible;
}

/** The name a card shows. */
export function taxonDisplayName(node: Pick<ScientificNode, 'canonicalName'>): string {
  return node.canonicalName?.trim() || 'Taxon senza nome';
}

/** What assistive technology announces for a card: its name, then its rank, as search results show them. */
export function cardAccessibleName(node: Pick<ScientificNode, 'canonicalName' | 'rank'>): string {
  return `${taxonDisplayName(node)}, ${node.rank || 'clade'}`;
}

export function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesNode(node: ScientificNode, query: string): boolean {
  const normalized = normalizeSearch(query);
  if (!normalized) return true;
  return [node.canonicalName, node.rank, node.note, ...node.commonNames]
    .filter(Boolean)
    .some((value) => normalizeSearch(String(value)).includes(normalized));
}
