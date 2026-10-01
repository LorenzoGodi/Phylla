// Verifies against the Open Tree synthetic tree how every group of local children splits, measures against the Open
// Tree Taxonomy how much of each parent's children the poster shows (coverage), and writes
// src/data/branch-support.json (runtime), data/opentree/branch-support.audit.json (audit) and the recording used
// for offline replay. See README («Ordine dei rami»).
//
//   node scripts/review-branch-support.mjs [--mode=record|replay] [--check] [--synth=<id>] [--recording=<path>]
//     [--no-resume] [--concurrency=<n>] [--max-requests=<n>] [--max-bytes=<n>] [--tier2=on|off]
//
// `--tier2=off` is diagnostic only: it shows what Open Tree's node annotations alone would say and writes nothing.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildAudit,
  buildRecording,
  buildRuntime,
  diffOutputs,
  recordingHashOf,
  RECORDING_FORMAT,
  serializeRecording,
  serializeRuntime,
  validateAudit,
  validateRuntime,
  withoutRecordedOn
} from './lib/branch-support-output.mjs';
import { canonicalJson } from './lib/canonical-json.mjs';
import { PipelineError, ReleaseMismatchError, createDevCache } from './lib/http.mjs';
import { displayName } from './lib/local-tree.mjs';
import { createClient, createRecorder } from './lib/opentree-client.mjs';
import { API_BASE, filesBase } from './lib/policy.mjs';
import { runPipeline } from './lib/stages.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULTS = Object.freeze({
  mode: 'record',
  check: false,
  synth: null,
  recording: null,
  resume: true,
  concurrency: 2,
  maxRequests: 3000,
  maxBytes: 250_000_000,
  tier2: 'on'
});

class ArgumentError extends PipelineError {
  constructor(message) {
    super(message, 2);
  }
}

/** Parses CLI arguments into options for `main`. */
export function parseArgs(argv) {
  const options = {};
  const positiveInt = (name, value) => {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n <= 0) throw new ArgumentError(`--${name} richiede un intero positivo`);
    return n;
  };
  for (const arg of argv) {
    // `pnpm <script> -- --flag` forwards the separator itself.
    if (arg === '--') continue;
    const [flag, value] = arg.includes('=')
      ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
      : [arg, null];
    switch (flag) {
      case '--mode':
        if (value !== 'record' && value !== 'replay') throw new ArgumentError('--mode deve essere record o replay');
        options.mode = value;
        break;
      case '--check':
        if (value != null) throw new ArgumentError('--check non accetta un valore');
        options.check = true;
        break;
      case '--synth':
        if (!value) throw new ArgumentError('--synth richiede un identificativo');
        options.synth = value;
        break;
      case '--recording':
        if (!value) throw new ArgumentError('--recording richiede un percorso');
        options.recording = value;
        break;
      case '--no-resume':
        if (value != null) throw new ArgumentError('--no-resume non accetta un valore');
        options.resume = false;
        break;
      case '--concurrency':
        options.concurrency = positiveInt('concurrency', value);
        break;
      case '--max-requests':
        options.maxRequests = positiveInt('max-requests', value);
        break;
      case '--max-bytes':
        options.maxBytes = positiveInt('max-bytes', value);
        break;
      case '--tier2':
        if (value !== 'on' && value !== 'off') throw new ArgumentError('--tier2 deve essere on o off');
        options.tier2 = value;
        break;
      default:
        throw new ArgumentError(`Argomento sconosciuto: ${arg}`);
    }
  }
  return options;
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const pretty = (value) => `${JSON.stringify(value, null, 2)}\n`;

/**
 * Writes all files or none: every file goes to `*.tmp-<pid>` first; the current files are moved to
 * `*.bak-<pid>` and the new ones renamed into place. If any step fails, the previous files are put back.
 */
