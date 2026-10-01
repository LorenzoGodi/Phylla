// @vitest-environment node
// Golden test: the committed recording replays to the committed files, and the committed runtime file (with its
// audit, which keeps the detail) matches the expected results for opentree16.1 / ott3.7draft3: the counts, the plan of
// every parent, the verdict of every anonymous clade and the coverage of the sanity cases.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main, parseArgs, writeAtomically } from '../review-branch-support.mjs';
import { renderPlan } from './branch-support-output.mjs';
import { buildLocalTree, displayName } from './local-tree.mjs';
import { canonicalPlan, parsePlan } from './plan-notation.mjs';
import { REPO_ROOT, disableNetwork, repoJson } from './test-support.mjs';

beforeAll(disableNetwork);

const quiet = () => {};
const RECORDING = 'data/opentree/opentree16.1+ott3.7draft3.recording.json';
const INPUTS = ['src/data/seed.json', 'src/data/scientific-review.json', RECORDING];
const roots = [];
const tempRoot = (withOutputs = false) => {
  const root = mkdtempSync(join(tmpdir(), 'phylla-branch-support-'));
  roots.push(root);
  const files = withOutputs
    ? [...INPUTS, 'src/data/branch-support.json', 'data/opentree/branch-support.audit.json']
    : INPUTS;
  for (const file of files) {
    mkdirSync(resolve(root, file, '..'), { recursive: true });
    copyFileSync(resolve(REPO_ROOT, file), resolve(root, file));
  }
  return root;
};
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const runtime = repoJson('src/data/branch-support.json');
const audit = repoJson('data/opentree/branch-support.audit.json');
const tree = buildLocalTree(repoJson('src/data/seed.json'));
const names = [...tree.nodeById.keys()].map((id) => displayName(tree, id));
const nameOf = (id) => displayName(tree, id);
const idOf = (name) => [...tree.nodeById.values()].find((node) => node.canonicalName === name).id;

// Expected plan of every parent, in the notation of `renderPlan` (arms in probe order; compared independently of
// arm order).
const EXPECTED_PLANS = `
Spermatophyta = (Gimnosperme, Angiosperme)[given]
Gimnosperme = ((Pinopsida^, Gnetopsida)~[supported], (Cycadopsida, Ginkgoopsida)[supported])[given]
Pinopsida = ((Araucariales, Cupressales)[supported], Pinales)[given]
Araucariales = (Araucariaceae, Podocarpaceae)[given]
Cupressales = ((Cupressaceae, Taxaceae)[supported], Sciadopityaceae)[given]
Cupressaceae = (Cupressus, Juniperus)[given]
Angiosperme = (Amborellales, #0035)[given]
#0035 = (Nymphaeales, #0037)[contested: pg_1242]
#0037 = (Austrobaileyales, mesangiosperme)[supported]
mesangiosperme = ((((Chloranthales, magnoliidi)[contested: ot_2116 ot_311 pg_225], monocotiledoni)~[contested: ot_2116 ot_311 ot_502 ot_859 pg_225 pg_2539 pg_2820], Ceratophyllales)~[contested: ot_2116 ot_311 ot_502 ot_859 pg_2539 pg_2820 ±ot_2304], eudicotiledoni)[given]
magnoliidi = (#0042, #0045)[given]
#0042 = (Canellales, Piperales)[contested: ot_311 pg_225]
#0045 = (Laurales, Magnoliales)[supported]
monocotiledoni = (Acorales, #0053)[given]
#0053 = (Alismatales, #0072)[supported]
Araceae = ((Aroideae, Zamioculcadoideae)[supported], Monsteroideae)[given]
Monsteroideae = (Spathiphylleae, Monstereae)[given]
Monstereae = (Monstera, Epipremnum)[given]
#0072 = (Petrosaviales, #0074)[supported]
#0074 = (#0075, #0078)[contested: ±ot_2304]
#0075 = (Dioscoreales, Pandanales)[supported]
#0078 = (Liliales, #0080^)~[contested: pg_2820]
#0080 = (Asparagales, commelinidi)~[contradicted]
Asparagales = ((((Amaryllidaceae, Asparagaceae)[supported], Asphodelaceae)[supported], Iridaceae)[contested: ot_1624], Orchidaceae)[given]
Allium = (Allium sativum, Allium cepa)[given]
Asparagaceae = ((Asparagoideae, Nolinoideae)[contested: ot_502], Agavoideae)[given]
Agavoideae = (Agave, Chlorophytum)[given]
commelinidi = (Arecales, #0119)[given]
#0119 = (Poales, #0130)~[contested: ot_311 ot_502 pg_2539 pg_588 ±ot_2304]
Poales = (Poaceae, Bromeliaceae)[given]
#0130 = (Commelinales, Zingiberales)[supported]
Zingiberales = (Musaceae, Strelitziaceae)[given]
eudicotiledoni = (Ranunculales, #0148)[given]
#0148 = (Proteales, #0150)[contested: ot_311]
#0150 = (Trochodendrales, #0152^)~[contested: ot_311]
#0152 = (Buxales, eudicotiledoni centrali)~[contradicted]
eudicotiledoni centrali = (Gunnerales, Pentapetalae^)~[given]
Pentapetalae = ((superrosidi, superasteridi^)~[contested: ot_311 ot_502 ot_535 pg_2539 pg_2820], Dilleniales)[given]
superrosidi = (Saxifragales, rosidi^)~[given]
Crassulaceae = (Kalanchoe, Crassula°)[given]
Kalanchoe = (Kalanchoe delagoensis, Kalanchoe synsepala)[given]
Crassula = {Crassula ovata, Crassula arborescens, Crassula undulatifolia?}[given]
rosidi = (Vitales, #0174)[given]
#0174 = (eurosidi I (fabidi)^, eurosidi II (malvidi)^)~[contested: ot_1417 ot_1489 ot_311]
eurosidi I (fabidi) = (Zygophyllales, #0177)[given]
#0177 = (clade COM, clade azotofissatore)~[contradicted]
clade COM = (Celastrales, #0180^)~[given]
#0180 = (Oxalidales, Malpighiales)~[contradicted]
clade azotofissatore = (Fabales, #0202^)~[given]
Faboideae = ((Laburnum, Dalbergieae)~[contested: ot_1050 ot_1828 ot_311 ±ot_2372], Fabeae)[given]
#0202 = (Rosales, #0230^)~[contradicted]
Rosales = ((Moraceae, Urticaceae)[supported], Rosaceae)[given]
Rosaceae = (Rosoideae, Maleae)[given]
Rosoideae = ((Rosa, Potentilleae)[supported], Rubus)[given]
Rubus = {Rubus idaeus, Rubus ulmifolius, Rubus fruticosus?}[given]
Maleae = (Malus, Pyrus)[given]
Urticaceae = (Pilea, Urtica)[given]
#0230 = (Cucurbitales, Fagales)~[contradicted]
Cucurbitaceae = (Cucumis, Cucurbiteae)[given]
Fagales = (Juglandaceae, Betulaceae)[given]
eurosidi II (malvidi) = (Geraniales, #0251^)~[given]
#0251 = (Myrtales, #0253^)~[contradicted]
#0253 = (Crossosomatales, #0255)~[contradicted]
#0255 = (Picramniales, #0257)~[contradicted]
#0257 = (Sapindales, #0261^)~[contradicted]
#0261 = (Huerteales, #0263)~[contradicted]
#0263 = (Brassicales, Malvales)[contested: ot_1417 ot_311]
Brassicales = (Brassicaceae, Caricaceae)[given]
Brassica = (Brassica oleracea, Brassica rapa)[given]
Malvaceae = ((Malvoideae, Bombacoideae)[supported], Byttnerioideae)[given]
Malvoideae = (Gossypium, Hibiscus)[given]
superasteridi = (Berberidopsidales, #0285^)~[given]
#0285 = (Santalales, #0287^)~[contradicted]
#0287 = (Caryophyllales, asteridi)~[contradicted]
asteridi = (Cornales, #0298^)~[given]
#0298 = (Ericales, #0313)~[contradicted]
Ericales = ((Primulaceae, Ebenaceae)[contested: ot_311], (Theaceae, Actinidiaceae)[contested: ot_311])[given]
Diospyros = (Diospyros mespiliformis, Diospyros kaki)[given]
#0313 = (euasteridi I (lamiidi)^, euasteridi II (campanulidi)^)~[supported]
euasteridi I (lamiidi) = (((Icacinales, (((Boraginales, Gentianales)~[contested: ot_1417 ot_311 ot_502 ot_535 ot_859 pg_2539 pg_2820], (Vahliales, Solanales)~[contested: ot_311 ot_502 pg_2539 ±ot_2304])~[contested: ot_1417 ot_311 ot_502 ot_535 ot_859 pg_2539 pg_2820 ±ot_2304], Lamiales)[supported])~[contested: ot_311 ±ot_2304], Garryales)~[contradicted], Metteniusales)[given]
Lamiales = (Lamiaceae, Oleaceae)[given]
Solanaceae = (Solanoideae, Nicotianoideae)[given]
Solanum = ((Solanum lycopersicum, Solanum tuberosum)[supported], Solanum melongena)[given]
euasteridi II (campanulidi) = (Aquifoliales, #0351)[given]
#0351 = (Asterales, #0357^)~[supported]
#0357 = ((((Escalloniales, Paracryphiales)~[contested: ot_311 ot_502 pg_1944 pg_2539], Dipsacales)~[contested: ot_311 ot_502 pg_1944 pg_2539], Apiales)~[contested: ot_311 ot_502 pg_1944 pg_2539], Bruniales)~[contradicted]
`;

