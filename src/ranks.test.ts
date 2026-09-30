import { describe, expect, it } from 'vitest';
import { seed } from './db';
import { isPosterRankKey, normalizeRank, POSTER_RANK_KEYS, posterRankOf } from './ranks';

describe('vocabolario dei ranghi', () => {
  it('conosce le chiavi del Poster nell’ordine delle colonne', () => {
    expect([...POSTER_RANK_KEYS]).toEqual(seed.ranks.map((rank) => rank.key));
    expect(seed.nodes.every((node) => node.kind === 'branch' || isPosterRankKey(node.rank))).toBe(true);
  });

  it('traduce i ranghi di Open Tree e GBIF e conserva quello della fonte', () => {
    const cases: Array<[string | null, ReturnType<typeof normalizeRank>]> = [
      ['SPECIES', { rank: 'specie', sourceRank: 'species', kind: 'taxon' }],
      ['genus', { rank: 'genere', sourceRank: 'genus', kind: 'taxon' }],
      ['tribe', { rank: 'tribù', sourceRank: 'tribe', kind: 'taxon' }],
      ['SUBTRIBE', { rank: 'sottotribù', sourceRank: 'subtribe', kind: 'taxon' }],
      ['class', { rank: 'classe', sourceRank: 'class', kind: 'taxon' }],
      ['domain', { rank: 'dominio', sourceRank: 'domain', kind: 'taxon' }],
      ['varietas', { rank: 'sottospecie', sourceRank: 'varietas', kind: 'taxon' }],
      ['FORM', { rank: 'sottospecie', sourceRank: 'form', kind: 'taxon' }],
      ['CULTIVAR', { rank: 'cultivar', sourceRank: null, kind: 'taxon' }],
      ['no rank', { rank: 'clade', sourceRank: 'no rank', kind: 'clade' }],
      ['subclass', { rank: 'clade', sourceRank: 'subclass', kind: 'clade' }],
      ['phylum', { rank: 'clade', sourceRank: 'phylum', kind: 'clade' }],
      ['section', { rank: 'clade', sourceRank: 'section', kind: 'clade' }],
      [null, { rank: 'clade', sourceRank: null, kind: 'clade' }]
    ];
    for (const [raw, expected] of cases) expect(normalizeRank(raw), String(raw)).toEqual(expected);
  });

  it('lascia invariate le chiavi del Poster', () => {
    for (const key of POSTER_RANK_KEYS) {
      expect(normalizeRank(key)).toEqual({ rank: key, sourceRank: null, kind: key === 'clade' ? 'clade' : 'taxon' });
    }
    expect(normalizeRank('tribu').rank).toBe('tribù');
  });

  it('non assegna un rango agli snodi anonimi', () => {
    expect(posterRankOf({ kind: 'branch', rank: null })).toBeNull();
    expect(posterRankOf({ kind: 'clade', rank: null })).toBe('clade');
    expect(posterRankOf({ kind: 'taxon', rank: 'species' })).toBe('specie');
  });
});
