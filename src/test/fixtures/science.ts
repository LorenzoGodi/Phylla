/**
 * Responses recorded on 2026-09-30 from Open Tree of Life (api.opentreeoflife.org
 * v3, ott3.7draft3) and GBIF Species Match v2 on the COL XR checklist, trimmed
 * to the fields Phylla reads. Open Tree lists a `taxon_info` lineage parent
 * first, up to 'life'. Shared by the unit and end-to-end tests, which must never
 * reach the network.
 */
interface OpenTreeTaxon {
  name: string;
  ott_id: number;
  rank: string;
  unique_name: string;
}

export interface ScienceFixture {
  name: string;
  ottId: number;
  autocomplete: unknown;
  matchNames: unknown;
  taxonInfo: OpenTreeTaxon & { lineage: OpenTreeTaxon[] };
  gbif: unknown;
}

/** A species under a genus of the seed (Larix): GBIF ranks it SPECIES. */
export const LARIX_KAEMPFERI: ScienceFixture = {
  name: 'Larix kaempferi',
  ottId: 154040,
  autocomplete: [{ is_higher: false, is_suppressed: false, ott_id: 154040, unique_name: 'Larix kaempferi' }],
  matchNames: {
    context: 'Land plants',
    includes_approximate_matches: true,
    matched_names: ['Larix kaempferi'],
    results: [
      {
        matches: [
          {
            is_approximate_match: false,
            is_synonym: false,
            matched_name: 'Larix kaempferi',
            score: 1.0,
            taxon: { name: 'Larix kaempferi', ott_id: 154040, rank: 'species', unique_name: 'Larix kaempferi' }
          }
        ],
        name: 'Larix kaempferi'
      }
    ]
  },
  taxonInfo: {
    name: 'Larix kaempferi',
    ott_id: 154040,
    rank: 'species',
    unique_name: 'Larix kaempferi',
    lineage: [
      { name: 'Larix', ott_id: 994551, rank: 'genus', unique_name: 'Larix' },
      { name: 'Pinaceae', ott_id: 994067, rank: 'family', unique_name: 'Pinaceae' },
      { name: 'Pinales', ott_id: 4736806, rank: 'order', unique_name: 'Pinales' },
      { name: 'Pinidae', ott_id: 7580277, rank: 'subclass', unique_name: 'Pinidae' },
      { name: 'Acrogymnospermae', ott_id: 5296507, rank: 'no rank', unique_name: 'Acrogymnospermae' },
      { name: 'Spermatophyta', ott_id: 10218, rank: 'no rank', unique_name: 'Spermatophyta' },
      { name: 'Euphyllophyta', ott_id: 1007992, rank: 'no rank', unique_name: 'Euphyllophyta' },
      { name: 'Tracheophyta', ott_id: 10210, rank: 'phylum', unique_name: 'Tracheophyta' },
      { name: 'Embryophyta', ott_id: 56610, rank: 'no rank', unique_name: 'Embryophyta' },
      { name: 'Streptophyta', ott_id: 916750, rank: 'phylum', unique_name: 'Streptophyta' },
      { name: 'Chloroplastida', ott_id: 361838, rank: 'kingdom', unique_name: 'Chloroplastida' },
      { name: 'Archaeplastida', ott_id: 5268475, rank: 'kingdom', unique_name: 'Archaeplastida' },
      { name: 'Eukaryota', ott_id: 304358, rank: 'domain', unique_name: 'Eukaryota' },
      { name: 'cellular organisms', ott_id: 93302, rank: 'no rank', unique_name: 'cellular organisms' },
      { name: 'life', ott_id: 805080, rank: 'no rank', unique_name: 'life' }
    ]
  },
  gbif: {
    usage: {
      key: '6NYW7',
      name: 'Larix kaempferi (Lamb.) Carrière',
      canonicalName: 'Larix kaempferi',
      authorship: '(Lamb.) Carrière',
      rank: 'SPECIES',
      status: 'ACCEPTED'
    },
    classification: [
      { key: 'CS5HF', name: 'Eukaryota', rank: 'DOMAIN' },
      { key: 'P', name: 'Plantae', rank: 'KINGDOM' },
      { key: 'CMQ8S', name: 'Pteridobiotina', rank: 'SUBKINGDOM' },
      { key: 'TP', name: 'Tracheophyta', rank: 'PHYLUM' },
      { key: 'C7ZVJ', name: 'Pinopsida', rank: 'CLASS' },
      { key: 'C84L5', name: 'Pinidae', rank: 'SUBCLASS' },
      { key: 'C7ZVH', name: 'Pinales', rank: 'ORDER' },
      { key: 'C7ZVG', name: 'Pinaceae', rank: 'FAMILY' },
      { key: 'C676L', name: 'Larix', rank: 'GENUS' },
      { key: '6NYW7', name: 'Larix kaempferi', rank: 'SPECIES' }
    ],
    diagnostics: { matchType: 'EXACT' },
    synonym: false
  }
};

/** A genus whose parent is a tribe: the lineage starts with 'tribe', and Open Tree
 * files Monstereae under Pothoideae while the seed has it under Monsteroideae. */
