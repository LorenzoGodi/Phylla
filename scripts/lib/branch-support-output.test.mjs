// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  contentHashOf,
  countsOf,
  coverageProblems,
  diffOutputs,
  recordingHashOf,
  renderCoverage,
  renderPlan,
  runtimeSchema,
  serializeRecording,
  serializeRuntime,
  uncertainPlacementsOf,
  validateAudit,
  validateRuntime
} from './branch-support-output.mjs';
import { majorityShare } from './anchors.mjs';
import { buildLocalTree, displayName } from './local-tree.mjs';
import { canonicalPlan, parsePlan } from './plan-notation.mjs';
import { isRejected, shapeOf, strokeOf } from './policy.mjs';
import { REPO_ROOT, disableNetwork, repoJson } from './test-support.mjs';

beforeAll(disableNetwork);

const runtime = repoJson('src/data/branch-support.json');
const audit = repoJson('data/opentree/branch-support.audit.json');
const tree = buildLocalTree(repoJson('src/data/seed.json'));
const clone = () => structuredClone(runtime);
/** A copy of the runtime file after `edit`, with counts and hash recomputed (so only the edited rule can fail). */
const edited = (edit) => {
  const file = clone();
  edit(file);
  file.counts = countsOf(file.parents, file.clades, file.coverage);
  file.contentSha256 = contentHashOf(file);
  return file;
};
const problemsOf = (file) => validateRuntime(file, tree).join('\n');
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
  // Hard-coded on purpose: the rule is the user's, not whatever strokeOf happens to return. A child nested in a
  // sibling no longer enters it: the incoming arm of the taxon that crosses is dashed instead (uncertainPlacements).
  const EXPECTED = [
    ['given', 'solid'],
    ['supported', 'solid'],
    ['taxonomy_only', 'dashed'],
    ['no_direct_support', 'dashed'],
    ['contradicted', 'dashed'],
    ['unresolved_in_synth', 'dashed'],
    ['untestable', 'dashed']
  ];
  it.each(EXPECTED)('%s: %s', (status, stroke) => {
    expect(strokeOf(status, evidenceOf(8, 1))).toBe(stroke);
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
    expect(strokeOf('contested', evidenceOf(supporting, contesting))).toBe(stroke);
  });

  it('contano gli studi distinti, non gli alberi, e senza evidenze un contested è tratteggiato', () => {
    // One study with three supporting trees against one contesting study is one against one.
    expect(strokeOf('contested', evidenceOf(1, 1, 3))).toBe('dashed');
    expect(strokeOf('contested', { ...evidenceOf(2, 1), supportingStudies: ['sup_1', 'sup_1'] })).toBe('dashed');
    expect(strokeOf('contested')).toBe('dashed');
    expect(strokeOf('contradicted', evidenceOf(9, 0))).toBe('dashed');
  });

  it('un annidamento che nessuno spostamento spiega tratteggia la biforcazione, qualunque sia lo stato', () => {
    for (const status of ['given', 'supported', 'contested'])
      expect(strokeOf(status, evidenceOf(8, 1), ['members_nested', 'arms_mixed'])).toBe('dashed');
    expect(strokeOf('given', undefined, ['members_nested'])).toBe('solid');
  });

  it('un contested a maggioranza resta tratteggiato se chi lo sostiene non campiona un figlio', () => {
    expect(strokeOf('contested', { ...evidenceOf(8, 1), unsampledUnits: [] })).toBe('solid');
    expect(strokeOf('contested', { ...evidenceOf(8, 1), unsampledUnits: ['legacy-0015'] })).toBe('dashed');
  });

  // [supporting studies, contesting studies, rejected]: contested with no supporter, or contested twice as often.
  const REJECTED = [
    [0, 1, true],
    [0, 6, true],
    [1, 2, true],
    [1, 7, true],
    [3, 6, true],
    [1, 1, false],
    [2, 3, false],
    [3, 5, false],
    [8, 1, false]
  ];
  it.each(REJECTED)('contested, %i studi a favore e %i contro: respinto %s', (supporting, contesting, rejected) => {
    expect(isRejected('contested', evidenceOf(supporting, contesting))).toBe(rejected);
  });

  it('respinto è solo un contested, a studi distinti', () => {
    for (const status of ['given', 'supported', 'taxonomy_only', 'no_direct_support', 'contradicted', 'untestable'])
      expect(isRejected(status, evidenceOf(0, 6))).toBe(false);
    expect(isRejected('contested', { ...evidenceOf(1, 2), contestingStudies: ['con_1', 'con_1'] })).toBe(false);
    expect(isRejected('contested')).toBe(true);
  });

  it('due bracci fanno una biforcazione, tre o più un pettine', () => {
    expect(shapeOf(2)).toBe('fork');
    expect(shapeOf(3)).toBe('rake');
    expect(shapeOf(8)).toBe('rake');
  });
});