export function writeAtomically(files, { rename = renameSync } = {}) {
  const staged = [];
  try {
    for (const [path, text] of files) {
      mkdirSync(dirname(path), { recursive: true });
      const tmp = `${path}.tmp-${process.pid}`;
      writeFileSync(tmp, text);
      staged.push({ tmp, path, backup: `${path}.bak-${process.pid}`, hadOld: existsSync(path) });
    }
  } catch (error) {
    for (const { tmp } of staged) rmSync(tmp, { force: true });
    throw error;
  }
  const done = [];
  try {
    for (const entry of staged) {
      if (entry.hadOld) rename(entry.path, entry.backup);
      done.push(entry);
      rename(entry.tmp, entry.path);
      entry.placed = true;
    }
  } catch (error) {
    for (const entry of done.reverse()) {
      if (entry.placed || !entry.hadOld) rmSync(entry.path, { force: true });
      if (entry.hadOld) renameSync(entry.backup, entry.path);
    }
    for (const { tmp } of staged) rmSync(tmp, { force: true });
    throw error;
  }
  for (const entry of staged) if (entry.hadOld) rmSync(entry.backup, { force: true });
}

const sameRuntime = (a, b) => canonicalJson(withoutRecordedOn(a)) === canonicalJson(withoutRecordedOn(b));
const withoutRequests = (audit) => {
  if (!audit) return audit;
  const rest = { ...audit };
  delete rest.requests;
  return rest;
};

/**
 * Runs the pipeline. Returns `{exitCode, runtime?, audit?, recording?, diff?}`; never calls `process.exit`.
 * Extra options for tests: `root`, `transport`, `log`, `write` (false = never write), `wrapClient`.
 */
