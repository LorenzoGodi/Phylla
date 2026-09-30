// Output builders (runtime file, audit, recording), validation and diffs for the branch-support pipeline. Pure.
import { z } from 'zod';
import { canonicalJson, compareCodeUnits, sha256, sha256Canonical, sortedUnique } from './canonical-json.mjs';
import { displayName } from './local-tree.mjs';
import {
  ALGORITHM_VERSION,
  API_BASE,
  FILE_KIND,
  GENERATOR,
  POLICY,
  SCHEMA_VERSION,
  filesBase,
  releaseUrl,
  shapeOf,
  strokeOf,
  studyUrl
} from './policy.mjs';

export const RECORDING_FORMAT = 'phylla-opentree-recording/1';
export const AUDIT_KIND = 'phylla-branch-support-audit';

const UNPLACED_PRECEDENCE = [
  'outside_parent',
  'not_in_induced_tree',
  'broken_scattered',
  'pruned_in_synth',
  'not_in_synth',
  'empty_shell_in_synth',
  'name_ambiguous',
  'synonym_above_tip_rank',
  'no_ott_mapping',
  'broken_internal'
];
const REASON_ORDER = ['members_nested', 'members_unresolved', 'shared_anchor', 'unplaced_members'];
const INTEGRITIES = ['coherent', 'entangled_nested', 'entangled_unresolved', 'unplaced'];
const PLACED_VIA = ['taxon', 'broken_core', 'type_family'];

const sortObject = (object) =>
  Object.fromEntries(
    Object.keys(object)
      .sort(compareCodeUnits)
      .map((key) => [key, object[key]])
  );

/** `contentSha256` = canonical hash of the file without itself and without `provider.recordedOn`. */
export function contentHashOf(file) {
  const rest = { ...file, provider: { ...file.provider } };
  delete rest.contentSha256;
  delete rest.provider.recordedOn;
  return sha256Canonical(rest);
}

/**
 * Canonical hash of what a recording feeds into the pipeline: the projections, not the raw server bodies
 * (`rawSha256` stays in each entry as provenance), without the date and the request statistics.
 */
export function recordingHashOf(recording) {
  const rest = { ...recording };
  delete rest.recordedOn;
  delete rest.requests;
  rest.entries = (recording.entries ?? []).map((entry) => {
    const copy = { ...entry };
    delete copy.rawSha256;
    return copy;
  });
  return sha256Canonical(rest);
}

// ---------- runtime ----------

function childRecord(result, parent, childId) {
  const { tree, unitCache, anchorResults } = result;
  const { analysis } = parent;
  const unit = unitCache.get(childId);
  const effective = new Set(analysis.effective.get(childId) ?? []);
  const used = unit.used.filter((entry) => effective.has(entry.synthNode));
  const anchorLocalIds = sortedUnique(used.map((entry) => entry.localId));
  const kinds = new Set(used.map((entry) => entry.kind));
  const integrity = analysis.unplaced.includes(childId)
    ? { kind: 'unplaced' }
    : (analysis.integrity.get(childId) ?? { kind: 'coherent' });
  const record = { integrity: integrity.kind };
  if (integrity.kind === 'entangled_nested' || integrity.kind === 'entangled_unresolved') {
    record.entangledWith = [...integrity.entangledWith];
  }
  if (integrity.kind === 'unplaced') {
    const reasons = new Set(
      tree
        .subtreeNamed(childId)
        .map((id) => anchorResults.get(id)?.skip)
        .filter(Boolean)
    );
    if (analysis.outside.has(childId)) reasons.add('outside_parent');
    // Anchors that `induced_subtree` rejected (S6) are not in G: the child had anchors but none reached the analysis.
    else if (unit.anchors.size) reasons.add('not_in_induced_tree');
    record.unplacedReasons = UNPLACED_PRECEDENCE.filter((reason) => reasons.has(reason));
  }
  record.anchorLocalIds = anchorLocalIds;
  record.placedVia = PLACED_VIA.filter((kind) => kinds.has(kind));
  const cores = used
    .filter((entry) => entry.kind === 'broken_core')
    .map((entry) => ({ localId: entry.localId, synthNode: entry.synthNode, share: entry.core.share }))
    .sort((a, b) => compareCodeUnits(a.localId, b.localId));
  if (cores.length) record.cores = cores;
  const typeFamilies = used
    .filter((entry) => entry.kind === 'type_family')
    .map((entry) => ({
      localId: entry.localId,
      name: entry.typeFamily.name,
      ottId: entry.typeFamily.ottId,
      synthNode: entry.synthNode
    }))
    .sort((a, b) => compareCodeUnits(a.localId, b.localId));
  if (typeFamilies.length) record.typeFamilies = typeFamilies;
  record.namedCount = tree.subtreeNamed(childId).length;
  const anchored = new Set(anchorLocalIds);
  const leaves = tree.leavesOf(childId);
  const anchoredLeaves = leaves.filter((leaf) => {
    for (let current = leaf; current != null; current = tree.parentOf.get(current)) {
      if (anchored.has(current)) return true;
      if (current === childId) return false;
    }
    return false;
  }).length;
  // How many local leaves of the child sit under one of its anchors (not the child-set coverage of the review).
  record.anchoring = { anchoredLeaves, leaves: leaves.length };
  return record;
}

