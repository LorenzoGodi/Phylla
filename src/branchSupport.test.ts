import { describe, expect, it } from 'vitest';
import { BRANCH_SUPPORT, junctionsOf, shapeOf, strokeOf } from './branchSupport';

const junctions = Object.values(BRANCH_SUPPORT.parents).flatMap((plan) => junctionsOf(plan.root));

describe('tratto delle giunzioni verificate', () => {
  it('deriva di nuovo il tratto e la forma di ogni giunzione del file', () => {
    expect(junctions).toHaveLength(BRANCH_SUPPORT.counts.junctions.total);
    for (const junction of junctions) {
      expect(strokeOf(junction.status, junction.nestedMembers, junction.evidence), junction.id).toBe(junction.stroke);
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
      ['given', [], undefined, 'solid'],
      // A child nested in a sibling dashes any grouping, the parent's own too.
      ['given', ['a'], undefined, 'dashed'],
      ['supported', ['a'], evidence(3, 0), 'dashed'],
      ['supported', [], evidence(3, 0), 'solid'],
      // Contested: solid only with more supporting studies, all sampling every child.
      ['contested', [], evidence(8, 1), 'solid'],
      ['contested', [], evidence(2, 2), 'dashed'],
      ['contested', [], evidence(1, 4), 'dashed'],
      ['contested', [], evidence(3, 1, ['u']), 'dashed'],
      ['contested', [], undefined, 'dashed'],
      ['contradicted', [], evidence(0, 4), 'dashed'],
      ['taxonomy_only', [], evidence(0, 0), 'dashed'],
      ['no_direct_support', [], evidence(0, 0), 'dashed'],
      ['unresolved_in_synth', [], undefined, 'dashed'],
      ['untestable', [], undefined, 'dashed']
    ];
    for (const [status, nested, studies, stroke] of cases) {
      expect(strokeOf(status, nested, studies), `${status} ${JSON.stringify([nested, studies])}`).toBe(stroke);
    }
    expect([2, 3, 7].map(shapeOf)).toEqual(['fork', 'rake', 'rake']);
  });

  it('uno studio con risultati in entrambi i sensi non conta da nessuna parte', () => {
    const mixed = junctions.filter((junction) => junction.evidence?.mixedStudies?.length);
    // Zuntini et al. 2024 on six groupings, Cai et al. 2024 on one (scripts/lib/stages.mjs, evidenceOf).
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

  it('non ha pettini tratteggiati, che la tela non sa ancora disegnare', () => {
    // Each arm fits its dashes to its own length (branchDasharray), so the arms of a
    // rake, which run along one shared bar, would overlay their dashes out of phase.
    // A regeneration that dashes a rake needs a dash pattern shared by the bar first.
    expect(junctions.filter((junction) => junction.shape === 'rake' && junction.stroke === 'dashed')).toEqual([]);
  });
});
