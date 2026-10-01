// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  HYBRID_NAME,
  PLACEHOLDER_NAME,
  coverageOf,
  exclusionOf,
  identifyClade,
  indexTaxa,
  membersOf,
  onlyInNameLists
} from './coverage.mjs';
import { buildLocalTree } from './local-tree.mjs';

// ---------- a small world ----------
// Local: Ordo (ott 10) ─ Fama (11), Famb (12), #x ─ Famc (13), Famd (14); Genus (20) ─ Species a (21), Species b ?
//        Cladus (no OTT) ─ Ordo, Altro (30)
// OTT:   root 1 ─ Superclado 2 (no rank) ─ Ordo 10 ─ Fama 11, Famb 12, Subordo 15 (suborder) ─ Famc 13, Famd 14,
//        Fame 16, Fossilaceae 17 (extinct); Genus 20 ─ Species a 21, Species c 22, Species d 23; Altro 30 under 1.
const taxa = {
  1: { name: 'root', rank: 'no rank' },
  2: { name: 'Superclado', rank: 'no rank', parent: 1 },
  10: { name: 'Ordo', rank: 'order', parent: 2 },
  11: { name: 'Fama', rank: 'family', parent: 10 },
  12: { name: 'Famb', rank: 'family', parent: 10 },
  15: { name: 'Subordo', rank: 'suborder', parent: 10 },
  13: { name: 'Famc', rank: 'family', parent: 15 },
  14: { name: 'Famd', rank: 'family', parent: 15 },
  16: { name: 'Fame', rank: 'family', parent: 10 },
  17: { name: 'Fossilaceae', rank: 'family', parent: 10, flags: ['extinct'] },
  20: { name: 'Genus', rank: 'genus', parent: 2 },
  21: { name: 'Genus a', rank: 'species', parent: 20 },
  22: { name: 'Genus c', rank: 'species', parent: 20 },
  23: { name: 'Genus d', rank: 'species', parent: 20 },
  30: { name: 'Altro', rank: 'order', parent: 1 }
};
const taxonOf = (ott) => ({ ott_id: ott, name: taxa[ott].name, rank: taxa[ott].rank, flags: taxa[ott].flags ?? [] });
/** Runs `run` with some taxa of the world replaced (or removed, when `null`), then restores them. */
const withTaxa = (patch, run) => {
  const saved = Object.fromEntries(Object.keys(patch).map((ott) => [ott, taxa[ott]]));
  const apply = (entries) => {
    for (const [ott, taxon] of Object.entries(entries)) {
      if (taxon) taxa[ott] = taxon;
      else delete taxa[ott];
    }
  };
  apply(patch);
  try {
    return run();
  } finally {
    apply(saved);
  }
};
const nodeOf = (ott, children = false) => {
  const lineage = [];
  for (let up = taxa[ott].parent; up != null; up = taxa[up].parent) lineage.push(taxonOf(up));
  const node = { ...taxonOf(ott), lineage };
  if (children) {
    node.children = Object.keys(taxa)
      .map(Number)
      .filter((id) => taxa[id].parent === ott)
      .map((id) => ({ ...taxonOf(id), sources: taxa[id].sources ?? ['ncbi'] }));
  }
  return node;
};
const local = (id, name, rank, kind = 'taxon') => ({ id, kind, rank, canonicalName: name });
const seed = {
  nodes: [
    local('cladus', 'Cladus', 'clade', 'clade'),
    local('ordo', 'Ordo', 'ordine'),
    local('fama', 'Fama', 'famiglia'),
    local('famb', 'Famb', 'famiglia'),
    { id: 'x', kind: 'branch', rank: null, canonicalName: null },
    local('famc', 'Famc', 'famiglia'),
    local('famd', 'Famd', 'famiglia'),
    local('genus', 'Genus', 'genere'),
    local('sa', 'Genus a', 'specie'),
    local('sb', 'Genus b', 'specie'),
    local('ssp', 'Genus a subsp. a', 'sottospecie'),
    local('altro', 'Altro', 'ordine')
  ],
  placements: [
    ['ordo', 'cladus'],
    ['altro', 'cladus'],
    ['fama', 'ordo'],
    ['famb', 'ordo'],
    ['x', 'ordo'],
    ['famc', 'x'],
    ['famd', 'x'],
    ['genus', 'ordo'],
    ['sa', 'genus'],
    ['sb', 'genus'],
    ['ssp', 'sa']
  ].map(([childId, parentId], order) => ({ id: `pl-${childId}`, childId, parentId, order, status: 'active' }))
};
const tree = buildLocalTree(seed);
const OTT = { ordo: 10, fama: 11, famb: 12, famc: 13, famd: 14, genus: 20, sa: 21, altro: 30 };
const ottOf = (id) => OTT[id] ?? null;

