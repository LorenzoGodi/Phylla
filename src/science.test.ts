import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, ensureSeeded } from './db';
import { autocompleteTaxa, resolveTaxon } from './science';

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
