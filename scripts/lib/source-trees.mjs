// Synthesis-input source trees for Tier 2 (§4.10 a–e): parsing, unreliable copies, tip chains, projection. Pure.
import { compareCodeUnits } from './canonical-json.mjs';
import { parseNewick, preorderOf, toNewick } from './newick.mjs';

const SRC_ID_AT_END = /(Tn\d+|node\d+)\s*(?:_ott\d+)?\s*$/;
const SRC_ID = /(Tn\d+|node\d+)/;
const TIP_OTT = /_ott(\d+)\s*$/;

/**
 * Parses an `exemplified_phylo` newick. Tips get `ott` (digits) and `srcId` (`Tn…`/`node…`),
 * internal nodes get `srcId`. Labels are unquoted by the parser; lengths are ignored.
 */
export function parseExemplified(text) {
  const root = parseNewick(String(text).trim());
  for (const node of preorderOf(root)) {
    const label = node.label ?? '';
    node.srcId = (SRC_ID_AT_END.exec(label) ?? SRC_ID.exec(label) ?? [])[1] ?? null;
    if (!node.children.length) {
      const ott = TIP_OTT.exec(label);
      node.ott = ott ? ott[1] : null;
    }
  }
  return root;
}

/**
 * Per-taxon duplicate rule (§4.10 c) on the synthesis-time NexSON snapshot of tree `treeId`:
 * a taxon with ≥ 2 copies whose MRCA holds a tip of another taxon is non-monophyletic, and all of its copies
 * (NexSON node ids, which are the exemplified `srcId`s) are unreliable.
 */
export function unreliableTips(nexson, treeId) {
  const nexml = nexson?.nexml ?? nexson;
  const otus = {};
  for (const group of Object.values(nexml?.otusById ?? {})) Object.assign(otus, group?.otuById ?? {});
  let tree = null;
  for (const group of Object.values(nexml?.treesById ?? {})) {
    if (group?.treeById?.[treeId]) tree = group.treeById[treeId];
  }
  if (!tree) throw new Error(`Lo snapshot non contiene l’albero ${treeId}`);
  const kids = new Map();
  for (const [source, edges] of Object.entries(tree.edgeBySourceId ?? {})) {
    kids.set(
      source,
      Object.values(edges ?? {}).map((edge) => edge['@target'])
    );
  }
  const start = tree['^ot:inGroupClade'] ?? tree['^ot:rootNodeId'];
  const ottOf = (id) => {
    const otu = tree.nodeById?.[id]?.['@otu'];
    const ott = otu ? otus[otu]?.['^ot:ottId'] : null;
    return ott == null ? null : String(ott);
  };
  const parent = new Map([[start, null]]);
  const depth = new Map([[start, 0]]);
  const preorder = [];
  const stack = [start];
  while (stack.length) {
    const id = stack.pop();
    preorder.push(id);
    for (const child of kids.get(id) ?? []) {
      parent.set(child, id);
      depth.set(child, depth.get(id) + 1);
      stack.push(child);
    }
  }
  const MIXED = '\u0000mixed';
  const uniform = new Map();
  const tipsByOtt = new Map();
  for (let k = preorder.length - 1; k >= 0; k--) {
    const id = preorder[k];
    const children = kids.get(id) ?? [];
    if (!children.length) {
      const ott = ottOf(id);
      uniform.set(id, ott);
      if (ott != null) {
        const list = tipsByOtt.get(ott) ?? [];
        list.push(id);
        tipsByOtt.set(ott, list);
      }
      continue;
    }
    let value = null;
    for (const child of children) {
      const v = uniform.get(child);
      if (v == null) continue;
      if (value == null) value = v;
      else if (value !== v) {
        value = MIXED;
        break;
      }
    }
    uniform.set(id, value);
  }
  const lca = (a, b) => {
    let x = a;
    let y = b;
    while (depth.get(x) > depth.get(y)) x = parent.get(x);
    while (depth.get(y) > depth.get(x)) y = parent.get(y);
    while (x !== y) {
      x = parent.get(x);
      y = parent.get(y);
    }
    return x;
  };
  const nodes = new Set();
  let duplicatedTaxa = 0;
  let nonMonophyleticTaxa = 0;
  for (const [ott, copies] of tipsByOtt) {
    if (copies.length < 2) continue;
    duplicatedTaxa++;
    const mrca = copies.reduce(lca);
    if (uniform.get(mrca) !== ott) {
      nonMonophyleticTaxa++;
      for (const copy of copies) nodes.add(copy);
    }
  }
  return { nodes, duplicatedTaxa, nonMonophyleticTaxa };
}