/** Runs `coverageOf` to the end, loading what it asks for; returns the result and the rounds of needs. */
function measure(parentId, { ott = ottOf, loaded = [10, 11, 12, 13, 14, 20, 21, 30], synth = {}, identified } = {}) {
  const nodes = new Map(loaded.map((id) => [id, nodeOf(id, [10, 20].includes(id))]));
  const synthState = new Map();
  const rounds = [];
  for (;;) {
    const ctx = {
      tree,
      ottOf: ott,
      skipOf: () => 'no_ott_mapping',
      extraOf: () => [],
      identified: identified ?? new Map(),
      taxa: indexTaxa([...nodes.values()]),
      synthOf: (id) => synthState.get(id)
    };
    const result = coverageOf(parentId, ctx);
    if (!result.needs.children.length && !result.needs.synth.length) return { ...result, rounds };
    rounds.push(result.needs);
    for (const id of result.needs.children) nodes.set(id, nodeOf(id, true));
    for (const id of result.needs.synth) synthState.set(id, synth[id] ?? { state: 'in_synth', numTips: 10 * id });
  }
}

describe('esclusione dei figli OTT', () => {
  it('fossili ed esclusi dalla sintesi no; incertae sedis e flag della classificazione sì', () => {
    expect(exclusionOf({ name: 'Fossilaceae', rank: 'family', flags: ['extinct'] })).toBe('extinct');
    // A fossil whose parent in OTT is living.
    expect(exclusionOf({ name: 'Annulites', rank: 'genus', flags: ['extinct_inherited'] })).toBe('extinct_inherited');
    // Incertae sedis: in the parent, place below it unknown. Rosa is a genus of Rosoideae outside any tribe.
    expect(exclusionOf({ name: 'Rosa', rank: 'genus', flags: ['incertae_sedis'], sources: ['ncbi'] })).toBeNull();
    expect(exclusionOf({ name: 'Rosa canina', rank: 'species', flags: ['incertae_sedis_inherited'] })).toBeNull();
    expect(exclusionOf({ name: 'Vitales', rank: 'order', flags: ['sibling_higher'] })).toBeNull();
    expect(
      exclusionOf({ name: 'Ginkgodium', rank: 'genus', flags: ['major_rank_conflict'], is_suppressed_from_synth: true })
    ).toBe('suppressed_from_synth');
  });

  it('terminali senza rango, esemplari, segnaposto e nomi con la barra', () => {
    expect(exclusionOf({ name: 'Rosodae', rank: 'no rank - terminal' })).toBe('unranked_terminal');
    for (const name of [
      'Olea sp. 3 NFL-2010',
      'Arachis aff. cardenasii DAP-2004',
      'Carica hybr',
      'Unkown',
      'Avena sativa/Zea mays addition line',
      'Solanum nigrum/americanum'
    ])
      expect(exclusionOf({ name, rank: 'species' }), name).toBe('placeholder_name');
    expect(PLACEHOLDER_NAME.test('Spermatophyta environmental sample')).toBe(true);
    expect(PLACEHOLDER_NAME.test('Hybridella')).toBe(false);
    expect(PLACEHOLDER_NAME.test('Ficus gracilis Pittier, 1944')).toBe(false);
  });

  it('nomi con il segno di ibrido, anche senza il flag hybrid; un ibrido senza segno resta', () => {
    for (const [name, rank] of [
      ['Allium ×proliferum', 'species'],
      ['Fragaria x ananassa', 'species'],
      ['×Amarcrinum', 'genus'],
      // OTT writes a nothogenus with a leading `x `.
      ['x Sorbaronia', 'genus'],
      ['x Hesperotropsis', 'genus'],
      ['Actinidia chinensis x Actinidia arguta', 'species']
    ])
      expect(exclusionOf({ name, rank, sources: ['ncbi'] }), name).toBe('hybrid_name');
    // Laburnum watereri is a hybrid OTT names without the sign: nothing tells it from a species.
    expect(exclusionOf({ name: 'Laburnum watereri', rank: 'species', sources: ['ncbi'] })).toBeNull();
    expect(HYBRID_NAME.test('Malus xiaojinensis')).toBe(false);
    expect(HYBRID_NAME.test('Xanthorrhoea')).toBe(false);
    expect(HYBRID_NAME.test('xanthorrhoeoides')).toBe(false);
  });

  it('solo nelle liste di nomi (GBIF, IRMNG, WoRMS): escluso sopra la specie, non per le specie né senza fonti', () => {
    expect(exclusionOf({ name: 'Ginkgoites', rank: 'genus', sources: ['gbif'] })).toBe('no_ncbi_source');
    expect(exclusionOf({ name: 'Karkeniaceae', rank: 'family', sources: ['gbif', 'irmng'] })).toBe('no_ncbi_source');
    expect(exclusionOf({ name: 'Hyosciamus', rank: 'genus', sources: ['gbif', 'irmng', 'worms'] })).toBe(
      'no_ncbi_source'
    );
    // A curated source counts like NCBI: Mazoideae comes from the Lamiales classification alone.
    expect(exclusionOf({ name: 'Mazoideae', rank: 'tribe', sources: ['study713'] })).toBeNull();
    expect(exclusionOf({ name: 'Potentilla', rank: 'genus', sources: ['gbif', 'irmng', 'ncbi', 'worms'] })).toBeNull();
    expect(exclusionOf({ name: 'Salvia excelsa', rank: 'species', sources: ['gbif'] })).toBeNull();
    expect(exclusionOf({ name: 'Famx', rank: 'family' })).toBeNull();
    expect(onlyInNameLists({ sources: ['gbif', 'irmng'] })).toBe(true);
    expect(onlyInNameLists({ sources: ['gbif', 'ncbi'] })).toBe(false);
    expect(onlyInNameLists({ sources: [] })).toBe(false);
  });
});

