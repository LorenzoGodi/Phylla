// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildAnchorIndex,
  claimStatus,
  dropRogueTips,
  makeAssigner,
  tier1,
  unitVerdict,
  unsampledUnits
} from './evidence.mjs';
import { buildLocalTree } from './local-tree.mjs';
import { indexTree, parseNewick, preorderOf } from './newick.mjs';
import { strokeOf } from './policy.mjs';
import { evidenceOf } from './stages.mjs';
import { disableNetwork, fixture, repoJson } from './test-support.mjs';

beforeAll(disableNetwork);

const evidence = fixture('evidence.json');
const cases = fixture('split-cases.json');
const tree = buildLocalTree(repoJson('src/data/seed.json'));
const gIndex = indexTree(parseNewick(cases.globalNewick));
const G = new Set([...Object.keys(cases.owners), ...Object.keys(cases.memberOwners)]);
const anchorIndex = buildAnchorIndex(
  gIndex,
  G,
  (label) => cases.owners[label] ?? [],
  (label) => cases.memberOwners[label] ?? []
);
const idOf = (name) => [...tree.nodeById.values()].find((node) => node.canonicalName === name).id;
const assignerFor = (units) => {
  const set = new Set(units);
  return makeAssigner(anchorIndex, (localId) => {
    for (let current = localId; current != null; current = tree.parentOf.get(current))
      if (set.has(current)) return current;
    return null;
  });
};

describe('Tier 1', () => {
  it('Solanum: ot_311 non entra in C₁ perché non contraddice ogni nodo del percorso', () => {
    const { infos } = evidence.solanum;
    expect(infos).toHaveLength(7);
    const conflicting = infos.filter((info) => info.conflicts_with['ot_311@tree1']).length;
    expect(conflicting).toBeGreaterThan(0);
    expect(conflicting).toBeLessThan(7);
    const result = tier1(infos);
    expect(result.C1.has('ot_311@tree1')).toBe(false);
    expect(result.S).toContain('ot_311@tree1');
    expect(result.S).toContain('ot_1003@Tr100305');
    expect(result.taxonomyOnly).toBe(false);
  });

  it('esclude la chiave della tassonomia e richiede lo stesso nodo sorgente su ogni nodo', () => {
    const infos = [
      {
        supported_by: ['ott3.7draft3'],
        partial_path_of: ['pg_9@t'],
        conflicts_with: { 'ot_1@t': ['n1', 'n2'], 'ot_2@t': ['m1'] }
      },
      {
        supported_by: ['ott3.7draft3'],
        partial_path_of: [],
        conflicts_with: { 'ot_1@t': ['n2', 'n3'], 'ot_2@t': ['m2'] }
      }
    ];
    const result = tier1(infos);
    expect(result.S).toEqual(['pg_9@t']);
    expect([...result.C1]).toEqual([['ot_1@t', ['n2']]]);
    expect(tier1([{ supported_by: ['ott3.7draft3'], conflicts_with: {} }]).taxonomyOnly).toBe(true);
  });
});

