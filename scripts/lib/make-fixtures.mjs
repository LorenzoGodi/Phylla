// Cuts the test fixtures in scripts/lib/__fixtures__/ from the committed recording (offline replay) and from the
// dev cache of a record run (.cache/opentree/…). Never edit the fixtures by hand; regenerate them with
//
//   node scripts/lib/make-fixtures.mjs
//
// after `pnpm review:branch-support`. The dev cache must hold the raw Tier-2 files; the five per-parent
// `induced_subtree` calls of the restriction-invariant fixture are fetched once and then cached too.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareCodeUnits } from './canonical-json.mjs';
import { createDevCache } from './http.mjs';
import { parseNewick, preorderOf } from './newick.mjs';
import { createClient } from './opentree-client.mjs';
import { restrict } from './split-analysis.mjs';
import { collapse } from './source-trees.mjs';
import { coreOfTaxon, prepareSourceTree, runPipeline } from './stages.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '__fixtures__');
const readJson = (path) => JSON.parse(readFileSync(resolve(ROOT, path), 'utf8'));
const write = (name, value) => {
  const text = typeof value === 'string' ? value : `${JSON.stringify(value)}\n`;
  writeFileSync(resolve(OUT, name), text);
  console.log(`${name}: ${text.length} byte`);
};

const seed = readJson('src/data/seed.json');
const review = readJson('src/data/scientific-review.json');
const synthId = review.providers.openTree.syntheticTreeVersion;
const taxonomyVersion = review.providers.openTree.taxonomyVersion;
const recording = readJson(`data/opentree/${synthId}+${taxonomyVersion}.recording.json`);
const replay = createClient({ transport: 'replay', recording });
const result = await runPipeline({ seed, review, client: replay, synth: synthId, recording });
const live = createClient({
  transport: 'live',
  synthId,
  cache: createDevCache(resolve(ROOT, `.cache/opentree/${synthId}+${taxonomyVersion}`))
});
live.setPin(result.pin);

const byName = new Map(seed.nodes.map((node) => [node.canonicalName, node.id]));
const idOf = (name) => {
  const id = byName.get(name);
  if (!id) throw new Error(`Nome assente dal seed: ${name}`);
  return id;
};
const unitsOf = (ids) =>
  ids.map((id) => ({ id, anchors: [...result.unitCache.get(id).anchors.keys()].sort(compareCodeUnits) }));
const parentAnchorOf = (id) => {
  const anchor = result.anchorResults.get(id)?.anchor;
  return anchor?.kind === 'taxon' ? anchor.node : null;
};
const ownersObject = Object.fromEntries(
  [...result.owners.keys()].sort(compareCodeUnits).map((label) => [label, result.owners.get(label).localIds])
);
const memberOwnersObject = Object.fromEntries(
  [...result.memberOwners.keys()].sort(compareCodeUnits).map((label) => [label, result.memberOwners.get(label)])
);

// ---------- TNRS (the 51 names mapped neither by the seed nor by the scientific review) ----------
const tnrsEntries = recording.entries.filter((entry) => entry.url.endsWith('/tnrs/match_names'));
const tnrsEntry = tnrsEntries.reduce((a, b) => (b.body.names.length > a.body.names.length ? b : a));
write('tnrs-names.json', { names: tnrsEntry.body.names, projection: tnrsEntry.projection });

// ---------- node_info status batch (a recorded chunk with a pruned id) and single elements ----------
// Full projections only (the slim status projections of the cores carry no support lists).
const statusChunks = recording.entries.filter(
  (entry) =>
    entry.url.endsWith('/tree_of_life/node_info') &&
    Array.isArray(entry.projection) &&
    entry.projection.every((element) => Array.isArray(element.supported_by))
);
const prunedChunk = statusChunks.find((entry) => entry.body.node_ids.includes('ott4736774'));
const elementOf = (query) => {
  for (const entry of statusChunks) {
    const element = entry.projection.find((item) => item.query === query);
    if (element) return element;
  }
  throw new Error(`node_info assente: ${query}`);
};
// ---------- type family of the barren order Vahliales ----------
const vahliales = idOf('Vahliales');
const vahlialesOtt = result.mappings.get(vahliales).ottId;
// The S3 answer (flags only), not the coverage stage's one with the lineage.
const taxonInfoOf = (ottId) =>
  recording.entries.find(
    (entry) => entry.url.endsWith('/taxonomy/taxon_info') && entry.body.ott_id === ottId && !entry.body.include_lineage
  ).projection;
