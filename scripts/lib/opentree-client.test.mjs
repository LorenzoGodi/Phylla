// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BudgetError,
  HttpStatusError,
  NetworkError,
  PinMismatchError,
  ReplayMissError,
  UnknownIdsError,
  createDevCache
} from './http.mjs';
import { createClient, createRecorder, requestKey } from './opentree-client.mjs';
import { shortLabelOf } from './stages.mjs';
import { disableNetwork } from './test-support.mjs';

beforeAll(disableNetwork);
const cacheDirs = [];
afterAll(() => {
  for (const dir of cacheDirs) rmSync(dir, { recursive: true, force: true });
});
const tempCache = (options) => {
  const dir = mkdtempSync(join(tmpdir(), 'phylla-opentree-cache-'));
  cacheDirs.push(dir);
  return createDevCache(dir, options);
};

const PIN = {
  synthId: 'opentree16.1',
  taxonomyVersion: 'ott3.7draft3',
  synthCreatedAt: '2025-12-20 00:55:58',
  filteredFlags: [],
  numSourceTrees: 1,
  numSourceStudies: 1
};

/** Fake transport: `responses` is a queue of `{status, body, headers?}` or functions of `(url, init)`. */
function fakeTransport(responses) {
  const calls = [];
  const sleeps = [];
  return {
    calls,
    sleeps,
    fetch: async (url, init) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
      const next = responses.shift();
      if (!next) throw new Error('nessuna risposta preparata');
      if (typeof next === 'function') return next(url, init);
      const headers = next.headers ?? {};
      return {
        status: next.status,
        headers: { get: (name) => headers[name.toLowerCase()] ?? null },
        text: async () => (typeof next.body === 'string' ? next.body : JSON.stringify(next.body))
      };
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    }
  };
}

const makeClient = (transport, extra = {}) =>
  createClient({ transport, synthId: 'opentree16.1', minIntervalMs: 0, ...extra });

const nodeInfoElement = (query, extra = {}) => ({
  query,
  node_id: query,
  num_tips: 3,
  synth_id: 'opentree16.1',
  supported_by: { 'pg_1@tree1': 'node1', ott3: 'x' },
  ...extra
});

