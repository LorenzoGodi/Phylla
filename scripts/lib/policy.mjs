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
 */
const APG_SUNK_FAMILIES = Object.freeze({
  // APG IV: Asparagaceae s.l., with Scilloideae (Hyacinthaceae) and Lomandroideae (Laxmanniaceae).
  Hyacinthaceae: 'Asparagaceae',
  Laxmanniaceae: 'Asparagaceae',
  // APG IV: Amaranthaceae includes Chenopodiaceae.
  Chenopodiaceae: 'Amaranthaceae',
  // APG IV: Vitaceae includes Leea (Leeaceae).
  Leeaceae: 'Vitaceae'
});

export const POLICY = Object.freeze({
  id: 'unit-majority-5+coverage-3',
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
  // A study with trees on both sides of a grouping counts on neither: it leaves both lists for `mixedStudies`, and
  // the supporting trees of a mixed study do not sample the units either.
  mixedStudies: 'neither-side',
  // A local clade whose synth MRCA (in Γ) holds an anchor of a poster taxon outside the clade's context, other than
  // one that holds a clade anchor itself (a wider circumscription), is contradicted.
  outsideContext: 'mrca-holds-foreign-anchor⇒contradicted',
  // A nested member names the taxa that cross: its anchors outside its largest clade free of the siblings it holds.
  nestedVia: 'anchors-outside-the-largest-sibling-free-clade',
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
/** OTT family → the APG IV family that absorbs it (`POLICY.coverage.apgSunk`). */
export const APG_SUNK = new Map(Object.entries(POLICY.coverage.apgSunk));
/** OTT's name-list sources: a taxon known only to them may be a fossil, a synonym or a misspelling (`coverage.mjs`). */
export const NAME_LIST_SOURCES = new Set(POLICY.coverage.nameListSources);
/** OTT ranks of single species or below: one tip each, and many known to GBIF alone (see `coverage.mjs`). */
export const SPECIES_LEVEL_RANKS = new Set(['species', 'subspecies', 'varietas', 'variety', 'forma']);

export const TIP_RANKS = new Set(POLICY.tnrs.synonymRanks);
export const CORE_MAX_DEPTH = POLICY.anchors.coreMaxDepth;

export const ALGORITHM_VERSION = 'phylla-branch-support-6';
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
 * (the clade's evidence for the root of an anonymous clade); a study with results both ways is in neither list
 * (`mixedStudies`), so it counts on neither side.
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
