import {
  BRANCH_SUPPORT,
  junctionsOf,
  strokeOf,
  type BranchSupportFile,
  type Coverage,
  type Junction
} from './branchSupport';
import type { DrawnJunction, JunctionAbove } from './cladogram';
import { namedMembers, taxonDisplayName } from './domain';
import { normalizeRank, posterRankOf, type PosterRankKey } from './ranks';
import type { Placement, ScientificNode } from './types';

/** Legend key of a solid arm: a grouping Open Tree supports, or the classification gives. */
export const SOLID_BRANCH_LEGEND = 'Relazione sostenuta';
/**
 * Legend key of a dashed arm: the junction it leaves is an uncertain grouping,
 * by the generator's rule (strokeOf in branchSupport.ts): the studies disagree,
 * or the synthetic tree draws it otherwise (contradicts it, nests a child in a
 * sibling, or has no study that tests it).
 */
export const DASHED_BRANCH_LEGEND =
  'Relazione incerta: gli studi non concordano o l’albero di sintesi di Open Tree la disegna diversamente';
/** Legend key of a rake: arms that leave one bar, in no known order. */
export const RAKE_LEGEND = 'Ordine di divergenza non noto';
/**
 * Legend key of a fork whose children changed after the verification (a taxon
 * added or moved there): a plain fork or rake that claims no order at all.
 */
export const UNVERIFIED_LEGEND = 'Ordine non verificato: gruppo modificato dopo la verifica';
/** Legend key of the coverage mark, the dots below a bar (see COVERAGE_DOTS). */
export const COVERAGE_LEGEND = 'Altri membri del gruppo non nel poster';
/** Legend key of the funnel and '+N' beside a card whose descendants the filters leave out. */
export const FILTERED_LEGEND = 'Taxa nascosti dai filtri';
/** Legend key of the wedge and '+N' beside a collapsed branch. */
export const COLLAPSED_LEGEND = 'Ramo compresso: taxa nascosti';
/**
 * Legend key of a branch the user moved with a proposal (the amber arm), in the
 * words of the Inspector's badge for it: every proposal cites a source.
 */
export const OVERRIDE_BRANCH_LEGEND = 'Collocazione locale · override con fonte';

/** What the Inspector says of a fork whose children changed after the verification. */
const UNVERIFIED_LINE = 'Ordine non verificato: il gruppo è cambiato dopo la verifica su Open Tree';
/** Whose drawing the lines compare the poster's with: Open Tree's synthetic tree, as opposed to its taxonomy. */
const SYNTH = 'l’albero di sintesi di Open Tree';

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
/** 'da Rosales', 'dal gruppo di …': the preposition takes the article of a group's name. */
const from = (name: string) => (name.startsWith('il ') ? `dal ${name.slice(3)}` : `da ${name}`);
/** 'di rosidi', 'del gruppo di …'. */
const of = (name: string) => (name.startsWith('il ') ? `del ${name.slice(3)}` : `di ${name}`);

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
export interface NameOf {
  (id: string): string;
  /** Whether the node is an anonymous clade, which a sentence names by its members. */
  isGroup: (id: string) => boolean;
  /** The named taxa a node groups first, through anonymous clades (see namedMembers): its children as cards. */
  membersOf: (id: string) => ScientificNode[];
  /** Whether the name is an Italian plural, as the poster's vernacular clades are: 'rosidi', 'commelinidi'. */
  isPlural: (id: string) => boolean;
}

/** Members of an anonymous clade named before the rest are counted. */
const MEMBERS_NAMED = 3;

/** Names in a list, the first ones and then how many more: 'Myrtales, Crossosomatales e altri 5'. */
const shortList = (names: string[]) =>
  listOf(
    names.length > MEMBERS_NAMED
      ? [...names.slice(0, MEMBERS_NAMED - 1), `altri ${names.length - MEMBERS_NAMED + 1}`]
      : names
  );

/**
 * Names nodes for the lines: a taxon by its name, an anonymous clade by the
 * taxa it groups first, 'il gruppo di Myrtales, Crossosomatales e altri 5'.
 */
