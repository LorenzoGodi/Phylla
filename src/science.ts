import { z } from 'zod';
import { posterLayoutIssue } from './cladogram';
import { db, seed } from './db';
import { buildRelations, nextChildOrder, normalizeSearch } from './domain';
import { normalizeRank } from './ranks';
import type {
  AuditCategory,
  AuditResult,
  Placement,
  ResolvedLineageItem,
  ResolvedTaxon,
  ScientificNode,
  SourceRecord,
  TaxonCandidate
} from './types';

const OPEN_TREE = 'https://api.opentreeoflife.org/v3';
const GBIF = 'https://api.gbif.org/v2/species/match';
export const COL_XR_CHECKLIST_KEY = '7ddf754f-d193-4cc9-b351-99906754a03b';
const CACHE_DAYS = 30;
// v2: ranks in the Poster's vocabulary and lineages always root first. Entries
// cached under older keys are never read again and expire on their own.
const RESOLVE_CACHE_PREFIX = 'resolve:v2:';

const candidateSchema = z
  .object({
    name: z.string().optional(),
    unique_name: z.string().optional(),
    ott_id: z.union([z.number(), z.string()])
  })
  .refine((candidate) => Boolean(candidate.name || candidate.unique_name), {
    message: 'Il risultato Open Tree non contiene un nome'
  });

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`Servizio scientifico non disponibile (${response.status})`);
  return response.json();
}

