// Tier 1 (node_info along the path) and Tier 2 (unit-level re-test on the synthesis input) evidence, and the status
// of a claim. Pure.
import { compareCodeUnits } from './canonical-json.mjs';
import { preorderOf } from './newick.mjs';
import { TAXONOMY_KEY } from './policy.mjs';

/**
 * Tier 1 on the path nodes N₁…N_k of a claim (node_info projections, low → high).
 * `S`: supporting or partial-path trees on any path node (taxonomy excluded).
 * `C1`: trees whose same source node conflicts with every path node, with those source nodes.
 */
export function tier1(pathNodeInfos) {
  const S = new Set();
  for (const info of pathNodeInfos) {
    for (const key of [...(info.supported_by ?? []), ...(info.partial_path_of ?? [])]) {
      if (!TAXONOMY_KEY.test(key)) S.add(key);
    }
  }
  const C1 = new Map();
  if (pathNodeInfos.length) {
    const first = pathNodeInfos[0].conflicts_with ?? {};
    for (const tree of Object.keys(first).sort(compareCodeUnits)) {
      if (TAXONOMY_KEY.test(tree)) continue;
      let common = new Set(first[tree]);
      for (const info of pathNodeInfos.slice(1)) {
        const nodes = info.conflicts_with?.[tree];
        if (!nodes) {
          common = new Set();
          break;
        }
        const here = new Set(nodes);
        common = new Set([...common].filter((node) => here.has(node)));
        if (!common.size) break;
      }
      if (common.size) C1.set(tree, [...common].sort(compareCodeUnits));
    }
  }
  const supporting = [...S].sort(compareCodeUnits);
  return { S: supporting, C1, taxonomyOnly: supporting.length === 0 };
}

/** Candidate trees of a claim: S ∪ C₁, sorted. */
export const candidateTrees = (t1) => [...new Set([...t1.S, ...t1.C1.keys()])].sort(compareCodeUnits);

/**
 * Ancestry of the global anchor set G inside Γ: for every anchor, the G anchors strictly above it (low → high)
 * and strictly below it. `ownersOf(anchor)` returns the local named nodes that own an anchor;
 * `memberOwnersOf(anchor)` the local nodes whose impure majority core holds that anchor as one of its own
 * taxonomic members (member anchors never own anything in the purity check).
 */
export function buildAnchorIndex(gIndex, G, ownersOf, memberOwnersOf = () => []) {
  const above = new Map();
  const below = new Map();
  for (const label of G) {
    const node = gIndex.byLabel.get(label);
    const list = [];
    for (let current = gIndex.parent.get(node); current; current = gIndex.parent.get(current)) {
      if (G.has(current.label)) list.push(current.label);
    }
    above.set(label, list);
  }
  for (const label of G) {
    for (const ancestor of above.get(label)) {
      const list = below.get(ancestor) ?? [];
      list.push(label);
      below.set(ancestor, list);
    }
  }
  return {
    owners: ownersOf,
    memberOwners: memberOwnersOf,
    ancestors: (label) => above.get(label) ?? [],
    anchorsBelow: (label) => below.get(label) ?? []
  };
}

/**
 * Anchor → unit assignment for one context: the unit a tip of a source tree counts for in Tier 2.
 * `anchorIndex`: `{ancestors(a) → G anchors strictly above a, low → high; owners(a) → local ids;
 *   memberOwners(a) → local ids whose impure core has a as a member; anchorsBelow(a) → G anchors below a}`.
 * `unitOf(localId)`: the unit of the context that contains a local node, or null.
 *
 * The walk goes up from a tip's lowest anchor to the first anchor owned by a unit of the context. It stops
 * unassigned at an anchor shared by several units, or owned by one unit but holding another unit's anchor below
 * it (an impure majority core, e.g. Icacinales around Garryales and the core lamiids). There a tip is still
 * assigned when the walk passed through one of that unit's own member anchors (a taxonomic member placed inside
 * the core) that holds no other unit's anchor.
 */
