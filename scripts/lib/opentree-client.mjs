// Open Tree client: live (with dev cache and recorder), replay (recording only) or a fake transport for tests.
// Every method returns projections (§7.3), the same objects in live and replay mode.
import { canonicalJson, compareCodeUnits, legacyHash, sha256, sha256Canonical } from './canonical-json.mjs';
import {
  BudgetError,
  HttpStatusError,
  PinMismatchError,
  ReplayMissError,
  UnknownIdsError,
  createLimiter,
  fetchWithRetry
} from './http.mjs';
import { API_BASE, TAXONOMY_KEY, filesBase } from './policy.mjs';

export const USER_AGENT = 'phylla-branch-support/1';
const CHUNK = 100;

/** Node ids: `ott<n>` numerically first, then any other id (mrca…) by code unit. */
export function compareNodeIds(a, b) {
  const ma = /^ott(\d+)$/.exec(a);
  const mb = /^ott(\d+)$/.exec(b);
  if (ma && mb) return Number(ma[1]) - Number(mb[1]);
  if (ma) return -1;
  if (mb) return 1;
  return compareCodeUnits(a, b);
}

/**
 * Key of a request. `as` names an alternative projection of the same answer (`status`): the dev cache shares the raw
 * answer (keyed without it), the recording keeps one entry per projection.
 */
export const requestKey = ({ method, url, body, as }) =>
  sha256Canonical({ method, url, body: body ?? null, ...(as ? { as } : {}) });

/** A source tree, not the taxonomy, says something about a raw `node_info` element (§4.5.1). */
const informativeElement = (element) =>
  ['supported_by', 'partial_path_of', 'terminal', 'conflicts_with', 'resolves'].some((field) =>
    Object.keys(element[field] ?? {}).some((key) => !TAXONOMY_KEY.test(key))
  );

const sortedKeys = (object) => Object.keys(object ?? {}).sort(compareCodeUnits);

// ---------- projections (shared by live and replay) ----------
export const projections = {
  about: (body) => ({
    synthId: body.synth_id,
    taxonomyVersion: body.taxonomy_version,
    synthCreatedAt: body.date_created,
    filteredFlags: [...(body.filtered_flags ?? [])],
    numSourceTrees: body.num_source_trees,
    numSourceStudies: body.num_source_studies,
    metadataSha256: legacyHash(body)
  }),
  taxonomyAbout: (body) => ({ source: body.source, version: body.version, metadataSha256: legacyHash(body) }),
  tnrs: (body) => ({
    taxonomySource: body.taxonomy?.source ?? null,
    results: (body.results ?? []).map((result) => ({
      name: result.name,
      matches: (result.matches ?? []).map((match) => ({
        ott_id: match.taxon?.ott_id ?? null,
        name: match.taxon?.name ?? null,
        is_synonym: match.is_synonym === true,
        score: match.score,
        is_approximate_match: match.is_approximate_match === true,
        is_suppressed: match.taxon?.is_suppressed === true
      }))
    }))
  }),
  nodeInfoElement: (element) => {
    const out = {
      query: element.query ?? null,
      node_id: element.node_id ?? null,
      num_tips: element.num_tips ?? null,
      broken: element.broken === true,
      error: element.error ?? null,
      synth_id: element.synth_id ?? null,
      taxon: element.taxon
        ? { ott_id: element.taxon.ott_id ?? null, name: element.taxon.name ?? null, rank: element.taxon.rank ?? null }
        : null,
      supported_by: sortedKeys(element.supported_by),
      partial_path_of: sortedKeys(element.partial_path_of),
      resolves: sortedKeys(element.resolves),
      terminal: sortedKeys(element.terminal),
      conflicts_with: {}
    };
    for (const tree of sortedKeys(element.conflicts_with)) {
      const nodes = element.conflicts_with[tree];
      out.conflicts_with[tree] = [...new Set(Array.isArray(nodes) ? nodes : [nodes])]
        .map(String)
        .sort(compareCodeUnits);
    }
    return out;
  },
  /** Only what the pipeline reads: the taxon's flags (barren orders) and, for its children, what the cores need. */
  taxonInfo: (body) => ({
    ott_id: body.ott_id,
    name: body.name ?? null,
    rank: body.rank ?? null,
    flags: [...(body.flags ?? [])],
    is_suppressed_from_synth: body.is_suppressed_from_synth === true,
    source: body.source ?? null,
    children: (body.children ?? []).map((child) => ({
      ott_id: child.ott_id,
      name: child.name ?? null,
      is_suppressed_from_synth: child.is_suppressed_from_synth === true
    }))
  }),
  /** Slim `node_info` element for the members of a core: synth state, tips and whether a source tree places it. */
  nodeStatusElement: (element) => ({
    query: element.query ?? null,
    node_id: element.node_id ?? null,
    num_tips: element.num_tips ?? null,
    broken: element.broken === true,
    error: element.error ?? null,
    synth_id: element.synth_id ?? null,
    informative: informativeElement(element)
  }),
  inducedSubtree: (body) => ({ newick: body.newick, broken: body.broken ?? {} }),
  findStudies: (body) => {
    const study = body.matched_studies?.[0];
    if (!study) return null;
    const year = Number(study['ot:studyYear']);
    return {
      reference: study['ot:studyPublicationReference']?.trim() || null,
      year: Number.isSafeInteger(year) && year > 0 ? year : null,
      doi: study['ot:studyPublication']?.trim() || null
    };
  },
  studyMeta: (body) => {
    const nexml = body.nexml ?? body;
    const year = Number(nexml['^ot:studyYear']);
    const publication = nexml['^ot:studyPublication'];
    const doi = typeof publication === 'string' ? publication : publication?.['@href'];
    return {
      reference: nexml['^ot:studyPublicationReference']?.trim() || null,
      year: Number.isSafeInteger(year) && year > 0 ? year : null,
      doi: doi?.trim() || null
    };
  }
};