describe('Tier 2 a livello di unità', () => {
  it('Ericales contro Zanne et al. 2013: entrambe le coppie sono contraddette', () => {
    const { U } = evidence.ericales;
    const [primulaceae, ebenaceae, theaceae, actinidiaceae] = [
      idOf('Primulaceae'),
      idOf('Ebenaceae'),
      idOf('Theaceae'),
      idOf('Actinidiaceae')
    ];
    const projected = parseNewick(evidence.ot311.collapsed);
    const assign = assignerFor(U);
    const first = unitVerdict(projected, assign, U, [primulaceae, ebenaceae]);
    expect(first).toMatchObject({
      verdict: 'contradicts',
      witness: 'node45218',
      inside: [ebenaceae, theaceae, actinidiaceae],
      excluded: [primulaceae]
    });
    const second = unitVerdict(projected, assign, U, [theaceae, actinidiaceae]);
    expect(second).toMatchObject({
      verdict: 'contradicts',
      witness: 'node45231',
      inside: [ebenaceae, theaceae],
      excluded: [actinidiaceae]
    });
  });

  it('il nucleo puro di Icacinales assegna le sue punte a Icacinales, e ai lamiidi fra gli asteridi', () => {
    const lamiids = cases.parents['euasteridi I (lamiidi)'];
    const assign = assignerFor(lamiids.U);
    const icacinales = idOf('Icacinales');
    expect(cases.owners.mrcaott101831ott110770).toEqual([icacinales]);
    expect(assign('mrcaott101831ott110770')).toBe(icacinales);
    // No core holds another taxon of the seed any more, so no member anchor is needed.
    expect(cases.memberOwners).toEqual({});
    const asterids = assignerFor(tree.frontier(idOf('asteridi')));
    expect(asterids('mrcaott101831ott110770')).toBe(idOf('euasteridi I (lamiidi)'));
    expect(asterids('mrcaott68444ott287751')).toBe(idOf('euasteridi II (campanulidi)'));
    // A tip below the Lamiales anchor is assigned to Lamiales through the chain walk.
    const lamiales = idOf('Lamiales');
    const lamialesAnchor = cases.parents['euasteridi I (lamiidi)'].units.find((unit) => unit.id === lamiales).anchors;
    const lowest = lamialesAnchor.find((label) => anchorIndex.anchorsBelow(label).length === 0);
    expect(assign(lowest)).toBe(lamiales);
  });

  it('il nucleo di Malpighiales (nodo interno rotto) raccoglie le punte fuori da Euphorbieae', () => {
    // Populus sits under the Malpighiales core, not under Euphorbieae: it now counts for clade COM.
    const fabids = assignerFor(tree.frontier(idOf('eurosidi I (fabidi)')));
    const malpighiales = idOf('Malpighiales');
    expect(cases.owners.mrcaott345ott55887).toEqual([malpighiales]);
    expect(fabids('mrcaott345ott55887')).toBe(idOf('clade COM'));
  });

  it('la catena risale fino alla prima ancora posseduta da un’unità del contesto', () => {
    const index = indexTree(parseNewick('(((x)A,(y)B)P,(z)C)R;'));
    const owners = { A: ['a'], B: ['b'], C: ['c'], P: ['p'], x: ['ax'] };
    const localParent = new Map([
      ['ax', 'a'],
      ['a', 'p'],
      ['b', 'p']
    ]);
    const index2 = buildAnchorIndex(index, new Set(Object.keys(owners)), (label) => owners[label] ?? []);
    const unitOf = (units) => (localId) => {
      for (let current = localId; current != null; current = localParent.get(current))
        if (units.includes(current)) return current;
      return null;
    };
    // Context {a, b}: x is owned by ax, inside unit a.
    expect(makeAssigner(index2, unitOf(['a', 'b']))('x')).toBe('a');
    // Context {p, c}: x → ax is inside p; P itself is pure for p.
    expect(makeAssigner(index2, unitOf(['p', 'c']))('x')).toBe('p');
    // Context {c, q} where nothing below P belongs to a unit: the walk ends unassigned.
    expect(makeAssigner(index2, unitOf(['c', 'q']))('x')).toBeNull();
  });

  it('un membro rende assegnabili solo le punte sotto di sé e solo se non contiene un’altra unità', () => {
    // Core K of unit u holds unit v's anchor V; m1 and m2 are u's members inside K; m3 sits inside V.
    const index = indexTree(parseNewick('((((t1)m1,(t2)m2)x,((t3)m3,t4)V)K,W)R;'));
    const owners = { K: ['u'], V: ['v'], W: ['w'] };
    const members = { m1: ['u'], m2: ['u'], m3: ['u'] };
    const G = new Set([...Object.keys(owners), ...Object.keys(members)]);
    const index2 = buildAnchorIndex(
      index,
      G,
      (label) => owners[label] ?? [],
      (label) => members[label] ?? []
    );
    const assign = makeAssigner(index2, (id) => (['u', 'v', 'w'].includes(id) ? id : null));
    expect(assign('K')).toBeNull();
    expect(assign('m1')).toBe('u');
    expect(assign('m2')).toBe('u');
    // A member of u placed inside v's clade stays with v (the walk stops at V, which is pure).
    expect(assign('m3')).toBe('v');
    expect(assign('V')).toBe('v');
    // A member that holds another unit's anchor cannot rescue anything.
    const index3 = indexTree(parseNewick('(((t1,(t2)V)m1)K,W)R;'));
    const assign3 = makeAssigner(
      buildAnchorIndex(
        index3,
        new Set(['K', 'V', 'W', 'm1']),
        (label) => owners[label] ?? [],
        (label) => (label === 'm1' ? ['u'] : [])
      ),
      (id) => (['u', 'v', 'w'].includes(id) ? id : null)
    );
    expect(assign3('m1')).toBeNull();
    expect(assign3('V')).toBe('v');
  });

  const leaves = (spec) => parseNewick(spec);
  const assignByLabel = (map) => (label) => map[label] ?? null;
  const U = ['A', 'B', 'C', 'D'];
  const units = assignByLabel({ a: 'A', b: 'B', c: 'C', d: 'D', a2: 'A' });

  it('supports, silent e uninformative', () => {
    expect(unitVerdict(leaves('(((a*1,b*2)n1,c*1)n2,d*1)n3;'), units, U, ['A', 'B'])).toMatchObject({
      verdict: 'supports'
    });
    expect(unitVerdict(leaves('(a*1,b*1,c*1,d*1)n1;'), units, U, ['A', 'B'])).toMatchObject({ verdict: 'silent' });
    expect(unitVerdict(leaves('((a*1,c*1)n1,d*1)n2;'), units, U, ['A', 'B'])).toMatchObject({
      verdict: 'uninformative'
    });
    expect(unitVerdict(leaves('(a*1,b*1)n1;'), units, U, ['A', 'B'])).toMatchObject({ verdict: 'uninformative' });
  });

  it('un’unità presente solo in parte non basta a contraddire', () => {
    // A appears twice: one copy sits with C. A is only partly inside n1, so n1 cannot witness; nor does any
    // node separate {A, B} from C, so the tree is silent.
    const tree1 = leaves('(((a*1,c*1)n1,(a2*1,b*1)n2)n3,d*1)n4;');
    expect(unitVerdict(tree1, units, U, ['A', 'B'])).toMatchObject({ verdict: 'silent' });
    const tree2 = leaves('(((a*1,c*1)n1,b*1)n2,d*1)n3;');
    expect(unitVerdict(tree2, units, U, ['A', 'B'])).toMatchObject({
      verdict: 'contradicts',
      witness: 'n1',
      inside: ['A', 'C'],
      excluded: ['B']
    });
  });

  it('punte vaganti: un’unità che non forma un clade conta per il suo clade maggioritario', () => {
    // Zanne et al. 2013 in the lamiids, reduced: one Metteniusales tip (m1) sits apart; the other three form a
    // clade with all of Icacinales that excludes Garryales and the core lamiids.
    const tree311 = leaves('(m1*1,(g*5,((m2*2,(m3*1,i*6)n4)n3,(v*1,c*40)n5)n2)n1)n0;');
    const lamiids = assignByLabel({ m1: 'M', m2: 'M', m3: 'M', i: 'I', g: 'G', v: 'C', c: 'C' });
    const U2 = ['I', 'M', 'G', 'C'];
    expect(unitVerdict(tree311, lamiids, U2, ['I', 'G', 'C'])).toMatchObject({ verdict: 'silent' });
    const strict = unitVerdict(tree311, lamiids, U2, ['I', 'G', 'C'], { rogueTips: 'majority' });
    expect(strict).toMatchObject({ verdict: 'contradicts', rogueTips: { M: 1 }, excluded: ['G'] });
    expect(strict.inside).toEqual(expect.arrayContaining(['I', 'M']));
    // A unit that is a clade is never cut down, however its tips are spread inside it; with no strict majority
    // anywhere, nothing is dropped either.
    const rogueOf = (spec) => {
      const nodes = preorderOf(leaves(spec));
      const units = new Map(nodes.filter((n) => !n.children.length).map((n) => [n, n.label[0].toUpperCase()]));
      return { rogue: dropRogueTips(nodes, units), kept: units.size };
    };
    expect(rogueOf('(((a*3,a*1)x,(a*1,a*2)y)z,b*1)r;')).toEqual({ rogue: {}, kept: 5 });
    expect(rogueOf('((a*2,b*1)x,(a*2,c*1)y)r;')).toEqual({ rogue: {}, kept: 4 });
    expect(rogueOf('((a*3,b*1)x,(a*1,c*1)y)r;')).toEqual({ rogue: { A: 1 }, kept: 3 });
  });

  it('un albero con una punta vagante continua a sostenere il raggruppamento', () => {
    // One Rubus tip inside Rosa + Potentilleae, the rest of Rubus outside.
    const rosoideae = leaves('(((r*10,p*20,u2*1)n2,u*9)n1)n0;');
    const assign = assignByLabel({ r: 'R', p: 'P', u: 'U', u2: 'U' });
    expect(unitVerdict(rosoideae, assign, ['R', 'P', 'U'], ['R', 'P'])).toMatchObject({ verdict: 'silent' });
    expect(unitVerdict(rosoideae, assign, ['R', 'P', 'U'], ['R', 'P'], { rogueTips: 'majority' })).toMatchObject({
      verdict: 'supports',
      rogueTips: { U: 1 }
    });
  });

  it('supportato solo se gli alberi che lo sostengono campionano, insieme, tutti i figli collocati', () => {
    const t1 = { S: ['s@1'], C1: new Map() };
    const partial = [{ tree: 's@1', verdict: 'supports', presentX: ['A', 'B'], presentO: ['C'] }];
    expect(unsampledUnits(partial, ['A', 'B', 'C', 'D'])).toEqual(['D']);
    expect(claimStatus(t1, partial, ['A', 'B', 'C', 'D'])).toBe('no_direct_support');
    expect(claimStatus(t1, partial, ['A', 'B', 'C'])).toBe('supported');
    const together = [...partial, { tree: 's@2', verdict: 'supports', presentX: ['A', 'B'], presentO: ['D'] }];
    expect(claimStatus(t1, together, ['A', 'B', 'C', 'D'])).toBe('supported');
    // A silent tree that samples D does not complete the support.
    const silent = [...partial, { tree: 's@3', verdict: 'silent', presentX: ['A', 'B'], presentO: ['D'] }];
    expect(claimStatus(t1, silent, ['A', 'B', 'C', 'D'])).toBe('no_direct_support');
    // Partial support from a tree outside S is still not "taxonomy only".
    expect(claimStatus({ S: [], C1: new Map([['s@1', ['n']]]) }, partial, ['A', 'B', 'C', 'D'])).toBe(
      'no_direct_support'
    );
  });

  it('claimStatus: contested > supported > taxonomy_only > no_direct_support', () => {
    const t1 = { S: ['s@1'], C1: new Map([['c@1', ['n']]]) };
    expect(
      claimStatus(t1, [
        { tree: 's@1', verdict: 'supports' },
        { tree: 'c@1', verdict: 'contradicts' }
      ])
    ).toBe('contested');
    expect(
      claimStatus(t1, [
        { tree: 's@1', verdict: 'supports' },
        { tree: 'c@1', verdict: 'unavailable' }
      ])
    ).toBe('contested');
    expect(
      claimStatus(t1, [
        { tree: 's@1', verdict: 'supports' },
        { tree: 'c@1', verdict: 'silent' }
      ])
    ).toBe('supported');
    expect(claimStatus({ S: ['s@1'], C1: new Map() }, [{ tree: 's@1', verdict: 'unavailable' }])).toBe(
      'no_direct_support'
    );
    expect(claimStatus({ S: [], C1: new Map([['c@1', ['n']]]) }, [{ tree: 'c@1', verdict: 'silent' }])).toBe(
      'taxonomy_only'
    );
    expect(claimStatus({ S: ['s@1'], C1: new Map() }, [{ tree: 's@1', verdict: 'uninformative' }])).toBe(
      'no_direct_support'
    );
  });
});

