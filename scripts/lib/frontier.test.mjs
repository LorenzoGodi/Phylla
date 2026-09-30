// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { buildLocalTree } from './local-tree.mjs';
import { indexTree, parseNewick } from './newick.mjs';
import { analyzeUnits, frontierVerdicts } from './split-analysis.mjs';
import { disableNetwork, fixture, repoJson } from './test-support.mjs';

beforeAll(disableNetwork);

const cases = fixture('split-cases.json');
const gIndex = indexTree(parseNewick(cases.globalNewick));
const tree = buildLocalTree(repoJson('src/data/seed.json'));
const idOf = (name) => [...tree.nodeById.values()].find((node) => node.canonicalName === name).id;

const verdictsOf = (name) => {
  const context = cases.contexts[name];
  const analysis = analyzeUnits(gIndex, context.units, { parentAnchor: context.parentAnchor });
  return { context, analysis, verdicts: frontierVerdicts(analysis, context.locals) };
};

describe('verdetti dei cladi anonimi (frontiera)', () => {
  it('la frontiera discende solo attraverso i nodi anonimi, in ordine locale', () => {
    const monocots = idOf('monocotiledoni');
    expect(tree.frontier(monocots)).toEqual(cases.contexts.monocotiledoni.FQ);
    expect(tree.ctx('legacy-0080')).toBe(monocots);
    expect(tree.frontier('legacy-0080').every((id) => tree.nodeById.get(id).kind !== 'branch')).toBe(true);
  });

  it('monocotiledoni: #0080 è contraddetto, il sintetico unisce invece Liliales e Asparagales', () => {
    const { verdicts } = verdictsOf('monocotiledoni');
    const verdict = verdicts.get('legacy-0080');
    expect(verdict.kind).toBe('contradicted');
    expect(verdict.alternatives.map((alternative) => alternative.units)).toEqual([
      [idOf('Liliales'), idOf('Asparagales')]
    ]);
    expect(verdicts.get('legacy-0075').kind).toBe('cluster');
  });

  it('campanulidi: #0357 contraddetto (Asterales al suo interno), #0351 è un cluster del sintetico', () => {
    const { verdicts } = verdictsOf('euasteridi II (campanulidi)');
    const v357 = verdicts.get('legacy-0357');
    expect(v357.kind).toBe('contradicted');
    expect(v357.alternatives).toHaveLength(1);
    expect(v357.alternatives[0].units).toContain(idOf('Asterales'));
    expect(v357.alternatives[0].units).not.toContain(idOf('Bruniales'));
    expect(verdicts.get('legacy-0351').kind).toBe('cluster');
  });

  it('un’unità non collocabile rende il clade non verificabile', () => {
    const index = indexTree(parseNewick('((a,b)ab,c)r;'));
    const analysis = analyzeUnits(index, [
      { id: 'A', anchors: ['a'] },
      { id: 'B', anchors: ['b'] },
      { id: 'C', anchors: ['c'] },
      { id: 'D', anchors: [] }
    ]);
    const verdicts = frontierVerdicts(analysis, [
      { id: 'x', units: ['C', 'D'] },
      { id: 'y', units: ['A', 'B', 'C'] },
      { id: 'z', units: ['A', 'B'] }
    ]);
    expect(verdicts.get('x')).toEqual({ kind: 'untestable', unplacedUnits: ['D'] });
    // No outgroup among the placed units: untestable as well.
    expect(verdicts.get('y')).toEqual({ kind: 'untestable', unplacedUnits: [] });
    expect(verdicts.get('z')).toEqual({ kind: 'cluster', key: 'A|B' });
  });

  it('un raggruppamento compatibile ma assente dal sintetico (politomia) è irrisolto', () => {
    const index = indexTree(parseNewick('(a,b,c,d)r;'));
    const analysis = analyzeUnits(
      index,
      ['a', 'b', 'c', 'd'].map((label) => ({ id: label.toUpperCase(), anchors: [label] }))
    );
    const verdicts = frontierVerdicts(analysis, [{ id: 'x', units: ['A', 'B'] }]);
    expect(verdicts.get('x')).toEqual({ kind: 'unresolved_in_synth' });
  });

  it('un gruppo incompatibile è contraddetto e cita le alternative ordinate per dimensione', () => {
    const index = indexTree(parseNewick('(((a,b)ab,c)abc,(d,e)de)r;'));
    const analysis = analyzeUnits(
      index,
      ['a', 'b', 'c', 'd', 'e'].map((label) => ({ id: label.toUpperCase(), anchors: [label] }))
    );
    const verdict = frontierVerdicts(analysis, [{ id: 'x', units: ['C', 'D'] }]).get('x');
    expect(verdict.kind).toBe('contradicted');
    expect(verdict.alternatives.map((alternative) => alternative.units)).toEqual([
      ['D', 'E'],
      ['A', 'B', 'C']
    ]);
    expect(verdict.alternatives[1].pathNodes).toEqual(['abc']);
  });
});