function decorateJunction(skeleton, context) {
  const { parentId, parentNamed, analysis, claimFor, rootStatus, rootEvidence, childIndex } = context;
  const isRoot = skeleton.id === 'root';
  const arms = skeleton.arms.map((arm) => (arm.childId ? { childId: arm.childId } : decorateJunction(arm, context)));
  const byLocal = (a, b) => childIndex.get(a) - childIndex.get(b);
  const childArms = arms.filter((arm) => arm.childId).map((arm) => arm.childId);
  const integrityOf = (id) => (analysis.unplaced.includes(id) ? null : analysis.integrity.get(id));
  const nestedMembers = childArms.filter((id) => integrityOf(id)?.kind === 'entangled_nested').sort(byLocal);
  const unresolvedMembers = childArms.filter((id) => integrityOf(id)?.kind === 'entangled_unresolved').sort(byLocal);
  const unplacedMembers = isRoot ? [...analysis.unplaced].sort(byLocal) : [];
  const shared = childArms.some((id) => integrityOf(id)?.sharedAnchor);
  const reasonSet = new Set();
  if (nestedMembers.length) reasonSet.add('members_nested');
  if (unresolvedMembers.length) reasonSet.add('members_unresolved');
  if (shared) reasonSet.add('shared_anchor');
  if (unplacedMembers.length) reasonSet.add('unplaced_members');
  let status;
  let evidence;
  if (isRoot) {
    status = rootStatus;
    evidence = rootEvidence;
  } else {
    const claim = claimFor(skeleton.clusterKey);
    if (!claim) throw new Error(`Nessuna verifica per lo snodo ${skeleton.id} di ${parentId}`);
    status = claim.status;
    evidence = claim.evidence;
  }
  if (isRoot && parentNamed && status !== 'given') throw new Error(`Radice di ${parentId} con stato ${status}`);
  const junction = {
    id: skeleton.id,
    leafIds: [...skeleton.leafIds],
    arms,
    status,
    reasons: REASON_ORDER.filter((reason) => reasonSet.has(reason)),
    nestedMembers,
    unresolvedMembers,
    unplacedMembers,
    stroke: strokeOf(status, nestedMembers, evidence),
    shape: shapeOf(arms.length)
  };
  if (evidence) junction.evidence = evidence;
  return junction;
}

function walkJunctions(junction, visit, isRoot = true) {
  visit(junction, isRoot);
  for (const arm of junction.arms) if (!arm.childId) walkJunctions(arm, visit, false);
}