export function nodeNamer(nodes: ScientificNode[], placements: Placement[]): NameOf {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const membersOf = namedMembers(nodes, placements);
  const nameOf = (id: string) => {
    const node = nodeById.get(id);
    if (!node) return 'un gruppo non più nel poster';
    if (node.kind !== 'branch') return taxonDisplayName(node);
    const names = membersOf(id).map(taxonDisplayName);
    return names.length ? `il gruppo di ${shortList(names)}` : 'un gruppo anonimo';
  };
  // A clade named in lower case is a vernacular plural ('le rosidi'), unless it is itself 'clade …'.
  const isPlural = (id: string) => {
    const node = nodeById.get(id);
    const name = node?.canonicalName ?? '';
    return node?.kind === 'clade' && /^\p{Ll}/u.test(name) && !/^clade\s/.test(name);
  };
  return Object.assign(nameOf, { isGroup: (id: string) => nodeById.get(id)?.kind === 'branch', membersOf, isPlural });
}

/** Studies shown by name before the rest are counted. */
const STUDIES_NAMED = 3;

/** Up to three studies, linked, then how many more: 'A, B, C e altri 4'. Nothing without one. */
function studyList(ids: string[], data: VerdictData): { parts: VerdictLine; count: number } {
  const links = [...new Set(ids)].flatMap((id) => {
    const study = data.studies[id];
    return study ? [{ id, label: study.shortLabel, url: study.url }] : [];
  });
  const shown = links.slice(0, STUDIES_NAMED);
  const more = links.length - shown.length;
  const parts: VerdictLine = shown.flatMap((link, index) => [
    ...(index === 0 ? [] : [index === shown.length - 1 && !more ? and(link.label) : ', ']),
    link
  ]);
  if (more) parts.push(more === 1 ? ' e un altro' : ` e altri ${more}`);
  return { parts, count: links.length };
}

/** The studies in brackets: ' (A, B, C e altri 4)'. */
function cited(ids: string[], data: VerdictData): VerdictLine {
  const { parts, count } = studyList(ids, data);
  return count ? [' (', ...parts, ')'] : [];
}

/** The children a drawn junction's arm stands for, as named in a sentence. */
function armName(arm: DrawnJunction['arms'][number], nameOf: NameOf): string {
  if ('childId' in arm) return nameOf(arm.childId);
  const leaves = (junction: DrawnJunction): string[] =>
    junction.arms.flatMap((inner) => ('childId' in inner ? [nameOf(inner.childId)] : leaves(inner)));
  return `il gruppo di ${shortList(leaves(arm))}`;
}

/**
 * The rest of a nested member once `taken` are out of it, after 'sia': its
 * other members by name when it is an anonymous clade that holds them all
 * ('da Cucurbitales'), or 'dal resto di rosidi'.
 */
function restOf(memberId: string, taken: string[], nameOf: NameOf): string {
  if (nameOf.isGroup(memberId)) {
    const members = nameOf.membersOf(memberId);
    const rest = members.filter((member) => !taken.includes(member.id));
    if (rest.length && taken.every((id) => members.some((member) => member.id === id))) {
      return `da ${shortList(rest.map(taxonDisplayName))}`;
    }
  }
  return `dal resto ${of(nameOf(memberId))}`;
}

/**
 * Why the synthetic tree cannot separate the arms of a junction where a child
 * is nested in a sibling (its clade holds the sibling: see analyzeUnits in
 * scripts/lib/split-analysis.mjs): the poster taxa that cross, as the plan
 * records them (nestedVia). Some group with the sibling (Dilleniales with
 * Gunnerales), others sit outside both (Vitales beside Saxifragales and the
 * other rosids). Never the whole child inside the sibling: a single member is
 * to blame. With no member recorded, it says only that the arms are not apart.
 * A contradicted clade whose alternatives already place every crossing taxon
 * (Fagales with Fabales, above Rosales) needs no second line to say it.
 */
