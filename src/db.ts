import Dexie, { type EntityTable } from 'dexie';
import { createAlignedIndex, posterLayoutIssue } from './cladogram';
import curatedEnrichmentJson from './data/curated-enrichment.json';
import seedJson from './data/seed.json';
import { nextChildOrder } from './domain';
import { isPosterRankKey, normalizeRank } from './ranks';
import { BUNDLED_TAG_DEFINITIONS, BUNDLED_TAG_THEMES, cleanTagLabel, TAG_CATALOG_VERSION, tagSlug } from './tags';
import type {
  AppMeta,
  AuditResult,
  ChangeProposal,
  CuratedEnrichment,
  LayoutState,
  LookupCache,
  NodeAppearance,
  PhotoAsset,
  Placement,
  ScientificNode,
  SeedData,
  SourceRecord,
  Specimen,
  TagDefinition,
  TagTheme,
  TaxonTagAssignment,
  VerificationStatus
} from './types';

const seed = seedJson as SeedData;
const curatedEnrichment = curatedEnrichmentJson as CuratedEnrichment;

export class PhyllaDatabase extends Dexie {
  nodes!: EntityTable<ScientificNode, 'id'>;
  placements!: EntityTable<Placement, 'id'>;
  sources!: EntityTable<SourceRecord, 'id'>;
  proposals!: EntityTable<ChangeProposal, 'id'>;
  specimens!: EntityTable<Specimen, 'id'>;
  photos!: EntityTable<PhotoAsset, 'id'>;
  layoutStates!: EntityTable<LayoutState, 'id'>;
  lookupCache!: EntityTable<LookupCache, 'key'>;
  auditResults!: EntityTable<AuditResult, 'id'>;
  appMeta!: EntityTable<AppMeta, 'key'>;
  tagThemes!: EntityTable<TagTheme, 'id'>;
  tagDefinitions!: EntityTable<TagDefinition, 'id'>;
  taxonTagAssignments!: EntityTable<TaxonTagAssignment, 'id'>;

  constructor(name = 'phylla') {
    super(name);
    const baseStores = {
      nodes: 'id, canonicalName, rank, verificationStatus, *commonNames',
      placements: 'id, childId, parentId, status, [childId+status]',
      sources: 'id, provider, externalId',
      proposals: 'id, nodeId, status, createdAt',
      specimens: 'id, taxonId, displayName, *tags, updatedAt',
      photos: 'id, specimenId, createdAt',
      layoutStates: 'id',
      lookupCache: 'key, expiresAt',
      auditResults: 'id, runId, nodeId, category, checkedAt',
      appMeta: 'key'
    };
    this.version(1).stores(baseStores);
    this.version(2).stores({
      ...baseStores,
      tagThemes: 'id, &slug, order, origin',
      tagDefinitions: 'id, themeId, &[themeId+slug], [themeId+order], origin',
      taxonTagAssignments: 'id, taxonId, tagId, &[taxonId+tagId], updatedAt'
    });
  }
}

export const db = new PhyllaDatabase();
export const DATABASE_VERSION = 2;

const defaultPosterLayout = (): LayoutState => ({
  id: 'poster',
  viewport: { x: 0, y: 0, zoom: 0.75 },
  collapsedIds: [],
  pinnedPositions: {},
  updatedAt: new Date().toISOString()
});

export const DEFAULT_NODE_APPEARANCE: NodeAppearance = 'compact';

/**
 * Installs the reusable catalogue only. Deliberately creates no taxon
 * assignments: botanical traits remain an explicit user choice.
 */
export async function ensureBundledTagCatalog(database = db): Promise<void> {
  await database.transaction('rw', [database.tagThemes, database.tagDefinitions, database.appMeta], async () => {
    await database.tagThemes.bulkPut(BUNDLED_TAG_THEMES);
    await database.tagDefinitions.bulkPut(BUNDLED_TAG_DEFINITIONS);
    await database.appMeta.put({ key: 'tagCatalogVersion', value: TAG_CATALOG_VERSION });
  });
}

export interface CustomTagDraft {
  themeId?: string;
  themeLabel?: string;
  tagLabel: string;
}

