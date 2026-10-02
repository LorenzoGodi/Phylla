// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { compareCodeUnits } from './canonical-json.mjs';
import { indexTree, parseNewick, toNewick } from './newick.mjs';
import {
  analyzeUnits,
  assertLaminar,
  buildSplitTree,
  chooseMoves,
  junctionId,
  minimalMoves,
  outsideAnchors,
  restrict,
  sisterPlacement
} from './split-analysis.mjs';
import { disableNetwork, fixture } from './test-support.mjs';

beforeAll(disableNetwork);

const cases = fixture('split-cases.json');
const gIndex = indexTree(parseNewick(cases.globalNewick));

const analyze = (name) => {
  const item = cases.parents[name];
  const analysis = analyzeUnits(gIndex, item.units, { parentAnchor: item.parentAnchor });
  return { item, analysis, plan: buildSplitTree(analysis, item.U) };
};
/** Plan as nested arrays of child ids (arm order kept). */
const shape = (junction) => junction.arms.map((arm) => (arm.childId ? arm.childId : shape(arm)));

/** Newick with children sorted, so trees returned in a different child order compare equal. */
const canonical = (root) => {
  const visit = (node) =>
    node.children.length ? `(${node.children.map(visit).sort().join(',')})${node.label}` : node.label;
  return visit(root);
};

