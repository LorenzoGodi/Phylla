// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import {
  anchorOf,
  classifySynth,
  computeCore,
  isInformative,
  majorityShare,
  majoritySpine,
  typeFamilyOf,
  unitAnchors
} from './anchors.mjs';
import { parseNewick } from './newick.mjs';
import { disableNetwork, fixture } from './test-support.mjs';

beforeAll(disableNetwork);

const status = fixture('node-info-status.json');
const typeFamily = fixture('type-family.json');
const cores = fixture('cores.json');
/** Inputs of the recorded computation `round` of a core; `without` drops `foreign` or `numTips`. */
const inputOf = (name, round = 0, without = null) => {
  const item = cores[name];
  const { inducedNewick, foreign, numTips } = item.rounds[round];
  return {
    members: item.members,
    inducedTree: parseNewick(inducedNewick),
    foreign: new Set(without === 'foreign' ? [] : foreign),
    numTips: new Map(without === 'numTips' ? [] : Object.entries(numTips))
  };
};
const coreOf = (...args) => computeCore(inputOf(...args));

describe('stato nel sintetico', () => {
  it('riconosce un id potato dentro un lotto con risposta 200', () => {
    expect(status.chunk.length).toBeGreaterThan(90);
    const pruned = status.chunk.filter((element) => classifySynth(element).state === 'pruned').map((e) => e.query);
    expect(pruned).toContain('ott4736774');
    expect(classifySynth(status.pinopsida)).toEqual({ state: 'pruned', error: 'pruned_ott_id' });
  });

  it('un taxon rotto ha node_id diverso dalla query (il suo MRCA)', () => {
    const orchids = status.orchidaceae;
    expect(orchids.node_id).not.toBe(orchids.query);
    expect(classifySynth(orchids)).toMatchObject({ state: 'broken', mrca: 'ott5298374' });
  });

  it('Ginkgoopsida è un guscio vuoto e non diventa un’ancora', () => {
    const synth = classifySynth(status.ginkgoopsida);
    expect(synth).toMatchObject({ state: 'in_synth', numTips: 0 });
    const node = { rank: 'classe' };
    expect(anchorOf(node, { ottId: 259598, via: 'external_id' }, synth, false, () => null)).toEqual({
      skip: 'empty_shell_in_synth'
    });
    // A species with no tips is still a valid anchor.
    expect(
      anchorOf({ rank: 'specie' }, { ottId: 1 }, { state: 'in_synth', node: 'ott1', numTips: 0 }, true, () => null)
    ).toEqual({ anchor: { node: 'ott1', kind: 'taxon' } });
  });

  it('applica la tabella delle ancore: ragioni di scarto, taxon, nucleo maggioritario', () => {
    const leaf = { rank: 'ordine' };
    const mapping = { ottId: 7, via: 'external_id' };
    expect(anchorOf(leaf, null, null, true, () => null)).toEqual({ skip: 'no_ott_mapping' });
    expect(anchorOf(leaf, { skip: 'name_ambiguous' }, null, true, () => null)).toEqual({ skip: 'name_ambiguous' });
    expect(anchorOf(leaf, mapping, { state: 'pruned' }, true, () => null)).toEqual({ skip: 'pruned_in_synth' });
    expect(anchorOf(leaf, mapping, { state: 'not_in_synth' }, true, () => null)).toEqual({ skip: 'not_in_synth' });
    expect(anchorOf(leaf, mapping, { state: 'broken', mrca: 'x' }, false, () => null)).toEqual({
      skip: 'broken_internal'
    });
    expect(anchorOf(leaf, mapping, { state: 'broken', mrca: 'x' }, true, () => ({ kind: 'scattered' }))).toEqual({
      skip: 'broken_scattered'
    });
    const core = { kind: 'core', node: 'mrcaott1ott2', share: 0.9 };
    expect(anchorOf(leaf, mapping, { state: 'broken', mrca: 'x' }, true, () => core)).toEqual({
      anchor: { node: 'mrcaott1ott2', kind: 'broken_core', core }
    });
    // A broken internal node topmost in its unit has a core too; without one it is left to its descendants.
    expect(anchorOf(leaf, mapping, { state: 'broken', mrca: 'x' }, false, () => core)).toEqual({
      anchor: { node: 'mrcaott1ott2', kind: 'broken_core', core }
    });
    expect(anchorOf(leaf, mapping, { state: 'broken', mrca: 'x' }, false, () => ({ kind: 'scattered' }))).toEqual({
      skip: 'broken_scattered'
    });
  });

  it('Vahliales, ordine vuoto in OTT, è rappresentato dalla famiglia tipo Vahliaceae', () => {
    const { node, status: vahlialesStatus } = typeFamily.vahliales;
    const synth = classifySynth(vahlialesStatus);
    expect(synth.state).toBe('pruned');
    expect(typeFamily.vahlialesTaxon).toMatchObject({ flags: ['barren'], children: [] });
    expect(typeFamilyOf(node, true, synth, typeFamily.vahlialesTaxon.flags)).toBe('Vahliaceae');
    const [match] = typeFamily.familyTnrs.results[0].matches;
    expect(match).toMatchObject({ ott_id: 23372, name: 'Vahliaceae', is_synonym: false });
    const family = classifySynth(typeFamily.family);
    expect(family).toMatchObject({ state: 'in_synth', node: 'ott23372' });
    const substitute = { name: 'Vahliaceae', ottId: 23372, node: family.node };
    expect(anchorOf(node, { ottId: 6092447 }, synth, true, () => null, { typeFamily: substitute })).toEqual({
      anchor: { node: 'ott23372', kind: 'type_family', typeFamily: substitute }
    });
    // Without a usable family the order stays unplaced.
    expect(anchorOf(node, { ottId: 6092447 }, synth, true, () => null)).toEqual({ skip: 'pruned_in_synth' });
  });

  it('la famiglia tipo vale solo per un ordine foglia potato e vuoto il cui nome finisce in -ales', () => {
    const order = { rank: 'ordine', canonicalName: 'Vahliales' };
    const pruned = { state: 'pruned' };
    expect(typeFamilyOf(order, true, pruned, ['barren'])).toBe('Vahliaceae');
    expect(typeFamilyOf(order, false, pruned, ['barren'])).toBeNull();
    expect(typeFamilyOf(order, true, pruned, ['hybrid'])).toBeNull();
    expect(typeFamilyOf(order, true, { state: 'not_in_synth' }, ['barren'])).toBeNull();
    expect(typeFamilyOf({ rank: 'classe', canonicalName: 'Pinopsida' }, true, pruned, ['barren'])).toBeNull();
    expect(typeFamilyOf({ rank: 'ordine', canonicalName: 'Gnetidae' }, true, pruned, ['barren'])).toBeNull();
  });

  it('un membro è informativo solo se un albero sorgente (non la tassonomia) ne parla', () => {
    expect(isInformative({ supported_by: ['ott3.7draft3'], conflicts_with: {} })).toBe(false);
    expect(isInformative({ supported_by: ['ott3.7draft3'], terminal: ['pg_1@tree1'] })).toBe(true);
    expect(isInformative({ supported_by: [], conflicts_with: { 'ot_1@t': ['n1'] } })).toBe(true);
    // The status projection of the core members carries the answer.
    expect(isInformative({ informative: false, supported_by: ['pg_1@tree1'] })).toBe(false);
    expect(isInformative({ informative: true })).toBe(true);
  });
});