describe('taxa e membri', () => {
  it('indexTaxa ricostruisce le catene dai lignaggi e dai figli', () => {
    const index = indexTaxa([nodeOf(10, true)]);
    expect(index.chainOf(10)).toEqual([10, 2, 1]);
    expect(index.chainOf(15)).toEqual([15, 10, 2, 1]);
    expect(index.chainOf(13)).toBeNull();
    expect(index.childrenOf(10).map((child) => child.ott_id)).toEqual([11, 12, 15, 16, 17]);
    expect(index.infoOf(2).name).toBe('Superclado');
  });

  it('i membri di un figlio sono i nodi nominati mappati del suo sottoalbero, più le famiglie tipo', () => {
    expect(membersOf(tree, 'x', ottOf)).toEqual([
      { localId: 'famc', ottId: 13 },
      { localId: 'famd', ottId: 14 }
    ]);
    expect(membersOf(tree, 'altro', ottOf, (id) => (id === 'altro' ? [31] : []))).toEqual([
      { localId: 'altro', ottId: 30 },
      { localId: 'altro', ottId: 31 }
    ]);
  });
});

describe('taxon OTT di un clade senza nome in OTT', () => {
  const chains = indexTaxa([10, 11, 12, 13, 14, 20, 21, 30].map((id) => nodeOf(id))).chainOf;

  it('il LCA dei membri più alti, se non contiene altri nodi del poster', () => {
    // Cladus: Ordo and Altro meet at the root, which holds nothing else of the poster.
    expect(identifyClade(tree, 'cladus', ottOf, chains)).toEqual({ ottId: 1 });
  });

  it('rifiutato quando il LCA è uno dei membri o contiene altri nodi', () => {
    const noAltro = (id) => (id === 'altro' ? 11 : ottOf(id));
    // Altro mapped inside Ordo: the LCA is Ordo itself.
    expect(identifyClade(tree, 'cladus', noAltro, chains)).toMatchObject({
      skip: 'no_exclusive_ott_taxon',
      lcaOttId: 10,
      holds: ['ordo']
    });
    // An anonymous clade inside Ordo whose members' LCA (Subordo) would also hold Fama, mapped inside it.
    const famaInside = (id) => (id === 'fama' ? 13 : ottOf(id));
    const withChains = indexTaxa([10, 11, 12, 13, 14, 20, 21, 30].map((id) => nodeOf(id)).concat(nodeOf(15))).chainOf;
    expect(identifyClade(tree, 'x', famaInside, withChains)).toMatchObject({
      skip: 'no_exclusive_ott_taxon',
      lcaOttId: 15
    });
    expect(identifyClade(tree, 'genus', ottOf, chains)).toEqual({ skip: 'no_ott_mapping' });
  });
});

