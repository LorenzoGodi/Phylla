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

export const POLICY = Object.freeze({
  id: 'unit-majority-4+coverage-2',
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
    'solid iff nestedMembers=∅ and (status∈{given,supported} or (status=contested and unsampledUnits=∅ and |supportingStudies|>|contestingStudies|)); shape rake iff arms≥3',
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
    expand: 'units-not-drawn-locally-with-no-rank-or-holding-two-local-children',
    status:
      'complete iff represented=total; unknown(unmatched_children) iff represented<total<=represented+unmatched; unknown(unverified_species) iff otherwise every missing unit is a species known only to nameListSources; partial otherwise',
    missingExamples: 'top-5-by-synth-tips-then-species-with-other-sources-then-by-name'
  }
});

export const COVERAGE_FLAGS = POLICY.coverage.excludedFlags;
/** OTT's name-list sources: a taxon known only to them may be a fossil, a synonym or a misspelling (`coverage.mjs`). */
export const NAME_LIST_SOURCES = new Set(POLICY.coverage.nameListSources);
/** OTT ranks of single species or below: one tip each, and many known to GBIF alone (see `coverage.mjs`). */
export const SPECIES_LEVEL_RANKS = new Set(['species', 'subspecies', 'varietas', 'variety', 'forma']);

export const TIP_RANKS = new Set(POLICY.tnrs.synonymRanks);
export const CORE_MAX_DEPTH = POLICY.anchors.coreMaxDepth;

export const ALGORITHM_VERSION = 'phylla-branch-support-5';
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
 * Stroke of a junction: dashed when the grouping is uncertain. That is when a child is nested in a sibling, when the
 * status is anything but given, supported or contested, or when the distinct studies that contest the grouping are at
 * least as many as those that support it. A contested grouping that most of its studies recover stays solid, so a
 * single dissenting study does not dash a textbook relationship, but only when its supporters sample every placed
 * child, as `supported` requires. `evidence` carries `supportingStudies`, `contestingStudies` and `unsampledUnits`
 * (the clade's evidence for the root of an anonymous clade).
 */
export function strokeOf(status, nestedMembers, evidence) {
  if (nestedMembers.length) return 'dashed';
  if (status === 'given' || status === 'supported') return 'solid';
  if (status !== 'contested') return 'dashed';
  const supporting = new Set(evidence?.supportingStudies ?? []).size;
  const contesting = new Set(evidence?.contestingStudies ?? []).size;
  if (evidence?.unsampledUnits?.length) return 'dashed';
  return supporting > contesting ? 'solid' : 'dashed';
}
export const shapeOf = (armCount) => (armCount >= 3 ? 'rake' : 'fork');
