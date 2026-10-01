// @vitest-environment node
// End-to-end on a small synthetic world: the real client (fake transport), the real pipeline and the real output
// builders produce the statuses the committed data never reaches (taxonomy_only, no_direct_support,
// unresolved_in_synth, untestable), and every one of them is drawn dashed; the coverage stage meets each of its cases
// against a small taxonomy.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../review-branch-support.mjs';
import {
  buildAudit,
  buildRecording,
  buildRuntime,
  recordingHashOf,
  renderPlan,
  validateAudit,
  validateRuntime
} from './branch-support-output.mjs';
import { canonicalJson, seedTopologyHash } from './canonical-json.mjs';
import { indexTree, parseNewick } from './newick.mjs';
import { createClient, createRecorder } from './opentree-client.mjs';
import { junctionId, restrict } from './split-analysis.mjs';
import { runPipeline } from './stages.mjs';
import { disableNetwork } from './test-support.mjs';

beforeAll(disableNetwork);
const roots = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

// ---------- local tree ----------
// Radice ─┬─ #b1 ─ Aales, Bales                 (the synth leaves A and B unresolved: unresolved_in_synth)
//         ├─ #b2 ─ Cales, Uales                 (Uales has no OTT match: untestable)
//         ├─ Pales ─ Paaceae, Pbaceae, Pcaceae  ((Pa, Pb) only in the taxonomy: taxonomy_only)
//         ├─ Qales ─ Qaaceae, Qbaceae, Qcaceae  ((Qa, Qb) in a tree without Qc: no_direct_support)
//         └─ Sales ─ Saaceae … Sdaceae          ((Sa, Sb) supported by a tree that never samples Sd)
// Seconda ┬─ Tales ─ Taaceae, Tbaceae, Tcaceae  ((Ta, Tb) conflicts with a tree whose file is gone: contested 0
//         │                                     against 1, rejected, dissolved into a rake of Tales)
//         ├─ Vales ─ Vaaceae, Vbaceae, Vcaceae  (the synth puts Vc outside Vales: outside_parent)
//         └─ Wales ─ Waaceae, Wbaceae           (induced_subtree rejects Wb: not_in_induced_tree)
// Terza ──┬─ Xgruppo ─ Xaaceae, Xbaceae, Xcaceae  ((Xa, Xb), but the synth puts Yales beside Xa: contradicted)
//         ├─ Yales
//         ├─ Kgruppo ─ Kaaceae, Kbaceae, Kcaceae  ((Ka, Kb), but the synth leaves Lales beside them: unresolved)
//         └─ Lales
const taxon = (id, name, ott, rank = 'ordine') => ({
  id,
  kind: 'taxon',
  rank,
  canonicalName: name,
  externalIds: ott ? { ott: String(ott) } : {}
});
const nodes = [
  { id: 'r', kind: 'clade', rank: 'clade', canonicalName: 'Radice', externalIds: {} },
  { id: 'b1', kind: 'branch', rank: '', canonicalName: null, externalIds: {} },
  { id: 'b2', kind: 'branch', rank: '', canonicalName: null, externalIds: {} },
  taxon('a', 'Aales', 1),
  taxon('b', 'Bales', 2),
  taxon('c', 'Cales', 3),
  taxon('u', 'Uales', null),
  taxon('p', 'Pales', 4),
  taxon('p1', 'Paaceae', 41, 'famiglia'),
  taxon('p2', 'Pbaceae', 42, 'famiglia'),
  taxon('p3', 'Pcaceae', 43, 'famiglia'),
  taxon('q', 'Qales', 5),
  taxon('q1', 'Qaaceae', 51, 'famiglia'),
  taxon('q2', 'Qbaceae', 52, 'famiglia'),
  taxon('q3', 'Qcaceae', 53, 'famiglia'),
  taxon('s', 'Sales', 7),
  taxon('s1', 'Saaceae', 71, 'famiglia'),
  taxon('s2', 'Sbaceae', 72, 'famiglia'),
  taxon('s3', 'Scaceae', 73, 'famiglia'),
  taxon('s4', 'Sdaceae', 74, 'famiglia'),
  { id: 'r2', kind: 'clade', rank: 'clade', canonicalName: 'Seconda', externalIds: {} },
  taxon('t', 'Tales', 8),
  taxon('t1', 'Taaceae', 81, 'famiglia'),
  taxon('t2', 'Tbaceae', 82, 'famiglia'),
  taxon('t3', 'Tcaceae', 83, 'famiglia'),
  taxon('v', 'Vales', 10),
  taxon('v1', 'Vaaceae', 101, 'famiglia'),
  taxon('v2', 'Vbaceae', 102, 'famiglia'),
  taxon('v3', 'Vcaceae', 103, 'famiglia'),
  taxon('w', 'Wales', 11),
  taxon('w1', 'Waaceae', 111, 'famiglia'),
  taxon('w2', 'Wbaceae', 112, 'famiglia'),
  { id: 'r3', kind: 'clade', rank: 'clade', canonicalName: 'Terza', externalIds: {} },
  { id: 'x', kind: 'clade', rank: 'clade', canonicalName: 'Xgruppo', externalIds: {} },
  taxon('x1', 'Xaaceae', 121, 'famiglia'),
  taxon('x2', 'Xbaceae', 122, 'famiglia'),
  taxon('x3', 'Xcaceae', 123, 'famiglia'),
  taxon('y', 'Yales', 13),
  { id: 'k', kind: 'clade', rank: 'clade', canonicalName: 'Kgruppo', externalIds: {} },
  taxon('k1', 'Kaaceae', 141, 'famiglia'),
  taxon('k2', 'Kbaceae', 142, 'famiglia'),
  taxon('k3', 'Kcaceae', 143, 'famiglia'),
  taxon('l', 'Lales', 15)
];
const edges = [
  ['r', ['b1', 'b2', 'p', 'q', 's']],
  ['b1', ['a', 'b']],
  ['b2', ['c', 'u']],
  ['p', ['p1', 'p2', 'p3']],
  ['q', ['q1', 'q2', 'q3']],
  ['s', ['s1', 's2', 's3', 's4']],
  ['r2', ['t', 'v', 'w']],
  ['t', ['t1', 't2', 't3']],
  ['v', ['v1', 'v2', 'v3']],
  ['w', ['w1', 'w2']],
  ['r3', ['x', 'y', 'k', 'l']],
  ['x', ['x1', 'x2', 'x3']],
  ['k', ['k1', 'k2', 'k3']]
];
const placements = edges.flatMap(([parentId, children]) =>
  children.map((childId, order) => ({ id: `pl-${childId}`, childId, parentId, order, status: 'active' }))
);
const seed = { datasetVersion: 'sintetico-1', nodes, placements };
const review = {
  reviewVersion: 'sintetica-1',
  input: { sha256: seedTopologyHash(seed) },
  providers: { openTree: { syntheticTreeVersion: 'opentree16.1', taxonomyVersion: 'ott3.7draft3' } },
  results: []
};

