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
function placementOf(
  name: string,
  nodes: ScientificNode[] = seed.nodes,
  placements: Placement[] = seed.placements,
  data?: VerdictData
) {
  const view = visibleTree({ nodes, placements, collapsedIds: [], rankFilter: null });
  const id = nodes.find((node) => node.canonicalName === name)!.id;
  const { above, uncertain } = describeBranches(id, view.nodes, view.placements, view);
  return placementLines(above, nodeNamer(nodes, placements), data, { nodeId: id, placements: uncertain });
}
const coverageOf = (name: string) => text(coverageLines(idOf(name), name, nameOf));
/** Every line the Inspector says of the grouping above a taxon, for each taxon of the poster. */
function everyPlacementLine(): Array<[string, string]> {
  const view = visibleTree({ nodes: seed.nodes, placements: seed.placements, collapsedIds: [], rankFilter: null });
  return seed.nodes
    .filter((node) => node.kind !== 'branch')
    .flatMap((node) => {
      const { above, uncertain } = describeBranches(node.id, view.nodes, view.placements, view);
      const lines = placementLines(above, nameOf, undefined, { nodeId: node.id, placements: uncertain });
      return text(lines).map((line): [string, string] => [node.id, line]);
    });
}

describe('verdetti di Open Tree nell’inspector', () => {
  it('dice come Open Tree sostiene il raggruppamento sopra un taxon, con gli studi', () => {
    // Supported: every supporting study counted, three named, the rest counted. Supported, never confirmed.
    // Each status line names the grouping it judges, from the taxon's arm: here, with Cupressales.
    expect(text(placementOf('Araucariales'))).toEqual([
      'Raggruppamento con Cupressales sostenuto da 6 studi (Morris et al. 2018, Leslie et al. 2018, Laurin-Lemay et al. 2012 e altri 3)'
    ]);
    // Contested by a minority: solid, and the dissenting study named and linked.
    const nymphaeales = placementOf('Nymphaeales');
    expect(text(nymphaeales)).toEqual([
      'Raggruppamento con il gruppo di Austrobaileyales e delle mesangiosperme sostenuto da 8 studi, contestato da 1 studio (Laurin-Lemay et al. 2012)'
    ]);
    expect(nymphaeales[0]).toContainEqual({
      id: 'pg_1242',
      label: 'Laurin-Lemay et al. 2012',
      url: 'https://tree.opentreeoflife.org/curator/study/view/pg_1242'
    });
    // The groupings among the core lamiid orders that the studies reject are not drawn: Boraginales hangs from the
    // rake of the group they share with Lamiales, which six studies support. The rejected groupings that held it
    // say why the order is not known, with their studies for and against; the grouping the status line judges
    // names every arm of the rake, Lamiales too. Lamiales was in none: the largest says it would leave it out.
    expect(text(placementOf('Boraginales'))).toEqual([
      'Gli studi respingono i raggruppamenti Boraginales + Gentianales + Vahliales + Solanales (1 studio a favore, 7 contro) e Boraginales + Gentianales (1 studio a favore, 7 contro), e non concordano su un’alternativa: il poster non ne disegna l’ordine',
      'Raggruppamento con Gentianales, Vahliales, Lamiales e Solanales sostenuto da 6 studi (Zuntini et al. 2024, Zanne et al. 2013, Magallón et al. 2015 e altri 3)'
    ]);
    expect(text(placementOf('Lamiales'))[0]).toBe(
      'Gli studi respingono il raggruppamento Boraginales + Gentianales + Vahliales + Solanales (1 studio a favore, 7 contro), che escluderebbe Lamiales, e non concordano su un’alternativa: il poster non ne disegna l’ordine'
    );
    expect(text(placementOf('Ceratophyllales'))[0]).toBe(
      'Gli studi respingono il raggruppamento Chloranthales + magnoliidi + monocotiledoni + Ceratophyllales (nessuno studio a favore, 6 contro) e non concordano su un’alternativa: il poster non ne disegna l’ordine'
    );
  });

  it('dice su ogni rastrello quali raggruppamenti gli studi respingono, con i loro conti', () => {
    const view = visibleTree({ nodes: seed.nodes, placements: seed.placements, collapsedIds: [], rankFilter: null });
    let said = 0;
    for (const plan of Object.values(BRANCH_SUPPORT.parents)) {
      const stack: Junction[] = [plan.root];
      for (let junction = stack.pop(); junction; junction = stack.pop()) {
        stack.push(...junction.arms.flatMap((arm) => ('childId' in arm ? [] : [arm])));
        if (!junction.dissolved?.length) continue;
        for (const arm of junction.arms) {
          if (!('childId' in arm)) continue;
          const { above } = describeBranches(arm.childId, view.nodes, view.placements, view);
          const rejected = junction.dissolved.filter((grouping) =>
            grouping.arms.some((ids) => ids.includes(arm.childId))
          );
          const lines = text(placementLines(above, nameOf));
          const [first] = lines;
          said += 1;
          // The groupings the line judges: those that hold the arm, else the largest ones, which would exclude it.
          const members = (grouping: (typeof rejected)[number]) => grouping.arms.flat();
          const judged = rejected.length
            ? rejected
            : junction.dissolved.filter(
                (grouping) =>
                  !junction.dissolved!.some(
                    (other) =>
                      members(other).length > members(grouping).length &&
                      members(grouping).every((id) => members(other).includes(id))
                  )
              );
          // Whether the studies against them agree on another grouping is said only as the data has it.
          const agreed = judged.filter((grouping) => grouping.alternative);
          const alternatives = lines.filter((line) => line.startsWith('Gli studi contrari'));
          expect(alternatives.length > 0, arm.childId).toBe(agreed.length > 0);
          for (const line of alternatives)
            expect(line, arm.childId).toMatch(/^Gli studi contrari( a .+)? raggruppano invece .+, senza .+$/);
          const tail = agreed.length
            ? ': il poster non ne disegna l’ordine'
            : ', e non concordano su un’alternativa: il poster non ne disegna l’ordine';
          if (!rejected.length) {
            // An arm the groupings left out: they would exclude it.
            expect(first, arm.childId).toMatch(
              new RegExp(
                `^Gli studi respingono (il raggruppamento|i raggruppamenti) .+, che (escluderebbe|escluderebbero) ` +
                  `${nameOf.the(arm.childId).replace(/[()]/g, '\\$&')}${tail}$`
              )
            );
            continue;
          }
          expect(first, arm.childId).toMatch(/^Gli studi respingono (il raggruppamento|i raggruppamenti) /);
          expect(
            first.endsWith(
              agreed.length ? tail : ' e non concordano su un’alternativa: il poster non ne disegna l’ordine'
            ),
            arm.childId
          ).toBe(true);
          if (agreed.length) expect(first, arm.childId).not.toContain('non concordano');
          expect(first, arm.childId).not.toContain('escluderebb');
          for (const grouping of rejected) {
            const supporting = grouping.supportingStudies.length;
            const counts = `(${supporting ? `${supporting} ${supporting === 1 ? 'studio' : 'studi'}` : 'nessuno studio'} a favore, ${grouping.contestingStudies.length} contro)`;
            expect(first, arm.childId).toContain(`${grouping.arms.flat().map(nameOf).join(' + ')} ${counts}`);
          }
        }
      }
    }
    expect(said).toBeGreaterThan(5);
    // As the owner reads it: Pentapetalae's two super-orders, which five studies of six separate.
    expect(text(placementOf('superasteridi'))[0]).toBe(
      'Gli studi respingono il raggruppamento superrosidi + superasteridi (1 studio a favore, 5 contro) e non concordano su un’alternativa: il poster non ne disegna l’ordine'
    );
  });

  it('dice l’alternativa degli studi contrari solo quando tutti la condividono', () => {
    // #0357: every study against the groupings of Escalloniales groups Bruniales, Apiales, Paracryphiales and
    // Dipsacales without it. Said once, on a line of its own, for every grouping that shares it.
    expect(text(placementOf('Escalloniales')).slice(0, 2)).toEqual([
      'Gli studi respingono i raggruppamenti Escalloniales + Paracryphiales + Dipsacales + Apiales (1 studio a favore, 4 contro), Escalloniales + Paracryphiales + Dipsacales (1 studio a favore, 4 contro) ed Escalloniales + Paracryphiales (1 studio a favore, 4 contro): il poster non ne disegna l’ordine',
      'Gli studi contrari raggruppano invece Bruniales, Apiales, Paracryphiales e Dipsacales, senza Escalloniales'
    ]);
    expect(text(placementOf('Bruniales')).slice(0, 2)).toEqual([
      'Gli studi respingono il raggruppamento Escalloniales + Paracryphiales + Dipsacales + Apiales (1 studio a favore, 4 contro), che escluderebbe Bruniales: il poster non ne disegna l’ordine',
      'Gli studi contrari raggruppano invece Bruniales, Apiales, Paracryphiales e Dipsacales, senza Escalloniales'
    ]);
    // The lamiids: only the studies against Vahliales + Solanales agree, which the line names; of the outer grouping,
    // whose opponents disagree, nothing is claimed.
    expect(text(placementOf('Vahliales')).slice(0, 2)).toEqual([
      'Gli studi respingono i raggruppamenti Boraginales + Gentianales + Vahliales + Solanales (1 studio a favore, 7 contro) e Vahliales + Solanales (nessuno studio a favore, 3 contro): il poster non ne disegna l’ordine',
      'Gli studi contrari a Vahliales + Solanales raggruppano invece Boraginales, Gentianales, Lamiales e Solanales, senza Vahliales'
    ]);
    // Faboideae: two studies against Laburnum + Dalbergieae pair Dalbergieae with Fabeae, Zanne et al. 2013 pairs
    // Laburnum with Fabeae: they agree on no alternative, which the line says.
    expect(text(placementOf('Fabeae'))).toEqual([
      'Gli studi respingono il raggruppamento Laburnum + Dalbergieae (1 studio a favore, 3 contro), che escluderebbe Fabeae, e non concordano su un’alternativa: il poster non ne disegna l’ordine',
      'Appartenenza data dalla classificazione'
    ]);
  });

  it('spiega il rastrello anche quando un filtro lo ripiega nella radice di un genitore nominato', () => {
    // Under the family filter the lamiids draw only Gentianales, Lamiales and Solanales: the core lamiids' rake is
    // their root, given by the classification, which gives only who belongs; the rejected groupings still say why.
    const families = visibleTree({
      nodes: seed.nodes,
      placements: seed.placements,
      collapsedIds: [],
      rankFilter: 'famiglia'
    });
    const above = describeBranches(idOf('Lamiales'), families.nodes, families.placements, families).above!;
    expect(above.junction).toMatchObject({ id: 'root', status: 'given', shape: 'rake' });
    expect(above.planned?.dissolved).toBeUndefined();
    expect(above.armsPlanned?.dissolved).toHaveLength(3);
    expect(text(placementLines(above, nameOf))).toEqual([
      'Gli studi respingono il raggruppamento Boraginales + Gentianales + Vahliales + Solanales (1 studio a favore, 7 contro), che escluderebbe Lamiales, e non concordano su un’alternativa: il poster non ne disegna l’ordine',
      'Appartenenza data dalla classificazione'
    ]);
  });

  it('nomina gli studi con risultati in entrambi i sensi, che non contano da nessuna parte', () => {
    // Zuntini et al. 2024 both supports and contests Poales' grouping: named apart, linked.
    const poales = placementOf('Poales');
    expect(text(poales)).toEqual([
      'Incerto il raggruppamento con il gruppo di Commelinales e Zingiberales: contestato da 4 studi (Zanne et al. 2013, Magallón et al. 2015, Soltis et al. 2011 e un altro), sostenuto da 3 studi',
      'Zuntini et al. 2024 ha risultati in entrambi i sensi'
    ]);
    expect(poales[1][0]).toMatchObject({ id: 'ot_2304', label: 'Zuntini et al. 2024' });
    // With its only dissent both ways, a grouping is just supported: #0074, 8 against none, above
    // the anonymous clade of Dioscoreales and Pandanales.
    const above = describeBranches('legacy-0075', seed.nodes, activePlacements(seed.placements)).above!;
    expect(above.planned?.evidence?.mixedStudies).toEqual(['ot_2304']);
    expect(text(placementLines(above, nameOf))).toEqual([
      expect.stringMatching(/^Raggruppamento con .+ sostenuto da 8 studi \(.+ e altri 5\)$/),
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
    // Rosales' own alternative places Fagales; the anonymous clade beside it places Rosales too. Fagales moves at
    // this fork: in short, after.
    expect(text(placementOf('Rosales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Fabales con Fagales, e Rosales con Cucurbitales',
      'Posizione incerta di Fagales per l’albero di sintesi di Open Tree'
    ]);
    // Fagales' own line says it sits beside Fabales: the alternative that says the same goes.
    expect(text(placementOf('Fagales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Rosales con Cucurbitales',
      'Posizione incerta di Fagales: l’albero di sintesi di Open Tree lo colloca accanto a Fabales'
    ]);
    // The COM clade moves (F1): the fork keeps the studies of its test among the fabids, and COM's own line says
    // where Open Tree places it. Open Tree does not keep it together: it mixes its members with those orders (M4).
    expect(text(placementOf('clade COM'))).toEqual([
      'Posizione incerta del clade COM: l’albero di sintesi di Open Tree ne mescola i membri con Sapindales, Huerteales, Brassicales e Malvales',
      'Raggruppamento con il clade azotofissatore sostenuto da 8 studi, contestato da 1 studio (Morris et al. 2018)'
    ]);
    expect(text(placementOf('clade azotofissatore'))).toEqual([
      'Raggruppamento con il clade COM sostenuto da 8 studi, contestato da 1 studio (Morris et al. 2018)',
      'Posizione incerta del clade COM per l’albero di sintesi di Open Tree'
    ]);
    // Taxa from outside that the synthetic tree puts in the grouping are said as such, never as taxa its members join.
    // After an alternative they are placed among the grouping's own taxa, named: 'questo raggruppamento' would read as
    // the pair just named, which holds none of them (Celastrales with Malpighiales is a clean pair in the synth).
    // Oxalidales no longer moves at #0257: Huerteales explains it there.
    expect(text(placementOf('Oxalidales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Celastrales con Malpighiales, e colloca Sapindales, Huerteales, Brassicales e Malvales tra Oxalidales e Malpighiales'
    ]);
    // An anonymous clade among the grouping's arms by its taxa. Myrtales with Picramniales, Sapindales, Huerteales,
    // Brassicales and Malvales is a clade among the malvids only: in the wider tree it holds every fabid (Myrtales sits
    // beside Zygophyllales), so it is not said (M1).
    expect(text(placementOf('Myrtales'))[0]).toBe(
      'L’albero di sintesi di Open Tree raggruppa invece Geraniales con Crossosomatales, e colloca le eurosidi I (fabidi) tra Myrtales, Crossosomatales e altri 5'
    );
    // Nor Santalales with Caryophyllales, a pair among the superasterids only: Open Tree puts the superrosids between
    // them, as Santalales' own line says.
    expect(text(placementOf('Santalales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Berberidopsidales con le asteridi, e colloca le superrosidi tra Santalales, Caryophyllales e le asteridi',
      'Posizione incerta di Santalales: l’albero di sintesi di Open Tree lo colloca accanto alle superrosidi',
      'Posizione incerta di Caryophyllales per l’albero di sintesi di Open Tree'
    ]);
    expect(text(placementOf('asteridi'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Berberidopsidales con le asteridi, e colloca le superrosidi tra Caryophyllales e le asteridi'
    ]);
    // Whatever the data says, a panel never prints an alternative that a placement line contradicts: with the pair
    // put back into #0287's alternatives, as the verification once had it, neither panel says it, since Santalales'
    // line puts it beside the superrosids.
    const pair = { units: [idOf('Santalales'), idOf('Caryophyllales')], status: 'contested' as const };
    const before: VerdictData = {
      ...BRANCH_SUPPORT,
      clades: {
        ...BRANCH_SUPPORT.clades,
        'legacy-0287': {
          ...BRANCH_SUPPORT.clades['legacy-0287'],
          synthAlternatives: [...(BRANCH_SUPPORT.clades['legacy-0287'].synthAlternatives ?? []), pair]
        }
      }
    };
    for (const name of ['Santalales', 'asteridi', 'Caryophyllales']) {
      const lines = text(placementOf(name, seed.nodes, seed.placements, before));
      expect(lines.join('\n'), name).not.toMatch(/Santalales con Caryophyllales/);
      expect(lines[0], name).toMatch(
        /^L’albero di sintesi di Open Tree raggruppa invece Berberidopsidales con le asteridi/
      );
    }
    // Open Tree's placements and alternatives are compared in the tree the verification read: with Berberidopsidales
    // moved into the superrosids by the user, Berberidopsidales with the asterids still holds beside Santalales' place
    // next to the superrosids, as it does in Open Tree.
    const moved = seed.placements.map((placement) =>
      placement.childId === idOf('Berberidopsidales') && placement.status === 'active'
        ? { ...placement, parentId: idOf('superrosidi') }
        : placement
    );
    expect(text(placementOf('asteridi', seed.nodes, moved))).toEqual(text(placementOf('asteridi')));
    // Caryophyllales beside Santalales is its own line's: one line per fact. The superrosids are among Caryophyllales
    // and the asterids, not in the pair of Berberidopsidales and the asterids.
    expect(text(placementOf('Caryophyllales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Berberidopsidales con le asteridi, e colloca le superrosidi tra Caryophyllales e le asteridi',
      'Posizione incerta di Caryophyllales: l’albero di sintesi di Open Tree lo colloca accanto alle superrosidi e a Santalales'
    ]);
    for (const [id, line] of everyPlacementLine())
      expect(line, id).not.toMatch(/raggruppa invece .+ colloca in questo raggruppamento/);
    // Plain Italian: no 'gruppo più piccolo che contiene'.
    for (const [id, line] of everyPlacementLine()) expect(line, id).not.toMatch(/più piccolo/);
    // No line puts them where 'vi' would point, in the alternative just named.
    for (const [id, line] of everyPlacementLine()) expect(line, id).not.toMatch(/\bvi colloca\b/);
    // Never 'does not separate {members} from …', nor a bystander that 'groups with': only the taxa that move are
    // placed, and only Open Tree's polytomies are 'not separated', by name (Crassula from Kalanchoe).
    for (const [id, line] of everyPlacementLine()) {
      expect(line, id).not.toMatch(/si raggrupp|stanno fuori|sta fuori/);
      if (/non separa/.test(line)) expect(line, id).toMatch(/^Open Tree non separa [^,]+ da [^,]+$/);
    }
    // Garryales with the core lamiids: an inner junction, which Open Tree mixes with Aquifoliales. Garryales leaving or
    // Aquifoliales would explain it alike; Aquifoliales already moves to Garryales at the euasterids' fork, so it is
    // the one said to move, from outside. The grouping keeps its studies, one for and one against.
    expect(text(placementOf('Garryales'))).toEqual([
      'Incerto il raggruppamento con Icacinales, Boraginales e altri 4: contestato da 1 studio (Zanne et al. 2013), sostenuto da 1 studio',
      'L’albero di sintesi di Open Tree colloca in questo raggruppamento anche Aquifoliales, di posizione incerta'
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

  it('dice dove Open Tree colloca il taxon che si sposta, e in breve sulla biforcazione, mai uno spettatore', () => {
    // The fork keeps the stroke of its evidence, which leads; the taxa that move at it follow, in short.
    expect(text(placementOf('Gnetopsida'))).toEqual([
      'Raggruppamento con Pinopsida sostenuto da 4 studi (Morris et al. 2018, Laurin-Lemay et al. 2012, Qiu et al. 2006 e un altro)',
      'Posizione incerta di Pinales per l’albero di sintesi di Open Tree'
    ]);
    // The taxon that moves says where Open Tree puts it: beside its sister group in the synthetic tree. The
    // classification still places it, which the line beside a disputed placement leaves out.
    expect(text(placementOf('Pinales'))).toEqual([
      'Posizione incerta di Pinales: l’albero di sintesi di Open Tree lo colloca accanto ad Araucariales, Cupressales e Gnetopsida'
    ]);
    expect(text(placementOf('Metteniusales'))[0]).toBe(
      'Posizione incerta di Metteniusales: l’albero di sintesi di Open Tree lo colloca accanto ad Asterales, Escalloniales, Bruniales, Apiales, Paracryphiales e Dipsacales'
    );
    // Aquifoliales moves to Garryales, on the lamiid side; Garryales stays put.
    expect(text(placementOf('Aquifoliales'))).toEqual([
      'Posizione incerta di Aquifoliales: l’albero di sintesi di Open Tree lo colloca accanto a Garryales'
    ]);
    // Dilleniales, not the whole of Pentapetalae, sits beside Gunnerales; the root is the classification's.
    expect(text(placementOf('Gunnerales'))).toEqual([
      'Posizione data dalla classificazione',
      'Posizione incerta di Dilleniales per l’albero di sintesi di Open Tree'
    ]);
    expect(text(placementOf('Dilleniales'))).toEqual([
      'Posizione incerta di Dilleniales: l’albero di sintesi di Open Tree lo colloca accanto a Gunnerales',
      'Gli studi respingono il raggruppamento superrosidi + superasteridi (1 studio a favore, 5 contro), che escluderebbe Dilleniales, e non concordano su un’alternativa: il poster non ne disegna l’ordine',
      'Posizioni incerte di Santalales e Caryophyllales per l’albero di sintesi di Open Tree'
    ]);
    expect(text(placementOf('rosidi'))[1]).toBe('Posizione incerta di Vitales per l’albero di sintesi di Open Tree');
    expect(text(placementOf('Vitales'))).toEqual([
      'Posizione incerta di Vitales: l’albero di sintesi di Open Tree lo colloca accanto a Saxifragales, alle eurosidi I (fabidi) e alle eurosidi II (malvidi)'
    ]);
    // A taxon that moves at several forks: the outermost, which the inner ones only refine.
    expect(text(placementOf('Santalales'))[1]).toBe(
      'Posizione incerta di Santalales: l’albero di sintesi di Open Tree lo colloca accanto alle superrosidi'
    );
    // Contradicted, in one sentence: Fagales moves at another fork.
    expect(text(placementOf('Cucurbitales'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Fabales con Fagales, e Rosales con Cucurbitales'
    ]);
    // Huerteales explains both the nesting at #0257 and Oxalidales from outside in its MRCA: one taxon moves there.
    expect(text(placementOf('Sapindales'))).toEqual([
      'Raggruppamento con il gruppo di Huerteales, Brassicales e Malvales sostenuto da 11 studi, contestato da 1 studio (Barber et al. 2016)',
      'Posizione incerta di Huerteales per l’albero di sintesi di Open Tree'
    ]);
    // A taxon from outside that moves into the grouping is said as such (the COM clade among the malvid orders).
    // #0255 is solid on its own studies once the COM clade moves; COM's arm is the dashed one.
    expect(text(placementOf('Picramniales'))).toEqual([
      'Raggruppamento con il gruppo di Sapindales, Huerteales e altri 2 sostenuto da 10 studi, contestato da 2 studi (Barber et al. 2016 e Zanne et al. 2013)',
      'L’albero di sintesi di Open Tree colloca in questo raggruppamento anche il clade COM, di posizione incerta'
    ]);
    // Pentapetalae is a rake now that the studies reject (superrosidi, superasteridi).
    expect(text(placementOf('superrosidi'))[2]).toBe(
      'Posizioni incerte di Santalales e Caryophyllales per l’albero di sintesi di Open Tree'
    );
    expect(text(placementOf('Berberidopsidales'))).toEqual([
      'Posizione data dalla classificazione',
      'Posizioni incerte di Santalales e Caryophyllales per l’albero di sintesi di Open Tree'
    ]);
    // Among the monocots Asparagales or the commelinids moving would explain #0078 alike, and neither moves at a fork
    // above: neither is blamed, the split is uncertain.
    expect(text(placementOf('commelinidi'))).toEqual([
      'L’albero di sintesi di Open Tree raggruppa invece Liliales con Asparagales'
    ]);
    expect(text(placementOf('Liliales'))).toEqual([
      'Incerta la divisione tra Liliales e il gruppo di Asparagales e delle commelinidi: l’albero di sintesi di Open Tree ne mescola i membri',
      'Raggruppamento con il gruppo di Asparagales e delle commelinidi sostenuto da 8 studi, contestato da 1 studio (Ruhfel et al. 2014)'
    ]);
    expect(text(placementOf('euasteridi I (lamiidi)'))[1]).toBe(
      'Posizioni incerte di Metteniusales e Aquifoliales per l’albero di sintesi di Open Tree'
    );
    // No three taxa explain how Open Tree mixes the fabids and the malvids: the split itself is uncertain, which
    // leads, and no bystander (Picramniales, Huerteales, Myrtales, Zygophyllales) is said to move.
    expect(text(placementOf('eurosidi I (fabidi)'))).toEqual([
      'Incerta la divisione tra le eurosidi I (fabidi) e le eurosidi II (malvidi): l’albero di sintesi di Open Tree ne mescola i membri',
      'Raggruppamento con le eurosidi II (malvidi) sostenuto da 8 studi, contestato da 3 studi (Barber et al. 2016, Sun et al. 2015 e Zanne et al. 2013)'
    ]);
    // Within the COM clade, Oxalidales or Malpighiales moving would explain it alike: uncertain too, and the
    // classification's line goes beside it.
    expect(text(placementOf('Celastrales'))).toEqual([
      'Incerta la divisione tra Celastrales e il gruppo di Oxalidales e Malpighiales: l’albero di sintesi di Open Tree ne mescola i membri'
    ]);
    for (const name of ['Picramniales', 'Myrtales', 'Zygophyllales', 'Garryales'])
      expect(text(placementOf(name)).join('\n'), name).not.toContain(`Posizione incerta di ${name}:`);
    // Huerteales moves only within its own group, outside Sapindales, Brassicales and Malvales; whose alternative,
    // the same fact, goes.
    expect(text(placementOf('Huerteales'))).toEqual([
      'L’albero di sintesi di Open Tree colloca in questo raggruppamento anche Oxalidales',
      'Posizione incerta di Huerteales: l’albero di sintesi di Open Tree lo colloca accanto a Sapindales, Brassicales e Malvales'
    ]);
    // Under a rank filter the fork names only the taxa that move and that the view draws: Santalales has no family
    // in the poster, so only Caryophyllales is named, though the plan has both.
    const families = visibleTree({
      nodes: seed.nodes,
      placements: seed.placements,
      collapsedIds: [],
      rankFilter: 'famiglia'
    });
    const filtered = describeBranches(idOf('superrosidi'), families.nodes, families.placements, families).above!;
    expect(filtered.planned?.moved?.map((entry) => entry.taxon)).toEqual([idOf('Santalales'), idOf('Caryophyllales')]);
    expect(filtered.moved).toEqual([idOf('Caryophyllales')]);
    expect(text(placementLines(filtered, nameOf))).toContain(
      'Posizione incerta di Caryophyllales per l’albero di sintesi di Open Tree'
    );
    expect(text(placementLines(filtered, nameOf)).join('\n')).not.toContain('Santalales');
    // No line ever puts a whole clade inside another, nor says two groups are not apart without naming them.
    for (const [id, line] of everyPlacementLine()) expect(line, id).not.toMatch(/dentro|si intrecciano|due gruppi/);
  });

  it('dice un ordine non noto, un figlio non collocabile, un ordine non verificato e una posizione data', () => {
    // A rake claims no order: the classification gives only who belongs.
    expect(text(placementOf('Crassula ovata'))).toEqual([
      'Ordine di divergenza non noto',
      'Appartenenza data dalla classificazione'
    ]);
    expect(text(placementOf('Crassula undulatifolia'))).toEqual(['Non collocabile nell’albero di Open Tree']);
    // Crassula's species are scattered among Kalanchoe's in Open Tree: two arms
    // claim no order, so the line says what Open Tree finds, not the rake's words,
    // the taxon's own arm first.
    expect(text(placementOf('Crassula'))).toEqual([
      'Posizione data dalla classificazione',
      'Open Tree non separa Crassula da Kalanchoe'
    ]);
    expect(text(placementOf('Kalanchoe'))).toEqual([
      'Posizione data dalla classificazione',
      'Open Tree non separa Kalanchoe da Crassula'
    ]);
    for (const [id, line] of everyPlacementLine()) expect(line, id).not.toMatch(/mescolat/);
    // The parent is the classification.
    expect(text(placementOf('Araucariaceae'))).toEqual(['Posizione data dalla classificazione']);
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
    // The count is of the units Open Tree's taxonomy gives the parent, and the missing ones are examples, never a
    // list presented as whole.
    expect(coverageOf('Rosales')).toEqual([
      'Nel poster 3 delle 9 famiglie che la tassonomia di Open Tree attribuisce a Rosales',
      'Tra i mancanti: Rhamnaceae, Ulmaceae, Cannabaceae, Elaeagnaceae e Dirachmaceae'
    ]);
    expect(coverageOf('Ebenaceae')[0]).toBe(
      'Nel poster 1 dei 6 generi che la tassonomia di Open Tree attribuisce a Ebenaceae'
    );
    // The article agrees with the number as it is read.
    expect(coverageOf('Pinaceae')[0]).toBe(
      'Nel poster 1 degli 11 generi che la tassonomia di Open Tree attribuisce a Pinaceae'
    );
    expect(coverageOf('Fabaceae')[0]).toBe(
      'Nel poster 1 degli 8 sottogruppi che la tassonomia di Open Tree attribuisce a Fabaceae'
    );
    expect(coverageOf('Cupressaceae')[0]).toBe(
      'Nel poster 2 dei 30 generi che la tassonomia di Open Tree attribuisce a Cupressaceae'
    );
    // Mixed ranks: subgroups, no breakdown by Open Tree's ranks, which the cards do not have, and examples of the
    // rank Open Tree divides the parent at (no incertae-sedis genus beside the subfamilies of Fabaceae).
    expect(coverageOf('Rosoideae')).toEqual([
      'Nel poster 3 dei 6 sottogruppi che la tassonomia di Open Tree attribuisce a Rosoideae',
      'Tra i mancanti: Colurieae e Sanguisorbeae'
    ]);
    expect(coverageOf('Fabaceae')[1]).toBe(
      'Tra i mancanti: Caesalpinioideae, Detarioideae, Cercidoideae, Dialioideae e Duparquetioideae'
    );
    // Apiineae, a suborder, counts as its families: Apiales has seven.
    expect(coverageOf('Apiales')).toEqual([
      'Nel poster 1 delle 7 famiglie che la tassonomia di Open Tree attribuisce ad Apiales',
      'Tra i mancanti: Araliaceae, Pittosporaceae, Myodocarpaceae, Torricelliaceae e Griseliniaceae'
    ]);
    // Open Tree's units are genera, the cards tribes: neither rank names the 38 units.
    expect(coverageOf('Moraceae')[0]).toBe(
      'Nel poster 1 dei 38 sottogruppi che la tassonomia di Open Tree attribuisce a Moraceae'
    );
    // The cards say CLASSE, Open Tree subclass: all of them are in the poster, as the cards' rank.
    expect(coverageOf('Gimnosperme')).toEqual([
      'Tutte le classi che la tassonomia di Open Tree attribuisce alle Gimnosperme sono nel poster'
    ]);
    // Through the anonymous clades the cards hang from.
    expect(coverageOf('magnoliidi')).toEqual([
      'Tutti gli ordini che la tassonomia di Open Tree attribuisce alle magnoliidi sono nel poster'
    ]);
    expect(coverageOf('eurosidi I (fabidi)')).toEqual([
      'Tutti i sottogruppi che la tassonomia di Open Tree attribuisce alle eurosidi I (fabidi) sono nel poster'
    ]);
    expect(coverageOf('Ginkgoaceae')).toEqual([
      'L’unico genere che la tassonomia di Open Tree attribuisce a Ginkgoaceae è nel poster'
    ]);
    // A breakdown only where it is the cards: three orders and a clade.
    expect(coverageOf('Angiosperme')).toEqual([
      'Tutti i sottogruppi che la tassonomia di Open Tree attribuisce alle Angiosperme sono nel poster (3 ordini e 1 clade)'
    ]);
    expect(coverageOf('mesangiosperme')).toEqual([
      'Tutti i sottogruppi che la tassonomia di Open Tree attribuisce alle mesangiosperme sono nel poster'
    ]);
    // Never 'Mancano': whether a list of examples holds every missing unit is Open Tree's, not the poster's, to say.
    for (const [parentId, coverage] of Object.entries(BRANCH_SUPPORT.coverage)) {
      const lines = text(coverageLines(parentId, 'X', nameOf));
      expect(
        lines.filter((line) => /^Mancano/.test(line)),
        parentId
      ).toEqual([]);
      const examples = lines.filter((line) => line.startsWith('Tra i mancanti: '));
      expect(examples, parentId).toEqual(
        coverage.missingExamples &&
          coverage.status === 'partial' &&
          coverage.countsReliable !== false &&
          !coverage.mergedChildIds &&
          !coverage.representedElsewhere
          ? [
              `Tra i mancanti: ${new Intl.ListFormat('it').format(coverage.missingExamples).replace(/ e (?=[eèé])/i, ' ed ')}`
            ]
          : []
      );
    }
  });

  it('non dà numeri né esempi per le specie, e comincia dal disaccordo quando non conta nulla', () => {
    // Open Tree's species lists hold synonyms and hybrids.
    expect(coverageOf('Solanum')).toEqual(['Nel poster solo alcune specie di Solanum']);
    // One poster species is not 'some'.
    expect(coverageOf('Larix')).toEqual(['Nel poster una sola specie di Larix']);
    // Nothing counted because Open Tree files the poster's children elsewhere: that leads, with no '0 di N'.
    expect(coverageOf('Lathyrus')).toEqual(['Open Tree colloca Lathyrus oleraceus in Pisum, non in Lathyrus']);
    expect(coverageOf('Aroideae')).toEqual(['Open Tree colloca Philodendreae in Philodendroideae, non in Aroideae']);
    // Open Tree counts two of the three subfamily cards as one of its own: that leads, and its count and missing
    // subfamilies, which are not the cards', are not given.
    expect(coverageOf('Araceae')).toEqual([
      'Open Tree riunisce Aroideae e Zamioculcadoideae in un solo gruppo, Aroideae',
      'Nel poster solo alcune sottofamiglie di Araceae'
    ]);
    // A species still to identify is named as the poster names it, never by its placeholder.
    expect(coverageOf('Spathiphyllum')).toEqual([
      'Nel poster una sola specie di Spathiphyllum',
      'Senza un taxon proprio in Open Tree: Spathiphyllum sp.'
    ]);
    // A hybrid is left out of every count, and blamed on no one; with no count shown, that goes unsaid.
    expect(coverageOf('Fragaria')).toEqual(['Nel poster una sola specie di Fragaria']);
    for (const [parentId, coverage] of Object.entries(BRANCH_SUPPORT.coverage)) {
      const lines = text(coverageLines(parentId, 'X', nameOf));
      expect(lines.join('\n'), parentId).not.toMatch(/\?\?|\b0 (di|dei|degli|delle)\b/);
      if (coverage.countsReliable === false || coverage.mergedChildIds)
        expect(lines.join('\n'), parentId).not.toMatch(/\d|mancanti/);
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
    expect(supportedBy(['a'])).toBe('Raggruppamento con Cupressales sostenuto da 1 studio (A)');
    expect(supportedBy(['a', 'b'])).toBe('Raggruppamento con Cupressales sostenuto da 2 studi (A e B)');
    expect(supportedBy(['a', 'b', 'c'])).toBe('Raggruppamento con Cupressales sostenuto da 3 studi (A, B e C)');
    expect(supportedBy(['a', 'b', 'c', 'd'])).toBe(
      'Raggruppamento con Cupressales sostenuto da 4 studi (A, B, C e un altro)'
    );
    expect(supportedBy(['a', 'b', 'c', 'd', 'e', 'e'])).toBe(
      'Raggruppamento con Cupressales sostenuto da 5 studi (A, B, C e altri 2)'
    );
    expect(supportedBy(['a', 'e'])).toBe('Raggruppamento con Cupressales sostenuto da 2 studi (A ed E)');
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
      expect(linesOf(verdict('contested', evidence))).toEqual([
        'Raggruppamento con Cupressales sostenuto da 3 studi, contestato da 1 studio (D)'
      ]);
      expect(linesOf(verdict('contested', { ...evidence, unsampledUnits: [idOf('Pinales')] }))).toEqual([
        'Incerto il raggruppamento con Cupressales: contestato da 1 studio (D), sostenuto da 3 studi, che però non includono tutti i gruppi coinvolti'
      ]);
      // With no dissent, the supporters are cited after their count, not after what they leave out.
      const unsampled = { supportingStudies: ['a', 'b'], unsampledUnits: [idOf('Pinales')] };
      expect(linesOf(verdict('contested', unsampled))).toEqual([
        'Incerto il raggruppamento con Cupressales: sostenuto da 2 studi (A e B), che però non includono tutti i gruppi coinvolti'
      ]);
    });

    it('non conta da nessuna parte gli studi con risultati in entrambi i sensi', () => {
      // A study both ways is the only dissent: just supported, and named apart.
      expect(
        linesOf(verdict('contested', { supportingStudies: ['a', 'b'], contestingStudies: [], mixedStudies: ['d'] }))
      ).toEqual(['Raggruppamento con Cupressales sostenuto da 2 studi (A e B)', 'D ha risultati in entrambi i sensi']);
      expect(
        linesOf(verdict('contested', { supportingStudies: ['a'], contestingStudies: ['b'], mixedStudies: ['c', 'd'] }))
      ).toEqual([
        'Incerto il raggruppamento con Cupressales: contestato da 1 studio (B), sostenuto da 1 studio',
        'C e D hanno risultati in entrambi i sensi'
      ]);
      // Each study once, however often the list repeats it.
      expect(linesOf(verdict('contested', { supportingStudies: ['a'], mixedStudies: ['d', 'd'] }))[1]).toBe(
        'D ha risultati in entrambi i sensi'
      );
      expect(linesOf(verdict('contested', { mixedStudies: ['d'] }))).toEqual([
        'Incerto il raggruppamento con Cupressales: nessuno studio di Open Tree lo decide',
        'D ha risultati in entrambi i sensi'
      ]);
    });

    it('dice gli stati senza studi a favore o contro', () => {
      expect(linesOf(verdict('taxonomy_only'))).toEqual([
        'Incerto il raggruppamento con Cupressales: lo sostiene soltanto la tassonomia di Open Tree'
      ]);
      expect(linesOf(verdict('no_direct_support'))).toEqual([
        'Incerto il raggruppamento con Cupressales: nessuno studio di Open Tree lo mette alla prova'
      ]);
      expect(linesOf(verdict('untestable'))).toEqual([
        'Raggruppamento con Cupressales non verificabile: Open Tree non colloca i suoi membri'
      ]);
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
        'L’albero di sintesi di Open Tree colloca in questo raggruppamento anche Gnetopsida e Cycadopsida'
      ]);
      // At the root, beside the alternatives: the taxa from outside are among the grouping's own taxa, named, never
      // members it fails to separate from them, nor 'in questo raggruppamento', which would read as the last pair.
      const root = { ...data.clades[base.parentId], mixedWith: [idOf('Cycadopsida')] };
      const atRoot = verdict('contradicted', {}, 'root');
      expect(linesOf(atRoot, { ...data, clades: { [base.parentId]: root } })).toEqual([
        'L’albero di sintesi di Open Tree raggruppa invece Pinales con Cupressales, e Araucariales con Gnetopsida e Pinaceae; colloca Cycadopsida tra Araucariales e Cupressales'
      ]);
      // One alternative: joined by a comma and an 'e'.
      const one = { status: 'contradicted' as const, synthAlternatives: [units('Pinales', 'Cupressales')] };
      expect(
        linesOf(atRoot, { ...data, clades: { [base.parentId]: { ...one, mixedWith: [idOf('Cycadopsida')] } } })
      ).toEqual([
        'L’albero di sintesi di Open Tree raggruppa invece Pinales con Cupressales, e colloca Cycadopsida tra Araucariales e Cupressales'
      ]);
      // An alternative the node's own placement line says (Pinales beside Cupressales) goes, and so does one it
      // contradicts (Pinaceae, in Pinales, with Araucariales and Gnetopsida); with none left, the line.
      const pinales = {
        nodeId: idOf('Pinales'),
        placements: [{ ...BRANCH_SUPPORT.uncertainPlacements[idOf('Pinales')][0], synthSister: [idOf('Cupressales')] }]
      };
      expect(text(placementLines(atRoot, nameOf, data, pinales))).toEqual([
        'Posizione incerta di Pinales: l’albero di sintesi di Open Tree lo colloca accanto a Cupressales'
      ]);
      // One it agrees with stays: Araucariales with Gnetopsida, apart from Pinales and Cupressales.
      const agreeing = {
        ...data,
        clades: {
          [base.parentId]: {
            status: 'contradicted' as const,
            synthAlternatives: [units('Pinales', 'Cupressales'), units('Araucariales', 'Gnetopsida')]
          }
        }
      };
      expect(text(placementLines(atRoot, nameOf, agreeing, pinales))).toEqual([
        'Posizione incerta di Pinales: l’albero di sintesi di Open Tree lo colloca accanto a Cupressales',
        'L’albero di sintesi di Open Tree raggruppa invece Araucariales con Gnetopsida'
      ]);
      // With only contradicted ones and nothing said, the grouping is drawn otherwise, as without alternatives.
      const contradicting = {
        ...data,
        clades: {
          [base.parentId]: { status: 'contradicted' as const, synthAlternatives: [units('Pinaceae', 'Araucariaceae')] }
        }
      };
      expect(text(placementLines(atRoot, nameOf, contradicting, pinales))).toEqual([
        'Posizione incerta di Pinales: l’albero di sintesi di Open Tree lo colloca accanto a Cupressales',
        'L’albero di sintesi di Open Tree disegna diversamente questo raggruppamento'
      ]);
      const alone = {
        ...data,
        clades: {
          [base.parentId]: { status: 'contradicted' as const, synthAlternatives: [units('Pinales', 'Cupressales')] }
        }
      };
      expect(text(placementLines(atRoot, nameOf, alone, pinales))).toEqual([
        'Posizione incerta di Pinales: l’albero di sintesi di Open Tree lo colloca accanto a Cupressales'
      ]);
    });

    it('dice un ordine che Open Tree non risolve fra tutti i bracci, e accanto a un rastrello', () => {
      const crassulaceae = describeBranches(idOf('Kalanchoe'), seed.nodes, activePlacements(seed.placements)).above!;
      const armIds = crassulaceae.junction.arms.flatMap((arm) => ('childId' in arm ? [arm.childId] : []));
      const mixed = (above: JunctionAbove): JunctionAbove => ({
        ...above,
        planned: { ...above.planned!, unresolvedMembers: armIds }
      });
      expect(linesOf(mixed(crassulaceae))).toEqual([
        'Posizione data dalla classificazione',
        'Open Tree non separa Kalanchoe da Crassula'
      ]);
      const rake = mixed({ ...crassulaceae, junction: { ...crassulaceae.junction, shape: 'rake' } });
      expect(linesOf(rake)).toEqual([
        'Ordine di divergenza non noto',
        'Appartenenza data dalla classificazione',
        'Open Tree non separa Kalanchoe da Crassula'
      ]);
    });

    it('nomina soltanto i taxa che si spostano in questo snodo e che la vista disegna', () => {
      // The plan junction records Pinales; a view that does not draw it (or where its placement no longer holds)
      // leaves it out of the fork's line.
      const gnetopsida = describeBranches(idOf('Gnetopsida'), seed.nodes, activePlacements(seed.placements)).above!;
      expect(gnetopsida.moved).toEqual([idOf('Pinales')]);
      expect(linesOf({ ...gnetopsida, moved: [] }).join('\n')).not.toMatch(/Pinales/);
      // A taxon from outside the grouping that moves into it, and one of its own, each in their words.
      const outsider = { taxon: idOf('Cycadopsida'), synthSister: [idOf('Pinales')] };
      const both: JunctionAbove = {
        ...gnetopsida,
        planned: { ...gnetopsida.planned!, moved: [...(gnetopsida.planned!.moved ?? []), outsider] },
        moved: [idOf('Pinales'), idOf('Cycadopsida')]
      };
      expect(linesOf(both).slice(1)).toEqual([
        'Posizione incerta di Pinales per l’albero di sintesi di Open Tree',
        'L’albero di sintesi di Open Tree colloca in questo raggruppamento anche Cycadopsida, di posizione incerta'
      ]);
    });

    it('dice una divisione incerta quando nessuno spostamento spiega i bracci mescolati', () => {
      const gnetopsida = describeBranches(idOf('Gnetopsida'), seed.nodes, activePlacements(seed.placements)).above!;
      const planned: Junction = { ...gnetopsida.planned!, reasons: ['members_nested', 'arms_mixed'], moved: undefined };
      const mixed: JunctionAbove = {
        ...gnetopsida,
        junction: { ...gnetopsida.junction, stroke: 'dashed' },
        planned,
        armsPlanned: planned,
        moved: []
      };
      expect(linesOf(mixed)[0]).toBe(
        'Incerta la divisione tra Pinopsida e Gnetopsida: l’albero di sintesi di Open Tree ne mescola i membri'
      );
      // With the nested child hidden by the view, the arms are no longer the ones Open Tree mixes.
      expect(linesOf({ ...mixed, junction: { ...mixed.junction, nestedMembers: [] } }).join('\n')).not.toMatch(
        /Incerta la divisione/
      );
      // A view that folds the mixed junction into the given one above it (see prunedJunction): the drawn fork stands
      // for the given grouping, and still draws the mixed junction's arms, whose split the line says.
      const folded: JunctionAbove = {
        ...mixed,
        junction: { ...mixed.junction, id: 'root', status: 'given' },
        planned: { ...gnetopsida.planned!, id: 'root', status: 'given', reasons: [], evidence: undefined },
        armsPlanned: planned
      };
      expect(linesOf(folded)[0]).toBe(
        'Incerta la divisione tra Pinopsida e Gnetopsida: l’albero di sintesi di Open Tree ne mescola i membri'
      );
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
      ).toEqual(['Nel poster una sola specie di Larix', 'Senza un taxon proprio in Open Tree: Larix decidua']);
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
        'Tutti i generi che la tassonomia di Open Tree attribuisce a Cupressaceae sono nel poster'
      ]);
    });

    it('non dà numeri per un clade anonimo, anche se misurato', () => {
      // Measured as magnoliidi, whose cards are orders.
      const measured = { status: 'complete' as const, represented: 4, total: 4, childRank: 'order' };
      const data = (reason?: 'local_clade'): VerdictData => ({
        ...BRANCH_SUPPORT,
        coverage: { [idOf('magnoliidi')]: { ...measured, ...(reason ? { reason } : {}) } }
      });
      expect(text(coverageLines(idOf('magnoliidi'), 'magnoliidi', nameOf, data()))).toEqual([
        'Tutti gli ordini che la tassonomia di Open Tree attribuisce alle magnoliidi sono nel poster'
      ]);
      expect(coverageLines(idOf('magnoliidi'), 'magnoliidi', nameOf, data('local_clade'))).toEqual([]);
    });

    it('dopo una modifica locale avverte solo accanto a un conto, e non conta più una sola specie', () => {
      const stale = 'Conti non aggiornati: i figli del gruppo sono cambiati dopo la verifica su Open Tree';
      const changed = (name: string) => text(coverageLines(idOf(name), name, nameOf, BRANCH_SUPPORT, true));
      // A count: the warning follows it.
      const rosales = changed('Rosales');
      expect(rosales[0]).toMatch(
        /^Nel poster \d+ delle \d+ famiglie che la tassonomia di Open Tree attribuisce a Rosales$/
      );
      expect(rosales.at(-1)).toBe(stale);
      expect(coverageOf('Rosales')).not.toContain(stale);
      // No count, so nothing to warn about; and how many species the poster shows is no longer the verification's.
      expect(changed('Larix')).toEqual(['Nel poster solo alcune specie di Larix']);
    });
  });

  it('accorda pronomi e preposizioni con il nome: lo, la, le; in, nel, nelle', () => {
    const placed = (name: string, sister: string) =>
      text(
        placementLines(null, nameOf, undefined, {
          nodeId: idOf(name),
          placements: [{ parentId: 'p', junctionRef: 'root', synthSister: [idOf(sister)] }]
        })
      );
    // An order, a family (feminine), a vernacular plural clade, a clade named 'clade …'.
    expect(placed('Garryales', 'Aquifoliales')).toEqual([
      'Posizione incerta di Garryales: l’albero di sintesi di Open Tree lo colloca accanto ad Aquifoliales'
    ]);
    expect(placed('Ebenaceae', 'Primulaceae')).toEqual([
      'Posizione incerta di Ebenaceae: l’albero di sintesi di Open Tree la colloca accanto a Primulaceae'
    ]);
    expect(placed('commelinidi', 'Asparagales')).toEqual([
      'Posizione incerta delle commelinidi: l’albero di sintesi di Open Tree le colloca accanto ad Asparagales'
    ]);
    expect(placed('clade COM', 'monocotiledoni')).toEqual([
      'Posizione incerta del clade COM: l’albero di sintesi di Open Tree lo colloca accanto alle monocotiledoni'
    ]);
    // A child Open Tree files elsewhere: 'non in', 'non nel', 'non nelle', as the parent's name takes its article.
    const outside = (parentName: string, childName: string) => {
      const parentId = idOf(parentName);
      const data: VerdictData = {
        ...BRANCH_SUPPORT,
        coverage: {
          [parentId]: { status: 'unknown', outsideChildIds: [idOf(childName)], outsideIn: { [idOf(childName)]: 'X' } }
        }
      };
      return text(coverageLines(parentId, parentName, nameOf, data));
    };
    expect(outside('Rosales', 'Rosaceae')).toEqual(['Open Tree colloca Rosaceae in X, non in Rosales']);
    expect(outside('clade COM', 'Malpighiales')).toEqual(['Open Tree colloca Malpighiales in X, non nel clade COM']);
    expect(outside('monocotiledoni', 'Acorales')).toEqual([
      'Open Tree colloca Acorales in X, non nelle monocotiledoni'
    ]);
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