/** Builds `src/data/branch-support.json` from a pipeline result. */
export function buildRuntime(result, { recordedOn, recordingSha256 }) {
  const { tree, seed, review, pin, policy, claims, cladeVerdicts } = result;
  const clades = {};
  for (const branchId of tree.branchIds) {
    const entry = cladeVerdicts.get(branchId);
    const verdict = {
      cladeId: branchId,
      contextId: entry.contextId,
      contextUnits: [...entry.contextUnits],
      units: [...entry.units]
    };
    const { kind } = entry.verdict;
    if (kind === 'cluster') {
      const claim = claims.get(entry.claimId);
      verdict.status = claim.status;
      verdict.evidence = claim.evidence;
    } else if (kind === 'contradicted') {
      verdict.status = 'contradicted';
      verdict.synthAlternatives = entry.alternatives.map((alternative) => {
        const claim = claims.get(alternative.claimId);
        return { units: [...alternative.units], status: claim.status, synthNodeIds: [...alternative.pathNodes] };
      });
    } else if (kind === 'untestable') {
      verdict.status = 'untestable';
      verdict.unplacedUnits = [...entry.verdict.unplacedUnits];
    } else verdict.status = 'unresolved_in_synth';
    clades[branchId] = orderKeys(verdict, [
      'cladeId',
      'contextId',
      'contextUnits',
      'units',
      'status',
      'unplacedUnits',
      'synthAlternatives',
      'evidence'
    ]);
  }

  const parents = {};
  for (const parentId of tree.multiChildParents) {
    const parent = result.parents.get(parentId);
    const node = tree.nodeById.get(parentId);
    const named = node.kind !== 'branch';
    const childIndex = new Map(parent.U.map((id, index) => [id, index]));
    const children = {};
    for (const childId of parent.U) children[childId] = childRecord(result, parent, childId);
    const clade = clades[parentId];
    const root = decorateJunction(parent.skeleton, {
      parentId,
      parentNamed: named,
      analysis: parent.analysis,
      childIndex,
      claimFor: (key) => claims.get(`children|${parentId}|${key}`),
      rootStatus: named ? 'given' : clade.status,
      rootEvidence: named ? undefined : clade.evidence
    });
    parents[parentId] = {
      parentId,
      parentName: node.canonicalName ?? null,
      parentKind: node.kind,
      childIds: [...parent.U],
      overridePlacementIds: parent.U.map((id) => tree.placementOfChild.get(id))
        .filter((placement) => placement?.status === 'local_override')
        .map((placement) => placement.id)
        .sort(compareCodeUnits),
      children,
      root
    };
  }

  // Studies cited by the runtime file only.
  const cited = new Set();
  const collectStudies = (evidence) => {
    if (!evidence) return;
    for (const study of [...evidence.supportingStudies, ...evidence.contestingStudies]) cited.add(study);
  };
  for (const record of Object.values(parents))
    walkJunctions(record.root, (junction) => collectStudies(junction.evidence));
  for (const verdict of Object.values(clades)) collectStudies(verdict.evidence);
  const studies = {};
  for (const studyId of [...cited].sort(compareCodeUnits)) {
    const ref = result.studies.get(studyId);
    studies[studyId] = {
      studyId,
      shortLabel: ref?.shortLabel ?? studyId,
      reference: ref?.reference ?? null,
      year: ref?.year ?? null,
      doi: ref?.doi ?? null,
      url: studyUrl(studyId)
    };
  }

  const file = {
    schemaVersion: SCHEMA_VERSION,
    kind: FILE_KIND,
    generator: GENERATOR,
    algorithmVersion: ALGORITHM_VERSION,
    policy: { id: policy.id, tier2: policy.tier2, sha256: policy.sha256 },
    input: {
      seedDatasetVersion: seed.datasetVersion,
      seedTopologySha256: result.seedTopologySha256,
      scientificReviewVersion: review.reviewVersion
    },
    provider: {
      name: 'Open Tree of Life',
      api: API_BASE,
      synthId: pin.synthId,
      taxonomyVersion: pin.taxonomyVersion,
      synthCreatedAt: pin.synthCreatedAt,
      releaseUrl: releaseUrl(pin.synthId),
      recordedOn,
      recordingSha256
    },
    counts: countsOf(parents, clades),
    parents,
    clades,
    studies
  };
  file.contentSha256 = contentHashOf(file);
  return file;
}

function orderKeys(object, keys) {
  const out = {};
  for (const key of keys) if (object[key] !== undefined) out[key] = object[key];
  return out;
}

export function countsOf(parents, clades) {
  const junctions = { total: 0, solid: 0, dashed: 0, rakes: 0 };
  const inner = {};
  const children = Object.fromEntries(INTEGRITIES.map((kind) => [kind, 0]));
  for (const record of Object.values(parents)) {
    walkJunctions(record.root, (junction, isRoot) => {
      junctions.total++;
      junctions[junction.stroke]++;
      if (junction.shape === 'rake') junctions.rakes++;
      if (!isRoot) inner[junction.status] = (inner[junction.status] ?? 0) + 1;
    });
    for (const child of Object.values(record.children)) children[child.integrity]++;
  }
  const cladeStatuses = {};
  for (const verdict of Object.values(clades)) cladeStatuses[verdict.status] = (cladeStatuses[verdict.status] ?? 0) + 1;
  return {
    parents: Object.keys(parents).length,
    clades: Object.keys(clades).length,
    junctions,
    innerJunctionStatuses: sortObject(inner),
    cladeStatuses: sortObject(cladeStatuses),
    children
  };
}

// ---------- audit ----------