const familyTnrs = tnrsEntries.find((entry) => entry.body.names.includes('Vahliaceae'));
write('type-family.json', {
  vahliales: { node: result.tree.nodeById.get(vahliales), status: elementOf(`ott${vahlialesOtt}`) },
  vahlialesTaxon: taxonInfoOf(vahlialesOtt),
  familyTnrs: familyTnrs.projection,
  family: elementOf('ott23372')
});

write('node-info-status.json', {
  chunk: prunedChunk.projection,
  pinopsida: elementOf('ott4736774'),
  ginkgoopsida: elementOf('ott259598'),
  orchidaceae: elementOf('ott568878')
});

// ---------- cores: the inputs of their last computation, replayed ----------
// Icacinales: the clade beside the core lamiids, not the one around Garryales; Gentianales: the whole order (a few
// foreign tips inside it); Citrus: the MRCA inflated by far members is mostly foreign; Hibiscus: no clade is mostly
// Hibiscus, the first without other taxa of the seed; Asparagales: computed again once the Liliales core is known.
const cores = {};
for (const name of ['Icacinales', 'Gentianales', 'Citrus', 'Hibiscus', 'Asparagales']) {
  const localId = idOf(name);
  const calls = result.coreInputs.filter((call) => call.localId === localId);
  if (!calls.length) throw new Error(`Nessun nucleo calcolato per ${name}`);
  // The members are the same in every round; each round has its own induced tree, foreign anchors and spine.
  cores[name] = { ottId: calls[0].ottId, members: null, rounds: [] };
  for (const call of calls) {
    const { members, inducedNewick, numTips } = await coreOfTaxon(
      replay,
      call.ottId,
      call.extraIds,
      new Set(call.foreign)
    );
    cores[name].members ??= members;
    cores[name].rounds.push({ inducedNewick, foreign: call.foreign, numTips: Object.fromEntries(numTips) });
  }
}
write('cores.json', cores);

// ---------- global induced tree, split cases and frontier contexts ----------
const gymnosperms = idOf('Gimnosperme');
const parentCases = {};
for (const name of [
  'Pinopsida',
  'Gimnosperme',
  'Crassula',
  'Crassulaceae',
  'euasteridi I (lamiidi)',
  'Monsteroideae',
  'Malvoideae',
  'Ericales',
  'Solanum'
]) {
  const id = idOf(name);
  const U = result.tree.children(id);
  parentCases[name] = { parentId: id, U, units: unitsOf(U), parentAnchor: parentAnchorOf(id) };
}
const contextCases = {};
for (const name of ['monocotiledoni', 'euasteridi II (campanulidi)']) {
  const id = idOf(name);
  const FQ = result.tree.frontier(id);
  contextCases[name] = {
    contextId: id,
    FQ,
    units: unitsOf(FQ),
    parentAnchor: parentAnchorOf(id),
    locals: result.frontier.get(id).locals
  };
}
write('split-cases.json', {
  globalNewick: result.global.newick,
  owners: ownersObject,
  memberOwners: memberOwnersObject,
  parents: parentCases,
  contexts: contextCases
});

// ---------- restriction invariant: global restriction vs per-parent induced trees ----------
const invariant = [];
for (const name of ['Gimnosperme', 'Pinopsida', 'Ericales', 'euasteridi I (lamiidi)', 'monocotiledoni']) {
  const id = idOf(name);
  const anchors = [
    ...new Set(result.tree.children(id).flatMap((child) => [...result.unitCache.get(child).anchors.keys()]))
  ].sort(compareCodeUnits);
  const perParent = await live.inducedSubtree(anchors, { record: false });
  invariant.push({ name, parentId: id, anchors, perParentNewick: perParent.newick });
}
const gammaIndex = result.gIndex;
const gymnospermAnchors = invariant.find((item) => item.parentId === gymnosperms).anchors;
write('global-induced.json', {
  global: { newick: result.global.newick },
  gymnosperms: { anchors: gymnospermAnchors, restrictedNewick: restrict(gammaIndex, gymnospermAnchors).newick() }
});
write('restriction-invariant.json', invariant);

