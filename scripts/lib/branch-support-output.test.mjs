// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import {
  contentHashOf,
  countsOf,
  diffOutputs,
  recordingHashOf,
  renderPlan,
  runtimeSchema,
  serializeRecording,
  validateRuntime
} from './branch-support-output.mjs';
import { majorityShare } from './anchors.mjs';
import { buildLocalTree, displayName } from './local-tree.mjs';
import { canonicalPlan, parsePlan } from './plan-notation.mjs';
import { shapeOf, strokeOf } from './policy.mjs';
import { disableNetwork, repoJson } from './test-support.mjs';

beforeAll(disableNetwork);

const runtime = repoJson('src/data/branch-support.json');
const tree = buildLocalTree(repoJson('src/data/seed.json'));
const clone = () => structuredClone(runtime);
const pinopsida = 'legacy-0015';

/** Evidence with `supporting` and `contesting` distinct studies (one tree each unless `trees` says otherwise). */
const evidenceOf = (supporting, contesting, trees = 1) => {
  const studies = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}_${i + 1}`);
  const treesOf = (ids) => ids.flatMap((id) => Array.from({ length: trees }, (_, k) => `${id}@tree${k + 1}`));
  const supportingStudies = studies('sup', supporting);
  const contestingStudies = studies('con', contesting);
  return {
    supportingTrees: treesOf(supportingStudies),
    contestingTrees: treesOf(contestingStudies).map((tree) => ({ tree })),
    supportingStudies,
    contestingStudies
  };
};

describe('regola del tratto e della forma', () => {
  // Hard-coded on purpose: the rule is the user's, not whatever strokeOf happens to return.
  const EXPECTED = [
    ['given', 'solid', 'dashed'],
    ['supported', 'solid', 'dashed'],
    ['taxonomy_only', 'dashed', 'dashed'],
    ['no_direct_support', 'dashed', 'dashed'],
    ['contradicted', 'dashed', 'dashed'],
    ['unresolved_in_synth', 'dashed', 'dashed'],
    ['untestable', 'dashed', 'dashed']
  ];
  it.each(EXPECTED)('%s: %s senza figli annidati, %s con un figlio annidato', (status, plain, nested) => {
    expect(strokeOf(status, [], evidenceOf(8, 1))).toBe(plain);
    expect(strokeOf(status, ['legacy-0015'], evidenceOf(8, 1))).toBe(nested);
  });

  // [supporting studies, contesting studies, stroke]: dashed unless the supporting studies outnumber the contesting.
  const CONTESTED = [
    [8, 1, 'solid'],
    [2, 1, 'solid'],
    [1, 1, 'dashed'],
    [2, 2, 'dashed'],
    [1, 7, 'dashed'],
    [0, 1, 'dashed']
  ];
  it.each(CONTESTED)('contested, %i studi a favore e %i contro: %s', (supporting, contesting, stroke) => {
    expect(strokeOf('contested', [], evidenceOf(supporting, contesting))).toBe(stroke);
    expect(strokeOf('contested', ['legacy-0015'], evidenceOf(supporting, contesting))).toBe('dashed');
  });

  it('contano gli studi distinti, non gli alberi, e senza evidenze un contested è tratteggiato', () => {
    // One study with three supporting trees against one contesting study is one against one.
    expect(strokeOf('contested', [], evidenceOf(1, 1, 3))).toBe('dashed');
    expect(strokeOf('contested', [], { ...evidenceOf(2, 1), supportingStudies: ['sup_1', 'sup_1'] })).toBe('dashed');
    expect(strokeOf('contested', [])).toBe('dashed');
    expect(strokeOf('supported', ['legacy-0015'], evidenceOf(9, 0))).toBe('dashed');
    expect(strokeOf('contradicted', [], evidenceOf(9, 0))).toBe('dashed');
  });

  it('un contested a maggioranza resta tratteggiato se chi lo sostiene non campiona un figlio', () => {
    expect(strokeOf('contested', [], { ...evidenceOf(8, 1), unsampledUnits: [] })).toBe('solid');
    expect(strokeOf('contested', [], { ...evidenceOf(8, 1), unsampledUnits: ['legacy-0015'] })).toBe('dashed');
  });

  it('due bracci fanno una biforcazione, tre o più un pettine', () => {
    expect(shapeOf(2)).toBe('fork');
    expect(shapeOf(3)).toBe('rake');
    expect(shapeOf(8)).toBe('rake');
  });
});

describe('file di runtime', () => {
  it('rispetta lo schema zod e tutti i controlli di coerenza', () => {
    expect(runtimeSchema.safeParse(runtime).success).toBe(true);
    expect(validateRuntime(runtime, tree)).toEqual([]);
  });

  it('il tratto e la forma seguono la regola in ogni snodo', () => {
    let junctions = 0;
    let majority = 0;
    const visit = (junction) => {
      junctions++;
      expect(junction.shape).toBe(shapeOf(junction.arms.length));
      expect(junction.stroke).toBe(strokeOf(junction.status, junction.nestedMembers, junction.evidence));
      const { supportingStudies = [], contestingStudies = [] } = junction.evidence ?? {};
      if (junction.status === 'contested' && junction.stroke === 'solid') {
        majority++;
        expect(supportingStudies.length).toBeGreaterThan(contestingStudies.length);
      }
      junction.arms.filter((arm) => !arm.childId).forEach(visit);
    };
    for (const record of Object.values(runtime.parents)) visit(record.root);
    expect(junctions).toBe(115);
    expect(majority).toBe(13);
  });

  it('lo schema accetta la quota di un nucleo al limite della maggioranza stretta e rifiuta 0,5', () => {
    const withCore = (share) => {
      const file = clone();
      const [record, childId] = Object.values(file.parents).flatMap((parent) =>
        Object.entries(parent.children)
          .filter(([, child]) => child.cores)
          .map(([id]) => [parent, id])
      )[0];
      record.children[childId].cores[0].share = share;
      return file;
    };
    expect(runtimeSchema.safeParse(withCore(majorityShare(10001, 20001))).success).toBe(true);
    expect(runtimeSchema.safeParse(withCore(0.5)).success).toBe(false);
  });

  it('contentSha256 esclude recordedOn ma copre tutto il resto', () => {
    const moved = clone();
    moved.provider.recordedOn = '2031-01-01';
    expect(contentHashOf(moved)).toBe(runtime.contentSha256);
    const changed = clone();
    changed.parents[pinopsida].root.arms[1].evidence.silentTrees = 99;
    expect(contentHashOf(changed)).not.toBe(runtime.contentSha256);
  });

  it('recordingSha256 copre le proiezioni, non la data, le statistiche o i corpi grezzi', () => {
    const recording = {
      format: 'phylla-opentree-recording/1',
      recordedOn: '2026-09-30',
      entries: [{ key: 'k1', status: 200, rawSha256: 'a'.repeat(64), projection: { reference: 'Rossi 2020' } }],
      sourceTrees: [{ tree: 'ot_1@tree1', collapsed: '(a*1,b*1)n1;' }],
      requests: { node_info: { requests: 1 } }
    };
    const hash = recordingHashOf(recording);
    const edited = structuredClone(recording);
    edited.recordedOn = '2031-01-01';
    edited.requests = {};
    edited.entries[0].rawSha256 = 'b'.repeat(64);
    expect(recordingHashOf(edited)).toBe(hash);
    edited.entries[0].projection.reference = 'Rossi 2021';
    expect(recordingHashOf(edited)).not.toBe(hash);
    // One line per request and per source tree, and the same object when read back.
    const text = serializeRecording(recording);
    expect(text.split('\n').filter((line) => line.startsWith('    {"'))).toHaveLength(2);
    expect(JSON.parse(text)).toEqual(recording);
  });

  it('i controlli rilevano tratto errato, studio mancante, chiavi di copertura e conteggi', () => {
    const stroke = clone();
    stroke.parents[pinopsida].root.arms[1].stroke = 'dashed';
    stroke.contentSha256 = contentHashOf(stroke);
    expect(validateRuntime(stroke, tree).join('\n')).toMatch(/tratto errato/);

    // #0177 is contested by one study against eight: dashing it breaks the rule, and so does a root that drops a
    // supporting study of its clade (its stroke would follow evidence the clade verdict does not have).
    const majority = clone();
    majority.parents['legacy-0177'].root.stroke = 'dashed';
    majority.counts = countsOf(majority.parents, majority.clades);
    majority.contentSha256 = contentHashOf(majority);
    expect(validateRuntime(majority, tree).join('\n')).toMatch(/legacy-0177\/root: tratto errato/);
    const rootEvidence = clone();
    const evidence = rootEvidence.parents['legacy-0177'].root.evidence;
    rootEvidence.parents['legacy-0177'].root.evidence = {
      ...evidence,
      supportingStudies: evidence.supportingStudies.slice(1)
    };
    rootEvidence.contentSha256 = contentHashOf(rootEvidence);
    expect(validateRuntime(rootEvidence, tree).join('\n')).toMatch(/legacy-0177: evidenze della radice diverse/);

    const study = clone();
    delete study.studies.ot_3073;
    study.contentSha256 = contentHashOf(study);
    expect(validateRuntime(study, tree).join('\n')).toMatch(/ot_3073 manca/);

    const coverage = clone();
    coverage.parents[pinopsida].root.arms[1].evidence = {
      ...coverage.parents[pinopsida].root.arms[1].evidence,
      partialCoverage: true
    };
    expect(validateRuntime(coverage, tree).join('\n')).toMatch(/schema/);

    // The old child key `coverage` is refused: `anchoring` is not the child-set coverage.
    const oldKey = clone();
    const child = oldKey.parents[pinopsida].children[Object.keys(oldKey.parents[pinopsida].children)[0]];
    child.coverage = child.anchoring;
    delete child.anchoring;
    expect(validateRuntime(oldKey, tree).join('\n')).toMatch(/schema/);

    const given = clone();
    given.parents[pinopsida].root.arms[1].status = 'given';
    given.counts = countsOf(given.parents, given.clades);
    given.contentSha256 = contentHashOf(given);
    expect(validateRuntime(given, tree).join('\n')).toMatch(/'given' fuori dalla radice/);

    const counts = clone();
    counts.counts.junctions.solid += 1;
    counts.contentSha256 = contentHashOf(counts);
    expect(validateRuntime(counts, tree).join('\n')).toMatch(/counts/);

    const hash = clone();
    hash.contentSha256 = '0'.repeat(64);
    expect(validateRuntime(hash, tree).join('\n')).toMatch(/contentSha256/);
  });

  it('nessuna informazione di copertura del child-set nel file', () => {
    const text = JSON.stringify(runtime);
    expect(text).not.toMatch(/"[^"]*(complete|exhaustive|partial)[^"]*":/i);
    expect(text).not.toMatch(/branchCoverage|visualBranchCompleteness/);
  });

  it('diffOutputs elenca i genitori cambiati con il piano prima e dopo', () => {
    const next = clone();
    next.parents[pinopsida].root.arms[1].status = 'contested';
    next.parents[pinopsida].root.arms[1].stroke = 'dashed';
    const lines = diffOutputs(runtime, next, tree);
    expect(lines[0]).toBe(`genitore ${pinopsida}:`);
    expect(lines[1]).toContain('(Araucariales, Cupressales)[supported]');
    expect(lines[2]).toContain('(Araucariales, Cupressales)~[contested]');
    expect(diffOutputs(runtime, clone(), tree)).toEqual([]);
  });

  it('renderPlan usa la notazione dei piani', () => {
    expect(renderPlan(runtime.parents[pinopsida], tree, runtime.clades)).toBe(
      'Pinopsida = (Pinales, (Araucariales, Cupressales)[supported])[given]'
    );
    const names = [...tree.nodeById.keys()].map((id) => displayName(tree, id));
    const parsed = parsePlan('{Crassula ovata, Crassula undulatifolia?, Crassula arborescens}[given]', names);
    expect(canonicalPlan(parsed)).toBe('{Crassula arborescens, Crassula ovata, Crassula undulatifolia?}[given]');
    const nested = parsePlan('(eurosidi I (fabidi)^, eurosidi II (malvidi)^)~[contested: ot_311 ot_1417]', names);
    expect(canonicalPlan(nested)).toBe('(eurosidi I (fabidi)^, eurosidi II (malvidi)^)~[contested: ot_1417 ot_311]');
  });
});