describe('analisi dei figli', () => {
  it('Pinopsida: ((Araucariales, Cupressales), Pinales), tutti coerenti', () => {
    const { item, analysis, plan } = analyze('Pinopsida');
    const [pinales, araucariales, cupressales] = item.U;
    expect(shape(plan)).toEqual([pinales, [araucariales, cupressales]]);
    expect(plan.arms[1].id).toBe('jbf42410d');
    expect(junctionId([cupressales, araucariales])).toBe('jbf42410d');
    expect(analysis.clusters.get(`${araucariales}|${cupressales}`).pathNodes).toEqual([
      'mrcaott237ott8456',
      'mrcaott237ott22198'
    ]);
    for (const id of item.U) expect(analysis.integrity.get(id).kind).toBe('coherent');
  });

  it('Gimnosperme: Pinopsida annidato (Gnetales fra le conifere), split ((Pin, Gnet), (Cyc, Gink))', () => {
    const { item, analysis, plan } = analyze('Gimnosperme');
    const [cycadopsida, ginkgoopsida, pinopsida, gnetopsida] = item.U;
    expect(analysis.integrity.get(pinopsida)).toMatchObject({ kind: 'entangled_nested', entangledWith: [gnetopsida] });
    expect(analysis.integrity.get(gnetopsida).kind).toBe('coherent');
    expect(shape(plan)).toEqual([
      [cycadopsida, ginkgoopsida],
      [pinopsida, gnetopsida]
    ]);
  });

  it('Crassula: la specie non collocabile pende dal pettine della radice', () => {
    const { item, analysis, plan } = analyze('Crassula');
    expect(analysis.unplaced).toHaveLength(1);
    expect(plan.arms).toHaveLength(3);
    expect(plan.arms.at(-1)).toEqual({ childId: analysis.unplaced[0] });
    expect(plan.arms.every((arm) => arm.childId)).toBe(true);
    expect(plan.leafIds).toEqual(item.U);
  });

  it('lamiidi: (Metteniusales, (Garryales, (Icacinales, lamiidi principali))), senza pettini', () => {
    const { item, analysis, plan } = analyze('euasteridi I (lamiidi)');
    const [icacinales, metteniusales, garryales, boraginales, gentianales, vahliales, lamiales, solanales] = item.U;
    for (const id of [icacinales, garryales, lamiales, metteniusales]) {
      expect(analysis.integrity.get(id).kind, id).toBe('coherent');
    }
    expect(analysis.unplaced).toEqual([]);
    expect(shape(plan)).toEqual([
      [
        [
          icacinales,
          [
            [
              [boraginales, gentianales],
              [vahliales, solanales]
            ],
            lamiales
          ]
        ],
        garryales
      ],
      metteniusales
    ]);
    const rakes = [];
    const walk = (junction) => {
      if (junction.arms.length >= 3) rakes.push(junction.id);
      junction.arms.filter((arm) => !arm.childId).forEach(walk);
    };
    walk(plan);
    expect(rakes).toEqual([]);
  });

  it('Crassulaceae: Crassula resta irrisolta, una vera politomia del sintetico', () => {
    const { item, analysis } = analyze('Crassulaceae');
    const [kalanchoe, crassula] = item.U;
    expect(analysis.integrity.get(crassula)).toMatchObject({
      kind: 'entangled_unresolved',
      mrca: 'ott509332',
      entangledWith: [kalanchoe]
    });
    expect(analysis.setAside.size).toBe(0);
  });

  it('Monsteroideae: l’id OTT di Monstereae, che include Spathiphyllum, è messo da parte', () => {
    const { item, analysis, plan } = analyze('Monsteroideae');
    const [spathiphylleae, monstereae] = item.U;
    expect([...analysis.setAside]).toEqual([[monstereae, ['ott61088']]]);
    expect(analysis.integrity.get(monstereae).kind).toBe('coherent');
    expect(analysis.integrity.get(spathiphylleae).kind).toBe('coherent');
    expect(shape(plan)).toEqual([spathiphylleae, monstereae]);
  });

  it('Malvoideae: il nucleo di Hibiscus non contiene più Gossypium hirsutum', () => {
    const { item, analysis } = analyze('Malvoideae');
    for (const id of item.U) expect(analysis.integrity.get(id).kind).toBe('coherent');
    expect(item.units.find((unit) => unit.id === item.U[1]).anchors).toEqual(['mrcaott3190ott17439']);
  });

  it('un figlio che contiene un fratello è annidato, con una o con più ancore', () => {
    // The same synthetic topology: B sits inside A's clade X.
    const index = indexTree(parseNewick('(((b1,a1)n1,a2)X,z)r;'));
    const classify = (anchorsOfA) => {
      const analysis = analyzeUnits(index, [
        { id: 'A', anchors: anchorsOfA },
        { id: 'B', anchors: ['b1'] },
        { id: 'Z', anchors: ['z'] }
      ]);
      return { a: analysis.integrity.get('A'), b: analysis.integrity.get('B'), setAside: analysis.setAside };
    };
    const single = classify(['X']);
    const two = classify(['a1', 'a2']);
    const both = classify(['X', 'a1', 'a2']);
    for (const result of [single, two, both]) {
      expect(result.a).toMatchObject({ kind: 'entangled_nested', entangledWith: ['B'] });
      expect(result.b.kind).toBe('coherent');
    }
    expect(single.a.mrca).toBe('X');
    // With finer anchors the swallowing one is set aside; alone it stays and makes A nested.
    expect(both.setAside.get('A')).toEqual(['X']);
    expect(single.setAside.size).toBe(0);
  });

  it('un’ancora che ingloba un fratello non decide se l’unità ha altre ancore (come Monstereae)', () => {
    // X is A's OTT taxon, which also holds B's s; A's own members m and e form a clade apart from s.
    const index = indexTree(parseNewick('((s,(m,e)me)X,z)r;'));
    const analysis = analyzeUnits(index, [
      { id: 'B', anchors: ['s'] },
      { id: 'A', anchors: ['X', 'm', 'e'] },
      { id: 'Z', anchors: ['z'] }
    ]);
    expect(analysis.setAside.get('A')).toEqual(['X']);
    expect(analysis.effective.get('A')).toEqual(['e', 'm']);
    for (const id of ['A', 'B', 'Z']) expect(analysis.integrity.get(id).kind).toBe('coherent');
    expect(shape(buildSplitTree(analysis, ['B', 'A', 'Z']))).toEqual([['B', 'A'], 'Z']);
  });

  it('un’ancora condivisa rende entrambe le unità irrisolte', () => {
    const index = indexTree(parseNewick('((a,b)ab,(c,d)cd)r;'));
    const analysis = analyzeUnits(index, [
      { id: 'u1', anchors: ['a', 'ab'] },
      { id: 'u2', anchors: ['ab'] },
      { id: 'u3', anchors: ['c'] },
      { id: 'u4', anchors: ['d'] }
    ]);
    expect(analysis.sharedAnchors).toEqual(['ab']);
    expect(analysis.integrity.get('u1')).toMatchObject({ kind: 'entangled_unresolved', sharedAnchor: true });
    expect(analysis.integrity.get('u2')).toMatchObject({ kind: 'entangled_unresolved', sharedAnchor: true });
    expect(analysis.integrity.get('u3').kind).toBe('coherent');
  });

  it('il controllo di appartenenza esclude un figlio che il sintetico colloca fuori dal genitore', () => {
    const index = indexTree(parseNewick('(((a,b)p,c)q,z)r;'));
    const analysis = analyzeUnits(
      index,
      [
        { id: 'u1', anchors: ['a'] },
        { id: 'u2', anchors: ['b'] },
        { id: 'u3', anchors: ['z'] }
      ],
      { parentAnchor: 'p' }
    );
    expect([...analysis.outside]).toEqual(['u3']);
    expect(analysis.unplaced).toEqual(['u3']);
    const plan = buildSplitTree(analysis, ['u1', 'u2', 'u3']);
    expect(shape(plan)).toEqual(['u1', 'u2', 'u3']);
  });

  it('i figli con al più un’unità collocata formano una radice piatta', () => {
    const index = indexTree(parseNewick('(a,b)r;'));
    const analysis = analyzeUnits(index, [
      { id: 'u1', anchors: ['a'] },
      { id: 'u2', anchors: [] },
      { id: 'u3', anchors: [] }
    ]);
    expect(shape(buildSplitTree(analysis, ['u1', 'u2', 'u3']))).toEqual(['u1', 'u2', 'u3']);
  });

  it('i cluster completi sono laminari (proprietà su famiglie casuali)', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let round = 0; round < 60; round++) {
      // Random binary-ish tree over 12 leaves, random units owning random leaves or internal nodes.
      let nodes = Array.from({ length: 12 }, (_, i) => ({ label: `t${i}`, children: [] }));
      let next = 0;
      while (nodes.length > 1) {
        const i = Math.floor(random() * nodes.length);
        const a = nodes.splice(i, 1)[0];
        const j = Math.floor(random() * nodes.length);
        const b = nodes.splice(j, 1)[0];
        const joined = { label: `n${next++}`, children: [a, b] };
        nodes.push(random() < 0.2 ? { label: `k${next++}`, children: [joined] } : joined);
      }
      const index = indexTree(nodes[0]);
      const labels = index.nodes.map((node) => node.label);
      const units = Array.from({ length: 5 }, (_, u) => ({
        id: `u${u}`,
        anchors: labels.filter(() => random() < 0.12)
      })).filter((unit) => unit.anchors.length);
      const analysis = analyzeUnits(index, units);
      expect(() => assertLaminar([...analysis.clusters.values()])).not.toThrow();
      if (analysis.placed.length >= 2) {
        const plan = buildSplitTree(
          analysis,
          units.map((unit) => unit.id)
        );
        expect(plan.leafIds).toHaveLength(units.length);
      }
    }
  });

  it('invariante di restrizione: l’albero globale ristretto coincide con le chiamate per genitore', () => {
    const invariant = fixture('restriction-invariant.json');
    expect(invariant).toHaveLength(5);
    for (const item of invariant) {
      const restricted = restrict(gIndex, item.anchors);
      const perParent = parseNewick(item.perParentNewick);
      expect(canonical(parseNewick(restricted.newick())), item.name).toBe(canonical(perParent));
      expect(toNewick(perParent).length).toBeGreaterThan(0);
    }
  });
});