describe('client Open Tree', () => {
  it('rispetta Retry-After su 429 e ritenta', async () => {
    const transport = fakeTransport([
      { status: 429, body: 'troppe richieste', headers: { 'retry-after': '2' } },
      { status: 200, body: [nodeInfoElement('ott1')] }
    ]);
    const client = makeClient(transport);
    const result = await client.nodeInfo(['ott1']);
    expect(result.get('ott1').supported_by).toEqual(['ott3', 'pg_1@tree1']);
    expect(transport.sleeps).toEqual([2000]);
    expect(transport.calls[0].headers['User-Agent']).toBe('phylla-branch-support/1');
  });

  it('ritenta i 5xx con backoff esponenziale', async () => {
    const transport = fakeTransport([
      { status: 503, body: 'x' },
      { status: 502, body: 'x' },
      { status: 200, body: [nodeInfoElement('ott1')] }
    ]);
    await makeClient(transport).nodeInfo(['ott1']);
    expect(transport.sleeps).toEqual([750, 1500]);
  });

  it('dopo i tentativi un timeout diventa un errore di rete (uscita 5)', async () => {
    const hang = (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        );
      });
    const transport = fakeTransport([hang, hang]);
    const client = makeClient(transport, { timeouts: { api: 5, files: 5 }, maxRetries: 1 });
    const error = await client.nodeInfo(['ott1']).catch((e) => e);
    expect(error).toBeInstanceOf(NetworkError);
    expect(error.exitCode).toBe(5);
    expect(transport.calls).toHaveLength(2);
  });

  it('trasforma 400 {unknown} in UnknownIdsError e lo registra', async () => {
    const transport = fakeTransport([
      { status: 400, body: { message: 'x', unknown: { ott4736774: 'pruned_ott_id' } } }
    ]);
    const recorder = createRecorder();
    const client = makeClient(transport, { recorder });
    const error = await client.inducedSubtree(['ott1', 'ott4736774']).catch((e) => e);
    expect(error).toBeInstanceOf(UnknownIdsError);
    expect(error.unknown).toEqual({ ott4736774: 'pruned_ott_id' });
    expect(recorder.entries()[0]).toMatchObject({
      status: 400,
      projection: { unknown: { ott4736774: 'pruned_ott_id' } }
    });
  });

  it('un synth_id diverso dal pin porta all’uscita 4', async () => {
    const transport = fakeTransport([{ status: 200, body: [nodeInfoElement('ott1', { synth_id: 'opentree16.2' })] }]);
    const client = makeClient(transport);
    client.setPin(PIN);
    const error = await client.nodeInfo(['ott1']).catch((e) => e);
    expect(error).toBeInstanceOf(PinMismatchError);
    expect(error.exitCode).toBe(4);
  });

  it('una tassonomia TNRS diversa dal pin porta all’uscita 4', async () => {
    const transport = fakeTransport([{ status: 200, body: { taxonomy: { source: 'ott3.8' }, results: [] } }]);
    const client = makeClient(transport);
    client.setPin(PIN);
    await expect(client.matchNames(['Pinus'], 'Land plants')).rejects.toBeInstanceOf(PinMismatchError);
  });

  it('interrompe oltre il budget di richieste (uscita 6)', async () => {
    const transport = fakeTransport([{ status: 200, body: [nodeInfoElement('ott1')] }]);
    const client = makeClient(transport, { budget: { maxRequests: 1, maxBytes: 1e9 } });
    await client.nodeInfo(['ott1']);
    const error = await client.nodeInfo(['ott2']).catch((e) => e);
    expect(error).toBeInstanceOf(BudgetError);
    expect(error.exitCode).toBe(6);
  });

  it('divide node_info in blocchi da 100 id ordinati numericamente', async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `ott${250 - i}`);
    const answer = (url, init) => {
      const body = JSON.parse(init.body);
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify(body.node_ids.map((id) => nodeInfoElement(id)))
      };
    };
    const transport = fakeTransport([answer, answer, answer]);
    const result = await makeClient(transport).nodeInfo(['mrcaott1ott2', ...ids, 'ott3']);
    expect(transport.calls.map((call) => call.body.node_ids.length)).toEqual([100, 100, 51]);
    expect(transport.calls[0].body.node_ids.slice(0, 3)).toEqual(['ott1', 'ott2', 'ott3']);
    expect(transport.calls[2].body.node_ids.at(-1)).toBe('mrcaott1ott2');
    expect(result.size).toBe(251);
  });

  it('la replica restituisce le stesse proiezioni e segnala le richieste mancanti (uscita 7)', async () => {
    const transport = fakeTransport([
      { status: 200, body: [nodeInfoElement('ott1', { conflicts_with: { 'ot_1@t': ['n2', 'n1'] } })] }
    ]);
    const recorder = createRecorder();
    const live = await makeClient(transport, { recorder }).nodeInfo(['ott1']);
    const replay = createClient({
      transport: 'replay',
      recording: { entries: recorder.entries(), recordedOn: '2026-09-29' }
    });
    const again = await replay.nodeInfo(['ott1']);
    expect(again.get('ott1')).toEqual(live.get('ott1'));
    expect(again.get('ott1').conflicts_with).toEqual({ 'ot_1@t': ['n1', 'n2'] });
    const error = await replay.nodeInfo(['ott2']).catch((e) => e);
    expect(error).toBeInstanceOf(ReplayMissError);
    expect(error.exitCode).toBe(7);
    await expect(replay.exemplifiedTree('ot_1@t')).rejects.toBeInstanceOf(ReplayMissError);
  });

  it('la chiave di cache non dipende dall’ordine delle chiavi del corpo', () => {
    const url = 'https://api.opentreeoflife.org/v3/tnrs/match_names';
    expect(requestKey({ method: 'POST', url, body: { names: ['a'], context_name: 'Land plants' } })).toBe(
      requestKey({ method: 'POST', url, body: { context_name: 'Land plants', names: ['a'] } })
    );
    expect(requestKey({ method: 'POST', url, body: { names: ['a', 'b'] } })).not.toBe(
      requestKey({ method: 'POST', url, body: { names: ['b', 'a'] } })
    );
  });

  it('una citazione senza studio (find_studies vuoto, meta 404) dà lo stesso esito dal vivo e in replica', async () => {
    // Same logic as S12.
    const cite = async (client) => {
      let ref = await client.findStudy('ot_999');
      if (!ref) {
        try {
          ref = await client.studyMeta('ot_999');
        } catch (error) {
          if (!(error instanceof HttpStatusError)) throw error;
          ref = null;
        }
      }
      return shortLabelOf('ot_999', ref?.reference, ref?.year);
    };
    const transport = fakeTransport([
      { status: 200, body: { matched_studies: [] } },
      { status: 404, body: { error: 'not found' } }
    ]);
    const recorder = createRecorder();
    const live = await cite(makeClient(transport, { recorder }));
    expect(live).toBe('ot_999');
    expect(
      recorder
        .entries()
        .map((entry) => entry.status)
        .sort()
    ).toEqual([200, 404]);
    const replay = createClient({
      transport: 'replay',
      recording: { entries: recorder.entries(), recordedOn: '2026-09-29' }
    });
    expect(await cite(replay)).toBe(live);
  });

  it('una risposta 200 non JSON viene registrata e la replica solleva lo stesso errore', async () => {
    const transport = fakeTransport([{ status: 200, body: '<html>manutenzione</html>' }]);
    const recorder = createRecorder();
    const live = await makeClient(transport, { recorder })
      .nodeInfo(['ott1'])
      .catch((e) => e);
    expect(live).toBeInstanceOf(HttpStatusError);
    const replay = createClient({
      transport: 'replay',
      recording: { entries: recorder.entries(), recordedOn: '2026-09-29' }
    });
    const again = await replay.nodeInfo(['ott1']).catch((e) => e);
    expect(again).toBeInstanceOf(HttpStatusError);
    expect(again.message).toBe(live.message);
  });

  it('la cache conserva soltanto le risposte valide; --no-resume sostituisce le voci salvate', async () => {
    const cache = tempCache();
    const first = fakeTransport([
      { status: 403, body: 'vietato' },
      { status: 404, body: 'assente' },
      { status: 200, body: [nodeInfoElement('ott2')] }
    ]);
    const client = makeClient(first, { cache });
    await expect(client.nodeInfo(['ott1'])).rejects.toBeInstanceOf(HttpStatusError);
    expect(await client.exemplifiedTree('ot_9@tree1')).toBeNull();
    await client.nodeInfo(['ott2']);
    expect(readdirSync(cache.dir)).toHaveLength(1);
    // Neither the 403 nor the 404 of a cited tree was cached: a resumed run asks again; the 200 comes from the cache.
    const second = fakeTransport([
      { status: 200, body: [nodeInfoElement('ott1')] },
      { status: 200, body: '((a_ott1,b_ott2)node1,c_ott3)node0;\n' }
    ]);
    const resumed = makeClient(second, { cache });
    await resumed.nodeInfo(['ott1']);
    expect(await resumed.exemplifiedTree('ot_9@tree1')).toMatch(/^\(\(a_ott1/);
    await resumed.nodeInfo(['ott2']);
    expect(second.calls).toHaveLength(2);
    // Without resume every answer is fetched again and replaces the stored one.
    const fresh = fakeTransport([{ status: 200, body: [nodeInfoElement('ott2', { num_tips: 9 })] }]);
    await makeClient(fresh, { cache: createDevCache(cache.dir, { read: false }) }).nodeInfo(['ott2']);
    const reread = await makeClient(fakeTransport([]), { cache }).nodeInfo(['ott2']);
    expect(reread.get('ott2').num_tips).toBe(9);
  });

  it('una risposta 200 non JSON non entra nella cache: la ripresa riprova e riesce', async () => {
    const cache = tempCache();
    const first = fakeTransport([{ status: 200, body: '<html>portale</html>' }]);
    await expect(makeClient(first, { cache }).nodeInfo(['ott1'])).rejects.toBeInstanceOf(HttpStatusError);
    expect(readdirSync(cache.dir)).toEqual([]);
    const second = fakeTransport([{ status: 200, body: [nodeInfoElement('ott1')] }]);
    const result = await makeClient(second, { cache }).nodeInfo(['ott1']);
    expect(result.get('ott1').num_tips).toBe(3);
    expect(second.calls).toHaveLength(1);
    expect(readdirSync(cache.dir)).toHaveLength(1);
  });

  it('una risposta 200 con la forma sbagliata non entra nella cache: la ripresa riprova e riesce', async () => {
    const cache = tempCache();
    const first = fakeTransport([{ status: 200, body: { query: 'ott1' } }]);
    const error = await makeClient(first, { cache })
      .nodeInfo(['ott1'])
      .catch((e) => e);
    expect(error).toBeInstanceOf(HttpStatusError);
    expect(error.message).toMatch(/non è un array/);
    expect(readdirSync(cache.dir)).toEqual([]);
    const second = fakeTransport([{ status: 200, body: [nodeInfoElement('ott1')] }]);
    await makeClient(second, { cache }).nodeInfo(['ott1']);
    expect(second.calls).toHaveLength(1);
  });

  // [endpoint, call, answer lacking what the projection reads, good answer, check of the good projection]
  const ABOUT = {
    synth_id: 'opentree16.1',
    taxonomy_version: '3.7draft3',
    date_created: '2025-12-20 00:55:58',
    filtered_flags: [],
    num_source_trees: 1,
    num_source_studies: 1
  };
  const SHAPES = [
    [
      'tree_of_life/about',
      (client) => client.about(),
      { synth_id: 'opentree16.1', date_created: '2025-12-20 00:55:58' },
      ABOUT,
      (about) => expect(about).toMatchObject({ synthId: 'opentree16.1', taxonomyVersion: '3.7draft3' })
    ],
    [
      'taxonomy/about',
      (client) => client.taxonomyAbout(),
      { source: 37, version: '3.7draft3' },
      { source: 'ott3.7draft3', version: '3.7draft3' },
      (about) => expect(about.source).toBe('ott3.7draft3')
    ],
    [
      'tnrs/match_names',
      (client) => client.matchNames(['Pinus'], 'Land plants'),
      { results: [{ name: 'Pinus', matches: [{ score: 1, taxon: { ott_id: '1', name: 'Pinus' } }] }] },
      { results: [{ name: 'Pinus', matches: [{ score: 1, taxon: { ott_id: 1, name: 'Pinus' } }] }] },
      (results) => expect(results.get('Pinus').matches[0].ott_id).toBe(1)
    ],
    [
      'tree_of_life/node_info (elemento)',
      (client) => client.nodeInfo(['ott1']),
      [{ num_tips: 3, synth_id: 'opentree16.1' }],
      [nodeInfoElement('ott1')],
      (infos) => expect(infos.get('ott1').num_tips).toBe(3)
    ],
    [
      'tree_of_life/node_info (stato dei membri)',
      (client) => client.nodeStatus(['ott1']),
      [null],
      [nodeInfoElement('ott1')],
      (infos) => expect(infos.get('ott1').informative).toBe(true)
    ],
    [
      'taxonomy/taxon_info',
      (client) => client.taxonInfo(1, { children: true }),
      { ott_id: 1, children: [{ name: 'Pinus sylvestris' }] },
      { ott_id: 1, children: [{ ott_id: 2, name: 'Pinus sylvestris' }] },
      (taxon) => expect(taxon.children.map((child) => child.ott_id)).toEqual([2])
    ],
    [
      'taxonomy/taxon_info (con lignaggio)',
      (client) => client.taxonInfo(1, { children: true, lineage: true }),
      { ott_id: 1, children: [{ ott_id: 2, name: 'Pinus sylvestris' }] },
      { ott_id: 1, lineage: [{ ott_id: 9 }], children: [{ ott_id: 2, name: 'Pinus sylvestris', rank: 'species' }] },
      (taxon) => expect(taxon.lineage.map((ancestor) => ancestor.ott_id)).toEqual([9])
    ],
    [
      'taxonomy/taxon_info (figli senza forma)',
      (client) => client.taxonInfo(1, { children: true, lineage: true }),
      { ott_id: 1, lineage: [], children: [{ ott_id: 2, flags: 'extinct' }] },
      { ott_id: 1, lineage: [], children: [{ ott_id: 2, flags: ['extinct'] }] },
      (taxon) => expect(taxon.children[0].flags).toEqual(['extinct'])
    ],
    [
      'taxonomy/taxon_info (soppressione non booleana)',
      (client) => client.taxonInfo(1, { children: true, lineage: true }),
      { ott_id: 1, lineage: [], children: [{ ott_id: 2, is_suppressed_from_synth: 'true' }] },
      { ott_id: 1, lineage: [], children: [{ ott_id: 2, is_suppressed_from_synth: true }] },
      (taxon) => expect(taxon.children[0].is_suppressed_from_synth).toBe(true)
    ],
    [
      'taxonomy/taxon_info (figli chiesti e assenti)',
      (client) => client.taxonInfo(1, { children: true, lineage: true }),
      { ott_id: 1, lineage: [] },
      { ott_id: 1, lineage: [], children: [] },
      (taxon) => expect(taxon.children).toEqual([])
    ],
    [
      'tree_of_life/induced_subtree',
      (client) => client.inducedSubtree(['ott1', 'ott2']),
      { newick: '(ott1,ott2)mrcaott1ott2' },
      { newick: '(ott1,ott2)mrcaott1ott2;', broken: {} },
      (induced) => expect(induced.newick).toMatch(/;$/)
    ],
    [
      'studies/find_studies',
      (client) => client.findStudy('ot_1'),
      { matched_studies: { 'ot:studyId': 'ot_1' } },
      { matched_studies: [{ 'ot:studyPublicationReference': 'Rossi, A. 2020. Titolo.', 'ot:studyYear': 2020 }] },
      (ref) => expect(ref).toMatchObject({ reference: 'Rossi, A. 2020. Titolo.', year: 2020 })
    ],
    [
      'study/meta',
      (client) => client.studyMeta('ot_1'),
      [{ '^ot:studyYear': 2020 }],
      { nexml: { '^ot:studyPublicationReference': 'Rossi, A. 2020. Titolo.', '^ot:studyYear': 2020 } },
      (ref) => expect(ref).toMatchObject({ reference: 'Rossi, A. 2020. Titolo.', year: 2020 })
    ]
  ];
  it.each(SHAPES)(
    '%s: una risposta 200 con la forma sbagliata non entra nella cache: la ripresa riprova e riesce',
    async (endpoint, call, bad, good, check) => {
      const cache = tempCache();
      const first = fakeTransport([{ status: 200, body: bad }]);
      const error = await call(makeClient(first, { cache })).catch((e) => e);
      expect(error).toBeInstanceOf(HttpStatusError);
      expect(error.message).toMatch(/ha risposto 200: .*forma inattesa/);
      expect(readdirSync(cache.dir)).toEqual([]);
      const second = fakeTransport([{ status: 200, body: good }]);
      check(await call(makeClient(second, { cache })));
      expect(second.calls).toHaveLength(1);
    }
  );

  it('le forme accettano un albero indotto di una sola punta e i campi facoltativi assenti', async () => {
    const transport = fakeTransport([
      { status: 200, body: { newick: 'ott1;' } },
      { status: 200, body: { ott_id: 1 } },
      { status: 200, body: {} },
      { status: 200, body: { synth_id: 'opentree16.1', taxonomy_version: '3.7draft3', date_created: 'x' } }
    ]);
    const client = makeClient(transport);
    expect(await client.inducedSubtree(['ott1'])).toEqual({ newick: 'ott1;', broken: {} });
    expect(await client.taxonInfo(1)).toMatchObject({ ott_id: 1, flags: [], children: [] });
    expect(await client.findStudy('ot_1')).toBeNull();
    expect(await client.about()).toMatchObject({ filteredFlags: [], numSourceTrees: undefined });
  });

  it('taxon_info con il lignaggio: il corpo lo chiede, la proiezione tiene rango, flag e fonti dei figli', async () => {
    const answer = {
      ott_id: 1,
      name: 'Pinus',
      rank: 'genus',
      flags: [],
      is_suppressed_from_synth: false,
      source: 'ott3.7draft3',
      synonyms: ['Strobus'],
      lineage: [{ ott_id: 9, name: 'Pinaceae', rank: 'family', flags: ['sibling_higher'], unique_name: 'Pinaceae' }],
      children: [
        { ott_id: 2, name: 'Pinus sylvestris', rank: 'species', flags: [], tax_sources: ['ncbi:1', 'gbif:2'] },
        {
          ott_id: 3,
          name: 'Pinus subg. Strobus',
          rank: 'subgenus',
          flags: ['incertae_sedis_inherited'],
          is_suppressed_from_synth: true,
          tax_sources: ['ncbi:1', 'gbif:2', 'gbif:3']
        }
      ]
    };
    const transport = fakeTransport([
      { status: 200, body: answer },
      { status: 200, body: { ott_id: 1, children: [] } }
    ]);
    const recorder = createRecorder();
    const client = makeClient(transport, { recorder });
    client.setPin(PIN);
    expect(await client.taxonInfo(1, { children: true, lineage: true })).toEqual({
      ott_id: 1,
      name: 'Pinus',
      rank: 'genus',
      source: 'ott3.7draft3',
      lineage: [{ ott_id: 9, name: 'Pinaceae', rank: 'family', flags: ['sibling_higher'] }],
      // The names of the sources, without ids; empty flags and false are left out.
      children: [
        { ott_id: 2, name: 'Pinus sylvestris', rank: 'species', sources: ['gbif', 'ncbi'] },
        {
          ott_id: 3,
          name: 'Pinus subg. Strobus',
          rank: 'subgenus',
          flags: ['incertae_sedis_inherited'],
          is_suppressed_from_synth: true,
          sources: ['gbif', 'ncbi']
        }
      ]
    });
    // Without the lineage the body is the one the cores have always sent, so their recorded keys do not change.
    await client.taxonInfo(1, { children: true });
    expect(transport.calls.map((call) => call.body)).toEqual([
      { ott_id: 1, include_children: true, include_lineage: true },
      { ott_id: 1, include_children: true }
    ]);
    expect(recorder.entries().map((entry) => entry.body)).toContainEqual({ ott_id: 1, include_children: true });
  });

  it('taxon_info con il lignaggio: una tassonomia diversa dal pin porta all’uscita 4', async () => {
    const transport = fakeTransport([{ status: 200, body: { ott_id: 1, source: 'ott3.6', lineage: [] } }]);
    const client = makeClient(transport);
    client.setPin(PIN);
    await expect(client.taxonInfo(1, { lineage: true })).rejects.toBeInstanceOf(PinMismatchError);
  });

  it('una voce di cache non valida lasciata da una versione precedente viene riscaricata e sostituita', async () => {
    const cache = tempCache();
    const url = 'https://api.opentreeoflife.org/v3/tree_of_life/node_info';
    const body = { node_ids: ['ott1'] };
    const key = requestKey({ method: 'POST', url, body });
    cache.put(key, { key, method: 'POST', url, status: 200, text: '<html>portale</html>', body });
    const transport = fakeTransport([{ status: 200, body: [nodeInfoElement('ott1')] }]);
    const lines = [];
    const result = await makeClient(transport, { cache, log: (line) => lines.push(line) }).nodeInfo(['ott1']);
    expect(result.get('ott1').num_tips).toBe(3);
    expect(transport.calls).toHaveLength(1);
    expect(lines.join('\n')).toMatch(/risposta in cache non valida/);
    // The good answer replaced the bad one: the next resume needs no network.
    await makeClient(fakeTransport([]), { cache }).nodeInfo(['ott1']);
  });

  it('un file di sintesi 200 che non è un albero non entra nella cache', async () => {
    const cache = tempCache();
    const first = fakeTransport([{ status: 200, body: '<html>portale</html>' }]);
    await expect(makeClient(first, { cache }).exemplifiedTree('ot_9@tree1')).rejects.toBeInstanceOf(HttpStatusError);
    expect(readdirSync(cache.dir)).toEqual([]);
    const second = fakeTransport([{ status: 200, body: '((a_ott1,b_ott2)node1,c_ott3)node0;\n' }]);
    expect(await makeClient(second, { cache }).exemplifiedTree('ot_9@tree1')).toMatch(/^\(\(a_ott1/);
    expect(readdirSync(cache.dir)).toHaveLength(1);
  });

  it('un 5xx persistente conta tutti i tentativi e un errore di rete ne riporta la causa', async () => {
    const transport = fakeTransport([
      { status: 503, body: 'x' },
      { status: 503, body: 'x' }
    ]);
    const error = await makeClient(transport, { maxRetries: 1 })
      .nodeInfo(['ott1'])
      .catch((e) => e);
    expect(error.message).toMatch(/HTTP 503 dopo 2 tentativi/);
    const dns = () => {
      throw Object.assign(new Error('fetch failed'), {
        cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })
      });
    };
    const offline = await makeClient(fakeTransport([dns]), { maxRetries: 0 })
      .nodeInfo(['ott1'])
      .catch((e) => e);
    expect(offline).toBeInstanceOf(NetworkError);
    expect(offline.message).toMatch(/fetch failed \(ENOTFOUND\)/);
  });

  it('un 404 di un albero citato non entra nella cache; uno già in cache si richiede', async () => {
    const cache = tempCache();
    const first = fakeTransport([{ status: 404, body: 'not found' }]);
    expect(await makeClient(first, { cache }).cleanedLog('ot_9@tree1')).toBeNull();
    expect(readdirSync(cache.dir)).toEqual([]);
    const url = 'https://files.opentreeoflife.org/synthesis/opentree16.1/output/cleaned_phylo/tree_ot_9@tree1.json';
    const key = requestKey({ method: 'GET', url, body: null });
    cache.put(key, { key, method: 'GET', url, status: 404, text: 'not found', body: null });
    const lines = [];
    const second = fakeTransport([{ status: 200, body: { replaced_by_arbitrary_node: { nodes: [] } } }]);
    const text = await makeClient(second, { cache, log: (line) => lines.push(line) }).cleanedLog('ot_9@tree1');
    expect(JSON.parse(text)).toEqual({ replaced_by_arbitrary_node: { nodes: [] } });
    expect(second.calls).toHaveLength(1);
    expect(lines.join('\n')).toMatch(/risposta in cache non valida/);
  });

  it('restituisce null per un albero sorgente assente (404)', async () => {
    const transport = fakeTransport([{ status: 404, body: 'not found' }]);
    expect(await makeClient(transport).exemplifiedTree('ot_9@tree1')).toBeNull();
    expect(transport.calls[0].url).toBe(
      'https://files.opentreeoflife.org/synthesis/opentree16.1/output/exemplified_phylo/tree_ot_9@tree1.tre'
    );
  });
});
