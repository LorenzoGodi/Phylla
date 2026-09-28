import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const taxonomyPath = resolve(root, 'data/legacy-taxonomy.yaml');
const ranksPath = resolve(root, 'data/legacy-ranks.yaml');
const outputPath = resolve(root, 'src/data/seed.json');
const reviewPath = resolve(root, 'src/data/scientific-review.json');
const enrichmentPath = resolve(root, 'src/data/curated-enrichment.json');

const taxonomy = YAML.parse(await readFile(taxonomyPath, 'utf8'));
const rankConfig = YAML.parse(await readFile(ranksPath, 'utf8'));
const scientificReview = JSON.parse(await readFile(reviewPath, 'utf8'));
const curatedEnrichment = JSON.parse(await readFile(enrichmentPath, 'utf8'));
const nodes = [];
const placements = [];
const incomplete = new Set(['Spathiphyllum ???', 'Philodendron ???', 'Vitaceae', 'Rosa', 'Rubus']);

function visit(raw, parentId = null, order = 0, depth = 0) {
  const id = `legacy-${String(nodes.length).padStart(4, '0')}`;
  const canonicalName = String(raw.name || '').trim();
  const kind = !canonicalName && raw.rank === 'clade' ? 'branch' : raw.rank === 'clade' ? 'clade' : 'taxon';

  nodes.push({
    id,
    kind,
    rank: kind === 'branch' ? null : raw.rank,
    canonicalName: canonicalName || null,
    authorship: null,
    commonNames: raw.common ? [String(raw.common)] : [],
    note: raw.note ? String(raw.note) : null,
    verificationStatus: incomplete.has(canonicalName) ? 'legacy_incomplete' : 'legacy_review',
    externalIds: {},
    sourceIds: ['legacy-yaml'],
    legacyDepth: depth,
    createdAt: '2026-07-19T00:00:00.000Z',
    updatedAt: '2026-07-19T00:00:00.000Z'
  });

  if (parentId) {
    placements.push({
      id: `placement-${id}`,
      childId: id,
      parentId,
      order,
      status: 'active',
      sourceIds: ['legacy-yaml'],
      createdAt: '2026-07-19T00:00:00.000Z'
    });
  }

  for (const [childOrder, child] of (raw.children || []).entries()) {
    visit(child, id, childOrder, depth + 1);
  }
}

visit(taxonomy.tree);

const anonymousBranches = nodes.filter((node) => node.kind === 'branch').length;
if (nodes.length !== 367 || anonymousBranches !== 32) {
  throw new Error(`Migrazione inattesa: ${nodes.length} nodi, ${anonymousBranches} rami anonimi`);
}

const namedNodeIds = new Set(nodes.filter((node) => node.canonicalName).map((node) => node.id));
const reviewedNodeIds = new Set(scientificReview.results.map((result) => result.nodeId));
if (
  scientificReview.input.nodes !== nodes.length ||
  scientificReview.input.placements !== placements.length ||
  scientificReview.results.length !== namedNodeIds.size ||
  reviewedNodeIds.size !== scientificReview.results.length ||
  [...reviewedNodeIds].some((id) => !namedNodeIds.has(id))
) {
  throw new Error('L’artifact di revisione scientifica non corrisponde al dataset migrato');
}

