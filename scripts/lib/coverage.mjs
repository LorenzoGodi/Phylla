// Child-set coverage: how many of a parent's children in the Open Tree Taxonomy the poster shows. Pure.
//
// A parent's local children are compared with its OTT children (the units) once the children that do not count are
// left out: fossils, hybrid and unplaced taxa, names of specimens, taxa the synthesis suppresses or finds empty and,
// above species rank, taxa known only to name lists (GBIF, IRMNG, WoRMS). A unit is represented when it holds at
// least one named node of a local child's subtree. A unit that the poster does not draw (no local node maps to it) is
// replaced by its own children when it has no rank (Core_Lamiales, the BOP clade: groupings OTT inserts between
// ranks), when it holds the nodes of two or more local children (the poster skips that level), or when it ranks above
// a local child's own taxon of the rank most units have (Apiineae, a suborder, over the family Apiaceae in Apiales).
import { compareCodeUnits } from './canonical-json.mjs';
import { isNamed } from './local-tree.mjs';
import {
  APG_SUNK,
  COVERAGE_FLAGS,
  NAME_LIST_SOURCES,
  POLICY,
  SPECIES_LEVEL_RANKS as SPECIES_LEVEL,
  TIP_RANKS
} from './policy.mjs';

/**
 * OTT flags that leave a child out of the count (`POLICY.coverage.excludedFlags`): the direct flags seen in the
 * ott3.7draft3 answers, `viral`, and `extinct_inherited`, which OTT also gives to fossils whose parent is living
 * (Annulites in Orchidaceae, Vojnovskyales in Acrogymnospermae). `incertae_sedis` is not among them: OTT places such
 * a child in the parent without knowing where below it, so it is one of the parent's members and counts (Potentilla,
 * Ivesia and Horkelia in Potentilleae, which NCBI leaves out of any subtribe; Rosa, Rubus and Filipendula in
 * Rosoideae, outside any tribe). Its `_inherited` variant says the same of an ancestor (every species of Rosa).
 * `sibling_higher`, `major_rank_conflict` and `tattered` describe the classification, not the taxon (a
 * `major_rank_conflict` child is suppressed from the synthesis, and leaves the count for that).
 */
export const NON_COMPARABLE_FLAGS = COVERAGE_FLAGS;

/**
 * Names of specimens or placeholders, not taxa, that OTT does not always flag: `Olea sp. 3 NFL-2010`, `Arachis aff.
 * cardenasii DAP-2004`, `Spermatophyta environmental sample`, `Carica hybr` (one per genus, from GBIF), the `Unkown`
 * genus of Poaceae and names with a slash, which are mixtures, crosses or either-or identifications
 * (`Avena sativa/Zea mays addition line`, `Solanum nigrum/americanum`).
 */
export const PLACEHOLDER_NAME = new RegExp(POLICY.coverage.placeholderName, 'i');

/**
 * A name with a hybrid sign (`Allium ×proliferum`, `Fragaria x ananassa`, `×Amarcrinum`, and OTT's nothogenera,
 * written with a leading `x `: `x Sorbaronia`): a cross, not a taxon to count, even when OTT does not flag it `hybrid`.
 * A hybrid without the sign in its name (Laburnum watereri, Larix czekanowskii) cannot be told from a species: that is
 * one reason species counts are not reliable (`countsReliable`).
 */
export const HYBRID_NAME = new RegExp(POLICY.coverage.hybridName);

const UNRANKED_TERMINAL = 'no rank - terminal';

/** OTT's ranks from the highest down, as far as this release uses them; an OTT rank not listed is not compared. */
const OTT_RANKS = [
  'domain',
  'superkingdom',
  'kingdom',
  'subkingdom',
  'infrakingdom',
  'superphylum',
  'superdivision',
  'phylum',
  'division',
  'subphylum',
  'subdivision',
  'infraphylum',
  'superclass',
  'class',
  'subclass',
  'infraclass',
  'superorder',
  'order',
  'suborder',
  'infraorder',
  'parvorder',
  'superfamily',
  'family',
  'subfamily',
  'supertribe',
  'tribe',
  'subtribe',
  'genus',
  'subgenus',
  'section',
  'subsection',
  'series',
  'subseries',
  'species group',
  'species subgroup',
  'species',
  'subspecies',
  'varietas',
  'variety',
  'forma'
];
const RANK_LEVEL = new Map(OTT_RANKS.map((rank, level) => [rank, level]));

