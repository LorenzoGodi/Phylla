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
 * F1: the fewest poster taxa whose placement explains why some groups are not clades of Γ (`moves`, "rogue" taxa).
 * `groups` are anchor sets that must each be a clade among the anchors that remain (the arms of a fork the synth
 * nests, or one clade); `foreign` anchors, of taxa from outside, must stay out of every group's MRCA (a clade the synth
 * mixes with them). `candidates` are poster taxa, `{id, labels, depth, group}`: their anchors, how far below the arm or
 * clade they sit (its children are 0), and the index of the group they belong to (null for a taxon from outside).
 * Removing a set takes its anchors away. It explains the conflict when every group keeps some anchors and is a clade
 * that holds no other remaining anchor, and when no group loses more than two thirds of its anchors: a taxon of the
 * group moves, not the group itself (removing all of the superasterids but Berberidopsidales would also leave clades).
 * Below that margin anchor counts follow how densely the poster samples a taxon, so they rank nothing: Asparagales (23
 * of 44 anchors) and the commelinids (21) are alike. Sets of 1, then 2, up to `maxSize` disjoint candidates are tried,
 * and every set of the smallest size that works is returned: several are a tie, which `chooseMoves` may settle.
 * Returns `{size, sets: id[][], scattered: id[]}` (ids in candidate order; `scattered`: the taxa of those sets that the
 * synth does not keep together among the context's anchors), or null when no set of at most `maxSize` works.
 */
export function minimalMoves(gIndex, { groups, foreign = [], candidates, maxSize = 3 }) {
  // Pre-order intervals of Γ: a node holds a label when the label's index lies within the node's interval.
  const enter = new Map(gIndex.preorder.map((node, index) => [node, index]));
  const exit = new Map();
  for (let index = gIndex.preorder.length - 1; index >= 0; index--) {
    const node = gIndex.preorder[index];
    exit.set(node, Math.max(index, ...node.children.map((child) => exit.get(child))));
  }
  const indexOf = (label) => {
    const node = gIndex.byLabel.get(label);
    if (!node) throw new Error(`minimalMoves: ${label} non è nell’albero indotto globale`);
    return enter.get(node);
  };
  const groupIndices = groups.map((labels) => [...new Set(labels)].map(indexOf));
  const foreignIndices = [...new Set(foreign)].map(indexOf);
  // The MRCA of nodes in pre-order: the LCA of the first and the last.
  const span = (indices) => {
    let low = Infinity;
    let high = -Infinity;
    for (const index of indices) {
      if (index < low) low = index;
      if (index > high) high = index;
    }
    const top = gIndex.lca(gIndex.preorder[low], gIndex.preorder[high]);
    return [enter.get(top), exit.get(top)];
  };
  const works = (removed) => {
    const kept = groupIndices.map((indices) => indices.filter((index) => !removed.has(index)));
    if (kept.some((indices, g) => !indices.length || groupIndices[g].length - indices.length > 2 * indices.length))
      return false;
    const others = foreignIndices.filter((index) => !removed.has(index));
    return kept.every((indices, g) => {
      const [low, high] = span(indices);
      const inside = (index) => index >= low && index <= high;
      return !others.some(inside) && kept.every((other, h) => h === g || !other.some(inside));
    });
  };
  // Candidates with the same anchors are one move: the highest stands for them.
  const byLabels = new Map();
  for (const candidate of candidates) {
    const labels = [...new Set(candidate.labels)].sort(compareCodeUnits);
    if (!labels.length) continue;
    const key = labels.join('|');
    const seen = byLabels.get(key);
    if (!seen || candidate.depth < seen.depth) byLabels.set(key, { ...candidate, indices: labels.map(indexOf) });
  }
  const order = new Map(candidates.map((candidate, index) => [candidate.id, index]));
  const context = [...new Set([...groupIndices.flat(), ...foreignIndices])];
  // Whether the synth keeps a candidate together among the context's anchors: its MRCA holds none of the others.
  const scattered = (candidate) => {
    const own = new Set(candidate.indices);
    const [low, high] = span(candidate.indices);
    return context.some((index) => !own.has(index) && index >= low && index <= high);
  };
  const pool = [...byLabels.values()]
    .sort((a, b) => order.get(a.id) - order.get(b.id))
    .map((candidate) => ({ ...candidate, scattered: scattered(candidate) }));
  const overlaps = (a, b) => a.indices.some((index) => b.indices.includes(index));
  for (let size = 1; size <= maxSize; size++) {
    const found = [];
    const visit = (start, chosen) => {
      if (chosen.length === size) {
        if (works(new Set(chosen.flatMap((candidate) => candidate.indices)))) found.push([...chosen]);
        return;
      }
      for (let k = start; k < pool.length; k++) {
        if (chosen.some((candidate) => overlaps(candidate, pool[k]))) continue;
        chosen.push(pool[k]);
        visit(k + 1, chosen);
        chosen.pop();
      }
    };
    visit(0, []);
    if (!found.length) continue;
    const sets = found.map((set) => set.map((candidate) => candidate.id));
    const inSets = new Set(sets.flat());
    const split = pool.filter((candidate) => candidate.scattered && inSets.has(candidate.id));
    return { size, sets, scattered: split.map((candidate) => candidate.id) };
  }
  return null;
}

/**
 * F1: which of the smallest sets that explain a conflict (`minimalMoves`) the poster blames. One set is blamed alone.
 * Several are a tie, which two rules may settle, in this order, each named in `rule` so that the generator reports it:
 * - `kept_together`: the sets with the fewest taxa the synth scatters, since a taxon it splits moves as several
 *   (the nitrogen-fixing clade: Fagales beside Fabales, not the poster's group of Cucurbitales and Fagales);
 * - `moves_elsewhere`: the sets with the most taxa that already move (`elsewhere`), at the same fork for another
 *   reason or at a fork that holds it, so one move explains both (Fagales at #0202 as at the nitrogen-fixing clade,
 *   Huerteales for the outsiders of #0257 as for its nesting).
 * A tie they leave explains nothing: `chosen` is null, and every set stays on record.
 * Returns `{chosen: id[]|null, rule: 'kept_together'|'moves_elsewhere'|null}`.
 */
export function chooseMoves({ sets, scattered = [] }, elsewhere = new Set()) {
  if (sets.length <= 1) return { chosen: sets[0] ?? null, rule: null };
  const lowest = (pool, score) => {
    const best = Math.min(...pool.map(score));
    return pool.filter((set) => score(set) === best);
  };
  const together = lowest(sets, (set) => set.filter((id) => scattered.includes(id)).length);
  if (together.length === 1) return { chosen: together[0], rule: 'kept_together' };
  const known = (set) => set.filter((id) => elsewhere.has(id)).length;
  const moving = lowest(together, (set) => -known(set));
  if (moving.length === 1 && known(moving[0]) > 0) return { chosen: moving[0], rule: 'moves_elsewhere' };
  return { chosen: null, rule: null };
}

/**
 * Where the synth puts a taxon among the anchors of a context (`context`, the taxon's own `mine` among them): beside
 * the anchors of its sister group, the other context anchors below the lowest ancestor of its MRCA that holds some.
 * When the taxon is not a clade of the context (Open Tree mixes the members of the COM clade with Sapindales,
 * Huerteales, Brassicales and Malvales), that is its MRCA itself: the anchors it is mixed with. Returns the labels,
 * sorted, and whether they are the anchors the taxon is mixed with (M4: `mixed`, its own MRCA holds them) rather than
 * a sister group beside it.
 */
export function sisterPlacement(gIndex, context, mine) {
  const own = new Set(mine);
  const nodes = [...own].map((label) => gIndex.byLabel.get(label)).filter(Boolean);
  if (!nodes.length) return { labels: [], mixed: false };
  let top = nodes[0];
  for (const node of nodes) top = gIndex.lca(top, node);
  const others = [...new Set(context)].filter((label) => !own.has(label) && gIndex.byLabel.has(label));
  for (let current = top; current; current = gIndex.parent.get(current)) {
    const below = others.filter((label) => gIndex.isAncestor(current, gIndex.byLabel.get(label)));
    if (below.length) return { labels: below.sort(compareCodeUnits), mixed: current === top };
  }
  return { labels: [], mixed: false };
}