export async function main(input = {}) {
  const options = { ...DEFAULTS, ...input };
  const root = options.root ?? REPO_ROOT;
  const log = options.log ?? ((message) => process.stderr.write(`${message}\n`));
  const paths = {
    seed: resolve(root, 'src/data/seed.json'),
    review: resolve(root, 'src/data/scientific-review.json'),
    runtime: resolve(root, 'src/data/branch-support.json'),
    audit: resolve(root, 'data/opentree/branch-support.audit.json')
  };
  try {
    if (options.tier2 === 'off' && options.check) {
      throw new PipelineError('--tier2=off è solo diagnostico e non può verificare i file salvati', 2);
    }
    const seed = readJson(paths.seed);
    const review = readJson(paths.review);
    const reviewSynth = review.providers?.openTree?.syntheticTreeVersion;
    // `--synth` only asserts the release: the seed, the review and this file must describe the same one.
    if (options.synth && options.synth !== reviewSynth) {
      throw new ReleaseMismatchError(
        `--synth=${options.synth} diverso dalla release della revisione scientifica (${reviewSynth}): eseguire prima \`pnpm review:scientific\``
      );
    }
    const synthId = reviewSynth;
    const taxonomyVersion = review.providers?.openTree?.taxonomyVersion;
    paths.recording = options.recording
      ? resolve(root, options.recording)
      : resolve(root, `data/opentree/${synthId}+${taxonomyVersion}.recording.json`);

    let recording = null;
    if (options.mode === 'replay') {
      if (!existsSync(paths.recording)) throw new PipelineError(`Registrazione assente: ${paths.recording}`, 7);
      recording = readJson(paths.recording);
      if (recording.format !== RECORDING_FORMAT) throw new PipelineError('Formato di registrazione sconosciuto', 1);
    }
    const recorder = options.mode === 'record' ? createRecorder() : null;
    const cache =
      options.mode === 'record' && !options.transport
        ? createDevCache(resolve(root, `.cache/opentree/${synthId}+${taxonomyVersion}`), { read: options.resume })
        : null;
    const baseClient = createClient({
      transport: options.mode === 'replay' ? 'replay' : (options.transport ?? 'live'),
      recording,
      cache,
      recorder,
      synthId,
      budget: { maxRequests: options.maxRequests, maxBytes: options.maxBytes },
      concurrency: options.concurrency,
      log
    });
    const client = options.wrapClient ? options.wrapClient(baseClient) : baseClient;
    const started = Date.now();
    const result = await runPipeline({
      seed,
      review,
      client,
      synth: synthId,
      tier2: options.tier2,
      concurrency: options.concurrency,
      recording,
      log
    });
    for (const warning of result.warnings) log(`Avviso: ${warning}`);
    if (options.mode === 'replay') {
      // The recording's header must describe the release its own /about answers pinned.
      const header = {
        api: recording.api,
        files: recording.files,
        synth: recording.synthId,
        ott: recording.taxonomyVersion
      };
      const pinned = {
        api: API_BASE,
        files: filesBase(result.pin.synthId),
        synth: result.pin.synthId,
        ott: result.pin.taxonomyVersion
      };
      if (canonicalJson(header) !== canonicalJson(pinned)) {
        throw new ReleaseMismatchError(
          `L’intestazione della registrazione (${canonicalJson(header)}) non coincide con la release registrata (${canonicalJson(pinned)})`
        );
      }
    }

    const recordedOn = client.recordedOn();
    const requests = options.mode === 'replay' ? (recording.requests ?? {}) : sortStats(client.stats);
    const recordingOut =
      options.mode === 'replay'
        ? recording
        : buildRecording(result, { entries: recorder.entries(), recordedOn, requests });
    const runtime = buildRuntime(result, { recordedOn, recordingSha256: recordingHashOf(recordingOut) });
    const audit = buildAudit(result, runtime, { requests });
    const problems = [...validateRuntime(runtime, result.tree), ...validateAudit(audit, runtime)];
    if (problems.length) throw new PipelineError(`Il file generato non è valido:\n  ${problems.join('\n  ')}`, 1);

    const previous = existsSync(paths.runtime) ? readJson(paths.runtime) : null;
    const diff = diffOutputs(previous, runtime, result.tree);
    log(summaryOf(runtime, client, Date.now() - started, { audit, tree: result.tree }));

    if (options.check) {
      const committedAudit = existsSync(paths.audit) ? readJson(paths.audit) : null;
      const runtimeSame = previous && sameRuntime(previous, runtime);
      const auditSame =
        committedAudit && canonicalJson(withoutRequests(committedAudit)) === canonicalJson(withoutRequests(audit));
      if (runtimeSame && auditSame) {
        log('Controllo superato: i file salvati coincidono con il ricalcolo.');
        return { exitCode: 0, runtime, audit, recording: recordingOut, diff };
      }
      log('Controllo fallito: i file salvati differiscono dal ricalcolo.');
      if (!runtimeSame) {
        if (previous && previous.contentSha256 !== runtime.contentSha256) {
          log(`  contentSha256 salvato ${previous.contentSha256}, ricalcolato ${runtime.contentSha256}`);
        }
        for (const line of diff.length ? diff : ['  (differenza fuori da genitori, cladi e copertura)']) log(line);
      }
      if (!auditSame) log('  il file di audit differisce');
      return { exitCode: 1, runtime, audit, recording: recordingOut, diff };
    }

    if (options.tier2 === 'off') log('--tier2=off: esecuzione solo diagnostica, nessun file scritto.');
    else if (options.write !== false) {
      const files = [
        [paths.runtime, serializeRuntime(runtime)],
        [paths.audit, pretty(audit)]
      ];
      if (options.mode === 'record') files.push([paths.recording, serializeRecording(recordingOut)]);
      writeAtomically(files);
      log(`Scritti ${files.map(([path]) => path.replace(`${root}/`, '')).join(', ')}`);
    }
    if (diff.length) {
      log(`Differenze rispetto al file precedente (${diff.length} righe):`);
      for (const line of diff.slice(0, 200)) log(line);
    } else log('Nessuna differenza rispetto al file precedente.');
    return { exitCode: 0, runtime, audit, recording: recordingOut, diff };
  } catch (error) {
    const exitCode = error instanceof PipelineError ? error.exitCode : 1;
    // An expected failure (network, release, budget, replay…) is reported by its message; anything else is a bug.
    log(`Errore (${exitCode}): ${error instanceof PipelineError ? error.message : (error?.stack ?? error)}`);
    return { exitCode, error };
  }
}

function sortStats(stats) {
  return Object.fromEntries(
    Object.keys(stats)
      .sort()
      .map((key) => [key, { ...stats[key], latencyMs: Math.round(stats[key].latencyMs) }])
  );
}

