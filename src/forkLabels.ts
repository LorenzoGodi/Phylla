import { BRANCH_SUPPORT, type BranchSupportFile, type Coverage, type Junction } from './branchSupport';
import type { DrawnJunction, JunctionAbove } from './cladogram';
import { namedMembers, taxonDisplayName } from './domain';
import type { Placement, ScientificNode } from './types';

/** Legend key of a solid arm: a grouping Open Tree supports, or the classification gives. */
export const SOLID_BRANCH_LEGEND = 'Relazione sostenuta';
/**
 * Legend key of a dashed arm: the junction it leaves is an uncertain grouping,
 * by the generator's rule (strokeOf in branchSupport.ts).
 */
export const DASHED_BRANCH_LEGEND = 'Relazione incerta: gli studi non concordano o Open Tree non la conferma';
/** Legend key of a rake: arms that leave one bar, in no known order. */
export const RAKE_LEGEND = 'Ordine di divergenza non noto';
/** Legend key of the coverage mark, the dots below a bar (see COVERAGE_DOTS). */
export const COVERAGE_LEGEND = 'Altri membri del gruppo non nel poster';
/** Legend key of the funnel and '+N' beside a card whose children the filters leave out. */
export const FILTERED_LEGEND = 'Figli nascosti dai filtri';
/** Legend key of the wedge and '+N' beside a collapsed branch. */
export const COLLAPSED_LEGEND = 'Ramo compresso: taxa nascosti';
/**
 * Legend key of a branch the user moved with a proposal (the amber arm), in the
 * words of the Inspector's badge for it: every proposal cites a source.
 */
export const OVERRIDE_BRANCH_LEGEND = 'Collocazione locale · override con fonte';

// No-break spaces keep a count with its noun.
const plural = (count: number, one: string, many: string) => `${count}\u00a0${count === 1 ? one : many}`;
const LIST_FORMAT = new Intl.ListFormat('it', { type: 'conjunction' });
/** 'e', or 'ed' before a word that starts with an e, as Italian writes it. */
const and = (next: string) => (/^[eèéEÈÉ]/.test(next) ? ' ed ' : ' e ');
/** A list in Italian: 'A, B e C', 'A ed Eudicotiledoni'. */
const listOf = (items: string[]) =>
  LIST_FORMAT.formatToParts(items)
    .map((part, index, parts) =>
      part.type === 'literal' && part.value === ' e ' ? and(parts[index + 1]?.value ?? '') : part.value
    )
    .join('');

/** A study a line names, linked to its page on Open Tree. */
export interface StudyLink {
  id: string;
  label: string;
  url: string;
}

/** A line of the Inspector: runs of text and, where it names studies, links to them. */
export type VerdictLine = Array<string | StudyLink>;

/** A line as plain text, its studies by their labels. */
export const lineText = (line: VerdictLine): string =>
  line.map((part) => (typeof part === 'string' ? part : part.label)).join('');

/** What the lines read of the verification: the bundled one unless a test passes its own. */
export type VerdictData = Pick<BranchSupportFile, 'clades' | 'coverage' | 'studies' | 'provider'>;

/** Names a node in a sentence: a taxon by its name, an anonymous clade by the taxa it groups. */
export type NameOf = (id: string) => string;

/** Members of an anonymous clade named before the rest are counted. */
const MEMBERS_NAMED = 3;

/**
 * Names nodes for the lines: a taxon by its name, an anonymous clade by the
 * taxa it groups first, 'il gruppo di Myrtales, Crossosomatales e altri 5'.
 */
export function nodeNamer(nodes: ScientificNode[], placements: Placement[]): NameOf {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const membersOf = namedMembers(nodes, placements);
  return (id) => {
    const node = nodeById.get(id);
    if (!node) return 'un gruppo non più nel poster';
    if (node.kind !== 'branch') return taxonDisplayName(node);
    const names = membersOf(id).map(taxonDisplayName);
    if (!names.length) return 'un gruppo anonimo';
    const shown =
      names.length > MEMBERS_NAMED
        ? [...names.slice(0, MEMBERS_NAMED - 1), `altri ${names.length - MEMBERS_NAMED + 1}`]
        : names;
    return `il gruppo di ${listOf(shown)}`;
  };
}

/** Studies shown by name before the rest are counted. */
const STUDIES_NAMED = 3;

