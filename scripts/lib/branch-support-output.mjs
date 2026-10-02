// Output builders (runtime file, audit, recording), validation and diffs for the branch-support pipeline. Pure.
//
// The runtime file (`src/data/branch-support.json`) carries only what the app reads; the audit
// (`data/opentree/branch-support.audit.json`) keeps every detail behind it: the source trees and witnesses of each
// grouping, the anchors, the synth nodes and the coverage evidence.
import { z } from 'zod';
import { canonicalJson, compareCodeUnits, sha256, sha256Canonical, sortedUnique } from './canonical-json.mjs';
import { COVERAGE_STATUSES, MISSING_EXAMPLES } from './coverage.mjs';
import { displayName } from './local-tree.mjs';
import {
  ALGORITHM_VERSION,
  API_BASE,
  FILE_KIND,
  GENERATOR,
  POLICY,
  SCHEMA_VERSION,
  SPECIES_LEVEL_RANKS,
  filesBase,
  isRejected,
  releaseUrl,
  shapeOf,
  strokeOf,
  studyUrl
} from './policy.mjs';
import { chooseMoves, junctionId } from './split-analysis.mjs';

// ---------- contract of the runtime file (schemaVersion 2) ----------
/**
 * @typedef {'given'|'supported'|'contested'|'taxonomy_only'|'no_direct_support'|'contradicted'|'unresolved_in_synth'|'untestable'} JunctionStatus
 * @typedef {{childId: string}} ChildArm
 * @typedef {object} Junction
 * @property {string} id `root`, or `j` + 8 hex digits of the hash of its sorted child ids
 * @property {Array<Junction|ChildArm>} arms two or more
 * @property {JunctionStatus} status `given` only at the root of a named parent
 * @property {'solid'|'dashed'} stroke
 * @property {'fork'|'rake'} shape `rake` from three arms up
 * @property {Array<'members_nested'|'members_unresolved'|'shared_anchor'|'unplaced_members'|'arms_mixed'>} reasons
 *   `arms_mixed`: a child is nested (`^`) and no set of three poster taxa or fewer that move explains it (or several
 *   do, a tie): the split itself is uncertain, and the fork is dashed
 * @property {string[]} nestedMembers child arms nested in a sibling in the synth (`^`)
 * @property {string[]} unresolvedMembers child arms scattered in a synth polytomy with a sibling (`°`)
 * @property {string[]} unplacedMembers root only: children with nothing the synth places (`?`)
 * @property {Moved[]} [moved] F1: the poster taxa that move ("rogue" taxa), when one smallest set of them explains why
 *   the synth nests a child in a sibling (each arm is a clade of the synth without them), or why it mixes taxa from
 *   outside into the grouping (its MRCA holds none without them): their incoming arms are dashed, not the fork
 * @property {string[]} [mixedWith] inner junction only, `contradicted`: poster taxa outside the parent that the synth
 *   places inside the grouping (the highest of them), which no move explains; the root of an anonymous clade has them
 *   in `clades`
 * @property {Dissolved[]} [dissolved] the inner groupings the studies reject (`isRejected`) whose arms this junction
 *   received, outermost first: it claims no order among them
 * @property {{supportingStudies: string[], contestingStudies: string[], unsampledUnits: string[], mixedStudies?: string[]}} [evidence]
 *   distinct studies (keys of `studies`); absent at the root of a named parent. `unsampledUnits` (children no
 *   supporting study samples) stays because the stroke rule reads it. A study with results both ways is in neither
 *   list but in `mixedStudies` (only when there is one).
 * @typedef {object} Dissolved a grouping the studies reject, not drawn
 * @property {string} id the junction id it had (the hash of its children)
 * @property {string[][]} arms the children of each of its arms, in local order
 * @property {string[]} supportingStudies
 * @property {string[]} contestingStudies
 * @property {string[]} [mixedStudies] only when there is one
 * @property {string[]} [alternative] the poster taxa of the clade that every contesting study draws instead (a witness
 *   in a tree of each), which leaves out some of the grouping's children; absent when they draw different ones
 * @typedef {object} Moved a poster taxon that moves at a junction (F1)
 * @property {string} taxon
 * @property {string} [member] the child of the junction that holds it (the taxon itself, or an ancestor of it); absent
 *   for a taxon from outside the grouping that the synth places inside it (the COM clade among the malvids)
 * @property {string[]} synthSister where the synth puts it: the poster taxa of its sister group among the junction's
 *   (and the outside taxa's) anchors, or those it is mixed with when the synth does not keep it together
 * @property {true} [synthMixed] M4: only when the synth does not keep it together among those anchors (the COM clade):
 *   `synthSister` are then the taxa its members are mixed with, not a sister group
 * @typedef {object} UncertainPlacement a poster taxon that moves (`moved`): its incoming arm is dashed
 * @property {string} parentId the plan whose junction it moves at
 * @property {string} junctionRef that junction's id
 * @property {string} [member] as in `moved`
 * @property {string[]} synthSister as in `moved`
 * @property {true} [synthMixed] as in `moved`
 * @typedef {object} ParentPlan
 * @property {string} parentId
 * @property {string|null} parentName
 * @property {'taxon'|'clade'|'branch'} parentKind
 * @property {string[]} childIds active children, local order
 * @property {string[]} overridePlacementIds
 * @property {Junction} root
 * @property {Record<string, {integrity: 'coherent'|'entangled_nested'|'entangled_unresolved'|'unplaced'}>} children
 * @typedef {'local_clade'|'infraspecific_children'|'no_ott_mapping'|'name_ambiguous'|'synonym_above_tip_rank'|'no_exclusive_ott_taxon'|'no_comparable_children'|'unmatched_children'|'unverified_species'} CoverageReason
 * @typedef {object} Coverage one per local parent with at least one child
 * @property {'complete'|'partial'|'not_applicable'|'unknown'} status the canvas marks only `partial`
 * @property {CoverageReason} [reason] always for `not_applicable` and `unknown`, and for an anonymous clade
 * @property {number} [represented] OTT children (units) holding a local child; with `total` and `childRank` whenever
 *   measured: `complete`, `partial`, and `unknown` for `unmatched_children` or `unverified_species`
 * @property {number} [total] comparable OTT children (units)
 * @property {string} [childRank] OTT rank of most units (`family`, `genus`, `no rank`…); `ranks` says whether mixed
 * @property {Record<string, number>} [ranks] units per OTT rank, only when mixed
 * @property {string[]} [missingExamples] up to 5 units not represented, largest first, only of the prevalent rank
 *   (`childRank`) when the ranks are mixed: never presented as the whole list
 * @property {string[]} [outsideChildIds] local children OTT places outside the parent
 * @property {string[]} [excludedChildIds] local children OTT places only among the units that do not count
 * @property {string[]} [unmatchedChildIds] local children without an OTT taxon of their own
 * @property {Record<string, string>} [outsideIn] for each of `outsideChildIds`, the OTT taxon that holds it
 * @property {false} [countsReliable] units are species, whose OTT lists hold synonyms and hybrids: no ratio, no examples
 * @property {true} [representedElsewhere] nothing represented because OTT files the poster's children elsewhere
 * @property {Record<string, string[]>} [mergedChildIds] by OTT unit, the local children (two or more, local order)
 *   that unit lumps together: the ratio and the missing units are OTT's, not the poster's cards
 * @typedef {object} CladeVerdict one per anonymous clade
 * @property {Exclude<JunctionStatus, 'given'>} status
 * @property {Array<{units: string[], status: JunctionStatus}>} [synthAlternatives] `contradicted`: what Open Tree
 *   groups instead (frontier units of the clade's named context), only where the grouping is a clade of the synth
 *   among every poster taxon (M1: no taxon from outside the context inside its MRCA, the clade's own G2 test); the
 *   audit keeps the others in `droppedAlternatives`, with the taxa from outside that break them
 * @property {string[]} [mixedWith] `contradicted`: poster taxa outside the clade's named context that the synth places
 *   inside the clade (the highest of them), which no move explains (when one does, the clade has the status of its
 *   test within the context, and its root junction names the taxa that move)
 * @property {string[]} [unplacedUnits] `untestable`: units with nothing the synth places
 * @typedef {object} BranchSupportFile
 * @property {2} schemaVersion
 * @property {'phylla-branch-support'} kind
 * @property {string} generator
 * @property {string} algorithmVersion
 * @property {{id: string, sha256: string}} policy
 * @property {{seedDatasetVersion: string, seedTopologySha256: string, scientificReviewVersion: string}} input
 * @property {{synthId: string, taxonomyVersion: string, recordedOn: string, recordingSha256: string}} provider
 * @property {object} counts
 * @property {Record<string, ParentPlan>} parents one per parent with two or more children
 * @property {Record<string, UncertainPlacement[]>} uncertainPlacements by poster taxon, from every plan's `moved`
 * @property {Record<string, Coverage>} coverage
 * @property {Record<string, CladeVerdict>} clades
 * @property {Record<string, {shortLabel: string, year: number|null, doi: string|null, url: string}>} studies
 * @property {string} contentSha256
 */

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
const REASON_ORDER = ['members_nested', 'members_unresolved', 'shared_anchor', 'unplaced_members', 'arms_mixed'];
const INTEGRITIES = ['coherent', 'entangled_nested', 'entangled_unresolved', 'unplaced'];
const PLACED_VIA = ['taxon', 'broken_core', 'type_family'];
const COVERAGE_REASONS = [
  'local_clade',
  'infraspecific_children',
  'no_ott_mapping',
  'name_ambiguous',
  'synonym_above_tip_rank',
  'no_exclusive_ott_taxon',
  'no_comparable_children',
  'unmatched_children',
  'unverified_species'
];
/** `unknown` reasons that come with the numbers: the count was made but cannot decide. */
const MEASURED_UNKNOWN = new Set(['unmatched_children', 'unverified_species']);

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