export function buildAudit(result, runtime, { requests }) {
  const { tree, mappings, synthByOtt, flagsByOtt, anchorResults, cores, unitCache, claims } = result;
  const mappingRows = [...tree.named].sort(compareCodeUnits).map((nodeId) => {
    const mapping = mappings.get(nodeId);
    const synth = mapping?.ottId ? synthByOtt.get(mapping.ottId) : null;
    const anchorResult = anchorResults.get(nodeId);
    const row = {
      nodeId,
      ottId: mapping?.ottId ?? null,
      via: mapping?.via ?? null,
      acceptedName: mapping?.acceptedName,
      synthState: synth?.state ?? null,
      synthNode: synth?.node ?? synth?.mrca ?? null,
      numTips: synth?.numTips ?? null,
      flags: mapping?.ottId && flagsByOtt.has(mapping.ottId) ? flagsByOtt.get(mapping.ottId) : undefined,
      typeFamily: result.typeFamilies.get(nodeId),
      anchor: anchorResult?.anchor ? { node: anchorResult.anchor.node, kind: anchorResult.anchor.kind } : undefined,
      skipReason: anchorResult?.skip
    };
    return row;
  });
  const ottToLocal = new Map();
  for (const [nodeId, mapping] of mappings) {
    if (!mapping.ottId) continue;
    const list = ottToLocal.get(mapping.ottId) ?? [];
    list.push(nodeId);
    ottToLocal.set(mapping.ottId, list);
  }
  const coreRows = [...cores.values()]
    .flatMap((core) =>
      (ottToLocal.get(core.ottId) ?? []).map((localId) => ({
        localId,
        ottId: core.ottId,
        mrca: core.mrca,
        kind: core.kind,
        coreNode: core.node,
        share: core.share,
        outliers: core.outliers ?? [],
        grafted: core.grafted,
        members: core.members,
        memberNodes: core.memberNodes?.length,
        ownTipShare: core.ownTipShare,
        holdsForeign: core.holdsForeign,
        shares: core.kind === 'scattered' ? core.shares : undefined
      }))
    )
    .sort((a, b) => compareCodeUnits(a.localId, b.localId));

  const describeUnit = (analysis, unitId) => {
    const unit = unitCache.get(unitId);
    const info = analysis.integrity.get(unitId);
    return {
      anchors: unit.used.map((entry) => ({ localId: entry.localId, synthNode: entry.synthNode, kind: entry.kind })),
      skipped: unit.skipped,
      setAside: analysis.setAside?.get(unitId),
      mrca: info?.mrca
    };
  };
  const parents = {};
  for (const parentId of tree.multiChildParents) {
    const { analysis, U } = result.parents.get(parentId);
    parents[parentId] = {
      restrictedNewick: analysis.restricted?.newick() ?? null,
      clusters: [...analysis.clusters.values()].map((cluster) => ({
        units: cluster.units,
        pathNodes: cluster.pathNodes
      })),
      units: Object.fromEntries(U.map((id) => [id, describeUnit(analysis, id)]))
    };
  }
  const frontier = {};
  for (const [contextId, { FQ, analysis }] of result.frontier) {
    frontier[contextId] = {
      units: FQ,
      clusters: [...analysis.clusters.values()].map((cluster) => ({
        units: cluster.units,
        pathNodes: cluster.pathNodes
      })),
      integrity: Object.fromEntries(
        FQ.map((id) => [id, analysis.unplaced.includes(id) ? { kind: 'unplaced' } : analysis.integrity.get(id)])
      ),
      setAside: Object.fromEntries(
        FQ.filter((id) => analysis.setAside.has(id)).map((id) => [id, analysis.setAside.get(id)])
      )
    };
  }
  const claimRows = [...claims.values()]
    .sort((a, b) => compareCodeUnits(a.id, b.id))
    .map((claim) => ({
      mode: claim.mode,
      context: claim.contextId,
      units: claim.contextUnits,
      placed: claim.placed,
      X: claim.X,
      pathNodes: claim.pathNodes,
      S: claim.tier1.S,
      C1: Object.fromEntries(claim.tier1.C1),
      verdicts: claim.verdicts.map((v) => ({
        tree: v.tree,
        verdict: v.verdict,
        witness: v.witness,
        inside: v.inside,
        excluded: v.excluded,
        presentX: v.presentX,
        presentO: v.presentO,
        rogueTips: v.rogueTips,
        droppedTips: v.droppedTips,
        tier2: v.tier2
      })),
      status: claim.status
    }));
  const sourceTrees = {};
  for (const treeRef of [...result.sourceTrees.keys()].sort(compareCodeUnits)) {
    const entry = result.sourceTrees.get(treeRef);
    sourceTrees[treeRef] = entry.unavailable
      ? { unavailable: true }
      : {
          exemplifiedSha256: entry.exemplifiedSha256,
          cleanedLogSha256: entry.cleanedLogSha256,
          snapshotSha256: entry.snapshotSha256,
          replaced: entry.replaced,
          duplicatedTaxa: entry.duplicatedTaxa,
          nonMonophyleticTaxa: entry.nonMonophyleticTaxa,
          unreliableTips: entry.unreliableTips,
          mappedTips: entry.mappedTips,
          collapsedLeaves: entry.collapsedLeaves
        };
  }
  const studies = Object.fromEntries(
    [...result.studies.keys()]
      .sort(compareCodeUnits)
      .map((id) => [id, { ...result.studies.get(id), url: studyUrl(id) }])
  );
  return {
    schemaVersion: SCHEMA_VERSION,
    kind: AUDIT_KIND,
    generator: GENERATOR,
    algorithmVersion: ALGORITHM_VERSION,
    provider: {
      synthId: result.pin.synthId,
      taxonomyVersion: result.pin.taxonomyVersion,
      synthCreatedAt: result.pin.synthCreatedAt,
      filteredFlags: result.pin.filteredFlags,
      numSourceTrees: result.pin.numSourceTrees,
      numSourceStudies: result.pin.numSourceStudies,
      syntheticTreeMetadataHash: result.metadata.syntheticTreeMetadataHash,
      taxonomyMetadataHash: result.metadata.taxonomyMetadataHash
    },
    runtimeContentSha256: runtime.contentSha256,
    warnings: result.warnings,
    mappings: mappingRows,
    cores: coreRows,
    global: {
      anchorCount: result.G.size,
      droppedAtQuery: result.global.droppedAtQuery,
      droppedMembers: result.global.droppedMembers,
      newickSha256: sha256(result.global.newick),
      nodeCount: result.gIndex.nodes.length,
      recomputedCores: result.recomputedCores,
      impureCores: result.impureCores,
      memberAnchors: Object.fromEntries(
        [...result.memberOwners.keys()].sort(compareCodeUnits).map((label) => [label, result.memberOwners.get(label)])
      )
    },
    parents,
    frontier,
    claims: claimRows,
    sourceTrees,
    studies,
    requests
  };
}

