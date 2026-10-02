// The branch-support policy. Its canonical hash is recorded in every output (`policy.sha256`).

// Flags that leave an OTT child out of the coverage count (see `coverage.mjs`).
const COVERAGE_EXCLUDED_FLAGS = Object.freeze([
  'barren',
  'environmental',
  'extinct',
  'extinct_inherited',
  'hidden',
  'hybrid',
  'inconsistent',
  'infraspecific',
  'merged',
  'not_otu',
  'unplaced',
  'viral',
  'was_container'
]);

/**
 * OTT families that APG IV (2016) sinks into another family, among the OTT children this release compares: a sunk
 * family is not a unit of its own, and a local child it holds counts for the family that absorbs it (see
 * `coverage.mjs`). Only entries that occur among the counted units of ott3.7draft3 are kept; others APG IV also sinks
 * (Agavaceae, Ruscaceae, Themidaceae, Hemerocallidaceae, Aceraceae, Hippocastanaceae, Myrsinaceae…) are `barren` in
 * OTT, and Turneraceae is empty in the synthesis: they are already left out.
 *
 * `as` names what the sunk family is within the absorbing one, which counts it among its own units: the APG IV
 * subfamily it became (a unit of that name OTT already lists, Lomandroideae, is the same unit), or, as `null`, the
 * sunk family's own OTT children (its subfamilies). `null` is for Chenopodiaceae, whose seven subfamilies (Betoideae,
 * Camphorosmoideae, Chenopodioideae, Corispermoideae, Salicornioideae, Salsoloideae, Suaedoideae; Hernández-Ledesma et
 * al. 2015) join those of Amaranthaceae s.str.; the poster has no Amaranthaceae, so this release never counts them.
 */
const APG_SUNK_FAMILIES = Object.freeze({
  // APG IV: Asparagaceae s.l., with Scilloideae (Hyacinthaceae) and Lomandroideae (Laxmanniaceae).
  Hyacinthaceae: Object.freeze({ into: 'Asparagaceae', as: 'Scilloideae' }),
  Laxmanniaceae: Object.freeze({ into: 'Asparagaceae', as: 'Lomandroideae' }),
  // APG IV: Amaranthaceae includes Chenopodiaceae.
  Chenopodiaceae: Object.freeze({ into: 'Amaranthaceae', as: null }),
  // APG IV: Vitaceae includes Leea (Leeaceae), as subfamily Leeoideae beside Vitoideae.
  Leeaceae: Object.freeze({ into: 'Vitaceae', as: 'Leeoideae' })
});

