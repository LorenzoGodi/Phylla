import { describe, expect, it } from 'vitest';
import { BRANCH_SUPPORT, type Junction } from './branchSupport';
import { describeBranches, type JunctionAbove } from './cladogram';
import { seed } from './db';
import { activePlacements, visibleTree } from './domain';
import {
  coverageLines,
  lineText,
  nodeNamer,
  placementLines,
  provenanceLine,
  rankNoun,
  type VerdictData,
  type VerdictLine
} from './forkLabels';
import type { Placement, ScientificNode } from './types';

const idOf = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!.id;
// The lines keep counts with their nouns with no-break spaces.
const text = (lines: VerdictLine[]) => lines.map((line) => lineText(line).replace(/\u00a0/g, ' '));
const nameOf = nodeNamer(seed.nodes, seed.placements);

/** What the Inspector says of the grouping above a taxon, in the default view or another. */
function placementOf(name: string, nodes: ScientificNode[] = seed.nodes, placements: Placement[] = seed.placements) {
  const view = visibleTree({ nodes, placements, collapsedIds: [], rankFilter: null });
  const id = nodes.find((node) => node.canonicalName === name)!.id;
  const { above } = describeBranches(id, view.nodes, view.placements, view);
  return placementLines(above, nodeNamer(nodes, placements));
}
const coverageOf = (name: string) => text(coverageLines(idOf(name), name, nameOf));