/** Atomically replaces the structured botanical tags of one taxon. */
export async function saveTaxonTagSelection(
  input: {
    taxonId: string;
    selectedTagIds: Iterable<string>;
    customTag?: CustomTagDraft;
  },
  database = db
): Promise<string[]> {
  const selectedTagIds = new Set(input.selectedTagIds);
  const now = new Date().toISOString();

  return database.transaction(
    'rw',
    [database.nodes, database.tagThemes, database.tagDefinitions, database.taxonTagAssignments],
    async () => {
      const taxon = await database.nodes.get(input.taxonId);
      if (!taxon || taxon.kind !== 'taxon') throw new Error('Il taxon selezionato non è disponibile');

      if (input.customTag) {
        const tagLabel = cleanTagLabel(input.customTag.tagLabel);
        const tagKey = tagSlug(tagLabel);
        if (!tagLabel || !tagKey) throw new Error('Inserisci un nome valido per il nuovo tag');

        let theme = input.customTag.themeId ? await database.tagThemes.get(input.customTag.themeId) : undefined;
        if (!theme) {
          const themeLabel = cleanTagLabel(input.customTag.themeLabel ?? '');
          const themeKey = tagSlug(themeLabel);
          if (!themeLabel || !themeKey) throw new Error('Inserisci il tema del nuovo tag');
          theme = await database.tagThemes.where('slug').equals(themeKey).first();
          if (!theme) {
            const themes = await database.tagThemes.toArray();
            theme = {
              id: `theme:user:${crypto.randomUUID()}`,
              slug: themeKey,
              label: themeLabel,
              color: '#68786d',
              order: Math.max(0, ...themes.map((candidate) => candidate.order)) + 10,
              origin: 'user',
              createdAt: now,
              updatedAt: now
            };
            await database.tagThemes.add(theme);
          }
        }

        let definition = await database.tagDefinitions.where('[themeId+slug]').equals([theme.id, tagKey]).first();
        if (!definition) {
          const themeTags = await database.tagDefinitions.where('themeId').equals(theme.id).toArray();
          definition = {
            id: `tag:user:${crypto.randomUUID()}`,
            themeId: theme.id,
            slug: tagKey,
            label: tagLabel,
            order: Math.max(0, ...themeTags.map((candidate) => candidate.order)) + 10,
            origin: 'user',
            createdAt: now,
            updatedAt: now
          };
          await database.tagDefinitions.add(definition);
        }
        selectedTagIds.add(definition.id);
      }

      const uniqueTagIds = [...selectedTagIds];
      const definitions = await database.tagDefinitions.bulkGet(uniqueTagIds);
      if (definitions.some((definition) => !definition)) {
        throw new Error('Uno dei tag selezionati non esiste più');
      }

      const previous = await database.taxonTagAssignments.where('taxonId').equals(input.taxonId).toArray();
      const previousByTag = new Map(previous.map((assignment) => [assignment.tagId, assignment]));
      await database.taxonTagAssignments.where('taxonId').equals(input.taxonId).delete();
      if (uniqueTagIds.length) {
        await database.taxonTagAssignments.bulkPut(
          uniqueTagIds.map((tagId): TaxonTagAssignment => ({
            id: `assignment:${input.taxonId}:${tagId}`,
            taxonId: input.taxonId,
            tagId,
            createdAt: previousByTag.get(tagId)?.createdAt ?? now,
            updatedAt: now
          }))
        );
      }
      return uniqueTagIds;
    }
  );
}

function mergeCommonNames(
  currentNames: string[],
  bundledNames: string[]
): {
  names: string[];
  changed: boolean;
} {
  const names = [...currentNames];
  const normalize = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('it');
  const normalized = new Set(currentNames.map(normalize));
  let changed = false;
  for (const bundledName of bundledNames) {
    const key = normalize(bundledName);
    if (!key || normalized.has(key)) continue;
    names.push(bundledName);
    normalized.add(key);
    changed = true;
  }
  return { names, changed };
}

/**
 * Imports bundled scientific confirmations and curated descriptive fields.
 * Scientific identity and topology must still match the baseline; common
 * names are merged, while a personal note is never overwritten.
 */
