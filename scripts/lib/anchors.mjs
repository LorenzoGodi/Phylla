// Synth status, anchors, majority cores and unit anchor sets. Pure.
import { compareCodeUnits } from './canonical-json.mjs';
import { preorderOf } from './newick.mjs';
import { TAXONOMY_KEY, TIP_RANKS } from './policy.mjs';

/** Classifies one `node_info` element (projection). */
export function classifySynth(element) {
  if (!element) return { state: 'not_in_synth', error: 'missing' };
  if (element.error === 'pruned_ott_id') return { state: 'pruned', error: element.error };
  if (element.error) return { state: 'not_in_synth', error: element.error };
  if (element.broken === true) return { state: 'broken', mrca: element.node_id, numTips: element.num_tips ?? 0 };
  return { state: 'in_synth', node: element.node_id, numTips: element.num_tips ?? 0 };
}

const studyKeys = (list) => (list ?? []).filter((key) => !TAXONOMY_KEY.test(key));

/**
 * A member is informative when some source tree (not the taxonomy) says anything about its node. Accepts a full
 * `node_info` projection or a status projection that already carries the answer (`informative`).
 */
export function isInformative(element) {
  if (!element) return false;
  if (typeof element.informative === 'boolean') return element.informative;
  return (
    studyKeys(element.supported_by).length > 0 ||
    studyKeys(element.partial_path_of).length > 0 ||
    studyKeys(element.terminal).length > 0 ||
    studyKeys(Object.keys(element.conflicts_with ?? {})).length > 0 ||
    studyKeys(element.resolves).length > 0
  );
}

/**
 * Type family of a barren order (ICN Art. 17.1: an order's name is formed from an included family by replacing
 * `-aceae` with `-ales`, so `Vahliales` necessarily includes `Vahliaceae`). Returns the family name when `node` is
 * a local leaf of rank `ordine` whose OTT taxon is pruned from the synthetic tree and flagged `barren` (no
 * species below it in the taxonomy), otherwise null.
 */
export function typeFamilyOf(node, isLeaf, synth, flags) {
  if (!isLeaf || node?.rank !== 'ordine' || synth?.state !== 'pruned') return null;
  if (!(flags ?? []).includes('barren')) return null;
  const name = String(node.canonicalName ?? '');
  return /^[A-Z][a-z]+ales$/.test(name) ? `${name.slice(0, -'ales'.length)}aceae` : null;
}

/**
 * Anchor of one named node. `mapping` is `{ottId, via}` or `{skip}`; `synth` is `classifySynth(...)`;
 * `coreOf(ottId)` returns the computed core (`{kind:'core'|'scattered', …}`) of a broken node, or undefined when
 * none was computed. `typeFamily` (`{name, ottId, node}`, a synth node with tips) replaces a barren order pruned
 * from the synth. A broken node, leaf or internal, is anchored at its majority core.
 */
export function anchorOf(node, mapping, synth, isLeaf, coreOf, { tipRanks = TIP_RANKS, typeFamily = null } = {}) {
  if (!mapping || mapping.skip) return { skip: mapping?.skip ?? 'no_ott_mapping' };
  if (synth.state === 'pruned' && typeFamily) {
    return { anchor: { node: typeFamily.node, kind: 'type_family', typeFamily } };
  }
  if (synth.state === 'pruned') return { skip: 'pruned_in_synth' };
  if (synth.state === 'not_in_synth') return { skip: 'not_in_synth' };
  if (synth.state === 'in_synth') {
    if (synth.numTips === 0 && !tipRanks.has(node.rank)) return { skip: 'empty_shell_in_synth' };
    return { anchor: { node: synth.node, kind: 'taxon' } };
  }
  const core = coreOf(mapping.ottId);
  if (core?.kind === 'core') return { anchor: { node: core.node, kind: 'broken_core', core } };
  if (!core && !isLeaf) return { skip: 'broken_internal' };
  return { skip: 'broken_scattered' };
}