function nestedLine(above: JunctionAbove, data: VerdictData, nameOf: NameOf): VerdictLine | null {
  const { junction, plan } = above;
  const nested = new Set(junction.nestedMembers);
  if (!nested.size) return null;
  const vias = (plan ? junctionsOf(plan.root) : [])
    .flatMap((planned) => planned.nestedVia ?? [])
    .filter((via) => nested.has(via.member));
  if (junction.status === 'contradicted' && junction.id === 'root' && vias.length) {
    const placed = new Set(data.clades[above.parentId]?.synthAlternatives?.flatMap(({ units }) => units));
    if (vias.every((via) => [...via.with, ...via.outside].every((id) => placed.has(id)))) return null;
  }
  // The verb agrees with its subjects: several, or one vernacular plural ('commelinidi stanno').
  const many = (ids: string[]) => ids.length > 1 || ids.some(nameOf.isPlural);
  const clauses = vias.flatMap((via) => {
    const siblings = listOf(via.siblings.map(nameOf));
    const parts: string[] = [];
    if (via.with.length) {
      parts.push(`${listOf(via.with.map(nameOf))} si raggrupp${many(via.with) ? 'ano' : 'a'} con ${siblings}`);
    }
    if (via.outside.length) {
      const rest = restOf(via.member, [...via.with, ...via.outside], nameOf);
      parts.push(
        `${listOf(via.outside.map(nameOf))} ${many(via.outside) ? 'stanno' : 'sta'} fuori sia ${from(siblings)} sia ${rest}`
      );
    }
    return parts.length ? [parts.join(', mentre ')] : [];
  });
  const arms = junction.arms.map((arm) => armName(arm, nameOf));
  if (!clauses.length) return [`Per ${SYNTH}, ${listOf(arms)} non sono separati`];
  return [`Per ${SYNTH}, ${clauses.join('; ')}: ${arms.length === 2 ? 'i due gruppi' : 'i gruppi'} non sono separati`];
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
  if (!others.length) return [`Per ${SYNTH}, i membri di ${listOf(mixed)} sono mescolati fra loro`];
  return [`Per ${SYNTH}, i membri di ${listOf(mixed)} sono mescolati con ${listOf(others)}`];
}

/** Studies with results both ways, which count on neither side (mixedStudies): 'A ha risultati in entrambi i sensi'. */
function mixedStudiesLine(planned: Junction | null, data: VerdictData): VerdictLine | null {
  const { parts, count } = studyList(planned?.evidence?.mixedStudies ?? [], data);
  return count ? [...parts, `${count === 1 ? ' ha' : ' hanno'} risultati in entrambi i sensi`] : null;
}

/**
 * What the synthetic tree groups instead of a grouping it contradicts, in one
 * sentence: the alternatives recorded for an anonymous clade (the root of its
 * own plan), and the poster taxa from outside that it groups with the junction's
 * members (mixedWith, Aquifoliales beside Garryales among the lamiids). Those
 * are in the smallest synthetic group that holds the clade's own members, not
 * in an alternative: beside one, the sentence names that group by its members.
 */
function contradictedLine(above: JunctionAbove, data: VerdictData, nameOf: NameOf): VerdictLine {
  const { junction, planned } = above;
  const clade = junction.id === 'root' ? data.clades[above.parentId] : undefined;
  const groups = (clade?.synthAlternatives ?? []).map(({ units }) => {
    const [first, ...rest] = units.map(nameOf);
    return rest.length ? `${first} con ${listOf(rest)}` : first;
  });
  // A comma before the 'e' that joins the groups, whose own lists run on 'e'.
  const instead = groups.length > 1 ? `${groups.slice(0, -1).join(', ')}, e ${groups.at(-1)}` : groups[0];
  const mixedWith = (junction.id === 'root' ? clade?.mixedWith : planned?.mixedWith) ?? [];
  const others = mixedWith.length ? listOf(mixedWith.map(nameOf)) : null;
  const head = `${SYNTH.charAt(0).toLocaleUpperCase('it')}${SYNTH.slice(1)}`;
  if (instead && others) {
    const members = shortList(nameOf.membersOf(above.parentId).map(taxonDisplayName));
    // A semicolon after several groups, each already joined by a comma and an 'e'.
    const between = groups.length > 1 ? ';' : ', e';
    return [
      `${head} raggruppa invece ${instead}${between} il suo gruppo più piccolo che contiene ${members} comprende anche ${others}`
    ];
  }
  if (instead) return [`${head} raggruppa invece ${instead}`];
  // The arms by name, a child before a group, whose own list would blur where the arms part.
  const isGroup = (arm: DrawnJunction['arms'][number]) => Number(!('childId' in arm) || nameOf.isGroup(arm.childId));
  const arms = [...junction.arms].sort((a, b) => isGroup(a) - isGroup(b)).map((arm) => armName(arm, nameOf));
  if (others) return [`${head} raggruppa invece ${listOf(arms)} con ${others}`];
  return [`${head} disegna diversamente questo raggruppamento`];
}