/** Whether OTT rank `a` is above rank `b` (false when either is not a listed rank). */
export const rankAbove = (a, b) => RANK_LEVEL.has(a) && RANK_LEVEL.has(b) && RANK_LEVEL.get(a) < RANK_LEVEL.get(b);

/**
 * The rank a parent's units are divided at, among mixed ranks (`rankedCounts` entries): the highest that two units or
 * more share, since a rank only one unit has is an odd level, and lower ranks beside a higher one are mostly
 * incertae-sedis leftovers (eleven genera beside the seven subfamilies of Lamiaceae); else the rank most units have.
 */
export function principalRank(ranks) {
  const shared = ranks.filter(([rank, count]) => count >= 2 && RANK_LEVEL.has(rank));
  if (!shared.length) return ranks[0]?.[0] ?? null;
  return shared.reduce((best, entry) => (RANK_LEVEL.get(entry[0]) < RANK_LEVEL.get(best[0]) ? entry : best))[0];
}

/**
 * The rank most units have, by count; on a tie the highest rank, then the name (F2: the incertae-sedis genera beside
 * three subfamilies of Euphorbiaceae do not make it a family of genera). `counts`: `Map<rank, number>`. Returns the
 * ranked entries `[rank, count]`, the dominant one first.
 */
export function rankedCounts(counts) {
  const level = (rank) => RANK_LEVEL.get(rank) ?? OTT_RANKS.length;
  return [...counts].sort(([a, m], [b, n]) => n - m || level(a) - level(b) || compareCodeUnits(a, b));
}

export const COVERAGE_STATUSES = Object.freeze(['complete', 'partial', 'not_applicable', 'unknown']);
export const MISSING_EXAMPLES = 5;

/**
 * Whether OTT knows `taxon` only from its name lists (GBIF, IRMNG, WoRMS): no NCBI record and no curated source
 * (the Lamiales classification `study713` gives Core_Lamiales and Mazoideae). False when the sources are unknown.
 */
export function onlyInNameLists(taxon) {
  const sources = taxon.sources ?? [];
  return sources.length > 0 && sources.every((source) => NAME_LIST_SOURCES.has(source));
}

/**
 * Why an OTT child does not count, or null: its first non-comparable flag, `suppressed_from_synth`,
 * `unranked_terminal` (a leaf OTT could not rank: `Rosodae` in Rosoideae), `hybrid_name`, `placeholder_name` or
 * `no_ncbi_source`.
 *
 * `no_ncbi_source`: above species rank, a child known only to name lists (`onlyInNameLists`). In ott3.7draft3 these
 * are fossil families and genera that OTT does not flag `extinct` (Karkeniaceae and Umaltolepidaceae in Ginkgoales,
 * Laricopsis in Pinaceae, Ginkgoites in Ginkgoaceae), nothogenera, synonyms and misspellings (Sorbopyrus in
 * Rosaceae, Roulinia in Asparagaceae, Hyosciamus), animals GBIF files under their host plant (Scythris in Malvaceae)
 * and genera GBIF leaves directly in a family beside the subfamilies that hold them (82 in Orchidaceae, beside its
 * 5 subfamilies). The price is a few living genera NCBI lacks (Triceratella and Tapheocarpa in Commelinaceae), so a
 * total of genera can fall short. Species are exempt: most of OTT's species come from GBIF alone (see `coverageOf`).
 */
export function exclusionOf(taxon) {
  const flags = taxon.flags ?? [];
  const flag = NON_COMPARABLE_FLAGS.find((name) => flags.includes(name));
  if (flag) return flag;
  if (taxon.is_suppressed_from_synth) return 'suppressed_from_synth';
  if (taxon.rank === UNRANKED_TERMINAL) return 'unranked_terminal';
  if (HYBRID_NAME.test(taxon.name ?? '')) return 'hybrid_name';
  if (PLACEHOLDER_NAME.test(taxon.name ?? '')) return 'placeholder_name';
  if (!SPECIES_LEVEL.has(taxon.rank) && onlyInNameLists(taxon)) return 'no_ncbi_source';
  return null;
}