export const POLICY = Object.freeze({
  id: 'unit-majority-8+coverage-5',
  tnrs: { contextName: 'Land plants', synonymRanks: ['specie', 'sottospecie', 'cultivar'] },
  anchors: {
    includeInternalNamedNodes: true,
    emptyShellAboveTipRanks: true,
    brokenLeaf: 'majority-core',
    brokenInternal: 'majority-core-when-topmost-in-a-unit',
    coreMajority: 'strict>0.5',
    coreChoice: 'first-on-majority-spine-without-other-seed-anchors-and-mostly-own-tips',
    coreFixpoint: 'recompute-against-all-anchors-max-2-rounds',
    coreMaxDepth: 4,
    membershipCheck: true,
    swallowingAnchor: 'set-aside-unless-only-anchors-else-nested',
    impureCore: 'member-anchors',
    barrenOrder: 'type-family'
  },
  support: {
    candidates: 'S∪C1',
    sourceTrees: 'exemplified_phylo',
    duplicates: 'drop-arbitrary-non-monophyletic-copies',
    rule: 'contested>supported>taxonomy_only>no_direct_support',
    supportedNeeds: 'every-placed-unit-sampled-by-a-supporting-tree',
    rogueTips: 'majority',
    tier2: 'on'
  },
  stroke:
    'solid iff arms_mixed∉reasons and (status∈{given,supported} or (status=contested and unsampledUnits=∅ and |supportingStudies|>|contestingStudies|)); shape rake iff arms≥3',
  // An inner grouping most studies reject is not drawn: its arms join the junction above (owner's decision of
  // 2026-10-01). Counts after the mixed studies leave both lists; a root is never dissolved.
  dissolve:
    'inner junction with status=contested and (|supportingStudies|=0 or |contestingStudies|≥2×|supportingStudies|)',
  // A study with trees on both sides of a grouping counts on neither: it leaves both lists for `mixedStudies`, and
  // the supporting trees of a mixed study do not sample the units either.
  mixedStudies: 'neither-side',
  // A local clade whose synth MRCA (in Γ) holds an anchor of a poster taxon outside the clade's context, other than
  // one that holds a clade anchor itself (a wider circumscription), is contradicted.
  outsideContext: 'mrca-holds-foreign-anchor⇒contradicted',
  // M1: what the synth groups instead of a contradicted clade is a clade among its context's units only; it is
  // reported only when the same test finds no poster taxon from outside the context inside its MRCA, so that it holds
  // in every enclosing context (Santalales with Caryophyllales among the superasterids does not: the superrosids sit
  // between them). The audit keeps the others.
  synthAlternatives: 'cluster-of-the-context and mrca-holds-no-foreign-anchor, else audit-only',
  // F1: a fork whose arms the synth nests, or a grouping it mixes with taxa from outside (when that is its only
  // problem), is explained by the fewest poster taxa that move ("rogue" taxa): removing them leaves every arm a clade,
  // or the grouping's MRCA free of outside taxa. At most two thirds of a group's anchors may move. Every smallest set is
  // recorded; a tie goes to the sets with the fewest taxa the synth scatters, then to those with the most taxa that
  // already move (at the same fork, or at a fork of a plan above), each a named rule the generator reports; a tie
  // neither settles explains nothing.
  moves:
    'smallest-set≤3-of-poster-taxa; ≤two-thirds-of-each-group; ties: fewest-scattered, then-most-already-moving; else⇒none',
  // Each taxon that moves has its incoming arm dashed, not the fork (lead's correction of 2026-10-01). A nesting no
  // move explains leaves the split itself uncertain: the fork is dashed (`arms_mixed`). A mixed grouping that moves
  // explain takes the status of its own test, within its context or among the parent's children.
  uncertainPlacements: 'moved taxa; unexplained-nesting⇒fork-dashed; explained-mixing⇒status-of-the-inner-test',
  // Where the synth puts a moved taxon: the poster taxa of its sister group among the junction's anchors, or those it
  // is mixed with when the synth does not keep it together.
  synthSister: 'sister-group-in-the-restriction, else-the-taxa-inside-its-mrca(synthMixed)',
  // Study labels: one author by surname, two joined by "&", more as the first one "et al.".
  studyLabel: 'surname|surname-&-surname|surname-et-al. + year',
  coverage: {
    source: 'ott-taxon_info-children',
    members: 'mapped-named-nodes-of-the-child-subtree+type-family-of-barren-order',
    unmappedClade: 'lca-of-top-members-if-no-other-seed-node-inside',
    excludedFlags: COVERAGE_EXCLUDED_FLAGS,
    countedFlags: ['incertae_sedis', 'incertae_sedis_inherited', 'sibling_higher'],
    alsoExcluded: [
      'is_suppressed_from_synth',
      'rank=no rank - terminal',
      'placeholder-name',
      'no-ncbi-source-above-species',
      'empty-in-synth-above-species'
    ],
    placeholderName:
      '(?:^|\\s)(?:sp|spp|cf|aff)\\.(?:\\s|$)|(?:^|\\s)hybr\\.?$|environmental sample|^(?:unclassified|uncultured|unidentified)\\s|^unkn?own$|/',
    nameListSources: ['gbif', 'irmng', 'worms'],
    hybridName: '×|(?:^|\\s)x\\s',
    apgSunk: APG_SUNK_FAMILIES,
    // A local child counts for one unit: its own OTT taxon's when that lies in a unit, its members' otherwise (a
    // container OTT does not count, as for Pinopsida). A unit holding only poster members of a child counted elsewhere
    // is OTT's synonymy (Pisum, for Lathyrus oleraceus in Lathyrus): sunk into that child's unit, neither counted nor
    // missing.
    childUnit: 'own-taxon-unit-else-members; unit-holding-only-members-of-children-counted-elsewhere-is-sunk',
    // A unit two or more local children count lumps groups the poster keeps apart (OTT's Aroideae holds the poster's
    // Aroideae and Zamioculcadoideae): the record names them, and the app shows no ratio and no missing units.
    lumpedChildren: 'unit-counted-by-≥2-children⇒mergedChildIds',
    shownElsewhere: 'a-unit-the-poster-draws-outside-the-parent-does-not-count',
    speciesCounts: 'unreliable',
    elsewhereOnly: 'represented=0-and-outsideChildIds≠∅',
    expand: 'units-not-drawn-locally-with-no-rank-or-holding-two-local-children',
    status:
      'complete iff represented=total; unknown(unmatched_children) iff represented<total<=represented+unmatched; unknown(unverified_species) iff otherwise every missing unit is a species known only to nameListSources; partial otherwise',
    missingExamples: 'top-5-by-synth-tips-then-species-with-other-sources-then-by-name'
  }
});