function summaryOf(runtime, client, elapsedMs, { audit, tree }) {
  const { counts } = runtime;
  const list = (object) =>
    Object.entries(object)
      .map(([key, n]) => `${key} ${n}`)
      .join(', ');
  const network = Object.values(client.stats).reduce((sum, s) => sum + s.network, 0);
  const requests = Object.values(client.stats).reduce((sum, s) => sum + s.requests, 0);
  // Studies with results both ways (they count on neither side), by the groupings they appear in (drawn junctions and
  // the rejected ones they absorbed), and the inner junctions with taxa from outside their parent inside them.
  const mixed = {};
  let innerOutside = 0;
  // F1: forks whose arms no few taxa that move explain (dashed for it).
  let armsMixed = 0;
  const visit = (junction) => {
    if (junction.reasons.includes('arms_mixed')) armsMixed++;
    for (const study of junction.evidence?.mixedStudies ?? []) mixed[study] = (mixed[study] ?? 0) + 1;
    for (const grouping of junction.dissolved ?? [])
      for (const study of grouping.mixedStudies ?? []) mixed[study] = (mixed[study] ?? 0) + 1;
    if (junction.mixedWith) innerOutside++;
    for (const arm of junction.arms) if (!arm.childId) visit(arm);
  };
  for (const record of Object.values(runtime.parents)) visit(record.root);
  const coverage = Object.values(runtime.coverage);
  const outside = Object.values(runtime.clades).filter((verdict) => verdict.mixedWith).length;
  return [
    `Riepilogo (${runtime.provider.synthId} / ${runtime.provider.taxonomyVersion}, ${client.mode}):`,
    `  genitori ${counts.parents}, cladi ${counts.clades}`,
    `  snodi ${counts.junctions.total}: continui ${counts.junctions.solid}, tratteggiati ${counts.junctions.dashed}, pettini ${counts.junctions.rakes} (raggruppamenti respinti e dissolti ${counts.junctions.dissolved})`,
    `  posizioni incerte: ${Object.keys(runtime.uncertainPlacements).length} taxa che si spostano; ${armsMixed} biforcazioni con bracci mescolati`,
    `  snodi interni: ${list(counts.innerJunctionStatuses)} (${innerOutside} con taxa esterni al genitore)`,
    `  cladi anonimi: ${list(counts.cladeStatuses)} (${outside} con taxa esterni al contesto)`,
    `  studi in entrambi i sensi: ${Object.keys(mixed).length ? list(mixed) : 'nessuno'}`,
    `  figli: ${list(counts.children)}`,
    `  copertura: ${list(counts.coverage)}`,
    `  conti di specie non affidabili ${coverage.filter((entry) => entry.countsReliable === false).length}, ` +
      `nulla di rappresentato perché i figli stanno altrove ${coverage.filter((entry) => entry.representedElsewhere).length}, ` +
      `figli riuniti da OTT in un'unità ${coverage.filter((entry) => entry.mergedChildIds).length}`,
    ...tiesOf(audit, tree),
    `  richieste ${requests} (di rete ${network}), ${(elapsedMs / 1000).toFixed(1)} s`
  ].join('\n');
}

/** Why `chooseMoves` settled a tie, as the summary says it. */
const TIE_RULES = {
  kept_together: 'il sintetico tiene insieme i suoi taxa',
  moves_elsewhere: 'i suoi taxa si spostano già altrove'
};

/**
 * F1: the ties between equally small sets of taxa that move, for the lead: one line per conflict, with every set, and
 * the one a rule chose and why, or none. From the audit's junctions (an anonymous clade's outsiders are its root's).
 */
function tiesOf(audit, tree) {
  const names = (ids) => ids.map((id) => displayName(tree, id)).join(' + ');
  const lines = [];
  let settled = 0;
  const visit = (parentId, junction) => {
    for (const moves of junction.moves ?? []) {
      if (moves.sets.length < 2) continue;
      if (moves.chosen) settled++;
      const outcome = moves.chosen ? `${names(moves.chosen)}, perché ${TIE_RULES[moves.rule]}` : 'nessuno: tratteggio';
      const kind = moves.kind === 'nesting' ? 'annidamento' : 'taxa esterni';
      lines.push(
        `    ${displayName(tree, parentId)}/${junction.id} (${kind}): ${moves.sets.map(names).join(' | ')} → ${outcome}`
      );
    }
    for (const arm of junction.arms) if (!arm.childId) visit(parentId, arm);
  };
  for (const [parentId, record] of Object.entries(audit.parents)) visit(parentId, record.root);
  if (!lines.length) return ['  pareggi tra taxa che si spostano: nessuno'];
  return [
    `  pareggi tra taxa che si spostano: ${settled} decisi da una regola, ${lines.length - settled} senza scelta`,
    ...lines
  ];
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(error.exitCode ?? 2);
  }
  const { exitCode } = await main(options);
  process.exit(exitCode);
}
