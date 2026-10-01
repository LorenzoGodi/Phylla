import { describe, expect, it } from 'vitest';
import { BRANCH_SUPPORT, junctionsOf, shapeOf, strokeOf } from './branchSupport';

const junctions = Object.values(BRANCH_SUPPORT.parents).flatMap((plan) => junctionsOf(plan.root));

describe('tratto delle giunzioni verificate', () => {
  it('deriva di nuovo il tratto e la forma di ogni giunzione del file', () => {
    expect(junctions).toHaveLength(BRANCH_SUPPORT.counts.junctions.total);
    for (const junction of junctions) {
      expect(strokeOf(junction.status, junction.evidence), junction.id).toBe(junction.stroke);
      expect(shapeOf(junction.arms.length), junction.id).toBe(junction.shape);
    }
  });

  it('segue la regola a maggioranza del generatore (scripts/lib/policy.mjs)', () => {
    const evidence = (supporting: number, contesting: number, unsampledUnits: string[] = []) => ({
      // A study counted twice is still one study.
      supportingStudies: Array.from({ length: supporting }, (_, index) => `s${index}`).flatMap((id) => [id, id]),
      contestingStudies: Array.from({ length: contesting }, (_, index) => `c${index}`),
      unsampledUnits
    });
    const cases: Array<[...Parameters<typeof strokeOf>, 'solid' | 'dashed']> = [
      ['given', undefined, 'solid'],
      ['supported', evidence(3, 0), 'solid'],
      // Contested: solid only with more supporting studies, all sampling every child.
      ['contested', evidence(8, 1), 'solid'],
      ['contested', evidence(2, 2), 'dashed'],
      ['contested', evidence(1, 4), 'dashed'],
      ['contested', evidence(3, 1, ['u']), 'dashed'],
      ['contested', undefined, 'dashed'],
      ['contradicted', evidence(0, 4), 'dashed'],
      ['taxonomy_only', evidence(0, 0), 'dashed'],
      ['no_direct_support', evidence(0, 0), 'dashed'],
      ['unresolved_in_synth', undefined, 'dashed'],
      ['untestable', undefined, 'dashed']
    ];
    for (const [status, studies, stroke] of cases) {
      expect(strokeOf(status, studies), `${status} ${JSON.stringify(studies)}`).toBe(stroke);
    }
    expect([2, 3, 7].map(shapeOf)).toEqual(['fork', 'rake', 'rake']);
  });

  it('uno studio con risultati in entrambi i sensi non conta da nessuna parte', () => {
    // Zuntini et al. 2024 on six groupings, Cai et al. 2024 on one (scripts/lib/stages.mjs, evidenceOf); four of them
    // are rejected groupings, which keep their studies where they dissolved.
    const mixed = [
      ...junctions.filter((junction) => junction.evidence?.mixedStudies?.length),
      ...junctions.flatMap((junction) => junction.dissolved ?? []).map(({ id, ...evidence }) => ({ id, evidence }))
    ].filter(({ evidence }) => evidence?.mixedStudies?.length);
    expect(mixed).toHaveLength(7);
    for (const { id, evidence } of mixed) {
      for (const study of evidence?.mixedStudies ?? []) {
        expect(evidence?.supportingStudies, id).not.toContain(study);
        expect(evidence?.contestingStudies, id).not.toContain(study);
        expect(BRANCH_SUPPORT.studies[study], id).toBeDefined();
      }
    }
  });

  it('ogni figlio annidato dice quali taxa lo legano ai fratelli', () => {
    const nested = junctions.filter((junction) => junction.nestedMembers.length);
    for (const junction of nested) {
      expect(
        junction.nestedVia?.map((via) => via.member),
        junction.id
      ).toEqual(junction.nestedMembers);
      for (const via of junction.nestedVia ?? []) expect(via.siblings.length, junction.id).toBeGreaterThan(0);
    }
    // superrosidi: Open Tree keeps Vitales outside Saxifragales and the other rosids.
    const superrosids = BRANCH_SUPPORT.parents['legacy-0158'].root;
    expect(superrosids.nestedVia).toEqual([
      { member: 'legacy-0168', siblings: ['legacy-0159'], with: [], outside: ['legacy-0169'] }
    ]);
  });

  it('uno snodo interno con taxa esterni al genitore è contraddetto, e li nomina', () => {
    const inner = junctions.filter((junction) => junction.id !== 'root');
    for (const junction of inner)
      expect(Boolean(junction.mixedWith?.length), junction.id).toBe(junction.status === 'contradicted');
    // lamiidi: Open Tree puts Aquifoliales, a campanulid, beside Garryales.
    expect(inner.filter((junction) => junction.mixedWith)).toEqual([
      expect.objectContaining({ id: 'j80185ba4', status: 'contradicted', stroke: 'dashed', mixedWith: ['legacy-0350'] })
    ]);
    // The root of an anonymous clade has them in `clades`.
    for (const { root } of Object.values(BRANCH_SUPPORT.parents)) expect(root.mixedWith).toBeUndefined();
  });

  it('un raggruppamento che gli studi respingono si scioglie nel pettine dello snodo sopra', () => {
    const rejected = (status: string, supporting: number, contesting: number) =>
      status === 'contested' && (supporting === 0 || contesting >= 2 * supporting);
    // No rejected grouping is drawn: contested with no supporting study, or contested twice as often as supported.
    for (const junction of junctions.filter((item) => item.id !== 'root')) {
      const { supportingStudies = [], contestingStudies = [] } = junction.evidence ?? {};
      expect(rejected(junction.status, supportingStudies.length, contestingStudies.length), junction.id).toBe(false);
    }
    // The junction that received a rejected grouping's arms names it and claims no order among them.
    const absorbing = Object.entries(BRANCH_SUPPORT.parents).flatMap(([parentId, plan]) =>
      junctionsOf(plan.root)
        .filter((junction) => junction.dissolved)
        .map((junction) => ({ parentId, junction }))
    );
    for (const { parentId, junction } of absorbing) {
      expect(junction.shape, `${parentId}/${junction.id}`).toBe('rake');
      for (const entry of junction.dissolved ?? []) {
        expect(rejected('contested', entry.supportingStudies.length, entry.contestingStudies.length), entry.id).toBe(
          true
        );
        for (const study of [...entry.supportingStudies, ...entry.contestingStudies, ...(entry.mixedStudies ?? [])])
          expect(BRANCH_SUPPORT.studies[study], entry.id).toBeDefined();
      }
    }
    const name = (id: string) => BRANCH_SUPPORT.parents[id]?.parentName ?? id;
    expect(
      absorbing.map(({ parentId, junction }) => [name(parentId), junction.dissolved?.map((entry) => entry.arms.length)])
    ).toEqual([
      // Ceratophyllales with Chloranthales, the magnoliids and the monocots (0 studies against 6), and the monocots
      // with Chloranthales and the magnoliids (1 against 7).
      ['mesangiosperme', [2, 2]],
      // The superrosids with the superasterids (1 against 5).
      ['Pentapetalae', [2]],
      // Laburnum with Dalbergieae (1 against 3).
      ['Faboideae', [2]],
      // The core lamiid orders: Boraginales, Gentianales, Vahliales and Solanales, and either pair.
      ['euasteridi I (lamiidi)', [2, 2, 2]],
      // The core campanulids, each one more order (1 against 4).
      ['legacy-0357', [2, 2, 2]]
    ]);
    expect(BRANCH_SUPPORT.counts.junctions).toMatchObject({ rakes: 7, dissolved: 10 });
  });

  it('un pettine può essere tratteggiato: le campanulidi principali, che Open Tree contraddice', () => {
    const dashed = Object.entries(BRANCH_SUPPORT.parents).flatMap(([parentId, plan]) =>
      junctionsOf(plan.root)
        .filter((junction) => junction.shape === 'rake' && junction.stroke === 'dashed')
        .map((junction) => `${parentId}/${junction.id}`)
    );
    expect(dashed).toEqual(['legacy-0357/root']);
    expect(BRANCH_SUPPORT.parents['legacy-0357'].root.arms).toHaveLength(5);
  });

  it('un annidamento tratteggia il ramo del taxon che attraversa, non la biforcazione', () => {
    const placements = BRANCH_SUPPORT.uncertainPlacements;
    // Every nested member's crossing taxa, and only them, have an uncertain placement there.
    const expected = new Map<string, string[]>();
    for (const [parentId, plan] of Object.entries(BRANCH_SUPPORT.parents))
      for (const junction of junctionsOf(plan.root))
        for (const via of junction.nestedVia ?? [])
          for (const [kind, ids] of [
            ['with', via.with],
            ['outside', via.outside]
          ] as const)
            for (const id of ids)
              expected.set(id, [...(expected.get(id) ?? []), `${parentId}/${junction.id}/${via.member}/${kind}`]);
    expect(
      Object.fromEntries(
        Object.entries(placements).map(([id, list]) => [
          id,
          list.map((item) => `${item.parentId}/${item.junctionRef}/${item.member}/${item.kind}`)
        ])
      )
    ).toEqual(Object.fromEntries([...expected].sort(([a], [b]) => (a < b ? -1 : 1))));
    // The forks keep the stroke their evidence gives: euasterids (10 studies, none against), (Pinopsida, Gnetopsida),
    // the core eudicots (Gunneridae) and the superrosids.
    expect(BRANCH_SUPPORT.parents['legacy-0313'].root).toMatchObject({ status: 'supported', stroke: 'solid' });
    const gnepine = BRANCH_SUPPORT.parents['legacy-0007'].root.arms.find(
      (arm) => 'id' in arm && arm.id === 'ja5be5cd7'
    );
    expect(gnepine).toMatchObject({ nestedMembers: ['legacy-0015'], stroke: 'solid' });
    expect(BRANCH_SUPPORT.parents['legacy-0154'].root).toMatchObject({
      nestedMembers: ['legacy-0156'],
      stroke: 'solid'
    });
    expect(BRANCH_SUPPORT.parents['legacy-0158'].root).toMatchObject({
      nestedMembers: ['legacy-0168'],
      stroke: 'solid'
    });
    // The arms that are dashed instead: Metteniusales (with the campanulids), Pinales (outside Gnetopsida and the
    // other conifers), Dilleniales (with Gunnerales), Vitales (outside Saxifragales and the other rosids).
    expect(placements['legacy-0316']).toEqual([
      { parentId: 'legacy-0313', junctionRef: 'root', kind: 'with', member: 'legacy-0314', siblings: ['legacy-0349'] }
    ]);
    expect(placements['legacy-0016']).toEqual([
      {
        parentId: 'legacy-0007',
        junctionRef: 'ja5be5cd7',
        kind: 'outside',
        member: 'legacy-0015',
        siblings: ['legacy-0031']
      }
    ]);
    expect(placements['legacy-0157']).toEqual([
      { parentId: 'legacy-0154', junctionRef: 'root', kind: 'with', member: 'legacy-0156', siblings: ['legacy-0155'] }
    ]);
    expect(placements['legacy-0169']).toEqual([
      {
        parentId: 'legacy-0158',
        junctionRef: 'root',
        kind: 'outside',
        member: 'legacy-0168',
        siblings: ['legacy-0159']
      }
    ]);
    expect(Object.keys(placements)).toHaveLength(21);
  });
});