// Expected verdict of every anonymous clade: status, then the contesting studies (± for those with results both ways),
// the number of supporting studies or the groupings the synth proposes instead, and after "dentro:" the poster taxa
// from outside the clade's context that the synth places inside it.
const EXPECTED_CLADES = `
| legacy-0035 | Angiosperme | Nymphaeales, Austrobaileyales, mesangiosperme | contested | pg_1242 |
| legacy-0037 | Angiosperme | Austrobaileyales, mesangiosperme | supported | 8 studies |
| legacy-0042 | magnoliidi | Canellales, Piperales | contested | ot_311, pg_225 |
| legacy-0045 | magnoliidi | Laurales, Magnoliales | supported | 9 studies |
| legacy-0053 | monocotiledoni | Alismatales … commelinidi (7) | supported | 8 studies |
| legacy-0072 | monocotiledoni | Petrosaviales … commelinidi (6) | supported | 8 studies |
| legacy-0074 | monocotiledoni | Dioscoreales, Pandanales, Liliales, Asparagales, commelinidi | contested | ±ot_2304 |
| legacy-0075 | monocotiledoni | Dioscoreales, Pandanales | supported | 6 studies |
| legacy-0078 | monocotiledoni | Liliales, Asparagales, commelinidi | contested | pg_2820 |
| legacy-0080 | monocotiledoni | Asparagales, commelinidi | contradicted | {Liliales, Asparagales} |
| legacy-0119 | commelinidi | Poales, Commelinales, Zingiberales | contested | ot_311, ot_502, pg_2539, pg_588, ±ot_2304 |
| legacy-0130 | commelinidi | Commelinales, Zingiberales | supported | 7 studies |
| legacy-0148 | eudicotiledoni | Proteales, Trochodendrales, Buxales, eud. centrali | contested | ot_311 |
| legacy-0150 | eudicotiledoni | Trochodendrales, Buxales, eud. centrali | contested | ot_311 |
| legacy-0152 | eudicotiledoni | Buxales, eud. centrali | contradicted | {Trochodendrales, Buxales} |
| legacy-0174 | rosidi | fabidi, malvidi | contested | ot_1417, ot_1489, ot_311 |
| legacy-0177 | eurosidi I (fabidi) | clade COM, clade azotofissatore | contradicted | dentro: Picramniales, Sapindales, Huerteales, Brassicales, Malvales |
| legacy-0180 | clade COM | Oxalidales, Malpighiales | contradicted | {Celastrales, Malpighiales} dentro: Sapindales, Huerteales, Brassicales, Malvales |
| legacy-0202 | clade azotofissatore | Rosales, Cucurbitales, Fagales | contradicted | {Fabales, Fagales} |
| legacy-0230 | clade azotofissatore | Cucurbitales, Fagales | contradicted | {Rosales, Cucurbitales}, {Fabales, Fagales} |
| legacy-0251 | eurosidi II (malvidi) | Myrtales … Malvales (7) | contradicted | {Geraniales, Crossosomatales} dentro: eurosidi I (fabidi) |
| legacy-0253 | eurosidi II (malvidi) | Crossosomatales … Malvales (6) | contradicted | {Myrtales … Malvales}, {Geraniales, Crossosomatales} dentro: eurosidi I (fabidi) |
| legacy-0255 | eurosidi II (malvidi) | Picramniales, Sapindales, Huerteales, Brassicales, Malvales | contradicted | dentro: clade COM |
| legacy-0257 | eurosidi II (malvidi) | Sapindales, Huerteales, Brassicales, Malvales | contradicted | dentro: Oxalidales |
| legacy-0261 | eurosidi II (malvidi) | Huerteales, Brassicales, Malvales | contradicted | {Sapindales, Brassicales, Malvales} dentro: Oxalidales |
| legacy-0263 | eurosidi II (malvidi) | Brassicales, Malvales | contested | ot_1417, ot_311 |
| legacy-0285 | superasteridi | Santalales, Caryophyllales, asteridi | contradicted | {Berberidopsidales, asteridi} dentro: superrosidi |
| legacy-0287 | superasteridi | Caryophyllales, asteridi | contradicted | {Santalales, Caryophyllales}, {Berberidopsidales, asteridi} dentro: superrosidi |
| legacy-0298 | asteridi | Ericales, lamiidi, campanulidi | contradicted | {Cornales, Ericales} |
| legacy-0313 | asteridi | lamiidi, campanulidi | supported | 10 studies |
| legacy-0351 | euasteridi II (campanulidi) | Asterales, Escalloniales, Bruniales, Apiales, Paracryphiales, Dipsacales | supported | 7 studies |
| legacy-0357 | euasteridi II (campanulidi) | Escalloniales, Bruniales, Apiales, Paracryphiales, Dipsacales | contradicted | {Asterales, Escalloniales, Apiales, Paracryphiales, Dipsacales} |
`;