describe('studi con risultati in entrambi i sensi', () => {
  const claim = (verdicts) => ({ pathNodes: ['n1'], placed: ['A', 'B', 'C'], candidates: verdicts, verdicts });
  const supports = (tree, presentO = ['C']) => ({ tree, verdict: 'supports', presentX: ['A', 'B'], presentO });
  const contradicts = (tree) => ({ tree, verdict: 'contradicts', witness: 'w', inside: ['A', 'C'], excluded: ['B'] });

  it('uno studio con alberi a favore e contro non conta da nessuna parte', () => {
    // Zuntini et al. 2024 (ot_2304) on both sides of a grouping, as in the mesangiosperms: 1 against 7 became 0 against 6.
    const evidence = evidenceOf(
      claim([supports('m@tree4'), contradicts('m@tree2'), contradicts('c1@tree1'), supports('s1@tree1')])
    );
    expect(evidence).toMatchObject({
      supportingStudies: ['s1'],
      contestingStudies: ['c1'],
      mixedStudies: ['m'],
      supportingTrees: ['m@tree4', 's1@tree1'],
      unsampledUnits: []
    });
    expect(evidence.contestingTrees.map((entry) => entry.tree)).toEqual(['c1@tree1', 'm@tree2']);
    // One against one once the mixed study is left out: dashed (it was two against two before as well).
    expect(strokeOf('contested', [], evidence)).toBe('dashed');
  });

  it('i suoi alberi a favore non bastano a campionare un figlio', () => {
    // Only the mixed study samples C, as only Zuntini et al. 2024 samples Icacinales and Metteniusales among the
    // lamiids: the other supporters say nothing about which side C is on.
    const evidence = evidenceOf(
      claim([supports('m@tree4'), contradicts('m@tree2'), supports('s1@tree1', []), supports('s2@tree1', [])])
    );
    expect(evidence).toMatchObject({ supportingStudies: ['s1', 's2'], contestingStudies: [], mixedStudies: ['m'] });
    expect(evidence.unsampledUnits).toEqual(['C']);
    expect(strokeOf('contested', [], evidence)).toBe('dashed');
    // Without the mixed study's dissent the same trees would sample C.
    expect(evidenceOf(claim([supports('m@tree4'), supports('s1@tree1', [])])).unsampledUnits).toEqual([]);
  });
});
