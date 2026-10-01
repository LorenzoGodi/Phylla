// Children-mode and frontier-mode analysis of a set of units against the synthetic tree. Pure.
import { compareCodeUnits, sha256 } from './canonical-json.mjs';
import { toNewick } from './newick.mjs';

/**
 * Restriction of the global induced tree Γ to an anchor set S: the nodes that are ancestors-or-self of some
 * s ∈ S and descendants-or-self of mrca(S), unary knuckles included. Equals `induced_subtree(S)`.
 */
export function restrict(gIndex, anchorLabels) {
  const nodes = [];
  for (const label of new Set(anchorLabels)) {
    const node = gIndex.byLabel.get(label);
    if (!node) throw new Error(`restrict: ${label} non è nell’albero indotto globale`);
    nodes.push(node);
  }
  if (!nodes.length) return null;
  let top = nodes[0];
  for (const node of nodes) top = gIndex.lca(top, node);
  const keep = new Set();
  for (const node of nodes) {
    let current = node;
    while (current && !keep.has(current)) {
      keep.add(current);
      current = current === top ? null : gIndex.parent.get(current);
    }
  }
  const childrenOf = new Map();
  for (const node of keep)
    childrenOf.set(
      node,
      node.children.filter((child) => keep.has(child))
    );
  const preorder = [];
  const stack = [top];
  while (stack.length) {
    const node = stack.pop();
    preorder.push(node);
    const kids = childrenOf.get(node);
    for (let k = kids.length - 1; k >= 0; k--) stack.push(kids[k]);
  }
  const bottomUp = [...preorder].reverse();
  const newick = () => {
    const copy = new Map();
    for (const node of bottomUp)
      copy.set(node, { label: node.label, children: childrenOf.get(node).map((c) => copy.get(c)) });
    return toNewick(copy.get(top));
  };
  return { root: top, nodes: keep, childrenOf, preorder, bottomUp, newick };
}

export const junctionId = (leafIds) => `j${sha256([...leafIds].sort(compareCodeUnits).join('|')).slice(0, 8)}`;

/**
 * Anchors of each unit whose synth node strictly contains an anchor of another unit. Such an anchor stands
 * for a group that, in the synth, also holds that other unit: typically an OTT taxon whose circumscription differs
 * from the local one (OTT's Monstereae ott61088 includes Spathiphyllum, which the seed keeps in Spathiphylleae), or
 * a majority core around a sibling. Returns `Map<unitId, label[]>` over the units' current anchors.
 */
export function swallowingAnchors(gIndex, effective) {
  const out = new Map();
  const ids = [...effective.keys()].filter((id) => effective.get(id).length);
  const nodesOf = (id) => effective.get(id).map((label) => gIndex.byLabel.get(label));
  for (const id of ids) {
    const others = ids.filter((other) => other !== id).flatMap(nodesOf);
    const swallowing = effective.get(id).filter((label) => {
      const node = gIndex.byLabel.get(label);
      return others.some((other) => other !== node && gIndex.isAncestor(node, other));
    });
    if (swallowing.length) out.set(id, swallowing);
  }
  return out;
}

/**
 * Children-mode analysis of `units` = `[{id, anchors: synthNode[]}]` in local order: effective anchors, the
 * restriction R of Γ to them, the complete clusters of R and the integrity of every placed unit.
 * `parentAnchor` (a synth node of kind `taxon`) enables the membership check.
 *
 * An anchor that swallows another unit's anchor is set aside while its unit keeps at least one other anchor: the
 * unit's remaining anchors (its named descendants) decide where it sits. A unit made only of swallowing anchors
 * holds a sibling inside its own clade and is `entangled_nested`.
 */