// ---------- recording ----------

export function buildRecording(result, { entries, recordedOn, requests }) {
  const sourceTrees = [...result.sourceTrees.values()]
    .map((entry) => ({ ...entry }))
    .sort((a, b) => compareCodeUnits(a.tree, b.tree));
  return {
    format: RECORDING_FORMAT,
    api: API_BASE,
    files: filesBase(result.pin.synthId),
    synthId: result.pin.synthId,
    taxonomyVersion: result.pin.taxonomyVersion,
    recordedOn,
    entries,
    sourceTrees,
    requests
  };
}

/**
 * Text of a recording: JSON with one line per request and per source tree, so a new recording diffs request by
 * request and the file stays compact (the header fields keep the usual indentation).
 */
export function serializeRecording(recording) {
  const oneLinePerItem = new Set(['entries', 'sourceTrees']);
  const fields = Object.entries(recording).map(([key, value]) => {
    if (oneLinePerItem.has(key) && Array.isArray(value) && value.length) {
      return `  ${JSON.stringify(key)}: [\n${value.map((item) => `    ${JSON.stringify(item)}`).join(',\n')}\n  ]`;
    }
    return `  ${JSON.stringify(key)}: ${JSON.stringify(value, null, 2).replace(/\n/g, '\n  ')}`;
  });
  return `{\n${fields.join(',\n')}\n}\n`;
}

// ---------- validation ----------

const idList = z.array(z.string().min(1));
const evidenceSchema = z
  .object({
    synthNodeIds: idList.min(1),
    supportingTrees: idList,
    unsampledUnits: idList,
    contestingTrees: z.array(
      z
        .object({
          tree: z.string(),
          witness: z.string().nullable(),
          inside: idList,
          excluded: idList,
          tier2: z.enum(['done', 'unavailable', 'off'])
        })
        .strict()
    ),
    supportingStudies: idList,
    contestingStudies: idList,
    candidateTrees: z.number().int().nonnegative(),
    uninformativeTrees: z.number().int().nonnegative(),
    silentTrees: z.number().int().nonnegative()
  })
  .strict();