// ---------- plans: every parent and clade in full (the audit), slimmed for the runtime ----------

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
  // How many local leaves of the child sit under one of its anchors (not the child-set coverage).
  record.anchoring = { anchoredLeaves, leaves: leaves.length };
  return record;
}

/**
 * F1: the set of taxa that move the poster blames for a conflict (`chooseMoves`, given the taxa that already move
 * `elsewhere`), and where the synth puts each of them (`moved`, null when no set or a tie leaves none).
 */
function resolveMoves(moves, elsewhere) {
  if (!moves) return null;
  const { chosen, rule } = chooseMoves(moves, elsewhere);
  const moved = chosen && chosen.map((taxon) => ({ taxon, ...moves.placements.get(taxon) }));
  return { ...moves, chosen, rule, moved };
}

/** The audit's record of a conflict's moves: every smallest set, the one blamed and the rule that settled a tie. */
const movesRecord = ({ size, sets, chosen, rule }) => ({
  size,
  sets: sets.map((set) => [...set]),
  chosen: chosen ? [...chosen] : null,
  ...(rule ? { rule } : {})
});

/** The children below an arm of a split tree, skeleton or decorated. */
const leavesOfArm = (arm) => (arm.childId ? [arm.childId] : arm.arms.flatMap(leavesOfArm));

/** The child arms of a junction the synth nests in a sibling (`^`), in local order. */
function nestedArmsOf(skeleton, { analysis, childIndex }) {
  const nested = (id) => !analysis.unplaced.includes(id) && analysis.integrity.get(id)?.kind === 'entangled_nested';
  return skeleton.arms
    .filter((arm) => arm.childId && nested(arm.childId))
    .map((arm) => arm.childId)
    .sort((a, b) => childIndex.get(a) - childIndex.get(b));
}

/**
 * F1: why the synth nests a child of a junction in a sibling, once the rejected groupings below it are gone: the
 * fewest poster taxa below its arms that move, preferring in a tie those that move at a fork above (`context.above`).
 * Null without a nested child. Once per junction of a plan.
 */
function nestingOf(skeleton, context) {
  if (!context.nestings.has(skeleton.id)) {
    const nesting = nestedArmsOf(skeleton, context).length
      ? resolveMoves(context.explainNesting(context.parentId, skeleton.arms.map(leavesOfArm)), context.above)
      : null;
    context.nestings.set(skeleton.id, nesting);
  }
  return context.nestings.get(skeleton.id);
}

/**
 * Status and evidence of an inner junction: its claim among the parent's children, then G2's taxa from outside. Taxa
 * from outside the parent inside the grouping contradict it, unless a few taxa that move explain them (F1, `mixing`;
 * a tie prefers those that move at the same fork or one above): then the claim decides and those taxa's arms are
 * dashed. Beside it in a polytomy, they leave it unresolved. The studies stay: they are what the test among the
 * parent's children found (`withinParent`). Of a junction without the rejected groupings below it.
 */
function innerVerdict(skeleton, context) {
  const { parentId, claimFor, outsideFor } = context;
  const claim = claimFor(skeleton.clusterKey);
  if (!claim) throw new Error(`Nessuna verifica per lo snodo ${skeleton.id} di ${parentId}`);
  const outside = outsideFor(skeleton.clusterKey) ?? null;
  const elsewhere = new Set([...context.above, ...(nestingOf(skeleton, context)?.chosen ?? [])]);
  const mixing = outside?.moves ? resolveMoves(outside.moves, elsewhere) : null;
  const explained = Boolean(mixing?.moved);
  const status =
    outside?.anchors.length && !explained
      ? 'contradicted'
      : outside && !explained
        ? 'unresolved_in_synth'
        : claim.status;
  return { claim, status, evidence: claim.evidence, outside, mixing };
}

/**
 * The runtime record of the taxa that move, each once (the nesting's first), with the anchors behind each sister group
 * for the audit.
 */
const movedRecords = (resolved, member) => {
  const seen = new Set();
  return resolved
    .flatMap((moves) => moves?.moved ?? [])
    .filter(({ taxon }) => !seen.has(taxon) && seen.add(taxon))
    .map(({ taxon, synthSister, synthMixed, sisterAnchors }) => ({
      taxon,
      ...(member(taxon) ? { member: member(taxon) } : {}),
      synthSister: [...synthSister],
      ...(synthMixed ? { synthMixed } : {}),
      sisterAnchors: [...sisterAnchors]
    }));
};

/**
 * R1: the split tree without the inner groupings the studies reject (`isRejected`). Each one's arms take its place
 * among the arms of the junction above, bottom-up, so a rejected grouping inside a rejected one goes too and their arms
 * end in the first junction that stays (the root is never dissolved). That junction keeps what it received in
 * `dissolved`, outermost first, with the children of each arm the grouping had.
 */
function withoutRejected(skeleton, context) {
  const arms = [];
  const dissolved = [];
  for (const arm of skeleton.arms) {
    if (arm.childId) {
      arms.push(arm);
      continue;
    }
    const kept = withoutRejected(arm, context);
    const { status, evidence } = innerVerdict(kept, context);
    if (!isRejected(status, evidence)) {
      arms.push(kept);
      continue;
    }
    arms.push(...kept.arms);
    const armChildren = arm.arms.map((inner) => (inner.childId ? [inner.childId] : [...inner.leafIds]));
    dissolved.push({ id: arm.id, arms: armChildren, status, evidence }, ...kept.dissolved);
  }
  // A junction that received arms claims no order among them: they follow the poster's local order (of their first
  // child, as the split tree orders its arms). The others keep theirs.
  if (dissolved.length) {
    const first = (arm) =>
      arm.childId
        ? context.childIndex.get(arm.childId)
        : Math.min(...arm.leafIds.map((id) => context.childIndex.get(id)));
    arms.sort((a, b) => first(a) - first(b));
  }
  return { ...skeleton, arms, dissolved };
}

function decorateJunction(skeleton, context) {
  const { parentNamed, analysis, rootStatus, rootEvidence, rootMixing, childIndex, isWithin } = context;
  const isRoot = skeleton.id === 'root';
  const arms = skeleton.arms.map((arm) => (arm.childId ? { childId: arm.childId } : decorateJunction(arm, context)));
  const byLocal = (a, b) => childIndex.get(a) - childIndex.get(b);
  const childArms = arms.filter((arm) => arm.childId).map((arm) => arm.childId);
  const integrityOf = (id) => (analysis.unplaced.includes(id) ? null : analysis.integrity.get(id));
  const nestedMembers = nestedArmsOf(skeleton, context);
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
  let outside = null;
  let claim = null;
  let mixing;
  if (isRoot) {
    status = rootStatus;
    evidence = rootEvidence;
    mixing = rootMixing;
  } else ({ status, evidence, outside, claim, mixing } = innerVerdict(skeleton, context));
  if (isRoot && parentNamed && status !== 'given') throw new Error(`Radice di ${context.parentId} con stato ${status}`);
  // F1: a child nested in a sibling is explained by the fewest poster taxa below the arms that move; with none, or a
  // tie no rule settles, the split itself is uncertain (`arms_mixed`). Taxa from outside mixed into the grouping may be
  // explained too (`mixing`), by the same taxa or others.
  const nesting = nestingOf(skeleton, context);
  if (nesting && !nesting.moved) reasonSet.add('arms_mixed');
  const leaves = arms.flatMap(leavesOfArm);
  const memberOf = (taxon) => leaves.find((id) => isWithin(taxon, id));
  const moved = movedRecords([nesting, mixing], memberOf);
  const reasons = REASON_ORDER.filter((reason) => reasonSet.has(reason));
  const junction = {
    id: skeleton.id,
    leafIds: [...skeleton.leafIds],
    arms,
    status,
    reasons,
    nestedMembers,
    unresolvedMembers,
    unplacedMembers,
    stroke: strokeOf(status, evidence, reasons),
    shape: shapeOf(arms.length)
  };
  if (moved.length) junction.moved = moved;
  // For the audit: every set of the smallest size that explains each conflict, the one blamed and the rule that
  // settled a tie (`chooseMoves`).
  const moves = [
    ['nesting', nesting],
    ['mixing', mixing]
  ].filter(([, resolved]) => resolved);
  if (moves.length) junction.moves = moves.map(([kind, resolved]) => ({ kind, ...movesRecord(resolved) }));
  if (outside) {
    if (outside.mixedWith.length && !mixing?.moved) junction.mixedWith = [...outside.mixedWith];
    junction.outsideParent = { mrca: outside.mrca, anchors: [...outside.anchors], loose: [...outside.loose] };
    junction.withinParent = { status: claim.status };
  }
  if (skeleton.dissolved?.length) {
    junction.dissolved = skeleton.dissolved.map((entry) => ({
      id: entry.id,
      arms: entry.arms.map((ids) => [...ids]),
      status: entry.status,
      evidence: entry.evidence
    }));
  }
  if (evidence) junction.evidence = evidence;
  return junction;
}

