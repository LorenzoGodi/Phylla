import { describe, expect, it } from 'vitest';
import curatedEnrichment from './data/curated-enrichment.json';
import scientificReview from './data/scientific-review.json';
import { activePlacements, cardAccessibleName, taxonDisplayName, visibleNodeIds } from './domain';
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
    expect(cardAccessibleName({ canonicalName: null, rank: 'specie' })).toBe('Taxon senza nome, specie');
  });
});
