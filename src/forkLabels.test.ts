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
/** Every line the Inspector says of the grouping above a taxon, for each taxon of the poster. */
function everyPlacementLine(): Array<[string, string]> {
  const view = visibleTree({ nodes: seed.nodes, placements: seed.placements, collapsedIds: [], rankFilter: null });
  return seed.nodes
    .filter((node) => node.kind !== 'branch')
    .flatMap((node) => {
      const { above } = describeBranches(node.id, view.nodes, view.placements, view);
      return text(placementLines(above, nameOf)).map((line): [string, string] => [node.id, line]);
    });
}

describe('verdetti di Open Tree nell’inspector', () => {
  it('dice come Open Tree sostiene il raggruppamento sopra un taxon, con gli studi', () => {
    // Supported: every supporting study counted, three named, the rest counted. Supported, never confirmed.
    expect(text(placementOf('Araucariales'))).toEqual([
      'Raggruppamento sostenuto da 6 studi (Morris et al. 2018, Leslie et al. 2018, Laurin-Lemay et al. 2012 e altri 3)'
    ]);
    // Contested by a minority: solid, and the dissenting study named and linked.
    const nymphaeales = placementOf('Nymphaeales');
    expect(text(nymphaeales)).toEqual(['Sostenuto da 8 studi, contestato da 1 studio (Laurin-Lemay et al. 2012)']);
    expect(nymphaeales[0]).toContainEqual({
      id: 'pg_1242',
      label: 'Laurin-Lemay et al. 2012',
      url: 'https://tree.opentreeoflife.org/curator/study/view/pg_1242'
    });
    // The groupings among the core lamiid orders that the studies reject are not drawn: Boraginales hangs from the
    // rake of the group they share with Lamiales, which six studies support.
    expect(text(placementOf('Boraginales'))).toEqual([
      'Ordine di divergenza non noto',
      'Raggruppamento sostenuto da 6 studi (Zuntini et al. 2024, Zanne et al. 2013, Magallón et al. 2015 e altri 3)'
    ]);
  });

  it('nomina gli studi con risultati in entrambi i sensi, che non contano da nessuna parte', () => {
    // Zuntini et al. 2024 both supports and contests Poales' grouping: named apart, linked.
    const poales = placementOf('Poales');
    expect(text(poales)).toEqual([
      'Incerto: contestato da 4 studi (Zanne et al. 2013, Magallón et al. 2015, Soltis et al. 2011 e un altro), sostenuto da 3 studi',
      'Zuntini et al. 2024 ha risultati in entrambi i sensi'
    ]);
    expect(poales[1][0]).toMatchObject({ id: 'ot_2304', label: 'Zuntini et al. 2024' });
    // With its only dissent both ways, a grouping is just supported: #0074, 8 against none, above
    // the anonymous clade of Dioscoreales and Pandanales.
    const above = describeBranches('legacy-0075', seed.nodes, activePlacements(seed.placements)).above!;
    expect(above.planned?.evidence?.mixedStudies).toEqual(['ot_2304']);
    expect(text(placementLines(above, nameOf))).toEqual([
      expect.stringMatching(/^Raggruppamento sostenuto da 8 studi \(.+ e altri 5\)$/),
      'Zuntini et al. 2024 ha risultati in entrambi i sensi'
    ]);
  });

  it('dice in una frase che cosa raggruppa invece l’albero di sintesi', () => {
    expect(text(placementOf('Asparagales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Liliales con Asparagales'
    ]);
    // Two groups, still one sentence.
    expect(text(placementOf('Cucurbitales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Fabales con Fagales, e Rosales con Cucurbitales'
    ]);
    // Taxa from outside the clade's context that the synthetic tree puts in it (mixedWith).
    expect(text(placementOf('clade COM'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece clade COM e clade azotofissatore con Picramniales, Sapindales, Huerteales, Brassicales e Malvales'
    ]);
    // Beside an alternative they are in the smallest synthetic group of the clade's own members, never in the
    // alternative: Celastrales and Malpighiales hold no malvid, Geraniales and Crossosomatales no fabid,
    // Berberidopsidales and the asterids no superrosid.
    expect(text(placementOf('Oxalidales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Celastrales con Malpighiales, e il suo gruppo più piccolo che contiene Oxalidales e Malpighiales comprende anche Sapindales, Huerteales, Brassicales e Malvales'
    ]);
    expect(text(placementOf('Myrtales'))[0]).toBe(
      'L’albero di sintesi di Open Tree raggruppa invece Geraniales con Crossosomatales, e il suo gruppo più piccolo che contiene Myrtales, Crossosomatales e altri 5 comprende anche eurosidi I (fabidi)'
    );
    expect(text(placementOf('Santalales'))[0]).toBe(
      'L’albero di sintesi di Open Tree raggruppa invece Berberidopsidales con asteridi, e il suo gruppo più piccolo che contiene Santalales, Caryophyllales e asteridi comprende anche superrosidi'
    );
    // Several groups: the outside taxa after a semicolon, still of the clade's own members.
    expect(text(placementOf('Caryophyllales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Berberidopsidales con asteridi, e Santalales con Caryophyllales; il suo gruppo più piccolo che contiene Caryophyllales e asteridi comprende anche superrosidi'
    ]);
    // No line puts them where 'vi' would point, in the alternative just named.
    for (const [id, line] of everyPlacementLine()) expect(line, id).not.toMatch(/\bvi colloca\b/);
    // Garryales with the core lamiids: an inner junction, which Open Tree mixes with Aquifoliales.
    expect(text(placementOf('Garryales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Garryales e il gruppo di Icacinales, Boraginales e altri 4 con Aquifoliales'
    ]);
    // An inner junction with nothing recorded.
    const above = describeBranches(idOf('Pinales'), seed.nodes, activePlacements(seed.placements)).above!;
    const contradicted: JunctionAbove = { ...above, junction: { ...above.junction, status: 'contradicted' } };
    expect(text(placementLines(contradicted, nameOf))).toEqual([
      'L’albero di sintesi di Open Tree disegna diversamente questo raggruppamento'
    ]);
    // Never 'confermato', whatever the junction: results are supported, not confirmed.
    for (const [id, line] of everyPlacementLine()) expect(line, id).not.toMatch(/confermat/i);
  });

  it('nomina i taxa che attraversano i bracci di un figlio annidato, mai un clade intero', () => {
    // The fork is dashed only because of them: they lead.
    expect(text(placementOf('Gnetopsida'))).toEqual([
      'Per l’albero di sintesi di Open Tree, Pinales sta fuori sia da Gnetopsida sia dal resto di Pinopsida: i due gruppi non sono separati',
      'Raggruppamento sostenuto da 4 studi (Morris et al. 2018, Laurin-Lemay et al. 2012, Qiu et al. 2006 e un altro)'
    ]);
    // Dilleniales, not the whole of Pentapetalae, groups with Gunnerales; the root is the classification's.
    expect(text(placementOf('Gunnerales'))).toEqual([
      'Per l’albero di sintesi di Open Tree, Dilleniales si raggruppa con Gunnerales: i due gruppi non sono separati',
      'Posizione data dalla classificazione'
    ]);
    expect(text(placementOf('rosidi'))[0]).toBe(
      'Per l’albero di sintesi di Open Tree, Vitales sta fuori sia da Saxifragales sia dal resto di rosidi: i due gruppi non sono separati'
    );
    // Contradicted, in one sentence: the alternative already places Fagales, the taxon that crosses.
    expect(text(placementOf('Rosales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Fabales con Fagales'
    ]);
    expect(text(placementOf('Myrtales'))).toHaveLength(1);
    // Where the alternative names only the group that holds it, the crossing taxon follows the status.
    expect(text(placementOf('Sapindales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Sapindales e il gruppo di Huerteales, Brassicales e Malvales con Oxalidales',
      'Per l’albero di sintesi di Open Tree, Huerteales sta fuori sia da Sapindales sia da Brassicales e Malvales: i due gruppi non sono separati'
    ]);
    // Pentapetalae is a rake now that the studies reject (superrosidi, superasteridi).
    expect(text(placementOf('superrosidi'))[1]).toBe(
      'Per l’albero di sintesi di Open Tree, Santalales e Caryophyllales si raggruppano con superrosidi: i gruppi non sono separati'
    );
    expect(text(placementOf('Berberidopsidales'))[0]).toBe(
      'Per l’albero di sintesi di Open Tree, Santalales e Caryophyllales stanno fuori sia da Berberidopsidales sia da asteridi: i due gruppi non sono separati'
    );
    // A vernacular clade's name is plural, and so is its verb.
    expect(text(placementOf('Liliales'))[0]).toBe(
      'Per l’albero di sintesi di Open Tree, commelinidi stanno fuori sia da Liliales sia da Asparagales: i due gruppi non sono separati'
    );
    // Under a rank filter, with Dilleniales hidden, Pentapetalae's rake is a fork: its crossing taxa still lead.
    const families = visibleTree({
      nodes: seed.nodes,
      placements: seed.placements,
      collapsedIds: [],
      rankFilter: 'famiglia'
    });
    const filtered = describeBranches(idOf('superrosidi'), families.nodes, families.placements, families).above!;
    expect(filtered.planned?.nestedVia?.map((via) => via.member)).toEqual([idOf('superasteridi')]);
    expect(text(placementLines(filtered, nameOf))).toContain(
      'Per l’albero di sintesi di Open Tree, Santalales e Caryophyllales si raggruppano con superrosidi: i due gruppi non sono separati'
    );
    // Each arm nested in the other: both crossings, in one sentence.
    expect(text(placementOf('euasteridi I (lamiidi)'))[0]).toBe(
      'Per l’albero di sintesi di Open Tree, Metteniusales e Garryales si raggruppano con euasteridi II (campanulidi); Aquifoliales si raggruppa con euasteridi I (lamiidi): i due gruppi non sono separati'
    );
    // No line ever puts a whole clade inside another.
    for (const [id, line] of everyPlacementLine()) expect(line, id).not.toMatch(/dentro|si intrecciano/);
    // With no crossing taxon recorded, only that the arms are not apart.
    const above = describeBranches(idOf('Gnetopsida'), seed.nodes, activePlacements(seed.placements)).above!;
    expect(text(placementLines({ ...above, plan: null }, nameOf))[0]).toBe(
      'Per l’albero di sintesi di Open Tree, Pinopsida e Gnetopsida non sono separati'
    );
  });

  it('dice un ordine non noto, un figlio non collocabile, un ordine non verificato e una posizione data', () => {
    expect(text(placementOf('Crassula ovata'))).toEqual([
      'Ordine di divergenza non noto',
      'Posizione data dalla classificazione'
    ]);
    expect(text(placementOf('Crassula undulatifolia'))).toEqual(['Non collocabile nell’albero di Open Tree']);
    // Crassula's species are scattered among Kalanchoe's in Open Tree: two arms
    // claim no order, so the line says what Open Tree finds, not the rake's words.
    for (const name of ['Kalanchoe', 'Crassula']) {
      expect(text(placementOf(name)), name).toEqual([
        'Posizione data dalla classificazione',
        'Per l’albero di sintesi di Open Tree, i membri di Crassula sono mescolati con Kalanchoe'
      ]);
    }
    // The parent is the classification.
    expect(text(placementOf('Pinales'))).toEqual(['Posizione data dalla classificazione']);
    expect(text(placementOf('Amborellales'))).toEqual(['Posizione data dalla classificazione']);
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

  it('dice quanti membri del gruppo mostra il poster, con i ranghi delle sue schede', () => {
    expect(coverageOf('Rosales')).toEqual([
      'Nel poster 3 delle 9 famiglie di Rosales',
      'Mancano, tra gli altri: Rhamnaceae, Ulmaceae, Cannabaceae, Elaeagnaceae e Dirachmaceae'
    ]);
    // The article agrees with the number as it is read.
    expect(coverageOf('Pinaceae')[0]).toBe('Nel poster 1 degli 11 generi di Pinaceae');
    expect(coverageOf('Fabaceae')[0]).toBe('Nel poster 1 degli 8 sottogruppi di Fabaceae');
    expect(coverageOf('Cupressaceae')[0]).toBe('Nel poster 2 dei 30 generi di Cupressaceae');
    // Mixed ranks: subgroups, and no breakdown by Open Tree's ranks, which the cards do not have.
    expect(coverageOf('Rosoideae')).toEqual([
      'Nel poster 3 dei 6 sottogruppi di Rosoideae',
      'Mancano: Colurieae, Sanguisorbeae e Filipendula'
    ]);
    // Open Tree's units are genera, the cards tribes: neither rank names the 38 units.
    expect(coverageOf('Moraceae')[0]).toBe('Nel poster 1 dei 38 sottogruppi di Moraceae');
    // The cards say CLASSE, Open Tree subclass: all of them are in the poster, as the cards' rank.
    expect(coverageOf('Gimnosperme')).toEqual(['Tutte le classi di Gimnosperme sono nel poster']);
    // Through the anonymous clades the cards hang from.
    expect(coverageOf('magnoliidi')).toEqual(['Tutti gli ordini di magnoliidi sono nel poster']);
    expect(coverageOf('Ginkgoaceae')).toEqual(['L’unico genere di Ginkgoaceae è nel poster']);
    // A breakdown only where it is the cards: three orders and a clade.
    expect(coverageOf('Angiosperme')).toEqual([
      'Tutti i sottogruppi di Angiosperme sono nel poster (3 ordini e 1 clade)'
    ]);
    expect(coverageOf('mesangiosperme')).toEqual(['Tutti i sottogruppi di mesangiosperme sono nel poster']);
  });

  it('non dà numeri né esempi per le specie, e comincia dal disaccordo quando non conta nulla', () => {
    // Open Tree's species lists hold synonyms and hybrids.
    expect(coverageOf('Solanum')).toEqual(['Nel poster solo alcune specie di Solanum']);
    expect(coverageOf('Larix')).toEqual(['Nel poster solo alcune specie di Larix']);
    // Nothing counted because Open Tree files the poster's children elsewhere: that leads, with no '0 di N'.
    expect(coverageOf('Lathyrus')).toEqual(['Open Tree colloca Lathyrus oleraceus in Pisum']);
    expect(coverageOf('Aroideae')).toEqual(['Open Tree colloca Philodendreae in Philodendroideae']);
    // Open Tree counts two of the three subfamily cards as one of its own: that leads, and its count and missing
    // subfamilies, which are not the cards', are not given.
    expect(coverageOf('Araceae')).toEqual([
      'Open Tree riunisce Aroideae e Zamioculcadoideae in un solo gruppo, Aroideae',
      'Nel poster solo alcune sottofamiglie di Araceae'
    ]);
    // A species still to identify is named as the poster names it, never by its placeholder.
    expect(coverageOf('Spathiphyllum')).toEqual([
      'Nel poster solo alcune specie di Spathiphyllum',
      'Senza un taxon proprio in Open Tree: Spathiphyllum sp.'
    ]);
    // A hybrid is left out of every count, and blamed on no one; the poster still shows only some species.
    expect(coverageOf('Fragaria')).toEqual([
      'Nel poster solo alcune specie di Fragaria',
      'Escluso dal conteggio dei membri: Fragaria x ananassa'
    ]);
    for (const [parentId, coverage] of Object.entries(BRANCH_SUPPORT.coverage)) {
      const lines = text(coverageLines(parentId, 'X', nameOf));
      expect(lines.join('\n'), parentId).not.toMatch(/\?\?|\b0 (di|dei|degli|delle)\b/);
      if (coverage.countsReliable === false || coverage.mergedChildIds)
        expect(lines.join('\n'), parentId).not.toMatch(/\d|Mancano/);
    }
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
      const counted = coverage.countsReliable !== false && !coverage.representedElsewhere && !coverage.mergedChildIds;
      if (coverage.status === 'partial' && counted) {
        expect(lines[0], parentId).toMatch(/^Nel poster \d+ (dei|degli|delle|dell’unic[ao]) /);
      } else
        expect(
          lines.filter((line) => /^Nel poster \d/.test(line)),
          parentId
        ).toEqual([]);
    }
  });

  it('nomina le unità col rango delle schede, mai con uno che le contraddice', () => {
    const partial = (childRank?: string, ranks?: Record<string, number>) => ({
      status: 'partial' as const,
      childRank,
      ranks
    });
    // Open Tree's rank agrees with the cards'.
    expect(rankNoun(partial('family'), ['famiglia', 'famiglia'])).toMatchObject({ one: 'famiglia', many: 'famiglie' });
    expect(rankNoun(partial('tribe'), ['tribù'])).toMatchObject({ one: 'tribù', many: 'tribù' });
    // It does not, or the units' ranks are mixed, or the cards' are: subgroups.
    expect(rankNoun(partial('genus'), ['tribù'])).toMatchObject({ many: 'sottogruppi' });
    expect(rankNoun(partial('no rank'), ['clade'])).toMatchObject({ many: 'sottogruppi' });
    expect(rankNoun(partial('family', { family: 36, genus: 1 }), ['famiglia'])).toMatchObject({ many: 'sottogruppi' });
    expect(rankNoun(partial('order'), ['ordine', 'clade'])).toMatchObject({ many: 'sottogruppi' });
    expect(rankNoun(partial('order'), [null])).toMatchObject({ many: 'sottogruppi' });
    expect(rankNoun(partial(), [])).toMatchObject({ many: 'sottogruppi' });
    // All in the poster: the units are the cards, by the cards' rank.
    expect(rankNoun({ status: 'complete', childRank: 'subclass' }, ['classe'])).toMatchObject({ many: 'classi' });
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
    expect(supportedBy(['a'])).toBe('Raggruppamento sostenuto da 1 studio (A)');
    expect(supportedBy(['a', 'b'])).toBe('Raggruppamento sostenuto da 2 studi (A e B)');
    expect(supportedBy(['a', 'b', 'c'])).toBe('Raggruppamento sostenuto da 3 studi (A, B e C)');
    expect(supportedBy(['a', 'b', 'c', 'd'])).toBe('Raggruppamento sostenuto da 4 studi (A, B, C e un altro)');
    expect(supportedBy(['a', 'b', 'c', 'd', 'e', 'e'])).toBe('Raggruppamento sostenuto da 5 studi (A, B, C e altri 2)');
    expect(supportedBy(['a', 'e'])).toBe('Raggruppamento sostenuto da 2 studi (A ed E)');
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
      expect(linesOf(verdict('contested', evidence))).toEqual(['Sostenuto da 3 studi, contestato da 1 studio (D)']);
      expect(linesOf(verdict('contested', { ...evidence, unsampledUnits: [idOf('Pinales')] }))).toEqual([
        'Incerto: contestato da 1 studio (D), sostenuto da 3 studi, che non campionano tutti i figli'
      ]);
      // With no dissent, the supporters are cited after their count, not after what they leave out.
      const unsampled = { supportingStudies: ['a', 'b'], unsampledUnits: [idOf('Pinales')] };
      expect(linesOf(verdict('contested', unsampled))).toEqual([
        'Incerto: sostenuto da 2 studi (A e B), che non campionano tutti i figli'
      ]);
    });

    it('non conta da nessuna parte gli studi con risultati in entrambi i sensi', () => {
      // A study both ways is the only dissent: just supported, and named apart.
      expect(
        linesOf(verdict('contested', { supportingStudies: ['a', 'b'], contestingStudies: [], mixedStudies: ['d'] }))
      ).toEqual(['Raggruppamento sostenuto da 2 studi (A e B)', 'D ha risultati in entrambi i sensi']);
      expect(
        linesOf(verdict('contested', { supportingStudies: ['a'], contestingStudies: ['b'], mixedStudies: ['c', 'd'] }))
      ).toEqual([
        'Incerto: contestato da 1 studio (B), sostenuto da 1 studio',
        'C e D hanno risultati in entrambi i sensi'
      ]);
      // Each study once, however often the list repeats it.
      expect(linesOf(verdict('contested', { supportingStudies: ['a'], mixedStudies: ['d', 'd'] }))[1]).toBe(
        'D ha risultati in entrambi i sensi'
      );
      expect(linesOf(verdict('contested', { mixedStudies: ['d'] }))).toEqual([
        'Incerto: nessuno studio di Open Tree lo decide',
        'D ha risultati in entrambi i sensi'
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
      expect(linesOf(verdict('contradicted'), data)).toEqual([
        'L’albero di sintesi di Open Tree disegna diversamente questo raggruppamento'
      ]);
      expect(linesOf(verdict('contradicted', {}, 'root'), data)).toEqual([
        'L’albero di sintesi di Open Tree raggruppa invece Pinales con Cupressales, e Araucariales con Gnetopsida e Pinaceae'
      ]);
      // An inner junction names the taxa from outside it that Open Tree puts in it.
      const mixed = verdict('contradicted');
      const withTaxa: JunctionAbove = {
        ...mixed,
        planned: { ...mixed.planned!, mixedWith: [idOf('Gnetopsida'), idOf('Cycadopsida')] }
      };
      expect(linesOf(withTaxa, data)).toEqual([
        'L’albero di sintesi di Open Tree raggruppa invece Araucariales e Cupressales con Gnetopsida e Cycadopsida'
      ]);
      // At the root, beside the alternatives, they are named with the clade's own members.
      const root = { ...data.clades[base.parentId], mixedWith: [idOf('Cycadopsida')] };
      expect(linesOf(verdict('contradicted', {}, 'root'), { ...data, clades: { [base.parentId]: root } })).toEqual([
        'L’albero di sintesi di Open Tree raggruppa invece Pinales con Cupressales, e Araucariales con Gnetopsida e Pinaceae; il suo gruppo più piccolo che contiene Pinales, Araucariales e Cupressales comprende anche Cycadopsida'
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
        'Posizione data dalla classificazione',
        'Per l’albero di sintesi di Open Tree, i membri di Kalanchoe e Crassula sono mescolati fra loro'
      ]);
      const rake = mixed({ ...crassulaceae, junction: { ...crassulaceae.junction, shape: 'rake' } });
      expect(linesOf(rake)).toEqual([
        'Ordine di divergenza non noto',
        'Posizione data dalla classificazione',
        'Per l’albero di sintesi di Open Tree, i membri di Kalanchoe e Crassula sono mescolati fra loro'
      ]);
    });

    it('nomina soltanto i taxa che attraversano i bracci di questo snodo', () => {
      // Another junction of the plan records a crossing for a member this one does not nest: it is not named here.
      const gnetopsida = describeBranches(idOf('Gnetopsida'), seed.nodes, activePlacements(seed.placements)).above!;
      const plan = gnetopsida.plan!;
      const elsewhere = {
        member: idOf('Cycadopsida'),
        siblings: [idOf('Ginkgoopsida')],
        with: [idOf('Pinaceae')],
        outside: []
      };
      const withOther: JunctionAbove = {
        ...gnetopsida,
        plan: { ...plan, root: { ...plan.root, nestedVia: [...(plan.root.nestedVia ?? []), elsewhere] } }
      };
      expect(linesOf(withOther)).toEqual(linesOf(gnetopsida));
      expect(linesOf(withOther).join('\n')).not.toMatch(/Pinaceae/);
    });

    it('non dice che il poster ha alcune specie di un genere quando non ne conta nessuna', () => {
      // Species-level, nothing counted, and no poster species unknown to Open Tree or left out: no line at all.
      const species = {
        status: 'partial' as const,
        represented: 0,
        total: 20,
        childRank: 'species',
        countsReliable: false as const
      };
      const data = (extra: object = {}): VerdictData => ({
        ...BRANCH_SUPPORT,
        coverage: { [idOf('Larix')]: { ...species, ...extra } }
      });
      expect(coverageLines(idOf('Larix'), 'Larix', nameOf, data())).toEqual([]);
      // A poster species Open Tree does not know is still one of the genus'.
      expect(
        text(coverageLines(idOf('Larix'), 'Larix', nameOf, data({ unmatchedChildIds: [idOf('Larix decidua')] })))
      ).toEqual(['Nel poster solo alcune specie di Larix', 'Senza un taxon proprio in Open Tree: Larix decidua']);
    });

    it('quando Open Tree riunisce figli del poster comincia da questo, senza conto né mancanti', () => {
      const cupressaceae = idOf('Cupressaceae');
      const merged = { mergedChildIds: { Cupressus: [idOf('Cupressus'), idOf('Juniperus')] } };
      const data = (extra: object): VerdictData => ({
        ...BRANCH_SUPPORT,
        coverage: { [cupressaceae]: { ...BRANCH_SUPPORT.coverage[cupressaceae], ...extra } }
      });
      expect(text(coverageLines(cupressaceae, 'Cupressaceae', nameOf, data(merged)))).toEqual([
        'Open Tree riunisce Cupressus e Juniperus in un solo gruppo, Cupressus',
        'Nel poster solo alcuni generi di Cupressaceae'
      ]);
      // Every unit shown: the count stays, after the disagreement.
      const complete = { ...merged, status: 'complete', represented: 30, missingExamples: undefined };
      expect(text(coverageLines(cupressaceae, 'Cupressaceae', nameOf, data(complete)))).toEqual([
        'Open Tree riunisce Cupressus e Juniperus in un solo gruppo, Cupressus',
        'Tutti i generi di Cupressaceae sono nel poster'
      ]);
    });

    it('non dà numeri per un clade anonimo, anche se misurato', () => {
      // Measured as magnoliidi, whose cards are orders.
      const measured = { status: 'complete' as const, represented: 4, total: 4, childRank: 'order' };
      const data = (reason?: 'local_clade'): VerdictData => ({
        ...BRANCH_SUPPORT,
        coverage: { [idOf('magnoliidi')]: { ...measured, ...(reason ? { reason } : {}) } }
      });
      expect(text(coverageLines(idOf('magnoliidi'), 'X', nameOf, data()))).toEqual([
        'Tutti gli ordini di X sono nel poster'
      ]);
      expect(coverageLines(idOf('magnoliidi'), 'X', nameOf, data('local_clade'))).toEqual([]);
    });
  });

  it('dice da dove vengono i verdetti', () => {
    expect(provenanceLine()).toBe('Open Tree · albero di sintesi 16.1 · tassonomia 3.7 · verificato il 30/09/2026');
    expect(
      provenanceLine({
        ...BRANCH_SUPPORT.provider,
        synthId: 'opentree17.0',
        taxonomyVersion: 'ott3.8',
        recordedOn: '2027-01-05'
      })
    ).toBe('Open Tree · albero di sintesi 17.0 · tassonomia 3.8 · verificato il 05/01/2027');
  });
});