const round = (value, digits) => Number(value.toFixed(digits));

/**
 * Share of a majority core: `weight` of `total`, rounded to 4 digits without crossing the bounds that carry meaning.
 * A strict majority never reads 0.5 (10001 of 20001 would round to it, and the runtime file requires > 0.5), and a
 * core that leaves some weight out never reads 1.
 */
export function majorityShare(weight, total) {
  if (!(2 * weight > total && weight <= total)) throw new Error(`Nucleo senza maggioranza stretta: ${weight}/${total}`);
  if (weight === total) return 1;
  return Math.min(Math.max(round(weight / total, 4), 0.5001), 0.9999);
}

/**
 * The walk shared by `majoritySpine` and `computeCore`: member weights, foreign anchors below every node, the MRCA
 * of the members and the candidate clades along the strict majority of the weight (root first).
 */
function coreWalk({ members, inducedTree, foreign }) {
  const byNode = new Map();
  for (const member of members) {
    const list = byNode.get(member.node) ?? [];
    list.push(member);
    byNode.set(member.node, list);
  }
  if (byNode.size < 2 || !inducedTree) return { byNode, candidates: [] };
  // Member weight and foreign anchors below every node, bottom-up (no recursion on long chains).
  const weights = new Map();
  const holdsForeign = new Map();
  const all = preorderOf(inducedTree);
  for (let k = all.length - 1; k >= 0; k--) {
    const node = all[k];
    const own = (byNode.get(node.label) ?? []).reduce((acc, member) => acc + member.weight, 0);
    weights.set(
      node,
      node.children.reduce((sum, child) => sum + weights.get(child), own)
    );
    holdsForeign.set(node, foreign.has(node.label) || node.children.some((child) => holdsForeign.get(child)));
  }
  const weightBelow = (node) => weights.get(node);
  const hasMembers = (node) => weightBelow(node) > 0;
  /** MRCA of the members below `node`. */
  const settle = (node) => {
    let current = node;
    while (!byNode.has(current.label)) {
      const withMembers = current.children.filter(hasMembers);
      if (withMembers.length !== 1) break;
      current = withMembers[0];
    }
    return current;
  };
  const root = settle(inducedTree);
  let grafted = 0;
  let graftedWeight = 0;
  const parts = [];
  for (const child of root.children.filter(hasMembers)) {
    const here = byNode.get(child.label) ?? [];
    if (!child.children.some(hasMembers) && here.length && here.every((member) => !member.informative)) {
      grafted += here.length;
      graftedWeight += weightBelow(child);
      continue;
    }
    parts.push({ root: child, weight: weightBelow(child) });
  }
  const total = weightBelow(root) - graftedWeight;
  const ranked = parts
    .map((part, index) => ({ ...part, index }))
    .sort((a, b) => b.weight - a.weight || a.index - b.index);
  const candidates = [root];
  if (!byNode.has(root.label) && ranked.length && 2 * ranked[0].weight > total) {
    let current = settle(ranked[0].root);
    candidates.push(current);
    while (!byNode.has(current.label)) {
      const next = current.children.find((child) => 2 * weightBelow(child) > total);
      if (!next) break;
      current = settle(next);
      candidates.push(current);
    }
  }
  return { byNode, weightBelow, holdsForeign, root, grafted, graftedWeight, parts, total, ranked, candidates };
}

/** Labels of the clades `computeCore` may choose, whose synth tip counts it needs (`numTips`). */
export function majoritySpine({ members, inducedTree, foreign = new Set() }) {
  return coreWalk({ members, inducedTree, foreign }).candidates.map((node) => node.label);
}