describe('verdetti di Open Tree nell’inspector', () => {
  it('dice come Open Tree sostiene il raggruppamento sopra un taxon, con gli studi', () => {
    // Supported: every supporting study counted, three named, the rest counted.
    expect(text(placementOf('Araucariales'))).toEqual([
      'Raggruppamento confermato da 6 studi (Morris et al. 2018, Leslie et al. 2018, Laurin-Lemay et al. 2012 e altri 3)'
    ]);
    // Contested by a minority: solid, and the dissenting study named and linked.
    const nymphaeales = placementOf('Nymphaeales');
    expect(text(nymphaeales)).toEqual(['Sostenuto da 8 studi, contestato da 1 (Laurin-Lemay et al. 2012)']);
    expect(nymphaeales[0]).toContainEqual({
      id: 'pg_1242',
      label: 'Laurin-Lemay et al. 2012',
      url: 'https://tree.opentreeoflife.org/curator/study/view/pg_1242'
    });
    // Contested by a majority: uncertain, dashed.
    expect(text(placementOf('Boraginales'))).toEqual([
      'Incerto: contestato da 7 studi (Barber et al. 2016, Zanne et al. 2013, Magallón et al. 2015 e altri 4), sostenuto da 1'
    ]);
  });

  it('dice che cosa raggruppa Open Tree al posto di un clade che non conferma', () => {
    expect(text(placementOf('Asparagales'))).toEqual([
      'Non confermato da Open Tree, che raggruppa invece Liliales con Asparagales'
    ]);
    expect(text(placementOf('Cucurbitales'))).toEqual([
      'Non confermato da Open Tree, che raggruppa invece Fabales con Fagales; Rosales con Cucurbitales'
    ]);
    // An inner junction has no alternatives of its own recorded.
    const above = describeBranches(idOf('Pinales'), seed.nodes, activePlacements(seed.placements)).above!;
    const contradicted: JunctionAbove = { ...above, junction: { ...above.junction, status: 'contradicted' } };
    expect(text(placementLines(contradicted, nameOf))).toEqual(['Non confermato da Open Tree']);
    // Garryales with the core lamiids: a cluster among the lamiids alone, but Open Tree puts Aquifoliales beside
    // Garryales (the junction's mixedWith).
    expect(text(placementOf('Garryales'))).toEqual(['Non confermato da Open Tree']);
  });

  it('dice dove Open Tree annida un figlio, anche nel gruppo anonimo che lo contiene', () => {
    // Open Tree finds Gnetopsida inside the conifers: the grouping is supported, but only approximated.
    expect(text(placementOf('Gnetopsida'))).toEqual([
      'Raggruppamento confermato da 4 studi (Morris et al. 2018, Laurin-Lemay et al. 2012, Qiu et al. 2006 e un altro)',
      'Per Open Tree Gnetopsida sta dentro Pinopsida: il raggruppamento è approssimato'
    ]);
    // The parent's own root says nothing else.
    expect(text(placementOf('Geraniales'))).toEqual([
      'Per Open Tree Geraniales sta dentro il gruppo di Myrtales, Crossosomatales e altri 5: il raggruppamento è approssimato'
    ]);
    // Two children, each nested in the other: a majority supports them, but only as approximated.
    expect(text(placementOf('eurosidi I (fabidi)'))).toEqual([
      'Sostenuto da 8 studi, contestato da 3 (Barber et al. 2016, Sun et al. 2015 e Zanne et al. 2013)',
      // 'ed' before a word that starts with an e.
      'Per Open Tree eurosidi I (fabidi) ed eurosidi II (malvidi) si intrecciano: il raggruppamento è approssimato'
    ]);
  });

  it('dice un ordine non noto, un figlio non collocabile, un ordine non verificato, e tace il dato', () => {
    expect(text(placementOf('Crassula ovata'))).toEqual(['Ordine di divergenza non noto']);
    expect(text(placementOf('Crassula undulatifolia'))).toEqual(['Non collocabile nell’albero di Open Tree']);
    // Crassula's species are scattered among Kalanchoe's in Open Tree: two arms
    // claim no order, so the line says what Open Tree finds, not the rake's words.
    for (const name of ['Kalanchoe', 'Crassula']) {
      expect(text(placementOf(name)), name).toEqual([
        'Per Open Tree i membri di Crassula sono mescolati con Kalanchoe'
      ]);
    }
    // The parent is the classification: nothing to add.
    expect(placementOf('Pinales')).toEqual([]);
    expect(placementOf('Amborellales')).toEqual([]);
    // A lone child has no grouping above it, nor has the root.
    expect(placementOf('Pinaceae')).toEqual([]);
    expect(placementOf('Eukaryota')).toEqual([]);

    // A species added under Solanum after the verification: its fork claims no order.
    const solanum = idOf('Solanum');
    const tomato = seed.nodes.find((node) => node.canonicalName === 'Solanum lycopersicum')!;
    const pepino: ScientificNode = { ...tomato, id: 'aggiunto-pepino', canonicalName: 'Solanum muricatum' };
    const placements: Placement[] = [
      ...seed.placements,
      {
        id: 'aggiunta-pepino',
        parentId: solanum,
        childId: pepino.id,
        order: 99,
        status: 'active',
        sourceIds: [],
        createdAt: tomato.createdAt
      }
    ];
    for (const name of ['Solanum lycopersicum', 'Solanum muricatum']) {
      expect(text(placementOf(name, [...seed.nodes, pepino], placements)), name).toEqual([
        'Ordine non verificato: il gruppo è cambiato dopo la verifica su Open Tree'
      ]);
    }
  });

  it('dice quanti membri del gruppo mostra il poster, nella tassonomia di Open Tree', () => {
    expect(coverageOf('Rosales')).toEqual([
      'Nel poster 3 di 9 famiglie di Rosales',
      'Mancano, tra gli altri: Rhamnaceae, Ulmaceae, Cannabaceae, Elaeagnaceae e Dirachmaceae'
    ]);
    // Mixed ranks: subgroups, counted by rank; every missing one listed.
    expect(coverageOf('Rosoideae')).toEqual([
      'Nel poster 3 di 6 sottogruppi di Rosoideae (3 generi e 3 tribù)',
      'Mancano: Colurieae, Sanguisorbeae e Filipendula'
    ]);
    expect(coverageOf('Gimnosperme')).toEqual(['Tutte le sottoclassi di Gimnosperme sono nel poster']);
    expect(coverageOf('magnoliidi')).toEqual(['Tutti gli ordini di magnoliidi sono nel poster']);
    expect(coverageOf('Ginkgoaceae')).toEqual(['L’unico genere di Ginkgoaceae è nel poster']);
    expect(coverageOf('Angiosperme')).toEqual([
      'Tutti i sottogruppi di Angiosperme sono nel poster (3 ordini e 1 gruppo)'
    ]);
    // Local children Open Tree places elsewhere, or does not know.
    expect(coverageOf('Lathyrus')).toEqual([
      'Nel poster 0 di 190 specie di Lathyrus',
      'Mancano, tra gli altri: Lathyrus alamutensis, Lathyrus alpestris, Lathyrus altaicus, Lathyrus amphicarpos e Lathyrus angulatus',
      'Open Tree colloca Lathyrus oleraceus altrove'
    ]);
    expect(coverageOf('Spathiphyllum').at(-1)).toMatch(/^Senza un taxon proprio in Open Tree: Spathiphyllum /);
  });

  it('non dà numeri per una copertura sconosciuta, non applicabile o di un clade anonimo', () => {
    // Ginkgo's 103 missing species are fossils known only to GBIF; Carica's five names too.
    expect(coverageOf('Ginkgo')).toEqual([]);
    expect(coverageOf('Carica')).toEqual([]);
    expect(coverageOf('Pinopsida')).toEqual([]);
    expect(coverageOf('Oryza sativa')).toEqual([]);
    expect(coverageLines('legacy-0357', 'Snodo anonimo', nameOf)).toEqual([]);
    expect(coverageLines('assente', 'Assente', nameOf)).toEqual([]);
    // Only partial coverage has a mark on the canvas; complete says so here, in words.
    for (const [parentId, coverage] of Object.entries(BRANCH_SUPPORT.coverage)) {
      const lines = text(coverageLines(parentId, 'X', nameOf));
      if (coverage.status === 'partial') expect(lines[0], parentId).toMatch(/^Nel poster \d+ di \d+ /);
      else
        expect(
          lines.filter((line) => line.startsWith('Nel poster')),
          parentId
        ).toEqual([]);
    }
  });

  it('declina i ranghi di Open Tree, con un ripiego sicuro', () => {
    expect(rankNoun({ childRank: 'family' })).toMatchObject({ one: 'famiglia', many: 'famiglie' });
    expect(rankNoun({ childRank: 'tribe' })).toMatchObject({ one: 'tribù', many: 'tribù' });
    expect(rankNoun({ childRank: 'no rank' })).toMatchObject({ many: 'gruppi' });
    expect(rankNoun({ childRank: 'infraorder' })).toMatchObject({ many: 'sottogruppi' });
    expect(rankNoun({})).toMatchObject({ many: 'sottogruppi' });
    expect(rankNoun({ childRank: 'family', ranks: { family: 36, genus: 1 } })).toMatchObject({ many: 'sottogruppi' });
  });

  it('nomina fino a tre studi e conta gli altri', () => {
    const studies = Object.fromEntries(
      ['a', 'b', 'c', 'd', 'e'].map((id) => [
        id,
        { shortLabel: id.toUpperCase(), year: 2020, doi: null, url: `u/${id}` }
      ])
    );
    const data: VerdictData = { ...BRANCH_SUPPORT, studies };
    const above = describeBranches(idOf('Araucariales'), seed.nodes, activePlacements(seed.placements)).above!;
    const supportedBy = (ids: string[]) =>
      text(
        placementLines(
          {
            ...above,
            planned: {
              ...above.planned!,
              evidence: { supportingStudies: ids, contestingStudies: [], unsampledUnits: [] }
            }
          },
          nameOf,
          data
        )
      )[0];
    expect(supportedBy(['a'])).toBe('Raggruppamento confermato da 1 studio (A)');
    expect(supportedBy(['a', 'b'])).toBe('Raggruppamento confermato da 2 studi (A e B)');
    expect(supportedBy(['a', 'b', 'c'])).toBe('Raggruppamento confermato da 3 studi (A, B e C)');
    expect(supportedBy(['a', 'b', 'c', 'd'])).toBe('Raggruppamento confermato da 4 studi (A, B, C e un altro)');
    expect(supportedBy(['a', 'b', 'c', 'd', 'e', 'e'])).toBe(
      'Raggruppamento confermato da 5 studi (A, B, C e altri 2)'
    );
    expect(supportedBy(['a', 'e'])).toBe('Raggruppamento confermato da 2 studi (A ed E)');
  });

  describe('su snodi che i dati di oggi non hanno', () => {
    const studies = Object.fromEntries(
      ['a', 'b', 'c', 'd'].map((id) => [id, { shortLabel: id.toUpperCase(), year: 2020, doi: null, url: `u/${id}` }])
    );
    const base = describeBranches(idOf('Araucariales'), seed.nodes, activePlacements(seed.placements)).above!;
    /** Araucariales' junction (inner, in Pinopsida's plan) with another verdict, or as the plan's root. */
    const verdict = (
      status: JunctionAbove['junction']['status'],
      evidence: Partial<NonNullable<Junction['evidence']>> = {},
      id = base.junction.id
    ): JunctionAbove => ({
      ...base,
      junction: { ...base.junction, id, status },
      planned: {
        ...base.planned!,
        id,
        evidence: { supportingStudies: [], contestingStudies: [], unsampledUnits: [], ...evidence }
      }
    });
    const linesOf = (above: JunctionAbove, data: VerdictData = { ...BRANCH_SUPPORT, studies }) =>
      text(placementLines(above, nameOf, data));

    it('rende incerto un raggruppamento contestato quando i suoi sostenitori non campionano tutti i figli', () => {
      expect(base.junction.id).not.toBe('root');
      const evidence = { supportingStudies: ['a', 'b', 'c'], contestingStudies: ['d'] };
      expect(linesOf(verdict('contested', evidence))).toEqual(['Sostenuto da 3 studi, contestato da 1 (D)']);
      expect(linesOf(verdict('contested', { ...evidence, unsampledUnits: [idOf('Pinales')] }))).toEqual([
        'Incerto: contestato da 1 studio (D), sostenuto da 3, che non campionano tutti i figli'
      ]);
    });

    it('dice gli stati senza studi a favore o contro', () => {
      expect(linesOf(verdict('taxonomy_only'))).toEqual(['Incerto: lo sostiene soltanto la tassonomia di Open Tree']);
      expect(linesOf(verdict('no_direct_support'))).toEqual([
        'Incerto: nessuno studio di Open Tree lo mette alla prova'
      ]);
      expect(linesOf(verdict('untestable'))).toEqual(['Non verificabile: Open Tree non colloca i suoi membri']);
      expect(linesOf(verdict('unresolved_in_synth'))).toEqual(['Ordine di divergenza non noto']);
    });

    it('legge le alternative di Open Tree soltanto alla radice del piano di un clade', () => {
      const units = (...names: string[]) => ({ units: names.map(idOf), status: 'contested' as const });
      const data: VerdictData = {
        ...BRANCH_SUPPORT,
        clades: {
          [base.parentId]: {
            status: 'contradicted',
            synthAlternatives: [units('Pinales', 'Cupressales'), units('Araucariales', 'Gnetopsida', 'Pinaceae')]
          }
        }
      };
      expect(linesOf(verdict('contradicted'), data)).toEqual(['Non confermato da Open Tree']);
      expect(linesOf(verdict('contradicted', {}, 'root'), data)).toEqual([
        'Non confermato da Open Tree, che raggruppa invece Pinales con Cupressales; Araucariales con Gnetopsida e Pinaceae'
      ]);
    });

    it('dice membri mescolati fra tutti i bracci, e accanto a un rastrello', () => {
      const crassulaceae = describeBranches(idOf('Kalanchoe'), seed.nodes, activePlacements(seed.placements)).above!;
      const armIds = crassulaceae.junction.arms.flatMap((arm) => ('childId' in arm ? [arm.childId] : []));
      const mixed = (above: JunctionAbove): JunctionAbove => ({
        ...above,
        planned: { ...above.planned!, unresolvedMembers: armIds }
      });
      expect(linesOf(mixed(crassulaceae))).toEqual([
        'Per Open Tree i membri di Kalanchoe e Crassula sono mescolati fra loro'
      ]);
      const rake = mixed({ ...crassulaceae, junction: { ...crassulaceae.junction, shape: 'rake' } });
      expect(linesOf(rake)).toEqual([
        'Ordine di divergenza non noto',
        'Per Open Tree i membri di Kalanchoe e Crassula sono mescolati fra loro'
      ]);
    });

    it('non dà numeri per un clade anonimo, anche se misurato', () => {
      const measured = { status: 'complete' as const, represented: 2, total: 2, childRank: 'order' };
      const data = (reason?: 'local_clade'): VerdictData => ({
        ...BRANCH_SUPPORT,
        coverage: { x: { ...measured, ...(reason ? { reason } : {}) } }
      });
      expect(text(coverageLines('x', 'X', nameOf, data()))).toEqual(['Tutti gli ordini di X sono nel poster']);
      expect(coverageLines('x', 'X', nameOf, data('local_clade'))).toEqual([]);
    });
  });

  it('dice da dove vengono i verdetti', () => {
    expect(provenanceLine()).toBe('Open Tree · synth 16.1 · tassonomia 3.7 · verificato il 30/09/2026');
    expect(
      provenanceLine({
        ...BRANCH_SUPPORT.provider,
        synthId: 'opentree17.0',
        taxonomyVersion: 'ott3.8',
        recordedOn: '2027-01-05'
      })
    ).toBe('Open Tree · synth 17.0 · tassonomia 3.8 · verificato il 05/01/2027');
  });
});