describe('file di runtime', () => {
  it('rispetta lo schema zod e tutti i controlli di coerenza, e l’audit lo descrive', () => {
    expect(runtimeSchema.safeParse(runtime).success).toBe(true);
    expect(validateRuntime(runtime, tree)).toEqual([]);
    expect(validateAudit(audit, runtime)).toEqual([]);
  });

  it('resta ben sotto i 150 KB e porta soltanto ciò che l’app legge', () => {
    const text = readFileSync(resolve(REPO_ROOT, 'src/data/branch-support.json'), 'utf8');
    expect(Buffer.byteLength(text)).toBeLessThan(120_000);
    // Trees, witnesses, synth nodes, anchors and full references stay in the audit.
    expect(text).not.toMatch(
      /"(supportingTrees|contestingTrees|synthNodeIds|leafIds|anchorLocalIds|placedVia|anchoring|cores|candidateTrees|reference|contextUnits|sisterAnchors|moves|outsideContext|withinContext|outsideParent|withinParent|shownElsewhere|sunkIntoCounted|alsoHolding)"/
    );
    expect(Object.keys(runtime)).toEqual([
      'schemaVersion',
      'kind',
      'generator',
      'algorithmVersion',
      'policy',
      'input',
      'provider',
      'counts',
      'parents',
      'uncertainPlacements',
      'coverage',
      'clades',
      'studies',
      'contentSha256'
    ]);
  });

  it('il tratto e la forma seguono la regola in ogni snodo', () => {
    let junctions = 0;
    let majority = 0;
    const visit = (junction) => {
      junctions++;
      expect(junction.shape).toBe(shapeOf(junction.arms.length));
      expect(junction.stroke).toBe(strokeOf(junction.status, junction.evidence, junction.reasons));
      const { supportingStudies = [], contestingStudies = [] } = junction.evidence ?? {};
      if (junction.status === 'contested' && junction.stroke === 'solid') {
        majority++;
        expect(supportingStudies.length).toBeGreaterThan(contestingStudies.length);
      }
      junction.arms.filter((arm) => !arm.childId).forEach(visit);
    };
    for (const record of Object.values(runtime.parents)) visit(record.root);
    // 115 before the rejected groupings dissolved.
    expect(junctions).toBe(105);
    // 13 before the botanical review: #0177 and #0255 are contradicted by taxa from outside their context, and
    // Icacinales beside the core lamiids keeps no supporter that samples it once Zuntini et al. 2024 counts on neither
    // side. #0078, #0150 and #0174, dashed only for a nested child before, now count too. F1: #0177, #0255 and #0257,
    // whose only problem was the COM clade or Oxalidales from outside, which move, count as well; #0174 no longer
    // does, since no three taxa that move explain how Open Tree mixes the fabids and the malvids, nor #0078, where
    // Asparagales or the commelinids moving would explain it alike (a tie no rule settles).
    expect(majority).toBe(14);
  });

  it('l’audit accetta la quota di un nucleo al limite della maggioranza stretta e rifiuta 0,5', () => {
    const withCore = (share) => {
      const copy = structuredClone(audit);
      const [child] = Object.values(copy.parents).flatMap((parent) =>
        Object.values(parent.children).filter((item) => item.cores)
      );
      child.cores[0].share = share;
      return validateAudit(copy, runtime);
    };
    expect(withCore(majorityShare(10001, 20001))).toEqual([]);
    expect(withCore(0.5).join('\n')).toMatch(/quota 0\.5/);
  });

  it('contentSha256 esclude recordedOn ma copre tutto il resto', () => {
    const moved = clone();
    moved.provider.recordedOn = '2031-01-01';
    expect(contentHashOf(moved)).toBe(runtime.contentSha256);
    const changed = clone();
    changed.parents[pinopsida].root.arms[1].evidence.supportingStudies.pop();
    expect(contentHashOf(changed)).not.toBe(runtime.contentSha256);
    const coverage = clone();
    coverage.coverage[pinopsida].reason = 'no_ott_mapping';
    expect(contentHashOf(coverage)).not.toBe(runtime.contentSha256);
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
    const edit = structuredClone(recording);
    edit.recordedOn = '2031-01-01';
    edit.requests = {};
    edit.entries[0].rawSha256 = 'b'.repeat(64);
    expect(recordingHashOf(edit)).toBe(hash);
    edit.entries[0].projection.reference = 'Rossi 2021';
    expect(recordingHashOf(edit)).not.toBe(hash);
    // One line per request and per source tree, and the same object when read back.
    const text = serializeRecording(recording);
    expect(text.split('\n').filter((line) => line.startsWith('    {"'))).toHaveLength(2);
    expect(JSON.parse(text)).toEqual(recording);
  });

  it('il testo del file di runtime ha una riga per record e si rilegge uguale', () => {
    const text = serializeRuntime(runtime);
    expect(JSON.parse(text)).toEqual(runtime);
    const records = text.split('\n').filter((line) => /^ {4}"[^"]+": [{[].*[}\]],?$/.test(line));
    const expected = ['parents', 'uncertainPlacements', 'coverage', 'clades', 'studies'].reduce(
      (n, key) => n + Object.keys(runtime[key]).length,
      0
    );
    expect(records).toHaveLength(expected);
    expect(text).toBe(readFileSync(resolve(REPO_ROOT, 'src/data/branch-support.json'), 'utf8'));
  });

  it('i controlli rilevano tratto errato, studio mancante, id di snodo, marche e conteggi', () => {
    expect(problemsOf(edited((file) => (file.parents[pinopsida].root.arms[1].stroke = 'dashed')))).toMatch(
      /tratto errato/
    );
    // #0035 (Nymphaeales beside the rest) is contested by one study against eight: dashing it breaks the rule.
    expect(problemsOf(edited((file) => (file.parents['legacy-0035'].root.stroke = 'dashed')))).toMatch(
      /legacy-0035\/root: tratto errato/
    );
    // The rule reads `unsampledUnits`: a supporting study that misses a child dashes the grouping.
    expect(
      problemsOf(edited((file) => file.parents['legacy-0035'].root.evidence.unsampledUnits.push('legacy-0036')))
    ).toMatch(/legacy-0035\/root: tratto errato/);
    // A study with results both ways is in neither list, and a study is never on both sides.
    expect(
      problemsOf(edited((file) => file.parents['legacy-0074'].root.evidence.contestingStudies.push('ot_2304')))
    ).toMatch(/legacy-0074\/root: uno studio misto resta/);
    expect(
      problemsOf(edited((file) => file.parents['legacy-0035'].root.evidence.contestingStudies.push('ot_2116')))
    ).toMatch(/legacy-0035\/root: uno studio sta sia a favore sia contro/);
    // A mixed study is cited like the others.
    expect(problemsOf(edited((file) => delete file.studies.ot_2304))).toMatch(/ot_2304 manca/);
    // F1: a nested child is explained by taxa that move below the arms (Vitales, in the rosids, beside Saxifragales),
    // or the split is uncertain (`arms_mixed`); never neither (never both: the audit's check, which tells the nesting's
    // moves apart).
    const superrosids = (file) => file.parents['legacy-0158'].root;
    expect(problemsOf(edited((file) => delete superrosids(file).moved))).toMatch(
      /legacy-0158\/root: figli annidati senza taxa che si spostano né arms_mixed/
    );
    expect(problemsOf(edited((file) => (superrosids(file).moved[0].member = 'legacy-0159')))).toMatch(
      /legacy-0158\/root: legacy-0169 non sta in legacy-0159, figlio dello snodo/
    );
    expect(problemsOf(edited((file) => (superrosids(file).moved[0].synthSister = ['legacy-0169'])))).toMatch(
      /legacy-0158\/root: synthSister di legacy-0169 errato/
    );
    // A taxon from outside the grouping names no member, and lies outside it: the COM clade among the malvids (#0255),
    // which is one of the arms of #0177.
    expect(problemsOf(edited((file) => delete file.parents['legacy-0177'].root.moved[0].member))).toMatch(
      /legacy-0177\/root: legacy-0178 si sposta da fuori ma sta nel genitore/
    );
    expect(problemsOf(edited((file) => (file.parents['legacy-0255'].root.moved[0].member = 'legacy-0256')))).toMatch(
      /legacy-0255\/root: legacy-0178 non sta in legacy-0256/
    );
    // `arms_mixed` only beside a nested child, and it dashes the fork (#0174: the fabids and the malvids).
    expect(problemsOf(edited((file) => file.parents['legacy-0035'].root.reasons.push('arms_mixed')))).toMatch(
      /legacy-0035\/root: arms_mixed senza figli annidati/
    );
    expect(problemsOf(edited((file) => (file.parents['legacy-0174'].root.stroke = 'solid')))).toMatch(
      /legacy-0174\/root: tratto errato/
    );
    // A contradicted clade's taxa from outside are never a taxon of its own context (#0180, in the COM clade). Whether
    // it says anything at all is the audit's check (M1: its alternatives may all be dropped).
    expect(problemsOf(edited((file) => (file.clades['legacy-0180'].mixedWith = ['legacy-0179'])))).toMatch(
      /legacy-0180: mixedWith nomina taxa del contesto/
    );
    // An inner junction is contradicted exactly when taxa from outside its parent sit inside it, which no taxa that
    // move explain (Garryales with the core lamiids is contested: Aquifoliales, from outside, moves there); the root of
    // an anonymous clade has them in `clades`.
    expect(
      problemsOf(edited((file) => (file.parents['legacy-0314'].root.arms[0].mixedWith = ['legacy-0350'])))
    ).toMatch(/legacy-0314\/j80185ba4: mixedWith e stato contradicted non coincidono/);
    expect(
      problemsOf(edited((file) => (file.parents['legacy-0314'].root.arms[0].mixedWith = ['legacy-0317'])))
    ).toMatch(/legacy-0314\/j80185ba4: mixedWith nomina taxa del genitore/);
    expect(problemsOf(edited((file) => (file.parents['legacy-0177'].root.mixedWith = ['legacy-0350'])))).toMatch(
      /legacy-0177\/root: mixedWith e stato contradicted non coincidono/
    );
    // What every study against a rejected grouping draws instead holds some of its children, not all.
    const escalloniales = (file) => file.parents['legacy-0357'].root.dissolved[0];
    expect(problemsOf(edited((file) => (escalloniales(file).alternative = escalloniales(file).arms.flat())))).toMatch(
      /legacy-0357\/root: j[0-9a-f]{8} con un’alternativa che non ne separa i figli/
    );
    expect(problemsOf(edited((file) => delete file.studies.ot_3073))).toMatch(/ot_3073 manca/);
    // R1: a grouping the studies reject is never drawn, and a dissolved one was rejected; its studies are cited.
    // Asparagaceae's (Asparagoideae, Nolinoideae) is contested by one study against six supporting ones.
    const asparagaceae = (file) => file.parents['legacy-0093'].root.arms[0];
    expect(problemsOf(edited((file) => (asparagaceae(file).evidence.supportingStudies = [])))).toMatch(
      /legacy-0093\/jef2305d3: raggruppamento respinto dagli studi non dissolto/
    );
    const lamiids = (file) => file.parents['legacy-0314'].root.arms[0].arms[0].arms[1];
    expect(
      problemsOf(edited((file) => (lamiids(file).dissolved[1].supportingStudies = ['s1', 's2', 's3', 's4'])))
    ).toMatch(/jcd9253d9: j24b366dc dissolto senza essere respinto/);
    expect(problemsOf(edited((file) => lamiids(file).dissolved[0].arms[0].reverse()))).toMatch(
      /jcd9253d9: jc7c1c1c9 dissolto con un braccio non in ordine locale/
    );
    expect(problemsOf(edited((file) => (lamiids(file).dissolved[1].arms[1] = ['legacy-0316'])))).toMatch(
      /jcd9253d9: id dissolto j24b366dc errato\n.*j24b366dc dissolto con figli che non sono dello snodo/
    );
    expect(problemsOf(edited((file) => (asparagaceae(file).dissolved = lamiids(file).dissolved)))).toMatch(
      /jef2305d3: assorbe raggruppamenti ma non è un pettine/
    );
    expect(
      problemsOf(edited((file) => lamiids(file).dissolved.push(structuredClone(lamiids(file).dissolved[0]))))
    ).toMatch(/jcd9253d9: jc7c1c1c9 dissolto due volte/);
    expect(problemsOf(edited((file) => delete file.studies.pg_1944))).toMatch(/pg_1944 manca/);
    // F1: the uncertain placements are the plans' taxa that move, and nothing else.
    expect(problemsOf(edited((file) => delete file.uncertainPlacements['legacy-0316']))).toMatch(
      /uncertainPlacements non coincide/
    );
    expect(problemsOf(edited((file) => (file.uncertainPlacements['legacy-0016'][0].junctionRef = 'root')))).toMatch(
      /uncertainPlacements non coincide/
    );
    expect(
      problemsOf(
        edited((file) => {
          superrosids(file).moved[0].taxon = 'legacy-0170';
          file.uncertainPlacements = {
            ...file.uncertainPlacements,
            'legacy-0170': file.uncertainPlacements['legacy-0169']
          };
          delete file.uncertainPlacements['legacy-0169'];
        })
      )
    ).not.toMatch(/uncertainPlacements non coincide/);
    expect(problemsOf(edited((file) => (file.parents[pinopsida].root.arms[1].id = 'j00000000')))).toMatch(/id errato/);
    expect(
      problemsOf(edited((file) => (file.parents[pinopsida].children['legacy-0016'].integrity = 'entangled_nested')))
    ).toMatch(/nestedMembers diversi/);
    expect(problemsOf(edited((file) => (file.parents[pinopsida].root.arms[1].status = 'given')))).toMatch(
      /'given' fuori dalla radice/
    );
    expect(problemsOf(edited((file) => (file.clades['legacy-0035'].status = 'supported')))).toMatch(
      /stato della radice diverso/
    );
    // Old or audit-level keys are refused by the schema.
    expect(problemsOf(edited((file) => (file.parents[pinopsida].root.arms[1].evidence.candidateTrees = 5)))).toMatch(
      /schema/
    );
    expect(
      problemsOf(edited((file) => (file.parents[pinopsida].children['legacy-0016'].anchoring = { leaves: 1 })))
    ).toMatch(/schema/);
    const counts = clone();
    counts.counts.junctions.solid += 1;
    counts.contentSha256 = contentHashOf(counts);
    expect(problemsOf(counts)).toMatch(/counts/);
    const hash = clone();
    hash.contentSha256 = '0'.repeat(64);
    expect(problemsOf(hash)).toMatch(/contentSha256/);
  });

  it('i taxa che spiegano i taxa esterni non contano come spiegazione dell’annidamento', () => {
    // M3: #0174 (the fabids and the malvids) has a nesting no move explains (`arms_mixed`). Were one of its own taxa
    // to move for taxa from outside mixed into it (here Vitales' place taken by Zygophyllales, as a test), the runtime
    // file would hold a taxon that moves below the arms beside `arms_mixed`: not both explanations of the nesting.
    const withMixing = (file) => {
      file.parents['legacy-0174'].root.moved = [
        { taxon: 'legacy-0176', member: 'legacy-0175', synthSister: ['legacy-0252'] }
      ];
      file.uncertainPlacements = uncertainPlacementsOf(file.parents);
    };
    expect(problemsOf(edited(withMixing))).not.toMatch(/figli annidati/);
    // The audit tells them apart (`moves[].kind`): only the nesting's own moves rule `arms_mixed` out.
    const junction = (copy) => copy.parents['legacy-0174'].root;
    const recorded = junction(audit).moves;
    expect(recorded.map((moves) => moves.kind)).toEqual(['nesting']);
    expect(recorded[0].chosen).toBeNull();
    const mixing = structuredClone(audit);
    junction(mixing).moves.push({ kind: 'mixing', size: 1, sets: [['legacy-0176']], chosen: ['legacy-0176'] });
    junction(mixing).moved = [{ taxon: 'legacy-0176', member: 'legacy-0175', synthSister: ['legacy-0252'] }];
    expect(validateAudit(mixing, runtime).join('\n')).not.toMatch(/figli annidati/);
    // A nesting the moves explain, beside `arms_mixed`, or neither, is refused (the superrosids: Vitales moves).
    const both = structuredClone(audit);
    both.parents['legacy-0158'].root.reasons.push('arms_mixed');
    expect(validateAudit(both, runtime).join('\n')).toMatch(
      /legacy-0158\/root: figli annidati senza taxa che si spostano né arms_mixed, o con entrambi/
    );
    const neither = structuredClone(audit);
    junction(neither).reasons = ['members_nested'];
    expect(validateAudit(neither, runtime).join('\n')).toMatch(
      /legacy-0174\/root: figli annidati senza taxa che si spostano né arms_mixed, o con entrambi/
    );
    const unrecorded = structuredClone(audit);
    delete unrecorded.parents['legacy-0158'].root.moves;
    expect(validateAudit(unrecorded, runtime).join('\n')).toMatch(
      /legacy-0158\/root: spiegazione dell’annidamento senza figli annidati, o viceversa/
    );
  });

  it('l’audit tiene le alternative del sintetico che non riporta, con i taxa esterni che le rompono', () => {
    // M1: a contradicted clade with nothing left to report would have no alternative nor taxa from outside: the audit
    // must say which it dropped.
    const bare = edited((file) => {
      delete file.clades['legacy-0298'].synthAlternatives;
    });
    expect(problemsOf(bare)).not.toMatch(/legacy-0298/);
    const kept = structuredClone(audit);
    delete kept.clades['legacy-0298'].synthAlternatives;
    expect(validateAudit({ ...kept, runtimeContentSha256: bare.contentSha256 }, bare).join('\n')).toMatch(
      /legacy-0298: contradicted senza alternative né taxa esterni/
    );
    const reasonless = structuredClone(audit);
    reasonless.clades['legacy-0287'].droppedAlternatives[0].outsideContext = { mrca: 'x', anchors: [], loose: [] };
    expect(validateAudit(reasonless, runtime).join('\n')).toMatch(
      /legacy-0287: alternativa scartata senza taxa esterni che la rompano/
    );
    // Alternatives and taxa from outside belong to a contradicted clade only.
    expect(problemsOf(edited((file) => (file.clades['legacy-0313'].mixedWith = ['legacy-0158'])))).toMatch(
      /legacy-0313: synthAlternatives o mixedWith senza lo stato contradicted/
    );
  });

  it('l’audit deve descrivere lo stesso file: piani, verdetti e copertura', () => {
    const plan = edited((file) => file.parents['legacy-0035'].root.evidence.supportingStudies.pop());
    expect(validateAudit({ ...audit, runtimeContentSha256: plan.contentSha256 }, plan).join('\n')).toMatch(
      /il piano di legacy-0035 non è quello del file di runtime/
    );
    const clade = structuredClone(audit);
    clade.clades['legacy-0035'].evidence.supportingStudies.pop();
    expect(validateAudit(clade, runtime).join('\n')).toMatch(/legacy-0035: evidenze della radice diverse/);
    const verdict = structuredClone(audit);
    verdict.clades['legacy-0180'].mixedWith.pop();
    expect(validateAudit(verdict, runtime).join('\n')).toMatch(/il verdetto di legacy-0180 non è quello/);
    const coverage = edited((file) => (file.coverage[pinopsida].reason = 'no_ott_mapping'));
    expect(validateAudit({ ...audit, runtimeContentSha256: coverage.contentSha256 }, coverage).join('\n')).toMatch(
      /copertura di legacy-0015/
    );
    const extra = structuredClone(audit);
    extra.coverage['legacy-9999'] = { status: 'complete', reason: 'local_clade', evidence: {} };
    expect(validateAudit(extra, runtime).join('\n')).toMatch(/genitori assenti dal file di runtime: legacy-9999/);
  });

  it('l’audit ricalcola represented dalle unità dei figli, e i figli che un’unità riunisce', () => {
    const araceae = 'legacy-0055';
    expect(audit.coverage[araceae].mergedChildIds).toEqual({ Aroideae: ['legacy-0065', 'legacy-0069'] });
    const children = (edit) => {
      const copy = structuredClone(audit);
      edit(copy.coverage[araceae].evidence.children);
      return validateAudit(copy, runtime).join('\n');
    };
    // Zamioculcadoideae counted for Pothoideae, beside Monsteroideae: the record names the wrong lumping.
    expect(children((entry) => (entry['legacy-0069'].units = [{ ottId: 1085575, name: 'Pothoideae' }]))).toMatch(
      /legacy-0055: mergedChildIds non coincide con le unità contate da più figli/
    );
    // One more unit than `represented` says.
    expect(children((entry) => entry['legacy-0069'].units.push({ ottId: 1, name: 'Altro' }))).toMatch(
      /legacy-0055: represented non è il numero di unità contate dai figli/
    );
  });

  it('l’audit decide unverified_species: tutte le specie mancanti solo nelle liste di nomi, e nessuna se parziale', () => {
    const ginkgo = 'legacy-0013';
    const verified = structuredClone(audit);
    verified.coverage[ginkgo].evidence.unverifiedMissing = 102;
    expect(validateAudit(verified, runtime).join('\n')).toMatch(/legacy-0013: unverified_species con mancanti/);
    const rosales = 'legacy-0203';
    const unverified = structuredClone(audit);
    unverified.coverage[rosales].evidence.unverifiedMissing = unverified.coverage[rosales].evidence.missing;
    expect(validateAudit(unverified, runtime).join('\n')).toMatch(/legacy-0203: partial con mancanti/);
  });

  it('diffOutputs elenca i genitori cambiati con il piano prima e dopo, e le coperture cambiate', () => {
    const next = clone();
    next.parents[pinopsida].root.arms[1].status = 'contested';
    next.parents[pinopsida].root.arms[1].stroke = 'dashed';
    next.coverage['legacy-0203'] = { ...next.coverage['legacy-0203'], represented: 4 };
    const lines = diffOutputs(runtime, next, tree);
    expect(lines[0]).toBe(`genitore ${pinopsida}:`);
    expect(lines[1]).toContain('(Araucariales, Cupressales)[supported]');
    expect(lines[2]).toContain('(Araucariales, Cupressales)~[contested]');
    expect(lines).toContain('copertura legacy-0203 (Rosales): partial 3/9 family → partial 4/9 family');
    expect(diffOutputs(runtime, clone(), tree)).toEqual([]);
  });

  it('renderPlan usa la notazione dei piani', () => {
    expect(renderPlan(runtime.parents[pinopsida], tree)).toBe(
      'Pinopsida = (Pinales, (Araucariales, Cupressales)[supported])[given]'
    );
    // The root of an anonymous clade carries the clade's evidence, contesting studies included, and those with results
    // both ways marked ±.
    expect(renderPlan(runtime.parents['legacy-0035'], tree)).toBe('#0035 = (Nymphaeales, #0037)[contested: pg_1242]');
    expect(renderPlan(runtime.parents['legacy-0074'], tree)).toBe('#0074 = (#0075, #0078)[contested: ±ot_2304]');
    // The COM clade moves (F1): #0177 has the status of its test among the fabids, its stroke too.
    expect(renderPlan(runtime.parents['legacy-0177'], tree)).toBe(
      '#0177 = (clade COM, clade azotofissatore)[contested: ot_2116]'
    );
    expect(renderPlan(runtime.parents['legacy-0180'], tree)).toBe('#0180 = (Oxalidales, Malpighiales)~[contradicted]');
    const names = [...tree.nodeById.keys()].map((id) => displayName(tree, id));
    const parsed = parsePlan('{Crassula ovata, Crassula undulatifolia?, Crassula arborescens}[given]', names);
    expect(canonicalPlan(parsed)).toBe('{Crassula arborescens, Crassula ovata, Crassula undulatifolia?}[given]');
    const nested = parsePlan('(eurosidi I (fabidi)^, eurosidi II (malvidi)^)~[contested: ot_311 ot_1417]', names);
    expect(canonicalPlan(nested)).toBe('(eurosidi I (fabidi)^, eurosidi II (malvidi)^)~[contested: ot_1417 ot_311]');
  });
});