// ---------- evidence: Solanum Tier 1, Ericales vs Zanne et al. (ot_311) ----------
const solanum = idOf('Solanum');
const solanumClaim = [...result.claims.values()].find(
  (claim) => claim.mode === 'children' && claim.contextId === solanum
);
const ericales = idOf('Ericales');
write('evidence.json', {
  solanum: {
    X: solanumClaim.X,
    pathNodes: solanumClaim.pathNodes,
    infos: solanumClaim.pathNodes.map(elementOf)
  },
  ericales: { parentId: ericales, U: result.tree.children(ericales) },
  ot311: { collapsed: result.sourceTrees.get('ot_311@tree1').collapsed }
});

// ---------- source trees: ot_2089 (exemplified, trimmed snapshot) and three trees for the lossless check ----------
const ot2089 = await prepareSourceTree(live, 'ot_2089@Tr65393', result.G);
write('ot_2089-exemplified-excerpt.tre', ot2089.exemplifiedText);
const nexson = JSON.parse(ot2089.snapshotText).nexml;
const trimmed = { nexml: { otusById: {}, treesById: {} } };
for (const [groupId, group] of Object.entries(nexson.treesById)) {
  const tree = group.treeById?.Tr65393;
  if (!tree) continue;
  const nodeById = {};
  for (const [nodeId, node] of Object.entries(tree.nodeById))
    nodeById[nodeId] = node['@otu'] ? { '@otu': node['@otu'] } : {};
  const edgeBySourceId = {};
  for (const [source, edges] of Object.entries(tree.edgeBySourceId)) {
    edgeBySourceId[source] = Object.fromEntries(
      Object.entries(edges).map(([edgeId, edge]) => [edgeId, { '@target': edge['@target'] }])
    );
  }
  trimmed.nexml.treesById[groupId] = {
    treeById: {
      Tr65393: {
        '^ot:inGroupClade': tree['^ot:inGroupClade'],
        '^ot:rootNodeId': tree['^ot:rootNodeId'],
        nodeById,
        edgeBySourceId
      }
    }
  };
}
for (const [groupId, group] of Object.entries(nexson.otusById)) {
  trimmed.nexml.otusById[groupId] = {
    otuById: Object.fromEntries(
      Object.entries(group.otuById).map(([otuId, otu]) => [
        otuId,
        otu['^ot:ottId'] == null ? {} : { '^ot:ottId': otu['^ot:ottId'] }
      ])
    )
  };
}
write('ot_2089-snapshot.json', trimmed);

const lossless = [];
const fresh = new Map();
for (const treeRef of ['ot_1360@Tr93591', 'pg_412@tree2166', 'ot_1003@Tr100305']) {
  const prepared = await prepareSourceTree(live, treeRef, result.G);
  fresh.set(treeRef, collapse(prepared.exemplified, prepared.lowestOfTip, prepared.unreliable.nodes).newick);
  const tipAnchors = {};
  for (const node of preorderOf(prepared.exemplified)) {
    if (node.children.length || node.ott == null) continue;
    const anchor = prepared.lowestOfTip(node.ott);
    if (anchor) tipAnchors[node.ott] = anchor;
  }
  const claims = [...result.claims.values()]
    .filter((claim) => claim.candidates.includes(treeRef))
    .map((claim) => ({ mode: claim.mode, contextId: claim.contextId, contextUnits: claim.contextUnits, X: claim.X }));
  lossless.push({
    tree: treeRef,
    exemplified: prepared.exemplifiedText,
    tipAnchors,
    unreliable: [...prepared.unreliable.nodes].sort(compareCodeUnits),
    collapsed: result.sourceTrees.get(treeRef).collapsed,
    claims
  });
}
write('lossless.json', lossless);

// Sanity: the replayed projection of the three trees equals a fresh projection from the dev cache.
for (const item of lossless) {
  if (item.collapsed) parseNewick(item.collapsed);
  if (fresh.get(item.tree) !== item.collapsed) {
    throw new Error(`${item.tree}: la proiezione registrata differisce da quella ricalcolata dalla cache`);
  }
}
console.log('Fixture rigenerate.');