describe('replica della registrazione', () => {
  it('main({mode: replay, check: true}) non trova differenze', async () => {
    const result = await main({ mode: 'replay', check: true, log: quiet });
    expect(result.exitCode).toBe(0);
    expect(result.diff).toEqual([]);
  }, 300_000);

  it('due repliche consecutive scrivono file identici a quelli salvati', async () => {
    const root = tempRoot();
    const first = await main({ mode: 'replay', root, log: quiet });
    expect(first.exitCode).toBe(0);
    const runtimeText = readFileSync(resolve(root, 'src/data/branch-support.json'), 'utf8');
    const auditText = readFileSync(resolve(root, 'data/opentree/branch-support.audit.json'), 'utf8');
    expect(runtimeText).toBe(readFileSync(resolve(REPO_ROOT, 'src/data/branch-support.json'), 'utf8'));
    expect(auditText).toBe(readFileSync(resolve(REPO_ROOT, 'data/opentree/branch-support.audit.json'), 'utf8'));
    const second = await main({ mode: 'replay', root, log: quiet });
    expect(second.exitCode).toBe(0);
    expect(readFileSync(resolve(root, 'src/data/branch-support.json'), 'utf8')).toBe(runtimeText);
    expect(readFileSync(resolve(root, 'data/opentree/branch-support.audit.json'), 'utf8')).toBe(auditText);
  }, 400_000);

  it('una modifica di un carattere al file di runtime fa fallire il controllo con il diff per genitore', async () => {
    const root = tempRoot(true);
    const path = resolve(root, 'src/data/branch-support.json');
    const text = readFileSync(path, 'utf8');
    writeFileSync(path, text.replace('"supportingStudies":["ot_2116"', '"supportingStudies":["ot_2117"'));
    const lines = [];
    const result = await main({ mode: 'replay', check: true, root, log: (line) => lines.push(line) });
    expect(result.exitCode).toBe(1);
    expect(result.diff.some((line) => line.startsWith('genitore '))).toBe(true);
    expect(lines.join('\n')).toMatch(/Controllo fallito/);
  }, 300_000);

  it('un cambio di release durante l’esecuzione esce con 4 e non scrive nulla', async () => {
    const root = tempRoot();
    let calls = 0;
    const result = await main({
      mode: 'replay',
      root,
      log: quiet,
      wrapClient: (client) => ({
        ...client,
        about: async () => {
          const about = await client.about();
          return calls++ === 0 ? about : { ...about, synthCreatedAt: '2031-01-01 00:00:00' };
        }
      })
    });
    expect(result.exitCode).toBe(4);
    expect(existsSync(resolve(root, 'src/data/branch-support.json'))).toBe(false);
    expect(existsSync(resolve(root, 'data/opentree/branch-support.audit.json'))).toBe(false);
  }, 300_000);

  it('il controllo ignora soltanto la data della registrazione', async () => {
    const otherDay = await main({
      mode: 'replay',
      check: true,
      log: quiet,
      wrapClient: (client) => ({ ...client, recordedOn: () => '2026-10-15' })
    });
    expect(otherDay.exitCode).toBe(0);
    expect(otherDay.diff).toEqual([]);
    expect(otherDay.runtime.provider.recordedOn).toBe('2026-10-15');
  }, 300_000);

  it('un’intestazione della registrazione diversa dalla release registrata esce con 3', async () => {
    const root = tempRoot();
    const path = resolve(root, RECORDING);
    const recording = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify({ ...recording, synthId: 'opentree16.2', taxonomyVersion: 'ott9.9' }));
    const result = await main({ mode: 'replay', root, log: quiet });
    expect(result.exitCode).toBe(3);
    expect(existsSync(resolve(root, 'src/data/branch-support.json'))).toBe(false);
  }, 300_000);

  it('--tier2=off è solo diagnostico: non scrive e non può fare da controllo', async () => {
    const root = tempRoot();
    const lines = [];
    const result = await main({ mode: 'replay', tier2: 'off', root, log: (line) => lines.push(line) });
    expect(result.exitCode).toBe(0);
    expect(existsSync(resolve(root, 'src/data/branch-support.json'))).toBe(false);
    expect(lines.join('\n')).toMatch(/solo diagnostica/);
    const check = await main({ mode: 'replay', tier2: 'off', check: true, root, log: quiet });
    expect(check.exitCode).toBe(2);
  }, 300_000);

  it('la scrittura è tutta o niente: un errore a metà rimette i file precedenti', () => {
    const root = tempRoot();
    const [first, second] = ['a.json', 'b.json'].map((name) => resolve(root, name));
    writeFileSync(first, 'vecchio a');
    writeFileSync(second, 'vecchio b');
    let renames = 0;
    const failing = (from, to) => {
      // Fail on the fourth rename: a.json is already replaced, b.json has just been moved to its backup.
      if (++renames === 4) throw new Error('disco pieno');
      return renameSync(from, to);
    };
    expect(() =>
      writeAtomically(
        [
          [first, 'nuovo a'],
          [second, 'nuovo b']
        ],
        { rename: failing }
      )
    ).toThrow('disco pieno');
    expect(readFileSync(first, 'utf8')).toBe('vecchio a');
    expect(readFileSync(second, 'utf8')).toBe('vecchio b');
    expect(readdirSync(root).filter((name) => /\.(tmp|bak)-/.test(name))).toEqual([]);
    writeAtomically([
      [first, 'nuovo a'],
      [second, 'nuovo b']
    ]);
    expect(readFileSync(second, 'utf8')).toBe('nuovo b');
  });

  it('un albero sintetico diverso all’avvio esce con 3 e non scrive nulla', async () => {
    const root = tempRoot();
    rmSync(resolve(root, RECORDING));
    const answers = {
      '/tree_of_life/about': { synth_id: 'opentree17.0', taxonomy_version: '3.7draft3', date_created: 'x' },
      '/taxonomy/about': { source: 'ott3.7draft3', version: '3.7' }
    };
    const transport = {
      fetch: async (url) => {
        const body = answers[Object.keys(answers).find((path) => url.endsWith(path))];
        if (!body) throw new Error(`richiesta inattesa ${url}`);
        return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) };
      },
      sleep: async () => {}
    };
    const result = await main({ mode: 'record', root, transport, log: quiet });
    expect(result.exitCode).toBe(3);
    expect(existsSync(resolve(root, 'src/data/branch-support.json'))).toBe(false);
    expect(existsSync(resolve(root, RECORDING))).toBe(false);
  }, 60_000);
});