/** One line for the status of a junction, if it says anything: who supports it, or why it is uncertain. */
function statusLine(above: JunctionAbove, data: VerdictData, nameOf: NameOf): VerdictLine | null {
  const { junction, planned } = above;
  const evidence = planned?.evidence;
  const supporting = [...new Set(evidence?.supportingStudies ?? [])];
  const contesting = [...new Set(evidence?.contestingStudies ?? [])];
  const studies = (count: number) => plural(count, 'studio', 'studi');
  switch (junction.status) {
    case 'given':
      return ['Posizione data dalla classificazione'];
    case 'supported':
      return [`Raggruppamento sostenuto da ${studies(supporting.length)}`, ...cited(supporting, data)];
    case 'contested': {
      // The majority rule of strokeOf, nesting aside: the nested line says that.
      if (supporting.length > contesting.length && !evidence?.unsampledUnits.length) {
        // Its only dissent may have results both ways, which the mixed studies' line names.
        if (!contesting.length) {
          return [`Raggruppamento sostenuto da ${studies(supporting.length)}`, ...cited(supporting, data)];
        }
        return [
          `Sostenuto da ${studies(supporting.length)}, contestato da ${studies(contesting.length)}`,
          ...cited(contesting, data)
        ];
      }
      // Outnumbered by its supporters, a contested grouping is uncertain when they leave a child unsampled.
      const unsampled = supporting.length > contesting.length ? ', che non campionano tutti i figli' : '';
      if (!contesting.length) {
        // The studies cited after their count, before what they leave out.
        return supporting.length
          ? [
              `Incerto: sostenuto da ${studies(supporting.length)}`,
              ...cited(supporting, data),
              ...(unsampled ? [unsampled] : [])
            ]
          : ['Incerto: nessuno studio di Open Tree lo decide'];
      }
      return [
        `Incerto: contestato da ${studies(contesting.length)}`,
        ...cited(contesting, data),
        ...(supporting.length ? [`, sostenuto da ${studies(supporting.length)}${unsampled}`] : [])
      ];
    }
    case 'contradicted':
      return contradictedLine(above, data, nameOf);
    case 'taxonomy_only':
      return ['Incerto: lo sostiene soltanto la tassonomia di Open Tree'];
    case 'no_direct_support':
      return ['Incerto: nessuno studio di Open Tree lo mette alla prova'];
    case 'untestable':
      return ['Non verificabile: Open Tree non colloca i suoi membri'];
    default:
      // Unresolved (the order line says it) or unverified.
      return null;
  }
}

/**
 * What the Inspector says of the grouping above a node, from the innermost
 * junction its arm leaves (see describeBranches): a fork whose children changed
 * after the verification claims nothing; a child Open Tree cannot place says
 * so. Otherwise it leads with the reason the fork is drawn as it is: an order
 * that is not known (a rake), then the status of the grouping with the studies
 * behind it, or first the taxa that cross between its arms when only they dash
 * it; then children whose members Open Tree mixes, and studies with results
 * both ways.
 */
export function placementLines(
  above: JunctionAbove | null,
  nameOf: NameOf,
  data: VerdictData = BRANCH_SUPPORT
): VerdictLine[] {
  if (!above) return [];
  const { junction, plan, planned, armId } = above;
  if (junction.status === 'unverified') return [[UNVERIFIED_LINE]];
  if (plan?.root.unplacedMembers.includes(armId)) return [['Non collocabile nell’albero di Open Tree']];
  const lines: Array<VerdictLine | null> = [];
  // The rake's own words only where the canvas draws one, or Open Tree resolves nothing.
  if (junction.shape === 'rake' || junction.status === 'unresolved_in_synth') lines.push([RAKE_LEGEND]);
  const status = statusLine(above, data, nameOf);
  const nested = nestedLine(above, data, nameOf);
  const statusDashes = strokeOf(junction.status, planned?.evidence) === 'dashed';
  lines.push(...(statusDashes ? [status, nested] : [nested, status]));
  lines.push(mixedLine(junction, planned, nameOf), mixedStudiesLine(planned, data));
  return lines.filter((line): line is VerdictLine => line !== null);
}

/** A rank as the coverage lines say it, singular and plural, and its gender. */
interface RankNoun {
  one: string;
  many: string;
  feminine: boolean;
}

/** The poster's ranks, as its cards name them. */
const RANK_NOUNS: Record<PosterRankKey, RankNoun> = {
  dominio: { one: 'dominio', many: 'domini', feminine: false },
  clade: { one: 'clade', many: 'cladi', feminine: false },
  classe: { one: 'classe', many: 'classi', feminine: true },
  ordine: { one: 'ordine', many: 'ordini', feminine: false },
  famiglia: { one: 'famiglia', many: 'famiglie', feminine: true },
  sottofamiglia: { one: 'sottofamiglia', many: 'sottofamiglie', feminine: true },
  tribù: { one: 'tribù', many: 'tribù', feminine: true },
  sottotribù: { one: 'sottotribù', many: 'sottotribù', feminine: true },
  genere: { one: 'genere', many: 'generi', feminine: false },
  sottogenere: { one: 'sottogenere', many: 'sottogeneri', feminine: false },
  specie: { one: 'specie', many: 'specie', feminine: true },
  sottospecie: { one: 'sottospecie', many: 'sottospecie', feminine: true },
  cultivar: { one: 'cultivar', many: 'cultivar', feminine: true }
};
/** Children of mixed ranks, or units the cards' rank would misname. */
const SUBGROUP: RankNoun = { one: 'sottogruppo', many: 'sottogruppi', feminine: false };