/**
 * Index over `taxon_info` projections with lineage (`projections.taxonNode`): the chain `[ott, parent, …, life]` of
 * every taxon they mention, the name, rank and flags of each, and the children of those asked with children.
 */
export function indexTaxa(nodes) {
  const chains = new Map();
  const info = new Map();
  const children = new Map();
  const note = (taxon) => {
    if (!info.has(taxon.ott_id)) info.set(taxon.ott_id, taxon);
  };
  for (const node of nodes) {
    const chain = [node.ott_id, ...node.lineage.map((ancestor) => ancestor.ott_id)];
    for (let i = 0; i < chain.length; i++) if (!chains.has(chain[i])) chains.set(chain[i], chain.slice(i));
    note(node);
    node.lineage.forEach(note);
    if (!node.children) continue;
    children.set(node.ott_id, node.children);
    for (const child of node.children) {
      note(child);
      if (!chains.has(child.ott_id)) chains.set(child.ott_id, [child.ott_id, ...chain]);
    }
  }
  return {
    chainOf: (ott) => chains.get(ott) ?? null,
    infoOf: (ott) => info.get(ott) ?? null,
    childrenOf: (ott) => children.get(ott) ?? null
  };
}

/**
 * The OTT taxa that stand for `id`'s local subtree: every mapped named node in it, `id` included, plus the type
 * family of a barren order (Vahliales → Vahliaceae, as in the anchors). `[{localId, ottId}]`, local pre-order.
 */
export function membersOf(tree, id, ottOf, extraOf = () => []) {
  return tree.subtree(id).flatMap((nodeId) => {
    if (!isNamed(tree.nodeById.get(nodeId))) return [];
    const own = ottOf(nodeId);
    const list = own != null ? [{ localId: nodeId, ottId: own }] : [];
    for (const ottId of extraOf(nodeId)) list.push({ localId: nodeId, ottId });
    return list;
  });
}

/** The highest mapped named nodes of `id`'s subtree (`id` itself when mapped). */
function topsOf(tree, id, ottOf) {
  const node = tree.nodeById.get(id);
  if (isNamed(node) && ottOf(id) != null) return [id];
  return tree.children(id).flatMap((child) => topsOf(tree, child, ottOf));
}

/**
 * OTT taxon of a named clade the name mapping leaves out (`lamiidi`, `Gimnosperme`): the lowest common ancestor in the
 * taxonomy of the highest mapped nodes below it, accepted only when it is none of them and holds no mapped node of the
 * seed outside the clade (other than the clade's ancestors). OTT has no superrosids, so the LCA of Saxifragales and
 * the rosids is Pentapetalae, which also holds Dilleniales: `superrosidi` stays without a taxon. Only clades are
 * identified this way: a Linnean name OTT lacks (Monsteroideae) may be wider than its members' LCA. The name of the
 * LCA is not checked (the twelve taxa found in ott3.7draft3 are the expected clades, Acrogymnospermae to
 * campanulids); since the LCA is the smallest taxon holding the poster's members, a clade whose OTT counterpart is
 * wider (with lineages the poster lacks outside that LCA) would read as complete.
 * Returns `{ottId}` or `{skip, lcaOttId, holds}`.
 */
export function identifyClade(tree, cladeId, ottOf, chainOf) {
  const children = tree.children(cladeId).filter((id) => topsOf(tree, id, ottOf).length);
  if (children.length < 2) return { skip: 'no_ott_mapping' };
  const tops = children.flatMap((id) => topsOf(tree, id, ottOf));
  const chains = tops.map((id) => {
    const chain = chainOf(ottOf(id));
    if (!chain) throw new Error(`Lignaggio OTT assente per ott${ottOf(id)} (${id})`);
    return chain;
  });
  const [first, ...rest] = chains;
  const lca = first.find((ott) => rest.every((chain) => chain.includes(ott))) ?? null;
  const own = tops.filter((id) => ottOf(id) === lca);
  const inside = new Set(
    [...tree.nodeById.keys()]
      .filter((id) => ottOf(id) != null && !tree.isWithin(id, cladeId) && !tree.isWithin(cladeId, id))
      .filter((id) => lca != null && chainOf(ottOf(id))?.includes(lca))
  );
  if (lca == null || own.length || inside.size) {
    // The highest of the foreign nodes the LCA holds (their descendants add nothing).
    const holds = [...inside].filter((id) => {
      for (let up = tree.parentOf.get(id); up != null; up = tree.parentOf.get(up)) if (inside.has(up)) return false;
      return true;
    });
    return { skip: 'no_exclusive_ott_taxon', lcaOttId: lca, holds: [...own, ...holds.sort(compareCodeUnits)] };
  }
  return { ottId: lca };
}