function walkJunctions(junction, visit, isRoot = true) {
  visit(junction, isRoot);
  for (const arm of junction.arms) if (!arm.childId) walkJunctions(arm, visit, false);
}

/**
 * The verdict of an anonymous clade, from the frontier test in its named context (`entry`), and with `mixing`, the
 * taxa that move and explain the outsiders in its MRCA, resolved (F1).
 */
function cladeVerdictOf(branchId, entry, claims, mixing) {
  const verdict = {
    cladeId: branchId,
    contextId: entry.contextId,
    contextUnits: [...entry.contextUnits],
    units: [...entry.units]
  };
  const { kind } = entry.verdict;
  // F1: taxa from outside the context were the clade's only problem, and a few taxa that move explain them: what the
  // context alone said decides, and those taxa's arms are dashed.
  const explained = Boolean(entry.withinContext && mixing?.moved);
  if (explained) {
    const claim = entry.claimId ? claims.get(entry.claimId) : null;
    verdict.status = claim ? claim.status : entry.withinContext;
    if (claim) verdict.evidence = claim.evidence;
  } else if (kind === 'cluster') {
    const claim = claims.get(entry.claimId);
    verdict.status = claim.status;
    verdict.evidence = claim.evidence;
  } else if (kind === 'contradicted') {
    verdict.status = 'contradicted';
    // M1: an alternative that taxa from outside the context break is not one in the wider tree (Santalales with
    // Caryophyllales, whose MRCA holds the superrosids): the audit keeps it, the runtime file does not report it.
    const record = (alternative) => ({
      units: [...alternative.units],
      status: claims.get(alternative.claimId).status,
      synthNodeIds: [...alternative.pathNodes]
    });
    const holding = entry.alternatives.filter((alternative) => !alternative.outside);
    const broken = entry.alternatives.filter((alternative) => alternative.outside);
    if (holding.length) verdict.synthAlternatives = holding.map(record);
    if (broken.length) {
      verdict.droppedAlternatives = broken.map((alternative) => ({
        ...record(alternative),
        mixedWith: [...alternative.outside.mixedWith],
        outsideContext: {
          mrca: alternative.outside.mrca,
          anchors: [...alternative.outside.anchors],
          loose: [...alternative.outside.loose]
        }
      }));
    }
  } else if (kind === 'untestable') {
    verdict.status = 'untestable';
    verdict.unplacedUnits = [...entry.verdict.unplacedUnits];
  } else verdict.status = 'unresolved_in_synth';
  if (entry.outside) {
    if (entry.outside.mixedWith.length && !explained) verdict.mixedWith = [...entry.outside.mixedWith];
    verdict.outsideContext = {
      mrca: entry.outside.mrca,
      anchors: [...entry.outside.anchors],
      loose: [...entry.outside.loose]
    };
  }
  if (mixing) verdict.moves = movesRecord(mixing);
  // What the context alone said, before the taxa outside it contradicted the clade.
  if (entry.withinContext) {
    const claim = entry.claimId ? claims.get(entry.claimId) : null;
    verdict.withinContext = claim
      ? { kind: entry.withinContext, status: claim.status, evidence: claim.evidence }
      : { kind: entry.withinContext };
  }
  return orderKeys(verdict, [
    'cladeId',
    'contextId',
    'contextUnits',
    'units',
    'status',
    'unplacedUnits',
    'synthAlternatives',
    'droppedAlternatives',
    'mixedWith',
    'outsideContext',
    'withinContext',
    'moves',
    'evidence'
  ]);
}

/**
 * Every parent's plan and every anonymous clade's verdict with all their detail: the source trees, witnesses and
 * synth nodes of each grouping, the anchors of each child. The audit keeps them whole; the runtime file slims them.
 * F1: top-down, so that a tie between taxa that move may prefer those that already move at a fork above (a junction of
 * an enclosing plan whose children hold the parent); an anonymous clade's verdict follows the nesting at its own root,
 * whose taxa the outsiders' explanation may prefer too.
 */
export function buildPlans(result) {
  const { tree, claims, cladeVerdicts } = result;
  const depthOf = (id) => {
    let depth = 0;
    for (let current = tree.parentOf.get(id); current != null; current = tree.parentOf.get(current)) depth++;
    return depth;
  };
  const multi = new Set(tree.multiChildParents);
  const order = sortedUnique([...tree.multiChildParents, ...tree.branchIds]).sort(
    (a, b) => depthOf(a) - depthOf(b) || compareCodeUnits(a, b)
  );
  // The taxa that move at each junction drawn so far, by the children below it.
  const movedAt = [];
  const movedAbove = (id) =>
    new Set(
      movedAt.filter(({ leafIds }) => leafIds.some((leafId) => tree.isWithin(id, leafId))).flatMap(({ taxa }) => taxa)
    );
  const clades = {};
  const parents = {};
  for (const id of order) {
    const node = tree.nodeById.get(id);
    const named = node.kind !== 'branch';
    const above = movedAbove(id);
    let context = null;
    let shaped = null;
    if (multi.has(id)) {
      const parent = result.parents.get(id);
      context = {
        parentId: id,
        parentNamed: named,
        analysis: parent.analysis,
        childIndex: new Map(parent.U.map((childId, index) => [childId, index])),
        claimFor: (key) => claims.get(`children|${id}|${key}`),
        outsideFor: (key) => parent.outside.get(key),
        explainNesting: result.explainNesting,
        isWithin: tree.isWithin,
        above,
        nestings: new Map()
      };
      shaped = withoutRejected(parent.skeleton, context);
    }
    if (!named) {
      const entry = cladeVerdicts.get(id);
      const rootNesting = shaped ? nestingOf(shaped, context) : null;
      const elsewhere = new Set([...above, ...(rootNesting?.chosen ?? [])]);
      const mixing = entry.outside?.moves ? resolveMoves(entry.outside.moves, elsewhere) : null;
      clades[id] = cladeVerdictOf(id, entry, claims, mixing);
      if (context) context.rootMixing = mixing;
    }
    if (!shaped) continue;
    const parent = result.parents.get(id);
    context.rootStatus = named ? 'given' : clades[id].status;
    context.rootEvidence = named ? undefined : clades[id].evidence;
    const root = decorateJunction(shaped, context);
    walkJunctions(root, (junction) => {
      if (junction.moved) movedAt.push({ leafIds: junction.leafIds, taxa: junction.moved.map(({ taxon }) => taxon) });
    });
    const children = {};
    for (const childId of parent.U) children[childId] = childRecord(result, parent, childId);
    parents[id] = {
      parentId: id,
      parentName: node.canonicalName ?? null,
      parentKind: node.kind,
      childIds: [...parent.U],
      overridePlacementIds: parent.U.map((childId) => tree.placementOfChild.get(childId))
        .filter((placement) => placement?.status === 'local_override')
        .map((placement) => placement.id)
        .sort(compareCodeUnits),
      children,
      root
    };
  }
  // In the order the files have always had: the clades as the seed lists them, the parents by id.
  return {
    parents: Object.fromEntries(tree.multiChildParents.map((id) => [id, parents[id]])),
    clades: Object.fromEntries(tree.branchIds.map((id) => [id, clades[id]]))
  };
}

/**
 * The runtime evidence of a grouping: distinct studies, the children no supporting study samples and, when there is
 * one, the studies with results both ways.
 */
const slimEvidence = (evidence) => ({
  supportingStudies: [...evidence.supportingStudies],
  contestingStudies: [...evidence.contestingStudies],
  unsampledUnits: [...evidence.unsampledUnits],
  ...(evidence.mixedStudies?.length ? { mixedStudies: [...evidence.mixedStudies] } : {})
});

/**
 * The clade that every study against a grouping draws instead, when they share one: a witness (its poster taxa, as the
 * witness lists them) in a tree of each contesting study, which holds some of the grouping's `members` and leaves out
 * others; the studies with results both ways count on neither side. Null when they draw different ones, or several
 * alike, or none the poster can name (without the second tier a witness lists nothing): then they agree on no
 * alternative.
 */