const junctionStatus = z.enum([
  'given',
  'supported',
  'contested',
  'taxonomy_only',
  'no_direct_support',
  'contradicted',
  'unresolved_in_synth',
  'untestable'
]);
const junctionSchema = z.lazy(() =>
  z
    .object({
      id: z.string().regex(/^(root|j[0-9a-f]{8})$/),
      leafIds: idList.min(2),
      arms: z.array(z.union([z.object({ childId: z.string() }).strict(), junctionSchema])).min(2),
      status: junctionStatus,
      reasons: z.array(z.enum(['members_nested', 'members_unresolved', 'shared_anchor', 'unplaced_members'])),
      nestedMembers: idList,
      unresolvedMembers: idList,
      unplacedMembers: idList,
      stroke: z.enum(['solid', 'dashed']),
      shape: z.enum(['fork', 'rake']),
      evidence: evidenceSchema.optional()
    })
    .strict()
);
const skipReason = z.enum([
  'no_ott_mapping',
  'name_ambiguous',
  'synonym_above_tip_rank',
  'pruned_in_synth',
  'not_in_synth',
  'empty_shell_in_synth',
  'broken_internal',
  'broken_scattered'
]);
const childSchema = z
  .object({
    integrity: z.enum(['coherent', 'entangled_nested', 'entangled_unresolved', 'unplaced']),
    entangledWith: idList.optional(),
    unplacedReasons: z.array(z.union([skipReason, z.enum(['outside_parent', 'not_in_induced_tree'])])).optional(),
    anchorLocalIds: idList,
    placedVia: z.array(z.enum(['taxon', 'broken_core', 'type_family'])),
    cores: z
      .array(z.object({ localId: z.string(), synthNode: z.string(), share: z.number().gt(0.5).lte(1) }).strict())
      .optional(),
    typeFamilies: z
      .array(
        z
          .object({ localId: z.string(), name: z.string(), ottId: z.number().int().positive(), synthNode: z.string() })
          .strict()
      )
      .optional(),
    namedCount: z.number().int().nonnegative(),
    anchoring: z
      .object({ anchoredLeaves: z.number().int().nonnegative(), leaves: z.number().int().positive() })
      .strict()
  })
  .strict();
export const runtimeSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal('phylla-branch-support'),
    generator: z.literal('scripts/review-branch-support.mjs'),
    algorithmVersion: z.literal(ALGORITHM_VERSION),
    policy: z
      .object({ id: z.literal(POLICY.id), tier2: z.enum(['on', 'off']), sha256: z.string().length(64) })
      .strict(),
    input: z
      .object({
        seedDatasetVersion: z.string(),
        seedTopologySha256: z.string().length(64),
        scientificReviewVersion: z.string()
      })
      .strict(),
    provider: z
      .object({
        name: z.literal('Open Tree of Life'),
        api: z.literal('https://api.opentreeoflife.org/v3'),
        synthId: z.string(),
        taxonomyVersion: z.string(),
        synthCreatedAt: z.string(),
        releaseUrl: z.string().url(),
        recordedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        recordingSha256: z.string().length(64)
      })
      .strict(),
    counts: z
      .object({
        parents: z.number().int(),
        clades: z.number().int(),
        junctions: z.object({ total: z.number(), solid: z.number(), dashed: z.number(), rakes: z.number() }).strict(),
        innerJunctionStatuses: z.record(junctionStatus, z.number().int()),
        cladeStatuses: z.record(junctionStatus, z.number().int()),
        children: z
          .object({
            coherent: z.number().int(),
            entangled_nested: z.number().int(),
            entangled_unresolved: z.number().int(),
            unplaced: z.number().int()
          })
          .strict()
      })
      .strict(),
    parents: z.record(
      z
        .object({
          parentId: z.string(),
          parentName: z.string().nullable(),
          parentKind: z.enum(['taxon', 'clade', 'branch']),
          childIds: idList.min(2),
          overridePlacementIds: idList,
          children: z.record(childSchema),
          root: junctionSchema
        })
        .strict()
    ),
    clades: z.record(
      z
        .object({
          cladeId: z.string(),
          contextId: z.string(),
          contextUnits: idList,
          units: idList.min(1),
          status: junctionStatus.exclude(['given']),
          unplacedUnits: idList.optional(),
          synthAlternatives: z
            .array(z.object({ units: idList.min(2), status: junctionStatus, synthNodeIds: idList.min(1) }).strict())
            .optional(),
          evidence: evidenceSchema.optional()
        })
        .strict()
    ),
    studies: z.record(
      z
        .object({
          studyId: z.string(),
          shortLabel: z.string().min(1),
          reference: z.string().nullable(),
          year: z.number().int().nullable(),
          doi: z.string().nullable(),
          url: z.string().url()
        })
        .strict()
    ),
    contentSha256: z.string().length(64)
  })
  .strict();

/**
 * Validates a runtime file: zod schema plus the numbered self-consistency checks below, against the local tree it
 * was built from.
 * Returns a list of problems (empty when valid).
 */