export function makeAssigner(anchorIndex, unitOf) {
  const CONTINUE = Symbol('continue');
  const unitsIn = (localIds) => [...new Set(localIds.map(unitOf).filter((unit) => unit != null))];
  const memoize = (compute) => {
    const cache = new Map();
    return (key) => {
      if (!cache.has(key)) cache.set(key, compute(key));
      return cache.get(key);
    };
  };
  const unitsOwning = memoize((anchor) => unitsIn(anchorIndex.owners(anchor)));
  const memberUnits = memoize((anchor) => unitsIn(anchorIndex.memberOwners?.(anchor) ?? []));
  const holdsOther = (anchor, unit) =>
    anchorIndex.anchorsBelow(anchor).some((below) => unitsOwning(below).some((u) => u !== unit));
  const evaluate = memoize((anchor) => {
    const units = unitsOwning(anchor);
    if (!units.length) return CONTINUE;
    if (units.length > 1) return { units };
    return holdsOther(anchor, units[0]) ? { units, impure: true } : { unit: units[0] };
  });
  const rescueAt = memoize((anchor) => {
    const units = memberUnits(anchor);
    if (!units.length) return undefined;
    return units.length === 1 && !holdsOther(anchor, units[0]) ? units[0] : null;
  });
  return memoize((label) => {
    let rescue;
    for (const anchor of [label, ...anchorIndex.ancestors(label)]) {
      if (rescue === undefined) rescue = rescueAt(anchor);
      const here = evaluate(anchor);
      if (here === CONTINUE) continue;
      if (here.unit) return here.unit;
      return rescue != null && here.units.includes(rescue) ? rescue : null;
    }
    return null;
  });
}

/** Parses a collapsed leaf label `anchor*count`. */
export const parseCollapsedLabel = (label) => {
  const star = label.lastIndexOf('*');
  return star < 0
    ? { anchor: label, count: 1 }
    : { anchor: label.slice(0, star), count: Number(label.slice(star + 1)) };
};

/**
 * Unit-level verdict of one projected source tree on claim X in context units U (Tier 2).
 * `projectedTree`: parsed collapsed newick; `assign(label)` → unit or null; `unitIds`: U in local order.
 */
export function unitVerdict(projectedTree, assign, unitIds, X, { rogueTips = 'keep' } = {}) {
  const order = new Map(unitIds.map((id, index) => [id, index]));
  const byLocal = (a, b) => order.get(a) - order.get(b);
  const inX = new Set(X);
  const nodes = preorderOf(projectedTree);
  const unitOfLeaf = new Map();
  for (const node of nodes) {
    if (node.children.length) continue;
    const unit = assign(parseCollapsedLabel(node.label).anchor);
    if (unit == null || !order.has(unit)) continue;
    unitOfLeaf.set(node, unit);
  }
  const rogue = rogueTips === 'majority' ? dropRogueTips(nodes, unitOfLeaf) : {};
  const leafCount = new Map();
  for (const unit of unitOfLeaf.values()) leafCount.set(unit, (leafCount.get(unit) ?? 0) + 1);
  const present = [...leafCount.keys()].sort(byLocal);
  const presentX = present.filter((unit) => inX.has(unit));
  const presentO = present.filter((unit) => !inX.has(unit));
  const base = {
    presentX,
    presentO,
    ...(Object.keys(rogue).length ? { rogueTips: sortedByLocal(rogue, byLocal) } : {})
  };
  if (presentX.length < 2 || presentO.length === 0) return { verdict: 'uninformative', ...base };

  const below = new Map();
  for (let k = nodes.length - 1; k >= 0; k--) {
    const node = nodes[k];
    const here = new Map();
    const own = unitOfLeaf.get(node);
    if (own) here.set(own, 1);
    for (const child of node.children)
      for (const [unit, n] of below.get(child)) here.set(unit, (here.get(unit) ?? 0) + n);
    below.set(node, here);
  }
  let contradiction = null;
  let supports = false;
  for (const node of nodes) {
    if (!node.children.length) continue;
    const here = below.get(node);
    const full = present.filter((unit) => here.get(unit) === leafCount.get(unit));
    const none = present.filter((unit) => !here.has(unit));
    if (!contradiction) {
      const excluded = none.filter((unit) => inX.has(unit));
      if (full.some((unit) => inX.has(unit)) && full.some((unit) => !inX.has(unit)) && excluded.length) {
        contradiction = { witness: node.label || null, inside: full, excluded };
      }
    }
    if (!supports && presentX.every((unit) => full.includes(unit)) && presentO.every((unit) => none.includes(unit))) {
      supports = true;
    }
  }
  if (contradiction) return { verdict: 'contradicts', ...contradiction, ...base };
  return { verdict: supports ? 'supports' : 'silent', ...base };
}