describe('risultati attesi per opentree16.1', () => {
  it('conteggi', () => {
    expect(runtime.counts).toEqual({
      parents: 86,
      clades: 32,
      // Three more dashed forks after the botanical review: #0177 and #0255 (contradicted by taxa from outside their
      // context) and Icacinales beside the core lamiids (no supporter samples it but Zuntini et al. 2024, mixed).
      junctions: { total: 115, solid: 74, dashed: 41, rakes: 2 },
      // Garryales with the core lamiids is contradicted by Aquifoliales, from outside the lamiids.
      innerJunctionStatuses: { contested: 16, contradicted: 1, supported: 12 },
      cladeStatuses: { contested: 9, contradicted: 15, supported: 8 },
      children: { coherent: 180, entangled_nested: 20, entangled_unresolved: 1, unplaced: 2 },
      // Vitales is complete once Leeaceae counts as Vitaceae (APG IV).
      coverage: { complete: 56, partial: 167, not_applicable: 4, unknown: 22 }
    });
    expect(runtime.provider).toMatchObject({ synthId: 'opentree16.1', taxonomyVersion: 'ott3.7draft3' });
    expect(runtime.input.seedTopologySha256).toBe(repoJson('src/data/scientific-review.json').input.sha256);
  });

  it('le quattro risoluzioni registrate a mano sono riprodotte', () => {
    // The audit keeps each junction's children (`leafIds`) and its source trees.
    const byName = (name) =>
      audit.parents[Object.values(runtime.parents).find((record) => record.parentName === name).parentId];
    const inner = (record) => record.root.arms.flatMap((arm) => (arm.childId ? [] : [arm, ...inner({ root: arm })]));
    const describe = (junction) => ({
      members: junction.leafIds.map(nameOf),
      status: junction.status,
      stroke: junction.stroke,
      supporting: junction.evidence.supportingStudies,
      contesting: junction.evidence.contestingTrees.map((c) => c.tree)
    });
    expect(inner(byName('Pinopsida')).map(describe)).toEqual([
      {
        members: ['Araucariales', 'Cupressales'],
        status: 'supported',
        stroke: 'solid',
        supporting: ['ot_2116', 'ot_3073', 'pg_1242', 'pg_225', 'pg_2820', 'pg_412'],
        contesting: []
      }
    ]);
    expect(inner(byName('Cupressales')).map(describe)).toEqual([
      {
        members: ['Cupressaceae', 'Taxaceae'],
        status: 'supported',
        stroke: 'solid',
        supporting: ['ot_2116', 'ot_3073', 'pg_225', 'pg_412'],
        contesting: []
      }
    ]);
    const ericales = inner(byName('Ericales')).map(describe);
    expect(ericales.map((j) => j.members)).toEqual([
      ['Primulaceae', 'Ebenaceae'],
      ['Theaceae', 'Actinidiaceae']
    ]);
    // Contested by Zanne et al. 2013 alone against four supporting studies: solid.
    for (const junction of ericales) {
      expect(junction).toMatchObject({
        status: 'contested',
        stroke: 'solid',
        supporting: ['ot_2304', 'ot_502', 'pg_2539', 'pg_2661'],
        contesting: ['ot_311@tree1']
      });
    }
    const solanum = inner(byName('Solanum'));
    expect(solanum.map(describe)).toEqual([
      {
        members: ['Solanum lycopersicum', 'Solanum tuberosum'],
        status: 'supported',
        stroke: 'solid',
        supporting: ['ot_1003', 'ot_311'],
        contesting: []
      }
    ]);
    expect(solanum[0].evidence.supportingTrees).toEqual(['ot_1003@Tr100305', 'ot_311@tree1']);
    expect(runtime.studies.ot_311.shortLabel).toBe('Zanne et al. 2013');
    expect(runtime.studies.ot_1003.shortLabel).toBe('Särkinen et al. 2013');
  });

  it('l’evidenza completa dello snodo Ericales jac7ec8f9 sta nell’audit, il file di runtime ne tiene gli studi', () => {
    const slim = runtime.parents['legacy-0299'].root.arms.find((arm) => arm.id === 'jac7ec8f9');
    expect(slim.evidence).toEqual({
      supportingStudies: ['ot_2304', 'ot_502', 'pg_2539', 'pg_2661'],
      contestingStudies: ['ot_311'],
      unsampledUnits: []
    });
    const junction = audit.parents['legacy-0299'].root.arms.find((arm) => arm.id === 'jac7ec8f9');
    expect(junction.evidence).toEqual({
      synthNodeIds: ['mrcaott650ott1254', 'mrcaott650ott8984'],
      supportingTrees: ['ot_2304@tree2', 'ot_2304@tree4', 'ot_502@tree1', 'pg_2539@tree6294', 'pg_2661@tree6198'],
      unsampledUnits: [],
      contestingTrees: [
        {
          tree: 'ot_311@tree1',
          witness: 'node45218',
          inside: ['legacy-0303', 'legacy-0307', 'legacy-0310'],
          excluded: ['legacy-0300'],
          tier2: 'done'
        }
      ],
      supportingStudies: ['ot_2304', 'ot_502', 'pg_2539', 'pg_2661'],
      contestingStudies: ['ot_311'],
      mixedStudies: [],
      candidateTrees: 8,
      uninformativeTrees: 2,
      silentTrees: 0
    });
  });

  it('lamiidi: Metteniusales | (Garryales | (Icacinales | lamiidi principali)), tutti incerti', () => {
    const record = audit.parents['legacy-0314'];
    expect(runtime.parents['legacy-0314'].root).toMatchObject({ status: 'given', stroke: 'solid', shape: 'fork' });
    const [icacinales, metteniusales, garryales, vahliales] = [
      'legacy-0315',
      'legacy-0316',
      'legacy-0317',
      'legacy-0325'
    ];
    expect(record.children[vahliales]).toMatchObject({
      integrity: 'coherent',
      placedVia: ['type_family'],
      typeFamilies: [{ localId: vahliales, name: 'Vahliaceae', ottId: 23372, synthNode: 'ott23372' }]
    });
    // Icacinales is anchored at its own clade beside the core lamiids, not at the clade that also holds Garryales.
    expect(record.children[icacinales]).toMatchObject({
      integrity: 'coherent',
      placedVia: ['broken_core'],
      cores: [{ localId: icacinales, synthNode: 'mrcaott101831ott110770', share: 0.8052 }]
    });
    expect(record.root.arms.map((arm) => arm.childId ?? 'junction')).toEqual(['junction', metteniusales]);
    const [withGarryales] = record.root.arms;
    // Among the lamiids alone a cluster, one supporting study (ot_2304) against one contesting study (ot_311); but the
    // synth puts Aquifoliales, a campanulid, beside Garryales inside its MRCA: contradicted, as dashed as before.
    expect(withGarryales).toMatchObject({ status: 'contradicted', stroke: 'dashed', shape: 'fork' });
    expect(withGarryales.mixedWith).toEqual([idOf('Aquifoliales')]);
    expect(withGarryales.withinParent).toEqual({ status: 'contested' });
    expect(withGarryales.outsideParent).toMatchObject({ anchors: [expect.any(String)], loose: [] });
    expect(runtime.parents['legacy-0314'].root.arms[0]).toMatchObject({
      status: 'contradicted',
      stroke: 'dashed',
      mixedWith: [idOf('Aquifoliales')]
    });
    expect(withGarryales.arms.map((arm) => arm.childId ?? 'junction')).toEqual(['junction', garryales]);
    expect(withGarryales.evidence.supportingStudies).toEqual(['ot_2304']);
    expect(withGarryales.evidence.contestingTrees).toEqual([
      expect.objectContaining({ tree: 'ot_311@tree1', excluded: [garryales], tier2: 'done' })
    ]);
    const [withIcacinales] = withGarryales.arms;
    // Zuntini et al. 2024 (ot_2304) has trees on both sides and counts on neither: four supporting studies against
    // one, but only Zuntini samples Icacinales and Metteniusales, so the grouping is dashed (APG IV leaves the order of
    // Icacinales, Metteniusales and Garryales open).
    expect(withIcacinales).toMatchObject({ status: 'contested', stroke: 'dashed', shape: 'fork' });
    expect(withIcacinales.arms[0]).toEqual({ childId: icacinales });
    expect(withIcacinales.evidence).toMatchObject({
      supportingStudies: ['ot_502', 'ot_535', 'pg_2539', 'pg_2820'],
      contestingStudies: ['ot_311'],
      mixedStudies: ['ot_2304'],
      unsampledUnits: [icacinales, metteniusales]
    });
    expect(withIcacinales.evidence.supportingTrees).toContain('ot_2304@tree4');
    const rakes = [];
    const walk = (junction) => {
      if (junction.shape === 'rake') rakes.push(junction.id);
      junction.arms.filter((arm) => !arm.childId).forEach(walk);
    };
    walk(record.root);
    expect(rakes).toEqual([]);
  });

  it('#0177 (clade COM, clade azotofissatore): il sintetico mette le malvidi dentro, accanto a COM', () => {
    // Within the fabids alone the pair is a cluster, but Open Tree places COM among the malvids (the plastid-versus-
    // nuclear conflict of Sun et al. 2015): the MRCA of COM and the nitrogen-fixing clade holds these malvid orders.
    const malvids = ['Picramniales', 'Sapindales', 'Huerteales', 'Brassicales', 'Malvales'];
    expect(runtime.clades['legacy-0177']).toEqual({ status: 'contradicted', mixedWith: malvids.map(idOf) });
    expect(runtime.parents['legacy-0177'].root).toMatchObject({ status: 'contradicted', stroke: 'dashed' });
    expect(runtime.parents['legacy-0177'].root.evidence).toBeUndefined();
    const verdict = audit.clades['legacy-0177'];
    expect(verdict.outsideContext).toMatchObject({ mrca: 'mrcaott2ott371', loose: [] });
    // What the context alone said stays in the audit: contested by Wickett et al. 2014 (ot_2116), which sees Populus.
    expect(verdict.withinContext).toMatchObject({ kind: 'cluster', status: 'contested' });
    expect(verdict.withinContext.evidence.supportingStudies).toHaveLength(8);
    expect(verdict.withinContext.evidence.contestingTrees).toEqual([
      {
        tree: 'ot_2116@tree1',
        witness: 'node155',
        inside: ['legacy-0176', 'legacy-0190'],
        excluded: ['legacy-0178'],
        tier2: 'done'
      }
    ]);
    // The same cause contradicts the malvid groups that leave COM (#0255) or Oxalidales (#0257) out.
    expect(runtime.clades['legacy-0255']).toEqual({ status: 'contradicted', mixedWith: [idOf('clade COM')] });
    expect(runtime.clades['legacy-0257']).toEqual({ status: 'contradicted', mixedWith: [idOf('Oxalidales')] });
    // Malpighiales, broken in the synth and topmost in its unit, is anchored at its majority core as well as at its
    // named descendants (Euphorbieae and below), so a Populus tip counts for it.
    expect(runtime.parents['legacy-0180'].children['legacy-0185']).toEqual({ integrity: 'coherent' });
    expect(audit.parents['legacy-0180'].children['legacy-0185']).toMatchObject({
      anchorLocalIds: ['legacy-0185', 'legacy-0187', 'legacy-0188', 'legacy-0189'],
      placedVia: ['taxon', 'broken_core'],
      cores: [{ localId: 'legacy-0185', synthNode: 'mrcaott345ott55887', share: 1 }]
    });
  });

  it('Asparagales: il gruppo senza Orchidaceae è contestato da ot_1624, che unisce Iridaceae alle orchidee', () => {
    const junction = audit.parents['legacy-0081'].root.arms.find((arm) => arm.id === 'j1ff4ea29');
    // Seven supporting studies against ot_1624 alone: solid.
    expect(junction).toMatchObject({ status: 'contested', stroke: 'solid' });
    expect(junction.evidence.supportingStudies).toHaveLength(7);
    expect(junction.evidence.contestingTrees).toEqual([
      {
        tree: 'ot_1624@Tr85668',
        witness: 'Tn12609977',
        inside: ['legacy-0082', 'legacy-0104'],
        excluded: ['legacy-0087', 'legacy-0093'],
        tier2: 'done'
      }
    ]);
    // The Asparagales core was computed again once the Liliales core was known (it held it through Streptopus).
    expect(audit.global.recomputedCores).toEqual([
      { localId: 'legacy-0081', round: 1, before: 'mrcaott334ott1439', after: 'mrcaott334ott3355' }
    ]);
    expect(audit.global.impureCores).toEqual([]);
  });

  it('Monstereae: l’id OTT che include Spathiphyllum è messo da parte, decidono Monstera ed Epipremnum', () => {
    const record = Object.values(runtime.parents).find((item) => item.parentName === 'Monsteroideae');
    const monstereae = record.childIds.find((id) => nameOf(id) === 'Monstereae');
    expect(record.children[monstereae].integrity).toBe('coherent');
    expect(record.root).toMatchObject({ status: 'given', stroke: 'solid', unresolvedMembers: [], nestedMembers: [] });
    expect(audit.parents[record.parentId].units[monstereae].setAside).toEqual(['ott61088']);
  });

  it('ogni piano coincide con quello atteso (a meno dell’ordine dei bracci)', () => {
    const expected = new Map(
      EXPECTED_PLANS.trim()
        .split('\n')
        .map((line) => [line.slice(0, line.indexOf(' = ')), line.slice(line.indexOf(' = ') + 3)])
    );
    expect(expected.size).toBe(86);
    for (const record of Object.values(runtime.parents)) {
      const line = renderPlan(record, tree);
      const title = line.slice(0, line.indexOf(' = '));
      expect(expected.has(title), title).toBe(true);
      expect(canonicalPlan(parsePlan(line.slice(title.length + 3), names)), title).toBe(
        canonicalPlan(parsePlan(expected.get(title), names))
      );
    }
  });

  it('ogni verdetto di clade anonimo coincide con quello atteso', () => {
    const rows = EXPECTED_CLADES.trim()
      .split('\n')
      .map((line) =>
        line
          .split('|')
          .map((cell) => cell.trim())
          .filter(Boolean)
      );
    expect(rows).toHaveLength(32);
    const groups = (text) => [...text.matchAll(/\{([^}]*)\}/g)].map((match) => match[1].split(', '));
    for (const [id, , , status, extra] of rows) {
      const verdict = runtime.clades[id];
      // The clade's evidence is its root's, in the runtime file too.
      const evidence = runtime.parents[id].root.evidence;
      expect(verdict.status, id).toBe(status);
      const full = audit.clades[id].evidence;
      expect(evidence, id).toEqual(
        full && {
          supportingStudies: full.supportingStudies,
          contestingStudies: full.contestingStudies,
          unsampledUnits: full.unsampledUnits,
          ...(full.mixedStudies.length ? { mixedStudies: full.mixedStudies } : {})
        }
      );
      const contesting = [
        ...(evidence?.contestingStudies ?? []),
        ...(evidence?.mixedStudies ?? []).map((study) => `±${study}`)
      ];
      if (status === 'contested') expect(contesting.join(', '), id).toBe(extra);
      if (status === 'supported') expect(`${evidence.supportingStudies.length} studies`, id).toBe(extra);
      if (status === 'contradicted') {
        const inside = extra.includes('dentro: ') ? extra.slice(extra.indexOf('dentro: ') + 8).split(', ') : [];
        expect((verdict.mixedWith ?? []).map(nameOf), id).toEqual(inside);
        const mine = (verdict.synthAlternatives ?? []).map((alternative) => alternative.units.map(nameOf));
        const theirs = groups(extra);
        expect(mine, id).toHaveLength(theirs.length);
        for (const group of theirs) {
          // "{Myrtales … Malvales}" abbreviates a longer group by its first and last unit.
          const [first, last] = group.length === 1 && group[0].includes(' … ') ? group[0].split(' … ') : [];
          const match = first
            ? mine.some((units) => units[0] === first && units.at(-1) === last && units.length > 2)
            : mine.some((units) => [...units].sort().join('|') === [...group].sort().join('|'));
          expect(match, `${id} {${group.join(', ')}}`).toBe(true);
        }
      }
    }
  });

  it('studi contestanti sulle 25 affermazioni contestate, e quelli con risultati in entrambi i sensi', () => {
    const counts = {};
    const mixed = {};
    let claims = 0;
    const note = (evidence) => {
      claims++;
      for (const study of evidence.contestingStudies) counts[study] = (counts[study] ?? 0) + 1;
      for (const study of evidence.mixedStudies ?? []) mixed[study] = (mixed[study] ?? 0) + 1;
    };
    const visit = (junction, isRoot) => {
      if (!isRoot && junction.status === 'contested') note(junction.evidence);
      junction.arms.filter((arm) => !arm.childId).forEach((arm) => visit(arm, false));
    };
    for (const record of Object.values(runtime.parents)) visit(record.root, true);
    for (const [id, verdict] of Object.entries(runtime.clades))
      if (verdict.status === 'contested') note(runtime.parents[id].root.evidence);
    // #0177, #0255, #0257 and Garryales with the core lamiids are contradicted now: 29 contested claims before the
    // botanical review.
    expect(claims).toBe(25);
    expect(counts).toMatchObject({ ot_311: 20, ot_502: 11, pg_2539: 10, pg_2820: 6, ot_1417: 4, ot_2116: 3 });
    expect(counts.ot_2089).toBeUndefined();
    // Zuntini et al. 2024 has trees on both sides of six groupings, Cai et al. 2024 of one: they count on neither.
    expect(mixed).toEqual({ ot_2304: 6, ot_2372: 1 });
    expect(counts.ot_2304).toBeUndefined();
    expect(runtime.studies.ot_2304.shortLabel).toBe('Zuntini et al. 2024');
    expect(runtime.studies.ot_2372.shortLabel).toBe('Cai et al. 2024');
  });
});

