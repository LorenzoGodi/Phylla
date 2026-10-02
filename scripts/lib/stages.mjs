// Stages S0–S13 of the branch-support pipeline. All decisions are made by the pure modules; this file only
// sequences them and talks to the Open Tree client (live or replay).
import {
  anchorOf,
  classifySynth,
  computeCore,
  isInformative,
  majoritySpine,
  typeFamilyOf,
  unitAnchors
} from './anchors.mjs';
import { compareCodeUnits, seedTopologyHash, sha256, sha256Canonical, sortedUnique } from './canonical-json.mjs';
import { coverageOf, identifyClade, indexTaxa } from './coverage.mjs';
import {
  buildAnchorIndex,
  candidateTrees,
  claimStatus,
  makeAssigner,
  parseCollapsedLabel,
  tier1,
  unitVerdict,
  unsampledUnits
} from './evidence.mjs';
import {
  PipelineError,
  PinMismatchError,
  ReleaseMismatchError,
  ReplayMissError,
  UnknownIdsError,
  HttpStatusError,
  NetworkError
} from './http.mjs';
import { buildLocalTree, displayName, isNamed } from './local-tree.mjs';
import { indexTree, parseNewick } from './newick.mjs';
import { compareNodeIds } from './opentree-client.mjs';
import { mapFromLocal, resolveTnrs } from './ott-mapping.mjs';
import { CORE_MAX_DEPTH, POLICY, TIP_RANKS } from './policy.mjs';
import { collapse, parseExemplified, tipChains, tipSynthNode, unreliableTips } from './source-trees.mjs';
import {
  analyzeUnits,
  buildSplitTree,
  frontierVerdicts,
  minimalMoves,
  outsideAnchors,
  properClusters,
  sisterPlacement
} from './split-analysis.mjs';