describe('invarianti della copertura', () => {
  const rosales = 'legacy-0203';
  const check = (id, entry) => coverageProblems(id, entry, tree).join('\n');

  it('il file li rispetta tutti', () => {
    for (const [id, entry] of Object.entries(runtime.coverage))
      expect(coverageProblems(id, entry, tree), id).toEqual([]);
    expect(renderCoverage(runtime.coverage[rosales])).toBe('partial 3/9 family');
    expect(renderCoverage(runtime.coverage['legacy-0035'])).toBe('complete (local_clade)');
  });

  it('represented ≤ total, e complete se e solo se represented = total', () => {
    const base = runtime.coverage[rosales];
    expect(check(rosales, { ...base, represented: 10 })).toMatch(/represented > total/);
    expect(check(rosales, { ...base, status: 'complete' })).toMatch(/complete se e solo se/);
    const full = { status: 'partial', represented: 9, total: 9, childRank: 'family' };
    expect(check(rosales, full)).toMatch(/complete se e solo se/);
  });

  it('un clade anonimo è completo per local_clade, e local_clade vale solo per lui', () => {
    expect(check('legacy-0035', { status: 'partial', represented: 1, total: 2, childRank: 'order' })).toMatch(
      /clade anonimo/
    );
    expect(check(rosales, { status: 'complete', reason: 'local_clade' })).toMatch(/'local_clade' su un nodo nominato/);
  });

  it('stati non misurati con ragione e senza numeri; esempi ed elenchi coerenti', () => {
    expect(check(rosales, { status: 'unknown' })).toMatch(/senza reason/);
    expect(check(rosales, { status: 'not_applicable', reason: 'no_ott_mapping' })).toMatch(/figli infraspecifici/);
    const base = runtime.coverage[rosales];
    expect(check(rosales, { ...base, missingExamples: base.missingExamples.slice(0, 2) })).toMatch(/missingExamples/);
    expect(check(rosales, { ...base, outsideChildIds: ['legacy-0001'] })).toMatch(/non sono figli/);
    expect(check(rosales, { ...base, outsideChildIds: ['legacy-0204'], excludedChildIds: ['legacy-0204'] })).toMatch(
      /in più elenchi/
    );
    expect(check(rosales, { ...base, ranks: { family: 9 } })).toMatch(/ranks solo se misti/);
    expect(check(rosales, { ...base, childRank: 'genus', ranks: { family: 8, genus: 1 } })).toMatch(/rango prevalente/);
    // A child without any OTT taxon may be the missing one: partial only when even then the count falls short.
    const crassula = 'legacy-0164';
    const entry = { ...runtime.coverage[crassula] };
    expect(check(crassula, { ...entry, total: 3, missingExamples: ['x'] })).toMatch(/partial richiede/);
    expect(check(crassula, { ...entry, status: 'unknown', reason: 'unverified_species', total: 3 })).toMatch(
      /unverified_species richiede/
    );
  });

  it('unverified_species porta i numeri del conto, come unmatched_children', () => {
    const ginkgo = 'legacy-0013';
    expect(check(ginkgo, runtime.coverage[ginkgo])).toBe('');
    expect(renderCoverage(runtime.coverage[ginkgo])).toBe('unknown 1/104 species (unverified_species, inaffidabile)');
    expect(check(ginkgo, { status: 'unknown', reason: 'unverified_species' })).toMatch(/vanno insieme/);
    expect(check(ginkgo, { ...runtime.coverage[ginkgo], represented: 104 })).toMatch(/complete se e solo se/);
  });

  it('specie non affidabili, nulla di rappresentato perché i figli stanno altrove, e dove li colloca OTT', () => {
    const larix = 'legacy-0018';
    const lathyrus = 'legacy-0195';
    expect(renderCoverage(runtime.coverage[larix])).toBe('partial 1/20 species (inaffidabile)');
    expect(renderCoverage(runtime.coverage[lathyrus])).toBe('partial 0/190 species (inaffidabile, altrove)');
    const { countsReliable, ...withoutFlag } = runtime.coverage[larix];
    expect(countsReliable).toBe(false);
    expect(check(larix, withoutFlag)).toMatch(/countsReliable è false/);
    expect(check(rosales, { ...runtime.coverage[rosales], countsReliable: false })).toMatch(/countsReliable è false/);
    const { representedElsewhere, ...notLed } = runtime.coverage[lathyrus];
    expect(representedElsewhere).toBe(true);
    expect(check(lathyrus, notLed)).toMatch(/representedElsewhere se e solo se/);
    expect(check(lathyrus, { ...runtime.coverage[lathyrus], outsideIn: {} })).toMatch(/outsideIn non coincide/);
    expect(runtime.coverage[lathyrus].outsideIn).toEqual({ 'legacy-0196': 'Pisum' });
  });

  it('i figli che un’unità OTT riunisce sono due o più, figli contati del genitore, ciascuno una volta', () => {
    const araceae = 'legacy-0055';
    const base = runtime.coverage[araceae];
    expect(renderCoverage(base)).toBe('partial 2/8 subfamily (riuniti)');
    expect(check(araceae, { ...base, mergedChildIds: { Aroideae: ['legacy-0065'] } })).toMatch(
      /mergedChildIds con un'unità che riunisce meno di due figli/
    );
    expect(check(araceae, { ...base, mergedChildIds: { Aroideae: ['legacy-0065', 'legacy-0001'] } })).toMatch(
      /mergedChildIds con figli non contati/
    );
    expect(
      check(araceae, {
        ...base,
        mergedChildIds: { Aroideae: ['legacy-0065', 'legacy-0069'], X: ['legacy-0069', 'legacy-0056'] }
      })
    ).toMatch(/un figlio in più unità di mergedChildIds/);
    expect(check(araceae, { ...base, unmatchedChildIds: ['legacy-0069'] })).toMatch(
      /mergedChildIds con figli non contati/
    );
    expect(
      check(araceae, { status: 'unknown', reason: 'no_ott_mapping', mergedChildIds: base.mergedChildIds })
    ).toMatch(/mergedChildIds senza un conto/);
  });
});