export async function syncBundledScientificReview(database = db): Promise<string[]> {
  const installedVersion = await database.appMeta.get('datasetVersion');
  if (installedVersion?.value === seed.datasetVersion) return [];

  const skippedIds: string[] = [];
  await database.transaction(
    'rw',
    [database.nodes, database.placements, database.sources, database.appMeta],
    async () => {
      const [currentNodes, currentPlacements] = await Promise.all([
        database.nodes.toArray(),
        database.placements.where('status').anyOf('active', 'local_override').toArray()
      ]);
      const currentNodeById = new Map(currentNodes.map((node) => [node.id, node]));
      const currentPlacementByChildId = new Map(currentPlacements.map((placement) => [placement.childId, placement]));
      const seedPlacementByChildId = new Map(
        seed.placements
          .filter((placement) => placement.status === 'active')
          .map((placement) => [placement.childId, placement])
      );
      const seedNodeById = new Map(seed.nodes.map((node) => [node.id, node]));

      await database.sources.bulkPut(seed.sources);
      for (const reviewed of seed.nodes.filter((node) => node.verificationStatus === 'verified_source')) {
        const current = currentNodeById.get(reviewed.id);
        const expectedPlacement = seedPlacementByChildId.get(reviewed.id);
        const currentPlacement = currentPlacementByChildId.get(reviewed.id);
        const baselineMatches =
          current &&
          current.verificationStatus !== 'local_override' &&
          current.kind === reviewed.kind &&
          current.rank === reviewed.rank &&
          current.canonicalName === reviewed.canonicalName &&
          (!expectedPlacement ||
            (currentPlacement?.status === 'active' && currentPlacement.parentId === expectedPlacement.parentId));
        if (!baselineMatches) {
          skippedIds.push(reviewed.id);
          continue;
        }

        await database.nodes.update(reviewed.id, {
          authorship: current.authorship ?? reviewed.authorship,
          verificationStatus: 'verified_source',
          externalIds: { ...current.externalIds, ...reviewed.externalIds },
          sourceIds: [...new Set([...current.sourceIds, ...reviewed.sourceIds])],
          updatedAt: reviewed.updatedAt
        });
        if (expectedPlacement && currentPlacement) {
          await database.placements.update(currentPlacement.id, {
            sourceIds: [...new Set([...currentPlacement.sourceIds, ...expectedPlacement.sourceIds])]
          });
        }
      }

      const refreshedNodes = await database.nodes.toArray();
      const refreshedNodeById = new Map(refreshedNodes.map((node) => [node.id, node]));
      const enrichmentSkippedIds: string[] = [];
      const enrichmentNoteConflictIds: string[] = [];
      for (const entry of curatedEnrichment.entries) {
        const current = refreshedNodeById.get(entry.nodeId);
        const bundled = seedNodeById.get(entry.nodeId);
        const identityMatches =
          current &&
          bundled &&
          current.kind === bundled.kind &&
          current.rank === bundled.rank &&
          current.canonicalName === entry.canonicalName &&
          bundled.canonicalName === entry.canonicalName;
        if (!identityMatches) {
          enrichmentSkippedIds.push(entry.nodeId);
          continue;
        }

        const commonNames = mergeCommonNames(current.commonNames, entry.commonNames);
        const noteCanUpdate = current.note === entry.previousNote || current.note === entry.note;
        const noteChanged = noteCanUpdate && current.note !== entry.note;
        if (!noteCanUpdate) enrichmentNoteConflictIds.push(entry.nodeId);

        // A source is attached only when at least one curated field is safely
        // represented on the node. This avoids presenting a skipped personal
        // note as if it were supported by the bundled reference.
        const hasCuratedContent = noteCanUpdate || entry.commonNames.length > 0;
        const sourceIds = hasCuratedContent
          ? [...new Set([...current.sourceIds, ...entry.sourceIds])]
          : current.sourceIds;
        const sourcesChanged = sourceIds.length !== current.sourceIds.length;
        if (!commonNames.changed && !noteChanged && !sourcesChanged) continue;

        await database.nodes.update(entry.nodeId, {
          commonNames: commonNames.names,
          ...(noteCanUpdate ? { note: entry.note } : {}),
          sourceIds,
          updatedAt: curatedEnrichment.accessedAt
        });
      }

      await database.appMeta.bulkPut([
        { key: 'datasetVersion', value: seed.datasetVersion },
        { key: 'seedStats', value: seed.stats },
        { key: 'scientificReviewAppliedAt', value: seed.generatedAt },
        { key: 'scientificReviewSkippedIds', value: skippedIds },
        { key: 'curatedEnrichmentVersion', value: curatedEnrichment.version },
        { key: 'curatedEnrichmentAppliedAt', value: curatedEnrichment.accessedAt },
        { key: 'curatedEnrichmentSkippedIds', value: enrichmentSkippedIds },
        { key: 'curatedEnrichmentNoteConflictIds', value: enrichmentNoteConflictIds }
      ]);
    }
  );
  return skippedIds;
}