export const SCINDAPSUS: ScienceFixture = {
  name: 'Scindapsus',
  ottId: 1049816,
  autocomplete: [{ is_higher: true, is_suppressed: false, ott_id: 1049816, unique_name: 'Scindapsus' }],
  matchNames: {
    context: 'Land plants',
    includes_approximate_matches: true,
    matched_names: ['Scindapsus'],
    results: [
      {
        matches: [
          {
            is_approximate_match: false,
            is_synonym: false,
            matched_name: 'Scindapsus',
            score: 1.0,
            taxon: { name: 'Scindapsus', ott_id: 1049816, rank: 'genus', unique_name: 'Scindapsus' }
          }
        ],
        name: 'Scindapsus'
      }
    ]
  },
  taxonInfo: {
    name: 'Scindapsus',
    ott_id: 1049816,
    rank: 'genus',
    unique_name: 'Scindapsus',
    lineage: [
      { name: 'Monstereae', ott_id: 61088, rank: 'tribe', unique_name: 'Monstereae' },
      { name: 'Pothoideae', ott_id: 1085575, rank: 'subfamily', unique_name: 'Pothoideae' },
      { name: 'Araceae', ott_id: 481972, rank: 'family', unique_name: 'Araceae' },
      { name: 'Alismatales', ott_id: 399481, rank: 'order', unique_name: 'Alismatales' },
      { name: 'Liliopsida', ott_id: 1058517, rank: 'class', unique_name: 'Liliopsida' },
      { name: 'Mesangiospermae', ott_id: 5298374, rank: 'no rank', unique_name: 'Mesangiospermae' },
      { name: 'Magnoliopsida', ott_id: 99252, rank: 'class', unique_name: 'Magnoliopsida' },
      { name: 'Spermatophyta', ott_id: 10218, rank: 'no rank', unique_name: 'Spermatophyta' },
      { name: 'Euphyllophyta', ott_id: 1007992, rank: 'no rank', unique_name: 'Euphyllophyta' },
      { name: 'Tracheophyta', ott_id: 10210, rank: 'phylum', unique_name: 'Tracheophyta' },
      { name: 'Embryophyta', ott_id: 56610, rank: 'no rank', unique_name: 'Embryophyta' },
      { name: 'Streptophyta', ott_id: 916750, rank: 'phylum', unique_name: 'Streptophyta' },
      { name: 'Chloroplastida', ott_id: 361838, rank: 'kingdom', unique_name: 'Chloroplastida' },
      { name: 'Archaeplastida', ott_id: 5268475, rank: 'kingdom', unique_name: 'Archaeplastida' },
      { name: 'Eukaryota', ott_id: 304358, rank: 'domain', unique_name: 'Eukaryota' },
      { name: 'cellular organisms', ott_id: 93302, rank: 'no rank', unique_name: 'cellular organisms' },
      { name: 'life', ott_id: 805080, rank: 'no rank', unique_name: 'life' }
    ]
  },
  gbif: {
    usage: {
      key: '8W3G7',
      name: 'Scindapsus Schott',
      canonicalName: 'Scindapsus',
      authorship: 'Schott',
      rank: 'GENUS',
      status: 'ACCEPTED'
    },
    classification: [
      { key: 'CS5HF', name: 'Eukaryota', rank: 'DOMAIN' },
      { key: 'P', name: 'Plantae', rank: 'KINGDOM' },
      { key: 'CMQ8S', name: 'Pteridobiotina', rank: 'SUBKINGDOM' },
      { key: 'TP', name: 'Tracheophyta', rank: 'PHYLUM' },
      { key: 'L2L', name: 'Liliopsida', rank: 'CLASS' },
      { key: '62287', name: 'Alismatales', rank: 'ORDER' },
      { key: '6M4', name: 'Araceae', rank: 'FAMILY' },
      { key: '8W3G7', name: 'Scindapsus', rank: 'GENUS' }
    ],
    diagnostics: { matchType: 'EXACT' },
    synonym: false
  }
};

/**
 * The recorded response for a request Phylla sends to Open Tree or GBIF, or
 * undefined when no fixture answers it.
 */
export function recordedScienceResponse(fixtures: ScienceFixture[], url: string, body?: string | null): unknown {
  const request = (body ? JSON.parse(body) : {}) as { name?: string; names?: string[]; ott_id?: number };
  const named = (name: string | null | undefined) =>
    fixtures.find((fixture) => fixture.name.toLowerCase() === name?.trim().toLowerCase());
  const { pathname, searchParams } = new URL(url);
  if (pathname.endsWith('/tnrs/autocomplete_name')) return named(request.name)?.autocomplete ?? [];
  if (pathname.endsWith('/tnrs/match_names')) return named(request.names?.[0])?.matchNames;
  if (pathname.endsWith('/taxonomy/taxon_info')) {
    return fixtures.find((fixture) => fixture.ottId === Number(request.ott_id))?.taxonInfo;
  }
  if (pathname.endsWith('/species/match')) return named(searchParams.get('scientificName'))?.gbif;
  return undefined;
}