describe('quali taxa si spostano e quali taxa esterni stanno dentro un clade', () => {
  /** Minimal moves on a newick, candidates as `[id, labels, depth, group]`. */
  const moves = (newick, groups, candidates, options = {}) =>
    minimalMoves(indexTree(parseNewick(newick)), {
      groups,
      candidates: candidates.map(([id, labels, depth, group]) => ({ id, labels, depth, group })),
      ...options
    });

  it('Gimnosperme: si sposta Pinales, accanto alle altre conifere e a Gnetopsida', () => {
    const { item, analysis } = analyze('Gimnosperme');
    const [, , pinopsida, gnetopsida] = item.U;
    const pinales = gIndex.byLabel.get('ott4736806');
    const effective = (id) => analysis.effective.get(id);
    const inPinales = effective(pinopsida).filter((label) => {
      const node = gIndex.byLabel.get(label);
      return node === pinales || gIndex.isAncestor(pinales, node);
    });
    const others = effective(pinopsida).filter((label) => !inPinales.includes(label));
    const found = minimalMoves(gIndex, {
      groups: [effective(pinopsida), effective(gnetopsida)],
      candidates: [
        { id: 'Pinales', labels: inPinales, depth: 1, group: 0 },
        { id: 'altre conifere', labels: others, depth: 1, group: 0 },
        { id: 'Gnetopsida', labels: effective(gnetopsida), depth: 0, group: 1 }
      ]
    });
    expect(found).toEqual({ size: 1, sets: [['Pinales']], scattered: [] });
    // Its sister group: the other conifers and the gnetophytes.
    const context = [...effective(pinopsida), ...effective(gnetopsida)];
    expect(sisterPlacement(gIndex, context, inPinales).labels).toEqual(
      [...others, ...effective(gnetopsida)].sort(compareCodeUnits)
    );
  });

  it('un membro che si raggruppa con il fratello (Dilleniales con Gunnerales)', () => {
    const newick = '((g,d)gd,(p1,p2)pp)r;';
    const found = moves(
      newick,
      [['g'], ['d', 'p1', 'p2']],
      [
        ['Gunnerales', ['g'], 0, 0],
        ['Pentapetalae', ['d', 'p1', 'p2'], 0, 1],
        ['Dilleniales', ['d'], 1, 1],
        ['superrosidi', ['p1'], 1, 1],
        ['superasteridi', ['p2'], 1, 1]
      ]
    );
    // Removing a whole arm is no move: the arm would be empty.
    expect(found).toEqual({ size: 1, sets: [['Dilleniales']], scattered: [] });
    // Beside a sister group (M4: not taxa it is mixed with).
    expect(sisterPlacement(indexTree(parseNewick(newick)), ['g', 'd', 'p1', 'p2'], ['d'])).toEqual({
      labels: ['g'],
      mixed: false
    });
  });

  it('un membro che resta fuori dal fratello e dal resto (Vitales accanto a Saxifragales e alle rosidi)', () => {
    const newick = '(v,(s,(r1,r2,r3,r4)rr)srr)r;';
    const rosids = ['r1', 'r2', 'r3', 'r4'];
    const found = moves(
      newick,
      [['s'], ['v', ...rosids]],
      [
        ['Vitales', ['v'], 1, 1],
        ['eurosidi', rosids, 1, 1]
      ]
    );
    // The eurosids would leave Vitales apart too, but they are four fifths of the rosids: the group, not a taxon of it.
    expect(found).toEqual({ size: 1, sets: [['Vitales']], scattered: [] });
    expect(sisterPlacement(indexTree(parseNewick(newick)), ['s', 'v', ...rosids], ['v']).labels).toEqual([
      ...rosids,
      's'
    ]);
  });

  it('due membri lungo il percorso (Santalales e Caryophyllales); al più due terzi di un braccio si spostano', () => {
    const newick = '((((sr1,sr2)SR,san)x1,car)x2,(a1,a2)AS)r;';
    const candidates = [
      ['Santalales', ['san'], 1, 1],
      ['#0285', ['car', 'a1', 'a2'], 1, 1],
      ['Caryophyllales', ['car'], 2, 1],
      ['asteridi', ['a1', 'a2'], 2, 1]
    ];
    const groups = [
      ['sr1', 'sr2'],
      ['san', 'car', 'a1', 'a2']
    ];
    // #0285 alone would leave the superrosids and Berberidopsidales apart, but it is three quarters of the superasterids:
    // the group itself, not a taxon of it.
    expect(moves(newick, groups, candidates)).toEqual({
      size: 2,
      sets: [['Santalales', 'Caryophyllales']],
      scattered: []
    });
    expect(moves(newick, groups, candidates, { maxSize: 1 })).toBeNull();
    // Caryophyllales sits beside the superrosids and Santalales.
    expect(sisterPlacement(indexTree(parseNewick(newick)), groups.flat(), ['car']).labels).toEqual([
      'san',
      'sr1',
      'sr2'
    ]);
  });

  it('ogni insieme minimo resta agli atti; il sintetico che tiene insieme un taxon decide, e lo si dice', () => {
    // The nitrogen-fixing clade: (Fabales, (Rosales, (Cucurbitales, Fagales))) against the synth's ((Rosales,
    // Cucurbitales), (Fabales, Fagales)). Moving the poster's group of Cucurbitales and Fagales would explain it too,
    // but the synth splits that group: Fagales moves, by a named rule.
    const fagales = moves(
      '(((r1,r2,r3)R,cu)rc,(f,fg)ff)root;',
      [['f'], ['r1', 'r2', 'r3', 'cu', 'fg']],
      [
        ['Rosales', ['r1', 'r2', 'r3'], 1, 1],
        ['#0230', ['cu', 'fg'], 1, 1],
        ['Cucurbitales', ['cu'], 2, 1],
        ['Fagales', ['fg'], 2, 1]
      ]
    );
    expect(fagales).toEqual({ size: 1, sets: [['#0230'], ['Fagales']], scattered: ['#0230'] });
    expect(chooseMoves(fagales)).toEqual({ chosen: ['Fagales'], rule: 'kept_together' });
  });

  it('due spostamenti alla pari non decidono, a meno che uno dei taxa si sposti già altrove', () => {
    // Three taxa, (A, (B, C)) against ((A, B), C): B or C may move. A tie: both on record, none blamed.
    const tie = moves(
      '((a,b)ab,c)r;',
      [['a'], ['b', 'c']],
      [
        ['B', ['b'], 1, 1],
        ['C', ['c'], 1, 1]
      ]
    );
    expect(tie).toEqual({ size: 1, sets: [['B'], ['C']], scattered: [] });
    expect(chooseMoves(tie)).toEqual({ chosen: null, rule: null });
    expect(chooseMoves(tie, new Set(['A']))).toEqual({ chosen: null, rule: null });
    // C already moves at a fork above (Fagales at the nitrogen-fixing clade, for #0202): one move explains both.
    expect(chooseMoves(tie, new Set(['C']))).toEqual({ chosen: ['C'], rule: 'moves_elsewhere' });
    expect(chooseMoves(tie, new Set(['B', 'C']))).toEqual({ chosen: null, rule: null });
    // A single set needs no rule.
    expect(chooseMoves({ size: 1, sets: [['B']], scattered: ['B'] })).toEqual({ chosen: ['B'], rule: null });
    expect(chooseMoves({ size: null, sets: [], scattered: [] })).toEqual({ chosen: null, rule: null });
  });

  it('il numero di ancore non sceglie fra taxa di taglia vicina: decide solo oltre i due terzi di un braccio', () => {
    // #0078: (Liliales, (Asparagales, commelinids)) against ((Asparagales, Liliales), commelinids). Asparagales has
    // 23 of the arm's 44 anchors, the commelinids 21: both may move, alike.
    const asparagales = Array.from({ length: 23 }, (_, index) => `as${index}`);
    const commelinids = Array.from({ length: 21 }, (_, index) => `co${index}`);
    const found = moves(
      `(((${asparagales.join(',')})AS,l)x,(${commelinids.join(',')})CO)r;`,
      [['l'], [...asparagales, ...commelinids]],
      [
        ['Asparagales', asparagales, 1, 1],
        ['commelinidi', commelinids, 1, 1]
      ]
    );
    expect(found).toEqual({ size: 1, sets: [['Asparagales'], ['commelinidi']], scattered: [] });
    // Three anchors against one: more than two thirds of the arm would move, which is the arm, not a taxon of it.
    const lopsided = moves(
      '(((a1,a2,a3)A,l)x,c)r;',
      [['l'], ['a1', 'a2', 'a3', 'c']],
      [
        ['A', ['a1', 'a2', 'a3'], 1, 1],
        ['C', ['c'], 1, 1]
      ]
    );
    expect(lopsided).toEqual({ size: 1, sets: [['C']], scattered: [] });
  });

  it('un clade che il sintetico mescola con taxa esterni: si sposta il clade COM, che il sintetico non tiene insieme', () => {
    // #0177 = (COM, nitrogen-fixing clade); the synth puts Sapindales and Malvales (from outside) among the COM orders.
    const newick = '((((o,(s,m)osm)x1,(mp,ce)mc)x2,pi)x3,(n1,n2,n3,n4)N)r;';
    const found = minimalMoves(indexTree(parseNewick(newick)), {
      groups: [['o', 'mp', 'ce', 'n1', 'n2', 'n3', 'n4']],
      foreign: ['s', 'm', 'pi'],
      candidates: [
        { id: 'clade COM', labels: ['o', 'mp', 'ce'], depth: 0, group: 0 },
        { id: 'clade azotofissatore', labels: ['n1', 'n2', 'n3', 'n4'], depth: 0, group: 0 },
        { id: 'Sapindales', labels: ['s'], depth: 0, group: null },
        { id: 'Malvales', labels: ['m'], depth: 0, group: null },
        { id: 'Picramniales', labels: ['pi'], depth: 0, group: null }
      ]
    });
    expect(found).toEqual({ size: 1, sets: [['clade COM']], scattered: ['clade COM'] });
    // Not a clade of the synth: it is mixed with Sapindales and Malvales, inside its own MRCA, so the sentence says
    // Open Tree mixes its members with them, not that it sits beside them (M4).
    const context = ['o', 'mp', 'ce', 'n1', 'n2', 'n3', 'n4', 's', 'm', 'pi'];
    expect(sisterPlacement(indexTree(parseNewick(newick)), context, ['o', 'mp', 'ce'])).toEqual({
      labels: ['m', 's'],
      mixed: true
    });
  });

  it('un taxon esterno al contesto che il sintetico mette dentro il clade lo contraddice', () => {
    // C and N form a clade within their context (with Z), but the synth puts M, from outside it, beside C.
    const units = [
      { id: 'C', anchors: ['c1'] },
      { id: 'N', anchors: ['n1'] },
      { id: 'Z', anchors: ['z'] }
    ];
    const owners = { c1: ['C'], n1: ['N'], z: ['Z'], m1: ['M'], W: ['M'] };
    const test = (newick, labels) => {
      const index = indexTree(parseNewick(newick));
      const analysis = analyzeUnits(index, units);
      return outsideAnchors(
        index,
        analysis,
        ['C', 'N'],
        labels,
        (label) => owners[label] ?? [],
        (id) => id === 'M'
      );
    };
    expect(test('(((c1,m1)cm,n1)cmn,z)r;', ['c1', 'm1', 'n1', 'z'])).toEqual({
      mrca: 'cmn',
      labels: ['m1'],
      loose: []
    });
    // In a polytomy of the MRCA, M only leaves the clade unresolved.
    expect(test('((c1,n1,m1)p,z)r;', ['c1', 'm1', 'n1', 'z'])).toEqual({ mrca: 'p', labels: [], loose: ['m1'] });
    // An anchor of M that holds the clade's own is a wider circumscription, not a placement inside it.
    expect(test('((c1,(n1)W)cw,z)r;', ['W', 'c1', 'n1', 'z'])).toEqual({ mrca: 'cw', labels: [], loose: [] });
  });
});