export function analyzeUnits(gIndex, units, { parentAnchor = null } = {}) {
  const order = new Map(units.map((unit, index) => [unit.id, index]));
  const byLocal = (a, b) => order.get(a) - order.get(b);
  const keyOf = (ids) => [...ids].sort(byLocal).join('|');
  const parentNode = parentAnchor ? (gIndex.byLabel.get(parentAnchor) ?? null) : null;
  const outside = new Set();
  const effective = new Map();
  for (const unit of units) {
    let anchors = [...new Set(unit.anchors)].filter((label) => gIndex.byLabel.has(label)).sort(compareCodeUnits);
    if (parentNode && anchors.some((label) => !gIndex.isAncestor(parentNode, gIndex.byLabel.get(label)))) {
      outside.add(unit.id);
      anchors = [];
    }
    effective.set(unit.id, anchors);
  }
  const setAside = new Map();
  for (const [id, labels] of swallowingAnchors(gIndex, effective)) {
    if (labels.length === effective.get(id).length) continue;
    const drop = new Set(labels);
    setAside.set(id, labels);
    effective.set(
      id,
      effective.get(id).filter((label) => !drop.has(label))
    );
  }
  const placed = units.filter((unit) => effective.get(unit.id).length).map((unit) => unit.id);
  const unplaced = units.filter((unit) => !effective.get(unit.id).length).map((unit) => unit.id);
  const integrity = new Map();
  const clusters = new Map();
  const base = { order, keyOf, placed, unplaced, outside, effective, setAside, clusters, integrity, sharedAnchors: [] };
  if (placed.length <= 1) {
    for (const id of placed) integrity.set(id, { kind: 'coherent' });
    return { ...base, restricted: placed.length ? restrict(gIndex, effective.get(placed[0])) : null };
  }

  const R = restrict(
    gIndex,
    placed.flatMap((id) => effective.get(id))
  );
  const owners = new Map();
  for (const id of placed)
    for (const label of effective.get(id)) {
      const list = owners.get(label) ?? [];
      list.push(id);
      owners.set(label, list);
    }
  const shared = new Set([...owners].filter(([, list]) => list.length > 1).map(([label]) => label));
  const sharedUnits = new Set([...shared].flatMap((label) => owners.get(label)));
  const total = new Map(placed.map((id) => [id, effective.get(id).length]));

  const countBelow = (skipShared) => {
    const counts = new Map();
    for (const node of R.bottomUp) {
      const here = new Map();
      if (!(skipShared && shared.has(node.label))) {
        for (const id of owners.get(node.label) ?? []) here.set(id, (here.get(id) ?? 0) + 1);
      }
      for (const child of R.childrenOf.get(node))
        for (const [id, n] of counts.get(child)) here.set(id, (here.get(id) ?? 0) + n);
      counts.set(node, here);
    }
    return counts;
  };
  const counts = countBelow(false);
  const countsNoShared = shared.size ? countBelow(true) : counts;
  const unitsAt = (node) => [...counts.get(node).keys()].sort(byLocal);
  const isComplete = (node) => [...counts.get(node)].every(([id, n]) => n === total.get(id));

  for (const node of R.bottomUp) {
    if (!isComplete(node)) continue;
    const members = unitsAt(node);
    const key = members.join('|');
    if (!clusters.has(key)) clusters.set(key, { key, units: members, pathNodes: [] });
    clusters.get(key).pathNodes.push(node.label);
  }
  assertLaminar([...clusters.values()]);

  for (const id of placed) {
    const isShared = sharedUnits.has(id);
    if (!isShared && clusters.has(id)) {
      integrity.set(id, { kind: 'coherent' });
      continue;
    }
    const m = R.bottomUp.find((node) => (counts.get(node).get(id) ?? 0) === total.get(id));
    // Nested: a child of m holds the unit together with another one, or m is the unit's own (unshared) anchor and
    // another unit sits below it (the unit's clade holds a sibling).
    const nested =
      R.childrenOf.get(m).some((child) => {
        const below = countsNoShared.get(child);
        return below.has(id) && below.size >= 2;
      }) ||
      (!shared.has(m.label) && effective.get(id).includes(m.label) && unitsAt(m).some((other) => other !== id));
    integrity.set(id, {
      kind: nested ? 'entangled_nested' : 'entangled_unresolved',
      mrca: m.label,
      entangledWith: unitsAt(m).filter((other) => other !== id),
      ...(isShared ? { sharedAnchor: true } : {})
    });
  }
  return { ...base, restricted: R, owners, sharedAnchors: [...shared].sort(compareCodeUnits) };
}

