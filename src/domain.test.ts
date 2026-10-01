import { describe, expect, it } from 'vitest';
import curatedEnrichment from './data/curated-enrichment.json';
import scientificReview from './data/scientific-review.json';
import {
  activePlacements,
  buildRelations,
  cardAccessibleName,
  collapsedTaxaCount,
  countDescendants,
  emptyViewCause,
  hiddenBy,
  matchesNode,
  sameChildren,
  scientificParents,
  taxonDisplayName,
  taxonRelations,
  visibleNodeIds
} from './domain';
import { seed } from './db';

describe('dataset migrato', () => {
  it('conserva i conteggi e gli snodi anonimi previsti', () => {
    expect(seed.nodes).toHaveLength(367);
    expect(seed.placements).toHaveLength(366);
    expect(seed.nodes.filter((node) => node.kind === 'branch')).toHaveLength(32);
    expect(seed.nodes.filter((node) => node.verificationStatus === 'verified_source')).toHaveLength(267);
    expect(seed.nodes.filter((node) => node.canonicalName && node.verificationStatus === 'legacy_review')).toHaveLength(
      63
    );
    expect(seed.nodes.filter((node) => node.verificationStatus === 'legacy_incomplete')).toHaveLength(5);
    expect(seed.sources).toHaveLength(3 + curatedEnrichment.sources.length);
    expect(seed.ranks).toHaveLength(13);
  });

  it('applica soltanto l’arricchimento editoriale documentato', () => {
    expect(curatedEnrichment.entries).toHaveLength(15);
    expect(curatedEnrichment.sources).toHaveLength(18);
    expect(seed.stats).toMatchObject({
      enriched: 15,
      commonNamesAdded: 9,
      notesAdded: 15
    });

    const sourceIds = new Set(seed.sources.map((source) => source.id));
    for (const entry of curatedEnrichment.entries) {
      const node = seed.nodes.find((candidate) => candidate.id === entry.nodeId);
      expect(node?.canonicalName).toBe(entry.canonicalName);
      expect(node?.note).toBe(entry.note);
      expect(node?.commonNames).toEqual(expect.arrayContaining(entry.commonNames));
      expect(entry.sourceIds.every((sourceId) => sourceIds.has(sourceId))).toBe(true);
      expect(node?.sourceIds).toEqual(expect.arrayContaining(entry.sourceIds));
    }

    expect(seed.nodes.find((node) => node.canonicalName === 'Ginkgo biloba')?.commonNames).toContain('Ginco');
    expect(seed.nodes.find((node) => node.canonicalName === 'Hoya kerrii')?.commonNames).not.toContain(
      'Pianta del cuore'
    );
    expect(seed.nodes.find((node) => node.canonicalName === 'Oxalis triangularis')?.commonNames).not.toContain(
      'Falso trifoglio viola'
    );
    expect(seed.nodes.find((node) => node.canonicalName === 'Tradescantia zebrina')?.commonNames).not.toContain(
      'Erba miseria'
    );
  });

  it('incorpora soltanto le conferme scientifiche non ambigue', () => {
    expect(scientificReview.results).toHaveLength(335);
    expect(scientificReview.counts).toEqual({
      verified_unchanged: 267,
      review_required: 63,
      legacy_incomplete: 5
    });
    expect(scientificReview.branchCoverage).toHaveLength(86);
    expect(scientificReview.branchCoverage.filter((item) => item.decision === 'complete_local_structure')).toHaveLength(
      31
    );
    expect(scientificReview.branchCoverage.filter((item) => item.decision === 'partial_or_unproven')).toHaveLength(55);
    expect(
      seed.nodes
        .filter((node) => node.verificationStatus === 'verified_source')
        .every((node) => node.sourceIds.some((id) => id !== 'legacy-yaml') && Object.keys(node.externalIds).length > 0)
    ).toBe(true);
  });

  it('considera attive sia le relazioni importate sia gli override', () => {
    const base = seed.placements[0];
    expect(
      activePlacements([
        base,
        { ...base, id: 'override', status: 'local_override' },
        { ...base, id: 'old', status: 'replaced' }
      ])
    ).toHaveLength(2);
  });

  it('un ramo collassato nasconde i discendenti senza rimuovere il nodo', () => {
    const selected = seed.nodes.find((node) => node.canonicalName === 'Gimnosperme')!;
    const visible = visibleNodeIds({
      nodes: seed.nodes,
      placements: seed.placements,
      collapsedIds: [selected.id],
      rankFilter: null
    });
    const ginkgo = seed.nodes.find((node) => node.canonicalName === 'Ginkgo biloba')!;
    expect(visible.has(selected.id)).toBe(true);
    expect(visible.has(ginkgo.id)).toBe(false);
  });

  it('termina anche su un ciclo nei dati, con filtro di rango o ramo compresso', () => {
    const species = seed.nodes.find((node) => node.rank === 'specie')!;
    const [first, second] = ['ciclo-a', 'ciclo-b'].map((id) => ({ ...species, id }));
    const placements = [
      { ...seed.placements[0], id: 'ciclo-ab', parentId: first.id, childId: second.id, status: 'active' as const },
      { ...seed.placements[0], id: 'ciclo-ba', parentId: second.id, childId: first.id, status: 'active' as const }
    ];
    const nodes = [first, second];
    expect(visibleNodeIds({ nodes, placements, collapsedIds: [], rankFilter: 'specie' })).toEqual(
      new Set([first.id, second.id])
    );
    expect(visibleNodeIds({ nodes, placements, collapsedIds: [first.id], rankFilter: null })).toEqual(
      new Set([first.id])
    );
    expect(visibleNodeIds({ nodes, placements, collapsedIds: [first.id], rankFilter: 'specie' })).toEqual(
      new Set([first.id])
    );
  });

  it('dice perché un taxon non è disegnato: gli antenati compressi e il filtro di rango', () => {
    const id = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!.id;
    const options = { nodes: seed.nodes, placements: seed.placements, collapsedIds: [], rankFilter: null };
    expect(hiddenBy('assente', options)).toBeNull();
    expect(hiddenBy(id('Larix decidua'), options)).toEqual({ collapsedAncestors: [], byRankFilter: false });
    // Nearest first, and only the collapsed ones.
    expect(
      hiddenBy(id('Larix decidua'), { ...options, collapsedIds: [id('Gimnosperme'), id('Larix'), id('Ginkgo')] })
    ).toEqual({ collapsedAncestors: [id('Larix'), id('Gimnosperme')], byRankFilter: false });
    // The filter keeps the ancestors of what it shows, and drops the rest.
    expect(hiddenBy(id('Larix'), { ...options, rankFilter: 'genere' })?.byRankFilter).toBe(false);
    expect(hiddenBy(id('Pinaceae'), { ...options, rankFilter: 'genere' })?.byRankFilter).toBe(false);
    expect(hiddenBy(id('Larix decidua'), { ...options, rankFilter: 'genere' })?.byRankFilter).toBe(true);
  });

  it('dice perché la vista non disegna nulla: un rango senza taxa, o taxa tutti nei rami compressi', () => {
    const id = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!.id;
    const options = { nodes: seed.nodes, placements: seed.placements, collapsedIds: [], rankFilter: null };
    expect(emptyViewCause(options)).toBeNull();
    expect(emptyViewCause({ ...options, rankFilter: 'famiglia' })).toBeNull();
    expect(emptyViewCause({ ...options, rankFilter: 'sottogenere' })).toBe('rank');
    // Every class of the poster is a gymnosperm: collapsed, the rank still has taxa, behind the collapse.
    expect(emptyViewCause({ ...options, collapsedIds: [id('Gimnosperme')], rankFilter: 'classe' })).toBe('collapsed');
    expect(emptyViewCause({ ...options, collapsedIds: [id('Eukaryota')], rankFilter: 'famiglia' })).toBe('collapsed');
    expect(emptyViewCause({ ...options, collapsedIds: [id('Eukaryota')], rankFilter: 'sottogenere' })).toBe('rank');
    // One match left outside the collapses is enough to draw.
    expect(emptyViewCause({ ...options, collapsedIds: [id('Pinaceae')], rankFilter: 'classe' })).toBeNull();
    expect(emptyViewCause({ ...options, collapsedIds: [id('Eukaryota')] })).toBeNull();
  });

  it('dice perché un taxon non è disegnato anche su un ciclo nei dati', () => {
    const species = seed.nodes.find((node) => node.rank === 'specie')!;
    const [first, second] = ['ciclo-a', 'ciclo-b'].map((id) => ({ ...species, id }));
    const placements = [
      { ...seed.placements[0], id: 'ciclo-ab', parentId: first.id, childId: second.id, status: 'active' as const },
      { ...seed.placements[0], id: 'ciclo-ba', parentId: second.id, childId: first.id, status: 'active' as const }
    ];
    expect(
      hiddenBy(first.id, { nodes: [first, second], placements, collapsedIds: [second.id], rankFilter: null })
    ).toEqual({ collapsedAncestors: [second.id], byRankFilter: false });
  });

  it('filtra per rango anche un taxon salvato con il rango della fonte', () => {
    const larix = seed.nodes.find((node) => node.canonicalName === 'Larix')!;
    const added = {
      ...seed.nodes.find((node) => node.canonicalName === 'Larix decidua')!,
      id: 'aggiunto',
      rank: 'species'
    };
    const placement = { ...seed.placements[0], id: 'aggiunto-sotto-larix', parentId: larix.id, childId: added.id };
    const visible = visibleNodeIds({
      nodes: [...seed.nodes, added],
      placements: [...seed.placements, placement],
      collapsedIds: [],
      rankFilter: 'specie'
    });
    expect(visible.has(added.id)).toBe(true);
  });

  it('gestisce senza perdere nodi una fixture da oltre 1.000 taxa', () => {
    const nodes = Array.from({ length: 1_001 }, (_, index) => ({
      ...seed.nodes[0],
      id: `perf-${index}`,
      canonicalName: `Taxon ${index}`
    }));
    const placements = nodes.slice(1).map((node, index) => ({
      ...seed.placements[0],
      id: `perf-placement-${index}`,
      childId: node.id,
      parentId: nodes[Math.floor(index / 2)].id,
      order: index % 2
    }));
    const visible = visibleNodeIds({
      nodes,
      placements,
      collapsedIds: [],
      rankFilter: null
    });
    expect(visible).toHaveLength(1_001);
  });
});