describe('collocazioni incerte', () => {
  it('ogni taxon che si sposta, in ogni snodo dove si sposta, con il suo gruppo fratello nel sintetico', () => {
    const parents = {
      q: {
        root: {
          id: 'root',
          arms: [{ childId: 'x' }, { childId: 'y' }],
          moved: [{ taxon: 'c1', synthSister: ['x'], synthMixed: true }]
        }
      },
      p: {
        root: {
          id: 'root',
          arms: [
            {
              id: 'j1',
              arms: [{ childId: 'a' }, { childId: 'b' }],
              moved: [{ taxon: 'a1', member: 'a', synthSister: ['b'] }]
            },
            { childId: 'c' }
          ],
          moved: [
            { taxon: 'c1', member: 'c', synthSister: ['a', 'b'] },
            { taxon: 'c2', member: 'c', synthSister: ['a'] }
          ]
        }
      }
    };
    // By taxon; a taxon that moves at several junctions has one placement each, parents in id order, each saying
    // whether the synth mixes its members with its `synthSister` (M4).
    expect(uncertainPlacementsOf(parents)).toEqual({
      a1: [{ parentId: 'p', junctionRef: 'j1', member: 'a', synthSister: ['b'] }],
      c1: [
        { parentId: 'p', junctionRef: 'root', member: 'c', synthSister: ['a', 'b'] },
        { parentId: 'q', junctionRef: 'root', synthSister: ['x'], synthMixed: true }
      ],
      c2: [{ parentId: 'p', junctionRef: 'root', member: 'c', synthSister: ['a'] }]
    });
  });
});