/** Complete clusters are nested or disjoint (laminar); anything else is a bug. */
export function assertLaminar(list) {
  for (let i = 0; i < list.length; i++) {
    const a = new Set(list[i].units);
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j].units;
      const common = b.filter((id) => a.has(id)).length;
      if (common && common !== a.size && common !== b.length) {
        throw new Error(`Cluster non laminari: {${list[i].units}} e {${b}}`);
      }
    }
  }
}

export const properClusters = (analysis) =>
  [...analysis.clusters.values()].filter(
    (cluster) => cluster.units.length >= 2 && cluster.units.length < analysis.placed.length
  );

/**
 * Split tree of a parent from the proper clusters of its analysis, without statuses.
 * Returns `{id, leafIds, arms, clusterKey?}` where arms are `{childId}` or nested junctions.
 */
export function buildSplitTree(analysis, localOrder) {
  const index = new Map(localOrder.map((id, position) => [id, position]));
  const byLocal = (a, b) => index.get(a) - index.get(b);
  const minIndex = (arm) =>
    arm.childId ? index.get(arm.childId) : Math.min(...arm.leafIds.map((id) => index.get(id)));
  const proper = properClusters(analysis);
  const build = (members, isRoot) => {
    const memberSet = new Set(members);
    const inner = proper.filter(
      (cluster) => cluster.units.length < members.length && cluster.units.every((id) => memberSet.has(id))
    );
    const maximal = inner.filter(
      (cluster) =>
        !inner.some(
          (other) =>
            other !== cluster &&
            other.units.length > cluster.units.length &&
            cluster.units.every((id) => other.units.includes(id))
        )
    );
    const covered = new Set(maximal.flatMap((cluster) => cluster.units));
    const arms = [
      ...maximal.map((cluster) => build(cluster.units, false)),
      ...members.filter((id) => !covered.has(id)).map((id) => ({ childId: id }))
    ].sort((a, b) => minIndex(a) - minIndex(b));
    const leafIds = [...members].sort(byLocal);
    return isRoot
      ? { id: 'root', leafIds, arms }
      : { id: junctionId(leafIds), leafIds, arms, clusterKey: analysis.keyOf(leafIds) };
  };
  const all = [...localOrder];
  let root;
  if (analysis.placed.length <= 1) {
    root = { id: 'root', leafIds: all, arms: all.map((id) => ({ childId: id })) };
  } else {
    const placedRoot = build([...analysis.placed].sort(byLocal), true);
    root = {
      id: 'root',
      leafIds: all,
      arms: [...placedRoot.arms, ...[...analysis.unplaced].sort(byLocal).map((id) => ({ childId: id }))]
    };
  }
  checkSplitTree(root, localOrder);
  return root;
}

/** Invariants: ≥ 2 arms, leafIds = disjoint union of the arms' leaves, every child in exactly one arm. */
export function checkSplitTree(root, localOrder) {
  const seen = new Set();
  const visit = (junction) => {
    if (junction.arms.length < 2) throw new Error(`Snodo ${junction.id} con meno di due bracci`);
    const leaves = [];
    for (const arm of junction.arms) {
      if (arm.childId) {
        if (seen.has(arm.childId)) throw new Error(`Figlio ${arm.childId} in più bracci`);
        seen.add(arm.childId);
        leaves.push(arm.childId);
      } else leaves.push(...visit(arm));
    }
    const expected = [...junction.leafIds].sort(compareCodeUnits).join('|');
    if ([...leaves].sort(compareCodeUnits).join('|') !== expected) {
      throw new Error(`Snodo ${junction.id}: leafIds diversi dall’unione dei bracci`);
    }
    return leaves;
  };
  visit(root);
  if (seen.size !== localOrder.length || localOrder.some((id) => !seen.has(id))) {
    throw new Error('Il piano non contiene esattamente i figli del genitore');
  }
}