/**
 * Placed units of the context that no supporting tree samples (neither inside nor outside the claim), in the
 * order of `placedUnits`. Support that never saw a unit says nothing about which side of the split it is on.
 */
export function unsampledUnits(verdicts, placedUnits) {
  const seen = new Set(
    verdicts.filter((v) => v.verdict === 'supports').flatMap((v) => [...(v.presentX ?? []), ...(v.presentO ?? [])])
  );
  return placedUnits.filter((unit) => !seen.has(unit));
}

const sortedByLocal = (object, byLocal) =>
  Object.fromEntries(
    Object.keys(object)
      .sort(byLocal)
      .map((key) => [key, object[key]])
  );

/**
 * Majority core of every unit in one projected source tree, the counterpart of the majority core of a broken
 * taxon in the synthetic tree. A unit whose tips form a clade among the units of the context is kept whole. A
 * unit that does not is represented by its majority clade: from the MRCA of its tips, the walk moves into the
 * child holding a strict majority of the unit's tips, to the MRCA of the unit's tips there, for as long as the
 * current node also holds another unit. Tips of the unit outside that clade are rogue and ignored.
 * Mutates `unitOfLeaf`; returns `{unit: rogue tip count}`.
 */
export function dropRogueTips(nodes, unitOfLeaf) {
  const tipsBelow = new Map();
  for (let k = nodes.length - 1; k >= 0; k--) {
    const node = nodes[k];
    const here = new Map();
    const own = unitOfLeaf.get(node);
    if (own) here.set(own, parseCollapsedLabel(node.label).count);
    for (const child of node.children)
      for (const [unit, n] of tipsBelow.get(child)) here.set(unit, (here.get(unit) ?? 0) + n);
    tipsBelow.set(node, here);
  }
  const tipsOf = (node, unit) => tipsBelow.get(node).get(unit) ?? 0;
  const mrcaWithin = (node, unit) => {
    let current = node;
    for (;;) {
      const holding = current.children.filter((child) => tipsOf(child, unit) > 0);
      if (holding.length !== 1) return current;
      current = holding[0];
    }
  };
  const holdsOthers = (node, unit) => [...tipsBelow.get(node).keys()].some((other) => other !== unit);
  const root = nodes[0];
  const kept = new Map();
  for (const [unit, total] of tipsBelow.get(root)) {
    let core = mrcaWithin(root, unit);
    while (holdsOthers(core, unit)) {
      const next = core.children.find((child) => 2 * tipsOf(child, unit) > total);
      if (!next) break;
      core = mrcaWithin(next, unit);
    }
    kept.set(unit, new Set(preorderOf(core)));
  }
  const rogue = {};
  for (const [leaf, unit] of [...unitOfLeaf]) {
    if (kept.get(unit).has(leaf)) continue;
    unitOfLeaf.delete(leaf);
    rogue[unit] = (rogue[unit] ?? 0) + parseCollapsedLabel(leaf.label).count;
  }
  return rogue;
}

/**
 * Status of a claim from Tier 1 and the Tier 2 verdicts. `verdicts`: `[{tree, verdict, presentX, presentO}]` where
 * verdict is `contradicts | supports | silent | uninformative | unavailable`. `placedUnits`: the context's placed
 * units; a claim is `supported` only when its supporting trees, together, sample every one of them.
 */
export function claimStatus(t1, verdicts, placedUnits = []) {
  const contradicts = verdicts.some(
    (v) => v.verdict === 'contradicts' || (v.verdict === 'unavailable' && t1.C1.has(v.tree))
  );
  if (contradicts) return 'contested';
  if (verdicts.some((v) => v.verdict === 'supports')) {
    return unsampledUnits(verdicts, placedUnits).length ? 'no_direct_support' : 'supported';
  }
  if (t1.S.length === 0) return 'taxonomy_only';
  return 'no_direct_support';
}