describe('copertura del child-set (ott3.7draft3)', () => {
  const coverageOf = (name) => runtime.coverage[idOf(name)];
  const evidenceOf = (name) => audit.coverage[idOf(name)].evidence;
  const namesOf = (ids) => ids.map(nameOf);

  it('un record per ogni genitore con figli; i cladi anonimi sono completi per costruzione', () => {
    const parents = [...tree.nodeById.keys()].filter((id) => tree.children(id).length);
    expect(Object.keys(runtime.coverage).sort()).toEqual(parents.sort());
    expect(parents).toHaveLength(249);
    for (const id of tree.branchIds)
      expect(runtime.coverage[id], id).toEqual({ status: 'complete', reason: 'local_clade' });
  });

  it('stati senza segno: le ragioni attese, e i numeri solo se il conto è stato fatto', () => {
    const byReason = {};
    for (const [id, entry] of Object.entries(runtime.coverage)) {
      if (entry.status !== 'unknown' && entry.status !== 'not_applicable') continue;
      if (entry.reason === 'unverified_species') expect(entry.total, id).toBeGreaterThan(entry.represented);
      else expect(entry.total, id).toBeUndefined();
      (byReason[`${entry.status}/${entry.reason}`] ??= []).push(nameOf(id));
    }
    expect(byReason).toEqual({
      'unknown/no_ott_mapping': [
        'Eukaryota',
        'Viridiplantae',
        'Streptophyta',
        'Monsteroideae',
        'Spathiphylleae',
        'Zamioculcadoideae',
        'Ficeae',
        'Cereinae',
        'Salviinae'
      ],
      'unknown/synonym_above_tip_rank': ['Cycadopsida', 'Faboideae'],
      // OTT's Ginkgoopsida, Pinopsida and Gnetopsida are fossil or merged containers without living children.
      'unknown/no_comparable_children': ['Ginkgoopsida', 'Pinopsida', 'Gnetopsida'],
      'not_applicable/infraspecific_children': [
        'Oryza sativa',
        'Oryza sativa subsp. japonica',
        'Cucurbita maxima',
        'Cereus forbesii'
      ],
      // Every missing species is known only to name lists: fossils and synonyms from GBIF (see below).
      'unknown/unverified_species': ['Ginkgo', 'Carica'],
      // OTT has no taxon for these clades: the lowest one holding their members also holds other taxa of the poster.
      'unknown/no_exclusive_ott_taxon': [
        'eudicotiledoni',
        'superrosidi',
        'rosidi',
        'clade COM',
        'clade azotofissatore',
        'superasteridi'
      ]
    });
  });

  it('i genitori completi, e tutti gli altri nominati misurati parziali', () => {
    const complete = Object.entries(runtime.coverage)
      .filter(([id, entry]) => entry.status === 'complete' && tree.nodeById.get(id).kind !== 'branch')
      .map(([id, entry]) => `${nameOf(id)} ${entry.represented}/${entry.total}`);
    expect(complete).toEqual([
      'Spermatophyta 2/2',
      'Gimnosperme 4/4',
      'Ginkgoales 1/1',
      'Ginkgoaceae 1/1',
      'Pinales 1/1',
      'Araucariales 2/2',
      'Cupressales 3/3',
      'Angiosperme 4/4',
      'mesangiosperme 9/9',
      'magnoliidi 4/4',
      'monocotiledoni 3/3',
      'Zamioculcas 1/1',
      'Allieae 1/1',
      'commelinidi 4/4',
      'Phoeniceae 1/1',
      'eudicotiledoni centrali 2/2',
      'Pentapetalae 9/9',
      // Leeaceae is part of Vitaceae in APG IV.
      'Vitales 1/1',
      'eurosidi I (fabidi) 8/8',
      'eurosidi II (malvidi) 8/8',
      'asteridi 4/4',
      'euasteridi I (lamiidi) 8/8',
      'Nicotianeae 1/1',
      'euasteridi II (campanulidi) 7/7'
    ]);
    const partial = Object.values(runtime.coverage).filter((entry) => entry.status === 'partial');
    expect(partial).toHaveLength(167);
    for (const entry of partial) expect(entry.represented).toBeLessThan(entry.total);
  });

  it('Spermatofite e gimnosperme: complete senza i fossili e i contenitori vuoti di OTT', () => {
    expect(coverageOf('Spermatophyta')).toEqual({
      status: 'complete',
      represented: 2,
      total: 2,
      childRank: 'class',
      ranks: { class: 1, 'no rank': 1 }
    });
    expect(evidenceOf('Spermatophyta').excludedUnits).toEqual({ barren: 2, not_otu: 1, placeholder_name: 1 });
    // Gimnosperme is Acrogymnospermae: its four subclasses, once Ginkgophyta and Gnetophyta (no rank) are expanded
    // into their children, which are fossil or empty.
    expect(coverageOf('Gimnosperme')).toEqual({ status: 'complete', represented: 4, total: 4, childRank: 'subclass' });
    expect(evidenceOf('Gimnosperme').ott).toEqual({ ottId: 5296507, name: 'Acrogymnospermae', via: 'descendant_lca' });
    expect(evidenceOf('Gimnosperme').expanded.map((unit) => unit.name)).toEqual(['Gnetophyta', 'Ginkgophyta']);
    expect(coverageOf('Angiosperme')).toMatchObject({ status: 'complete', represented: 4, total: 4 });
    expect(evidenceOf('Angiosperme').ott.name).toBe('Magnoliopsida');
  });

  it('Ginkgo e Carica: nessun segno per i fossili e i sinonimi che OTT non segna', () => {
    // Ginkgoites, Chiropteris, Nagrenia and Nehvizdyella are fossil genera, and Karkeniaceae, Umaltolepidaceae,
    // Yimaiaceae and Schmeissneriaceae fossil families, known only to GBIF (and IRMNG) and not flagged `extinct`.
    expect(coverageOf('Ginkgoaceae')).toEqual({ status: 'complete', represented: 1, total: 1, childRank: 'genus' });
    expect(evidenceOf('Ginkgoaceae').excludedUnits).toMatchObject({ no_ncbi_source: 4 });
    expect(coverageOf('Ginkgoales')).toEqual({ status: 'complete', represented: 1, total: 1, childRank: 'family' });
    expect(evidenceOf('Ginkgoales').excludedUnits).toEqual({ barren: 1, no_ncbi_source: 4, suppressed_from_synth: 7 });
    // 103 of the 104 species are fossils known only to GBIF (and IRMNG): only Ginkgo biloba has an NCBI record.
    expect(coverageOf('Ginkgo')).toMatchObject({
      status: 'unknown',
      reason: 'unverified_species',
      represented: 1,
      total: 104,
      childRank: 'species'
    });
    expect(evidenceOf('Ginkgo')).toMatchObject({ missing: 103, unverifiedMissing: 103 });
    // Carica has a single species since Vasconcellea was split off again; the other five are names from GBIF.
    expect(coverageOf('Carica')).toMatchObject({ status: 'unknown', reason: 'unverified_species', total: 6 });
    expect(evidenceOf('Carica')).toMatchObject({ missing: 5, unverifiedMissing: 5 });
  });

  it('Rosoideae e Potentilleae: i generi senza tribù o sottotribù in OTT (incertae sedis) contano', () => {
    // Rosa, Rubus and Filipendula are Rosoideae outside any tribe; the poster draws Rosa and Rubus.
    expect(coverageOf('Rosoideae')).toEqual({
      status: 'partial',
      represented: 3,
      total: 6,
      childRank: 'genus',
      ranks: { genus: 3, tribe: 3 },
      missingExamples: ['Colurieae', 'Sanguisorbeae', 'Filipendula']
    });
    expect(evidenceOf('Rosoideae').children[idOf('Rosa')].units).toEqual([{ ottId: 259066, name: 'Rosa' }]);
    // Potentilla, Ivesia, Horkelia and Horkeliella are outside any subtribe; Duchesnea is empty in the synthesis.
    expect(coverageOf('Potentilleae')).toEqual({
      status: 'partial',
      represented: 1,
      total: 5,
      childRank: 'genus',
      ranks: { genus: 4, subtribe: 1 },
      missingExamples: ['Potentilla', 'Horkeliella', 'Horkelia', 'Ivesia']
    });
    expect(evidenceOf('Potentilleae').excludedUnits).toEqual({ barren: 2, empty_in_synth: 1, was_container: 1 });
  });

  it('famiglie: le sottofamiglie, non i generi fossili, ibridi o lasciati accanto a esse dalle liste di nomi', () => {
    const numbers = (name) => {
      const { represented, total, childRank } = coverageOf(name);
      return `${represented}/${total} ${childRank}`;
    };
    expect(
      ['Orchidaceae', 'Poaceae', 'Asteraceae', 'Rosaceae', 'Asparagaceae', 'Pinaceae'].map((name) => numbers(name))
    ).toEqual(['1/5 subfamily', '1/12 subfamily', '1/15 subfamily', '2/3 subfamily', '3/6 subfamily', '1/11 genus']);
    expect(coverageOf('Rosaceae').missingExamples).toEqual(['Dryadoideae']);
    expect(evidenceOf('Rosaceae').excludedUnits).toMatchObject({ no_ncbi_source: 18 });
  });

  it('Rosales, Solanum e le lamiidi', () => {
    expect(coverageOf('Rosales')).toEqual({
      status: 'partial',
      represented: 3,
      total: 9,
      childRank: 'family',
      missingExamples: ['Rhamnaceae', 'Ulmaceae', 'Cannabaceae', 'Elaeagnaceae', 'Dirachmaceae']
    });
    // Names with a slash (`Solanum nigrum/americanum`) are either-or identifications, not species.
    expect(coverageOf('Solanum')).toMatchObject({
      status: 'partial',
      represented: 3,
      total: 1626,
      childRank: 'species',
      ranks: { species: 1625, subgenus: 1 }
    });
    // Vahliales is a barren order in OTT: it counts through its type family, as in the anchors.
    expect(coverageOf('euasteridi I (lamiidi)')).toEqual({
      status: 'complete',
      represented: 8,
      total: 8,
      childRank: 'order',
      ranks: { order: 7, family: 1 }
    });
    expect(evidenceOf('euasteridi I (lamiidi)').children[idOf('Vahliales')].units).toEqual([
      { ottId: 23372, name: 'Vahliaceae' }
    ]);
    // Core_Lamiales and higher_core_Lamiales (no rank) are expanded: 24 units, not 5.
    expect(coverageOf('Lamiales')).toMatchObject({ status: 'partial', represented: 2, total: 24 });
  });

  it('rosidi: OTT non ha un taxon, perché le sue rosids non comprendono Vitales', () => {
    expect(coverageOf('rosidi')).toEqual({ status: 'unknown', reason: 'no_exclusive_ott_taxon' });
    expect(evidenceOf('rosidi').lca).toEqual({ ottId: 5316182, name: 'Pentapetalae' });
    expect(evidenceOf('rosidi').holds).toContain(idOf('Dilleniales'));
  });

  it('figli fuori dal genitore, esclusi dal conto o senza taxon OTT', () => {
    const lists = {};
    for (const [id, entry] of Object.entries(runtime.coverage)) {
      for (const key of ['outsideChildIds', 'excludedChildIds', 'unmatchedChildIds'])
        if (entry[key]) lists[`${nameOf(id)} ${key}`] = namesOf(entry[key]);
    }
    expect(lists).toEqual({
      'Spathiphyllum unmatchedChildIds': ['Spathiphyllum ???'],
      // OTT places Philodendreae in Philodendroideae.
      'Aroideae outsideChildIds': ['Philodendreae'],
      'Philodendron unmatchedChildIds': ['Philodendron ???'],
      'Dracaena unmatchedChildIds': ['Dracaena reflexa var. angustifolia "marginata"'],
      'Crassula unmatchedChildIds': ['Crassula undulatifolia'],
      // Lathyrus oleraceus is Pisum sativum in OTT.
      'Lathyrus outsideChildIds': ['Lathyrus oleraceus'],
      // Fragaria × ananassa is a hybrid.
      'Fragaria excludedChildIds': ['Fragaria x ananassa'],
      'Rubus unmatchedChildIds': ['Rubus fruticosus']
    });
    expect(coverageOf('Aroideae')).toMatchObject({ status: 'partial', represented: 0, total: 10 });
  });
});