/**
 * Frontier-mode verdicts (cluster, untestable, unresolved or contradicted) for the local clusters `[{id, units}]` of
 * one context.
 * Returns `Map<branchId, {kind, key?, unplacedUnits?, alternatives?}>`; alternatives are
 * `{units, pathNodes, key}` sorted by size and then by ids.
 */
export function frontierVerdicts(analysis, localClusters) {
  const unplaced = new Set(analysis.unplaced);
  const proper = properClusters(analysis);
  const out = new Map();
  const altOrder = (a, b) =>
    a.units.length - b.units.length ||
    compareCodeUnits([...a.units].sort(compareCodeUnits).join('|'), [...b.units].sort(compareCodeUnits).join('|'));
  for (const { id, units } of localClusters) {
    const X = new Set(units);
    const key = analysis.keyOf(units);
    const unplacedUnits = units.filter((unit) => unplaced.has(unit));
    if (unplacedUnits.length || analysis.placed.every((unit) => X.has(unit))) {
      out.set(id, { kind: 'untestable', unplacedUnits });
      continue;
    }
    if (analysis.clusters.has(key)) {
      out.set(id, { kind: 'cluster', key });
      continue;
    }
    const alternatives = proper.filter(
      (cluster) =>
        cluster.units.some((unit) => X.has(unit)) &&
        !cluster.units.every((unit) => X.has(unit)) &&
        !units.every((unit) => cluster.units.includes(unit))
    );
    if (alternatives.length) {
      out.set(id, {
        kind: 'contradicted',
        alternatives: [...alternatives]
          .sort(altOrder)
          .map(({ units: u, pathNodes, key: k }) => ({ units: u, pathNodes, key: k }))
      });
      continue;
    }
    const nestedOut = units.find((unit) => {
      const info = analysis.integrity.get(unit);
      return info?.kind === 'entangled_nested' && info.entangledWith.some((other) => !X.has(other));
    });
    if (nestedOut) {
      const info = analysis.integrity.get(nestedOut);
      const members = [nestedOut, ...info.entangledWith].sort((a, b) => analysis.order.get(a) - analysis.order.get(b));
      const altKey = members.join('|');
      const cluster = analysis.clusters.get(altKey);
      out.set(id, {
        kind: 'contradicted',
        alternatives: [{ units: members, pathNodes: cluster ? cluster.pathNodes : [info.mrca], key: altKey }]
      });
      continue;
    }
    out.set(id, { kind: 'unresolved_in_synth' });
  }
  return out;
}

/**
 * Anchors of poster taxa outside a local clade's context that the synthetic tree places inside the clade. The
 * frontier test only sees the context's own units (the named nodes of the clade's nearest named ancestor), so a clade
 * whose units synth mixes with taxa outside that ancestor passes it: within the fabids, clade COM and the nitrogen-
 * fixing clade form a cluster, but their MRCA also holds Picramniales, Sapindales, Huerteales, Brassicales and Malvales
 * (COM's nuclear placement among the malvids). These are the anchors of Γ below the MRCA of the clade's effective
 * anchors whose owners all lie outside the context (`isOutside`), except an anchor that holds one of the clade's own:
 * that is a wider circumscription of a taxon, not a placement inside the clade (as the swallowing anchors of
 * `analyzeUnits`). Such an anchor contradicts the clade when it shares a child of the MRCA with some of the clade's
 * anchors (`labels`: synth groups part of the clade with it); one in a child of its own only leaves a polytomy of the
 * MRCA unresolved (`loose`). `anchorLabels`: the anchors of Γ; `ownersOf(label)`: the local ids owning one.
 * Returns `{mrca, labels, loose}` (labels sorted), or null when the clade has no placed anchor.
 */
