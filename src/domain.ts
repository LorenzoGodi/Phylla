import { posterRankOf } from './ranks';
import type { NodeKind, Placement, ScientificNode } from './types';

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

/**
 * Descendants of `id`, each counted once even in corrupted data with a cycle.
 * `counts` picks which ones, for example the cards and not anonymous junctions.
 */
export function countDescendants(
  children: ReadonlyMap<string, readonly string[]>,
  id: string,
  counts: (id: string) => boolean = () => true
): number {
  const seen = new Set([id]);
  const stack = [...(children.get(id) ?? [])];
  let total = 0;
  while (stack.length) {
    const next = stack.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    if (counts(next)) total += 1;
    stack.push(...(children.get(next) ?? []));
  }
  return total;
}

/**
 * Taxa that collapsing `id` hides: its descendants in the whole tree, cards only,
 * since anonymous junctions are no taxa. The canvas (button and wedge) and the
 * Inspector both count with this, so they name the same number.
 */
export function collapsedTaxaCount(
  children: ReadonlyMap<string, readonly string[]>,
  id: string,
  kindById: ReadonlyMap<string, NodeKind>
): number {
  return countDescendants(children, id, (descendantId) => kindById.get(descendantId) !== 'branch');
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

/** The part of the tree the Poster draws, in the form `buildVisualCladogram` and `describeBranches` take it. */
export function visibleTree(options: {
  nodes: ScientificNode[];
  placements: Placement[];
  collapsedIds: string[];
  rankFilter: string | null;
}) {
  const visible = visibleNodeIds(options);
  const allActivePlacements = activePlacements(options.placements);
  return {
    nodes: options.nodes.filter((node) => visible.has(node.id)),
    placements: allActivePlacements.filter(
      (placement) => visible.has(placement.childId) && visible.has(placement.parentId)
    ),
    allActivePlacements,
    allNodes: options.nodes,
    collapsedIds: options.collapsedIds
  };
}

/**
 * Why the Poster leaves out a taxon of the data: the collapsed ancestors that
 * hide it, nearest first, and whether the rank filter drops it even with every
 * branch expanded. Null for a taxon the data does not hold (yet).
 */
export function hiddenBy(
  id: string,
  options: { nodes: ScientificNode[]; placements: Placement[]; collapsedIds: string[]; rankFilter: string | null }
): { collapsedAncestors: string[]; byRankFilter: boolean } | null {
  if (!options.nodes.some((node) => node.id === id)) return null;
  const { parent } = buildRelations(options.placements);
  const collapsed = new Set(options.collapsedIds);
  const collapsedAncestors: string[] = [];
  // The walk tracks visited ids, so corrupted data with a cycle still returns.
  const seen = new Set([id]);
  for (let current = parent.get(id); current !== undefined && !seen.has(current); current = parent.get(current)) {
    seen.add(current);
    if (collapsed.has(current)) collapsedAncestors.push(current);
  }
  const byRankFilter = options.rankFilter !== null && !visibleNodeIds({ ...options, collapsedIds: [] }).has(id);
  return { collapsedAncestors, byRankFilter };
}

/**
 * Why the Poster has nothing to draw, if so: the rank filter matches no taxon of
 * the data ('rank'), or every match sits inside a collapsed branch ('collapsed'),
 * so only expanding brings them back. Null while the view draws something.
 */
export function emptyViewCause(options: {
  nodes: ScientificNode[];
  placements: Placement[];
  collapsedIds: string[];
  rankFilter: string | null;
}): 'rank' | 'collapsed' | null {
  if (visibleNodeIds(options).size) return null;
  return visibleNodeIds({ ...options, collapsedIds: [] }).size ? 'collapsed' : 'rank';
}

/** Each node's scientific parent: a local override wins over the placement it replaced. */
export function scientificParents(placements: Placement[]): Map<string, string> {
  const parentByChild = new Map<string, string>();
  for (const placement of activePlacements(placements)) {
    if (!parentByChild.has(placement.childId) || placement.status === 'local_override') {
      parentByChild.set(placement.childId, placement.parentId);
    }
  }
  return parentByChild;
}

/**
 * Whether a node has the same children, through the placements that hold (see
 * scientificParents), in two sets of placements: the local ones and those the
 * Open Tree verification read.
 */
export function sameChildren(parentId: string, placements: Placement[], reference: Placement[]): boolean {
  const childrenOf = (list: Placement[]) =>
    new Set([...scientificParents(list)].flatMap(([childId, holder]) => (holder === parentId ? [childId] : [])));
  const current = childrenOf(placements);
  const before = childrenOf(reference);
  return current.size === before.size && [...current].every((id) => before.has(id));
}

export interface TaxonRelative {
  node: ScientificNode;
  /** For an anonymous clade, the named taxa it groups first (its nearest named descendants). */
  members: ScientificNode[];
}

export interface TaxonRelations {
  /** From the root down to the taxon itself. */
  lineage: ScientificNode[];
  parent: ScientificNode | null;
  children: TaxonRelative[];
  /** The parent's other children. */
  sisters: TaxonRelative[];
}

/** Each node's children in placement order, through the placements that hold (see scientificParents). */
function childIdsByParent(placements: Placement[], parentByChild: Map<string, string>): Map<string, string[]> {
  const childIdsOf = new Map<string, string[]>();
  for (const placement of activePlacements(placements).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))) {
    // Only the placement that holds: an overridden one no longer links its child here.
    if (parentByChild.get(placement.childId) !== placement.parentId) continue;
    const list = childIdsOf.get(placement.parentId) ?? [];
    if (!list.includes(placement.childId)) list.push(placement.childId);
    childIdsOf.set(placement.parentId, list);
  }
  return childIdsOf;
}