function sharedAlternative(evidence, members) {
  const contesting = new Set(evidence.contestingStudies);
  const separates = (inside) =>
    inside.length >= 2 && members.some((id) => inside.includes(id)) && members.some((id) => !inside.includes(id));
  const byStudy = new Map();
  for (const { tree, inside = [] } of evidence.contestingTrees ?? []) {
    const study = tree.split('@')[0];
    if (!contesting.has(study) || !separates(inside)) continue;
    const witnesses = byStudy.get(study) ?? new Map();
    witnesses.set([...inside].sort(compareCodeUnits).join('|'), inside);
    byStudy.set(study, witnesses);
  }
  if (!contesting.size || byStudy.size !== contesting.size) return null;
  const [first, ...rest] = [...byStudy.values()];
  const shared = [...first.keys()].filter((key) => rest.every((witnesses) => witnesses.has(key)));
  return shared.length === 1 ? first.get(shared[0]) : null;
}

/** The runtime record of a rejected grouping: its arms, its distinct studies and what those against it draw instead. */
const slimDissolved = (entry) => {
  const alternative = sharedAlternative(entry.evidence, entry.arms.flat());
  return {
    id: entry.id,
    arms: entry.arms.map((ids) => [...ids]),
    supportingStudies: [...entry.evidence.supportingStudies],
    contestingStudies: [...entry.evidence.contestingStudies],
    ...(entry.evidence.mixedStudies?.length ? { mixedStudies: [...entry.evidence.mixedStudies] } : {}),
    ...(alternative ? { alternative: [...alternative] } : {})
  };
};

export function slimJunction(junction) {
  const out = {
    id: junction.id,
    arms: junction.arms.map((arm) => (arm.childId ? { childId: arm.childId } : slimJunction(arm))),
    status: junction.status,
    stroke: junction.stroke,
    shape: junction.shape,
    reasons: [...junction.reasons],
    nestedMembers: [...junction.nestedMembers],
    unresolvedMembers: [...junction.unresolvedMembers],
    unplacedMembers: [...junction.unplacedMembers]
  };
  if (junction.moved) {
    out.moved = junction.moved.map(({ taxon, member, synthSister, synthMixed }) => ({
      taxon,
      ...(member ? { member } : {}),
      synthSister: [...synthSister],
      ...(synthMixed ? { synthMixed } : {})
    }));
  }
  if (junction.mixedWith) out.mixedWith = [...junction.mixedWith];
  if (junction.dissolved) out.dissolved = junction.dissolved.map(slimDissolved);
  if (junction.evidence) out.evidence = slimEvidence(junction.evidence);
  return out;
}

export const slimParent = (record) => ({
  parentId: record.parentId,
  parentName: record.parentName,
  parentKind: record.parentKind,
  childIds: [...record.childIds],
  overridePlacementIds: [...record.overridePlacementIds],
  root: slimJunction(record.root),
  children: Object.fromEntries(
    Object.entries(record.children).map(([childId, child]) => [childId, { integrity: child.integrity }])
  )
});

export function slimClade(verdict) {
  const out = { status: verdict.status };
  if (verdict.synthAlternatives) {
    out.synthAlternatives = verdict.synthAlternatives.map((alternative) => ({
      units: [...alternative.units],
      status: alternative.status
    }));
  }
  if (verdict.mixedWith) out.mixedWith = [...verdict.mixedWith];
  if (verdict.unplacedUnits) out.unplacedUnits = [...verdict.unplacedUnits];
  return out;
}

/**
 * F1: every poster taxon that moves (`moved` of each plan's junctions), with where the synth puts it. The fork keeps
 * the stroke of its evidence: the taxon's incoming arm is dashed instead. By taxon id, sorted; each list in plan order.
 */
export function uncertainPlacementsOf(parents) {
  const byTaxon = new Map();
  for (const parentId of Object.keys(parents).sort(compareCodeUnits)) {
    walkJunctions(parents[parentId].root, (junction) => {
      for (const { taxon, member, synthSister, synthMixed } of junction.moved ?? []) {
        const list = byTaxon.get(taxon) ?? [];
        list.push({
          parentId,
          junctionRef: junction.id,
          ...(member ? { member } : {}),
          synthSister: [...synthSister],
          ...(synthMixed ? { synthMixed } : {})
        });
        byTaxon.set(taxon, list);
      }
    });
  }
  return Object.fromEntries([...byTaxon.keys()].sort(compareCodeUnits).map((id) => [id, byTaxon.get(id)]));
}

/** Coverage records by parent id (every local parent with at least one child), sorted by id. */
const coverageRecords = (result) =>
  Object.fromEntries(
    [...result.coverage.byParent.keys()]
      .sort(compareCodeUnits)
      .map((id) => [id, result.coverage.byParent.get(id).record])
  );

// ---------- runtime ----------