export async function getOrCreatePosterLayout(database = db): Promise<LayoutState> {
  const existing = await database.layoutStates.get('poster');
  if (existing) return existing;
  const fallback = defaultPosterLayout();
  await database.layoutStates.put(fallback);
  return fallback;
}

/**
 * Brings ranks stored in a source's vocabulary back to the Poster's keys: taxa
 * added before ranks were normalised kept Open Tree's or GBIF's ranks
 * ('species', 'no rank'), which the layout cannot place. The source's spelling
 * moves to `sourceRank`. Idempotent: rows that already hold a Poster key, like
 * every seed row, are left untouched. Returns the number of rows rewritten.
 */
export async function normalizeStoredRanks(database = db): Promise<number> {
  const isStale = (node: ScientificNode) => node.kind !== 'branch' && !isPosterRankKey(node.rank);
  // On most starts nothing is stale: a read-only scan spares the write lock.
  if (!(await database.nodes.filter(isStale).first())) return 0;
  return database.transaction('rw', database.nodes, async () => {
    const stale = (await database.nodes.toArray()).filter(isStale);
    for (const node of stale) {
      const { rank, kind, sourceRank } = normalizeRank(node.rank);
      const originalRank = node.sourceRank ?? sourceRank;
      await database.nodes.update(node.id, { rank, kind, ...(originalRank ? { sourceRank: originalRank } : {}) });
    }
    return stale.length;
  });
}

export async function ensureSeeded(database = db): Promise<void> {
  const seeded = await database.appMeta.get('seeded');
  if (seeded) {
    await normalizeStoredRanks(database);
    await syncBundledScientificReview(database);
    await ensureBundledTagCatalog(database);
    return;
  }

  await database.transaction(
    'rw',
    [database.nodes, database.placements, database.sources, database.layoutStates, database.appMeta],
    async () => {
      await database.nodes.bulkPut(seed.nodes);
      await database.placements.bulkPut(seed.placements);
      await database.sources.bulkPut(seed.sources);
      await database.layoutStates.put(defaultPosterLayout());
      await database.appMeta.bulkPut([
        { key: 'seeded', value: true },
        { key: 'schemaVersion', value: seed.schemaVersion },
        { key: 'datasetVersion', value: seed.datasetVersion },
        { key: 'seedStats', value: seed.stats },
        { key: 'nodeAppearance', value: DEFAULT_NODE_APPEARANCE },
        { key: 'curatedEnrichmentVersion', value: curatedEnrichment.version },
        { key: 'curatedEnrichmentAppliedAt', value: curatedEnrichment.accessedAt },
        { key: 'curatedEnrichmentSkippedIds', value: [] },
        { key: 'curatedEnrichmentNoteConflictIds', value: [] }
      ]);
    }
  );
  await ensureBundledTagCatalog(database);
}

function descendantsIn(placements: Placement[], nodeId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const placement of placements) {
    const list = children.get(placement.parentId) ?? [];
    list.push(placement.childId);
    children.set(placement.parentId, list);
  }
  const descendants = new Set<string>();
  const stack = [...(children.get(nodeId) ?? [])];
  while (stack.length) {
    const current = stack.pop()!;
    if (descendants.has(current)) continue;
    descendants.add(current);
    stack.push(...(children.get(current) ?? []));
  }
  return descendants;
}

