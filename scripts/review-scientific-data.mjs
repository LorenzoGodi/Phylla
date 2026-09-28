import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const seedPath = resolve(root, 'src/data/seed.json');
const outputPath = resolve(root, 'src/data/scientific-review.json');
const CHECKLIST_KEY = '7ddf754f-d193-4cc9-b351-99906754a03b';
const GBIF_MATCH = 'https://api.gbif.org/v2/species/match';
const GBIF_METADATA = `${GBIF_MATCH}/metadata?checklistKey=${CHECKLIST_KEY}`;
const OPEN_TREE = 'https://api.opentreeoflife.org/v3';
const REVIEWED_AT = '2026-07-19T00:00:00.000Z';

const rankMap = new Map([
  ['dominio', 'domain'],
  ['classe', 'class'],
  ['ordine', 'order'],
  ['famiglia', 'family'],
  ['sottofamiglia', 'subfamily'],
  ['tribù', 'tribe'],
  ['sottotribù', 'subtribe'],
  ['genere', 'genus'],
  ['sottogenere', 'subgenus'],
  ['specie', 'species'],
  ['sottospecie', 'subspecies'],
  ['cultivar', 'cultivar']
]);

const normalize = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const hash = (value) =>
  createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex');

const sleep = (milliseconds) => new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));

