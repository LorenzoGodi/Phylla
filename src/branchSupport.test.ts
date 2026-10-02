import { describe, expect, it } from 'vitest';
import { BRANCH_SUPPORT, junctionsOf, shapeOf, strokeOf, type Junction, type JunctionStatus } from './branchSupport';

const junctions = Object.values(BRANCH_SUPPORT.parents).flatMap((plan) => junctionsOf(plan.root));

/** What these tests read of the generator's audit (data/opentree/branch-support.audit.json): each conflict's moves. */
interface AuditJunction {
  id: string;
  arms: Array<AuditJunction | { childId: string }>;
  moves?: Array<{ kind: 'nesting' | 'mixing'; chosen: string[] | null }>;
}
// Through import.meta.glob, so that the type checker does not read the whole audit.
const [AUDIT] = Object.values(
  import.meta.glob<{ parents: Record<string, { root: AuditJunction }> }>('../data/opentree/branch-support.audit.json', {
    eager: true,
    import: 'default'
  })
);

describe('tratto delle giunzioni verificate', () => {
  it('deriva di nuovo il tratto e la forma di ogni giunzione del file', () => {
    expect(junctions).toHaveLength(BRANCH_SUPPORT.counts.junctions.total);
    for (const junction of junctions) {
      expect(strokeOf(junction.status, junction.evidence, junction.reasons), junction.id).toBe(junction.stroke);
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
    const cases: Array<[JunctionStatus, Junction['evidence'], 'solid' | 'dashed']> = [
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
    // Arms Open Tree mixes beyond a few taxa that move: the split is uncertain whatever the evidence.
    expect(strokeOf('supported', evidence(10, 0), ['members_nested', 'arms_mixed'])).toBe('dashed');
    expect(strokeOf('given', undefined, ['members_nested'])).toBe('solid');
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

  it('ogni figlio annidato si spiega con i taxa che si spostano, o la biforcazione è incerta', () => {
    const leaves = (junction: Junction): string[] =>
      junction.arms.flatMap((arm) => ('childId' in arm ? [arm.childId] : leaves(arm)));
    // The runtime file merges the taxa that move for the nesting and those that move for taxa from outside mixed into
    // the grouping; the audit tells them apart (`moves[].kind`).
    const nestingOf = (parentId: string, junctionId: string) =>
      junctionsOf(AUDIT.parents[parentId].root)
        .find((junction) => junction.id === junctionId)
        ?.moves?.find((moves) => moves.kind === 'nesting');
    let nested = 0;
    for (const [parentId, plan] of Object.entries(BRANCH_SUPPORT.parents)) {
      for (const junction of junctionsOf(plan.root)) {
        const nesting = nestingOf(parentId, junction.id);
        expect(Boolean(nesting), `${parentId}/${junction.id}`).toBe(junction.nestedMembers.length > 0);
        if (!nesting) continue;
        nested += 1;
        // Never both: the nesting's own moves explain it, or nothing does and the fork is dashed.
        const mixedArms = junction.reasons.includes('arms_mixed');
        expect(Boolean(nesting.chosen), junction.id).toBe(!mixedArms);
        if (mixedArms) expect(junction.stroke, junction.id).toBe('dashed');
        // Those it blames are taxa that move below the arms.
        const below = (junction.moved ?? []).filter((entry) => entry.member && leaves(junction).includes(entry.member));
        for (const taxon of nesting.chosen ?? [])
          expect(
            below.map((entry) => entry.taxon),
            junction.id
          ).toContain(taxon);
      }
    }
    expect(nested).toBeGreaterThan(10);
    // superrosidi: Open Tree keeps Vitales outside Saxifragales and the other rosids.
    expect(BRANCH_SUPPORT.parents['legacy-0158'].root.moved).toEqual([
      { taxon: 'legacy-0169', member: 'legacy-0168', synthSister: ['legacy-0159', 'legacy-0175', 'legacy-0246'] }
    ]);
    // The fabids and the malvids: no three taxa explain how Open Tree mixes them.
    expect(BRANCH_SUPPORT.parents['legacy-0174'].root).toMatchObject({
      reasons: ['members_nested', 'arms_mixed'],
      stroke: 'dashed'
    });
    expect(BRANCH_SUPPORT.parents['legacy-0174'].root.moved).toBeUndefined();
  });

  it('uno snodo interno con taxa esterni al genitore è contraddetto, e li nomina, se nessun taxon che si sposta li spiega', () => {
    const inner = junctions.filter((junction) => junction.id !== 'root');
    for (const junction of inner)
      expect(Boolean(junction.mixedWith?.length), junction.id).toBe(junction.status === 'contradicted');
    // lamiidi: Open Tree puts Aquifoliales, a campanulid, beside Garryales; Aquifoliales moves there, from outside, as
    // at the fork of the euasterids, and the grouping keeps the status of its studies (one for, one against: dashed).
    expect(inner.filter((junction) => junction.mixedWith)).toEqual([]);
    expect(inner.find((junction) => junction.id === 'j80185ba4')).toMatchObject({
      status: 'contested',
      stroke: 'dashed',
      moved: [{ taxon: 'legacy-0350', synthSister: ['legacy-0317'] }]
    });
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

  it('un taxon che si sposta ha il ramo tratteggiato, non la biforcazione', () => {
    const placements = BRANCH_SUPPORT.uncertainPlacements;
    // Every taxon that moves, and only them, have an uncertain placement there.
    const expected = new Map<string, string[]>();
    for (const [parentId, plan] of Object.entries(BRANCH_SUPPORT.parents))
      for (const junction of junctionsOf(plan.root))
        for (const { taxon, member } of junction.moved ?? [])
          expected.set(taxon, [...(expected.get(taxon) ?? []), `${parentId}/${junction.id}/${member ?? '-'}`]);
    expect(
      Object.fromEntries(
        Object.entries(placements).map(([id, list]) => [
          id,
          list.map((item) => `${item.parentId}/${item.junctionRef}/${item.member ?? '-'}`)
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
    // The arms that are dashed instead, beside their sister group in the synthetic tree: Metteniusales (beside the
    // core campanulids), Aquifoliales (beside Garryales), Pinales (beside the other conifers and Gnetopsida),
    // Dilleniales (beside Gunnerales).
    expect(placements['legacy-0316']).toEqual([
      {
        parentId: 'legacy-0313',
        junctionRef: 'root',
        member: 'legacy-0314',
        synthSister: ['legacy-0352', 'legacy-0358', 'legacy-0359', 'legacy-0360', 'legacy-0365', 'legacy-0366']
      }
    ]);
    expect(placements['legacy-0350']).toEqual([
      { parentId: 'legacy-0313', junctionRef: 'root', member: 'legacy-0349', synthSister: ['legacy-0317'] },
      { parentId: 'legacy-0314', junctionRef: 'j80185ba4', synthSister: ['legacy-0317'] }
    ]);
    expect(placements['legacy-0016']).toEqual([
      {
        parentId: 'legacy-0007',
        junctionRef: 'ja5be5cd7',
        member: 'legacy-0015',
        synthSister: ['legacy-0020', 'legacy-0023', 'legacy-0031']
      }
    ]);
    expect(placements['legacy-0157']).toEqual([
      { parentId: 'legacy-0154', junctionRef: 'root', member: 'legacy-0156', synthSister: ['legacy-0155'] }
    ]);
    // Garryales, Picramniales and Zygophyllales do not move: Open Tree does not blame bystanders. Nor do the
    // commelinids or Asparagales, which would explain the monocot fork #0078 alike (a tie: that fork is dashed).
    for (const id of ['legacy-0317', 'legacy-0256', 'legacy-0176', 'legacy-0112', 'legacy-0081'])
      expect(placements[id], id).toBeUndefined();
    expect(BRANCH_SUPPORT.parents['legacy-0078'].root).toMatchObject({ reasons: ['members_nested', 'arms_mixed'] });
    expect(Object.keys(placements)).toHaveLength(14);
  });
});