export async function descendantsOf(nodeId: string, database = db): Promise<Set<string>> {
  const placements = await database.placements.where('status').anyOf('active', 'local_override').toArray();
  return descendantsIn(placements, nodeId);
}

export interface PlacementValidation {
  valid: boolean;
  reason: string | null;
  impactedDescendants: number;
}

const rankKeyByIndex = new Map(seed.ranks.map((rank) => [rank.index, rank.key]));

export async function validatePlacementChange(
  nodeId: string,
  proposedParentId: string,
  database = db
): Promise<PlacementValidation> {
  if (nodeId === proposedParentId) {
    return { valid: false, reason: 'Un nodo non può essere genitore di sé stesso.', impactedDescendants: 0 };
  }
  const [nodes, placements] = await Promise.all([
    database.nodes.toArray(),
    database.placements.where('status').anyOf('active', 'local_override').toArray()
  ]);
  const descendants = descendantsIn(placements, nodeId);
  const impactedDescendants = descendants.size;
  if (descendants.has(proposedParentId)) {
    return { valid: false, reason: 'La relazione proposta creerebbe un ciclo.', impactedDescendants };
  }
  const nodeById = new Map(nodes.map((candidate) => [candidate.id, candidate]));
  const node = nodeById.get(nodeId);
  const parent = nodeById.get(proposedParentId);
  if (!node || !parent) {
    return { valid: false, reason: 'Taxon o genitore non trovato.', impactedDescendants };
  }
  const rankIndex = new Map(seed.ranks.map((rank) => [rank.key, rank.index]));
  const nodeRank = node.rank ? rankIndex.get(normalizeRank(node.rank).rank) : undefined;
  const parentRank = parent.rank ? rankIndex.get(normalizeRank(parent.rank).rank) : undefined;
  if (nodeRank != null && parentRank != null && nodeRank >= 2 && parentRank >= nodeRank) {
    return {
      valid: false,
      reason: 'Il genitore deve appartenere a un rango tassonomico superiore.',
      impactedDescendants
    };
  }

  // The Poster draws every branch rightwards, so the leftmost formal column in
  // the moved subtree must lie right of the column the new parent hangs from:
  // its own, or that of its nearest aligned ancestor (flexible clades under
  // Angiosperme hang from its CLASSE column).
  const alignedIndex = createAlignedIndex(seed.ranks);
  const subtreeColumns = [node, ...[...descendants].flatMap((id) => nodeById.get(id) ?? [])].flatMap(
    (candidate) => alignedIndex(candidate) ?? []
  );
  if (subtreeColumns.length) {
    const parentByChild = new Map<string, string>();
    for (const placement of placements) {
      if (!parentByChild.has(placement.childId) || placement.status === 'local_override') {
        parentByChild.set(placement.childId, placement.parentId);
      }
    }
    let anchor: { node: ScientificNode; column: number } | null = null;
    const seen = new Set<string>();
    for (let cursor: string | undefined = parent.id; cursor && !seen.has(cursor); cursor = parentByChild.get(cursor)) {
      seen.add(cursor);
      const candidate = nodeById.get(cursor);
      const column = candidate ? alignedIndex(candidate) : null;
      if (candidate && column != null) {
        anchor = { node: candidate, column };
        break;
      }
    }
    const lowest = Math.min(...subtreeColumns);
    if (anchor && lowest <= anchor.column) {
      const lowestRank = rankKeyByIndex.get(lowest) ?? String(lowest);
      const anchorRank = rankKeyByIndex.get(anchor.column) ?? String(anchor.column);
      const parentName = parent.canonicalName ?? 'uno snodo anonimo';
      return {
        valid: false,
        reason:
          anchor.node.id === parent.id
            ? `Il ramo contiene taxa di rango ${lowestRank}: non può stare sotto ${parentName} (colonna ${anchorRank}).`
            : `Il ramo contiene taxa di rango ${lowestRank}: non può stare sotto ${parentName}, che nel Poster discende da ${anchor.node.canonicalName} (colonna ${anchorRank}).`,
        impactedDescendants
      };
    }
  }

  // Last safety net: lay out the whole hypothetical tree. A failure blocks the
  // proposal only when the current tree can still be drawn, so a problem that
  // already exists elsewhere is not blamed on it. The checks above cover every
  // failure known for a drawable tree, so this rejection is purely defensive.
  const hypothetical: Placement[] = [
    ...placements.filter((placement) => placement.childId !== nodeId),
    {
      id: `proposta:${nodeId}`,
      childId: nodeId,
      parentId: proposedParentId,
      order: nextChildOrder(placements, proposedParentId),
      status: 'local_override',
      sourceIds: [],
      createdAt: new Date().toISOString()
    }
  ];
  const issue = posterLayoutIssue(nodes, hypothetical, seed.ranks);
  if (issue && !posterLayoutIssue(nodes, placements, seed.ranks)) {
    const detail = issue.description.charAt(0).toLocaleLowerCase('it') + issue.description.slice(1);
    return {
      valid: false,
      reason: `La collocazione proposta non si può disegnare nel Poster: ${detail}`,
      impactedDescendants
    };
  }
  return { valid: true, reason: null, impactedDescendants };
}