// ---------- the synthetic tree and Open Tree's answers ----------
const SYNTH =
  '(ott1,ott2,ott3,((ott41,ott42)mrcaott41ott42,ott43)ott4,((ott51,ott52)mrcaott51ott52,ott53)ott5,' +
  '(((ott71,ott72)mrcaott71ott72,ott73)mrcaott71ott73,ott74)ott7,ott9,' +
  '((ott81,ott82)mrcaott81ott82,ott83)ott8,((ott101,ott102)ott10,ott103)mrcaott10ott103,(ott111,ott112)ott11,' +
  '((((ott121,ott13)mrcaott121ott13,ott122)mrcaott121ott122,ott123)mrcaott121ott123,' +
  '((ott141,ott142,ott15)mrcaott141ott142,ott143)mrcaott141ott143)mrcaott121ott141)mrcaott1ott9;';
const synthIndex = indexTree(parseNewick(SYNTH));
const tipsOf = (label) => {
  const node = synthIndex.byLabel.get(label);
  return synthIndex.nodes.filter((n) => !n.children.length && synthIndex.isAncestor(node, n)).length;
};
const SUPPORT = {
  mrcaott41ott42: { 'ott3.7draft3': 'x' },
  mrcaott51ott52: { 'ott3.7draft3': 'x', 'ot_1@tree1': 'node2' },
  mrcaott71ott72: { 'ott3.7draft3': 'x', 'ot_2@tree1': 'node2' },
  mrcaott71ott73: { 'ott3.7draft3': 'x', 'ot_2@tree1': 'node1' }
};
const CONFLICTS = { mrcaott81ott82: { 'ot_3@tree1': 'node9' } };

