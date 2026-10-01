// Types of src/data/branch-support.json (schemaVersion 2), mirrored from the contract in
// scripts/lib/branch-support-output.mjs, which generates and validates the file, and the parts of its policy
// (scripts/lib/policy.mjs) the canvas re-applies when a view hides some children.
import branchSupportJson from './data/branch-support.json';

export type JunctionStatus =
  | 'given'
  | 'supported'
  | 'contested'
  | 'taxonomy_only'
  | 'no_direct_support'
  | 'contradicted'
  | 'unresolved_in_synth'
  | 'untestable';

export type JunctionReason = 'members_nested' | 'members_unresolved' | 'shared_anchor' | 'unplaced_members';

export interface ChildArm {
  childId: string;
}

export interface Junction {
  /** `root`, or `j` + 8 hex digits of the hash of its sorted child ids. */
  id: string;
  /** Two or more. */
  arms: Array<Junction | ChildArm>;
  /** `given` only at the root of a named parent. */
  status: JunctionStatus;
  stroke: 'solid' | 'dashed';
  /** `rake` from three arms up. */
  shape: 'fork' | 'rake';
  reasons: JunctionReason[];
  /** Child arms nested in a sibling in the synthetic tree (`^`). */
  nestedMembers: string[];
  /** Child arms scattered in a synth polytomy with a sibling (`°`). */
  unresolvedMembers: string[];
  /** Root only: children with nothing the synth places (`?`). */
  unplacedMembers: string[];
  /** One per nested member, when there is one: why Open Tree cannot separate it from the siblings it holds. */
  nestedVia?: NestedVia[];
  /**
   * Inner junction only, `contradicted`: poster taxa outside the parent that Open Tree places inside the grouping
   * (Aquifoliales beside Garryales among the lamiids). The root of an anonymous clade has them in `clades`.
   */
  mixedWith?: string[];
  /**
   * Distinct studies (keys of `studies`); absent at the root of a named parent. A study with results both ways is in
   * neither list but in `mixedStudies` (only when there is one), and counts on neither side.
   */
  evidence?: {
    supportingStudies: string[];
    contestingStudies: string[];
    unsampledUnits: string[];
    mixedStudies?: string[];
  };
}

/**
 * A nested member (`^`) and the poster taxa below it that make it inseparable from `siblings` in the synthetic tree:
 * `with` group with those siblings (Dilleniales with Gunnerales), `outside` sit outside them and the rest of the
 * member (Vitales beside Saxifragales and the other rosids). Both can be empty when no taxon is to blame.
 */
export interface NestedVia {
  member: string;
  siblings: string[];
  with: string[];
  outside: string[];
}

export type ChildIntegrity = 'coherent' | 'entangled_nested' | 'entangled_unresolved' | 'unplaced';

export interface ParentPlan {
  parentId: string;
  parentName: string | null;
  parentKind: 'taxon' | 'clade' | 'branch';
  /** Active children, in local order. */
  childIds: string[];
  overridePlacementIds: string[];
  root: Junction;
  children: Record<string, { integrity: ChildIntegrity }>;
}

export type CoverageStatus = 'complete' | 'partial' | 'not_applicable' | 'unknown';

export type CoverageReason =
  | 'local_clade'
  | 'infraspecific_children'
  | 'no_ott_mapping'
  | 'name_ambiguous'
  | 'synonym_above_tip_rank'
  | 'no_exclusive_ott_taxon'
  | 'no_comparable_children'
  | 'unmatched_children'
  | 'unverified_species';

/** One per local parent with at least one child; the canvas marks only `partial`. */
export interface Coverage {
  status: CoverageStatus;
  /** Always for `not_applicable` and `unknown`, and for an anonymous clade (`local_clade`). */
  reason?: CoverageReason;
  /**
   * OTT children (units) holding a local child; with `total` and `childRank` whenever measured: `complete`,
   * `partial`, and `unknown` for `unmatched_children` or `unverified_species`.
   */
  represented?: number;
  /** Comparable OTT children (units). */
  total?: number;
  /** OTT rank of most units (`family`, `genus`, `no rank`…); `ranks` says whether they are mixed. */
  childRank?: string;
  /** Units per OTT rank, only when mixed. */
  ranks?: Record<string, number>;
  /** Up to 5 units not represented, largest first. */
  missingExamples?: string[];
  /** Local children OTT places outside the parent. */
  outsideChildIds?: string[];
  /** Local children OTT places only among the units that do not count. */
  excludedChildIds?: string[];
  /** Local children without an OTT taxon of their own. */
  unmatchedChildIds?: string[];
  /** For each of `outsideChildIds`, the OTT taxon that files it (`Pisum` for Lathyrus oleraceus). */
  outsideIn?: Record<string, string>;
  /** Units are species, whose OTT lists hold synonyms and hybrids: show neither the ratio nor the examples. */
  countsReliable?: false;
  /** Nothing represented because OTT files the poster's children elsewhere: lead with that, not with "0 of N". */
  representedElsewhere?: true;
}

