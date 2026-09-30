// The local Phylla tree as the branch-support pipeline sees it. Pure.
import { compareCodeUnits } from './canonical-json.mjs';

const ACTIVE = new Set(['active', 'local_override']);

export const isNamed = (node) => (node?.kind === 'taxon' || node?.kind === 'clade') && node.canonicalName != null;

/**
 * Builds the active topology of a seed (or any `{nodes, placements}` snapshot).
 * Children are ordered by `(order, id)`, ids compared by code unit.
 */
export function buildLocalTree(seed) {
  const nodeById = new Map(seed.nodes.map((node) => [node.id, node]));
  const active = seed.placements.filter((placement) => ACTIVE.has(placement.status));
  const placementsByParent = new Map();
  const parentOf = new Map();
  const placementOfChild = new Map();
  for (const placement of active) {
    if (parentOf.has(placement.childId)) {
      throw new Error(`Il nodo ${placement.childId} ha più di un collocamento attivo`);
    }
    parentOf.set(placement.childId, placement.parentId);
    placementOfChild.set(placement.childId, placement);
    const list = placementsByParent.get(placement.parentId) ?? [];
    list.push(placement);
    placementsByParent.set(placement.parentId, list);
  }
  const childrenById = new Map();
  for (const [parentId, list] of placementsByParent) {
    list.sort((a, b) => a.order - b.order || compareCodeUnits(a.childId, b.childId));
    childrenById.set(
      parentId,
      list.map((placement) => placement.childId)
    );
  }
  const children = (id) => childrenById.get(id) ?? [];
  const isLeaf = (id) => children(id).length === 0;
  const named = seed.nodes.filter(isNamed).map((node) => node.id);
  const multiChildParents = [...childrenById.keys()].filter((id) => children(id).length >= 2).sort(compareCodeUnits);

  const localIndexCache = new Map();
  const localIndex = (parentId, childId) => {
    let index = localIndexCache.get(parentId);
    if (!index) {
      index = new Map(children(parentId).map((id, position) => [id, position]));
      localIndexCache.set(parentId, index);
    }
    return index.get(childId) ?? -1;
  };

  /** Pre-order list of `id` and its descendants (local order). */
  const subtree = (id) => {
    const out = [];
    const stack = [id];
    while (stack.length) {
      const current = stack.pop();
      out.push(current);
      const kids = children(current);
      for (let k = kids.length - 1; k >= 0; k--) stack.push(kids[k]);
    }
    return out;
  };
  const subtreeNamed = (id) => subtree(id).filter((x) => isNamed(nodeById.get(x)));
  const leavesOf = (id) => subtree(id).filter(isLeaf);

  /**
   * F(id): the named nodes reached from `children(id)` descending through branch nodes only
   * (pre-order, local order). For a named Q this is its frontier; for a branch B it is the part of
   * its context's frontier that lies inside subtree(B).
   */
  const frontier = (id) => {
    const out = [];
    const stack = [...children(id)].reverse();
    while (stack.length) {
      const current = stack.pop();
      const node = nodeById.get(current);
      if (node?.kind === 'branch') {
        const kids = children(current);
        for (let k = kids.length - 1; k >= 0; k--) stack.push(kids[k]);
      } else out.push(current);
    }
    return out;
  };
  /** Nearest named ancestor of a branch node. */
  const ctx = (id) => {
    let current = parentOf.get(id);
    while (current && nodeById.get(current)?.kind === 'branch') current = parentOf.get(current);
    return current ?? null;
  };
  /** True when `id` is `ancestor` or lies below it. */
  const isWithin = (id, ancestor) => {
    for (let current = id; current != null; current = parentOf.get(current)) if (current === ancestor) return true;
    return false;
  };
  const branchIds = seed.nodes
    .filter((node) => node.kind === 'branch')
    .map((node) => node.id)
    .sort(compareCodeUnits);

  return {
    nodeById,
    children,
    parentOf,
    placementOfChild,
    isLeaf,
    named,
    multiChildParents,
    branchIds,
    frontier,
    ctx,
    subtree,
    subtreeNamed,
    leavesOf,
    localIndex,
    isWithin
  };
}

export const displayName = (tree, id) => {
  const node = tree.nodeById.get(id);
  if (!node) return `[${id}]`;
  return node.kind === 'branch' ? `#${id.replace(/^legacy-/, '')}` : (node.canonicalName ?? `[${id}]`);
};
