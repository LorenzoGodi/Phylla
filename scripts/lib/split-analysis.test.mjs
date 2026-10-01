// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { indexTree, parseNewick, toNewick } from './newick.mjs';
import {
  analyzeUnits,
  assertLaminar,
  buildSplitTree,
  crossingAnchors,
  junctionId,
  outsideAnchors,
  restrict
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

describe('quali membri attraversano e quali taxa esterni stanno dentro un clade', () => {
  const analyzed = (newick, units) => analyzeUnits(indexTree(parseNewick(newick)), units);

  it('Gimnosperme: Pinales sta fuori da Gnetopsida e dalle altre conifere', () => {
    const { item, analysis } = analyze('Gimnosperme');
    const [, , pinopsida, gnetopsida] = item.U;
    const crossing = crossingAnchors(analysis, pinopsida);
    expect(crossing.siblings).toEqual([gnetopsida]);
    expect(crossing.with).toEqual([]);
    // Pinales and the taxa below it, which the synth puts beside (Gnetales, cupressophytes).
    expect(crossing.outside).toContain('ott4736806');
    const pinales = gIndex.byLabel.get('ott4736806');
    for (const label of crossing.outside) {
      const node = gIndex.byLabel.get(label);
      expect(node === pinales || gIndex.isAncestor(pinales, node), label).toBe(true);
    }
  });

  it('un membro che si raggruppa con il fratello (Dilleniales con Gunnerales)', () => {
    const analysis = analyzed('((g,d)gd,(p1,p2)pp)r;', [
      { id: 'Gunnerales', anchors: ['g'] },
      { id: 'Pentapetalae', anchors: ['d', 'p1', 'p2'] }
    ]);
    expect(analysis.integrity.get('Pentapetalae').kind).toBe('entangled_nested');
    expect(crossingAnchors(analysis, 'Pentapetalae')).toEqual({ siblings: ['Gunnerales'], with: ['d'], outside: [] });
  });

  it('un membro che resta fuori dal fratello e dal resto (Vitales accanto a Saxifragales e alle rosidi)', () => {
    const analysis = analyzed('(v,(s,(r1,r2)rr)srr)r;', [
      { id: 'Saxifragales', anchors: ['s'] },
      { id: 'rosidi', anchors: ['v', 'r1', 'r2'] }
    ]);
    expect(crossingAnchors(analysis, 'rosidi')).toEqual({ siblings: ['Saxifragales'], with: [], outside: ['v'] });
  });

  it('più membri lungo il percorso (Santalales e Caryophyllales con le superrosidi)', () => {
    const analysis = analyzed('((((sr1,sr2)SR,san)x1,car)x2,(a1,a2)AS)r;', [
      { id: 'superrosidi', anchors: ['sr1', 'sr2'] },
      { id: 'superasteridi', anchors: ['san', 'car', 'a1', 'a2'] }
    ]);
    expect(crossingAnchors(analysis, 'superasteridi')).toEqual({
      siblings: ['superrosidi'],
      with: ['car', 'san'],
      outside: []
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