/** Builds `src/data/branch-support.json` (schemaVersion 2) from a pipeline result. */
export function buildRuntime(result, { recordedOn, recordingSha256 }) {
  const { seed, review, pin, policy } = result;
  const plans = buildPlans(result);
  const parents = Object.fromEntries(Object.entries(plans.parents).map(([id, record]) => [id, slimParent(record)]));
  const clades = Object.fromEntries(Object.entries(plans.clades).map(([id, verdict]) => [id, slimClade(verdict)]));
  const coverage = coverageRecords(result);

  // Studies cited by the runtime file only (every clade's evidence is also its root's), the rejected groupings' too.
  const cited = new Set();
  for (const record of Object.values(parents)) {
    walkJunctions(record.root, (junction) => {
      for (const study of junctionStudies(junction)) cited.add(study);
    });
  }
  const studies = {};
  for (const studyId of [...cited].sort(compareCodeUnits)) {
    const ref = result.studies.get(studyId);
    studies[studyId] = {
      shortLabel: ref?.shortLabel ?? studyId,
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
    policy: { id: policy.id, sha256: policy.sha256 },
    input: {
      seedDatasetVersion: seed.datasetVersion,
      seedTopologySha256: result.seedTopologySha256,
      scientificReviewVersion: review.reviewVersion
    },
    provider: {
      synthId: pin.synthId,
      taxonomyVersion: pin.taxonomyVersion,
      recordedOn,
      recordingSha256
    },
    counts: countsOf(parents, clades, coverage),
    parents,
    uncertainPlacements: uncertainPlacementsOf(parents),
    coverage,
    clades,
    studies
  };
  file.contentSha256 = contentHashOf(file);
  return file;
}

/** Every study a junction's evidence cites: supporting, contesting and mixed. */
const studiesOf = (evidence) => [
  ...(evidence?.supportingStudies ?? []),
  ...(evidence?.contestingStudies ?? []),
  ...(evidence?.mixedStudies ?? [])
];
/** Every study a runtime junction cites: its own evidence's and that of the groupings it dissolved. */
const junctionStudies = (junction) => [
  ...studiesOf(junction.evidence),
  ...(junction.dissolved ?? []).flatMap((entry) => studiesOf(entry))
];

function orderKeys(object, keys) {
  const out = {};
  for (const key of keys) if (object[key] !== undefined) out[key] = object[key];
  return out;
}

export function countsOf(parents, clades, coverage = {}) {
  const junctions = { total: 0, solid: 0, dashed: 0, rakes: 0, dissolved: 0 };
  const inner = {};
  const children = Object.fromEntries(INTEGRITIES.map((kind) => [kind, 0]));
  for (const record of Object.values(parents)) {
    walkJunctions(record.root, (junction, isRoot) => {
      junctions.total++;
      junctions[junction.stroke]++;
      if (junction.shape === 'rake') junctions.rakes++;
      junctions.dissolved += junction.dissolved?.length ?? 0;
      if (!isRoot) inner[junction.status] = (inner[junction.status] ?? 0) + 1;
    });
    for (const child of Object.values(record.children)) children[child.integrity]++;
  }
  const cladeStatuses = {};
  for (const verdict of Object.values(clades)) cladeStatuses[verdict.status] = (cladeStatuses[verdict.status] ?? 0) + 1;
  const coverageStatuses = Object.fromEntries(COVERAGE_STATUSES.map((status) => [status, 0]));
  for (const entry of Object.values(coverage)) coverageStatuses[entry.status]++;
  return {
    parents: Object.keys(parents).length,
    clades: Object.keys(clades).length,
    junctions,
    innerJunctionStatuses: sortObject(inner),
    cladeStatuses: sortObject(cladeStatuses),
    children,
    coverage: coverageStatuses
  };
}

// ---------- audit ----------

/** Coverage evidence of one parent: its OTT taxon, the units, the children's positions and the largest missing. */
function coverageEvidence(entry) {
  const { record, detail } = entry;
  const evidence = {};
  if (detail.ottId != null) evidence.ott = { ottId: detail.ottId, name: detail.ottName, via: detail.via };
  if (detail.lca !== undefined) evidence.lca = detail.lca;
  if (detail.holds) evidence.holds = detail.holds;
  if (detail.expanded) evidence.expanded = detail.expanded;
  if (detail.excluded) evidence.excludedUnits = detail.excluded;
  if (detail.missing !== undefined) evidence.missing = detail.missing;
  if (detail.unverifiedMissing !== undefined) evidence.unverifiedMissing = detail.unverifiedMissing;
  if (detail.missingExamples) evidence.largestMissing = detail.missingExamples;
  if (detail.shownElsewhere) evidence.shownElsewhere = detail.shownElsewhere;
  if (detail.sunkIntoCounted) evidence.sunkIntoCounted = detail.sunkIntoCounted;
  if (detail.children) evidence.children = detail.children;
  return { ...record, evidence };
}

export function buildAudit(result, runtime, { requests }) {
  const { tree, mappings, synthByOtt, flagsByOtt, anchorResults, cores, unitCache, claims } = result;
  const plans = buildPlans(result);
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
    const plan = plans.parents[parentId];
    parents[parentId] = {
      restrictedNewick: analysis.restricted?.newick() ?? null,
      clusters: [...analysis.clusters.values()].map((cluster) => ({
        units: cluster.units,
        pathNodes: cluster.pathNodes
      })),
      units: Object.fromEntries(U.map((id) => [id, describeUnit(analysis, id)])),
      children: plan.children,
      root: plan.root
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
  const coverage = Object.fromEntries(
    [...result.coverage.byParent.keys()]
      .sort(compareCodeUnits)
      .map((id) => [id, coverageEvidence(result.coverage.byParent.get(id))])
  );
  return {
    schemaVersion: SCHEMA_VERSION,
    kind: AUDIT_KIND,
    generator: GENERATOR,
    algorithmVersion: ALGORITHM_VERSION,
    policy: { id: result.policy.id, tier2: result.policy.tier2, sha256: result.policy.sha256 },
    provider: {
      name: 'Open Tree of Life',
      api: API_BASE,
      synthId: result.pin.synthId,
      taxonomyVersion: result.pin.taxonomyVersion,
      synthCreatedAt: result.pin.synthCreatedAt,
      releaseUrl: releaseUrl(result.pin.synthId),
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
    clades: plans.clades,
    frontier,
    claims: claimRows,
    sourceTrees,
    coverage,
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

/**
 * Text of a runtime file: the header fields indented as usual, then one line per parent, uncertain placement, coverage
 * record, clade and study, so the file stays small (the app reads it whole) and a change diffs record by record.
 */
export function serializeRuntime(file) {
  const oneLinePerKey = new Set(['parents', 'uncertainPlacements', 'coverage', 'clades', 'studies']);
  const fields = Object.entries(file).map(([key, value]) => {
    if (oneLinePerKey.has(key) && Object.keys(value).length) {
      const lines = Object.entries(value).map(([id, item]) => `    ${JSON.stringify(id)}: ${JSON.stringify(item)}`);
      return `  ${JSON.stringify(key)}: {\n${lines.join(',\n')}\n  }`;
    }
    return `  ${JSON.stringify(key)}: ${JSON.stringify(value, null, 2).replace(/\n/g, '\n  ')}`;
  });
  return `{\n${fields.join(',\n')}\n}\n`;
}

// ---------- validation ----------

const idList = z.array(z.string().min(1));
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
      arms: z.array(z.union([z.object({ childId: z.string().min(1) }).strict(), junctionSchema])).min(2),
      status: junctionStatus,
      stroke: z.enum(['solid', 'dashed']),
      shape: z.enum(['fork', 'rake']),
      reasons: z.array(z.enum(REASON_ORDER)),
      nestedMembers: idList,
      unresolvedMembers: idList,
      unplacedMembers: idList,
      moved: z
        .array(
          z
            .object({
              taxon: z.string().min(1),
              member: z.string().min(1).optional(),
              synthSister: idList.min(1),
              synthMixed: z.literal(true).optional()
            })
            .strict()
        )
        .min(1)
        .optional(),
      mixedWith: idList.min(1).optional(),
      dissolved: z
        .array(
          z
            .object({
              id: z.string().regex(/^j[0-9a-f]{8}$/),
              arms: z.array(idList.min(1)).min(2),
              supportingStudies: idList,
              contestingStudies: idList,
              mixedStudies: idList.min(1).optional(),
              alternative: idList.min(2).optional()
            })
            .strict()
        )
        .min(1)
        .optional(),
      evidence: z
        .object({
          supportingStudies: idList,
          contestingStudies: idList,
          unsampledUnits: idList,
          mixedStudies: idList.min(1).optional()
        })
        .strict()
        .optional()
    })
    .strict()
);
const uncertainPlacementSchema = z
  .object({
    parentId: z.string().min(1),
    junctionRef: z.string().regex(/^(root|j[0-9a-f]{8})$/),
    member: z.string().min(1).optional(),
    synthSister: idList.min(1),
    synthMixed: z.literal(true).optional()
  })
  .strict();
const count = z.number().int().nonnegative();
const coverageSchema = z
  .object({
    status: z.enum(COVERAGE_STATUSES),
    reason: z.enum(COVERAGE_REASONS).optional(),
    represented: count.optional(),
    total: z.number().int().positive().optional(),
    childRank: z.string().min(1).optional(),
    ranks: z.record(z.number().int().positive()).optional(),
    missingExamples: z.array(z.string().min(1)).min(1).max(MISSING_EXAMPLES).optional(),
    outsideChildIds: idList.min(1).optional(),
    excludedChildIds: idList.min(1).optional(),
    unmatchedChildIds: idList.min(1).optional(),
    outsideIn: z.record(z.string().min(1)).optional(),
    countsReliable: z.literal(false).optional(),
    representedElsewhere: z.literal(true).optional(),
    mergedChildIds: z.record(idList.min(2)).optional()
  })
  .strict();
export const runtimeSchema = z
  .object({
    schemaVersion: z.literal(2),
    kind: z.literal('phylla-branch-support'),
    generator: z.literal('scripts/review-branch-support.mjs'),
    algorithmVersion: z.literal(ALGORITHM_VERSION),
    policy: z.object({ id: z.literal(POLICY.id), sha256: z.string().length(64) }).strict(),
    input: z
      .object({
        seedDatasetVersion: z.string(),
        seedTopologySha256: z.string().length(64),
        scientificReviewVersion: z.string()
      })
      .strict(),
    provider: z
      .object({
        synthId: z.string(),
        taxonomyVersion: z.string(),
        recordedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        recordingSha256: z.string().length(64)
      })
      .strict(),
    counts: z
      .object({
        parents: count,
        clades: count,
        junctions: z.object({ total: count, solid: count, dashed: count, rakes: count, dissolved: count }).strict(),
        innerJunctionStatuses: z.record(junctionStatus, count),
        cladeStatuses: z.record(junctionStatus, count),
        children: z
          .object({ coherent: count, entangled_nested: count, entangled_unresolved: count, unplaced: count })
          .strict(),
        coverage: z.object({ complete: count, partial: count, not_applicable: count, unknown: count }).strict()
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
          root: junctionSchema,
          children: z.record(
            z
              .object({ integrity: z.enum(['coherent', 'entangled_nested', 'entangled_unresolved', 'unplaced']) })
              .strict()
          )
        })
        .strict()
    ),
    uncertainPlacements: z.record(z.array(uncertainPlacementSchema).min(1)),
    coverage: z.record(coverageSchema),
    clades: z.record(
      z
        .object({
          status: junctionStatus.exclude(['given']),
          synthAlternatives: z
            .array(z.object({ units: idList.min(2), status: junctionStatus }).strict())
            .min(1)
            .optional(),
          mixedWith: idList.min(1).optional(),
          unplacedUnits: idList.min(1).optional()
        })
        .strict()
    ),
    studies: z.record(
      z
        .object({
          shortLabel: z.string().min(1),
          year: z.number().int().nullable(),
          doi: z.string().nullable(),
          url: z.string().url()
        })
        .strict()
    ),
    contentSha256: z.string().length(64)
  })
  .strict();

const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const sortedIds = (ids) => [...ids].sort(compareCodeUnits);
/** The children below a runtime junction. */
const leavesOf = (junction) => junction.arms.flatMap((arm) => (arm.childId ? [arm.childId] : leavesOf(arm)));

/**
 * Validates a runtime file: zod schema plus the numbered self-consistency checks below, against the local tree it
 * was built from. Returns a list of problems (empty when valid).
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
  // 1. one plan per multi-child parent, one verdict per anonymous clade, one coverage per parent with children.
  if (!same(sortedIds(Object.keys(file.parents)), sortedIds(tree.multiChildParents))) {
    problems.push('parents non coincide con i genitori con almeno due figli attivi');
  }
  if (!same(sortedIds(Object.keys(file.clades)), [...tree.branchIds])) {
    problems.push('clades non coincide con i nodi anonimi');
  }
  const withChildren = sortedIds([...tree.nodeById.keys()].filter((id) => tree.children(id).length));
  if (!same(sortedIds(Object.keys(file.coverage)), withChildren)) {
    problems.push('coverage non coincide con i genitori con almeno un figlio attivo');
  }
  const cited = new Set();
  for (const [parentId, record] of Object.entries(file.parents)) {
    const node = tree.nodeById.get(parentId);
    if (!node) {
      problems.push(`${parentId}: genitore sconosciuto`);
      continue;
    }
    if (!same(record.childIds, tree.children(parentId)))
      problems.push(`${parentId}: childIds diversi dai figli attivi`);
    if (!same(sortedIds(Object.keys(record.children)), sortedIds(record.childIds))) {
      problems.push(`${parentId}: children non coincide con childIds`);
    }
    if (record.parentKind !== node.kind || record.parentName !== (node.canonicalName ?? null)) {
      problems.push(`${parentId}: parentKind o parentName diversi dal seed`);
    }
    // 2. every child is an arm exactly once; a junction's id is the hash of its children.
    const seen = new Set();
    const unplaced = record.childIds.filter((id) => record.children[id].integrity === 'unplaced');
    const rootChildArms = new Set(record.root.arms.filter((arm) => arm.childId).map((arm) => arm.childId));
    for (const id of unplaced)
      if (!rootChildArms.has(id)) problems.push(`${parentId}: ${id} non collocato ma non è un braccio della radice`);
    const visit = (junction, isRoot) => {
      const leaves = [];
      for (const arm of junction.arms) {
        if (arm.childId) {
          if (seen.has(arm.childId)) problems.push(`${parentId}: ${arm.childId} compare in più bracci`);
          if (!record.children[arm.childId]) problems.push(`${parentId}: ${arm.childId} non è un figlio`);
          seen.add(arm.childId);
          leaves.push(arm.childId);
        } else leaves.push(...visit(arm, false));
      }
      const where = `${parentId}/${junction.id}`;
      if (isRoot ? junction.id !== 'root' : junction.id !== junctionId(leaves)) problems.push(`${where}: id errato`);
      // 3. evidence and given
      if (!isRoot && !junction.evidence) problems.push(`${where}: snodo interno senza evidence`);
      if (junction.status === 'given' && (!isRoot || node.kind === 'branch')) {
        problems.push(`${where}: 'given' fuori dalla radice di un genitore nominato`);
      }
      if (isRoot && node.kind !== 'branch' && (junction.status !== 'given' || junction.evidence))
        problems.push(`${parentId}: radice nominata non 'given' o con evidence`);
      if (isRoot && node.kind === 'branch' && junction.status !== file.clades[parentId]?.status) {
        problems.push(`${parentId}: stato della radice diverso dal verdetto del clade`);
      }
      // 4. shape and stroke, and the marks of the child arms
      if (junction.shape !== shapeOf(junction.arms.length)) problems.push(`${where}: forma errata`);
      const childArms = junction.arms.filter((arm) => arm.childId).map((arm) => arm.childId);
      const marked = (kind) => childArms.filter((id) => record.children[id]?.integrity === kind);
      if (!same(sortedIds(junction.nestedMembers), sortedIds(marked('entangled_nested'))))
        problems.push(`${where}: nestedMembers diversi dai figli annidati`);
      if (!same(sortedIds(junction.unresolvedMembers), sortedIds(marked('entangled_unresolved'))))
        problems.push(`${where}: unresolvedMembers diversi dai figli irrisolti`);
      if (junction.stroke !== strokeOf(junction.status, junction.evidence, junction.reasons))
        problems.push(`${where}: tratto errato`);
      // R1: no grouping the studies reject is drawn; the junction that received one's arms names it and claims no
      // order among them (a rake: the absorbed grouping had two arms or more, in place of one).
      if (!isRoot && isRejected(junction.status, junction.evidence))
        problems.push(`${where}: raggruppamento respinto dagli studi non dissolto`);
      const own = new Set(leavesOf(junction));
      const absorbed = new Set();
      for (const entry of junction.dissolved ?? []) {
        const ids = entry.arms.flat();
        if (!isRejected('contested', entry)) problems.push(`${where}: ${entry.id} dissolto senza essere respinto`);
        if (entry.id !== junctionId(ids)) problems.push(`${where}: id dissolto ${entry.id} errato`);
        if (ids.some((id) => !own.has(id)) || new Set(ids).size !== ids.length)
          problems.push(`${where}: ${entry.id} dissolto con figli che non sono dello snodo`);
        const local = (list) => [...list].sort((a, b) => record.childIds.indexOf(a) - record.childIds.indexOf(b));
        if (entry.arms.some((arm) => !same(arm, local(arm))))
          problems.push(`${where}: ${entry.id} dissolto con un braccio non in ordine locale`);
        if (absorbed.has(entry.id)) problems.push(`${where}: ${entry.id} dissolto due volte`);
        absorbed.add(entry.id);
        if (entry.supportingStudies.some((study) => entry.contestingStudies.includes(study)))
          problems.push(`${where}: ${entry.id} dissolto con uno studio a favore e contro`);
        if (
          (entry.mixedStudies ?? []).some((study) =>
            [...entry.supportingStudies, ...entry.contestingStudies].includes(study)
          )
        )
          problems.push(`${where}: ${entry.id} dissolto con uno studio misto fra quelli a favore o contro`);
        // What those against it draw instead holds some of its children and leaves out others.
        const alternative = entry.alternative ?? [];
        if (alternative.some((id) => !tree.nodeById.has(id)))
          problems.push(`${where}: ${entry.id} con un’alternativa che nomina taxa sconosciuti`);
        if (
          entry.alternative &&
          (!ids.some((id) => alternative.includes(id)) || ids.every((id) => alternative.includes(id)))
        )
          problems.push(`${where}: ${entry.id} con un’alternativa che non ne separa i figli`);
      }
      if (junction.dissolved && junction.shape !== 'rake')
        problems.push(`${where}: assorbe raggruppamenti ma non è un pettine`);
      // F1: a nested child is explained by taxa that move below the arms, or the split is uncertain (`arms_mixed`);
      // a taxon that moves lies in the child it names, or outside the parent when it names none. Taxa below the arms
      // may also move for the taxa from outside mixed into the grouping, beside `arms_mixed`: only the audit tells the
      // nesting's moves apart (`moves[].kind`, see validateAudit), so here a nesting needs one or the other.
      const mixedArms = junction.reasons.includes('arms_mixed');
      if (mixedArms && !junction.nestedMembers.length) problems.push(`${where}: arms_mixed senza figli annidati`);
      const movedBelow = (junction.moved ?? []).filter((entry) => entry.member);
      if (junction.nestedMembers.length && !mixedArms && !movedBelow.length)
        problems.push(`${where}: figli annidati senza taxa che si spostano né arms_mixed`);
      for (const entry of junction.moved ?? []) {
        if (!tree.nodeById.has(entry.taxon)) problems.push(`${where}: ${entry.taxon} si sposta ma è sconosciuto`);
        else if (entry.member ? !own.has(entry.member) || !tree.isWithin(entry.taxon, entry.member) : false)
          problems.push(`${where}: ${entry.taxon} non sta in ${entry.member}, figlio dello snodo`);
        else if (!entry.member && (tree.isWithin(entry.taxon, parentId) || tree.isWithin(parentId, entry.taxon)))
          problems.push(`${where}: ${entry.taxon} si sposta da fuori ma sta nel genitore`);
        if (entry.synthSister.some((id) => id === entry.taxon || !tree.nodeById.has(id)))
          problems.push(`${where}: synthSister di ${entry.taxon} errato`);
      }
      // Taxa from outside the parent: an inner junction is contradicted exactly when it has them (its children always
      // form a cluster of the synth among themselves); the root of an anonymous clade has them in `clades`.
      if (isRoot ? junction.mixedWith : (junction.status === 'contradicted') !== Boolean(junction.mixedWith))
        problems.push(`${where}: mixedWith e stato contradicted non coincidono`);
      if (
        (junction.mixedWith ?? []).some(
          (id) => !tree.nodeById.has(id) || tree.isWithin(id, parentId) || tree.isWithin(parentId, id)
        )
      )
        problems.push(`${where}: mixedWith nomina taxa del genitore o sconosciuti`);
      const evidence = junction.evidence;
      const mixed = evidence?.mixedStudies ?? [];
      if (
        mixed.some((study) => evidence.supportingStudies.includes(study) || evidence.contestingStudies.includes(study))
      )
        problems.push(`${where}: uno studio misto resta fra quelli a favore o contro`);
      if (evidence?.supportingStudies.some((study) => evidence.contestingStudies.includes(study)))
        problems.push(`${where}: uno studio sta sia a favore sia contro`);
      if (isRoot ? !same(sortedIds(junction.unplacedMembers), sortedIds(unplaced)) : junction.unplacedMembers.length)
        problems.push(`${where}: unplacedMembers errati`);
      for (const study of junctionStudies(junction)) {
        cited.add(study);
        if (!file.studies[study]) problems.push(`${where}: lo studio ${study} manca da studies`);
      }
      return leaves;
    };
    visit(record.root, true);
    if (!same(sortedIds(seen), sortedIds(record.childIds))) problems.push(`${parentId}: i bracci non coprono childIds`);
  }
  // F1: the uncertain placements are the plans' taxa that move.
  if (!same(file.uncertainPlacements, uncertainPlacementsOf(file.parents)))
    problems.push('uncertainPlacements non coincide con i taxa che si spostano nei piani');
  // 5. every study key is cited
  for (const studyId of Object.keys(file.studies))
    if (!cited.has(studyId)) problems.push(`studies: ${studyId} non è citato`);
  // 6. clade verdicts: alternatives or taxa from outside the context only when contradicted, unplaced units only when
  // untestable; the taxa from outside lie outside the clade's context. A contradicted clade may have neither, when
  // every alternative was dropped as no clade of the wider tree (M1): the audit says which (validateAudit).
  for (const [cladeId, verdict] of Object.entries(file.clades)) {
    if (verdict.status !== 'contradicted' && (verdict.synthAlternatives || verdict.mixedWith))
      problems.push(`${cladeId}: synthAlternatives o mixedWith senza lo stato contradicted`);
    const context = tree.ctx(cladeId);
    if (
      (verdict.mixedWith ?? []).some(
        (id) => !tree.nodeById.has(id) || tree.isWithin(id, context) || tree.isWithin(context, id)
      )
    )
      problems.push(`${cladeId}: mixedWith nomina taxa del contesto o sconosciuti`);
    if ((verdict.status === 'untestable') !== Boolean(verdict.unplacedUnits))
      problems.push(`${cladeId}: unplacedUnits e stato untestable non coincidono`);
  }
  // 7. coverage
  for (const [parentId, entry] of Object.entries(file.coverage))
    problems.push(...coverageProblems(parentId, entry, tree));
  if (!same(countsOf(file.parents, file.clades, file.coverage), file.counts)) {
    problems.push('counts non corrisponde al contenuto');
  }
  return problems;
}

/** The coverage invariants of one parent's record. */
export function coverageProblems(parentId, entry, tree) {
  const problems = [];
  const node = tree.nodeById.get(parentId);
  const where = `coverage ${parentId}`;
  if (!node) return [`${where}: genitore sconosciuto`];
  const measured = entry.represented != null || entry.total != null;
  const lists = ['outsideChildIds', 'excludedChildIds', 'unmatchedChildIds'].flatMap((key) => entry[key] ?? []);
  const expectReason = { not_applicable: true, unknown: true };
  if (node.kind === 'branch') {
    // An anonymous clade is by construction the union of its local children.
    if (entry.status !== 'complete' || entry.reason !== 'local_clade' || measured || lists.length)
      problems.push(`${where}: un clade anonimo è 'complete' per 'local_clade', senza numeri`);
    return problems;
  }
  if (entry.reason === 'local_clade') problems.push(`${where}: 'local_clade' su un nodo nominato`);
  if (expectReason[entry.status] && !entry.reason) problems.push(`${where}: stato ${entry.status} senza reason`);
  if (entry.status === 'not_applicable' && (entry.reason !== 'infraspecific_children' || measured))
    problems.push(`${where}: not_applicable è solo per figli infraspecifici, senza numeri`);
  const needsNumbers =
    entry.status === 'complete' ||
    entry.status === 'partial' ||
    (entry.status === 'unknown' && MEASURED_UNKNOWN.has(entry.reason));
  if (needsNumbers !== (entry.represented != null && entry.total != null && entry.childRank != null))
    problems.push(`${where}: represented, total e childRank vanno insieme e solo sugli stati misurati`);
  if (measured) {
    const { represented, total } = entry;
    if (!(represented <= total)) problems.push(`${where}: represented > total`);
    if ((entry.status === 'complete') !== (represented === total))
      problems.push(`${where}: complete se e solo se represented = total`);
    const unmatched = entry.unmatchedChildIds?.length ?? 0;
    const couldComplete = represented + unmatched >= total;
    if ((entry.status === 'partial' || entry.reason === 'unverified_species') && couldComplete)
      problems.push(`${where}: ${entry.reason ?? entry.status} richiede represented + figli non abbinati < total`);
    if (entry.reason === 'unmatched_children' && !(represented < total && couldComplete))
      problems.push(`${where}: unmatched_children richiede che i figli non abbinati possano completare il conto`);
    // F2: of mixed ranks, only the units of the principal rank are examples, so there may be fewer.
    const missing = total - represented;
    const examples = entry.missingExamples?.length ?? 0;
    const most = Math.min(MISSING_EXAMPLES, missing);
    if (entry.ranks ? examples > most : examples !== most)
      problems.push(
        `${where}: missingExamples devono essere ${entry.ranks ? 'al più ' : ''}min(${MISSING_EXAMPLES}, total − represented)`
      );
    const ranks = entry.ranks ?? { [entry.childRank]: total };
    const counts = Object.values(ranks);
    if (counts.reduce((sum, n) => sum + n, 0) !== total) problems.push(`${where}: ranks non somma a total`);
    if (entry.ranks && Object.keys(entry.ranks).length < 2) problems.push(`${where}: ranks solo se misti`);
    if (ranks[entry.childRank] !== Math.max(...counts)) problems.push(`${where}: childRank non è il rango prevalente`);
  } else if (entry.missingExamples || entry.ranks) problems.push(`${where}: esempi o ranghi senza numeri`);
  // G5: species counts carry synonyms and hybrids; G6: nothing counted because OTT files the children elsewhere.
  const speciesRatio = measured && entry.represented < entry.total && SPECIES_LEVEL_RANKS.has(entry.childRank);
  if (speciesRatio !== (entry.countsReliable === false))
    problems.push(`${where}: countsReliable è false se e solo se mancano unità di rango specie`);
  const elsewhere = measured && entry.represented === 0 && Boolean(entry.outsideChildIds?.length);
  if (elsewhere !== (entry.representedElsewhere === true))
    problems.push(`${where}: representedElsewhere se e solo se nulla è rappresentato e un figlio è altrove`);
  if (!same(sortedIds(Object.keys(entry.outsideIn ?? {})), sortedIds(entry.outsideChildIds ?? [])))
    problems.push(`${where}: outsideIn non coincide con outsideChildIds`);
  const children = new Set(tree.children(parentId));
  if (lists.some((id) => !children.has(id))) problems.push(`${where}: figli elencati che non sono figli del genitore`);
  if (new Set(lists).size !== lists.length) problems.push(`${where}: un figlio in più elenchi`);
  // A unit lumps children it counts: each child counts once, and never one left out of the count.
  const merged = Object.values(entry.mergedChildIds ?? {}).flat();
  if (Object.values(entry.mergedChildIds ?? {}).some((ids) => ids.length < 2))
    problems.push(`${where}: mergedChildIds con un'unità che riunisce meno di due figli`);
  if (merged.length && !(measured && entry.represented > 0)) problems.push(`${where}: mergedChildIds senza un conto`);
  if (merged.some((id) => !children.has(id) || lists.includes(id)))
    problems.push(`${where}: mergedChildIds con figli non contati o che non sono figli del genitore`);
  if (new Set(merged).size !== merged.length) problems.push(`${where}: un figlio in più unità di mergedChildIds`);
  if (lists.length && !measured) problems.push(`${where}: elenchi di figli senza numeri`);
  return problems;
}

/**
 * The audit against the runtime file it describes: the runtime plans, verdicts and coverage are the audit's, slimmed;
 * the root of an anonymous clade carries the clade's own evidence, and every stroke follows the full evidence.
 */
export function validateAudit(audit, runtime) {
  const problems = [];
  if (audit.runtimeContentSha256 !== runtime.contentSha256) problems.push('audit: runtimeContentSha256 diverso');
  for (const [parentId, record] of Object.entries(runtime.parents)) {
    const full = audit.parents?.[parentId];
    if (!full?.root) {
      problems.push(`audit: piano assente per ${parentId}`);
      continue;
    }
    const slim = slimParent({ ...record, children: full.children, root: full.root });
    if (!same(slim, record)) problems.push(`audit: il piano di ${parentId} non è quello del file di runtime`);
    // A majority core holds a strict majority of its taxon's weight (never 0.5, as rounding could make it).
    for (const [childId, child] of Object.entries(full.children))
      for (const core of child.cores ?? [])
        if (!(core.share > 0.5 && core.share <= 1)) problems.push(`audit: ${parentId}/${childId} quota ${core.share}`);
    walkJunctions(full.root, (junction) => {
      if (junction.stroke !== strokeOf(junction.status, junction.evidence, junction.reasons))
        problems.push(`audit: ${parentId}/${junction.id} tratto errato`);
      // M3: a nested child is explained by the nesting's own moves (not those of the taxa from outside mixed into the
      // grouping), or the split is uncertain (`arms_mixed`): never both, never neither.
      const nesting = (junction.moves ?? []).find((moves) => moves.kind === 'nesting');
      if (Boolean(nesting) !== junction.nestedMembers.length > 0)
        problems.push(
          `audit: ${parentId}/${junction.id}: spiegazione dell’annidamento senza figli annidati, o viceversa`
        );
      if (nesting && junction.reasons.includes('arms_mixed') === Boolean(nesting.chosen))
        problems.push(
          `audit: ${parentId}/${junction.id}: figli annidati senza taxa che si spostano né arms_mixed, o con entrambi`
        );
      // F1: every smallest set is on record; the one blamed is one of them, by a named rule when there were several,
      // and its taxa are those that move there.
      for (const moves of junction.moves ?? []) {
        const where = `audit: ${parentId}/${junction.id} (${moves.kind})`;
        if (moves.chosen && !moves.sets.some((set) => same(set, moves.chosen)))
          problems.push(`${where}: l’insieme scelto non è tra quelli minimi`);
        if (Boolean(moves.rule) !== Boolean(moves.chosen && moves.sets.length > 1))
          problems.push(`${where}: un pareggio deciso senza regola, o una regola senza pareggio`);
        const taxa = new Set((junction.moved ?? []).map(({ taxon }) => taxon));
        if (moves.chosen?.some((taxon) => !taxa.has(taxon))) problems.push(`${where}: taxa scelti che non si spostano`);
      }
    });
    if (record.parentKind === 'branch' && !same(full.root.evidence ?? null, audit.clades?.[parentId]?.evidence ?? null))
      problems.push(`audit: ${parentId}: evidenze della radice diverse da quelle del clade`);
  }
  for (const [cladeId, verdict] of Object.entries(runtime.clades)) {
    const full = audit.clades?.[cladeId];
    if (!full || !same(slimClade(full), verdict))
      problems.push(`audit: il verdetto di ${cladeId} non è quello del file di runtime`);
    // M1: a contradicted clade says what the synth groups instead, or which taxa from outside sit inside it; an
    // alternative it does not report is one that taxa from outside the context break.
    const dropped = full?.droppedAlternatives ?? [];
    if (verdict.status === 'contradicted' && !full?.synthAlternatives && !full?.mixedWith && !dropped.length)
      problems.push(`audit: ${cladeId}: contradicted senza alternative né taxa esterni`);
    if (
      dropped.some(
        (alternative) => !alternative.outsideContext.anchors.length && !alternative.outsideContext.loose.length
      )
    )
      problems.push(`audit: ${cladeId}: alternativa scartata senza taxa esterni che la rompano`);
  }
  for (const [parentId, entry] of Object.entries(runtime.coverage)) {
    const { evidence, ...full } = audit.coverage?.[parentId] ?? {};
    if (!same(full, entry)) problems.push(`audit: la copertura di ${parentId} non è quella del file di runtime`);
    // Only the audit knows the sources: `unverified_species` when every missing unit is a species in name lists only,
    // `partial` when at least one is not.
    const allUnverified = evidence?.missing > 0 && evidence.unverifiedMissing === evidence.missing;
    if (entry.reason === 'unverified_species' && !allUnverified)
      problems.push(`audit: ${parentId}: unverified_species con mancanti che non sono specie solo nelle liste`);
    if (entry.status === 'partial' && allUnverified)
      problems.push(`audit: ${parentId}: partial con mancanti che sono tutti specie solo nelle liste`);
    // `represented` is the units the children count, and a unit two children count is in `mergedChildIds`: so
    // `represented` is never below the number of children counted unless the record says why.
    if (entry.represented != null && evidence?.children) {
      const countedBy = new Map();
      for (const [childId, child] of Object.entries(evidence.children)) {
        for (const { ottId, name } of child.units) {
          const unit = countedBy.get(ottId) ?? { name, ids: [] };
          unit.ids.push(childId);
          countedBy.set(ottId, unit);
        }
      }
      if (countedBy.size !== entry.represented)
        problems.push(`audit: ${parentId}: represented non è il numero di unità contate dai figli`);
      const lumped = [...countedBy.values()].filter(({ ids }) => ids.length >= 2);
      const expected = Object.fromEntries(lumped.map(({ name, ids }) => [name, sortedIds(ids)]));
      const recorded = Object.fromEntries(
        Object.entries(entry.mergedChildIds ?? {}).map(([name, ids]) => [name, sortedIds(ids)])
      );
      if (!same(recorded, expected))
        problems.push(`audit: ${parentId}: mergedChildIds non coincide con le unità contate da più figli`);
    }
  }
  const extra = Object.keys(audit.coverage ?? {}).filter((id) => !Object.hasOwn(runtime.coverage, id));
  if (extra.length) problems.push(`audit: copertura di genitori assenti dal file di runtime: ${extra.join(', ')}`);
  return problems;
}

// ---------- rendering and diffs ----------

/** Renders a parent plan in the plan notation (parsed back by `plan-notation.mjs`). */
export function renderPlan(record, tree) {
  const children = record.children;
  const name = (id) => displayName(tree, id);
  // Contesting studies, then those with results both ways marked `±`.
  const contesting = (evidence) => {
    const studies = [
      ...(evidence?.contestingStudies ?? []),
      ...(evidence?.mixedStudies ?? []).map((study) => `±${study}`)
    ];
    return studies.length ? `: ${studies.join(' ')}` : '';
  };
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
    return `${open}${arm.arms.map(render).join(', ')}${close}${arm.stroke === 'dashed' ? '~' : ''}[${arm.status}${
      arm.status === 'contested' ? contesting(arm.evidence) : ''
    }]`;
  };
  return `${name(record.parentId)} = ${render(record.root)}`;
}