/**
 * Lowest G anchor on the root path (ancestor-or-self) of every node of a tip-mapping `induced_subtree` newick.
 * Returns `Map<synthNodeLabel, anchor>`; chunked mappings can be merged.
 */
export function tipChains(mappingNewick, anchorSet) {
  const root = parseNewick(mappingNewick);
  const lowest = new Map();
  const stack = [[root, null]];
  while (stack.length) {
    const [node, inherited] = stack.pop();
    const here = anchorSet.has(node.label) ? node.label : inherited;
    if (node.label && here && !lowest.has(node.label)) lowest.set(node.label, here);
    for (const child of node.children) stack.push([child, here]);
  }
  return lowest;
}

/** Synth node of an exemplified tip in the mapping call: its broken MRCA, or `ott<id>`. */
export const tipSynthNode = (ott, broken) => broken?.[`ott${ott}`] ?? `ott${ott}`;

/**
 * Projection (§4.10 e): drop unreliable tips and tips without a chain, label the others with their lowest anchor,
 * collapse single-label subtrees into `anchor*count` leaves, drop empty nodes, contract unary nodes
 * (keeping the lower node's `srcId`).
 */
export function collapse(tree, lowestAnchorOfTip, unreliable) {
  const nodes = preorderOf(tree);
  const MIXED = '\u0000mixed';
  const info = new Map();
  const droppedLabels = {};
  let mappedTips = 0;
  let droppedUnreliable = 0;
  let droppedNoChain = 0;
  for (let k = nodes.length - 1; k >= 0; k--) {
    const node = nodes[k];
    if (!node.children.length) {
      const anchor = node.ott != null ? lowestAnchorOfTip(node.ott) : null;
      if (node.srcId && unreliable.has(node.srcId)) {
        droppedUnreliable++;
        if (anchor) droppedLabels[anchor] = (droppedLabels[anchor] ?? 0) + 1;
        info.set(node, null);
      } else if (!anchor) {
        droppedNoChain++;
        info.set(node, null);
      } else {
        mappedTips++;
        info.set(node, { label: anchor, count: 1, projection: null });
      }
      continue;
    }
    const kids = node.children.map((child) => info.get(child)).filter(Boolean);
    if (!kids.length) {
      info.set(node, null);
      continue;
    }
    const labels = new Set(kids.map((kid) => kid.label));
    if (labels.size === 1 && !labels.has(MIXED)) {
      info.set(node, { label: kids[0].label, count: kids.reduce((sum, kid) => sum + kid.count, 0), projection: null });
      continue;
    }
    const children = kids.map((kid) => kid.projection ?? { label: `${kid.label}*${kid.count}`, children: [] });
    info.set(node, {
      label: MIXED,
      count: 0,
      projection: children.length === 1 ? children[0] : { label: node.srcId ?? '', children }
    });
  }
  const top = info.get(tree);
  const projected = !top ? null : (top.projection ?? { label: `${top.label}*${top.count}`, children: [] });
  const collapsedLeaves = projected ? preorderOf(projected).filter((node) => !node.children.length).length : 0;
  const sortedDropped = Object.fromEntries(
    Object.keys(droppedLabels)
      .sort(compareCodeUnits)
      .map((key) => [key, droppedLabels[key]])
  );
  return {
    projected,
    newick: projected ? toNewick(projected) : null,
    mappedTips,
    collapsedLeaves,
    droppedUnreliable,
    droppedNoChain,
    droppedLabels: sortedDropped
  };
}