/**
 * Coverage of one local parent. `ctx`:
 *  - `tree`; `ottOf(localId)` and `skipOf(localId)` (the S2 mapping); `extraOf(localId)` (type families);
 *    `identified` (Map of `identifyClade` results);
 *  - `taxa` (`indexTaxa`); `synthOf(ott)`: undefined until asked, then `{state: 'in_synth'|'broken'|'absent',
 *    numTips}` from `node_info`.
 * Returns `{record, detail, needs: {children: ott[], synth: ott[]}}`. While `needs` is not empty the result is
 * provisional: the caller fetches those taxa with their children, or their synth state, and asks again.
 */
export function coverageOf(parentId, ctx) {
  const { tree } = ctx;
  const node = tree.nodeById.get(parentId);
  const childIds = tree.children(parentId);
  const needs = { children: [], synth: [] };
  const done = (record, detail = {}) => ({ record, detail, needs });
  if (node.kind === 'branch') return done({ status: 'complete', reason: 'local_clade' });
  if (TIP_RANKS.has(node.rank)) return done({ status: 'not_applicable', reason: 'infraspecific_children' });
  const mapped = ctx.ottOf(parentId);
  const identity = mapped == null ? ctx.identified.get(parentId) : null;
  const parentOtt = mapped ?? identity?.ottId ?? null;
  if (parentOtt == null) {
    if (identity?.skip === 'no_exclusive_ott_taxon') {
      const lca = identity.lcaOttId;
      return done(
        { status: 'unknown', reason: identity.skip },
        { lca: lca == null ? null : { ottId: lca, name: ctx.taxa.infoOf(lca)?.name ?? null }, holds: identity.holds }
      );
    }
    return done({ status: 'unknown', reason: ctx.skipOf(parentId) ?? 'no_ott_mapping' });
  }
  const { chainOf, infoOf, childrenOf } = ctx.taxa;
  const detail = {
    ottId: parentOtt,
    ottName: infoOf(parentOtt)?.name ?? null,
    via: mapped != null ? 'mapping' : 'descendant_lca'
  };
  if (!childrenOf(parentOtt)) {
    needs.children.push(parentOtt);
    return done(null, detail);
  }

  const chainFor = (ottId) => {
    const chain = chainOf(ottId);
    if (!chain) throw new Error(`Lignaggio OTT assente per ott${ottId}`);
    return chain;
  };
  // Units: the comparable OTT children, intermediate ones replaced by their own children.
  const units = new Set();
  // The child record of each unit (with its sources), which `infoOf` may lack when the unit was also asked for itself.
  const unitInfo = new Map();
  // A unit by its name here: the APG IV name of a sunk family (Scilloideae), OTT's otherwise.
  const named = (ottId) => ({ ottId, name: unitInfo.get(ottId)?.name ?? infoOf(ottId)?.name ?? null });
  const expanded = new Set();
  // Units APG IV sinks: the unit that absorbs each (null when it is not a unit of the parent).
  const sunk = new Map();
  const excluded = new Map();
  const exclude = (why) => excluded.set(why, (excluded.get(why) ?? 0) + 1);
  const addChildrenOf = (ott) => {
    for (const child of childrenOf(ott)) {
      const why = exclusionOf(child);
      if (why) exclude(why);
      else {
        units.add(child.ott_id);
        unitInfo.set(child.ott_id, child);
      }
    }
  };
  addChildrenOf(parentOtt);
  // R4: a family APG IV sinks into this one counts among its units, under the name it has here (Hyacinthaceae is
  // Scilloideae in Asparagaceae; Laxmanniaceae is the Lomandroideae OTT already lists), or as its own OTT children when
  // the table names none. OTT keeps it beside this family, among the children of the taxon above. `apgUnits` maps the
  // sunk family (null when its children stand for it) and those children to the unit they count for.
  const apgUnits = new Map();
  const parentName = infoOf(parentOtt)?.name;
  for (const [family, { into, as }] of APG_SUNK) {
    if (into !== parentName) continue;
    const above = chainFor(parentOtt)[1];
    if (!childrenOf(above)) {
      needs.children.push(above);
      return done(null, detail);
    }
    const taxon = childrenOf(above).find((child) => child.name === family);
    if (!taxon || exclusionOf(taxon)) continue;
    if (as == null) {
      if (!childrenOf(taxon.ott_id)) {
        needs.children.push(taxon.ott_id);
        return done(null, detail);
      }
      apgUnits.set(taxon.ott_id, null);
      for (const child of childrenOf(taxon.ott_id)) {
        const why = exclusionOf(child);
        if (why) exclude(why);
        else {
          units.add(child.ott_id);
          unitInfo.set(child.ott_id, child);
          apgUnits.set(child.ott_id, child.ott_id);
        }
      }
      continue;
    }
    const same = [...units].find((unit) => unitInfo.get(unit).name === as);
    if (same != null) apgUnits.set(taxon.ott_id, same);
    else {
      units.add(taxon.ott_id);
      unitInfo.set(taxon.ott_id, { ...taxon, name: as, rank: 'subfamily' });
      apgUnits.set(taxon.ott_id, taxon.ott_id);
    }
  }
  const members = new Map(childIds.map((id) => [id, membersOf(tree, id, ctx.ottOf, ctx.extraOf)]));
  // OTT taxa the poster draws below the parent: a unit that is one of them stays whole.
  const drawn = new Set();
  for (const id of tree.subtree(parentId).slice(1)) {
    const ott = ctx.ottOf(id) ?? ctx.identified.get(id)?.ottId;
    if (ott != null) drawn.add(ott);
  }
  // Where a member sits: in a unit, under a child that does not count, outside the parent, or on the parent itself
  // (`same`: OTT merges the two local ranks; never seen in ott3.7draft3), which leaves the child without a unit of
  // its own, as if it had no OTT taxon.
  const positionOf = (ottId) => {
    const chain = chainFor(ottId);
    // In a family APG IV sinks into the parent, beside it in OTT.
    const apg = chain.find((ott) => apgUnits.has(ott));
    if (apg != null) {
      const unit = apgUnits.get(apg);
      return unit != null && units.has(unit) ? { kind: 'unit', unit } : { kind: 'excluded', under: apg };
    }
    const at = chain.indexOf(parentOtt);
    if (at < 0) return { kind: 'outside' };
    if (at === 0) return { kind: 'same' };
    for (let k = 0; k < at; k++) {
      if (units.has(chain[k])) return { kind: 'unit', unit: chain[k] };
      if (sunk.get(chain[k]) != null) return { kind: 'unit', unit: sunk.get(chain[k]) };
      if (sunk.has(chain[k])) return { kind: 'excluded', under: chain[k] };
    }
    const k = chain.findIndex(
      (ott, index) => index < at && (chain[index + 1] === parentOtt || expanded.has(chain[index + 1]))
    );
    return { kind: 'excluded', under: chain[k] };
  };
  for (;;) {
    const holders = new Map();
    for (const [childId, list] of members) {
      for (const member of list) {
        const position = positionOf(member.ottId);
        if (position.kind !== 'unit') continue;
        const set = holders.get(position.unit) ?? new Set();
        set.add(childId);
        holders.set(position.unit, set);
      }
    }
    // F2: the rank most units have, when strictly more units have it than any other; a unit ranked above the own taxon
    // of a local child of that rank stands between the parent and the level it counts (Apiineae over Apiaceae).
    const rankCounts = new Map();
    for (const unit of units) {
      const rank = unitInfo.get(unit).rank ?? 'no rank';
      rankCounts.set(rank, (rankCounts.get(rank) ?? 0) + 1);
    }
    const [first, next] = rankedCounts(rankCounts);
    const level = !first || (next && next[1] === first[1]) ? null : first[0];
    const above = new Set();
    for (const childId of childIds) {
      const own = ctx.ottOf(childId);
      if (own == null || infoOf(own)?.rank !== level) continue;
      const position = positionOf(own);
      if (position.kind === 'unit' && position.unit !== own && rankAbove(unitInfo.get(position.unit).rank, level))
        above.add(position.unit);
    }
    const toExpand = [...units]
      .filter((unit) => !drawn.has(unit) && !apgUnits.has(unit))
      .filter((unit) => unitInfo.get(unit).rank === 'no rank' || (holders.get(unit)?.size ?? 0) >= 2 || above.has(unit))
      .sort((a, b) => a - b);
    if (!toExpand.length) break;
    const missing = toExpand.filter((unit) => !childrenOf(unit));
    if (missing.length) {
      needs.children.push(...missing);
      return done(null, detail);
    }
    for (const unit of toExpand) {
      units.delete(unit);
      expanded.add(unit);
      addChildrenOf(unit);
    }
  }
  // A unit above species rank that the synthesis prunes, or keeps without tips, has nothing that counts inside.
  const speciesLevel = (unit) => SPECIES_LEVEL.has(unitInfo.get(unit).rank);
  const unknownSynth = [...units].filter((unit) => !speciesLevel(unit) && ctx.synthOf(unit) === undefined);
  if (unknownSynth.length) {
    needs.synth.push(...unknownSynth.sort((a, b) => a - b));
    return done(null, detail);
  }
  for (const unit of [...units]) {
    const synth = speciesLevel(unit) ? null : ctx.synthOf(unit);
    if (synth && (synth.state === 'absent' || (synth.state === 'in_synth' && !synth.numTips))) {
      units.delete(unit);
      exclude('empty_in_synth');
    }
  }
  // A family APG IV sinks into a sibling is part of it, not a unit of its own (Hyacinthaceae in Asparagaceae, Leeaceae
  // in Vitaceae); a local child it holds counts for the family that absorbs it.
  const unitByName = new Map([...units].map((unit) => [unitInfo.get(unit).name, unit]));
  for (const unit of [...units]) {
    const info = unitInfo.get(unit);
    const into = info.rank === 'family' ? APG_SUNK.get(info.name)?.into : undefined;
    if (into === undefined) continue;
    units.delete(unit);
    sunk.set(unit, unitByName.get(into) ?? null);
    exclude('apg_sunk');
  }

  // Where each local child lands. R3: a child counts for one unit, its own OTT taxon's when that lies in a unit; its
  // members decide only when it does not (an OTT container, as for Pinopsida, or a child without a taxon of its own).
  const represented = new Set();
  const heldBy = new Map();
  // The local children each represented unit counts, in local order.
  const countedBy = new Map();
  const outsideChildIds = [];
  const excludedChildIds = [];
  const unmatchedChildIds = [];
  const children = {};
  for (const childId of childIds) {
    const list = members.get(childId);
    const hit = new Set();
    const strays = [];
    const under = [];
    for (const member of list) {
      const position = positionOf(member.ottId);
      if (position.kind === 'unit') {
        hit.add(position.unit);
        const held = heldBy.get(position.unit) ?? [];
        held.push(member.localId);
        heldBy.set(position.unit, held);
      } else if (position.kind === 'excluded') under.push({ ...member, under: position.under });
      else strays.push({ ...member, position: position.kind });
    }
    const own = ctx.ottOf(childId);
    const ownPosition = own == null ? null : positionOf(own);
    const counted = ownPosition?.kind === 'unit' ? new Set([ownPosition.unit]) : hit;
    for (const unit of counted) {
      represented.add(unit);
      countedBy.set(unit, [...(countedBy.get(unit) ?? []), childId]);
    }
    if (!list.length) unmatchedChildIds.push(childId);
    else if (hit.size) {
      // Placed in a unit: counted.
    } else if (under.length) excludedChildIds.push(childId);
    else if (strays.every((stray) => stray.position === 'same')) unmatchedChildIds.push(childId);
    else outsideChildIds.push(childId);
    const entry = { units: [...counted].sort((a, b) => a - b).map(named) };
    const besides = [...hit].filter((unit) => !counted.has(unit)).sort((a, b) => a - b);
    if (besides.length) entry.alsoHolding = besides.map(named);
    if (under.length) entry.excludedMembers = under;
    if (strays.length) entry.strayMembers = strays;
    children[childId] = entry;
  }
  // Two local children counted for one unit: OTT lumps groups the poster keeps apart (OTT does not know
  // Zamioculcadoideae, and files Zamioculcas in its Aroideae, the unit of the poster's Aroideae too). The units then
  // follow OTT's circumscription, not the poster's cards: `represented` counts fewer units than the cards it stands
  // for, and the missing units are OTT's. The record names the children each such unit lumps (`mergedChildIds`).
  const merged = [...countedBy]
    .filter(([, ids]) => ids.length >= 2)
    .map(([unit, ids]) => {
      const { name } = named(unit);
      if (!name) throw new Error(`Nome OTT assente per ott${unit}, che riunisce ${ids.join(', ')}`);
      return [name, ids];
    })
    .sort(([a], [b]) => compareCodeUnits(a, b));
  // A unit that holds poster members only of children counted for another unit is OTT's synonymy, not a group the
  // poster leaves out (Pisum, for Lathyrus oleraceus = Pisum sativum in the Lathyrus of Fabeae): it is part of the unit
  // those children count for, neither counted nor missing.
  const sunkIntoCounted = [];
  for (const unit of [...units]) {
    if (represented.has(unit) || !heldBy.has(unit)) continue;
    units.delete(unit);
    exclude('held_by_child_counted_elsewhere');
    sunkIntoCounted.push({ ...named(unit), localIds: heldBy.get(unit) });
  }

  // A unit the poster draws outside the parent is never missing: the poster shows it, elsewhere (OTT's Monstereae
  // holds the genus Spathiphyllum, which the poster keeps in Spathiphylleae). It does not count either. The poster node
  // must be the unit itself: one OTT files inside a wider unit leaves the rest of that unit missing (OTT puts
  // Zamioculcas in Caladieae, yet Caladium and its relatives are not in the poster).
  const shownElsewhere = [];
  const elsewhere = new Map();
  for (const id of tree.nodeById.keys()) {
    if (!isNamed(tree.nodeById.get(id)) || tree.isWithin(id, parentId) || tree.isWithin(parentId, id)) continue;
    for (const ott of [ctx.ottOf(id), ...ctx.extraOf(id)])
      if (ott != null && !elsewhere.has(ott)) elsewhere.set(ott, id);
  }
  for (const unit of [...units]) {
    if (represented.has(unit) || !elsewhere.has(unit)) continue;
    units.delete(unit);
    exclude('shown_elsewhere');
    shownElsewhere.push({ ...named(unit), localId: elsewhere.get(unit) });
  }
  const total = units.size;
  const common = {
    ...detail,
    expanded: [...expanded].sort((a, b) => a - b).map((ott) => ({ ...named(ott), rank: infoOf(ott)?.rank ?? null })),
    excluded: sortedEntries(excluded)
  };
  if (!total) return done({ status: 'unknown', reason: 'no_comparable_children' }, { ...common, children });
  const count = represented.size;
  const rankCounts = new Map();
  for (const unit of units) {
    const rank = unitInfo.get(unit).rank ?? 'no rank';
    rankCounts.set(rank, (rankCounts.get(rank) ?? 0) + 1);
  }
  const ranks = rankedCounts(rankCounts);
  // The largest missing units first: those above species rank by their synth tips, then single species, those with
  // a source beyond the name lists first; the name breaks ties. For a taxon the synthesis breaks, `node_info` counts
  // the tips of its MRCA, an upper bound: big broken groups (Panicoideae, Rhamnaceae) still come first, at the price
  // of a small one now and then (Schlegeliaceae).
  const missing = [...units]
    .filter((unit) => !represented.has(unit))
    .map((unit) => {
      const info = unitInfo.get(unit);
      const species = speciesLevel(unit);
      const synth = species ? null : ctx.synthOf(unit);
      return {
        ottId: unit,
        name: info.name ?? `ott${unit}`,
        rank: info.rank ?? null,
        numTips: species ? 1 : synth.numTips,
        synthState: species ? null : synth.state,
        sources: info.sources ?? []
      };
    })
    .sort((a, b) => {
      const species = Number(a.synthState == null) - Number(b.synthState == null);
      const listed = Number(onlyInNameLists(a)) - Number(onlyInNameLists(b));
      return species || b.numTips - a.numTips || listed || compareCodeUnits(a.name, b.name) || a.ottId - b.ottId;
    });
  // Species known only to name lists cannot show that a parent is partial: in ott3.7draft3 they are mostly fossils,
  // synonyms and variant spellings from GBIF (103 of Ginkgo's 104 species, the five beside Carica papaya), but also
  // living species NCBI lacks, so they cannot show it complete either.
  const unverified = missing.filter((unit) => unit.synthState == null && onlyInNameLists(unit)).length;
  let status;
  let reason;
  if (count === total) status = 'complete';
  else if (count + unmatchedChildIds.length >= total) {
    status = 'unknown';
    reason = 'unmatched_children';
  } else if (unverified === missing.length) {
    status = 'unknown';
    reason = 'unverified_species';
  } else status = 'partial';

  const record = { status };
  if (reason) record.reason = reason;
  record.represented = count;
  record.total = total;
  record.childRank = ranks[0][0];
  if (ranks.length > 1) record.ranks = Object.fromEntries(ranks);
  // F2: of mixed ranks, the examples are units of the parent's principal rank (`principalRank`): no incertae-sedis
  // genus beside subfamilies. An example never claims the list is whole: the app says "tra i mancanti".
  const principal = principalRank(ranks);
  const examples = ranks.length > 1 ? missing.filter((unit) => (unit.rank ?? 'no rank') === principal) : missing;
  if (examples.length) record.missingExamples = examples.slice(0, MISSING_EXAMPLES).map((unit) => unit.name);
  if (outsideChildIds.length) {
    record.outsideChildIds = outsideChildIds;
    // Where OTT files each of them: the parent of the child's own taxon (Pisum for Lathyrus oleraceus, which OTT
    // knows as Pisum sativum), or of its first member placed outside.
    record.outsideIn = Object.fromEntries(
      outsideChildIds.map((childId) => {
        const strays = children[childId].strayMembers.filter((stray) => stray.position === 'outside');
        const member = strays.find((stray) => stray.localId === childId) ?? strays[0];
        const up = chainFor(member.ottId)[1];
        // The lineage names every ancestor; a bare id would reach the Inspector as a name.
        const name = infoOf(up)?.name;
        if (!name) throw new Error(`Nome OTT assente per ott${up}, che contiene ${childId}`);
        return [childId, name];
      })
    );
  }
  if (excludedChildIds.length) record.excludedChildIds = excludedChildIds;
  if (unmatchedChildIds.length) record.unmatchedChildIds = unmatchedChildIds;
  // OTT's species lists hold synonyms, variants and hybrids without a sign (Larix dahurica beside L. gmelinii, Laburnum
  // watereri): a count of missing species is not reliable, so the record says so and the app shows neither the ratio
  // nor the examples. The status stays: the poster does leave species out.
  if (count < total && SPECIES_LEVEL.has(record.childRank)) record.countsReliable = false;
  // Nothing represented because OTT files the poster's children elsewhere (Lathyrus oleraceus, Philodendreae): the
  // disagreement leads, not "0 of N".
  if (count === 0 && outsideChildIds.length) record.representedElsewhere = true;
  // OTT lumps poster children into one unit: the ratio and the missing units are OTT's, not the cards' (Araceae).
  if (merged.length) record.mergedChildIds = Object.fromEntries(merged);
  return done(record, {
    ...common,
    ...(shownElsewhere.length ? { shownElsewhere } : {}),
    ...(sunkIntoCounted.length ? { sunkIntoCounted } : {}),
    missing: missing.length,
    unverifiedMissing: unverified,
    missingExamples: missing.slice(0, MISSING_EXAMPLES),
    children
  });
}

const sortedEntries = (map) => Object.fromEntries([...map].sort(([a], [b]) => compareCodeUnits(a, b)));
