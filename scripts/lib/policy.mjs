// The branch-support policy. Its canonical hash is recorded in every output (`policy.sha256`).

export const POLICY = Object.freeze({
  id: 'unit-majority-3',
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
  stroke: 'solid iff status∈{given,supported} and nestedMembers=∅; shape rake iff arms≥3'
});

export const TIP_RANKS = new Set(POLICY.tnrs.synonymRanks);
export const CORE_MAX_DEPTH = POLICY.anchors.coreMaxDepth;

export const ALGORITHM_VERSION = 'phylla-branch-support-3';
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

/** Stroke rule (§1.3). */
export const strokeOf = (status, nestedMembers) =>
  (status === 'given' || status === 'supported') && nestedMembers.length === 0 ? 'solid' : 'dashed';
export const shapeOf = (armCount) => (armCount >= 3 ? 'rake' : 'fork');