/**
 * Majority core of a broken taxon: the clade of the synth that stands for the taxon.
 * `members`: `[{name, node, weight, informative}]` (in a deterministic order), weight = synth tips;
 * `inducedTree`: parsed `induced_subtree` over the distinct member nodes and the anchors of the seed, or null when
 * there are fewer than two distinct member nodes; `foreign`: the anchors of the seed's other taxa (neither inside
 * the taxon nor above it); `numTips`: synth tips of the `majoritySpine` clades.
 *
 * The candidates are the MRCA of the members and then, while a child holds a strict majority of the weight (members
 * grafted by the taxonomy alone at the MRCA, non-informative leaves there, do not count), the MRCA of the members
 * inside that child. The core is the first candidate that holds no foreign anchor and whose synth tips are mostly
 * the taxon's own: the whole order when a few foreign tips sit inside it (Gentianales), the majority part when a
 * member placed far away inflates the MRCA, the Icacinales clade beside the core lamiids rather than the clade that
 * also holds Garryales. Failing that, the first candidate without foreign anchors, else the deepest one, marked
 * `holdsForeign`. Without a strict majority below an unfit MRCA the taxon is scattered.
 */
export function computeCore({ members, inducedTree, foreign = new Set(), numTips = new Map() }) {
  const walk = coreWalk({ members, inducedTree, foreign });
  const { byNode, candidates } = walk;
  if (!candidates.length) return { kind: 'scattered', shares: [], grafted: 0, members: members.length };
  const { weightBelow, holdsForeign, root, grafted, graftedWeight, parts, total, ranked } = walk;
  const clean = (node) => !holdsForeign.get(node);
  const mostlyOwn = (node) => !numTips.has(node.label) || 2 * weightBelow(node) > numTips.get(node.label);
  const current =
    candidates.find((node) => clean(node) && mostlyOwn(node)) ??
    (candidates.length > 1 ? (candidates.slice(1).find(clean) ?? candidates.at(-1)) : null);
  if (!current) {
    return {
      kind: 'scattered',
      shares: ranked.slice(0, 5).map((part) => round(part.weight / total, 3)),
      grafted,
      members: members.length
    };
  }
  const inside = new Set(preorderOf(current));
  // The members placed inside the core: where the taxon's own tips are when the core also holds other taxa.
  const memberNodes = [...new Set([...inside].map((node) => node.label).filter((label) => byNode.has(label)))].sort(
    compareCodeUnits
  );
  const outliers = parts.flatMap((part) =>
    preorderOf(part.root)
      .filter((node) => !inside.has(node))
      .flatMap((node) => (byNode.get(node.label) ?? []).map((member) => `${member.name}(${member.weight})`))
  );
  return {
    kind: 'core',
    node: current.label,
    share: majorityShare(weightBelow(current) - (current === root ? graftedWeight : 0), total),
    outliers,
    grafted,
    members: members.length,
    memberNodes,
    ...(numTips.has(current.label) ? { ownTipShare: round(weightBelow(current) / numTips.get(current.label), 4) } : {}),
    ...(holdsForeign.get(current) ? { holdsForeign: true } : {})
  };
}

/**
 * Anchor set A(u) of a unit. `named` is the unit's named subtree in pre-order (`[{id}]`), `anchorFor(id)` the
 * anchor result of a named node. Returns `{anchors: Map<synthNode, localId[]>, used, skipped}`.
 */
export function unitAnchors(named, anchorFor) {
  const anchors = new Map();
  const skipped = [];
  const used = [];
  for (const { id } of named) {
    const result = anchorFor(id);
    if (!result.anchor) {
      skipped.push({ localId: id, reason: result.skip });
      continue;
    }
    const owners = anchors.get(result.anchor.node) ?? [];
    owners.push(id);
    anchors.set(result.anchor.node, owners);
    used.push({
      localId: id,
      synthNode: result.anchor.node,
      kind: result.anchor.kind,
      core: result.anchor.core,
      typeFamily: result.anchor.typeFamily
    });
  }
  for (const owners of anchors.values()) owners.sort(compareCodeUnits);
  return { anchors, used, skipped };
}