export async function applyPlacementProposal(
  input: {
    nodeId: string;
    proposedParentId: string;
    sourceUrl: string;
    rationale: string;
  },
  database = db
): Promise<ChangeProposal> {
  const validation = await validatePlacementChange(input.nodeId, input.proposedParentId, database);
  if (!validation.valid) throw new Error(validation.reason ?? 'Proposta non valida');

  const current = await database.placements
    .where('[childId+status]')
    .anyOf([input.nodeId, 'active'], [input.nodeId, 'local_override'])
    .first();
  if (!current) throw new Error('Relazione attiva non trovata');
  if (current.parentId === input.proposedParentId) throw new Error('Il genitore proposto è già attivo');

  const now = new Date().toISOString();
  const sourceId = crypto.randomUUID();
  const proposal: ChangeProposal = {
    id: crypto.randomUUID(),
    nodeId: input.nodeId,
    kind: 'move',
    previousPlacementId: current.id,
    proposedParentId: input.proposedParentId,
    rationale: input.rationale.trim(),
    sourceId,
    impactedDescendants: validation.impactedDescendants,
    status: 'applied',
    createdAt: now,
    appliedAt: now
  };

  await database.transaction(
    'rw',
    [database.nodes, database.placements, database.sources, database.proposals],
    async () => {
      await database.sources.add({
        id: sourceId,
        provider: 'user',
        externalId: null,
        datasetVersion: null,
        citation: input.rationale.trim(),
        url: input.sourceUrl.trim(),
        accessedAt: now
      });
      // Appended after the new siblings, instead of reusing an order that
      // belonged among the old ones and may tie with a new sibling.
      const siblings = await database.placements.where('parentId').equals(input.proposedParentId).toArray();
      await database.placements.update(current.id, { status: 'replaced', replacedAt: now });
      await database.placements.add({
        id: crypto.randomUUID(),
        childId: input.nodeId,
        parentId: input.proposedParentId,
        order: nextChildOrder(siblings, input.proposedParentId),
        status: 'local_override',
        sourceIds: [sourceId],
        createdAt: now
      });
      const node = await database.nodes.get(input.nodeId);
      // Kept so that restoring the imported placement can restore it too.
      proposal.previousVerificationStatus = node?.verificationStatus;
      await database.nodes.update(input.nodeId, {
        verificationStatus: 'local_override',
        sourceIds: [...new Set([...(node?.sourceIds ?? []), sourceId])],
        updatedAt: now
      });
      await database.proposals.add(proposal);
    }
  );
  return proposal;
}

async function appliedMovesOf(nodeId: string, database: PhyllaDatabase): Promise<ChangeProposal[]> {
  const proposals = await database.proposals.where('nodeId').equals(nodeId).sortBy('createdAt');
  return proposals.filter((proposal) => proposal.status === 'applied' && proposal.kind !== 'restore');
}

/**
 * The placement a node had before its first local move: its seed placement,
 * or, for a taxon added later, the one replaced by its first applied move.
 */
