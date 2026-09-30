import type { ScientificNode } from './types';

/** Rank keys of the Poster vocabulary, in column order (`seed.ranks`). */
export const POSTER_RANK_KEYS = [
  'dominio',
  'clade',
  'classe',
  'ordine',
  'famiglia',
  'sottofamiglia',
  'tribù',
  'sottotribù',
  'genere',
  'sottogenere',
  'specie',
  'sottospecie',
  'cultivar'
] as const;

export type PosterRankKey = (typeof POSTER_RANK_KEYS)[number];

/** Shared between calls (memoised): never mutate it. */
export interface NormalizedRank {
  /** Poster key. Named groups without a Poster rank are 'clade', like the seed's clades. */
  readonly rank: PosterRankKey;
  /** The rank as an external source spelled it, in lower case; null for Poster keys and missing ranks. */
  readonly sourceRank: string | null;
  readonly kind: 'taxon' | 'clade';
}

const lookupKey = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');

const POSTER_KEY_BY_LOOKUP = new Map<string, PosterRankKey>(POSTER_RANK_KEYS.map((key) => [lookupKey(key), key]));

// Open Tree and GBIF/COL vocabularies: the inverse of `rankMap` in
// scripts/review-scientific-data.mjs. Every other rank ('no rank', subclass,
// section, phylum…) has no Poster column and becomes a clade.
const SOURCE_RANKS = new Map<string, PosterRankKey>([
  ['domain', 'dominio'],
  ['superkingdom', 'dominio'],
  ['class', 'classe'],
  ['order', 'ordine'],
  ['family', 'famiglia'],
  ['subfamily', 'sottofamiglia'],
  ['tribe', 'tribù'],
  ['subtribe', 'sottotribù'],
  ['genus', 'genere'],
  ['subgenus', 'sottogenere'],
  ['species', 'specie'],
  ['subspecies', 'sottospecie'],
  // Infraspecific ranks without a column of their own share the subspecies
  // column. A visual choice only: `sourceRank` keeps the original.
  ['varietas', 'sottospecie'],
  ['variety', 'sottospecie'],
  ['subvariety', 'sottospecie'],
  ['forma', 'sottospecie'],
  ['form', 'sottospecie'],
  ['subform', 'sottospecie'],
  ['cultivar', 'cultivar']
]);

const cache = new Map<string, NormalizedRank>();

/**
 * Maps a rank from any vocabulary the app meets (the Poster's Italian keys,
 * Open Tree's and GBIF's English ranks, in any case) onto the Poster's keys.
 * The layout solver reads these keys, so an added taxon must never keep a rank
 * the Poster does not know.
 */
export function normalizeRank(raw: string | null | undefined): NormalizedRank {
  const source = raw?.trim().toLowerCase() ?? '';
  const cached = cache.get(source);
  if (cached) return cached;
  const key = lookupKey(source);
  const poster = POSTER_KEY_BY_LOOKUP.get(key);
  const mapped = SOURCE_RANKS.get(key);
  const normalized: NormalizedRank = poster
    ? { rank: poster, sourceRank: null, kind: poster === 'clade' ? 'clade' : 'taxon' }
    : mapped
      ? { rank: mapped, sourceRank: source, kind: 'taxon' }
      : { rank: 'clade', sourceRank: source || null, kind: 'clade' };
  cache.set(source, normalized);
  return normalized;
}

export function isPosterRankKey(value: string | null | undefined): value is PosterRankKey {
  return value != null && (POSTER_RANK_KEYS as readonly string[]).includes(value);
}

/** Poster rank of a stored node, or null for anonymous junctions. */
export function posterRankOf(node: Pick<ScientificNode, 'kind' | 'rank'>): PosterRankKey | null {
  return node.kind === 'branch' ? null : normalizeRank(node.rank).rank;
}