export function validateRuntime(file, tree) {
  const problems = [];
  const parsed = runtimeSchema.safeParse(file);
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 20))
      problems.push(`schema: ${issue.path.join('.')} ${issue.message}`);
    return problems;
  }
  if (contentHashOf(file) !== file.contentSha256) problems.push('contentSha256 non corrisponde al contenuto');
  // 1. one record per multi-child parent, one verdict per branch node.
  const expectedParents = [...tree.multiChildParents].sort(compareCodeUnits);
  if (canonicalJson(Object.keys(file.parents).sort(compareCodeUnits)) !== canonicalJson(expectedParents)) {
    problems.push('parents non coincide con i genitori con almeno due figli attivi');
  }
  if (canonicalJson(Object.keys(file.clades).sort(compareCodeUnits)) !== canonicalJson([...tree.branchIds])) {
    problems.push('clades non coincide con i nodi anonimi');
  }
  const cited = new Set();
  const checkEvidence = (evidence, where) => {
    if (!evidence) return;
    for (const treeRef of [...evidence.supportingTrees, ...evidence.contestingTrees.map((c) => c.tree)]) {
      const study = treeRef.split('@')[0];
      cited.add(study);
      if (!file.studies[study]) problems.push(`${where}: lo studio ${study} manca da studies`);
    }
  };
  for (const [parentId, record] of Object.entries(file.parents)) {
    const node = tree.nodeById.get(parentId);
    if (!node) {
      problems.push(`${parentId}: genitore sconosciuto`);
      continue;
    }
    if (canonicalJson(record.childIds) !== canonicalJson(tree.children(parentId))) {
      problems.push(`${parentId}: childIds diversi dai figli attivi`);
    }
    if (
      canonicalJson(Object.keys(record.children).sort(compareCodeUnits)) !==
      canonicalJson([...record.childIds].sort(compareCodeUnits))
    ) {
      problems.push(`${parentId}: children non coincide con childIds`);
    }
    // 2. leaf sets
    if (canonicalJson(record.root.leafIds) !== canonicalJson(record.childIds))
      problems.push(`${parentId}: root.leafIds ≠ childIds`);
    const unplaced = Object.entries(record.children)
      .filter(([, child]) => child.integrity === 'unplaced')
      .map(([id]) => id);
    const rootChildArms = new Set(record.root.arms.filter((arm) => arm.childId).map((arm) => arm.childId));
    for (const id of unplaced)
      if (!rootChildArms.has(id)) problems.push(`${parentId}: ${id} non collocato ma non è un braccio della radice`);
    const seen = new Set();
    const visit = (junction, isRoot) => {
      const leaves = [];
      for (const arm of junction.arms) {
        if (arm.childId) {
          if (seen.has(arm.childId)) problems.push(`${parentId}: ${arm.childId} compare in più bracci`);
          seen.add(arm.childId);
          leaves.push(arm.childId);
        } else leaves.push(...visit(arm, false));
      }
      if (
        canonicalJson([...leaves].sort(compareCodeUnits)) !==
        canonicalJson([...junction.leafIds].sort(compareCodeUnits))
      ) {
        problems.push(`${parentId}/${junction.id}: leafIds non è l’unione disgiunta dei bracci`);
      }
      // 3. evidence and given
      if (!isRoot && !junction.evidence) problems.push(`${parentId}/${junction.id}: snodo interno senza evidence`);
      if (junction.status === 'given' && (!isRoot || node.kind === 'branch')) {
        problems.push(`${parentId}/${junction.id}: 'given' fuori dalla radice di un genitore nominato`);
      }
      if (isRoot && node.kind !== 'branch' && junction.status !== 'given')
        problems.push(`${parentId}: radice nominata non 'given'`);
      if (isRoot && node.kind === 'branch' && junction.status !== file.clades[parentId]?.status) {
        problems.push(`${parentId}: stato della radice diverso dal verdetto del clade`);
      }
      // The stroke of an anonymous clade's root is decided by the clade's own evidence.
      if (
        isRoot &&
        node.kind === 'branch' &&
        canonicalJson(junction.evidence ?? null) !== canonicalJson(file.clades[parentId]?.evidence ?? null)
      ) {
        problems.push(`${parentId}: evidenze della radice diverse da quelle del clade`);
      }
      // 4. shape and stroke
      if (junction.shape !== shapeOf(junction.arms.length)) problems.push(`${parentId}/${junction.id}: forma errata`);
      const nested = junction.nestedMembers.filter((id) => rootOrArm(junction, id));
      if (junction.stroke !== strokeOf(junction.status, nested, junction.evidence))
        problems.push(`${parentId}/${junction.id}: tratto errato`);
      if (!isRoot && junction.unplacedMembers.length)
        problems.push(`${parentId}/${junction.id}: unplacedMembers fuori dalla radice`);
      checkEvidence(junction.evidence, `${parentId}/${junction.id}`);
      return leaves;
    };
    visit(record.root, true);
  }
  for (const [cladeId, verdict] of Object.entries(file.clades)) checkEvidence(verdict.evidence, cladeId);
  // 5. every study key is cited
  for (const studyId of Object.keys(file.studies))
    if (!cited.has(studyId)) problems.push(`studies: ${studyId} non è citato`);
  // 6. no child-set coverage data anywhere (it stays in the scientific review)
  const forbidden = /coverage|complete|exhaustive|partial/i;
  const scan = (value, path) => {
    if (Array.isArray(value)) value.forEach((item, index) => scan(item, `${path}[${index}]`));
    else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (forbidden.test(key)) problems.push(`chiave vietata ${path}.${key}`);
        scan(inner, `${path}.${key}`);
      }
    }
  };
  scan(file, '');
  const recount = countsOf(file.parents, file.clades);
  if (canonicalJson(recount) !== canonicalJson(file.counts)) problems.push('counts non corrisponde al contenuto');
  return problems;
}