describe('nucleo maggioritario', () => {
  it('Icacinales: il clade accanto ai lamiidi principali, non quello che contiene anche Garryales', () => {
    const core = coreOf('Icacinales');
    expect(core).toMatchObject({ kind: 'core', node: 'mrcaott101831ott110770', grafted: 51, ownTipShare: 1 });
    expect(core.share).toBeCloseTo(0.805, 3);
    expect(core.outliers).toEqual(['Icacina(6)', 'Oncothecaceae(2)', 'Cassinopsis(6)', 'Pyrenacantha grandifolia(1)']);
    expect(core.holdsForeign).toBeUndefined();
    // The spine above it: the clade with Garryales (ott596111) and the core lamiids, mostly foreign tips.
    const spine = majoritySpine(inputOf('Icacinales'));
    expect(spine.slice(0, 3)).toEqual(['mrcaott248ott320', 'mrcaott248ott68444', 'mrcaott101831ott110770']);
    expect(cores.Icacinales.rounds[0].foreign).toContain('ott596111');
    // Either test alone rejects mrcaott248ott68444: it holds Garryales, and 64 896 tips are not Icacinales.
    expect(coreOf('Icacinales', 0, 'foreign').node).toBe('mrcaott101831ott110770');
    expect(coreOf('Icacinales', 0, 'numTips').node).toBe('mrcaott101831ott110770');
  });

  it('Gentianales: tutto l’ordine, perché dentro il suo MRCA ci sono solo due punte estranee', () => {
    const core = coreOf('Gentianales');
    expect(core).toMatchObject({ kind: 'core', node: 'mrcaott2192ott5938', share: 1, outliers: [] });
    expect(core.ownTipShare).toBeCloseTo(0.9999, 4);
    // The majority part alone (Rubiaceae, 61% of the weight) would have lost Apocynaceae and Gentianaceae.
    expect(majoritySpine(inputOf('Gentianales'))).toEqual(['mrcaott2192ott5938', 'ott1014022']);
  });

  it('Citrus: il MRCA gonfiato da membri lontani è quasi tutto estraneo, il nucleo è più in basso', () => {
    const core = coreOf('Citrus');
    expect(core).toMatchObject({ kind: 'core', node: 'mrcaott30220ott181666' });
    expect(core.share).toBeCloseTo(0.783, 3);
    expect(cores.Citrus.rounds[0].numTips.mrcaott1860ott2373).toBe(3459);
    // Without the tip counts the inflated MRCA, which holds no other taxon of the seed, would be taken.
    expect(coreOf('Citrus', 0, 'numTips')).toMatchObject({ node: 'mrcaott1860ott2373', share: 1 });
  });

  it('Hibiscus: nessun clade è per lo più Hibiscus; il primo senza Gossypium hirsutum', () => {
    const core = coreOf('Hibiscus');
    expect(core).toMatchObject({ kind: 'core', node: 'mrcaott3190ott17439' });
    expect(core.ownTipShare).toBeLessThan(0.5);
    expect(core.share).toBeCloseTo(0.943, 3);
    expect(cores.Hibiscus.rounds[0].foreign).toContain('ott854480');
    // Without the other taxa of the seed the core would be the clade that holds G. hirsutum.
    expect(coreOf('Hibiscus', 0, 'foreign')).toMatchObject({ node: 'mrcaott3190ott192100' });
  });

  it('Asparagales: ricalcolato contro il nucleo di Liliales, che al primo giro conteneva (via Streptopus)', () => {
    expect(cores.Asparagales.rounds).toHaveLength(2);
    expect(coreOf('Asparagales', 0).node).toBe('mrcaott334ott1439');
    expect(cores.Asparagales.rounds[0].foreign).not.toContain('mrcaott1439ott525058');
    expect(cores.Asparagales.rounds[1].foreign).toContain('mrcaott1439ott525058');
    const core = coreOf('Asparagales', 1);
    expect(core).toMatchObject({ kind: 'core', node: 'mrcaott334ott3355' });
    expect(core.outliers).toContain('Streptopus(12)');
  });

  it('la scelta lungo la maggioranza (alberi sintetici)', () => {
    const member = (name, weight, informative = true) => ({ name, node: name.toUpperCase(), weight, informative });
    const members = [member('a', 3), member('b', 3), member('z', 1)];
    const tree = (spec) => parseNewick(spec);
    // A clean MRCA is the core.
    expect(computeCore({ members, inducedTree: tree('((((A,B)ab)k1)k2,Z)r;') })).toMatchObject({
      kind: 'core',
      node: 'r',
      share: 1,
      outliers: []
    });
    // A foreign anchor at the MRCA: the majority part, at the MRCA of its members.
    const withF = computeCore({ members, inducedTree: tree('((((A,B)ab)k1)k2,(Z,F)zf)r;'), foreign: new Set(['F']) });
    expect(withF).toMatchObject({ kind: 'core', node: 'ab', outliers: ['z(1)'], memberNodes: ['A', 'B'] });
    expect(withF.share).toBeCloseTo(6 / 7, 4);
    // A foreign anchor inside the part too: down into the child holding a strict majority, as long as there is one.
    const nested = [member('a', 5), member('b', 1), member('z', 1)];
    const deep = computeCore({ members: nested, inducedTree: tree('(((A,F)af,B)k,Z)r;'), foreign: new Set(['F']) });
    expect(deep).toMatchObject({ kind: 'core', node: 'A', outliers: ['b(1)', 'z(1)'] });
    expect(deep.holdsForeign).toBeUndefined();
    const stuck = computeCore({ members, inducedTree: tree('(((A,F)af,(B,G)bg)k,Z)r;'), foreign: new Set(['F', 'G']) });
    expect(stuck).toMatchObject({ kind: 'core', node: 'k', holdsForeign: true });
    // Mostly foreign tips at the MRCA: down the majority, like a foreign anchor.
    const tips = computeCore({ members, inducedTree: tree('(((A,B)ab)k,Z)r;'), numTips: new Map([['r', 50]]) });
    expect(tips).toMatchObject({ node: 'ab' });
    // No strict majority below an unfit MRCA: scattered.
    const even = [member('a', 5), member('b', 5), member('c', 1)];
    const split = computeCore({ members: even, inducedTree: tree('(A,B,(C)k,F)r;'), foreign: new Set(['F']) });
    expect(split.kind).toBe('scattered');
    expect(split.shares).toEqual([0.455, 0.455, 0.091]);
    // Members grafted by the taxonomy alone at the MRCA (non-informative leaves) do not count.
    const grafted = [member('a', 5), member('b', 5), member('c', 1, false)];
    const g = computeCore({ members: grafted, inducedTree: tree('(((A,B)x,F)y,C)r;'), foreign: new Set(['F']) });
    expect(g).toMatchObject({ kind: 'core', node: 'x', share: 1, grafted: 1 });
    expect(computeCore({ members: members.slice(0, 1), inducedTree: null }).kind).toBe('scattered');
  });

  it('la quota di un nucleo maggioritario non scende a 0,5 né sale a 1 se lascia fuori qualcosa', () => {
    expect(majorityShare(10001, 20001)).toBe(0.5001);
    expect(majorityShare(20000, 20001)).toBe(0.9999);
    expect(majorityShare(3, 5)).toBe(0.6);
    expect(majorityShare(7, 7)).toBe(1);
    expect(() => majorityShare(5, 10)).toThrow(/maggioranza stretta/);
    // 10001 of 20001 tips below a clade without foreign anchors, the MRCA holding one: exactly at the boundary.
    const member = (name, weight) => ({ name, node: name.toUpperCase(), weight, informative: true });
    const core = computeCore({
      members: [member('a', 10001), member('b', 10000)],
      inducedTree: parseNewick('((A)ka,(B,F)kb)r;'),
      foreign: new Set(['F'])
    });
    expect(core).toMatchObject({ kind: 'core', node: 'A', outliers: ['b(10000)'] });
    expect(core.share).toBe(0.5001);
    expect(core.share).toBeGreaterThan(0.5);
  });

  it('l’insieme di ancore di un’unità riunisce i proprietari di uno stesso nodo e le ragioni degli scarti', () => {
    const results = {
      u: { anchor: { node: 'n1', kind: 'taxon' } },
      a: { anchor: { node: 'n2', kind: 'broken_core', core: { node: 'n2', share: 0.9 } } },
      b: { anchor: { node: 'n1', kind: 'taxon' } },
      c: { skip: 'broken_internal' }
    };
    const set = unitAnchors(
      ['u', 'b', 'a', 'c'].map((id) => ({ id })),
      (id) => results[id]
    );
    expect([...set.anchors]).toEqual([
      ['n1', ['b', 'u']],
      ['n2', ['a']]
    ]);
    expect(set.used.map((entry) => entry.kind)).toEqual(['taxon', 'taxon', 'broken_core']);
    expect(set.skipped).toEqual([{ localId: 'c', reason: 'broken_internal' }]);
  });
});