/** Up to three studies in brackets, linked, then how many more: ' (A, B, C e altri 4)'. Nothing without one. */
function cited(ids: string[], data: VerdictData): VerdictLine {
  const links = ids.flatMap((id) => {
    const study = data.studies[id];
    return study ? [{ id, label: study.shortLabel, url: study.url }] : [];
  });
  if (!links.length) return [];
  const shown = links.slice(0, STUDIES_NAMED);
  const more = links.length - shown.length;
  const parts: VerdictLine = shown.flatMap((link, index) => [
    ...(index === 0 ? [] : [index === shown.length - 1 && !more ? and(link.label) : ', ']),
    link
  ]);
  return [' (', ...parts, more ? `${more === 1 ? ' e un altro' : ` e altri ${more}`})` : ')'];
}

/** The children a drawn junction's arm stands for, as named in a sentence. */
function armName(arm: DrawnJunction['arms'][number], nameOf: NameOf): string {
  if ('childId' in arm) return nameOf(arm.childId);
  const leaves = (junction: DrawnJunction): string[] =>
    junction.arms.flatMap((inner) => ('childId' in inner ? [nameOf(inner.childId)] : leaves(inner)));
  return `il gruppo di ${listOf(leaves(arm))}`;
}

/**
 * Where Open Tree puts the siblings of a nested child: inside it. A child is
 * nested when its clade holds a sibling (see analyzeUnits in
 * scripts/lib/split-analysis.mjs); when every arm is, they are entangled.
 */
function nestedLine(junction: DrawnJunction, nameOf: NameOf): VerdictLine | null {
  const nested = new Set(junction.nestedMembers);
  if (!nested.size) return null;
  const names = (keep: boolean) =>
    junction.arms
      .filter((arm) => ('childId' in arm && nested.has(arm.childId)) === keep)
      .map((arm) => armName(arm, nameOf));
  const inside = names(false);
  const around = names(true);
  if (!inside.length) return [`Per Open Tree ${listOf(around)} si intrecciano: il raggruppamento è approssimato`];
  const verb = inside.length === 1 ? 'sta' : 'stanno';
  return [`Per Open Tree ${listOf(inside)} ${verb} dentro ${listOf(around)}: il raggruppamento è approssimato`];
}

/**
 * Children whose members Open Tree scatters in one polytomy with their
 * siblings' (see analyzeUnits in scripts/lib/split-analysis.mjs). Two arms
 * claim no order, so this is not the rake's line, and it dashes nothing (strokeOf).
 */
function mixedLine(junction: DrawnJunction, planned: Junction | null, nameOf: NameOf): VerdictLine | null {
  const unresolved = new Set(planned?.unresolvedMembers);
  const isMixed = (arm: DrawnJunction['arms'][number]) => 'childId' in arm && unresolved.has(arm.childId);
  const mixed = junction.arms.filter(isMixed).map((arm) => armName(arm, nameOf));
  if (!mixed.length) return null;
  const others = junction.arms.filter((arm) => !isMixed(arm)).map((arm) => armName(arm, nameOf));
  if (!others.length) return [`Per Open Tree i membri di ${listOf(mixed)} sono mescolati fra loro`];
  return [`Per Open Tree i membri di ${listOf(mixed)} sono mescolati con ${listOf(others)}`];
}

/** One line for the status of a junction Open Tree tested, if it says anything. */
function statusLine(above: JunctionAbove, data: VerdictData, nameOf: NameOf): VerdictLine | null {
  const { junction, planned } = above;
  const evidence = planned?.evidence;
  const supporting = [...new Set(evidence?.supportingStudies ?? [])];
  const contesting = [...new Set(evidence?.contestingStudies ?? [])];
  const studies = (count: number) => plural(count, 'studio', 'studi');
  switch (junction.status) {
    case 'supported':
      return [`Raggruppamento confermato da ${studies(supporting.length)}`, ...cited(supporting, data)];
    case 'contested':
      // The majority rule of strokeOf, nesting aside: the nested line says that.
      if (supporting.length > contesting.length && !evidence?.unsampledUnits.length) {
        return [
          `Sostenuto da ${studies(supporting.length)}, contestato da ${contesting.length}`,
          ...cited(contesting, data)
        ];
      }
      return [
        `Incerto: contestato da ${studies(contesting.length)}`,
        ...cited(contesting, data),
        ...(supporting.length ? [`, sostenuto da ${supporting.length}`] : []),
        // Outnumbered by its supporters, a contested grouping is uncertain when they leave a child unsampled.
        ...(supporting.length > contesting.length ? [', che non campionano tutti i figli'] : [])
      ];
    case 'contradicted': {
      // What Open Tree groups instead is recorded for an anonymous clade, the root of its own plan.
      const alternatives = junction.id === 'root' ? data.clades[above.parentId]?.synthAlternatives : undefined;
      if (!alternatives?.length) return ['Non confermato da Open Tree'];
      const groups = alternatives.map(({ units }) => {
        const [first, ...rest] = units.map(nameOf);
        return rest.length ? `${first} con ${listOf(rest)}` : first;
      });
      // A semicolon between groups, whose own lists run on commas and 'e'.
      return [`Non confermato da Open Tree, che raggruppa invece ${groups.join('; ')}`];
    }
    case 'taxonomy_only':
      return ['Incerto: lo sostiene soltanto la tassonomia di Open Tree'];
    case 'no_direct_support':
      return ['Incerto: nessuno studio di Open Tree lo mette alla prova'];
    case 'untestable':
      return ['Non verificabile: Open Tree non colloca i suoi membri'];
    default:
      // Given (the parent is the classification), unresolved (the order line says it) or unverified.
      return null;
  }
}