/**
 * One line for a coverage record: `partial 3/9 family`, `unknown (no_ott_mapping)`, `partial 1/20 species
 * (inaffidabile)`, `partial 0/190 species (altrove)`.
 */
export function renderCoverage(entry) {
  if (!entry) return '—';
  const numbers = entry.total != null ? ` ${entry.represented}/${entry.total} ${entry.childRank}` : '';
  const notes = [
    entry.reason,
    entry.countsReliable === false ? 'inaffidabile' : null,
    entry.representedElsewhere ? 'altrove' : null,
    entry.mergedChildIds ? 'riuniti' : null
  ].filter(Boolean);
  return `${entry.status}${numbers}${notes.length ? ` (${notes.join(', ')})` : ''}`;
}

/** Per-parent, per-clade and per-coverage differences between two runtime files. */
export function diffOutputs(previous, next, tree) {
  const lines = [];
  const ids = sortedUnique([...Object.keys(previous?.parents ?? {}), ...Object.keys(next?.parents ?? {})]);
  for (const id of ids) {
    const a = previous?.parents?.[id];
    const b = next?.parents?.[id];
    if (a && b && same(a, b)) continue;
    lines.push(`genitore ${id}:`);
    lines.push(`  prima: ${a ? renderPlan(a, tree) : '—'}`);
    lines.push(`  dopo:  ${b ? renderPlan(b, tree) : '—'}`);
    if (a && b && renderPlan(a, tree) === renderPlan(b, tree)) {
      lines.push('  (stessa topologia; cambiano evidenze o metadati)');
    }
  }
  const cladeIds = sortedUnique([...Object.keys(previous?.clades ?? {}), ...Object.keys(next?.clades ?? {})]);
  for (const id of cladeIds) {
    const a = previous?.clades?.[id];
    const b = next?.clades?.[id];
    if (a && b && same(a, b)) continue;
    lines.push(
      `clade ${id}: ${a?.status ?? '—'} → ${b?.status ?? '—'}${a && b && a.status === b.status ? ' (dettagli diversi)' : ''}`
    );
  }
  const coverageIds = sortedUnique([...Object.keys(previous?.coverage ?? {}), ...Object.keys(next?.coverage ?? {})]);
  for (const id of coverageIds) {
    const a = previous?.coverage?.[id];
    const b = next?.coverage?.[id];
    if (a && b && same(a, b)) continue;
    const text = `copertura ${id} (${displayName(tree, id)}): ${renderCoverage(a)} → ${renderCoverage(b)}`;
    lines.push(a && b && renderCoverage(a) === renderCoverage(b) ? `${text} (esempi o elenchi diversi)` : text);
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
    'uncertainPlacements',
    'studies'
  ]) {
    const a = key === 'provider' ? withoutRecordedOn(previous)?.provider : previous?.[key];
    const b = key === 'provider' ? withoutRecordedOn(next)?.provider : next?.[key];
    if (!same(a ?? null, b ?? null)) lines.push(`campo ${key} diverso`);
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