export function outsideAnchors(gIndex, analysis, units, anchorLabels, ownersOf, isOutside) {
  const own = units.flatMap((unit) => analysis.effective.get(unit) ?? []).map((label) => gIndex.byLabel.get(label));
  if (!own.length) return null;
  let mrca = own[0];
  for (const node of own) mrca = gIndex.lca(mrca, node);
  const within = (node, ancestor) => node === ancestor || gIndex.isAncestor(ancestor, node);
  const foreign = anchorLabels.filter((label) => {
    const node = gIndex.byLabel.get(label);
    if (!node || !within(node, mrca) || own.some((mine) => within(mine, node))) return false;
    const owners = ownersOf(label);
    return owners.length > 0 && owners.every(isOutside);
  });
  const mixed = (label) => {
    const node = gIndex.byLabel.get(label);
    const child = mrca.children.find((candidate) => within(node, candidate));
    return child != null && own.some((mine) => within(mine, child));
  };
  const sorted = (labels) => [...labels].sort(compareCodeUnits);
  return {
    mrca: mrca.label,
    labels: sorted(foreign.filter(mixed)),
    loose: sorted(foreign.filter((label) => !mixed(label)))
  };
}

/**
 * Which anchors of a nested unit make it inseparable from the siblings it holds in the restriction R
 * (`entangledWith`). The unit's core is its largest clade of R (most of its anchors, then first in pre-order) that holds
 * none of those siblings' anchors; its other anchors cross. A crossing anchor inside the MRCA of the siblings and the
 * core groups `with` the siblings (Dilleniales with Gunnerales; Santalales and Caryophyllales with the superrosids);
 * one outside it sits `outside` both (Vitales beside Saxifragales and the other rosids, Bruniales beside Asterales and
 * the other campanulids, Pinales beside Gnetales and the other conifers). Without such a clade nothing is named.
 * Returns `{siblings, with: label[], outside: label[]}`.
 */
export function crossingAnchors(analysis, id) {
  const R = analysis.restricted;
  const info = analysis.integrity.get(id);
  const siblings = [...(info?.entangledWith ?? [])];
  const mine = new Set(analysis.effective.get(id) ?? []);
  const theirs = new Set(siblings.flatMap((other) => analysis.effective.get(other) ?? []));
  const counts = new Map();
  for (const node of R.bottomUp) {
    let own = mine.has(node.label) ? 1 : 0;
    let foreign = theirs.has(node.label);
    for (const child of R.childrenOf.get(node)) {
      own += counts.get(child).own;
      foreign ||= counts.get(child).foreign;
    }
    counts.set(node, { own, foreign });
  }
  let core = null;
  for (const node of R.preorder) {
    const here = counts.get(node);
    if (!here.foreign && here.own > (core ? counts.get(core).own : 0)) core = node;
  }
  const empty = { siblings, with: [], outside: [] };
  if (!core) return empty;
  const below = (node) => {
    const out = new Set();
    const stack = [node];
    while (stack.length) {
      const current = stack.pop();
      out.add(current.label);
      stack.push(...R.childrenOf.get(current));
    }
    return out;
  };
  const inCore = below(core);
  const crossing = [...mine].filter((label) => !inCore.has(label));
  // MRCA of the siblings' anchors and the core: the lowest ancestor of the core holding every sibling anchor.
  const parent = new Map();
  for (const node of R.preorder) for (const child of R.childrenOf.get(node)) parent.set(child, node);
  const ancestorsOf = (node) => {
    const out = new Set();
    for (let current = node; current; current = parent.get(current)) out.add(current);
    return out;
  };
  const theirNodes = R.preorder.filter((node) => theirs.has(node.label)).map(ancestorsOf);
  let top = core;
  while (top && !theirNodes.every((ancestors) => ancestors.has(top))) top = parent.get(top);
  const joint = top ? below(top) : null;
  const sorted = (labels) => [...labels].sort(compareCodeUnits);
  return {
    siblings,
    with: sorted(crossing.filter((label) => joint?.has(label))),
    outside: sorted(crossing.filter((label) => !joint?.has(label)))
  };
}