describe('copertura di un genitore', () => {
  it('un clade anonimo è completo per costruzione; i figli infraspecifici non si misurano', () => {
    expect(measure('x').record).toEqual({ status: 'complete', reason: 'local_clade' });
    expect(measure('sa').record).toEqual({ status: 'not_applicable', reason: 'infraspecific_children' });
    expect(measure('cladus').record).toEqual({ status: 'unknown', reason: 'no_ott_mapping' });
  });

  it('chiede lo stato nel sintetico dei figli sopra la specie, poi misura; un figlio collocato altrove è elencato', () => {
    const result = measure('ordo');
    expect(result.rounds).toEqual([{ children: [], synth: [11, 12, 15, 16] }]);
    // Genus (20) is a local child of Ordo that OTT places outside it; Fossilaceae is extinct.
    expect(result.record).toEqual({
      status: 'partial',
      represented: 3,
      total: 4,
      childRank: 'family',
      ranks: { family: 3, suborder: 1 },
      missingExamples: ['Fame'],
      outsideChildIds: ['genus'],
      // Where OTT files Genus instead: the parent of its own taxon.
      outsideIn: { genus: 'Superclado' }
    });
    expect(result.detail.excluded).toEqual({ extinct: 1 });
    expect(result.detail.children.genus).toEqual({
      units: [],
      strayMembers: [
        { localId: 'genus', ottId: 20, position: 'outside' },
        { localId: 'sa', ottId: 21, position: 'outside' }
      ]
    });
  });

  it('un figlio OTT che contiene due figli locali senza essere uno di loro è sostituito dai suoi figli', () => {
    // Fama and Famb mapped inside Subordo: the poster skips that level.
    const result = measure('ordo', { ott: (id) => ({ fama: 13, famb: 14 })[id] ?? ottOf(id) });
    expect(result.rounds).toEqual([
      { children: [15], synth: [] },
      { children: [], synth: [11, 12, 13, 14, 16] }
    ]);
    expect(result.detail.expanded).toEqual([{ ottId: 15, name: 'Subordo', rank: 'suborder' }]);
    expect(result.record).toMatchObject({ status: 'partial', represented: 2, total: 5, childRank: 'family' });
    expect(result.record.missingExamples).toEqual(['Fame', 'Famb', 'Fama']);
    expect(result.detail.children.x.units.map((unit) => unit.name)).toEqual(['Famc', 'Famd']);
  });

  it('un figlio OTT di rango sopra il taxon di un figlio locale del rango prevalente è sostituito dai suoi figli', () => {
    // Fama mapped to Famc, inside Subordo (a suborder over a family, as Apiineae over Apiaceae); #x without taxa.
    const mapped = { fama: 13, famc: null, famd: null };
    const ott = (id) => (id in mapped ? mapped[id] : ottOf(id));
    const result = measure('ordo', { ott });
    expect(result.detail.expanded).toEqual([{ ottId: 15, name: 'Subordo', rank: 'suborder' }]);
    // Five families, not three and a suborder.
    expect(result.record).toMatchObject({ status: 'partial', represented: 2, total: 5, childRank: 'family' });
    expect(result.record.ranks).toBeUndefined();
    // With as many suborders as families there is no prevalent rank: nothing stands between.
    const tie = withTaxa({ 16: { ...taxa[16], rank: 'suborder' } }, () => measure('ordo', { ott }));
    expect(tie.detail.expanded).toEqual([]);
    expect(tie.record).toMatchObject({ represented: 2, total: 4, ranks: { suborder: 2, family: 2 } });
  });

  it('a ranghi misti, gli esempi sono del rango a cui OTT divide il genitore', () => {
    // Fame is a genus left in Ordo beside the families (incertae sedis): counted, but not an example; Famf is.
    const famf = { name: 'Famf', rank: 'family', parent: 10 };
    const result = withTaxa({ 16: { ...taxa[16], rank: 'genus' }, 18: famf }, () => measure('ordo'));
    expect(result.record).toEqual({
      status: 'partial',
      represented: 3,
      total: 5,
      childRank: 'family',
      ranks: { family: 3, genus: 1, suborder: 1 },
      missingExamples: ['Famf'],
      outsideChildIds: ['genus'],
      outsideIn: { genus: 'Superclado' }
    });
    // The audit keeps the largest missing units, whatever their rank.
    expect(result.detail.missingExamples.map((unit) => unit.name)).toEqual(['Famf', 'Fame']);
  });

  it('un gruppo che la tela disegna resta intero; uno vuoto nel sintetico non conta', () => {
    const drawn = measure('ordo', { ott: (id) => ({ fama: 13, famb: 14, famc: 15 })[id] ?? ottOf(id) });
    expect(drawn.detail.expanded).toEqual([]);
    expect(drawn.record).toMatchObject({ represented: 1, total: 4, ranks: { family: 3, suborder: 1 } });
    const empty = measure('ordo', { synth: { 16: { state: 'absent', numTips: 0 } } });
    expect(empty.record).toMatchObject({ status: 'complete', represented: 3, total: 3 });
    expect(empty.detail.excluded).toEqual({ empty_in_synth: 1, extinct: 1 });
  });

  it('un figlio senza taxon OTT: parziale se anche contandolo il conto non torna, altrimenti sconosciuto', () => {
    // Genus: Genus a is mapped, Genus b is not; OTT has three species.
    expect(measure('genus').record).toEqual({
      status: 'partial',
      represented: 1,
      total: 3,
      childRank: 'species',
      missingExamples: ['Genus c', 'Genus d'],
      unmatchedChildIds: ['sb'],
      // Species: OTT's lists hold synonyms and hybrids, so the ratio is not shown.
      countsReliable: false
    });
    withTaxa({ 23: null }, () =>
      expect(measure('genus').record).toMatchObject({ status: 'unknown', reason: 'unmatched_children', total: 2 })
    );
  });

  it('specie solo nelle liste di nomi: non bastano a dire parziale un genere, né completo', () => {
    // Genus c and Genus d known to GBIF alone (fossils or synonyms, as in Ginkgo): the count cannot decide.
    const gbif = (ott) => ({ ...taxa[ott], sources: ['gbif'] });
    const unverified = withTaxa({ 22: gbif(22), 23: gbif(23) }, () => measure('genus'));
    expect(unverified.record).toEqual({
      status: 'unknown',
      reason: 'unverified_species',
      represented: 1,
      total: 3,
      childRank: 'species',
      missingExamples: ['Genus c', 'Genus d'],
      unmatchedChildIds: ['sb'],
      countsReliable: false
    });
    expect(unverified.detail).toMatchObject({ missing: 2, unverifiedMissing: 2 });
    // One of them with an NCBI record is a missing species: partial, and it comes first among the examples.
    const partial = withTaxa({ 22: gbif(22) }, () => measure('genus'));
    expect(partial.record).toMatchObject({ status: 'partial', missingExamples: ['Genus d', 'Genus c'] });
    expect(partial.detail).toMatchObject({ missing: 2, unverifiedMissing: 1 });
  });

  it('un figlio incertae sedis nel genitore conta, e un figlio locale che vi cade è rappresentato', () => {
    // Famb is incertae sedis in Ordo (as Rosa in Rosoideae): a unit like the others, and Famb's local node holds it.
    const incertae = withTaxa({ 12: { ...taxa[12], flags: ['incertae_sedis'] } }, () => measure('ordo'));
    expect(incertae.record).toMatchObject({ status: 'partial', represented: 3, total: 4 });
    expect(incertae.detail.children.famb.units).toEqual([{ ottId: 12, name: 'Famb' }]);
    expect(incertae.detail.excluded).toEqual({ extinct: 1 });
  });

  it('un figlio con lo stesso taxon del genitore è senza taxon proprio, non fuori dal genitore', () => {
    const same = measure('ordo', { ott: (id) => (id === 'fama' ? 10 : ottOf(id)) });
    expect(same.record).toMatchObject({
      status: 'partial',
      represented: 2,
      total: 4,
      outsideChildIds: ['genus'],
      unmatchedChildIds: ['fama']
    });
    expect(same.detail.children.fama.strayMembers).toEqual([{ localId: 'fama', ottId: 10, position: 'same' }]);
  });

  it('un figlio collocato solo in un figlio OTT escluso non conta e viene elencato', () => {
    const inFossil = measure('ordo', {
      ott: (id) => (id === 'famb' ? 17 : ottOf(id)),
      loaded: [10, 11, 13, 14, 17, 20, 21, 30]
    });
    expect(inFossil.record.excludedChildIds).toEqual(['famb']);
    expect(inFossil.detail.children.famb.excludedMembers).toEqual([{ localId: 'famb', ottId: 17, under: 17 }]);
  });

  it('una famiglia che APG IV include in una sorella non conta da sola: i suoi membri contano per la sorella', () => {
    // Famb is Hyacinthaceae and Fama is Asparagaceae: APG IV sinks the first into the second.
    const sunk = withTaxa(
      {
        11: { name: 'Asparagaceae', rank: 'family', parent: 10 },
        12: { name: 'Hyacinthaceae', rank: 'family', parent: 10 }
      },
      () => measure('ordo')
    );
    expect(sunk.record).toMatchObject({ status: 'partial', represented: 2, total: 3, missingExamples: ['Fame'] });
    expect(sunk.detail.excluded).toEqual({ apg_sunk: 1, extinct: 1 });
    expect(sunk.detail.children.famb.units).toEqual([{ ottId: 11, name: 'Asparagaceae' }]);
    // Without the family that absorbs it among the units, a local child in the sunk family does not count.
    const alone = withTaxa({ 12: { name: 'Leeaceae', rank: 'family', parent: 10 } }, () => measure('ordo'));
    expect(alone.record).toMatchObject({ represented: 2, total: 3, excludedChildIds: ['famb'] });
    expect(alone.detail.excluded).toEqual({ apg_sunk: 1, extinct: 1 });
  });

  it('una famiglia inclusa da APG IV conta fra i figli di quella che la include, col nome di APG IV', () => {
    // Genus is Asparagaceae here, with Hyacinthaceae beside it in OTT (under Superclado): APG IV's Scilloideae.
    const scilloideae = withTaxa(
      {
        20: { name: 'Asparagaceae', rank: 'family', parent: 2 },
        25: { name: 'Hyacinthaceae', rank: 'family', parent: 2 },
        26: { name: 'Hyacinthus', rank: 'genus', parent: 25 }
      },
      () =>
        measure('genus', { ott: (id) => (id === 'sb' ? 26 : ottOf(id)), loaded: [10, 11, 12, 13, 14, 20, 21, 26, 30] })
    );
    // The siblings of Asparagaceae, then the state of the new unit, are asked for.
    expect(scilloideae.rounds).toEqual([
      { children: [2], synth: [] },
      { children: [], synth: [25] }
    ]);
    // Genus b sits in Hyacinthaceae: it counts for Scilloideae.
    expect(scilloideae.record).toMatchObject({
      status: 'partial',
      represented: 2,
      total: 4,
      childRank: 'species',
      ranks: { species: 3, subfamily: 1 },
      missingExamples: ['Genus c', 'Genus d']
    });
    expect(scilloideae.detail.children.sb.units).toEqual([{ ottId: 25, name: 'Scilloideae' }]);
    // A unit of that name OTT already lists is the same unit (Laxmanniaceae is Lomandroideae).
    const lomandroideae = withTaxa(
      {
        20: { name: 'Asparagaceae', rank: 'family', parent: 2 },
        25: { name: 'Laxmanniaceae', rank: 'family', parent: 2 },
        26: { name: 'Lomandra', rank: 'genus', parent: 25 },
        27: { name: 'Lomandroideae', rank: 'subfamily', parent: 20 }
      },
      () =>
        measure('genus', { ott: (id) => (id === 'sb' ? 26 : ottOf(id)), loaded: [10, 11, 12, 13, 14, 20, 21, 26, 30] })
    );
    expect(lomandroideae.record).toMatchObject({ represented: 2, total: 4, missingExamples: ['Genus c', 'Genus d'] });
    expect(lomandroideae.detail.children.sb.units).toEqual([{ ottId: 27, name: 'Lomandroideae' }]);
    // Without an APG IV name, the sunk family's own OTT children count (the subfamilies of Chenopodiaceae).
    const chenopodiaceae = withTaxa(
      {
        20: { name: 'Amaranthaceae', rank: 'family', parent: 2 },
        25: { name: 'Chenopodiaceae', rank: 'family', parent: 2 },
        26: { name: 'Chenopodioideae', rank: 'subfamily', parent: 25 },
        27: { name: 'Betoideae', rank: 'subfamily', parent: 25 },
        28: { name: 'Chenopodium', rank: 'genus', parent: 26 }
      },
      () =>
        measure('genus', { ott: (id) => (id === 'sb' ? 28 : ottOf(id)), loaded: [10, 11, 12, 13, 14, 20, 21, 28, 30] })
    );
    expect(chenopodiaceae.record).toMatchObject({ represented: 2, total: 5, ranks: { species: 3, subfamily: 2 } });
    expect(chenopodiaceae.detail.children.sb.units).toEqual([{ ottId: 26, name: 'Chenopodioideae' }]);
  });

  it('un figlio locale conta per un solo figlio OTT: il suo, se il suo taxon vi cade', () => {
    // Genus is OTT's Fame, but OTT files its species Genus a in Famf (as Lathyrus oleraceus is Pisum sativum).
    const synonymy = withTaxa(
      { 18: { name: 'Famf', rank: 'family', parent: 10 }, 21: { name: 'Genus a', rank: 'species', parent: 18 } },
      () => measure('ordo', { ott: (id) => (id === 'genus' ? 16 : ottOf(id)) })
    );
    // Genus counts for Fame alone; Famf, which holds only a poster member of Genus, is neither counted nor missing.
    expect(synonymy.record).toMatchObject({ status: 'complete', represented: 4, total: 4 });
    expect(synonymy.detail.children.genus).toMatchObject({
      units: [{ ottId: 16, name: 'Fame' }],
      alsoHolding: [{ ottId: 18, name: 'Famf' }]
    });
    expect(synonymy.detail.excluded).toEqual({ extinct: 1, held_by_child_counted_elsewhere: 1 });
    expect(synonymy.detail.sunkIntoCounted).toEqual([{ ottId: 18, name: 'Famf', localIds: ['sa'] }]);
    // When the child's own taxon lies in no unit (an OTT container), its members decide, as for Pinopsida.
    const container = withTaxa({ 21: { name: 'Genus a', rank: 'species', parent: 16 } }, () =>
      measure('ordo', { ott: (id) => (id === 'genus' ? 17 : ottOf(id)) })
    );
    expect(container.record).toMatchObject({ status: 'complete', represented: 4, total: 4 });
    expect(container.detail.children.genus.units).toEqual([{ ottId: 16, name: 'Fame' }]);
  });

  it('un figlio OTT che conta due figli locali li riunisce: il record li nomina', () => {
    // OTT files Famb inside Fama (as it files Zamioculcas in its Aroideae): Fama counts both poster children.
    const nested = withTaxa({ 12: { name: 'Famb', rank: 'genus', parent: 11 } }, () => measure('ordo'));
    expect(nested.record).toMatchObject({
      status: 'partial',
      represented: 2,
      total: 3,
      missingExamples: ['Fame'],
      mergedChildIds: { Fama: ['fama', 'famb'] }
    });
    // A child without a taxon of its own reaches the unit through its members (Famc and Famd, in Fama here).
    const members = withTaxa(
      { 13: { name: 'Famc', rank: 'genus', parent: 11 }, 14: { name: 'Famd', rank: 'genus', parent: 11 } },
      () => measure('ordo')
    );
    expect(members.record.mergedChildIds).toEqual({ Fama: ['fama', 'x'] });
    // Each child in a unit of its own: nothing lumped.
    expect(measure('ordo').record.mergedChildIds).toBeUndefined();
  });

  it('un figlio OTT che il poster disegna fuori dal genitore non manca, né conta', () => {
    // Altro, outside Ordo in the poster, is OTT's Fame (as Spathiphyllum is a genus of OTT's Monstereae).
    const elsewhere = measure('ordo', { ott: (id) => (id === 'altro' ? 16 : ottOf(id)) });
    expect(elsewhere.record).toMatchObject({ status: 'complete', represented: 3, total: 3 });
    expect(elsewhere.detail.excluded).toEqual({ extinct: 1, shown_elsewhere: 1 });
    expect(elsewhere.detail.shownElsewhere).toEqual([{ ottId: 16, name: 'Fame', localId: 'altro' }]);
    // A poster node OTT files somewhere inside a unit leaves the rest of that unit missing (Zamioculcas in OTT's
    // Caladieae does not show Caladium).
    const inside = withTaxa({ 18: { name: 'Famegenus', rank: 'genus', parent: 16 } }, () =>
      measure('ordo', { ott: (id) => (id === 'altro' ? 18 : ottOf(id)), loaded: [10, 11, 12, 13, 14, 18, 20, 21, 30] })
    );
    expect(inside.record).toMatchObject({ status: 'partial', represented: 3, total: 4, missingExamples: ['Fame'] });
  });

  it('nulla di rappresentato perché OTT colloca altrove i figli: il disaccordo viene prima del conto', () => {
    // Genus a is filed by OTT under Altro (as Lathyrus oleraceus is Pisum sativum); Genus b has no taxon.
    const result = measure('genus', { ott: (id) => (id === 'sa' ? 30 : ottOf(id)) });
    expect(result.record).toEqual({
      status: 'partial',
      represented: 0,
      total: 3,
      childRank: 'species',
      missingExamples: ['Genus a', 'Genus c', 'Genus d'],
      outsideChildIds: ['sa'],
      outsideIn: { sa: 'root' },
      unmatchedChildIds: ['sb'],
      countsReliable: false,
      representedElsewhere: true
    });
  });

  it('esempi mancanti: i gruppi sopra la specie per punte nel sintetico', () => {
    const result = measure('ordo', {
      ott: (id) => (['fama', 'famb'].includes(id) ? null : ottOf(id)),
      synth: { 11: { state: 'broken', numTips: 5 }, 12: { state: 'in_synth', numTips: 90 } }
    });
    // Fama and Famb without OTT taxon: 1 + 2 < 4, still partial. A broken taxon counts its MRCA's tips.
    expect(result.record).toMatchObject({ status: 'partial', represented: 1, unmatchedChildIds: ['fama', 'famb'] });
    expect(result.record.missingExamples).toEqual(['Fame', 'Famb', 'Fama']);
    expect(result.detail.missingExamples).toEqual([
      { ottId: 16, name: 'Fame', rank: 'family', numTips: 160, synthState: 'in_synth', sources: ['ncbi'] },
      { ottId: 12, name: 'Famb', rank: 'family', numTips: 90, synthState: 'in_synth', sources: ['ncbi'] },
      { ottId: 11, name: 'Fama', rank: 'family', numTips: 5, synthState: 'broken', sources: ['ncbi'] }
    ]);
  });
});
