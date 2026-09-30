import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, ensureSeeded, seed } from './db';
import { activePlacements } from './domain';
import { addResolvedTaxon, autocompleteTaxa, resolveTaxon, runScientificAudit } from './science';
import { LARIX_KAEMPFERI, recordedScienceResponse, SCINDAPSUS, type ScienceFixture } from './test/fixtures/science';
import type { ScientificNode } from './types';

const byName = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!;

/** Answers Open Tree and GBIF requests from recorded responses only. */
function stubScience(...fixtures: ScienceFixture[]) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const payload = recordedScienceResponse(fixtures, String(input), typeof init?.body === 'string' ? init.body : null);
    return payload === undefined
      ? new Response('Non registrato', { status: 404 })
      : new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const candidateOf = (fixture: ScienceFixture) => ({
  name: fixture.name,
  uniqueName: fixture.name,
  ottId: String(fixture.ottId)
});

async function tableCounts() {
  return { nodes: await db.nodes.count(), placements: await db.placements.count(), sources: await db.sources.count() };
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  await ensureSeeded();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db.delete();
});

describe('adattatori scientifici', () => {
  it('interpreta autocomplete e risoluzione esatta', async () => {
    const responses = [
      [{ unique_name: 'Testa plantarum', ott_id: 42 }],
      {
        results: [
          {
            matches: [
              {
                is_approximate_match: false,
                taxon: { name: 'Testa plantarum', unique_name: 'Testa plantarum', rank: 'species', ott_id: 42 }
              }
            ]
          }
        ]
      },
      {
        name: 'Testa plantarum',
        rank: 'species',
        ott_id: 42,
        lineage: [
          { name: 'Testa', rank: 'genus', ott_id: 41 },
          { name: 'Testaceae', rank: 'family', ott_id: 40 },
          { name: 'Eukaryota', rank: 'domain', ott_id: 304358 },
          { name: 'cellular organisms', rank: 'no rank', ott_id: 93302 },
          { name: 'life', rank: 'no rank', ott_id: 805080 }
        ]
      },
      {
        usage: { canonicalName: 'Testa plantarum', authorship: 'Codex', rank: 'SPECIES', status: 'ACCEPTED' },
        diagnostics: { matchType: 'EXACT' }
      }
    ];
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify(responses.shift()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const candidates = await autocompleteTaxa('Testa');
    expect(candidates).toEqual([{ name: 'Testa plantarum', uniqueName: 'Testa plantarum', ottId: '42' }]);
    const resolved = await resolveTaxon(candidates[0]);
    expect(resolved.canonicalName).toBe('Testa plantarum');
    expect(resolved.accepted).toBe(true);
    expect(resolved.ambiguous).toBe(false);
    expect(resolved.conflict).toBeNull();
    expect(resolved.lineage.map((item) => item.name)).toEqual(['Eukaryota', 'Testaceae', 'Testa']);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('segnala risposte Open Tree ambigue', async () => {
    const responses = [
      {
        results: [
          {
            matches: [
              { is_approximate_match: false, taxon: { name: 'Ambigua', rank: 'species', ott_id: 1 } },
              { is_approximate_match: true, taxon: { name: 'Ambigua alba', rank: 'species', ott_id: 2 } }
            ]
          }
        ]
      },
      { name: 'Ambigua', rank: 'species', ott_id: 1, lineage: [] },
      { usage: { canonicalName: 'Ambigua', rank: 'SPECIES', status: 'ACCEPTED' } }
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => new Response(JSON.stringify(responses.shift()), { status: 200 }))
    );
    const resolved = await resolveTaxon({ name: 'Ambigua', uniqueName: 'Ambigua', ottId: '1' });
    expect(resolved.ambiguous).toBe(true);
  });
});

describe('aggiunta di un taxon dalle fonti', () => {
  it('salva i ranghi di GBIF e Open Tree nel vocabolario del Poster, in coda ai fratelli', async () => {
    stubScience(LARIX_KAEMPFERI);
    const resolved = await resolveTaxon(candidateOf(LARIX_KAEMPFERI));
    expect(resolved).toMatchObject({ rank: 'specie', sourceRank: 'species' });
    expect(resolved.lineage.map((item) => item.name).slice(-4)).toEqual(['Pinidae', 'Pinales', 'Pinaceae', 'Larix']);
    expect(resolved.lineage.at(-1)).toMatchObject({ rank: 'genere', sourceRank: 'genus' });
    expect(resolved.lineage.find((item) => item.name === 'Pinidae')).toMatchObject({
      rank: 'clade',
      sourceRank: 'subclass'
    });

    const id = await addResolvedTaxon(resolved);
    const added = await db.nodes.get(id);
    expect(added).toMatchObject({ kind: 'taxon', rank: 'specie', sourceRank: 'species' });
    const placement = (await db.placements.where('childId').equals(id).toArray())[0];
    expect(placement.parentId).toBe(byName('Larix').id);
    // Larix decidua has order 0: the new sibling comes after it, not at 999.
    expect(placement.order).toBe(1);
  });

  it('aggancia un genere al suo antenato più vicino anche quando la linea inizia da una tribù', async () => {
    stubScience(SCINDAPSUS);
    const resolved = await resolveTaxon(candidateOf(SCINDAPSUS));
    expect(resolved.lineage[0].name).toBe('Eukaryota');
    expect(resolved.lineage.at(-1)).toMatchObject({ name: 'Monstereae', rank: 'tribù', sourceRank: 'tribe' });

    const before = await tableCounts();
    const id = await addResolvedTaxon(resolved);
    expect(await db.nodes.get(id)).toMatchObject({ kind: 'taxon', rank: 'genere', sourceRank: 'genus' });
    const placement = (await db.placements.where('childId').equals(id).toArray())[0];
    expect(placement.parentId).toBe(byName('Monstereae').id);
    expect(placement.order).toBe(2);
    // Monstera's sibling: Pothoideae, above Monstereae in Open Tree, is not
    // created. Only the genus and its two source records are added.
    expect(await tableCounts()).toEqual({
      nodes: before.nodes + 1,
      placements: before.placements + 1,
      sources: before.sources + 2
    });
  });

  it('ignora le risoluzioni salvate in cache con la chiave precedente', async () => {
    await db.lookupCache.put({
      key: 'resolve:larix kaempferi',
      payload: { canonicalName: 'Larix kaempferi', rank: 'species', lineage: [] },
      expiresAt: new Date(Date.now() + 86_400_000).toISOString()
    });
    const fetchMock = stubScience(LARIX_KAEMPFERI);
    const resolved = await resolveTaxon(candidateOf(LARIX_KAEMPFERI));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(resolved.rank).toBe('specie');
    expect(resolved.lineage.at(-1)?.name).toBe('Larix');
    expect(await db.lookupCache.get('resolve:v2:larix kaempferi')).toBeDefined();
  });

  it('rifiuta un’aggiunta che il Poster non potrebbe disegnare, senza salvare nulla', async () => {
    // A family below the genus Larix: the family column lies left of GENERE.
    const inverted: ScienceFixture = {
      ...LARIX_KAEMPFERI,
      name: 'Larix inversa',
      ottId: 900001,
      autocomplete: [{ ott_id: 900001, unique_name: 'Larix inversa' }],
      matchNames: {
        results: [
          {
            matches: [
              { is_approximate_match: false, taxon: { name: 'Larix inversa', rank: 'species', ott_id: 900001 } }
            ]
          }
        ]
      },
      taxonInfo: {
        name: 'Larix inversa',
        ott_id: 900001,
        rank: 'species',
        unique_name: 'Larix inversa',
        lineage: [
          { name: 'Inversaceae', ott_id: 900002, rank: 'family', unique_name: 'Inversaceae' },
          ...LARIX_KAEMPFERI.taxonInfo.lineage
        ]
      },
      gbif: { usage: { canonicalName: 'Larix inversa', rank: 'SPECIES', status: 'ACCEPTED' } }
    };
    stubScience(inverted);
    const resolved = await resolveTaxon(candidateOf(inverted));
    const before = await tableCounts();
    await expect(addResolvedTaxon(resolved)).rejects.toThrow(
      'L’aggiunta di Larix inversa non si può disegnare nel Poster: impossibile disegnare il ramo Larix → Inversaceae.'
    );
    expect(await tableCounts()).toEqual(before);
  });

  it('non attribuisce all’aggiunta un albero già impossibile da disegnare', async () => {
    // Corrupted directly in IndexedDB: the Poster cannot draw the current tree.
    const gymnosperms = seed.placements.find((placement) => placement.childId === byName('Gimnosperme').id)!;
    await db.placements.update(gymnosperms.id, { parentId: byName('Monstera').id });
    stubScience(LARIX_KAEMPFERI);
    const id = await addResolvedTaxon(await resolveTaxon(candidateOf(LARIX_KAEMPFERI)));
    expect(await db.nodes.get(id)).toMatchObject({ canonicalName: 'Larix kaempferi', rank: 'specie' });
  });

  it('rifiuta una linea letta al contrario invece di agganciare il taxon alla radice', async () => {
    stubScience(SCINDAPSUS);
    const resolved = await resolveTaxon(candidateOf(SCINDAPSUS));
    const before = await tableCounts();
    await expect(addResolvedTaxon({ ...resolved, lineage: [...resolved.lineage].reverse() })).rejects.toThrow(
      'La linea proposta collegherebbe Scindapsus alla radice Eukaryota, ma l’antenato più vicino già presente ' +
        'nell’albero è Monstereae.'
    );
    expect(await tableCounts()).toEqual(before);
  });

  it('confronta i ranghi dell’audit nel vocabolario del Poster', async () => {
    stubScience(LARIX_KAEMPFERI);
    const larix = byName('Larix');
    const audited = (rank: string): ScientificNode => ({
      ...byName('Larix decidua'),
      id: `audit-${rank}`,
      rank,
      canonicalName: 'Larix kaempferi',
      externalIds: {}
    });
    const nodes = [larix, audited('specie'), audited('genere')];
    const placements = activePlacements(seed.placements)
      .filter((placement) => placement.childId === byName('Larix decidua').id)
      .flatMap((placement) =>
        nodes.slice(1).map((node) => ({ ...placement, id: `placement-${node.id}`, childId: node.id }))
      );
    const results = await runScientificAudit({
      nodes,
      placements,
      signal: new AbortController().signal,
      onProgress: () => {}
    });
    const categoryOf = (id: string) => results.find((result) => result.nodeId === id)?.category;
    expect(categoryOf('audit-specie')).toBe('unchanged');
    expect(categoryOf('audit-genere')).toBe('rank_changed');
    expect(results.find((result) => result.nodeId === 'audit-genere')?.summary).toBe(
      'Rango locale “genere”, fonte “specie” (species).'
    );
  });
});