export const COVERAGE_FLAGS = POLICY.coverage.excludedFlags;
/** OTT family → `{into, as}`: the APG IV family that absorbs it, and what it is there (`POLICY.coverage.apgSunk`). */
export const APG_SUNK = new Map(Object.entries(POLICY.coverage.apgSunk));
/** OTT's name-list sources: a taxon known only to them may be a fossil, a synonym or a misspelling (`coverage.mjs`). */
export const NAME_LIST_SOURCES = new Set(POLICY.coverage.nameListSources);
/** OTT ranks of single species or below: one tip each, and many known to GBIF alone (see `coverage.mjs`). */
export const SPECIES_LEVEL_RANKS = new Set(['species', 'subspecies', 'varietas', 'variety', 'forma']);

export const TIP_RANKS = new Set(POLICY.tnrs.synonymRanks);
export const CORE_MAX_DEPTH = POLICY.anchors.coreMaxDepth;

export const ALGORITHM_VERSION = 'phylla-branch-support-9';
export const GENERATOR = 'scripts/review-branch-support.mjs';
export const SCHEMA_VERSION = 2;
export const FILE_KIND = 'phylla-branch-support';
export const API_BASE = 'https://api.opentreeoflife.org/v3';
export const filesBase = (synthId) => `https://files.opentreeoflife.org/synthesis/${synthId}/output`;
export const releaseUrl = (synthId) =>
  `https://tree.opentreeoflife.org/about/synthesis-release/${synthId.replace(/^opentree/, 'v')}`;
export const studyUrl = (studyId) => `https://tree.opentreeoflife.org/curator/study/view/${studyId}`;

/** Taxonomy keys in `supported_by` & co. (e.g. `ott3.7draft3`) are not source trees. */
export const TAXONOMY_KEY = /^ott\d/;

/**
 * Stroke of a junction: dashed when the grouping is uncertain on the evidence. That is when the status is anything but
 * given, supported or contested, or when the distinct studies that contest the grouping are at least as many as those
 * that support it. A contested grouping that most of its studies recover stays solid, so a single dissenting study does
 * not dash a textbook relationship, but only when its supporters sample every placed child, as `supported` requires.
 * `evidence` carries `supportingStudies`, `contestingStudies` and `unsampledUnits` (the clade's evidence for the root of
 * an anonymous clade); a study with results both ways is in neither list (`mixedStudies`), so it counts on neither
 * side. A child nested in a sibling does not dash the fork when a few taxa that move explain it: their incoming arms
 * are dashed instead (`uncertainPlacements`). When none do (`arms_mixed` among `reasons`), the split is uncertain.
 */
export function strokeOf(status, evidence, reasons = []) {
  if (reasons.includes('arms_mixed')) return 'dashed';
  if (status === 'given' || status === 'supported') return 'solid';
  if (status !== 'contested') return 'dashed';
  const supporting = new Set(evidence?.supportingStudies ?? []).size;
  const contesting = new Set(evidence?.contestingStudies ?? []).size;
  if (evidence?.unsampledUnits?.length) return 'dashed';
  return supporting > contesting ? 'solid' : 'dashed';
}
export const shapeOf = (armCount) => (armCount >= 3 ? 'rake' : 'fork');

/**
 * Whether the studies reject an inner grouping (`POLICY.dissolve`): contested with no supporting study, or with at
 * least twice as many contesting as supporting ones. Such a grouping dissolves into the junction above, which then
 * claims no order among the arms it receives.
 */
export function isRejected(status, evidence) {
  if (status !== 'contested') return false;
  const supporting = new Set(evidence?.supportingStudies ?? []).size;
  const contesting = new Set(evidence?.contestingStudies ?? []).size;
  return supporting === 0 || contesting >= 2 * supporting;
}