/** Collects the recorded API responses (projections) of one run. */
export function createRecorder() {
  const entries = new Map();
  return {
    add(entry) {
      if (!entries.has(entry.key)) entries.set(entry.key, entry);
    },
    entries: () => [...entries.values()].sort((a, b) => compareCodeUnits(a.key, b.key))
  };
}

const utcDate = (iso) => (iso ? String(iso).slice(0, 10) : null);

/**
 * @param {object} options
 * @param {'live'|'replay'|{fetch: Function, sleep?: Function}} options.transport
 * @param {object} [options.recording] parsed recording (replay)
 * @param {object} [options.cache] dev cache (live/fake only)
 * @param {object} [options.recorder]
 */
export function createClient({
  transport = 'live',
  recording = null,
  cache = null,
  recorder = null,
  synthId,
  budget = { maxRequests: 2500, maxBytes: 250_000_000 },
  concurrency = 2,
  minIntervalMs = 100,
  timeouts = { api: 60_000, files: 300_000 },
  maxRetries = 5,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
  clock = () => new Date().toISOString(),
  log = () => {}
} = {}) {
  const replay = transport === 'replay';
  const fetchImpl = replay ? null : transport === 'live' ? globalThis.fetch : transport.fetch;
  const doSleep = typeof transport === 'object' && transport.sleep ? transport.sleep : sleep;
  const limiter = createLimiter({ concurrency, minIntervalMs, sleep: doSleep, now });
  const replayEntries = new Map((recording?.entries ?? []).map((entry) => [entry.key, entry]));
  let pin = null;
  const stats = {};
  const usage = { network: 0, bytes: 0, firstFetchedAt: null };

  const bump = (endpoint, fields) => {
    const s = (stats[endpoint] ??= { requests: 0, network: 0, bytes: 0, latencyMs: 0 });
    for (const [key, value] of Object.entries(fields)) s[key] += value;
  };
  const noteFetched = (fetchedAt) => {
    if (fetchedAt && (!usage.firstFetchedAt || fetchedAt < usage.firstFetchedAt)) usage.firstFetchedAt = fetchedAt;
  };

  /**
   * Raw request through dev cache → network. Returns `{…record, fromCache}`. Nothing is stored here: `accepted`
   * stores an answer only after its caller has parsed and accepted it.
   */
  async function raw({ endpoint, method, url, key, body, useCache, files }) {
    if (replay) throw new ReplayMissError({ key, method, url, body });
    if (useCache && cache) {
      const hit = cache.get(key);
      if (hit) {
        bump(endpoint, { requests: 1, bytes: hit.bytes ?? hit.text.length });
        noteFetched(hit.fetchedAt);
        return { ...hit, fromCache: true };
      }
    }
    if (usage.network >= budget.maxRequests) {
      throw new BudgetError(`Superato il limite di ${budget.maxRequests} richieste`);
    }
    usage.network++;
    const started = now();
    const fetchedAt = clock();
    const result = await limiter(() =>
      fetchWithRetry({
        fetchImpl,
        sleep: doSleep,
        method,
        url,
        body: method === 'POST' ? body : undefined,
        headers:
          method === 'POST'
            ? { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT }
            : { 'User-Agent': USER_AGENT },
        timeoutMs: files ? timeouts.files : timeouts.api,
        maxRetries,
        onRetry: ({ attempt, reason }) => log(`  nuovo tentativo ${attempt + 1} per ${url} (${reason})`)
      })
    );
    const bytes = Buffer.byteLength(result.text);
    const latencyMs = Math.max(0, now() - started);
    usage.bytes += bytes;
    bump(endpoint, { requests: 1, network: 1, bytes, latencyMs });
    noteFetched(fetchedAt);
    if (usage.bytes > budget.maxBytes) throw new BudgetError(`Superato il limite di ${budget.maxBytes} byte scaricati`);
    return {
      key,
      method,
      url,
      status: result.status,
      fetchedAt,
      bytes,
      latencyMs,
      text: result.text,
      fromCache: false
    };
  }

  /**
   * One request whose answer `interpret(response)` reads as `{cacheable, …}`. Only a fresh answer it accepts goes to
   * the dev cache, so an error page, a truncated body or a wrong shape is never replayed by a resumed run; a cached
   * answer it rejects (left by an older version) is fetched once more from the network.
   */
  async function accepted(request, interpret) {
    let response = await raw(request);
    let outcome = interpret(response);
    if (response.fromCache && !outcome.cacheable) {
      log(`  risposta in cache non valida per ${request.url}: nuova richiesta`);
      response = await raw({ ...request, useCache: false });
      outcome = interpret(response);
    }
    if (request.useCache && cache && outcome.cacheable && !response.fromCache) {
      const { key, method, url, status, fetchedAt, bytes, latencyMs, text } = response;
      cache.put(key, { key, method, url, status, fetchedAt, bytes, latencyMs, text, body: request.body });
    }
    return { response, outcome };
  }

  const parseJson = (text) => {
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch {
      return { ok: false };
    }
  };
  const unknownIdsOf = (status, parsed) =>
    status === 400 && parsed.ok && parsed.value?.unknown && typeof parsed.value.unknown === 'object'
      ? Object.fromEntries(sortedKeys(parsed.value.unknown).map((id) => [id, String(parsed.value.unknown[id])]))
      : null;

  /**
   * JSON API call → projection, recorded (unless `record: false`). Every final answer is recorded, failures
   * included (`projection: null`, `failure: message`), so a replay raises exactly the error the live run raised.
   */
  async function api(endpoint, path, body, project, { useCache = true, record = true, method = 'POST', as } = {}) {
    const url = `${API_BASE}${path}`;
    const cacheKey = requestKey({ method, url, body });
    const key = requestKey({ method, url, body, as });
    if (replay) {
      const entry = replayEntries.get(key);
      if (!entry || !record) throw new ReplayMissError({ key, method, url, body });
      bump(endpoint, { requests: 1 });
      if (entry.status === 400 && entry.projection?.unknown) throw new UnknownIdsError(entry.projection.unknown);
      if (entry.failure != null) throw new HttpStatusError(method, url, entry.status, entry.failure);
      if (entry.status !== 200) throw new HttpStatusError(method, url, entry.status, canonicalJson(entry.projection));
      return entry.projection;
    }
    const { response, outcome } = await accepted({ endpoint, method, url, key: cacheKey, body, useCache }, (answer) => {
      const parsed = parseJson(answer.text);
      const unknown = unknownIdsOf(answer.status, parsed);
      if (unknown) return { cacheable: true, unknown };
      if (answer.status !== 200) return { cacheable: false, failure: answer.text.slice(0, 300) };
      if (!parsed.ok) return { cacheable: false, failure: `risposta non JSON: ${answer.text.slice(0, 200)}` };
      try {
        return { cacheable: true, projection: project(parsed.value) };
      } catch (error) {
        if (error instanceof HttpStatusError) return { cacheable: false, failure: error.message };
        throw error;
      }
    });
    const base = { key, method, url, body, status: response.status, rawSha256: sha256(response.text) };
    if (outcome.unknown) {
      if (record) recorder?.add({ ...base, projection: { unknown: outcome.unknown } });
      throw new UnknownIdsError(outcome.unknown);
    }
    if (outcome.failure != null) {
      if (record) recorder?.add({ ...base, projection: null, failure: outcome.failure });
      throw new HttpStatusError(method, url, response.status, outcome.failure);
    }
    if (record) recorder?.add({ ...base, projection: outcome.projection });
    return outcome.projection;
  }

  /** A synthesis file: its text, or null when absent (404). `valid(text)` rejects error pages and truncated bodies. */
  async function filesGet(endpoint, path, valid) {
    const url = `${filesBase(synthId)}${path}`;
    const key = requestKey({ method: 'GET', url, body: null });
    const { response, outcome } = await accepted(
      { endpoint, method: 'GET', url, key, body: null, useCache: true, files: true },
      (answer) => {
        if (answer.status === 404) return { cacheable: true, absent: true };
        if (answer.status !== 200) return { cacheable: false, failure: answer.text };
        if (!valid(answer.text))
          return { cacheable: false, failure: `contenuto non valido: ${answer.text.slice(0, 200)}` };
        return { cacheable: true };
      }
    );
    if (outcome.absent) return null;
    if (outcome.failure != null) throw new HttpStatusError('GET', url, response.status, outcome.failure);
    return response.text;
  }
  const isNewick = (text) => /^\s*\(/.test(text) && /;\s*$/.test(text);
  const isJsonObject = (text) => {
    const parsed = parseJson(text);
    return parsed.ok && parsed.value != null && typeof parsed.value === 'object' && !Array.isArray(parsed.value);
  };

  const checkSynth = (element) => {
    if (pin && element.synth_id != null && element.synth_id !== pin.synthId) {
      throw new PinMismatchError(`node_info ${element.query}: synth_id ${element.synth_id} ≠ ${pin.synthId}`);
    }
  };
  const checkTaxonomy = (source, what) => {
    if (pin && source != null && source !== pin.taxonomyVersion) {
      throw new PinMismatchError(`${what}: tassonomia ${source} ≠ ${pin.taxonomyVersion}`);
    }
  };

  async function nodeInfoAs(ids, projectElement, as) {
    const unique = [...new Set(ids)].sort(compareNodeIds);
    const out = new Map();
    for (const chunk of chunks(unique, CHUNK)) {
      const elements = await api(
        'node_info',
        '/tree_of_life/node_info',
        { node_ids: chunk },
        (body) => {
          if (!Array.isArray(body)) throw new HttpStatusError('POST', 'node_info', 200, 'risposta non è un array');
          return body.map(projectElement);
        },
        { as }
      );
      for (const element of elements) {
        checkSynth(element);
        out.set(element.query ?? element.node_id, element);
      }
    }
    return out;
  }

  const chunks = (list, size) => {
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  };

  return {
    mode: replay ? 'replay' : 'live',
    stats,
    usage,
    /** UTC date of the first recorded request (live) or the recording's date (replay). */
    recordedOn: () => (replay ? recording.recordedOn : utcDate(usage.firstFetchedAt)),
    setPin(value) {
      pin = value;
    },
    about: () => api('about', '/tree_of_life/about', {}, projections.about, { useCache: false }),
    taxonomyAbout: () => api('about', '/taxonomy/about', {}, projections.taxonomyAbout, { useCache: false }),
    async matchNames(names, contextName) {
      const unique = [...new Set(names)].sort(compareCodeUnits);
      const out = new Map();
      for (const chunk of chunks(unique, CHUNK)) {
        const projection = await api(
          'tnrs',
          '/tnrs/match_names',
          { names: chunk, context_name: contextName, do_approximate_matching: false, include_suppressed: false },
          projections.tnrs
        );
        checkTaxonomy(projection.taxonomySource, 'tnrs/match_names');
        for (const result of projection.results) out.set(result.name, result);
      }
      return out;
    },
    nodeInfo: (ids) => nodeInfoAs(ids, projections.nodeInfoElement),
    /** `node_info` reduced to `nodeStatusElement` (the members of a core, the tips of its spine). */
    nodeStatus: (ids) => nodeInfoAs(ids, projections.nodeStatusElement, 'status'),
    async taxonInfo(ottId, { children = false } = {}) {
      const projection = await api(
        'taxon_info',
        '/taxonomy/taxon_info',
        { ott_id: ottId, include_children: children },
        projections.taxonInfo
      );
      checkTaxonomy(projection.source, `taxon_info ${ottId}`);
      return projection;
    },
    inducedSubtree: (nodeIds, { record = true } = {}) =>
      api(
        record ? 'induced_subtree' : 'induced_subtree_tier2',
        '/tree_of_life/induced_subtree',
        { node_ids: nodeIds, label_format: 'id' },
        projections.inducedSubtree,
        { record }
      ),
    findStudy: (studyId) =>
      api(
        'find_studies',
        '/studies/find_studies',
        { property: 'ot:studyId', value: studyId, verbose: true },
        projections.findStudies
      ),
    studyMeta: (studyId) => api('study_meta', `/study/${studyId}/meta`, null, projections.studyMeta, { method: 'GET' }),
    exemplifiedTree: (tree) => filesGet('exemplified_phylo', `/exemplified_phylo/tree_${tree}.tre`, isNewick),
    cleanedLog: (tree) => filesGet('cleaned_phylo', `/cleaned_phylo/tree_${tree}.json`, isJsonObject),
    snapshot: (tree) => filesGet('phylo_snapshot', `/phylo_snapshot/tree_${tree}.json`, isJsonObject)
  };
}