describe('copertura secondo APG IV e conti affidabili (revisione botanica)', () => {
  const coverageOf = (name) => runtime.coverage[idOf(name)];
  const evidenceOf = (name) => audit.coverage[idOf(name)].evidence;

  it('le famiglie che APG IV include in un’altra non mancano: Asparagales, Vitales, Caryophyllales', () => {
    // Hyacinthaceae and Laxmanniaceae are Asparagaceae (Scilloideae, Lomandroideae): 14 families, not 16.
    expect(coverageOf('Asparagales')).toMatchObject({ status: 'partial', represented: 5, total: 14 });
    expect(coverageOf('Asparagales').missingExamples).not.toContain('Hyacinthaceae');
    expect(evidenceOf('Asparagales').excludedUnits).toMatchObject({ apg_sunk: 2 });
    expect(coverageOf('Vitales')).toEqual({ status: 'complete', represented: 1, total: 1, childRank: 'family' });
    expect(evidenceOf('Vitales').excludedUnits).toEqual({ apg_sunk: 1 });
    // Chenopodiaceae is Amaranthaceae.
    expect(coverageOf('Caryophyllales')).toMatchObject({ represented: 1, total: 33 });
    expect(coverageOf('Caryophyllales').missingExamples).not.toContain('Chenopodiaceae');
  });

  it('un figlio che il poster mostra altrove non manca: Spathiphyllum non manca alle Monstereae', () => {
    expect(coverageOf('Monstereae')).toMatchObject({ status: 'partial', represented: 2, total: 11 });
    expect(coverageOf('Monstereae').missingExamples).not.toContain('Spathiphyllum');
    expect(evidenceOf('Monstereae').shownElsewhere).toEqual([
      { ottId: 679343, name: 'Spathiphyllum', localId: idOf('Spathiphyllum') }
    ]);
    // Zamioculcas, which OTT files in Caladieae, does not show Caladium and its relatives: Caladieae still counts.
    expect(coverageOf('Aroideae')).toMatchObject({ represented: 0, total: 10 });
    expect(coverageOf('Aroideae').missingExamples[0]).toBe('Caladieae');
  });

  it('i notogeneri (`x Sorbaronia`) non contano fra i generi', () => {
    // OTT writes a nothogenus with a leading `x `, which no flag marks as a hybrid.
    expect(coverageOf('Cupressaceae')).toMatchObject({ represented: 2, total: 30, childRank: 'genus' });
    expect(evidenceOf('Cupressaceae').excludedUnits).toMatchObject({ hybrid_name: 1 });
    expect(coverageOf('Maleae')).toMatchObject({ represented: 2, total: 35, childRank: 'genus' });
    expect(evidenceOf('Maleae').excludedUnits).toMatchObject({ hybrid_name: 3 });
    expect(coverageOf('Asphodeloideae')).toMatchObject({ represented: 1, total: 18, childRank: 'genus' });
    expect(coverageOf('Aeridinae')).toMatchObject({ represented: 1, total: 79, childRank: 'genus' });
    expect(evidenceOf('Aeridinae').excludedUnits).toMatchObject({ hybrid_name: 5 });
    for (const name of ['Cupressaceae', 'Maleae', 'Asphodeloideae', 'Aeridinae'])
      expect(
        coverageOf(name).missingExamples.filter((unit) => unit.startsWith('x ')),
        name
      ).toEqual([]);
  });

  it('i conti di specie non sono affidabili: niente rapporto né esempi, ma il segno resta', () => {
    for (const name of ['Larix', 'Laburnum', 'Strelitzia', 'Solanum'])
      expect(coverageOf(name), name).toMatchObject({ status: 'partial', childRank: 'species', countsReliable: false });
    // A genus whose only species is in the poster says so plainly.
    expect(coverageOf('Zamioculcas')).toEqual({ status: 'complete', represented: 1, total: 1, childRank: 'species' });
    // Above species rank the count stands.
    expect(coverageOf('Rosales').countsReliable).toBeUndefined();
    const species = Object.values(runtime.coverage).filter((entry) => entry.countsReliable === false);
    expect(species).toHaveLength(56);
  });

  it('nulla di rappresentato perché OTT colloca altrove i figli: prima il disaccordo, con dove li colloca', () => {
    expect(coverageOf('Lathyrus')).toMatchObject({
      represented: 0,
      outsideChildIds: [idOf('Lathyrus oleraceus')],
      outsideIn: { [idOf('Lathyrus oleraceus')]: 'Pisum' },
      representedElsewhere: true
    });
    expect(coverageOf('Aroideae')).toMatchObject({
      outsideIn: { [idOf('Philodendreae')]: 'Philodendroideae' },
      representedElsewhere: true
    });
    const led = Object.entries(runtime.coverage).filter(([, entry]) => entry.representedElsewhere);
    expect(led.map(([id]) => nameOf(id))).toEqual(['Aroideae', 'Lathyrus']);
  });
});