/**
 * The noun for a coverage's units, never an Open Tree rank the cards contradict:
 * the rank of the parent's children as the poster draws them (`memberRanks`,
 * through anonymous clades), when they share one. When some units are missing,
 * those are Open Tree's, so the cards' rank names them only if Open Tree gives
 * every unit that rank too. Otherwise 'sottogruppi'.
 */
export function rankNoun(
  coverage: Pick<Coverage, 'status' | 'childRank' | 'ranks'>,
  memberRanks: ReadonlyArray<PosterRankKey | null>
): RankNoun {
  const ranks = new Set(memberRanks);
  const [rank] = ranks;
  if (ranks.size !== 1 || !rank) return SUBGROUP;
  if (coverage.status === 'complete') return RANK_NOUNS[rank];
  const units = !coverage.ranks && coverage.childRank ? normalizeRank(coverage.childRank) : null;
  return units?.kind === 'taxon' && units.rank === rank ? RANK_NOUNS[rank] : SUBGROUP;
}

/**
 * Units by rank, '3 ordini e 1 clade', only where they are the cards: every
 * unit is in the poster, and the children it draws have just those ranks, as
 * many of each (Open Tree's ranks without a column of the poster are clades).
 */
function rankBreakdown(coverage: Coverage, memberRanks: ReadonlyArray<PosterRankKey | null>): string | null {
  if (coverage.status !== 'complete' || !coverage.ranks) return null;
  const tally = (entries: Array<[PosterRankKey | null, number]>) => {
    const counts = new Map<PosterRankKey | null, number>();
    for (const [rank, count] of entries) counts.set(rank, (counts.get(rank) ?? 0) + count);
    return counts;
  };
  const units = tally(Object.entries(coverage.ranks).map(([rank, count]) => [normalizeRank(rank).rank, count]));
  const cards = tally(memberRanks.map((rank) => [rank, 1]));
  if (units.size !== cards.size || [...units].some(([rank, count]) => cards.get(rank) !== count)) return null;
  return listOf(
    [...units]
      .sort(([rankA, a], [rankB, b]) => b - a || String(rankA).localeCompare(String(rankB)))
      .map(([rank, count]) => {
        const noun = rank ? RANK_NOUNS[rank] : SUBGROUP;
        return plural(count, noun.one, noun.many);
      })
  );
}

/** 'Tutti gli ordini', 'Tutte le famiglie', 'Tutti i generi'. */
function allOf(noun: RankNoun): string {
  if (noun.feminine) return `Tutte le ${noun.many}`;
  return /^[aeiou]/.test(noun.many) ? `Tutti gli ${noun.many}` : `Tutti i ${noun.many}`;
}

/**
 * 'delle 9 famiglie', 'dei 12 generi', 'degli 8 ordini': the article agrees with
 * the number as it is read (otto, undici and their compounds start with a vowel).
 */
function ofThe(count: number, noun: RankNoun): string {
  if (count === 1) return `dell’unic${noun.feminine ? 'a' : 'o'} ${noun.one}`;
  const digits = String(count);
  const vowel = digits.startsWith('8') || (digits.startsWith('11') && (digits.length === 2 || digits.length === 5));
  return `${noun.feminine ? 'delle' : vowel ? 'degli' : 'dei'} ${plural(count, noun.one, noun.many)}`;
}