const rootOrArm = (junction, id) => junction.arms.some((arm) => arm.childId === id);

// ---------- rendering and diffs ----------

/** Renders a parent plan in the plan notation (parsed back by `plan-notation.mjs`). */
export function renderPlan(record, tree, clades) {
  const children = record.children;
  const name = (id) => displayName(tree, id);
  const contesting = (evidence) =>
    evidence?.contestingStudies?.length ? `: ${evidence.contestingStudies.join(' ')}` : '';
  const render = (arm) => {
    if (arm.childId) {
      const integrity = children[arm.childId]?.integrity;
      const mark =
        integrity === 'entangled_nested'
          ? '^'
          : integrity === 'entangled_unresolved'
            ? '°'
            : integrity === 'unplaced'
              ? '?'
              : '';
      return `${name(arm.childId)}${mark}`;
    }
    const [open, close] = arm.shape === 'rake' ? ['{', '}'] : ['(', ')'];
    let evidence = arm.evidence;
    if (arm.id === 'root' && record.parentKind === 'branch') evidence = clades?.[record.parentId]?.evidence ?? evidence;
    return `${open}${arm.arms.map(render).join(', ')}${close}${arm.stroke === 'dashed' ? '~' : ''}[${arm.status}${
      arm.status === 'contested' ? contesting(evidence) : ''
    }]`;
  };
  return `${name(record.parentId)} = ${render(record.root)}`;
}

/** Per-parent and per-clade differences between two runtime files. */
export function diffOutputs(previous, next, tree) {
  const lines = [];
  const ids = sortedUnique([...Object.keys(previous?.parents ?? {}), ...Object.keys(next?.parents ?? {})]);
  for (const id of ids) {
    const a = previous?.parents?.[id];
    const b = next?.parents?.[id];
    if (a && b && canonicalJson(a) === canonicalJson(b)) continue;
    lines.push(`genitore ${id}:`);
    lines.push(`  prima: ${a ? renderPlan(a, tree, previous.clades) : '—'}`);
    lines.push(`  dopo:  ${b ? renderPlan(b, tree, next.clades) : '—'}`);
    if (a && b && renderPlan(a, tree, previous.clades) === renderPlan(b, tree, next.clades)) {
      lines.push('  (stessa topologia; cambiano evidenze o metadati)');
    }
  }
  const cladeIds = sortedUnique([...Object.keys(previous?.clades ?? {}), ...Object.keys(next?.clades ?? {})]);
  for (const id of cladeIds) {
    const a = previous?.clades?.[id];
    const b = next?.clades?.[id];
    if (a && b && canonicalJson(a) === canonicalJson(b)) continue;
    lines.push(
      `clade ${id}: ${a?.status ?? '—'} → ${b?.status ?? '—'}${a && b && a.status === b.status ? ' (evidenze diverse)' : ''}`
    );
  }
  for (const key of [
    'schemaVersion',
    'kind',
    'generator',
    'algorithmVersion',
    'policy',
    'input',
    'provider',
    'counts',
    'studies'
  ]) {
    const a = key === 'provider' ? withoutRecordedOn(previous)?.provider : previous?.[key];
    const b = key === 'provider' ? withoutRecordedOn(next)?.provider : next?.[key];
    if (canonicalJson(a ?? null) !== canonicalJson(b ?? null)) lines.push(`campo ${key} diverso`);
  }
  return lines;
}

/** A runtime file without `provider.recordedOn`, the only field that depends on the day of the run. */
export function withoutRecordedOn(file) {
  if (!file?.provider) return file;
  const provider = { ...file.provider };
  delete provider.recordedOn;
  return { ...file, provider };
}