// ---------- the taxonomy (coverage) ----------
// life ┬─ Radicidae (no rank) ─ Aales … Sales, and Zales, which the poster lacks
//      ├─ Secondidae (no rank) ─ Tales, Vales
//      └─ Terzidae (no rank) ─ Wales, which also holds Vcaceae (the poster keeps it in Vales)
// Pales adds a fossil, a specimen and a family known only to name lists; Qales a family incertae sedis in it, which
// counts, and one the synthesis prunes; Sales puts two of its families in a group without rank.
const TAXONOMY = {
  900: { name: 'life', rank: 'no rank' },
  950: { name: 'Radicidae', rank: 'no rank', parent: 900 },
  960: { name: 'Secondidae', rank: 'no rank', parent: 900 },
  970: { name: 'Terzidae', rank: 'no rank', parent: 900 },
  1: { name: 'Aales', rank: 'order', parent: 950 },
  2: { name: 'Bales', rank: 'order', parent: 950 },
  3: { name: 'Cales', rank: 'order', parent: 950 },
  4: { name: 'Pales', rank: 'order', parent: 950 },
  5: { name: 'Qales', rank: 'order', parent: 950 },
  6: { name: 'Zales', rank: 'order', parent: 950 },
  7: { name: 'Sales', rank: 'order', parent: 950 },
  41: { name: 'Paaceae', rank: 'family', parent: 4 },
  42: { name: 'Pbaceae', rank: 'family', parent: 4 },
  43: { name: 'Pcaceae', rank: 'family', parent: 4 },
  44: { name: 'Pdaceae', rank: 'family', parent: 4, flags: ['extinct'] },
  45: { name: 'Pales sp. X', rank: 'species', parent: 4 },
  46: { name: 'Peaceae', rank: 'family', parent: 4, sources: ['gbif', 'irmng'] },
  51: { name: 'Qaaceae', rank: 'family', parent: 5 },
  52: { name: 'Qbaceae', rank: 'family', parent: 5 },
  53: { name: 'Qcaceae', rank: 'family', parent: 5 },
  54: { name: 'Qdaceae', rank: 'family', parent: 5 },
  55: { name: 'Qeaceae', rank: 'family', parent: 5, flags: ['incertae_sedis'] },
  56: { name: 'Qfaceae', rank: 'family', parent: 5 },
  70: { name: 'Salinae', rank: 'no rank', parent: 7 },
  71: { name: 'Saaceae', rank: 'family', parent: 70 },
  72: { name: 'Sbaceae', rank: 'family', parent: 70 },
  73: { name: 'Scaceae', rank: 'family', parent: 7 },
  74: { name: 'Sdaceae', rank: 'family', parent: 7 },
  8: { name: 'Tales', rank: 'order', parent: 960 },
  81: { name: 'Taaceae', rank: 'family', parent: 8 },
  82: { name: 'Tbaceae', rank: 'family', parent: 8 },
  83: { name: 'Tcaceae', rank: 'family', parent: 8 },
  10: { name: 'Vales', rank: 'order', parent: 960 },
  101: { name: 'Vaaceae', rank: 'family', parent: 10 },
  102: { name: 'Vbaceae', rank: 'family', parent: 10 },
  104: { name: 'Vdaceae', rank: 'family', parent: 10 },
  11: { name: 'Wales', rank: 'order', parent: 970 },
  103: { name: 'Vcaceae', rank: 'family', parent: 11 },
  111: { name: 'Waaceae', rank: 'family', parent: 11 },
  112: { name: 'Wbaceae', rank: 'family', parent: 11 },
  113: { name: 'Wcaceae', rank: 'family', parent: 11, flags: ['hybrid'] },
  990: { name: 'Terzidae', rank: 'no rank', parent: 900 },
  12: { name: 'Xales', rank: 'order', parent: 990 },
  121: { name: 'Xaaceae', rank: 'family', parent: 12 },
  122: { name: 'Xbaceae', rank: 'family', parent: 12 },
  123: { name: 'Xcaceae', rank: 'family', parent: 12 },
  13: { name: 'Yales', rank: 'order', parent: 990 },
  14: { name: 'Kales', rank: 'order', parent: 990 },
  141: { name: 'Kaaceae', rank: 'family', parent: 14 },
  142: { name: 'Kbaceae', rank: 'family', parent: 14 },
  143: { name: 'Kcaceae', rank: 'family', parent: 14 },
  15: { name: 'Lales', rank: 'order', parent: 990 }
};
const taxonOf = (ott) => {
  const taxon = TAXONOMY[ott];
  return {
    ott_id: ott,
    name: taxon.name,
    rank: taxon.rank,
    flags: taxon.flags ?? [],
    is_suppressed_from_synth: false,
    source: 'ott3.7draft3',
    tax_sources: (taxon.sources ?? ['ncbi']).map((source) => `${source}:${ott}`)
  };
};
const lineageOf = (ott) => {
  const out = [];
  for (let up = TAXONOMY[ott].parent; up != null; up = TAXONOMY[up].parent) out.push(taxonOf(up));
  return out;
};
// Synth tips of the taxa the synthetic tree above does not hold; Qfaceae is pruned.
const OTHER_TIPS = { ott6: 12, ott54: 3, ott55: 4, ott104: 2, ott12: 3, ott14: 3 };
// induced_subtree refuses ott112 although node_info places it (as for a pruned id).
const REJECTED = { ott112: 'pruned_ott_id' };
const FILES = {
  'exemplified_phylo/tree_ot_1@tree1.tre': '((Qa_ott51,Qb_ott52)node2,Out_ott9)node1;',
  'cleaned_phylo/tree_ot_1@tree1.json': '{"replaced_by_arbitrary_node":{"nodes":[]}}',
  'exemplified_phylo/tree_ot_2@tree1.tre': '(((Sa_ott71,Sb_ott72)node2,Sc_ott73)node1,Out_ott9)node0;',
  'cleaned_phylo/tree_ot_2@tree1.json': '{"replaced_by_arbitrary_node":{"nodes":[]}}'
};
const answer = (url, body) => {
  const path = url.replace(/^https:\/\/[^/]+(\/v3)?/, '');
  if (path === '/tree_of_life/about') {
    return {
      synth_id: 'opentree16.1',
      taxonomy_version: '3.7draft3',
      date_created: '2025-12-20 00:55:58',
      filtered_flags: [],
      num_source_trees: 2,
      num_source_studies: 2
    };
  }
  if (path === '/taxonomy/about') return { source: 'ott3.7draft3', version: '3.7draft3' };
  if (path === '/tnrs/match_names') {
    return { taxonomy: { source: 'ott3.7draft3' }, results: body.names.map((name) => ({ name, matches: [] })) };
  }
  if (path === '/tree_of_life/node_info') {
    return body.node_ids.map((id) => {
      if (OTHER_TIPS[id]) return { query: id, node_id: id, num_tips: OTHER_TIPS[id], synth_id: 'opentree16.1' };
      if (!synthIndex.byLabel.has(id)) return { query: id, error: 'pruned_ott_id' };
      return {
        query: id,
        node_id: id,
        num_tips: tipsOf(id),
        synth_id: 'opentree16.1',
        supported_by: SUPPORT[id] ?? { 'ott3.7draft3': 'x' },
        conflicts_with: CONFLICTS[id] ?? {}
      };
    });
  }
  if (path === '/taxonomy/taxon_info') {
    if (!TAXONOMY[body.ott_id]) throw new Error(`taxon_info inattesa: ${body.ott_id}`);
    const out = taxonOf(body.ott_id);
    if (body.include_lineage) out.lineage = lineageOf(body.ott_id);
    if (body.include_children) {
      out.children = Object.keys(TAXONOMY)
        .map(Number)
        .filter((ott) => TAXONOMY[ott].parent === body.ott_id)
        .map(taxonOf);
    }
    return out;
  }
  if (path === '/tree_of_life/induced_subtree') {
    const rejected = body.node_ids.filter((id) => REJECTED[id]);
    if (rejected.length) {
      return {
        status: 400,
        body: { message: 'unknown', unknown: Object.fromEntries(rejected.map((id) => [id, REJECTED[id]])) }
      };
    }
    return { newick: restrict(synthIndex, body.node_ids).newick() };
  }
  if (path === '/studies/find_studies') {
    return {
      matched_studies: [{ 'ot:studyPublicationReference': `Rossi, A. 2020. ${body.value}`, 'ot:studyYear': 2020 }]
    };
  }
  const file = Object.keys(FILES).find((name) => path.endsWith(name));
  if (file) return FILES[file];
  // The files of ot_3@tree1 are gone from the synthesis output.
  if (path.includes('tree_ot_3@tree1')) return { status: 404, body: 'not found' };
  throw new Error(`richiesta inattesa ${url}`);
};
const transport = {
  fetch: async (url, init) => {
    const value = answer(url, init.body ? JSON.parse(init.body) : null);
    const { status, body } = value?.status ? value : { status: 200, body: value };
    return {
      status,
      headers: { get: () => null },
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
    };
  },
  sleep: async () => {}
};

