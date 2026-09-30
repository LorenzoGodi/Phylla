// @vitest-environment node
// End-to-end on a small synthetic world: the real client (fake transport), the real pipeline and the real output
// builders produce the statuses the committed data never reaches (taxonomy_only, no_direct_support,
// unresolved_in_synth, untestable), and every one of them is drawn dashed.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../review-branch-support.mjs';
import {
  buildRecording,
  buildRuntime,
  recordingHashOf,
  renderPlan,
  validateRuntime
} from './branch-support-output.mjs';
import { canonicalJson, seedTopologyHash } from './canonical-json.mjs';
import { indexTree, parseNewick } from './newick.mjs';
import { createClient, createRecorder } from './opentree-client.mjs';
import { restrict } from './split-analysis.mjs';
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
// Seconda ┬─ Tales ─ Taaceae, Tbaceae, Tcaceae  ((Ta, Tb) conflicts with a tree whose file is gone: contested)
//         ├─ Vales ─ Vaaceae, Vbaceae, Vcaceae  (the synth puts Vc outside Vales: outside_parent)
//         └─ Wales ─ Waaceae, Wbaceae           (induced_subtree rejects Wb: not_in_induced_tree)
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
  taxon('w2', 'Wbaceae', 112, 'famiglia')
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
  ['w', ['w1', 'w2']]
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
  '((ott81,ott82)mrcaott81ott82,ott83)ott8,((ott101,ott102)ott10,ott103)mrcaott10ott103,(ott111,ott112)ott11)mrcaott1ott9;';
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
    return body.node_ids.map((id) => ({
      query: id,
      node_id: id,
      num_tips: tipsOf(id),
      synth_id: 'opentree16.1',
      supported_by: SUPPORT[id] ?? { 'ott3.7draft3': 'x' },
      conflicts_with: CONFLICTS[id] ?? {}
    }));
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
let recording;
beforeAll(async () => {
  result = await runPipeline({ seed, review, client: live, synth: 'opentree16.1' });
  recording = buildRecording(result, { entries: recorder.entries(), recordedOn: live.recordedOn(), requests: {} });
  runtime = buildRuntime(result, { recordedOn: live.recordedOn(), recordingSha256: recordingHashOf(recording) });
});

const inner = (record) => record.root.arms.filter((arm) => !arm.childId);

describe('mondo sintetico dal vivo', () => {
  it('il file generato supera tutti i controlli', () => {
    expect(validateRuntime(runtime, result.tree)).toEqual([]);
  });

  it('solo tassonomia: tratteggiato', () => {
    const [junction] = inner(runtime.parents.p);
    expect(junction).toMatchObject({ leafIds: ['p1', 'p2'], status: 'taxonomy_only', stroke: 'dashed', shape: 'fork' });
    expect(junction.evidence).toMatchObject({ candidateTrees: 0, supportingTrees: [] });
  });

  it('nessun sostegno diretto (l’albero non campiona il terzo figlio): tratteggiato', () => {
    const [junction] = inner(runtime.parents.q);
    expect(junction).toMatchObject({
      leafIds: ['q1', 'q2'],
      status: 'no_direct_support',
      stroke: 'dashed',
      shape: 'fork'
    });
    expect(junction.evidence).toMatchObject({ candidateTrees: 1, uninformativeTrees: 1, supportingTrees: [] });
  });

  it('sostegno che non campiona tutti i figli collocati: tratteggiato, con i figli mancanti', () => {
    const [outer] = inner(runtime.parents.s);
    const [pair] = inner({ root: outer });
    expect(pair).toMatchObject({ leafIds: ['s1', 's2'], status: 'no_direct_support', stroke: 'dashed' });
    expect(pair.evidence).toMatchObject({ supportingTrees: ['ot_2@tree1'], unsampledUnits: ['s4'] });
    expect(outer).toMatchObject({ leafIds: ['s1', 's2', 's3'], status: 'no_direct_support', stroke: 'dashed' });
    expect(runtime.studies.ot_2).toMatchObject({ shortLabel: 'Rossi et al. 2020' });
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
    expect(runtime.parents.b2.children.u).toMatchObject({ integrity: 'unplaced', unplacedReasons: ['no_ott_mapping'] });
  });

  it('la radice nominata resta un pettine continuo: il sintetico non ordina i cinque figli', () => {
    expect(renderPlan(runtime.parents.r, result.tree, runtime.clades)).toBe(
      'Radice = {#b1°, #b2, Pales, Qales, Sales}[given]'
    );
    expect(runtime.parents.r.root).toMatchObject({ stroke: 'solid', shape: 'rake', unresolvedMembers: ['b1'] });
    expect(runtime.counts.innerJunctionStatuses).toEqual({ contested: 1, no_direct_support: 3, taxonomy_only: 1 });
    expect(runtime.counts.cladeStatuses).toEqual({ unresolved_in_synth: 1, untestable: 1 });
  });

  it('un albero in conflitto il cui file non c’è più contesta il raggruppamento (S10–S11)', () => {
    const [junction] = inner(runtime.parents.t);
    expect(junction).toMatchObject({ leafIds: ['t1', 't2'], status: 'contested', stroke: 'dashed' });
    expect(junction.evidence.contestingTrees).toEqual([
      { tree: 'ot_3@tree1', witness: null, inside: [], excluded: [], tier2: 'unavailable' }
    ]);
    expect(result.sourceTrees.get('ot_3@tree1')).toMatchObject({ unavailable: true });
    expect(runtime.studies.ot_3).toMatchObject({ shortLabel: 'Rossi et al. 2020' });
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
    expect(runtime.parents.v.children.v3).toMatchObject({ integrity: 'unplaced', unplacedReasons: ['outside_parent'] });
    expect(renderPlan(runtime.parents.v, result.tree, runtime.clades)).toBe(
      'Vales = {Vaaceae, Vbaceae, Vcaceae?}[given]'
    );
    expect(runtime.parents.v.root).toMatchObject({ unplacedMembers: ['v3'], reasons: ['unplaced_members'] });
  });

  it('un’ancora rifiutata da induced_subtree lascia il figlio non collocato, con la sua ragione', () => {
    expect(result.global.droppedAtQuery).toEqual(['ott112']);
    expect(result.G.has('ott112')).toBe(false);
    expect(runtime.parents.w.children.w2).toMatchObject({
      integrity: 'unplaced',
      unplacedReasons: ['not_in_induced_tree']
    });
    expect(renderPlan(runtime.parents.w, result.tree, runtime.clades)).toBe('Wales = (Waaceae, Wbaceae?)[given]');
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