/**
 * The named taxa an anonymous clade groups first: its nearest named descendants,
 * in placement order, through the anonymous clades below it.
 */
function namedMembersOf(
  id: string,
  nodeById: ReadonlyMap<string, ScientificNode>,
  childIdsOf: ReadonlyMap<string, string[]>
): ScientificNode[] {
  const members: ScientificNode[] = [];
  const seen = new Set([id]);
  const queue = [...(childIdsOf.get(id) ?? [])];
  while (queue.length) {
    const next = queue.shift()!;
    if (seen.has(next)) continue;
    seen.add(next);
    const node = nodeById.get(next);
    if (!node) continue;
    if (node.kind === 'branch') queue.push(...(childIdsOf.get(next) ?? []));
    else members.push(node);
  }
  return members;
}

/** The named taxa each anonymous clade groups first (see namedMembersOf), for text that names a clade. */
export function namedMembers(nodes: ScientificNode[], placements: Placement[]): (id: string) => ScientificNode[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const childIdsOf = childIdsByParent(placements, scientificParents(placements));
  return (id) => namedMembersOf(id, nodeById, childIdsOf);
}

/**
 * Where a taxon sits in the scientific tree, local overrides included: its path
 * from the root, its children and its parent's other children, in placement order.
 */
export function taxonRelations(nodeId: string, nodes: ScientificNode[], placements: Placement[]): TaxonRelations {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const parentByChild = scientificParents(placements);
  const childIdsOf = childIdsByParent(placements, parentByChild);
  const relativesOf = (ids: string[]): TaxonRelative[] =>
    ids.flatMap((id) => {
      const node = nodeById.get(id);
      return node ? [{ node, members: node.kind === 'branch' ? namedMembersOf(id, nodeById, childIdsOf) : [] }] : [];
    });

  const lineage: ScientificNode[] = [];
  const visited = new Set<string>();
  for (let cursor: string | undefined = nodeId; cursor && !visited.has(cursor); cursor = parentByChild.get(cursor)) {
    visited.add(cursor);
    const node = nodeById.get(cursor);
    if (!node) break;
    lineage.push(node);
  }

  const parentId = parentByChild.get(nodeId);
  return {
    lineage: lineage.reverse(),
    parent: (parentId && nodeById.get(parentId)) || null,
    children: relativesOf(childIdsOf.get(nodeId) ?? []),
    sisters: relativesOf(parentId ? (childIdsOf.get(parentId) ?? []).filter((id) => id !== nodeId) : [])
  };
}

/**
 * The name a card shows. A species still to identify, stored with question marks
 * for its epithet ('Spathiphyllum ???'), is shown as botanists write it,
 * 'Spathiphyllum sp.': the placeholder is never printed. A hybrid stored with an
 * x for its sign ('Fragaria x ananassa') shows the sign, 'Fragaria × ananassa'.
 */
export function taxonDisplayName(node: Pick<ScientificNode, 'canonicalName'>): string {
  return (
    node.canonicalName
      ?.trim()
      .replace(/\s+\?+$/, ' sp.')
      .replace(/^(\p{Lu}\p{Ll}+) x (?=\p{Ll})/u, '$1 × ') || 'Taxon senza nome'
  );
}

/** What assistive technology announces for a card: its name, then its rank, as search results show them. */
export function cardAccessibleName(node: Pick<ScientificNode, 'canonicalName' | 'rank'>): string {
  return `${taxonDisplayName(node)}, ${node.rank || 'clade'}`;
}

export function normalizeSearch(value: string): string {
  return (
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      // A hybrid's sign reads as the x it is typed with (see taxonDisplayName), one character for one.
      .replace(/×/g, 'x')
      .toLowerCase()
      .trim()
  );
}

/**
 * Whether `query` names `node`. The name is matched as the card shows it ('Spathiphyllum sp.', never
 * the stored placeholder), so what a user reads is what finds the taxon and what the result highlights.
 */
export function matchesNode(node: ScientificNode, query: string): boolean {
  const normalized = normalizeSearch(query);
  if (!normalized) return true;
  return [node.canonicalName && taxonDisplayName(node), node.rank, node.note, ...node.commonNames]
    .filter(Boolean)
    .some((value) => normalizeSearch(String(value)).includes(normalized));
}