/**
 * What the Inspector says of the grouping above a node, from the innermost
 * junction its arm leaves (see describeBranches): a fork whose children changed
 * after the verification claims nothing; a child Open Tree cannot place says
 * so; otherwise an order that is not known (a rake), children whose members
 * Open Tree mixes, the status of the grouping with the studies behind it, and a
 * child Open Tree nests in a sibling, composed.
 */
export function placementLines(
  above: JunctionAbove | null,
  nameOf: NameOf,
  data: VerdictData = BRANCH_SUPPORT
): VerdictLine[] {
  if (!above) return [];
  const { junction, plan, planned, armId } = above;
  if (junction.status === 'unverified') {
    return [['Ordine non verificato: il gruppo è cambiato dopo la verifica su Open Tree']];
  }
  if (plan?.root.unplacedMembers.includes(armId)) return [['Non collocabile nell’albero di Open Tree']];
  const lines: VerdictLine[] = [];
  // The rake's own words only where the canvas draws one, or Open Tree resolves nothing.
  if (junction.shape === 'rake' || junction.status === 'unresolved_in_synth') lines.push([RAKE_LEGEND]);
  for (const line of [
    mixedLine(junction, planned, nameOf),
    statusLine(above, data, nameOf),
    nestedLine(junction, nameOf)
  ]) {
    if (line) lines.push(line);
  }
  return lines;
}

/** An OTT rank as the coverage lines say it, singular and plural, and its gender. */
interface RankNoun {
  one: string;
  many: string;
  feminine: boolean;
}

const RANK_NOUNS: Record<string, RankNoun> = {
  phylum: { one: 'divisione', many: 'divisioni', feminine: true },
  division: { one: 'divisione', many: 'divisioni', feminine: true },
  class: { one: 'classe', many: 'classi', feminine: true },
  subclass: { one: 'sottoclasse', many: 'sottoclassi', feminine: true },
  superorder: { one: 'superordine', many: 'superordini', feminine: false },
  order: { one: 'ordine', many: 'ordini', feminine: false },
  suborder: { one: 'sottordine', many: 'sottordini', feminine: false },
  family: { one: 'famiglia', many: 'famiglie', feminine: true },
  subfamily: { one: 'sottofamiglia', many: 'sottofamiglie', feminine: true },
  tribe: { one: 'tribù', many: 'tribù', feminine: true },
  subtribe: { one: 'sottotribù', many: 'sottotribù', feminine: true },
  genus: { one: 'genere', many: 'generi', feminine: false },
  subgenus: { one: 'sottogenere', many: 'sottogeneri', feminine: false },
  section: { one: 'sezione', many: 'sezioni', feminine: true },
  species: { one: 'specie', many: 'specie', feminine: true },
  subspecies: { one: 'sottospecie', many: 'sottospecie', feminine: true },
  varietas: { one: 'varietà', many: 'varietà', feminine: true },
  variety: { one: 'varietà', many: 'varietà', feminine: true },
  forma: { one: 'forma', many: 'forme', feminine: true },
  'no rank': { one: 'gruppo', many: 'gruppi', feminine: false }
};
/** Any other rank, or a mix of them. */
const SUBGROUP: RankNoun = { one: 'sottogruppo', many: 'sottogruppi', feminine: false };

/** The noun for a coverage's units: their rank, or 'sottogruppi' when the ranks are mixed or unknown. */
export function rankNoun(coverage: Pick<Coverage, 'childRank' | 'ranks'>): RankNoun {
  return (!coverage.ranks && coverage.childRank && RANK_NOUNS[coverage.childRank]) || SUBGROUP;
}