export async function importedPlacementFor(nodeId: string, database = db): Promise<Placement | undefined> {
  const seedPlacement = seed.placements.find(
    (placement) => placement.childId === nodeId && placement.status === 'active'
  );
  const bundled = seedPlacement ? await database.placements.get(seedPlacement.id) : undefined;
  if (bundled) return bundled;
  const [firstMove] = await appliedMovesOf(nodeId, database);
  return firstMove ? database.placements.get(firstMove.previousPlacementId) : undefined;
}

/**
 * The moves that led from the imported placement to the current override,
 * oldest first. The placement a move creates carries the move's source, so
 * the chain is followed back from the override: moves already undone by an
 * earlier restore are left out, whatever their timestamps.
 */
async function movesSinceImported(
  override: Placement,
  importedId: string,
  database: PhyllaDatabase
): Promise<ChangeProposal[]> {
  const moveBySourceId = new Map<string, ChangeProposal>();
  for (const move of await appliedMovesOf(override.childId, database)) {
    if (move.sourceId) moveBySourceId.set(move.sourceId, move);
  }
  const chain: ChangeProposal[] = [];
  const seen = new Set<string>();
  let placement: Placement | undefined = override;
  while (placement && placement.id !== importedId && !seen.has(placement.id)) {
    seen.add(placement.id);
    const move: ChangeProposal | undefined = placement.sourceIds
      .map((sourceId) => moveBySourceId.get(sourceId))
      .find(Boolean);
    if (!move) break;
    chain.unshift(move);
    placement = await database.placements.get(move.previousPlacementId);
  }
  return chain;
}

/**
 * Undoes local moves of a node: the current override is marked replaced, the
 * imported placement becomes active again and the node gets back the status
 * it had before the moves since its last restore, without the personal
 * sources of the moves. Overrides, sources and proposals stay in the history,
 * and a 'restore' record is logged next to them.
 */
export async function restoreImportedPlacement(nodeId: string, database = db): Promise<ChangeProposal> {
  const override = await database.placements.where('[childId+status]').equals([nodeId, 'local_override']).first();
  if (!override) throw new Error('Il taxon non ha una collocazione locale da annullare.');
  const imported = await importedPlacementFor(nodeId, database);
  if (!imported) throw new Error('La collocazione importata di questo taxon non è disponibile.');
  // Later moves elsewhere may have made the old parent invalid (e.g. a cycle).
  const validation = await validatePlacementChange(nodeId, imported.parentId, database);
  if (!validation.valid) throw new Error(validation.reason ?? 'Ripristino non valido');

  const moveSourceIds = new Set((await appliedMovesOf(nodeId, database)).flatMap((move) => move.sourceId ?? []));
  // The status can change between rounds (a bundled review confirms a node
  // back on its imported placement), so it comes from the move that left the
  // imported placement last, not from the first move ever.
  const [roundStart] = await movesSinceImported(override, imported.id, database);
  const restoredStatus: VerificationStatus =
    (roundStart?.previousPlacementId === imported.id ? roundStart.previousVerificationStatus : undefined) ??
    seed.nodes.find((candidate) => candidate.id === nodeId)?.verificationStatus ??
    'legacy_review';
  const now = new Date().toISOString();
  const proposal: ChangeProposal = {
    id: crypto.randomUUID(),
    nodeId,
    kind: 'restore',
    previousPlacementId: override.id,
    proposedParentId: imported.parentId,
    rationale: 'Ripristino della collocazione importata',
    sourceId: null,
    impactedDescendants: validation.impactedDescendants,
    status: 'applied',
    createdAt: now,
    appliedAt: now
  };

  await database.transaction('rw', [database.nodes, database.placements, database.proposals], async () => {
    const node = await database.nodes.get(nodeId);
    proposal.previousVerificationStatus = node?.verificationStatus;
    if (override.id !== imported.id) {
      await database.placements.update(override.id, { status: 'replaced', replacedAt: now });
    }
    await database.placements.update(imported.id, { status: 'active', replacedAt: undefined });
    await database.nodes.update(nodeId, {
      verificationStatus: restoredStatus,
      sourceIds: (node?.sourceIds ?? []).filter((sourceId) => !moveSourceIds.has(sourceId)),
      updatedAt: now
    });
    await database.proposals.add(proposal);
  });
  return proposal;
}

export { seed };