const recorder = createRecorder();
const live = createClient({
  transport,
  recorder,
  synthId: 'opentree16.1',
  minIntervalMs: 0,
  clock: () => '2026-09-29T12:00:00.000Z'
});
let result;
let runtime;
let audit;
let recording;
beforeAll(async () => {
  result = await runPipeline({ seed, review, client: live, synth: 'opentree16.1' });
  recording = buildRecording(result, { entries: recorder.entries(), recordedOn: live.recordedOn(), requests: {} });
  runtime = buildRuntime(result, { recordedOn: live.recordedOn(), recordingSha256: recordingHashOf(recording) });
  audit = buildAudit(result, runtime, { requests: {} });
});

const inner = (record) => record.root.arms.filter((arm) => !arm.childId);

describe('mondo sintetico dal vivo', () => {
  it('il file generato supera tutti i controlli', () => {
    expect(validateRuntime(runtime, result.tree)).toEqual([]);
    expect(validateAudit(audit, runtime)).toEqual([]);
  });

  it('solo tassonomia: tratteggiato', () => {
    expect(inner(runtime.parents.p)[0]).toMatchObject({ status: 'taxonomy_only', stroke: 'dashed' });
    const [junction] = inner(audit.parents.p);
    expect(junction).toMatchObject({ leafIds: ['p1', 'p2'], status: 'taxonomy_only', stroke: 'dashed', shape: 'fork' });
    expect(junction.evidence).toMatchObject({ candidateTrees: 0, supportingTrees: [] });
  });

  it('nessun sostegno diretto (l’albero non campiona il terzo figlio): tratteggiato', () => {
    const [junction] = inner(audit.parents.q);
    expect(junction).toMatchObject({
      leafIds: ['q1', 'q2'],
      status: 'no_direct_support',
      stroke: 'dashed',
      shape: 'fork'
    });
    expect(junction.evidence).toMatchObject({ candidateTrees: 1, uninformativeTrees: 1, supportingTrees: [] });
  });

  it('sostegno che non campiona tutti i figli collocati: tratteggiato, con i figli mancanti', () => {
    // The runtime file keeps the unsampled children, which the stroke rule reads.
    expect(inner({ root: inner(runtime.parents.s)[0] })[0].evidence).toEqual({
      supportingStudies: ['ot_2'],
      contestingStudies: [],
      unsampledUnits: ['s4']
    });
    const [outer] = inner(audit.parents.s);
    const [pair] = inner({ root: outer });
    expect(pair).toMatchObject({ leafIds: ['s1', 's2'], status: 'no_direct_support', stroke: 'dashed' });
    expect(pair.evidence).toMatchObject({ supportingTrees: ['ot_2@tree1'], unsampledUnits: ['s4'] });
    expect(outer).toMatchObject({ leafIds: ['s1', 's2', 's3'], status: 'no_direct_support', stroke: 'dashed' });
    // One author: no "et al." (shortLabelOf).
    expect(runtime.studies.ot_2).toMatchObject({ shortLabel: 'Rossi 2020' });
  });

  it('clade irrisolto nel sintetico e clade non verificabile: radici tratteggiate senza evidenze', () => {
    expect(runtime.clades.b1).toMatchObject({ status: 'unresolved_in_synth' });
    expect(runtime.clades.b2).toMatchObject({ status: 'untestable', unplacedUnits: ['u'] });
    expect(runtime.parents.b1.root).toMatchObject({ status: 'unresolved_in_synth', stroke: 'dashed', shape: 'fork' });
    expect(runtime.parents.b1.root.evidence).toBeUndefined();
    expect(runtime.parents.b2.root).toMatchObject({
      status: 'untestable',
      stroke: 'dashed',
      unplacedMembers: ['u'],
      reasons: ['unplaced_members']
    });
    expect(runtime.parents.b2.children.u).toEqual({ integrity: 'unplaced' });
    expect(audit.parents.b2.children.u).toMatchObject({ integrity: 'unplaced', unplacedReasons: ['no_ott_mapping'] });
  });

  it('la radice nominata resta un pettine continuo: il sintetico non ordina i cinque figli', () => {
    expect(renderPlan(runtime.parents.r, result.tree)).toBe('Radice = {#b1°, #b2, Pales, Qales, Sales}[given]');
    expect(runtime.parents.r.root).toMatchObject({ stroke: 'solid', shape: 'rake', unresolvedMembers: ['b1'] });
    // (Ta, Tb), the only contested grouping, is rejected and dissolved.
    expect(runtime.counts.innerJunctionStatuses).toEqual({
      contradicted: 1,
      no_direct_support: 3,
      taxonomy_only: 3,
      unresolved_in_synth: 1
    });
    expect(runtime.counts.cladeStatuses).toEqual({ unresolved_in_synth: 1, untestable: 1 });
  });

  it('uno snodo interno che il sintetico mescola con taxa esterni al genitore è contraddetto (S7)', () => {
    // Among Xgruppo's children alone (Xa, Xb) is a cluster, but its MRCA holds Yales, from outside Xgruppo, beside Xa.
    const [mixed] = inner(runtime.parents.x);
    expect(mixed).toMatchObject({ status: 'contradicted', stroke: 'dashed', mixedWith: ['y'] });
    expect(inner(audit.parents.x)[0]).toMatchObject({
      leafIds: ['x1', 'x2'],
      outsideParent: { mrca: 'mrcaott121ott122', anchors: ['ott13'], loose: [] },
      withinParent: { status: 'taxonomy_only' }
    });
    // Lales sits beside Ka and Kb in a polytomy of their MRCA: the synth does not resolve (Ka, Kb).
    const [loose] = inner(runtime.parents.k);
    expect(loose).toMatchObject({ status: 'unresolved_in_synth', stroke: 'dashed' });
    expect(loose.mixedWith).toBeUndefined();
    expect(inner(audit.parents.k)[0]).toMatchObject({
      leafIds: ['k1', 'k2'],
      outsideParent: { mrca: 'mrcaott141ott142', anchors: [], loose: ['ott15'] },
      withinParent: { status: 'taxonomy_only' }
    });
    // The groupings of Terza's own children see no taxon from outside Terza.
    for (const junction of inner(audit.parents.r3)) expect(junction.outsideParent, junction.id).toBeUndefined();
  });

  it('un albero in conflitto il cui file non c’è più contesta il raggruppamento (S10–S11)', () => {
    // Contested by that tree alone, with no supporting study: the studies reject (Ta, Tb), which dissolves into a rake
    // of Tales; the audit keeps its evidence where it dissolved.
    expect(inner(audit.parents.t)).toEqual([]);
    const [dissolved] = audit.parents.t.root.dissolved;
    expect(dissolved).toMatchObject({ arms: [['t1'], ['t2']], status: 'contested' });
    expect(dissolved.evidence.contestingTrees).toEqual([
      { tree: 'ot_3@tree1', witness: null, inside: [], excluded: [], tier2: 'unavailable' }
    ]);
    expect(result.sourceTrees.get('ot_3@tree1')).toMatchObject({ unavailable: true });
    expect(runtime.studies.ot_3).toMatchObject({ shortLabel: 'Rossi 2020' });
  });

  it('un raggruppamento respinto dagli studi si scioglie nel pettine sopra, che lo nomina (R1)', () => {
    expect(renderPlan(runtime.parents.t, result.tree)).toBe('Tales = {Taaceae, Tbaceae, Tcaceae}[given]');
    expect(runtime.parents.t.root).toMatchObject({
      status: 'given',
      stroke: 'solid',
      shape: 'rake',
      dissolved: [
        { id: junctionId(['t1', 't2']), arms: [['t1'], ['t2']], supportingStudies: [], contestingStudies: ['ot_3'] }
      ]
    });
    expect(runtime.counts.junctions).toMatchObject({ dissolved: 1 });
    // Its study stays cited.
    expect(Object.keys(runtime.studies)).toContain('ot_3');
  });

  it('un albero citato ma assente (404) non passa in silenzio: avviso e voce in audit.warnings', async () => {
    const lost =
      'L’albero sorgente ot_3@tree1, citato dalla sintesi, non è disponibile su files.opentreeoflife.org (404); ' +
      'perdono la sua verifica 1 affermazione: Tales (t) {Taaceae, Tbaceae}: contestante non verificato';
    expect(result.warnings).toContain(lost);
    const root = mkdtempSync(join(tmpdir(), 'phylla-branch-support-synthetic-'));
    roots.push(root);
    for (const [path, value] of [
      ['src/data/seed.json', seed],
      ['src/data/scientific-review.json', review]
    ]) {
      mkdirSync(resolve(root, path, '..'), { recursive: true });
      writeFileSync(resolve(root, path), JSON.stringify(value));
    }
    const lines = [];
    const run = await main({ mode: 'record', root, transport, log: (line) => lines.push(line) });
    expect(run.exitCode).toBe(0);
    expect(lines).toContain(`Avviso: ${lost}`);
    const audit = JSON.parse(readFileSync(resolve(root, 'data/opentree/branch-support.audit.json'), 'utf8'));
    expect(audit.warnings).toContain(lost);
    // The replay of the recording raises the same warning from the recorded unavailable tree.
    const replayed = await main({ mode: 'replay', check: true, root, log: (line) => lines.push(line) });
    expect(replayed.exitCode).toBe(0);
    expect(replayed.audit.warnings).toEqual(audit.warnings);
  });

  it('un figlio che il sintetico colloca fuori dal genitore non è collocato (outside_parent)', () => {
    expect(audit.parents.v.children.v3).toMatchObject({ integrity: 'unplaced', unplacedReasons: ['outside_parent'] });
    expect(renderPlan(runtime.parents.v, result.tree)).toBe('Vales = {Vaaceae, Vbaceae, Vcaceae?}[given]');
    expect(runtime.parents.v.root).toMatchObject({ unplacedMembers: ['v3'], reasons: ['unplaced_members'] });
  });

  it('un’ancora rifiutata da induced_subtree lascia il figlio non collocato, con la sua ragione', () => {
    expect(result.global.droppedAtQuery).toEqual(['ott112']);
    expect(result.G.has('ott112')).toBe(false);
    expect(audit.parents.w.children.w2).toMatchObject({
      integrity: 'unplaced',
      unplacedReasons: ['not_in_induced_tree']
    });
    expect(renderPlan(runtime.parents.w, result.tree)).toBe('Wales = (Waaceae, Wbaceae?)[given]');
  });

  it('copertura: un clade nominato è il taxon OTT più basso che ne contiene i membri, se non contiene altro', () => {
    // Radice has no OTT name: its members' LCA, Radicidae, holds nothing else of the poster, and Zales is missing.
    expect(runtime.coverage.r).toEqual({
      status: 'partial',
      represented: 6,
      total: 7,
      childRank: 'order',
      missingExamples: ['Zales']
    });
    expect(audit.coverage.r.evidence.ott).toEqual({ ottId: 950, name: 'Radicidae', via: 'descendant_lca' });
    // Seconda's members meet only at the root of life, which also holds Radice's.
    expect(runtime.coverage.r2).toEqual({ status: 'unknown', reason: 'no_exclusive_ott_taxon' });
    expect(audit.coverage.r2.evidence.lca).toEqual({ ottId: 900, name: 'life' });
    expect(runtime.coverage.b1).toEqual({ status: 'complete', reason: 'local_clade' });
    expect(runtime.coverage.b2).toEqual({ status: 'complete', reason: 'local_clade' });
  });

  it('copertura: fossili, esemplari, figli solo nelle liste di nomi e figli vuoti nel sintetico non contano', () => {
    expect(runtime.coverage.p).toEqual({ status: 'complete', represented: 3, total: 3, childRank: 'family' });
    expect(audit.coverage.p.evidence.excludedUnits).toEqual({ extinct: 1, no_ncbi_source: 1, placeholder_name: 1 });
    // Qeaceae is incertae sedis in Qales: one of its families, whose place below the order OTT does not know.
    expect(runtime.coverage.q).toEqual({
      status: 'partial',
      represented: 3,
      total: 5,
      childRank: 'family',
      missingExamples: ['Qeaceae', 'Qdaceae']
    });
    expect(audit.coverage.q.evidence.excludedUnits).toEqual({ empty_in_synth: 1 });
    expect(audit.coverage.q.evidence.largestMissing).toEqual([
      { ottId: 55, name: 'Qeaceae', rank: 'family', numTips: 4, synthState: 'in_synth', sources: ['ncbi'] },
      { ottId: 54, name: 'Qdaceae', rank: 'family', numTips: 3, synthState: 'in_synth', sources: ['ncbi'] }
    ]);
    expect(audit.coverage.q.evidence).toMatchObject({ missing: 2, unverifiedMissing: 0 });
  });

  it('copertura: un gruppo senza rango che la tela non disegna è sostituito dai suoi figli', () => {
    expect(runtime.coverage.s).toEqual({ status: 'complete', represented: 4, total: 4, childRank: 'family' });
    expect(audit.coverage.s.evidence.expanded).toEqual([{ ottId: 70, name: 'Salinae', rank: 'no rank' }]);
    expect(runtime.coverage.t).toEqual({ status: 'complete', represented: 3, total: 3, childRank: 'family' });
  });

  it('copertura: un figlio che OTT colloca altrove è registrato e non conta', () => {
    expect(runtime.coverage.v).toEqual({
      status: 'partial',
      represented: 2,
      total: 3,
      childRank: 'family',
      missingExamples: ['Vdaceae'],
      outsideChildIds: ['v3'],
      outsideIn: { v3: 'Wales' }
    });
    expect(audit.coverage.v.evidence.children.v3).toEqual({
      units: [],
      strayMembers: [{ localId: 'v3', ottId: 103, position: 'outside' }]
    });
    // Vcaceae, which OTT files in Wales, is not missing from Wales: the poster draws it in Vales. It does not count
    // either, and neither does Wales' hybrid.
    expect(runtime.coverage.w).toEqual({ status: 'complete', represented: 2, total: 2, childRank: 'family' });
    expect(audit.coverage.w.evidence.shownElsewhere).toEqual([{ ottId: 103, name: 'Vcaceae', localId: 'v3' }]);
    expect(runtime.counts.coverage).toEqual({ complete: 9, partial: 3, not_applicable: 0, unknown: 1 });
  });

  it('un nodo anonimo senza antenato nominato è un errore esplicito', async () => {
    const orphan = {
      ...seed,
      nodes: [...nodes, { id: 'z', kind: 'branch', rank: '', canonicalName: null, externalIds: {} }],
      placements: [...placements, { id: 'pl-r', childId: 'r', parentId: 'z', order: 0, status: 'active' }]
    };
    const error = await runPipeline({
      seed: orphan,
      review: { ...review, input: { sha256: seedTopologyHash(orphan) } },
      client: createClient({ transport, synthId: 'opentree16.1', minIntervalMs: 0 }),
      synth: 'opentree16.1'
    }).catch((e) => e);
    expect(error).toMatchObject({ exitCode: 1 });
    expect(error.message).toMatch(/senza un antenato nominato: z/);
  });

  it('la replica della registrazione riproduce lo stesso file', async () => {
    const replay = createClient({ transport: 'replay', recording });
    const again = await runPipeline({ seed, review, client: replay, synth: 'opentree16.1', recording });
    const replayed = buildRuntime(again, {
      recordedOn: replay.recordedOn(),
      recordingSha256: recordingHashOf(recording)
    });
    expect(canonicalJson(replayed)).toBe(canonicalJson(runtime));
  });
});
