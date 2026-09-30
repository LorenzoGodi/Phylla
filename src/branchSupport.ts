// Types of src/data/branch-support.json (schemaVersion 2), mirrored from the contract in
// scripts/lib/branch-support-output.mjs, which generates and validates the file. Types only: the canvas and the
// Inspector will read the file in the integration step.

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
  /** Distinct studies (keys of `studies`); absent at the root of a named parent. */
  evidence?: { supportingStudies: string[]; contestingStudies: string[]; unsampledUnits: string[] };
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
}

export interface CladeVerdict {
  status: Exclude<JunctionStatus, 'given'>;
  /** `contradicted`: what Open Tree groups instead (frontier units of the clade's named context). */
  synthAlternatives?: Array<{ units: string[]; status: JunctionStatus }>;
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