describe('nomi delle schede', () => {
  it('annuncia nome e rango, come i risultati della ricerca', () => {
    const byName = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!;
    expect(cardAccessibleName(byName('Pinaceae'))).toBe('Pinaceae, famiglia');
    expect(cardAccessibleName(byName('Viridiplantae'))).toBe('Viridiplantae, clade');
    expect(cardAccessibleName({ canonicalName: ' Larix ', rank: null })).toBe('Larix, clade');
    expect(taxonDisplayName({ canonicalName: '  ' })).toBe('Taxon senza nome');
    // A species to identify shows no placeholder, as botanists write it.
    expect(taxonDisplayName(byName('Spathiphyllum ???'))).toBe('Spathiphyllum sp.');
    expect(taxonDisplayName({ canonicalName: 'Philodendron ?' })).toBe('Philodendron sp.');
    expect(cardAccessibleName(byName('Philodendron ???'))).toBe('Philodendron sp., specie');
    expect(cardAccessibleName({ canonicalName: null, rank: 'specie' })).toBe('Taxon senza nome, specie');
    // A hybrid shows its sign, which the data writes as an x; the data is untouched.
    const strawberry = byName('Fragaria x ananassa');
    expect(taxonDisplayName(strawberry)).toBe('Fragaria × ananassa');
    expect(strawberry.canonicalName).toBe('Fragaria x ananassa');
    expect(taxonDisplayName({ canonicalName: 'Taxus baccata' })).toBe('Taxus baccata');
    expect(taxonDisplayName({ canonicalName: 'Rosa x' })).toBe('Rosa x');
  });

  it('la ricerca trova un taxon per il nome che la scheda mostra', () => {
    const byName = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!;
    const spathiphyllum = byName('Spathiphyllum ???');
    expect(matchesNode(spathiphyllum, 'Spathiphyllum sp.')).toBe(true);
    expect(matchesNode(spathiphyllum, 'spathiphyllum SP')).toBe(true);
    expect(matchesNode(byName('Philodendron ???'), 'Philodendron sp.')).toBe(true);
    // The placeholder is never shown, so it finds nothing, and neither does the anonymous fallback.
    expect(matchesNode(spathiphyllum, '???')).toBe(false);
    expect(matchesNode({ ...spathiphyllum, canonicalName: null }, 'senza nome')).toBe(false);
    expect(matchesNode(byName('Pinaceae'), 'pinac')).toBe(true);
    // A hybrid by its sign, or by the x it is typed with.
    expect(matchesNode(byName('Fragaria x ananassa'), 'Fragaria × ananassa')).toBe(true);
    expect(matchesNode(byName('Fragaria x ananassa'), 'fragaria x ana')).toBe(true);
  });
});