/**
 * What the Inspector says of a parent's members (its coverage): how many of its
 * children in Open Tree's taxonomy the poster shows and some that it does not,
 * or that it shows them all; then local children Open Tree places elsewhere,
 * does not count or does not know. Species lists hold synonyms and hybrids, so
 * at that level there are neither numbers nor examples; when nothing is counted
 * because Open Tree files the poster's children elsewhere, that leads, with no
 * '0 of N'; and when Open Tree lumps poster children into one of its groups
 * (Aroideae and Zamioculcadoideae), that leads too, with neither the count nor
 * the missing groups, which are Open Tree's and not the cards'. An anonymous
 * clade is complete by construction, and an unknown count says nothing
 * (Ginkgo's 104 species are almost all fossils): neither has a line of its own.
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
  const named = (ids: string[] | undefined) => listOf((ids ?? []).map(nameOf));
  const lumped = Object.entries(coverage.mergedChildIds ?? {});
  for (const [unit, ids] of lumped) lines.push([`Open Tree riunisce ${named(ids)} in un solo gruppo, ${unit}`]);
  const { represented, total } = coverage;
  if (represented !== undefined && total !== undefined && !coverage.representedElsewhere) {
    const memberRanks = nameOf.membersOf(parentId).map(posterRankOf);
    if (coverage.status === 'partial' && lumped.length) {
      const noun = rankNoun(coverage, memberRanks);
      lines.push([`Nel poster solo ${noun.feminine ? 'alcune' : 'alcuni'} ${noun.many} di ${parentName}`]);
    } else if (coverage.status === 'partial' && coverage.countsReliable === false) {
      // A poster species Open Tree does not know, or a hybrid left out of the count, is still one of the genus'.
      if (represented > 0 || coverage.unmatchedChildIds?.length || coverage.excludedChildIds?.length) {
        lines.push([`Nel poster solo alcune specie di ${parentName}`]);
      }
    } else if (coverage.status === 'partial') {
      lines.push([`Nel poster ${represented} ${ofThe(total, rankNoun(coverage, memberRanks))} di ${parentName}`]);
      const examples = coverage.missingExamples ?? [];
      if (examples.length) {
        const more = total - represented > examples.length;
        lines.push([`Mancano${more ? ', tra gli altri' : ''}: ${listOf(examples)}`]);
      }
    } else if (coverage.status === 'complete') {
      const noun = rankNoun(coverage, memberRanks);
      const breakdown = rankBreakdown(coverage, memberRanks);
      lines.push([
        total === 1
          ? `L’unic${noun.feminine ? 'a' : 'o'} ${noun.one} di ${parentName} è nel poster`
          : `${allOf(noun)} di ${parentName} sono nel poster${breakdown ? ` (${breakdown})` : ''}`
      ]);
    }
  }
  if (coverage.outsideChildIds?.length) {
    const where = coverage.outsideChildIds.map((id) => {
      const taxon = coverage.outsideIn?.[id];
      return `${nameOf(id)} ${taxon ? `in ${taxon}` : 'altrove'}`;
    });
    // Where it explains a count of nothing, it leads: with representedElsewhere there is no count before it.
    lines.push([`Open Tree colloca ${listOf(where)}`]);
  }
  // Left out of the count by Open Tree's flags or by the generator's own rules (a hybrid), so blamed on neither.
  if (coverage.excludedChildIds?.length) {
    const excluded = coverage.excludedChildIds;
    lines.push([`${excluded.length === 1 ? 'Escluso' : 'Esclusi'} dal conteggio dei membri: ${named(excluded)}`]);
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

/** Where the verdicts come from: 'Open Tree · albero di sintesi 16.1 · tassonomia 3.7 · verificato il 30/09/2026'. */
export function provenanceLine(provider: VerdictData['provider'] = BRANCH_SUPPORT.provider): string {
  const synth = provider.synthId.replace(/^opentree/, '');
  const taxonomy = /^ott(\d+(?:\.\d+)*)/.exec(provider.taxonomyVersion)?.[1] ?? provider.taxonomyVersion;
  const [year, month, day] = provider.recordedOn.split('-');
  return `Open Tree · albero di sintesi ${synth} · tassonomia ${taxonomy} · verificato il ${day}/${month}/${year}`;
}

/**
 * How many taxa the filters leave out below a card, as its '+N' says it for
 * assistive technology: its active children the view does not draw, counted
 * through the anonymous clades they hang from (see viewHiddenChildCount), so
 * taxa rather than children.
 */
export function filteredTaxaLine(count: number): string {
  return `${plural(count, 'taxon nascosto', 'taxa nascosti')} dai filtri`;
}

/**
 * What a collapsed branch hides, as the Inspector says it: the taxa the canvas
 * counts beside its wedge (collapsedTaxaCount in domain.ts). Nothing below it is
 * drawn, so there is no fork to describe.
 */
export function collapsedBranchLine(hiddenCount: number): string {
  return `Ramo compresso · ${plural(hiddenCount, 'taxon nascosto', 'taxa nascosti')}`;
}