export interface CladeVerdict {
  status: Exclude<JunctionStatus, 'given'>;
  /** `contradicted`: what Open Tree groups instead (frontier units of the clade's named context). */
  synthAlternatives?: Array<{ units: string[]; status: JunctionStatus }>;
  /** `contradicted`: poster taxa outside the clade's named context that Open Tree places inside the clade. */
  mixedWith?: string[];
  /** `untestable`: units with nothing the synth places. */
  unplacedUnits?: string[];
}

export interface StudyRef {
  shortLabel: string;
  year: number | null;
  doi: string | null;
  url: string;
}

export interface BranchSupportFile {
  schemaVersion: 2;
  kind: 'phylla-branch-support';
  generator: string;
  algorithmVersion: string;
  policy: { id: string; sha256: string };
  input: { seedDatasetVersion: string; seedTopologySha256: string; scientificReviewVersion: string };
  provider: { synthId: string; taxonomyVersion: string; recordedOn: string; recordingSha256: string };
  counts: {
    parents: number;
    clades: number;
    junctions: { total: number; solid: number; dashed: number; rakes: number };
    innerJunctionStatuses: Partial<Record<JunctionStatus, number>>;
    cladeStatuses: Partial<Record<JunctionStatus, number>>;
    children: Record<ChildIntegrity, number>;
    coverage: Record<CoverageStatus, number>;
  };
  /** One per parent with two or more children. */
  parents: Record<string, ParentPlan>;
  coverage: Record<string, Coverage>;
  clades: Record<string, CladeVerdict>;
  studies: Record<string, StudyRef>;
  contentSha256: string;
}

/** What the canvas reads of the file: each parent's plan and coverage. Tests pass synthetic ones. */
export type BranchSupport = Pick<BranchSupportFile, 'parents' | 'coverage'>;

/** The bundled verification (see `pnpm review:branch-support`). */
export const BRANCH_SUPPORT = branchSupportJson as BranchSupportFile;

/**
 * Stroke of a junction, as `strokeOf` in scripts/lib/policy.mjs decides it: dashed when the grouping is uncertain.
 * That is when a child is nested in a sibling, when the status is anything but given, supported or contested, or
 * when the distinct studies that contest the grouping are at least as many as those that support it (and a
 * contested grouping stays dashed while its supporters leave a placed child unsampled). A study with results both
 * ways is in neither list, so it counts on neither side. The canvas calls it with the nested members a view still
 * shows, so hiding them can make a junction solid.
 */
export function strokeOf(
  status: JunctionStatus,
  nestedMembers: readonly string[],
  evidence?: Junction['evidence']
): Junction['stroke'] {
  if (nestedMembers.length) return 'dashed';
  if (status === 'given' || status === 'supported') return 'solid';
  if (status !== 'contested') return 'dashed';
  if (evidence?.unsampledUnits.length) return 'dashed';
  const supporting = new Set(evidence?.supportingStudies ?? []).size;
  const contesting = new Set(evidence?.contestingStudies ?? []).size;
  return supporting > contesting ? 'solid' : 'dashed';
}

/** A junction and every junction below it, from the root down: a plan's, or a fork the canvas draws from one. */
export function junctionsOf<T extends { arms: ReadonlyArray<T | ChildArm> }>(root: T): T[] {
  return [root, ...root.arms.flatMap((arm) => ('childId' in arm ? [] : junctionsOf(arm)))];
}

/** Shape of a junction with `armCount` arms: a rake from three arms up (`shapeOf` in policy.mjs). */
export const shapeOf = (armCount: number): Junction['shape'] => (armCount >= 3 ? 'rake' : 'fork');
