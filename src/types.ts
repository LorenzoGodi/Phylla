export type ViewMode = 'overview' | 'poster' | 'focus';
export type NodeAppearance = 'compact' | 'detailed';
export type NodeKind = 'taxon' | 'clade' | 'branch';
export type VerificationStatus = 'verified_source' | 'legacy_review' | 'legacy_incomplete' | 'local_override';
export type PlacementStatus = 'active' | 'local_override' | 'replaced';
export type ProposalStatus = 'draft' | 'applied' | 'rejected';
export type AuditCategory = 'unchanged' | 'synonym' | 'rank_changed' | 'placement_changed' | 'ambiguous' | 'error';

export interface ScientificNode {
  id: string;
  kind: NodeKind;
  rank: string | null;
  canonicalName: string | null;
  authorship: string | null;
  commonNames: string[];
  note: string | null;
  verificationStatus: VerificationStatus;
  externalIds: Record<string, string>;
  sourceIds: string[];
  legacyDepth?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Placement {
  id: string;
  childId: string;
  parentId: string;
  order: number;
  status: PlacementStatus;
  sourceIds: string[];
  createdAt: string;
  replacedAt?: string;
}

export interface SourceRecord {
  id: string;
  provider:
    | 'legacy'
    | 'catalogue-of-life'
    | 'open-tree'
    | 'apg-iv'
    | 'user'
    | 'kew-powo'
    | 'rhs'
    | 'flora-italia'
    | 'treccani'
    | 'uzh-vetpharm';
  externalId: string | null;
  datasetVersion: string | null;
  citation: string;
  url: string | null;
  accessedAt: string;
}

export interface CuratedEnrichmentEntry {
  nodeId: string;
  canonicalName: string;
  previousNote: string | null;
  commonNames: string[];
  note: string;
  sourceIds: string[];
}

export interface CuratedEnrichment {
  version: string;
  accessedAt: string;
  sources: SourceRecord[];
  entries: CuratedEnrichmentEntry[];
}

export interface ChangeProposal {
  id: string;
  nodeId: string;
  /** 'restore' reactivates the imported placement; absent on older records, which are moves. */
  kind?: 'move' | 'restore';
  previousPlacementId: string;
  proposedParentId: string;
  rationale: string;
  /** The user's source for a move; null for a restore, backed by the imported placement's sources. */
  sourceId: string | null;
  /** The node's status before this change, so a restore can bring it back. */
  previousVerificationStatus?: VerificationStatus;
  impactedDescendants: number;
  status: ProposalStatus;
  createdAt: string;
  appliedAt?: string;
}

export interface Specimen {
  id: string;
  taxonId: string;
  displayName: string;
  eventType: 'acquisition' | 'observation';
  eventDate: string | null;
  location: string;
  notes: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export type TagOrigin = 'bundled' | 'user';

/** First level of the reusable botanical tag catalogue. */
export interface TagTheme {
  id: string;
  slug: string;
  label: string;
  color: string;
  order: number;
  origin: TagOrigin;
  createdAt: string;
  updatedAt: string;
}

/** Second level of the catalogue. Every tag belongs to exactly one theme. */
export interface TagDefinition {
  id: string;
  themeId: string;
  slug: string;
  label: string;
  order: number;
  origin: TagOrigin;
  createdAt: string;
  updatedAt: string;
}

/** A botanical tag assigned to a scientific taxon (not to a specimen). */
export interface TaxonTagAssignment {
  id: string;
  taxonId: string;
  tagId: string;
  createdAt: string;
  updatedAt: string;
}

export interface AssignedTaxonTag {
  themeId: string;
  themeLabel: string;
  themeColor: string;
  themeOrder: number;
  tagId: string;
  tagLabel: string;
  tagOrder: number;
}

export interface PhotoAsset {
  id: string;
  specimenId: string;
  image: Blob;
  thumbnail: Blob;
  mimeType: 'image/webp';
  width: number;
  height: number;
  createdAt: string;
}

export interface LayoutState {
  id: ViewMode;
  viewport: { x: number; y: number; zoom: number };
  collapsedIds: string[];
  pinnedPositions: Record<string, { x: number; y: number }>;
  updatedAt: string;
}

export interface LookupCache {
  key: string;
  payload: unknown;
  expiresAt: string;
}

export interface AuditResult {
  id: string;
  runId: string;
  nodeId: string;
  category: AuditCategory;
  summary: string;
  proposedName?: string;
  proposedRank?: string;
  providerPayload?: unknown;
  checkedAt: string;
}

export interface AppMeta {
  key: string;
  value: unknown;
}

export interface RankDefinition {
  key: string;
  label: string;
  color: string;
  chip: string;
  italic: boolean;
  index: number;
}

export interface SeedData {
  schemaVersion: number;
  datasetVersion: string;
  generatedAt: string;
  stats: {
    nodes: number;
    placements: number;
    anonymousBranches: number;
    incomplete: number;
    verified?: number;
    reviewRequired?: number;
    enriched?: number;
    commonNamesAdded?: number;
    notesAdded?: number;
  };
  ranks: RankDefinition[];
  sources: SourceRecord[];
  nodes: ScientificNode[];
  placements: Placement[];
}

export interface TaxonCandidate {
  name: string;
  uniqueName: string;
  ottId: string;
}

export interface ResolvedTaxon {
  candidate: TaxonCandidate;
  canonicalName: string;
  authorship: string | null;
  rank: string | null;
  accepted: boolean;
  ambiguous: boolean;
  lineage: Array<{ name: string; rank: string | null; ottId: string }>;
  gbifPayload: unknown;
  openTreePayload: unknown;
  conflict: string | null;
}