export async function mapConcurrent(items, concurrency, mapper) {
  const results = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await mapper(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
  return results;
}

const studyOf = (tree) => tree.split('@')[0];
const pinFields = (about, taxonomy) => ({
  synthId: about.synthId,
  taxonomyVersion: taxonomy.source,
  synthCreatedAt: about.synthCreatedAt,
  filteredFlags: about.filteredFlags,
  numSourceTrees: about.numSourceTrees,
  numSourceStudies: about.numSourceStudies
});

/** An initial or a run of initials in an author's name: `L.`, `N.A.`, `J.-M.`, `DC`. */
const isInitial = (word) => /^(?:\p{Lu}\.?-?)+$/u.test(word) || /^\p{Lu}{1,3}\.?$/u.test(word);

/**
 * Short citation label (`POLICY.studyLabel`): the surname of the first author (initials skipped), joined by "&" to the
 * second's when there are exactly two ("Tank & Donoghue 2010"), followed by "et al." when there are more, then the year.
 * The authors are read from the reference up to the year; when it does not show them plainly, the label falls back to
 * "et al." rather than drop a co-author.
 */
export function shortLabelOf(studyId, reference, year) {
  const text = String(reference ?? '').replace(/\s+/g, ' ');
  const authors = year ? authorsOf(text, year) : null;
  const head = (authors ? authors[0] : text.split(',')[0]).trim();
  // The surname of an author written "Surname, Given" (kept whole) leads; otherwise it is the last name word.
  const words = head.split(' ').filter((word) => word && !isInitial(word));
  const surname = words.length ? words[authors?.inverted ? 0 : words.length - 1] : null;
  if (!surname || /\d/.test(surname)) return studyId;
  const yearPart = year ? ` ${year}` : '';
  if (authors?.length === 1) return `${surname}${yearPart}`;
  if (authors?.length === 2) {
    const second = authors[1].split(' ').filter((word) => !isInitial(word));
    if (second.length && !/\d/.test(second.at(-1))) return `${surname} & ${second.at(-1)}${yearPart}`;
  }
  return `${surname} et al.${yearPart}`;
}

/**
 * The authors of a reference, as written before its year: "Surname, I." and "Given Surname" pieces split on commas,
 * "&" and "and", initials joined to the name before them, and a first author written "Surname, Given" kept whole
 * (`inverted`). Null when the year is not in the text, nothing precedes it or the list ends in "et al.".
 */
function authorsOf(text, year) {
  const at = text.search(new RegExp(`(?<!\\d)${year}(?!\\d)`));
  if (at < 0) return null;
  const segment = text.slice(0, at);
  if (/\bet al\b/i.test(segment)) return null;
  const pieces = segment
    .replace(/[\s.,;:([]+$/u, '')
    .split(/\s*(?:,|;|&|\band\b)\s*/u)
    .map((piece) => piece.trim())
    .filter(Boolean);
  if (!pieces.length) return null;
  const wordsOf = (piece) => piece.split(' ').filter(Boolean);
  const onlyInitials = (piece) => wordsOf(piece).every(isInitial);
  // "Särkinen, Tiina, Lynn Bohs": the first author's given names follow the surname after a comma.
  const inverted =
    pieces.length > 1 &&
    wordsOf(pieces[0]).length === 1 &&
    !onlyInitials(pieces[1]) &&
    (wordsOf(pieces[1]).length === 1 || isInitial(wordsOf(pieces[1]).at(-1)));
  // "Smith, Jones" could be one author written "Surname, Given" or two surnames: not plain, so "et al.".
  if (inverted && pieces.length === 2 && wordsOf(pieces[1]).length === 1) return null;
  if (inverted) pieces.splice(0, 2, `${pieces[0]} ${pieces[1]}`);
  const authors = [];
  for (const piece of pieces) {
    if (onlyInitials(piece) && authors.length) authors[authors.length - 1] += ` ${piece}`;
    else authors.push(piece);
  }
  return Object.assign(authors, { inverted });
}

/**
 * Runs S0–S12 and returns everything the output builders need.
 * @param {object} p
 * @param {object} p.seed
 * @param {object} p.review
 * @param {ReturnType<import('./opentree-client.mjs').createClient>} p.client
 * @param {object|null} p.recording replay only: recorded `sourceTrees`
 */
export async function runPipeline({
  seed,
  review,
  client,
  synth,
  tier2 = 'on',
  concurrency = 2,
  recording = null,
  log = () => {}
}) {
  // ---------- S0 ----------
  const seedTopologySha256 = seedTopologyHash(seed);
  if (seedTopologySha256 !== review.input?.sha256) {
    throw new PipelineError(
      'La topologia del seed non coincide con scientific-review.json: rigenerare prima `pnpm review:scientific`',
      8
    );
  }
  const policy = {
    id: POLICY.id,
    tier2,
    sha256: sha256Canonical(tier2 === 'on' ? POLICY : { ...POLICY, support: { ...POLICY.support, tier2 } })
  };
  const tree = buildLocalTree(seed);
  const orphans = tree.branchIds.filter((branchId) => tree.ctx(branchId) == null);
  if (orphans.length) {
    throw new PipelineError(`Nodi anonimi senza un antenato nominato: ${orphans.join(', ')}`, 1);
  }
  const reviewById = new Map((review.results ?? []).map((result) => [result.nodeId, result]));
  const openTreeReview = review.providers?.openTree ?? {};
  const expectedSynth = synth ?? openTreeReview.syntheticTreeVersion;
  const expectedTaxonomy = openTreeReview.taxonomyVersion;

  // ---------- S1 ----------
  const treeAbout = await client.about();
  const taxonomyAbout = await client.taxonomyAbout();
  if (treeAbout.synthId !== expectedSynth) {
    throw new ReleaseMismatchError(`Albero sintetico ${treeAbout.synthId}, atteso ${expectedSynth}`);
  }
  if (`ott${treeAbout.taxonomyVersion}` !== taxonomyAbout.source || taxonomyAbout.source !== expectedTaxonomy) {
    throw new ReleaseMismatchError(
      `Tassonomia ott${treeAbout.taxonomyVersion} / ${taxonomyAbout.source}, attesa ${expectedTaxonomy}`
    );
  }
  const pin = pinFields(treeAbout, taxonomyAbout);
  const warnings = [];
  if (treeAbout.metadataSha256 !== openTreeReview.syntheticTreeMetadataHash) {
    warnings.push('I metadati di /tree_of_life/about differiscono da quelli della revisione scientifica');
  }
  if (taxonomyAbout.metadataSha256 !== openTreeReview.taxonomyMetadataHash) {
    warnings.push('I metadati di /taxonomy/about differiscono da quelli della revisione scientifica');
  }
  const metadata = {
    syntheticTreeMetadataHash: treeAbout.metadataSha256,
    taxonomyMetadataHash: taxonomyAbout.metadataSha256
  };
  client.setPin(pin);
  log(`S1 release ${pin.synthId} / ${pin.taxonomyVersion}`);

  // ---------- S2: name → OTT id ----------
  const namedIds = [...tree.named].sort(compareCodeUnits);
  const mappings = new Map();
  const needTnrs = [];
  for (const id of namedIds) {
    const node = tree.nodeById.get(id);
    const local = mapFromLocal(node, reviewById.get(id));
    if (local) mappings.set(id, local);
    else needTnrs.push(id);
  }
  const tnrs = needTnrs.length
    ? await client.matchNames(
        needTnrs.map((id) => tree.nodeById.get(id).canonicalName),
        POLICY.tnrs.contextName
      )
    : new Map();
  for (const id of needTnrs) {
    const node = tree.nodeById.get(id);
    mappings.set(id, resolveTnrs(node, tnrs.get(node.canonicalName)));
  }
  log(`S2 mappature: ${countBy([...mappings.values()], (m) => m.via ?? m.skip)}`);

  // ---------- S3: synth status ----------
  const mappedOtts = [...new Set([...mappings.values()].filter((m) => m.ottId).map((m) => m.ottId))].sort(
    (a, b) => a - b
  );
  const statusInfos = await client.nodeInfo(mappedOtts.map((ott) => `ott${ott}`));
  const synthByOtt = new Map(mappedOtts.map((ott) => [ott, classifySynth(statusInfos.get(`ott${ott}`))]));
  const flagsByOtt = new Map();
  for (const ott of mappedOtts) {
    if (synthByOtt.get(ott).state !== 'pruned') continue;
    const info = await client.taxonInfo(ott, { children: false });
    flagsByOtt.set(ott, info.flags);
  }
  log(`S3 stato nel sintetico: ${countBy([...synthByOtt.values()], (s) => s.state)}`);

  // ---------- S3b: a barren order is represented by its type family (ICN Art. 17.1) ----------
  const typeFamilies = new Map();
  const familyNameOf = new Map();
  for (const id of namedIds) {
    const ottId = mappings.get(id)?.ottId;
    if (!ottId) continue;
    const name = typeFamilyOf(tree.nodeById.get(id), tree.isLeaf(id), synthByOtt.get(ottId), flagsByOtt.get(ottId));
    if (name) familyNameOf.set(id, name);
  }
  if (familyNameOf.size) {
    const names = sortedUnique([...familyNameOf.values()]);
    const matches = await client.matchNames(names, POLICY.tnrs.contextName);
    const matched = new Map(
      names.map((name) => [name, resolveTnrs({ canonicalName: name, rank: 'famiglia' }, matches.get(name))])
    );
    const familyOtts = [...new Set([...matched.values()].filter((m) => m.ottId).map((m) => m.ottId))].sort(
      (a, b) => a - b
    );
    const familyInfos = familyOtts.length ? await client.nodeInfo(familyOtts.map((ott) => `ott${ott}`)) : new Map();
    for (const [id, name] of familyNameOf) {
      const match = matched.get(name);
      const synth = match.ottId ? classifySynth(familyInfos.get(`ott${match.ottId}`)) : null;
      const usable = synth?.state === 'in_synth' && synth.numTips > 0;
      typeFamilies.set(id, {
        name,
        ottId: match.ottId ?? null,
        synthState: synth?.state ?? null,
        node: usable ? synth.node : null,
        skip: match.skip ?? (usable ? undefined : 'family_not_in_synth')
      });
    }
    log(`S3b famiglie tipo: ${[...typeFamilies.values()].map((f) => `${f.name}→${f.node ?? f.skip}`).join(', ')}`);
  }

  const synthOf = (id) => {
    const mapping = mappings.get(id);
    return mapping?.ottId ? synthByOtt.get(mapping.ottId) : null;
  };
  const typeFamilyFor = (id) => (typeFamilies.get(id)?.node ? typeFamilies.get(id) : null);
  const anchorWith = (id, coreOf) =>
    anchorOf(
      tree.nodeById.get(id),
      mappings.get(id),
      synthOf(id) ?? { state: 'not_in_synth' },
      tree.isLeaf(id),
      coreOf,
      {
        typeFamily: typeFamilyFor(id)
      }
    );

  // ---------- S4a: anchors that need no core (taxa and type families) ----------
  const baseOwners = new Map();
  for (const id of namedIds) {
    if (synthOf(id)?.state === 'broken') continue;
    const anchor = anchorWith(id, () => undefined).anchor;
    if (!anchor) continue;
    const list = baseOwners.get(anchor.node) ?? [];
    list.push(id);
    baseOwners.set(anchor.node, list);
  }
  const baseAnchors = [...baseOwners.keys()].sort(compareNodeIds);

  // ---------- S5.1: majority cores (sequentially) ----------
  // Every broken leaf needs one; a broken internal node needs one when it is the topmost placeable node of a unit
  // (the unit itself, or the first node below an anonymous or unplaceable one), where its named descendants alone
  // would narrow the unit to their own clades.
  const unitIds = sortedUnique([
    ...tree.multiChildParents.flatMap((parentId) => tree.children(parentId)),
    ...tree.branchIds.flatMap((branchId) => tree.frontier(tree.ctx(branchId)))
  ]);
  const placeable = (id) =>
    isNamed(tree.nodeById.get(id)) &&
    (synthOf(id)?.state === 'broken' || anchorWith(id, () => undefined).anchor != null);
  const topsOf = (id) => (placeable(id) ? [id] : tree.children(id).flatMap(topsOf));
  const needCore = new Set(namedIds.filter((id) => tree.isLeaf(id) && synthOf(id)?.state === 'broken'));
  for (const u of unitIds) for (const id of topsOf(u)) if (synthOf(id)?.state === 'broken') needCore.add(id);
  const coreIds = [...needCore].sort(compareCodeUnits);
  /** Local nodes that are neither inside `id` nor above it in the seed. */
  const isForeignTo = (owner, id) => !tree.isWithin(owner, id) && !tree.isWithin(id, owner);
  const cores = new Map();
  /** Every core computation, in order: `{localId, ottId, extraIds, foreign}` (for the test fixtures). */
  const coreInputs = [];
  const computeCoreOf = async (id, extraIds, foreign) => {
    const ottId = mappings.get(id).ottId;
    const { core } = await coreOfTaxon(client, ottId, extraIds, foreign);
    cores.set(ottId, { ...core, ottId, mrca: synthByOtt.get(ottId)?.mrca ?? null });
    coreInputs.push({ localId: id, ottId, extraIds, foreign: [...foreign].sort(compareCodeUnits) });
  };
  for (const id of coreIds) {
    if (cores.has(mappings.get(id).ottId)) continue;
    await computeCoreOf(
      id,
      baseAnchors,
      new Set(baseAnchors.filter((label) => baseOwners.get(label).some((owner) => isForeignTo(owner, id))))
    );
  }

  // ---------- S4–S6: anchors, G and one global induced tree, until no core holds another taxon's anchor ----------
  // The first cores avoid the other taxa's plain anchors; a core that still holds another core (Asparagales around
  // the Liliales core, through members OTT misclassifies) is computed again against every anchor of G.
  const inducedDropping = async (ids) => {
    try {
      return { global: await client.inducedSubtree(ids), kept: ids, dropped: [] };
    } catch (error) {
      if (!(error instanceof UnknownIdsError)) throw error;
      const dropped = Object.keys(error.unknown).sort(compareCodeUnits);
      const drop = new Set(dropped);
      const kept = ids.filter((id) => !drop.has(id));
      return { global: await client.inducedSubtree(kept), kept, dropped };
    }
  };
  const indexChecked = (global, ids) => {
    const index = indexTree(parseNewick(global.newick));
    for (const id of ids) {
      if (!index.byLabel.has(id)) throw new PipelineError(`L’albero indotto globale non contiene ${id}`, 1);
    }
    return index;
  };
  let anchorResults;
  let owners;
  let base;
  let gIndex;
  const recomputed = [];
  for (let round = 0; ; round++) {
    anchorResults = new Map(namedIds.map((id) => [id, anchorWith(id, (ott) => cores.get(ott))]));
    // G: every anchor of every named node, owners merged.
    owners = new Map();
    for (const id of namedIds) {
      const anchor = anchorResults.get(id).anchor;
      if (!anchor) continue;
      const entry = owners.get(anchor.node) ?? { localIds: [], kinds: new Set() };
      if (!entry.localIds.includes(id)) entry.localIds.push(id);
      entry.kinds.add(anchor.kind);
      owners.set(anchor.node, entry);
    }
    for (const entry of owners.values()) entry.localIds.sort(compareCodeUnits);
    base = await inducedDropping([...owners.keys()].sort(compareCodeUnits));
    gIndex = indexChecked(base.global, base.kept);
    if (round >= 2) break;
    const anchorsOf = (id) =>
      base.kept.filter((label) => owners.get(label).localIds.some((owner) => isForeignTo(owner, id)));
    const offenders = coreIds.filter((id) => {
      const anchor = anchorResults.get(id).anchor;
      if (anchor?.kind !== 'broken_core') return false;
      const coreNode = gIndex.byLabel.get(anchor.node);
      return (
        coreNode &&
        anchorsOf(id).some((label) => label !== anchor.node && gIndex.isAncestor(coreNode, gIndex.byLabel.get(label)))
      );
    });
    if (!offenders.length) break;
    const extraIds = [...base.kept].sort(compareNodeIds);
    let changed = false;
    for (const id of offenders) {
      const before = cores.get(mappings.get(id).ottId);
      await computeCoreOf(id, extraIds, new Set(anchorsOf(id)));
      const after = cores.get(mappings.get(id).ottId);
      recomputed.push({ localId: id, round: round + 1, before: before.node, after: after.node ?? after.kind });
      if (after.node !== before.node || after.kind !== before.kind) changed = true;
    }
    if (!changed) break;
  }
  log(
    `S5 nuclei calcolati: ${cores.size} (${[...cores.values()].filter((c) => c.kind === 'core').length} maggioritari, ${recomputed.length} ricalcolati)`
  );

  // ---------- S5.2: unit anchor sets ----------
  // A(u), the anchors of unit u's named subtree, is needed for every child of a multi-child parent and every frontier
  // unit.
  const unitCache = new Map();
  for (const u of unitIds) {
    unitCache.set(
      u,
      unitAnchors(
        tree.subtreeNamed(u).map((id) => ({ id })),
        (id) => anchorResults.get(id)
      )
    );
  }

  const droppedAtQuery = base.dropped;
  let global = base.global;
  let queryIds = base.kept;

  // ---------- S6b: member anchors of impure majority cores ----------
  // A core that holds another named node's anchor cannot stand for its taxon in Tier 2 (every tip below it would
  // be ambiguous), so the taxon's own members placed inside the core become member anchors.
  const coreUses = new Map();
  for (const id of namedIds) {
    const anchor = anchorResults.get(id).anchor;
    if (anchor?.kind === 'broken_core') coreUses.set(id, anchor.core);
  }
  const baseIds = new Set(queryIds);
  const memberOwners = new Map();
  const impureCores = [];
  const isForeignAnchor = (label, localId) =>
    (owners.get(label)?.localIds ?? []).some((owner) => isForeignTo(owner, localId));
  for (const localId of [...coreUses.keys()].sort(compareCodeUnits)) {
    const core = coreUses.get(localId);
    const coreNode = gIndex.byLabel.get(core.node);
    if (!coreNode) continue;
    const holds = queryIds.filter(
      (label) =>
        label !== core.node && isForeignAnchor(label, localId) && gIndex.isAncestor(coreNode, gIndex.byLabel.get(label))
    );
    if (!holds.length) continue;
    const members = core.memberNodes.filter((member) => member !== core.node);
    impureCores.push({ localId, coreNode: core.node, holds, memberAnchors: members.length });
    for (const member of members) {
      const list = memberOwners.get(member) ?? [];
      if (!list.includes(localId)) list.push(localId);
      memberOwners.set(member, list);
    }
  }
  const extra = [...memberOwners.keys()].filter((label) => !baseIds.has(label));
  let droppedMembers = [];
  if (extra.length) {
    const withMembers = await inducedDropping([...queryIds, ...extra].sort(compareCodeUnits));
    const lost = withMembers.dropped.filter((id) => baseIds.has(id));
    if (lost.length) throw new PipelineError(`Ancore rifiutate alla seconda interrogazione: ${lost.join(', ')}`, 1);
    droppedMembers = withMembers.dropped;
    for (const label of droppedMembers) memberOwners.delete(label);
    global = withMembers.global;
    queryIds = withMembers.kept;
    gIndex = indexChecked(global, queryIds);
  }
  for (const list of memberOwners.values()) list.sort(compareCodeUnits);
  const G = new Set(queryIds);
  log(
    `S6 albero indotto globale: ${G.size} ancore (${extra.length - droppedMembers.length} di membri di ${impureCores.length} nuclei impuri), ${gIndex.nodes.length} nodi`
  );

  const unitInput = (u) => ({ id: u, anchors: [...unitCache.get(u).anchors.keys()] });
  const parentAnchorOf = (id) => {
    if (!isNamed(tree.nodeById.get(id))) return null;
    const anchor = anchorResults.get(id)?.anchor;
    return anchor?.kind === 'taxon' ? anchor.node : null;
  };

  // Every named node's anchor in Γ, and the highest named nodes whose anchors all lie in a set (G2, G3).
  const anchorEntries = namedIds.flatMap((id) => {
    const label = anchorResults.get(id).anchor?.node;
    return label && gIndex.byLabel.has(label) ? [{ localId: id, synthNode: label }] : [];
  });
  const anchorLabels = sortedUnique(anchorEntries.map((entry) => entry.synthNode));
  const ownersOfLabel = (label) => owners.get(label)?.localIds ?? [];
  const nameTaxa = (rootIds, entries, labels) => coveredTops(tree, rootIds, entries, labels);
  const roots = [...tree.nodeById.keys()].filter((id) => !tree.parentOf.has(id)).sort(compareCodeUnits);
  /**
   * G2: a grouping is tested against its own context's units only, so taxa beyond them that the synth places inside
   * it contradict it whatever that test says (`mixedWith`); taxa beside it in a polytomy of its MRCA leave it
   * unresolved (`loose`). Null when neither, or when the grouping has no placed anchor.
   */
  const outsideOf = (analysis, units, isOutside) => {
    const found = outsideAnchors(gIndex, analysis, units, anchorLabels, ownersOfLabel, isOutside);
    if (!found || (!found.labels.length && !found.loose.length)) return null;
    return {
      mrca: found.mrca,
      anchors: found.labels,
      loose: found.loose,
      mixedWith: found.labels.length ? nameTaxa(roots, anchorEntries, new Set(found.labels)) : []
    };
  };

  // ---------- F1: the taxa that move ----------
  /** The anchors an analysis keeps for its units, as entries `{localId, synthNode}` of the poster taxa that own them. */
  const entriesOf = (analysis, units) =>
    units.flatMap((unit) => {
      const effective = new Set(analysis.effective.get(unit) ?? []);
      return unitCache.get(unit).used.filter((entry) => effective.has(entry.synthNode));
    });
  const depthBelow = (id, rootId) => {
    let depth = 0;
    for (let current = id; current !== rootId; current = tree.parentOf.get(current)) depth++;
    return depth;
  };
  /**
   * Every poster node below each of `rootIds` (the root itself at depth 0) as a move candidate of `groupOf(rootId)`,
   * with the anchors of `entries` its subtree owns.
   */
  const candidatesBelow = (rootIds, entries, groupOf) =>
    rootIds.flatMap((rootId) =>
      tree.subtree(rootId).map((id) => ({
        id,
        labels: entries.filter((entry) => tree.isWithin(entry.localId, id)).map((entry) => entry.synthNode),
        depth: depthBelow(id, rootId),
        group: groupOf(rootId)
      }))
    );
  /**
   * F1: every smallest set of taxa that moves and explains a conflict (`minimalMoves`), and where the synth puts each
   * taxon of them: the poster taxa of its sister group among the context's anchors (`sisterAnchors`), named from
   * `rootIds` with `entries`. Which set the poster blames, if any, is decided when the plans are built (`chooseMoves`),
   * once the taxa that move at the forks above are known. `size` is null when no set of three taxa or fewer works.
   */
  const movesFor = ({ groups, foreign = [], candidates, rootIds, entries }) => {
    const found = minimalMoves(gIndex, { groups, foreign, candidates });
    const out = { size: found?.size ?? null, sets: found?.sets ?? [], scattered: found?.scattered ?? [] };
    const context = [...groups.flat(), ...foreign];
    const labelsOf = new Map(candidates.map((candidate) => [candidate.id, candidate.labels]));
    out.placements = new Map(
      [...new Set(out.sets.flat())].map((taxon) => {
        const { labels: sister, mixed } = sisterPlacement(gIndex, context, labelsOf.get(taxon));
        const synthSister = nameTaxa(rootIds, entries, new Set(sister));
        return [taxon, { synthSister, sisterAnchors: sister, ...(mixed ? { synthMixed: true } : {}) }];
      })
    );
    return out;
  };
  /**
   * A grouping the synth mixes with taxa from outside it (G2, `outsideOf`): the fewest of its own taxa, or of those
   * from outside, whose placement explains it. Their removal must leave the grouping's MRCA free of every outside
   * anchor, mixed in or loose (`foreign`).
   */
  const mixedMoves = (analysis, units, rootIds, outside) => {
    const memberEntries = entriesOf(analysis, units);
    const foreign = sortedUnique([...outside.anchors, ...outside.loose]);
    const foreignSet = new Set(outside.anchors);
    const foreignEntries = anchorEntries.filter((entry) => foreignSet.has(entry.synthNode));
    const foreignRoots = nameTaxa(roots, anchorEntries, foreignSet);
    return movesFor({
      groups: [memberEntries.map((entry) => entry.synthNode)],
      foreign,
      candidates: [
        ...candidatesBelow(rootIds, memberEntries, () => 0),
        ...candidatesBelow(foreignRoots, foreignEntries, () => null)
      ],
      rootIds: [...rootIds, ...foreignRoots],
      entries: [...memberEntries, ...foreignEntries]
    });
  };

  // ---------- S7: children mode ----------
  const claims = new Map();
  const addClaim = (mode, contextId, contextUnits, placed, cluster) => {
    const id = `${mode}|${contextId}|${cluster.key}`;
    if (!claims.has(id)) {
      claims.set(id, { id, mode, contextId, contextUnits, placed, X: cluster.units, pathNodes: cluster.pathNodes });
    }
    return id;
  };
  const parents = new Map();
  for (const parentId of tree.multiChildParents) {
    const U = tree.children(parentId);
    const analysis = analyzeUnits(gIndex, U.map(unitInput), { parentAnchor: parentAnchorOf(parentId) });
    const skeleton = buildSplitTree(analysis, U);
    // G2: an inner grouping of the parent's children, against the taxa outside the parent (lamiids: synth puts
    // Aquifoliales, a campanulid, inside the MRCA of Garryales and the core lamiids).
    const isOutside = (id) => !tree.isWithin(id, parentId) && !tree.isWithin(parentId, id);
    const outside = new Map();
    for (const cluster of properClusters(analysis)) {
      addClaim('children', parentId, U, analysis.placed, cluster);
      const found = outsideOf(analysis, cluster.units, isOutside);
      if (!found) continue;
      // F1: taxa from outside mixed into the grouping, which the parent's children alone form.
      if (found.anchors.length) found.moves = mixedMoves(analysis, cluster.units, cluster.units, found);
      outside.set(cluster.key, found);
    }
    parents.set(parentId, { parentId, U, analysis, skeleton, outside });
  }
  /**
   * F1: why the synth cannot separate the arms of a junction of `parentId`'s plan (one nests a sibling): the fewest
   * poster taxa below them whose placement explains it. `arms` holds the children of each arm.
   */
  const explainNesting = (parentId, arms) => {
    const { analysis } = parents.get(parentId);
    const rootIds = arms.flat();
    const entries = entriesOf(analysis, rootIds);
    const armOf = new Map(arms.flatMap((ids, index) => ids.map((id) => [id, index])));
    return movesFor({
      groups: arms.map((ids) => ids.flatMap((id) => analysis.effective.get(id) ?? [])),
      candidates: candidatesBelow(rootIds, entries, (id) => armOf.get(id)),
      rootIds,
      entries
    });
  };

  // ---------- S8: frontier mode ----------
  const contexts = sortedUnique(tree.branchIds.map((branchId) => tree.ctx(branchId)).filter(Boolean));
  const frontier = new Map();
  const cladeVerdicts = new Map();
  for (const contextId of contexts) {
    const FQ = tree.frontier(contextId);
    const analysis = analyzeUnits(gIndex, FQ.map(unitInput), { parentAnchor: parentAnchorOf(contextId) });
    const locals = tree.branchIds
      .filter((branchId) => tree.ctx(branchId) === contextId)
      .map((branchId) => ({ id: branchId, units: tree.frontier(branchId) }));
    const verdicts = frontierVerdicts(analysis, locals);
    // G2: taxa outside the context that the synth places inside a clade contradict it, whatever the context says.
    const isOutside = (id) => !tree.isWithin(id, contextId) && !tree.isWithin(contextId, id);
    for (const local of locals) {
      let verdict = verdicts.get(local.id);
      const entry = { cladeId: local.id, contextId, contextUnits: FQ, units: local.units, verdict };
      if (verdict.kind === 'cluster')
        entry.claimId = addClaim('frontier', contextId, FQ, analysis.placed, analysis.clusters.get(verdict.key));
      const outside = verdict.kind === 'untestable' ? null : outsideOf(analysis, local.units, isOutside);
      if (outside?.anchors.length) {
        entry.outside = outside;
        if (verdict.kind !== 'contradicted') {
          entry.withinContext = verdict.kind;
          verdict = { kind: 'contradicted', alternatives: [] };
          entry.verdict = verdict;
          // F1: when taxa from outside are its only problem, the fewest taxa that move may explain them.
          outside.moves = mixedMoves(analysis, local.units, tree.children(local.id), outside);
        }
      } else if (outside) {
        // Beside taxa from outside in a polytomy of its MRCA: the synth does not resolve the clade.
        entry.outside = outside;
        if (verdict.kind === 'cluster') {
          entry.withinContext = verdict.kind;
          verdict = { kind: 'unresolved_in_synth' };
          entry.verdict = verdict;
        }
      }
      if (verdict.kind === 'contradicted') {
        // M1: what the synth groups instead is a clade among the context's units only; the clade's own G2 test tells
        // whether it is one in the wider tree too. Santalales with Caryophyllales among the superasterids is not: the
        // superrosids sit between them. One that is not stays on record (`outside`), and the clade does not report it.
        entry.alternatives = verdict.alternatives.map((alternative) => {
          const beyond = outsideOf(analysis, alternative.units, isOutside);
          return {
            ...alternative,
            claimId: addClaim('frontier', contextId, FQ, analysis.placed, alternative),
            ...(beyond ? { outside: beyond } : {})
          };
        });
      }
      cladeVerdicts.set(local.id, entry);
    }
    frontier.set(contextId, { contextId, FQ, analysis, locals });
  }
  log(`S7–S8 affermazioni da verificare: ${claims.size}`);

  // ---------- S9: Tier 1 ----------
  const pathInfos = await client.nodeInfo(sortedUnique([...claims.values()].flatMap((claim) => claim.pathNodes)));
  for (const claim of claims.values()) {
    claim.tier1 = tier1(
      claim.pathNodes.map((node) => {
        const info = pathInfos.get(node);
        if (!info || info.error) throw new PipelineError(`node_info senza dati per il nodo di percorso ${node}`, 1);
        return info;
      })
    );
    claim.candidates = candidateTrees(claim.tier1);
  }
  const allTrees = sortedUnique([...claims.values()].flatMap((claim) => claim.candidates));
  log(`S9 alberi candidati: ${allTrees.length}`);

  // ---------- S10: Tier 2 ----------
  const anchorSetSha256 = sha256Canonical([...G].sort(compareCodeUnits));
  const sourceTrees = new Map();
  if (tier2 === 'on') {
    const recorded = new Map(
      (recording?.sourceTrees ?? []).map((entry) => [`${entry.tree}|${entry.anchorSetSha256}`, entry])
    );
    const results = await mapConcurrent(allTrees, concurrency, async (treeRef) => {
      if (client.mode === 'replay') {
        const entry = recorded.get(`${treeRef}|${anchorSetSha256}`);
        if (!entry) {
          throw new ReplayMissError({
            key: `${treeRef}|${anchorSetSha256}`,
            method: 'TIER2',
            url: treeRef,
            body: null
          });
        }
        return entry;
      }
      const entry = await projectSourceTree(client, treeRef, G, anchorSetSha256, log);
      log(
        `  S10 ${treeRef}: ${entry.unavailable ? 'non disponibile' : `${entry.mappedTips} punte, ${entry.collapsedLeaves} foglie`}`
      );
      return entry;
    });
    for (const entry of results) sourceTrees.set(entry.tree, entry);
  }

  // Anchor index over Γ for the chain walk.
  const anchorIndex = buildAnchorIndex(
    gIndex,
    G,
    (label) => owners.get(label)?.localIds ?? [],
    (label) => memberOwners.get(label) ?? []
  );
  const assigners = new Map();
  const assignerFor = (contextKey, contextUnits) => {
    if (!assigners.has(contextKey)) {
      const unitSet = new Set(contextUnits);
      const unitOfLocal = new Map();
      const unitOf = (localId) => {
        if (unitOfLocal.has(localId)) return unitOfLocal.get(localId);
        let found = null;
        for (let current = localId; current != null; current = tree.parentOf.get(current)) {
          if (unitSet.has(current)) {
            found = current;
            break;
          }
        }
        unitOfLocal.set(localId, found);
        return found;
      };
      assigners.set(contextKey, makeAssigner(anchorIndex, unitOf));
    }
    return assigners.get(contextKey);
  };
  const parsedProjections = new Map();
  const projectedTreeOf = (entry) => {
    if (!parsedProjections.has(entry.tree))
      parsedProjections.set(entry.tree, entry.collapsed ? parseNewick(entry.collapsed) : null);
    return parsedProjections.get(entry.tree);
  };

  // ---------- S11: statuses ----------
  for (const claim of claims.values()) {
    const verdicts = [];
    for (const treeRef of claim.candidates) {
      const inC1 = claim.tier1.C1.has(treeRef);
      if (tier2 !== 'on') {
        if (inC1)
          verdicts.push({
            tree: treeRef,
            verdict: 'contradicts',
            witness: null,
            inside: [],
            excluded: [],
            tier2: 'off'
          });
        continue;
      }
      const entry = sourceTrees.get(treeRef);
      if (entry.unavailable) {
        if (inC1) verdicts.push({ tree: treeRef, verdict: 'unavailable', tier2: 'unavailable' });
        continue;
      }
      const assign = assignerFor(`${claim.mode}|${claim.contextId}`, claim.contextUnits);
      const projected = projectedTreeOf(entry);
      const result = projected
        ? unitVerdict(projected, assign, claim.contextUnits, claim.X, { rogueTips: POLICY.support.rogueTips })
        : { verdict: 'uninformative', presentX: [], presentO: [] };
      const droppedTips = Object.entries(entry.droppedLabels ?? {}).reduce(
        (sum, [label, count]) => sum + (assign(parseCollapsedLabel(label).anchor) != null ? count : 0),
        0
      );
      verdicts.push({ tree: treeRef, ...result, droppedTips, tier2: 'done' });
    }
    claim.verdicts = verdicts;
    claim.status = claimStatus(claim.tier1, verdicts, claim.placed);
    claim.evidence = evidenceOf(claim);
  }
  log(`S11 esiti: ${countBy([...claims.values()], (claim) => claim.status)}`);
  warnings.push(...unavailableTreeWarnings(sourceTrees, claims, tree));

  // ---------- S12: citations ----------
  // Without Tier 2 the run is diagnostic only (nothing is written), so no citation is looked up.
  const citedStudies =
    tier2 === 'on'
      ? sortedUnique(
          [...claims.values()].flatMap((claim) => [
            ...claim.evidence.supportingStudies,
            ...claim.evidence.contestingStudies,
            ...claim.evidence.mixedStudies
          ])
        )
      : [];
  const studies = new Map();
  for (const studyId of citedStudies) {
    let ref = await client.findStudy(studyId);
    if (!ref) {
      try {
        ref = await client.studyMeta(studyId);
      } catch (error) {
        if (!(error instanceof HttpStatusError)) throw error;
        ref = null;
      }
    }
    studies.set(studyId, {
      studyId,
      shortLabel: shortLabelOf(studyId, ref?.reference, ref?.year),
      reference: ref?.reference ?? null,
      year: ref?.year ?? null,
      doi: ref?.doi ?? null
    });
  }
  // ---------- S13: child-set coverage, from the taxonomy ----------
  const coverage = await collectCoverage(client, tree, mappings, typeFamilies, { concurrency });
  log(`S13 copertura: ${countBy([...coverage.byParent.values()], (entry) => entry.record.status)}`);

  // ---------- re-pin ----------
  const againTree = await client.about();
  const againTaxonomy = await client.taxonomyAbout();
  if (sha256Canonical(pinFields(againTree, againTaxonomy)) !== sha256Canonical(pin)) {
    throw new PinMismatchError('La release di Open Tree è cambiata durante l’esecuzione');
  }

  return {
    seed,
    review,
    tree,
    pin,
    metadata,
    policy,
    warnings,
    seedTopologySha256,
    mappings,
    synthByOtt,
    flagsByOtt,
    tnrs,
    cores,
    anchorResults,
    unitCache,
    owners,
    G,
    gIndex,
    global: { droppedAtQuery, droppedMembers, newick: global.newick },
    recomputedCores: recomputed,
    coreInputs,
    typeFamilies,
    memberOwners,
    impureCores,
    parents,
    explainNesting,
    frontier,
    cladeVerdicts,
    claims,
    sourceTrees,
    anchorSetSha256,
    studies,
    coverage,
    tier2
  };
}

/**
 * Majority core of one broken taxon: its members, the `induced_subtree` over them and `extraIds`, the synth
 * tip counts of the majority spine (one `node_info` call) and the core itself.
 */
export async function coreOfTaxon(client, ottId, extraIds, foreign) {
  const { members, inducedNewick } = await collectCoreInputs(client, ottId, extraIds);
  const inducedTree = inducedNewick ? parseNewick(inducedNewick) : null;
  const spine = majoritySpine({ members, inducedTree, foreign });
  const infos = spine.length ? await client.nodeStatus(spine) : new Map();
  const numTips = new Map(
    spine.filter((label) => infos.get(label)?.num_tips != null).map((label) => [label, infos.get(label).num_tips])
  );
  return { members, inducedNewick, numTips, core: computeCore({ members, inducedTree, foreign, numTips }) };
}

/**
 * Members of a broken taxon (its taxonomic descendants placed in the synth, through at most CORE_MAX_DEPTH levels of
 * broken ones) and the `induced_subtree` over their distinct nodes plus `extraIds` (the anchors of the seed, so the
 * core can avoid the other taxa).
 * Members keep the traversal order of `taxon_info` children.
 */
export async function collectCoreInputs(client, ottId, extraIds = []) {
  // Broken children are visited two at a time (the client's own limit); the results are joined in child order, so
  // the members keep the depth-first order of a sequential walk.
  const visit = async (id, depth) => {
    const taxon = await client.taxonInfo(id, { children: true });
    const kids = taxon.children.filter((child) => !child.is_suppressed_from_synth);
    if (!kids.length) return { members: [], dropped: [] };
    const infos = await client.nodeStatus(kids.map((child) => `ott${child.ott_id}`));
    const parts = await mapConcurrent(kids, 2, async (child) => {
      const element = infos.get(`ott${child.ott_id}`);
      const state = classifySynth(element);
      if (state.state === 'in_synth') {
        const member = {
          name: child.name,
          ottId: child.ott_id,
          node: state.node,
          weight: Math.max(1, state.numTips),
          informative: isInformative(element)
        };
        return { members: [member], dropped: [] };
      }
      if (state.state === 'broken' && depth < CORE_MAX_DEPTH) return visit(child.ott_id, depth + 1);
      return { members: [], dropped: [`${child.name}:${state.state}`] };
    });
    return { members: parts.flatMap((part) => part.members), dropped: parts.flatMap((part) => part.dropped) };
  };
  const { members, dropped } = await visit(ottId, 1);
  const distinct = [...new Set(members.map((member) => member.node))].sort(compareNodeIds);
  if (distinct.length < 2) return { members, dropped, inducedNewick: null };
  const ids = [...new Set([...distinct, ...extraIds])].sort(compareNodeIds);
  let inducedNewick;
  try {
    inducedNewick = (await client.inducedSubtree(ids)).newick;
  } catch (error) {
    // Only the extra anchors may be dropped; an unknown member is an error.
    if (!(error instanceof UnknownIdsError) || Object.keys(error.unknown).some((id) => distinct.includes(id)))
      throw error;
    const unknown = new Set(Object.keys(error.unknown));
    inducedNewick = (await client.inducedSubtree(ids.filter((id) => !unknown.has(id)))).newick;
  }
  return { members, dropped, inducedNewick };
}

/**
 * Child-set coverage of every local parent (S13), from the Open Tree Taxonomy: `taxon_info` with the lineage of every
 * mapped named node and type family (with the children for the parents), then of the OTT taxa of the named clades the
 * mapping leaves out and of the intermediate units the coverage expands, and the `node_info` state of the units above
 * species rank (empty ones do not count; the tip counts order the missing examples). Every decision is
 * `coverage.mjs`'s; this only fetches what it asks for, in rounds, until nothing is missing.
 */
export async function collectCoverage(client, tree, mappings, typeFamilies = new Map(), { concurrency = 2 } = {}) {
  const ottOf = (id) => mappings.get(id)?.ottId ?? null;
  const skipOf = (id) => mappings.get(id)?.skip ?? null;
  const extraOf = (id) => (typeFamilies.get(id)?.ottId ? [typeFamilies.get(id).ottId] : []);
  const parentIds = [...tree.nodeById.keys()].filter((id) => tree.children(id).length).sort(compareCodeUnits);
  const withChildren = new Set(
    parentIds
      .filter((id) => !TIP_RANKS.has(tree.nodeById.get(id).rank))
      .map(ottOf)
      .filter((ott) => ott != null)
  );
  const nodes = new Map();
  let taxa = indexTaxa([]);
  const ensure = async (otts, children) => {
    const todo = [...new Set(otts)]
      .filter((ott) => !nodes.has(ott) || (children && !nodes.get(ott).children))
      .sort((a, b) => a - b);
    await mapConcurrent(todo, concurrency, async (ott) => {
      nodes.set(ott, await client.taxonInfo(ott, { children: children || withChildren.has(ott), lineage: true }));
    });
    // Answers arrive in any order; the index reads them by taxon id.
    taxa = indexTaxa([...nodes.keys()].sort((a, b) => a - b).map((ott) => nodes.get(ott)));
  };
  const namedIds = [...tree.nodeById.keys()].filter((id) => isNamed(tree.nodeById.get(id))).sort(compareCodeUnits);
  await ensure(
    namedIds.flatMap((id) => [ottOf(id), ...extraOf(id)]).filter((ott) => ott != null),
    false
  );

  const identified = new Map();
  for (const id of parentIds) {
    const node = tree.nodeById.get(id);
    if (node.kind === 'clade' && ottOf(id) == null) identified.set(id, identifyClade(tree, id, ottOf, taxa.chainOf));
  }
  const synth = new Map();
  const ctx = {
    tree,
    ottOf,
    skipOf,
    extraOf,
    identified,
    get taxa() {
      return taxa;
    },
    synthOf: (ott) => synth.get(ott)
  };
  for (;;) {
    const results = parentIds.map((id) => [id, coverageOf(id, ctx)]);
    const needChildren = results.flatMap(([, result]) => result.needs.children);
    const needSynth = sortedUnique(results.flatMap(([, result]) => result.needs.synth.map((ott) => `ott${ott}`)));
    if (!needChildren.length && !needSynth.length) return { byParent: new Map(results), identified, nodes, synth };
    if (needChildren.length) await ensure(needChildren, true);
    if (needSynth.length) {
      const infos = await client.nodeStatus(needSynth);
      for (const id of needSynth) {
        const state = classifySynth(infos.get(id));
        synth.set(Number(id.slice(3)), {
          state: state.state === 'in_synth' || state.state === 'broken' ? state.state : 'absent',
          numTips: state.numTips ?? 0
        });
      }
    }
  }
}

/** Tier 2 source-tree projection in record mode: files, unreliable copies, tip mapping and collapse onto G. */
export async function projectSourceTree(client, treeRef, G, anchorSetSha256, log = () => {}) {
  const prepared = await prepareSourceTree(client, treeRef, G, log);
  const base = { tree: treeRef, anchorSetSha256 };
  if (prepared.unavailable) return { ...base, unavailable: true };
  const projection = collapse(prepared.exemplified, prepared.lowestOfTip, prepared.unreliable.nodes);
  return {
    ...base,
    exemplifiedSha256: sha256(prepared.exemplifiedText),
    cleanedLogSha256: sha256(prepared.cleanedText),
    snapshotSha256: prepared.snapshotSha256,
    replaced: prepared.replaced,
    duplicatedTaxa: prepared.unreliable.duplicatedTaxa,
    nonMonophyleticTaxa: prepared.unreliable.nonMonophyleticTaxa,
    unreliableTips: prepared.unreliable.nodes.size,
    mappedTips: projection.mappedTips,
    collapsedLeaves: projection.collapsedLeaves,
    droppedLabels: projection.droppedLabels,
    collapsed: projection.newick
  };
}

/**
 * Downloads and prepares one source tree: exemplified tree, cleaning log, unreliable copies (snapshot) and the
 * lowest G anchor of every tip (one `induced_subtree` mapping call, chunked when needed).
 */
export async function prepareSourceTree(client, treeRef, G, log = () => {}) {
  const exemplifiedText = await client.exemplifiedTree(treeRef);
  if (exemplifiedText == null) return { unavailable: true };
  const cleanedText = await client.cleanedLog(treeRef);
  if (cleanedText == null) return { unavailable: true };
  const cleaned = JSON.parse(cleanedText);
  const replaced = cleaned?.replaced_by_arbitrary_node?.nodes?.length ?? 0;
  let unreliable = { nodes: new Set(), duplicatedTaxa: 0, nonMonophyleticTaxa: 0 };
  let snapshotSha256 = null;
  let snapshotText = null;
  if (replaced > 0) {
    snapshotText = await client.snapshot(treeRef);
    if (snapshotText == null) return { unavailable: true };
    snapshotSha256 = sha256(snapshotText);
    unreliable = unreliableTips(JSON.parse(snapshotText), treeRef.split('@')[1]);
  }
  const exemplified = parseExemplified(exemplifiedText);
  const tipOtts = [];
  const stack = [exemplified];
  while (stack.length) {
    const node = stack.pop();
    if (!node.children.length && node.ott != null) tipOtts.push(node.ott);
    stack.push(...node.children);
  }
  const anchors = [...G].sort(compareCodeUnits);
  const tipIds = sortedUnique(tipOtts.map((ott) => `ott${ott}`)).filter((id) => !G.has(id));
  const lowest = new Map();
  const broken = {};
  const mapChunk = async (ids) => {
    let current = ids;
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await client.inducedSubtree([...anchors, ...current], { record: false });
        for (const [label, anchor] of tipChains(result.newick, G)) if (!lowest.has(label)) lowest.set(label, anchor);
        Object.assign(broken, result.broken);
        return;
      } catch (error) {
        if (!(error instanceof UnknownIdsError) || attempt >= 3) throw error;
        const unknown = new Set(Object.keys(error.unknown));
        if (anchors.some((id) => unknown.has(id))) throw error;
        log(`  S10 ${treeRef}: ${unknown.size} punte sconosciute al sintetico, escluse`);
        current = current.filter((id) => !unknown.has(id));
      }
    }
  };
  const inChunks = async () => {
    for (let i = 0; i < tipIds.length; i += 10_000) await mapChunk(tipIds.slice(i, i + 10_000));
  };
  if (anchors.length + tipIds.length > 50_000) await inChunks();
  else {
    try {
      await mapChunk(tipIds);
    } catch (error) {
      const tooLarge = error instanceof HttpStatusError && error.status === 413;
      const timedOut =
        error instanceof NetworkError && /abort|timeout/i.test(String(error.cause?.name ?? error.message));
      if (!tooLarge && !timedOut) throw error;
      await inChunks();
    }
  }
  const lowestOfTip = (ott) => lowest.get(tipSynthNode(ott, broken)) ?? null;
  return { exemplifiedText, cleanedText, snapshotText, snapshotSha256, replaced, unreliable, exemplified, lowestOfTip };
}

/**
 * One warning per source tree that the synthesis cites (it is a candidate of some claim) but whose files are gone
 * (404): it names the tree and every claim that loses its re-test. Such a tree still contests a claim where Open Tree
 * reports it in conflict (unverified), and no longer supports the others.
 */
export function unavailableTreeWarnings(sourceTrees, claims, tree) {
  const name = (id) => displayName(tree, id);
  const warnings = [];
  for (const treeRef of [...sourceTrees.keys()].sort(compareCodeUnits)) {
    if (!sourceTrees.get(treeRef).unavailable) continue;
    const lost = [...claims.values()]
      .filter((claim) => claim.candidates.includes(treeRef))
      .sort((a, b) => compareCodeUnits(a.id, b.id))
      .map(
        (claim) =>
          `${name(claim.contextId)} (${claim.contextId}) {${claim.X.map(name).join(', ')}}: ${
            claim.tier1.C1.has(treeRef) ? 'contestante non verificato' : 'sostegno perso'
          }`
      );
    const count = lost.length === 1 ? '1 affermazione' : `${lost.length} affermazioni`;
    warnings.push(
      `L’albero sorgente ${treeRef}, citato dalla sintesi, non è disponibile su files.opentreeoflife.org (404); ` +
        `perdono la sua verifica ${count}: ${lost.join('; ')}`
    );
  }
  return warnings;
}

/**
 * The evidence of a claim: its trees and their distinct studies. A study with trees on both sides (Zuntini et al.
 * 2024, whose gene trees disagree) counts on neither: it leaves both lists for `mixedStudies`, and its supporting
 * trees no longer vouch for sampling a unit (`unsampledUnits`), so the stroke rule weighs only the other studies.
 */
export function evidenceOf(claim) {
  const supportingTrees = claim.verdicts
    .filter((v) => v.verdict === 'supports')
    .map((v) => v.tree)
    .sort(compareCodeUnits);
  const contesting = claim.verdicts
    .filter((v) => v.verdict === 'contradicts' || v.verdict === 'unavailable')
    .map((v) => ({
      tree: v.tree,
      witness: v.witness ?? null,
      inside: v.inside ?? [],
      excluded: v.excluded ?? [],
      tier2: v.tier2
    }))
    .sort((a, b) => compareCodeUnits(a.tree, b.tree));
  const supportingAll = sortedUnique(supportingTrees.map(studyOf));
  const contestingAll = sortedUnique(contesting.map((c) => studyOf(c.tree)));
  const mixed = new Set(supportingAll.filter((study) => contestingAll.includes(study)));
  const counted = claim.verdicts.filter((v) => !mixed.has(studyOf(v.tree)));
  return {
    synthNodeIds: [...claim.pathNodes],
    supportingTrees,
    unsampledUnits: counted.some((v) => v.verdict === 'supports') ? unsampledUnits(counted, claim.placed) : [],
    contestingTrees: contesting,
    supportingStudies: supportingAll.filter((study) => !mixed.has(study)),
    contestingStudies: contestingAll.filter((study) => !mixed.has(study)),
    mixedStudies: [...mixed],
    candidateTrees: claim.candidates.length,
    uninformativeTrees: claim.verdicts.filter((v) => v.verdict === 'uninformative').length,
    silentTrees: claim.verdicts.filter((v) => v.verdict === 'silent').length
  };
}

/**
 * Names a set of synth anchors by poster taxa: the highest named nodes below `rootIds` (descending through anonymous
 * ones) whose anchors in `entries` (`{localId, synthNode}`) all lie in `labels`, then the owner of any anchor of the set
 * none of them holds (a taxon whose descendants sit elsewhere). Local pre-order.
 */
export function coveredTops(tree, rootIds, entries, labels) {
  const byLocal = new Map();
  for (const entry of entries) {
    const list = byLocal.get(entry.localId) ?? [];
    list.push(entry.synthNode);
    byLocal.set(entry.localId, list);
  }
  const covered = (id) => {
    const anchors = tree.subtreeNamed(id).flatMap((named) => byLocal.get(named) ?? []);
    return anchors.length > 0 && anchors.every((label) => labels.has(label));
  };
  const tops = (id) => (covered(id) && isNamed(tree.nodeById.get(id)) ? [id] : tree.children(id).flatMap(tops));
  const found = rootIds.flatMap(tops);
  const named = new Set(found.flatMap((id) => tree.subtreeNamed(id)));
  const order = new Map(rootIds.flatMap((id) => tree.subtree(id)).map((id, index) => [id, index]));
  const left = new Set(
    entries.filter((entry) => labels.has(entry.synthNode) && !named.has(entry.localId)).map((e) => e.localId)
  );
  const highest = [...left].filter((id) => {
    for (let up = tree.parentOf.get(id); up != null; up = tree.parentOf.get(up)) if (left.has(up)) return false;
    return true;
  });
  return [...found, ...highest.sort((a, b) => order.get(a) - order.get(b))];
}

export function countBy(items, keyOf) {
  const counts = {};
  for (const item of items) {
    const key = keyOf(item);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return Object.entries(counts)
    .sort(([a], [b]) => compareCodeUnits(a, b))
    .map(([key, n]) => `${key} ${n}`)
    .join(', ');
}