async function postOpenTree(path: string, payload: unknown, signal?: AbortSignal): Promise<unknown> {
  return fetchJson(`${OPEN_TREE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal
  });
}

export async function autocompleteTaxa(query: string, signal?: AbortSignal): Promise<TaxonCandidate[]> {
  if (query.trim().length < 3) return [];
  const payload = await postOpenTree(
    '/tnrs/autocomplete_name',
    {
      name: query.trim(),
      context_name: 'Land plants',
      include_suppressed: false
    },
    signal
  );
  const values = Array.isArray(payload) ? payload : z.object({ results: z.array(z.unknown()) }).parse(payload).results;
  return z
    .array(candidateSchema)
    .parse(values)
    .slice(0, 20)
    .map((candidate) => {
      const name = candidate.name ?? candidate.unique_name!;
      return {
        name,
        uniqueName: candidate.unique_name || name,
        ottId: String(candidate.ott_id)
      };
    });
}

function unwrapMatch(payload: unknown) {
  const parsed = z
    .object({
      results: z.array(
        z.object({
          matches: z.array(
            z.object({
              is_approximate_match: z.boolean().optional(),
              is_synonym: z.boolean().optional(),
              matched_name: z.string().optional(),
              taxon: z.object({
                name: z.string(),
                unique_name: z.string().optional(),
                rank: z.string().nullable().optional(),
                ott_id: z.union([z.number(), z.string()])
              })
            })
          )
        })
      )
    })
    .parse(payload);
  return parsed.results[0]?.matches ?? [];
}

const ROOT_SIDE_NAMES = new Set(['life', 'cellular organisms', 'eukaryota']);
const PLACEHOLDER_ANCESTORS = new Set(['life', 'cellular organisms']);

/**
 * Open Tree lists a `taxon_info` lineage parent first, up to 'life'. The order
 * is read from the lineage itself rather than from the rank of its first item:
 * a genus whose parent is a tribe or a family under an unranked clade starts
 * with a rank that says nothing about direction. Only a lineage that visibly
 * starts at the root is kept as it is.
 */
function rootFirst<T extends { name: string; rank?: string | null }>(lineage: T[]): T[] {
  const rootSide = (item: T | undefined) =>
    item != null &&
    (ROOT_SIDE_NAMES.has(normalizeSearch(item.name)) || /^(domain|superkingdom|kingdom)$/i.test(item.rank ?? ''));
  return rootSide(lineage[0]) && !rootSide(lineage.at(-1)) ? [...lineage] : [...lineage].reverse();
}

export async function resolveTaxon(candidate: TaxonCandidate, signal?: AbortSignal): Promise<ResolvedTaxon> {
  const cacheKey = `${RESOLVE_CACHE_PREFIX}${normalizeSearch(candidate.name)}`;
  const cached = await db.lookupCache.get(cacheKey);
  if (cached && new Date(cached.expiresAt) > new Date()) return cached.payload as ResolvedTaxon;

  const [matchPayload, taxonPayload, gbifPayload] = await Promise.all([
    postOpenTree(
      '/tnrs/match_names',
      {
        names: [candidate.name],
        context_name: 'Land plants',
        include_suppressed: false,
        do_approximate_matching: true
      },
      signal
    ),
    postOpenTree(
      '/taxonomy/taxon_info',
      {
        ott_id: Number(candidate.ottId),
        include_lineage: true,
        include_children: false
      },
      signal
    ),
    fetchJson(
      `${GBIF}?scientificName=${encodeURIComponent(candidate.name)}&kingdom=Plantae&checklistKey=${COL_XR_CHECKLIST_KEY}`,
      { signal }
    )
  ]);

  const matches = unwrapMatch(matchPayload);
  const taxonInfo = z
    .object({
      name: z.string(),
      rank: z.string().nullable().optional(),
      ott_id: z.union([z.number(), z.string()]),
      lineage: z
        .array(
          z.object({
            name: z.string(),
            rank: z.string().nullable().optional(),
            ott_id: z.union([z.number(), z.string()])
          })
        )
        .optional()
    })
    .parse(taxonPayload);
  const gbif = z
    .object({
      usage: z
        .object({
          canonicalName: z.string().optional(),
          authorship: z.string().optional(),
          rank: z.string().optional(),
          status: z.string().optional()
        })
        .optional(),
      acceptedUsage: z
        .object({
          canonicalName: z.string().optional(),
          authorship: z.string().optional(),
          rank: z.string().optional(),
          status: z.string().optional()
        })
        .optional(),
      diagnostics: z.object({ matchType: z.string().optional() }).optional()
    })
    .passthrough()
    .parse(gbifPayload);
  const acceptedUsage = gbif.acceptedUsage ?? gbif.usage;
  const canonicalName = acceptedUsage?.canonicalName || taxonInfo.name;
  const conflict =
    normalizeSearch(canonicalName) !== normalizeSearch(taxonInfo.name)
      ? `Catalogue of Life propone “${canonicalName}”, Open Tree “${taxonInfo.name}”.`
      : null;
  const lineage = rootFirst(taxonInfo.lineage ?? [])
    .filter((item) => !PLACEHOLDER_ANCESTORS.has(normalizeSearch(item.name)))
    .map((item): ResolvedLineageItem => ({
      name: item.name,
      rank: normalizeRank(item.rank).rank,
      sourceRank: item.rank?.trim().toLowerCase() || null,
      ottId: String(item.ott_id)
    }));
  const sourceRank = (acceptedUsage?.rank || taxonInfo.rank)?.trim().toLowerCase() || null;

  const resolved: ResolvedTaxon = {
    candidate,
    canonicalName,
    authorship: acceptedUsage?.authorship ?? null,
    rank: normalizeRank(sourceRank).rank,
    sourceRank,
    accepted: acceptedUsage?.status === 'ACCEPTED' || Boolean(gbif.acceptedUsage),
    ambiguous: matches.length !== 1 || Boolean(matches[0]?.is_approximate_match),
    lineage,
    gbifPayload,
    openTreePayload: { matchPayload, taxonPayload },
    conflict
  };

  await db.lookupCache.put({
    key: cacheKey,
    payload: resolved,
    expiresAt: new Date(Date.now() + CACHE_DAYS * 86_400_000).toISOString()
  });
  return resolved;
}

/**
 * Adds a resolved taxon under its nearest ancestor already in the tree and
 * creates the missing ancestors in between. Ranks are stored in the Poster's
 * vocabulary, and the prospective tree is laid out before anything is saved:
 * an addition the Poster could not draw is refused instead of persisted.
 */
export async function addResolvedTaxon(resolved: ResolvedTaxon): Promise<string> {
  if (resolved.ambiguous) throw new Error('La corrispondenza è ambigua e richiede revisione');
  if (resolved.conflict) throw new Error(resolved.conflict);
  const existing = await db.nodes
    .filter(
      (node) =>
        node.externalIds.ott === resolved.candidate.ottId ||
        normalizeSearch(node.canonicalName ?? '') === normalizeSearch(resolved.canonicalName)
    )
    .first();
  if (existing) return existing.id;

  const [allNodes, placements] = await Promise.all([
    db.nodes.toArray(),
    db.placements.where('status').anyOf('active', 'local_override').toArray()
  ]);
  const byOtt = new Map(allNodes.filter((node) => node.externalIds.ott).map((node) => [node.externalIds.ott, node]));
  const byName = new Map(
    allNodes.filter((node) => node.canonicalName).map((node) => [normalizeSearch(node.canonicalName!), node])
  );
  const localMatch = (ancestor: ResolvedLineageItem) =>
    byOtt.get(ancestor.ottId) ?? byName.get(normalizeSearch(ancestor.name));
  const lineage = resolved.lineage.filter((item) => !PLACEHOLDER_ANCESTORS.has(normalizeSearch(item.name)));
  // The lineage is root first, so the last ancestor found locally is the nearest.
  let startIndex = 0;
  lineage.forEach((ancestor, index) => {
    if (localMatch(ancestor)) startIndex = index + 1;
  });
  const parent = startIndex ? localMatch(lineage[startIndex - 1]) : undefined;
  if (!parent) throw new Error('Nessun antenato della linea proposta è presente nell’albero locale');
  // Safety net for a lineage read in the wrong direction: the root of the
  // local tree is the nearest ancestor only when no other one is present. Read
  // that way round, the first other ancestor found locally is the nearest.
  const nearer = buildRelations(placements).parent.has(parent.id)
    ? undefined
    : lineage.map(localMatch).find((match) => match && match.id !== parent.id);
  if (nearer) {
    throw new Error(
      `La linea proposta collegherebbe ${resolved.canonicalName} alla radice ${parent.canonicalName}, ` +
        `ma l’antenato più vicino già presente nell’albero è ${nearer.canonicalName ?? nearer.id}.`
    );
  }

  const now = new Date().toISOString();
  const openTreeSource: SourceRecord = {
    id: crypto.randomUUID(),
    provider: 'open-tree',
    externalId: resolved.candidate.ottId,
    datasetVersion: null,
    citation: 'Open Tree of Life — TNRS e tassonomia sintetica',
    url: `https://tree.opentreeoflife.org/opentree/argus/ottol@${resolved.candidate.ottId}`,
    accessedAt: now
  };
  const colSource: SourceRecord = {
    id: crypto.randomUUID(),
    provider: 'catalogue-of-life',
    externalId: null,
    datasetVersion: 'COL XR',
    citation: 'Catalogue of Life eXtended Release tramite GBIF Species Match v2',
    url: 'https://www.catalogueoflife.org/',
    accessedAt: now
  };
  const newNodes: ScientificNode[] = [];
  const newPlacements: Placement[] = [];
  // Each new node goes after the children its parent already has.
  const placeUnder = (parentId: string, node: ScientificNode, sourceIds: string[]) => {
    newNodes.push(node);
    newPlacements.push({
      id: crypto.randomUUID(),
      childId: node.id,
      parentId,
      order: nextChildOrder([...placements, ...newPlacements], parentId),
      status: 'active',
      sourceIds,
      createdAt: now
    });
  };
  // Derived from the source's spelling rather than from the Poster key, which
  // on its own would lose `sourceRank`. Without a source rank, the key decides.
  const rankFields = (item: { rank: string; sourceRank?: string | null }) => {
    const { rank, kind, sourceRank } = normalizeRank(item.sourceRank ?? item.rank);
    return { kind, rank, ...(sourceRank ? { sourceRank } : {}) };
  };
  let currentParent = parent;

  for (const ancestor of lineage.slice(startIndex)) {
    const already = localMatch(ancestor);
    if (already) {
      currentParent = already;
      continue;
    }
    const node: ScientificNode = {
      id: crypto.randomUUID(),
      ...rankFields(ancestor),
      canonicalName: ancestor.name,
      authorship: null,
      commonNames: [],
      note: null,
      verificationStatus: 'verified_source',
      externalIds: { ott: ancestor.ottId },
      sourceIds: [openTreeSource.id],
      createdAt: now,
      updatedAt: now
    };
    placeUnder(currentParent.id, node, [openTreeSource.id]);
    currentParent = node;
    byOtt.set(ancestor.ottId, node);
  }

  const target: ScientificNode = {
    id: crypto.randomUUID(),
    ...rankFields(resolved),
    canonicalName: resolved.canonicalName,
    authorship: resolved.authorship,
    commonNames: [],
    note: null,
    verificationStatus: 'verified_source',
    externalIds: { ott: resolved.candidate.ottId },
    sourceIds: [openTreeSource.id, colSource.id],
    createdAt: now,
    updatedAt: now
  };
  placeUnder(currentParent.id, target, [openTreeSource.id, colSource.id]);

  // As for a move in the Inspector, the addition is blamed only when the
  // current tree can still be drawn.
  const issue = posterLayoutIssue([...allNodes, ...newNodes], [...placements, ...newPlacements], seed.ranks);
  if (issue && !posterLayoutIssue(allNodes, placements, seed.ranks)) {
    const detail = issue.description.charAt(0).toLocaleLowerCase('it') + issue.description.slice(1);
    throw new Error(`L’aggiunta di ${resolved.canonicalName} non si può disegnare nel Poster: ${detail}`);
  }

  await db.transaction('rw', [db.nodes, db.placements, db.sources], async () => {
    await db.sources.bulkAdd([openTreeSource, colSource]);
    await db.nodes.bulkAdd(newNodes);
    await db.placements.bulkAdd(newPlacements);
  });
  return target.id;
}

