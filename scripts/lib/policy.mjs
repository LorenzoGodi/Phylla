// The branch-support policy. Its canonical hash is recorded in every output (`policy.sha256`).

export const POLICY = Object.freeze({
  id: 'unit-majority-4',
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
    'solid iff nestedMembers=∅ and (status∈{given,supported} or (status=contested and unsampledUnits=∅ and |supportingStudies|>|contestingStudies|)); shape rake iff arms≥3'
});

export const TIP_RANKS = new Set(POLICY.tnrs.synonymRanks);
export const CORE_MAX_DEPTH = POLICY.anchors.coreMaxDepth;

export const ALGORITHM_VERSION = 'phylla-branch-support-4';
export const GENERATOR = 'scripts/review-branch-support.mjs';
export const SCHEMA_VERSION = 1;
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