describe('argomenti della riga di comando', () => {
  it('legge le opzioni della riga di comando e ignora il separatore `--` inoltrato da pnpm', () => {
    expect(parseArgs(['--', '--synth=opentree16.2', '--no-resume', '--concurrency=3', '--tier2=off'])).toEqual({
      synth: 'opentree16.2',
      resume: false,
      concurrency: 3,
      tier2: 'off'
    });
    expect(parseArgs(['--mode=replay', '--check'])).toEqual({ mode: 'replay', check: true });
  });

  it('un argomento errato esce con 2', () => {
    for (const argv of [
      ['--mode=live'],
      ['--max-requests=0'],
      ['--tier2=maybe'],
      ['--sconosciuto'],
      ['--check=false'],
      ['--no-resume=x']
    ]) {
      expect(() => parseArgs(argv)).toThrow(expect.objectContaining({ exitCode: 2 }));
    }
  });

  it('--synth diverso dalla release della revisione esce con 3 prima di ogni richiesta, senza stack', async () => {
    const root = tempRoot();
    const lines = [];
    const result = await main({ mode: 'replay', synth: 'opentree16.2', root, log: (line) => lines.push(line) });
    expect(result.exitCode).toBe(3);
    expect(existsSync(resolve(root, 'src/data/branch-support.json'))).toBe(false);
    expect(lines.join('\n')).toMatch(/Errore \(3\): --synth=opentree16\.2 diverso/);
    expect(lines.join('\n')).not.toMatch(/\n\s+at /);
  });
});