const reviewByNodeId = new Map(scientificReview.results.map((result) => [result.nodeId, result]));
const placementByChildId = new Map(placements.map((placement) => [placement.childId, placement]));
const COL_SOURCE_ID = `col-xr-${scientificReview.providers.catalogueOfLife.datasetAlias.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
const OPEN_TREE_SOURCE_ID = `open-tree-${scientificReview.providers.openTree.taxonomyVersion}-${scientificReview.providers.openTree.syntheticTreeVersion}`;

for (const node of nodes) {
  const review = reviewByNodeId.get(node.id);
  if (!review || review.decision !== 'verified_unchanged' || incomplete.has(node.canonicalName)) continue;

  const sourceIds = [];
  const col = review.evidence.catalogueOfLife;
  const openTree = review.evidence.openTree;
  if (col.accepted && col.key) {
    node.externalIds.col = col.key;
    node.authorship = col.authorship || node.authorship;
    sourceIds.push(COL_SOURCE_ID);
  }
  if (openTree.accepted && openTree.ottId) {
    node.externalIds.ott = openTree.ottId;
    sourceIds.push(OPEN_TREE_SOURCE_ID);
  }
  if (!sourceIds.length) continue;

  node.verificationStatus = 'verified_source';
  node.sourceIds = [...new Set([...node.sourceIds, ...sourceIds])];
  node.updatedAt = scientificReview.reviewedAt;

  const placement = placementByChildId.get(node.id);
  if (placement) {
    const placementSourceIds = [];
    if (review.evidence.placementSupport.catalogueOfLife === 'consistent') {
      placementSourceIds.push(COL_SOURCE_ID);
    }
    if (review.evidence.placementSupport.openTree === 'consistent') {
      placementSourceIds.push(OPEN_TREE_SOURCE_ID);
    }
    placement.sourceIds = [...new Set([...placement.sourceIds, ...placementSourceIds])];
  }
}

const curatedSourceIds = new Set(curatedEnrichment.sources.map((source) => source.id));
if (curatedSourceIds.size !== curatedEnrichment.sources.length) {
  throw new Error('L’arricchimento curato contiene ID fonte duplicati');
}

const nodeById = new Map(nodes.map((node) => [node.id, node]));
let commonNamesAdded = 0;
let notesAdded = 0;
for (const entry of curatedEnrichment.entries) {
  const node = nodeById.get(entry.nodeId);
  if (!node || node.canonicalName !== entry.canonicalName) {
    throw new Error(`Arricchimento non allineato al dataset: ${entry.nodeId} / ${entry.canonicalName}`);
  }
  if (node.note !== entry.previousNote) {
    throw new Error(`La nota base di ${entry.canonicalName} è cambiata: revisionare l’arricchimento curato`);
  }
  if (entry.sourceIds.some((sourceId) => !curatedSourceIds.has(sourceId))) {
    throw new Error(`Fonte mancante nell’arricchimento di ${entry.canonicalName}`);
  }

  const existingCommonNames = new Set(node.commonNames.map((name) => name.toLocaleLowerCase('it')));
  for (const commonName of entry.commonNames) {
    if (existingCommonNames.has(commonName.toLocaleLowerCase('it'))) continue;
    node.commonNames.push(commonName);
    existingCommonNames.add(commonName.toLocaleLowerCase('it'));
    commonNamesAdded += 1;
  }
  node.note = entry.note;
  node.sourceIds = [...new Set([...node.sourceIds, ...entry.sourceIds])];
  node.updatedAt = curatedEnrichment.accessedAt;
  notesAdded += 1;
}

const verifiedCount = nodes.filter((node) => node.verificationStatus === 'verified_source').length;
const reviewRequiredCount = nodes.filter(
  (node) => node.canonicalName && node.verificationStatus === 'legacy_review'
).length;

const scientificSources = [
  {
    id: COL_SOURCE_ID,
    provider: 'catalogue-of-life',
    externalId: scientificReview.providers.catalogueOfLife.checklistKey,
    datasetVersion: scientificReview.providers.catalogueOfLife.datasetAlias,
    citation: scientificReview.providers.catalogueOfLife.citation,
    url: scientificReview.providers.catalogueOfLife.url,
    accessedAt: scientificReview.reviewedAt
  },
  {
    id: OPEN_TREE_SOURCE_ID,
    provider: 'open-tree',
    externalId: null,
    datasetVersion: `${scientificReview.providers.openTree.taxonomyVersion} / ${scientificReview.providers.openTree.syntheticTreeVersion}`,
    citation: scientificReview.providers.openTree.citation,
    url: scientificReview.providers.openTree.url,
    accessedAt: scientificReview.reviewedAt
  }
];

const output = {
  schemaVersion: 1,
  datasetVersion: `${scientificReview.reviewVersion}+${curatedEnrichment.version}`,
  generatedAt: curatedEnrichment.accessedAt,
  stats: {
    nodes: nodes.length,
    placements: placements.length,
    anonymousBranches,
    incomplete: incomplete.size,
    verified: verifiedCount,
    reviewRequired: reviewRequiredCount,
    enriched: curatedEnrichment.entries.length,
    commonNamesAdded,
    notesAdded
  },
  ranks: rankConfig.ranks.map((rank, index) => ({
    key: rank.key,
    label: rank.label || rank.key.toUpperCase(),
    color: rank.color,
    chip: rank.chip,
    italic: Boolean(rank.italic),
    index
  })),
  sources: [
    {
      id: 'legacy-yaml',
      provider: 'legacy',
      externalId: null,
      datasetVersion: 'legacy-2026-05-18',
      citation: 'Dataset personale albero-filogenetico-piante, topologia dichiarata APG IV',
      url: null,
      accessedAt: '2026-07-19T00:00:00.000Z'
    },
    ...scientificSources,
    ...curatedEnrichment.sources
  ],
  nodes,
  placements
};

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log(
  `Generato ${outputPath}: ${nodes.length} nodi, ${placements.length} relazioni, ${verifiedCount} verificati, ${curatedEnrichment.entries.length} arricchiti`
);