describe('parentele di un taxon', () => {
  const byName = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!;
  const names = (nodes: { node: { canonicalName: string | null } }[]) => nodes.map(({ node }) => node.canonicalName);

  it('conta i discendenti nell’albero intero, una volta sola anche su un ciclo', () => {
    const { children } = buildRelations(seed.placements);
    expect(countDescendants(children, byName('Gimnosperme').id)).toBe(25);
    expect(countDescendants(children, byName('Pinaceae').id)).toBe(2);
    expect(countDescendants(children, byName('Larix decidua').id)).toBe(0);

    // Anonymous clades are junctions, not cards: a filter leaves them out.
    const angiosperme = byName('Angiosperme').id;
    const kind = new Map(seed.nodes.map((node) => [node.id, node.kind]));
    const cards = countDescendants(children, angiosperme, (id) => kind.get(id) !== 'branch');
    const anonymous = countDescendants(children, angiosperme, (id) => kind.get(id) === 'branch');
    expect(anonymous).toBeGreaterThan(0);
    expect(cards + anonymous).toBe(countDescendants(children, angiosperme));

    const cycle = new Map([
      ['a', ['b']],
      ['b', ['c', 'a']],
      ['c', ['b']]
    ]);
    expect(countDescendants(cycle, 'a')).toBe(2);
  });

  it('conta i taxa che un ramo compresso nasconde: le schede, non gli snodi anonimi', () => {
    const { children } = buildRelations(seed.placements);
    const kindById = new Map(seed.nodes.map((node) => [node.id, node.kind]));
    const hidden = (name: string) => collapsedTaxaCount(children, byName(name).id, kindById);
    expect(hidden('Pinaceae')).toBe(2);
    expect(hidden('Gimnosperme')).toBe(25);
    expect(hidden('Larix decidua')).toBe(0);
    // The anonymous clades under Angiosperme are junctions, not taxa.
    expect(hidden('Angiosperme')).toBe(301);
    expect(countDescendants(children, byName('Angiosperme').id)).toBeGreaterThan(301);
    // The canvas keeps a three-digit count beside its wedge within the corridor margin.
    expect(Math.max(...seed.nodes.map((node) => collapsedTaxaCount(children, node.id, kindById)))).toBe(334);
  });

  it('elenca percorso, figli e altri figli del genitore nell’ordine delle collocazioni', () => {
    const pinopsida = taxonRelations(byName('Pinopsida').id, seed.nodes, seed.placements);
    expect(pinopsida.parent?.canonicalName).toBe('Gimnosperme');
    expect(names(pinopsida.children)).toEqual(['Pinales', 'Araucariales', 'Cupressales']);
    expect(names(pinopsida.sisters)).toEqual(['Cycadopsida', 'Ginkgoopsida', 'Gnetopsida']);
    expect(pinopsida.lineage[0].canonicalName).toBe('Eukaryota');
    expect(pinopsida.lineage.at(-1)?.canonicalName).toBe('Pinopsida');

    const root = taxonRelations(byName('Eukaryota').id, seed.nodes, seed.placements);
    expect(root.parent).toBeNull();
    expect(root.sisters).toEqual([]);
    expect(taxonRelations(byName('Larix decidua').id, seed.nodes, seed.placements).children).toEqual([]);
  });

  it('nomina un clade anonimo con i taxa che raggruppa', () => {
    const { children } = taxonRelations(byName('Angiosperme').id, seed.nodes, seed.placements);
    expect(children.map(({ node }) => node.kind)).toEqual(['taxon', 'branch']);
    expect(children[1].members.map((node) => node.canonicalName)).toEqual([
      'Nymphaeales',
      'Austrobaileyales',
      'mesangiosperme'
    ]);
    // A named child is its own name.
    expect(children[0].members).toEqual([]);
  });

  it('segue un override locale, che vince sulla collocazione importata', () => {
    const larix = byName('Larix decidua');
    const imported = seed.placements.find((placement) => placement.childId === larix.id)!;
    const moved = [
      ...seed.placements.map((placement) =>
        placement.id === imported.id ? { ...placement, status: 'replaced' as const } : placement
      ),
      { ...imported, id: 'spostato', parentId: byName('Pinaceae').id, order: 9, status: 'local_override' as const }
    ];
    expect(scientificParents(moved).get(larix.id)).toBe(byName('Pinaceae').id);
    const relations = taxonRelations(larix.id, seed.nodes, moved);
    expect(relations.parent?.canonicalName).toBe('Pinaceae');
    expect(names(relations.sisters)).toEqual(['Larix']);
    expect(names(taxonRelations(byName('Pinaceae').id, seed.nodes, moved).children)).toEqual([
      'Larix',
      'Larix decidua'
    ]);
    expect(taxonRelations(byName('Larix').id, seed.nodes, moved).children).toEqual([]);

    // Both placements still active (data the app never writes): the override holds.
    const both = [
      ...seed.placements,
      { ...imported, id: 'doppio', parentId: byName('Pinaceae').id, status: 'local_override' as const }
    ];
    expect(taxonRelations(larix.id, seed.nodes, both).parent?.canonicalName).toBe('Pinaceae');
    expect(taxonRelations(byName('Larix').id, seed.nodes, both).children).toEqual([]);

    // The children the Open Tree verification counted change for the parents on both sides of the move.
    expect(sameChildren(byName('Pinaceae').id, moved, seed.placements)).toBe(false);
    expect(sameChildren(byName('Larix').id, moved, seed.placements)).toBe(false);
    expect(sameChildren(byName('Pinopsida').id, moved, seed.placements)).toBe(true);
    // Reordered children are the same children.
    const reordered = seed.placements.map((placement) => ({ ...placement, order: -placement.order }));
    expect(sameChildren(byName('Pinaceae').id, reordered, seed.placements)).toBe(true);
  });
});