async function requestJson(url, init = {}, attempt = 0) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if ((response.status === 429 || response.status >= 500) && attempt < 5) {
      const retryAfter = Number(response.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 750 * 2 ** attempt);
      return requestJson(url, init, attempt + 1);
    }
    if (!response.ok) throw new Error(`${url} ha risposto ${response.status}`);
    return response.json();
  } catch (error) {
    if (attempt < 5 && (error?.name === 'AbortError' || error instanceof TypeError)) {
      await sleep(750 * 2 ** attempt);
      return requestJson(url, init, attempt + 1);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function postOpenTree(path, payload) {
  return requestJson(`${OPEN_TREE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

async function mapConcurrent(values, concurrency, mapper) {
  const results = new Array(values.length);
  let cursor = 0;
  async function worker() {
    while (cursor < values.length) {
      const index = cursor++;
      results[index] = await mapper(values[index], index);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return results;
}

function exactOpenTreeMatch(result, inputName) {
  const matches = result?.matches ?? [];
  if (matches.length !== 1) return null;
  const match = matches[0];
  if (match.is_approximate_match || match.score !== 1 || match.taxon?.is_suppressed) return null;
  if (normalize(match.matched_name) !== normalize(inputName)) return null;
  return match;
}

function acceptedColUsage(payload) {
  return payload?.acceptedUsage ?? payload?.usage ?? null;
}

function expectedRank(node) {
  if (node.kind === 'clade') return 'no rank';
  return rankMap.get(node.rank) ?? node.rank ?? null;
}

const seed = JSON.parse(await readFile(seedPath, 'utf8'));
const sourceDatasetVersion =
  seed.sources.find((source) => source.provider === 'legacy')?.datasetVersion ?? seed.datasetVersion;
const namedNodes = seed.nodes.filter((node) => node.canonicalName && node.kind !== 'branch');
const activePlacements = seed.placements.filter(
  (placement) => placement.status === 'active' || placement.status === 'local_override'
);
const parentByChild = new Map(activePlacements.map((placement) => [placement.childId, placement.parentId]));
const nodeById = new Map(seed.nodes.map((node) => [node.id, node]));
const names = namedNodes.map((node) => node.canonicalName);

const [taxonomyAbout, treeAbout, metadataBefore] = await Promise.all([
  postOpenTree('/taxonomy/about', {}),
  postOpenTree('/tree_of_life/about', {}),
  requestJson(GBIF_METADATA)
]);

const tnrsResults = [];
for (let offset = 0; offset < names.length; offset += 100) {
  const payload = await postOpenTree('/tnrs/match_names', {
    names: names.slice(offset, offset + 100),
    context_name: 'Land plants',
    include_suppressed: false,
    do_approximate_matching: false
  });
  tnrsResults.push(...(payload.results ?? []));
}
const tnrsByName = new Map(tnrsResults.map((result) => [result.name, result]));

const gbifPayloads = await mapConcurrent(namedNodes, 2, async (node, index) => {
  const url = new URL(GBIF_MATCH);
  url.searchParams.set('scientificName', node.canonicalName);
  url.searchParams.set('kingdom', 'Plantae');
  url.searchParams.set('checklistKey', CHECKLIST_KEY);
  const rank = expectedRank(node);
  if (rank && rank !== 'no rank' && rank !== 'clade') url.searchParams.set('taxonRank', rank.toUpperCase());
  const payload = await requestJson(url);
  if ((index + 1) % 50 === 0) console.log(`Catalogue of Life: ${index + 1}/${namedNodes.length}`);
  return payload;
});

const openTreeMatches = namedNodes.map((node) =>
  exactOpenTreeMatch(tnrsByName.get(node.canonicalName), node.canonicalName)
);
const openTreeInfos = await mapConcurrent(namedNodes, 2, async (node, index) => {
  const match = openTreeMatches[index];
  if (!match) return null;
  const payload = await postOpenTree('/taxonomy/taxon_info', {
    ott_id: Number(match.taxon.ott_id),
    include_lineage: true,
    include_children: false
  });
  if ((index + 1) % 50 === 0) console.log(`OpenTree: ${index + 1}/${namedNodes.length}`);
  return payload;
});

const metadataAfter = await requestJson(GBIF_METADATA);
if (
  metadataBefore.mainIndex?.datasetAlias !== metadataAfter.mainIndex?.datasetAlias ||
  metadataBefore.created !== metadataAfter.created
) {
  throw new Error('La release Catalogue of Life è cambiata durante la revisione');
}

const preliminary = namedNodes.map((node, index) => {
  const inputName = node.canonicalName;
  const expected = expectedRank(node);
  const gbif = gbifPayloads[index];
  const colUsage = acceptedColUsage(gbif);
  const colCanonicalExact = normalize(colUsage?.canonicalName) === normalize(inputName);
  const colRank = colUsage?.rank?.toLowerCase() ?? null;
  const colRankMatches = !expected || expected === 'no rank' || colRank === expected;
  const colAccepted =
    gbif?.diagnostics?.matchType === 'EXACT' &&
    Number(gbif?.diagnostics?.confidence ?? 0) >= 90 &&
    colCanonicalExact &&
    colUsage?.status === 'ACCEPTED' &&
    gbif?.synonym !== true &&
    colRankMatches;

  const otMatch = openTreeMatches[index];
  const otInfo = openTreeInfos[index];
  const otCanonicalExact = normalize(otMatch?.taxon?.name) === normalize(inputName);
  const otRank = otMatch?.taxon?.rank?.toLowerCase() ?? null;
  const otRankMatches =
    node.kind === 'clade'
      ? otRank === 'no rank'
      : !expected || otRank === expected || (expected === 'domain' && otRank === 'no rank');
  const otAccepted = Boolean(otMatch) && otMatch.is_synonym !== true && otCanonicalExact && otRankMatches;

  return {
    node,
    inputName,
    expectedRank: expected,
    incomplete: node.verificationStatus === 'legacy_incomplete',
    col: {
      accepted: colAccepted,
      key: colUsage?.key != null ? String(colUsage.key) : null,
      canonicalName: colUsage?.canonicalName ?? null,
      authorship: colUsage?.authorship ?? null,
      rank: colRank,
      status: colUsage?.status ?? null,
      matchType: gbif?.diagnostics?.matchType ?? null,
      confidence: gbif?.diagnostics?.confidence ?? null,
      synonym: gbif?.synonym === true,
      classification: (gbif?.classification ?? []).map((item) => ({
        key: item.key != null ? String(item.key) : null,
        name: item.name,
        rank: item.rank?.toLowerCase() ?? null
      })),
      responseHash: hash(gbif)
    },
    openTree: {
      accepted: otAccepted,
      ottId: otMatch?.taxon?.ott_id != null ? String(otMatch.taxon.ott_id) : null,
      canonicalName: otMatch?.taxon?.name ?? null,
      matchedName: otMatch?.matched_name ?? null,
      rank: otRank,
      synonym: otMatch?.is_synonym === true,
      taxSources: otMatch?.taxon?.tax_sources ?? [],
      lineage: (otInfo?.lineage ?? []).map((item) => ({
        ottId: String(item.ott_id),
        name: item.name,
        rank: item.rank ?? null
      })),
      matchResponseHash: hash(tnrsByName.get(inputName) ?? null),
      responseHash: otInfo ? hash(otInfo) : null
    }
  };
});

const byNodeId = new Map(preliminary.map((item) => [item.node.id, item]));

function nearestAcceptedAncestor(nodeId, provider) {
  let cursor = parentByChild.get(nodeId);
  while (cursor) {
    const review = byNodeId.get(cursor);
    if (review?.[provider]?.accepted) return review;
    cursor = parentByChild.get(cursor);
  }
  return null;
}

const results = preliminary.map((item) => {
  const { node, col, openTree } = item;
  const isRoot = !parentByChild.has(node.id);
  const colAncestor = nearestAcceptedAncestor(node.id, 'col');
  const otAncestor = nearestAcceptedAncestor(node.id, 'openTree');
  const colClassificationKeys = new Set(col.classification.map((ancestor) => ancestor.key));
  const colClassificationNames = new Set(col.classification.map((ancestor) => normalize(ancestor.name)));
  const otLineageIds = new Set(openTree.lineage.map((ancestor) => ancestor.ottId));

  const colPlacement = !col.accepted
    ? 'not_testable'
    : isRoot
      ? 'root'
      : !colAncestor
        ? 'not_testable'
        : colClassificationKeys.has(colAncestor.col.key) || colClassificationNames.has(normalize(colAncestor.inputName))
          ? 'consistent'
          : 'conflicting';
  const otPlacement = !openTree.accepted
    ? 'not_testable'
    : isRoot
      ? 'root'
      : !otAncestor
        ? 'not_testable'
        : otLineageIds.has(otAncestor.openTree.ottId)
          ? 'consistent'
          : 'conflicting';
  const placementStates = [colPlacement, otPlacement];
  const placement = isRoot
    ? 'consistent'
    : placementStates.includes('conflicting')
      ? 'conflicting'
      : placementStates.includes('consistent')
        ? 'consistent'
        : 'not_testable';

  const formalNameAccepted = node.kind === 'taxon' && col.accepted && (!openTree.ottId || openTree.accepted);
  const cladeNameAccepted = node.kind === 'clade' && openTree.accepted;
  const nameAccepted = formalNameAccepted || cladeNameAccepted;
  const issues = [];
  if (item.incomplete) issues.push('legacy_incomplete');
  if (!col.accepted && node.kind === 'taxon') {
    if (col.synonym || (col.canonicalName && normalize(col.canonicalName) !== normalize(item.inputName)))
      issues.push('col_synonym_or_name_changed');
    else if (col.matchType && col.matchType !== 'EXACT') issues.push(`col_${col.matchType.toLowerCase()}`);
    else if (col.rank && col.rank !== item.expectedRank) issues.push('col_rank_changed');
    else issues.push('col_not_confirmed');
  }
  if (openTree.ottId && !openTree.accepted) {
    if (openTree.synonym || normalize(openTree.canonicalName) !== normalize(item.inputName))
      issues.push('opentree_synonym_or_name_changed');
    else issues.push('opentree_rank_changed');
  } else if (!openTree.ottId) issues.push('opentree_not_found');
  if (placement === 'conflicting') issues.push('placement_conflicting');
  if (placement === 'not_testable') issues.push('placement_not_testable');

  const verified = !item.incomplete && nameAccepted && placement === 'consistent';
  return {
    nodeId: node.id,
    canonicalName: item.inputName,
    localKind: node.kind,
    localRank: node.rank,
    decision: verified ? 'verified_unchanged' : item.incomplete ? 'legacy_incomplete' : 'review_required',
    nameAccepted,
    placement,
    issues,
    evidence: {
      catalogueOfLife: col,
      openTree,
      placementSupport: {
        catalogueOfLife: colPlacement,
        openTree: otPlacement,
        nearestColAncestorId: colAncestor?.node.id ?? null,
        nearestOpenTreeAncestorId: otAncestor?.node.id ?? null
      }
    }
  };
});

const childIdsByParent = new Map();
for (const placement of activePlacements) {
  const ids = childIdsByParent.get(placement.parentId) ?? [];
  ids.push(placement.childId);
  childIdsByParent.set(placement.parentId, ids);
}
const branchCoverage = [...childIdsByParent]
  .filter(([, childIds]) => childIds.length >= 2)
  .map(([parentId, childIds]) => {
    const parent = nodeById.get(parentId);
    const structurallyComplete = parent?.kind === 'branch' && childIds.length === 2;
    return {
      parentId,
      parentName: parent?.canonicalName ?? null,
      childIds,
      decision: structurallyComplete ? 'complete_local_structure' : 'partial_or_unproven',
      rationale: structurallyComplete
        ? 'Lo snodo anonimo persistito contiene esattamente entrambi i figli della biforcazione locale.'
        : 'Nessuna fonte consultata certifica che il child-set locale sia esaustivo.'
    };
  });

const counts = results.reduce((summary, result) => {
  summary[result.decision] = (summary[result.decision] ?? 0) + 1;
  return summary;
}, {});
const review = {
  schemaVersion: 1,
  reviewVersion: 'scientific-review-2026-07-19-col26.6-ott3.7',
  reviewedAt: REVIEWED_AT,
  algorithmVersion: 'phylla-review-1',
  input: {
    datasetVersion: sourceDatasetVersion,
    nodes: seed.nodes.length,
    placements: seed.placements.length,
    sha256: hash({
      nodes: seed.nodes.map(({ id, kind, rank, canonicalName }) => ({ id, kind, rank, canonicalName })),
      placements: activePlacements.map(({ childId, parentId, order }) => ({ childId, parentId, order }))
    })
  },
  providers: {
    catalogueOfLife: {
      checklistKey: CHECKLIST_KEY,
      clbDatasetKey: String(metadataBefore.mainIndex?.clbDatasetKey ?? ''),
      datasetAlias: metadataBefore.mainIndex?.datasetAlias ?? null,
      indexCreatedAt: metadataBefore.created,
      metadataHash: hash(metadataBefore),
      citation: 'Catalogue of Life eXtended Release tramite GBIF Species Match v2',
      url: `https://www.gbif.org/dataset/${CHECKLIST_KEY}`
    },
    openTree: {
      taxonomyVersion: taxonomyAbout.source,
      syntheticTreeVersion: treeAbout.synth_id,
      syntheticTreeCreatedAt: treeAbout.date_created,
      taxonomyMetadataHash: hash(taxonomyAbout),
      syntheticTreeMetadataHash: hash(treeAbout),
      citation: 'Open Tree of Life — TNRS, OTT e Synthetic Tree',
      url: 'https://tree.opentreeoflife.org/'
    }
  },
  counts,
  branchCoverage,
  results
};

await writeFile(outputPath, `${JSON.stringify(review, null, 2)}\n`, 'utf8');
console.log(`Revisione salvata in ${outputPath}`);
console.log(
  JSON.stringify(
    {
      counts,
      branchCoverage: {
        complete: branchCoverage.filter((item) => item.decision === 'complete_local_structure').length,
        partial: branchCoverage.filter((item) => item.decision === 'partial_or_unproven').length
      }
    },
    null,
    2
  )
);
