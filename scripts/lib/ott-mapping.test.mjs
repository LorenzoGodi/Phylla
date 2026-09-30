// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { PinMismatchError } from './http.mjs';
import { createClient } from './opentree-client.mjs';
import { mapFromLocal, normalize, resolveTnrs } from './ott-mapping.mjs';
import { disableNetwork, fixture, repoJson } from './test-support.mjs';

beforeAll(disableNetwork);

const tnrs = fixture('tnrs-names.json');
const seed = repoJson('src/data/seed.json');
const review = repoJson('src/data/scientific-review.json');
const nodeByName = new Map(seed.nodes.map((node) => [node.canonicalName, node]));
const resultOf = (name) => tnrs.projection.results.find((result) => result.name === name);
const resolveName = (name) => resolveTnrs(nodeByName.get(name), resultOf(name));

describe('mappatura nome → OTT', () => {
  it('usa prima externalIds.ott, poi l’id accettato dalla revisione', () => {
    const reviewById = new Map(review.results.map((result) => [result.nodeId, result]));
    const counts = {};
    for (const node of seed.nodes) {
      if (node.kind === 'branch') continue;
      const mapping = mapFromLocal(node, reviewById.get(node.id));
      counts[mapping?.via ?? 'tnrs'] = (counts[mapping?.via ?? 'tnrs'] ?? 0) + 1;
    }
    expect(counts).toEqual({ external_id: 252, scientific_review: 32, tnrs: 51 });
    expect(mapFromLocal({ externalIds: { ott: '4736806' } }, null)).toEqual({ ottId: 4736806, via: 'external_id' });
    expect(mapFromLocal({ externalIds: {} }, { evidence: { openTree: { accepted: false, ottId: '1' } } })).toBeNull();
  });

  it('il lotto TNRS contiene i 51 nomi rimasti', () => {
    expect(tnrs.names).toHaveLength(51);
    expect(tnrs.projection.taxonomySource).toBe('ott3.7draft3');
  });

  it('Solanum tuberosum: corrispondenza esatta nonostante due sinonimi', () => {
    expect(resultOf('Solanum tuberosum').matches.filter((m) => m.is_synonym)).toHaveLength(2);
    expect(resolveName('Solanum tuberosum')).toEqual({ ottId: 494835, via: 'tnrs_exact' });
  });

  it('Ficus carica: lo stesso id ripetuto conta una volta', () => {
    expect(resolveName('Ficus carica')).toEqual({ ottId: 658505, via: 'tnrs_exact' });
  });

  it('Lathyrus oleraceus: sinonimo unico a rango di specie → Pisum sativum', () => {
    expect(resolveName('Lathyrus oleraceus')).toEqual({
      ottId: 359905,
      via: 'tnrs_unique_synonym',
      acceptedName: 'Pisum sativum'
    });
  });

  it('Cycadopsida e Faboideae: sinonimi sopra la specie restano senza mappatura', () => {
    // A lone synonym above the tip ranks is not followed, and says so (it is not an ambiguity).
    expect(resolveName('Cycadopsida')).toEqual({ skip: 'synonym_above_tip_rank' });
    expect(resolveName('Faboideae')).toEqual({ skip: 'synonym_above_tip_rank' });
  });

  it('Rubus fruticosus: quattro sinonimi diversi → nome ambiguo', () => {
    expect(resolveName('Rubus fruticosus')).toEqual({ skip: 'name_ambiguous' });
  });

  it('conteggi attesi delle mappature dei nomi passati a TNRS', () => {
    const counts = {};
    for (const name of tnrs.names) {
      const result = resolveName(name);
      const key = result.via ?? result.skip;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    expect(counts).toEqual({
      tnrs_exact: 13,
      tnrs_unique_synonym: 2,
      no_ott_mapping: 33,
      name_ambiguous: 1,
      synonym_above_tip_rank: 2
    });
  });

  it('normalizza come la revisione scientifica', () => {
    expect(normalize('Pìnus  Nigra')).toBe('pinus nigra');
  });

  it('una sorgente tassonomica diversa dal pin fa fallire la risposta TNRS', async () => {
    const client = createClient({
      transport: {
        fetch: async () => ({
          status: 200,
          headers: { get: () => null },
          text: async () => JSON.stringify({ taxonomy: { source: 'ott3.6' }, results: [] })
        }),
        sleep: async () => {}
      },
      synthId: 'opentree16.1',
      minIntervalMs: 0
    });
    client.setPin({ synthId: 'opentree16.1', taxonomyVersion: 'ott3.7draft3' });
    await expect(client.matchNames(['Pinus'], 'Land plants')).rejects.toBeInstanceOf(PinMismatchError);
  });
});