export async function runScientificAudit(options: {
  nodes: ScientificNode[];
  placements: Placement[];
  signal: AbortSignal;
  onProgress: (done: number, total: number) => void;
  onResult?: (result: AuditResult) => void | Promise<void>;
  runId?: string;
  skipNodeIds?: Set<string>;
}): Promise<AuditResult[]> {
  const allNamed = options.nodes.filter((node) => node.canonicalName && node.kind !== 'branch');
  const named = allNamed.filter((node) => !options.skipNodeIds?.has(node.id));
  const nodeById = new Map(options.nodes.map((node) => [node.id, node]));
  const { parent } = buildRelations(options.placements);
  const results: AuditResult[] = [];
  const runId = options.runId ?? crypto.randomUUID();
  const alreadyDone = options.skipNodeIds?.size ?? 0;
  let cursor = 0;

  async function worker() {
    while (cursor < named.length) {
      if (options.signal.aborted) throw new DOMException('Audit annullato', 'AbortError');
      const index = cursor++;
      const node = named[index];
      let category: AuditCategory = 'unchanged';
      let summary = 'Nome e rango coerenti con le fonti consultate.';
      let resolved: ResolvedTaxon | undefined;
      try {
        const candidates = await autocompleteTaxa(node.canonicalName!, options.signal);
        const exact = candidates.find(
          (candidate) => normalizeSearch(candidate.name) === normalizeSearch(node.canonicalName!)
        );
        if (!exact) {
          category = 'ambiguous';
          summary = 'Nessuna corrispondenza esatta trovata.';
        } else {
          resolved = await resolveTaxon(exact, options.signal);
          if (resolved.ambiguous) {
            category = 'ambiguous';
            summary = 'La risoluzione del nome produce più corrispondenze.';
          } else if (
            resolved.conflict ||
            normalizeSearch(resolved.canonicalName) !== normalizeSearch(node.canonicalName!)
          ) {
            category = 'synonym';
            summary = resolved.conflict ?? `Nome accettato proposto: ${resolved.canonicalName}`;
          } else if (resolved.sourceRank && node.rank && resolved.rank !== normalizeRank(node.rank).rank) {
            // Both sides in the Poster's vocabulary: GBIF's 'SPECIES' confirms a local 'specie'.
            category = 'rank_changed';
            summary = `Rango locale “${node.rank}”, fonte “${resolved.rank}” (${resolved.sourceRank}).`;
          } else {
            const parentNode = parent.has(node.id) ? nodeById.get(parent.get(node.id)!) : undefined;
            if (
              parentNode?.canonicalName &&
              resolved.lineage.length &&
              !resolved.lineage.some(
                (item) => normalizeSearch(item.name) === normalizeSearch(parentNode.canonicalName!)
              )
            ) {
              category = 'placement_changed';
              summary = `Il genitore locale “${parentNode.canonicalName}” non compare nella linea proposta.`;
            }
          }
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw error;
        category = 'error';
        summary = error instanceof Error ? error.message : 'Errore di verifica';
      }
      results.push({
        id: crypto.randomUUID(),
        runId,
        nodeId: node.id,
        category,
        summary,
        proposedName: resolved?.canonicalName,
        proposedRank: resolved?.rank ?? undefined,
        providerPayload: resolved ? { gbif: resolved.gbifPayload, openTree: resolved.openTreePayload } : undefined,
        checkedAt: new Date().toISOString()
      });
      await options.onResult?.(results.at(-1)!);
      options.onProgress(alreadyDone + results.length, allNamed.length);
    }
  }

  await Promise.all(Array.from({ length: 4 }, () => worker()));
  return results;
}