/** 'Tutti gli ordini', 'Tutte le famiglie', 'Tutti i generi'. */
function allOf(noun: RankNoun): string {
  if (noun.feminine) return `Tutte le ${noun.many}`;
  return /^[aeiou]/.test(noun.many) ? `Tutti gli ${noun.many}` : `Tutti i ${noun.many}`;
}

/** Mixed ranks, most units first: '36 famiglie e 1 genere'. */
function rankBreakdown(ranks: Record<string, number>): string {
  return listOf(
    Object.entries(ranks)
      .sort(([rankA, a], [rankB, b]) => b - a || rankA.localeCompare(rankB))
      .map(([rank, count]) => {
        const noun = RANK_NOUNS[rank] ?? SUBGROUP;
        return plural(count, noun.one, noun.many);
      })
  );
}

/**
 * What the Inspector says of a parent's members (its coverage): how many of its
 * children in Open Tree's taxonomy the poster shows and some that it does not,
 * or that it shows them all; then local children Open Tree places elsewhere,
 * does not count or does not know. An anonymous clade is complete by
 * construction, and an unknown count says nothing (Ginkgo's 104 species are
 * almost all fossils): neither has a line of its own.
 */
export function coverageLines(
  parentId: string,
  parentName: string,
  nameOf: NameOf,
  data: VerdictData = BRANCH_SUPPORT
): VerdictLine[] {
  const coverage = data.coverage[parentId];
  if (!coverage || coverage.reason === 'local_clade') return [];
  const lines: VerdictLine[] = [];
  const { represented, total } = coverage;
  if (represented !== undefined && total !== undefined) {
    const noun = rankNoun(coverage);
    const breakdown = coverage.ranks ? ` (${rankBreakdown(coverage.ranks)})` : '';
    if (coverage.status === 'partial') {
      lines.push([`Nel poster ${represented} di ${plural(total, noun.one, noun.many)} di ${parentName}${breakdown}`]);
      const examples = coverage.missingExamples ?? [];
      if (examples.length) {
        const more = total - represented > examples.length;
        lines.push([`Mancano${more ? ', tra gli altri' : ''}: ${listOf(examples)}`]);
      }
    } else if (coverage.status === 'complete') {
      lines.push([
        total === 1
          ? `L’unic${noun.feminine ? 'a' : 'o'} ${noun.one} di ${parentName} è nel poster`
          : `${allOf(noun)} di ${parentName} sono nel poster${breakdown}`
      ]);
    }
  }
  const named = (ids: string[] | undefined) => listOf((ids ?? []).map(nameOf));
  if (coverage.outsideChildIds?.length) lines.push([`Open Tree colloca ${named(coverage.outsideChildIds)} altrove`]);
  if (coverage.excludedChildIds?.length) {
    lines.push([`Open Tree non conta ${named(coverage.excludedChildIds)} fra i membri`]);
  }
  if (coverage.unmatchedChildIds?.length) {
    lines.push([`Senza un taxon proprio in Open Tree: ${named(coverage.unmatchedChildIds)}`]);
  }
  return lines;
}

/**
 * Said after a parent's coverage when its children are not those the
 * verification counted (a taxon added, moved in or moved away since): the
 * numbers are the verification's.
 */
export const COVERAGE_CHANGED_LINE =
  'Conti non aggiornati: i figli del gruppo sono cambiati dopo la verifica su Open Tree';

/** Where the verdicts come from: 'Open Tree · synth 16.1 · tassonomia 3.7 · verificato il 30/09/2026'. */
export function provenanceLine(provider: VerdictData['provider'] = BRANCH_SUPPORT.provider): string {
  const synth = provider.synthId.replace(/^opentree/, '');
  const taxonomy = /^ott(\d+(?:\.\d+)*)/.exec(provider.taxonomyVersion)?.[1] ?? provider.taxonomyVersion;
  const [year, month, day] = provider.recordedOn.split('-');
  return `Open Tree · synth ${synth} · tassonomia ${taxonomy} · verificato il ${day}/${month}/${year}`;
}

/** How many of a card's children the filters leave out, as its '+N' says it for assistive technology. */
export function filteredChildrenLine(count: number): string {
  return `${plural(count, 'figlio nascosto', 'figli nascosti')} dai filtri`;
}

/**
 * What a collapsed branch hides, as the Inspector says it: the taxa the canvas
 * counts beside its wedge (collapsedTaxaCount in domain.ts). Nothing below it is
 * drawn, so there is no fork to describe.
 */
export function collapsedBranchLine(hiddenCount: number): string {
  return `Ramo compresso · ${plural(hiddenCount, 'taxon nascosto', 'taxa nascosti')}`;
}
