import {
  BRANCH_SUPPORT,
  junctionsOf,
  type BranchSupportFile,
  type Coverage,
  type Junction,
  type UncertainPlacement
} from './branchSupport';
import type { DrawnJunction, JunctionAbove } from './cladogram';
import { namedMembers, taxonDisplayName } from './domain';
import { normalizeRank, posterRankOf, type PosterRankKey } from './ranks';
import type { Placement, ScientificNode } from './types';

/** Legend key of a solid arm: a grouping Open Tree supports, or the classification gives. */
export const SOLID_BRANCH_LEGEND = 'Relazione sostenuta o data dalla classificazione';
/**
 * Legend key of a dashed arm: the junction it leaves is an uncertain grouping,
 * by the generator's rule (strokeOf in branchSupport.ts): the studies disagree,
 * or the synthetic tree draws it otherwise (contradicts it, or has no study
 * that tests it); or the synthetic tree places the arm's taxon elsewhere
 * (uncertainPlacements).
 */
export const DASHED_BRANCH_LEGEND =
  'Relazione o posizione incerta: gli studi non concordano o l’albero di sintesi di Open Tree la disegna diversamente';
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

/**
 * What the Inspector says of a fork whose children changed after the verification:
 * no verification to cite, so on its own it goes without the provenance line.
 */
export const UNVERIFIED_LINE = 'Ordine non verificato: il gruppo è cambiato dopo la verifica su Open Tree';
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
/** 'da Rosales', 'dal gruppo di …', 'dalle rosidi': the preposition takes the article of a name. */
const from = (name: string) =>
  name.startsWith('il ') ? `dal ${name.slice(3)}` : name.startsWith('le ') ? `dalle ${name.slice(3)}` : `da ${name}`;
/** 'di Rosales', 'del clade COM', 'delle rosidi'. */
const of = (name: string) =>
  name.startsWith('il ') ? `del ${name.slice(3)}` : name.startsWith('le ') ? `delle ${name.slice(3)}` : `di ${name}`;
/**
 * A name with the article Italian gives it in a sentence: a vernacular plural
 * clade is feminine ('le rosidi', 'le monocotiledoni'), a clade named 'clade …'
 * takes 'il'. Scientific names go without.
 */
const articled = (name: string, plural: boolean) =>
  plural ? `le ${name}` : /^clade\s/.test(name) ? `il ${name}` : name;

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

/**
 * What the lines read of the verification: the bundled one unless a test passes
 * its own, which may leave out the uncertain placements.
 */
export type VerdictData = Pick<BranchSupportFile, 'clades' | 'coverage' | 'studies' | 'provider'> &
  Partial<Pick<BranchSupportFile, 'uncertainPlacements'>>;

/** Names a node in a sentence: a taxon by its name, an anonymous clade by the taxa it groups. */
export interface NameOf {
  (id: string): string;
  /** Whether the node is an anonymous clade, which a sentence names by its members. */
  isGroup: (id: string) => boolean;
  /** The named taxa a node groups first, through anonymous clades (see namedMembers): its children as cards. */
  membersOf: (id: string) => ScientificNode[];
  /** Whether the name is an Italian plural, as the poster's vernacular clades are: 'rosidi', 'commelinidi'. */
  isPlural: (id: string) => boolean;
  /** The name with its article in a sentence: 'le campanulidi', 'il clade COM', 'Rosales' (see articled). */
  the: (id: string) => string;
  /** Whether the node is a named clade, which leads a list of the taxa it is named with ('il clade COM e Zygophyllales'). */
  isClade: (id: string) => boolean;
}

/** Members of an anonymous clade named before the rest are counted. */
const MEMBERS_NAMED = 3;

/** The first names, then how many more: ['Myrtales', 'Crossosomatales', 'altri 5']. */
const shortened = (names: string[]) =>
  names.length > MEMBERS_NAMED
    ? [...names.slice(0, MEMBERS_NAMED - 1), `altri ${names.length - MEMBERS_NAMED + 1}`]
    : names;

/** Names in a list, the first ones and then how many more: 'Myrtales, Crossosomatales e altri 5'. */
const shortList = (names: string[]) => listOf(shortened(names));

/**
 * A group by the names it holds, with their articles: 'il gruppo di Myrtales,
 * Crossosomatales e altri 5'. Where a name has an article, each takes its own
 * preposition, as Italian repeats it: 'il gruppo di Austrobaileyales e delle
 * mesangiosperme'.
 */
const groupOf = (names: string[]) =>
  names.some((name) => /^(il|le) /.test(name))
    ? `il gruppo ${listOf(shortened(names).map(of))}`
    : `il gruppo ${of(shortList(names))}`;

/**
 * Names nodes for the lines: a taxon by its name, an anonymous clade by the
 * taxa it groups first, 'il gruppo di Myrtales, Crossosomatales e altri 5'.
 */
export function nodeNamer(nodes: ScientificNode[], placements: Placement[]): NameOf {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const membersOf = namedMembers(nodes, placements);
  // A clade named in Italian is a vernacular plural ('le rosidi', 'le Gimnosperme'), unless it is itself
  // 'clade …': named in lower case, or capitalised with an Italian plural ending, -e but not the Latin -ae.
  const isPlural = (id: string) => {
    const node = nodeById.get(id);
    const name = node?.canonicalName ?? '';
    return node?.kind === 'clade' && (/^\p{Ll}/u.test(name) || /[^a]e$/.test(name)) && !/^clade\s/.test(name);
  };
  const nameOf = (id: string) => {
    const node = nodeById.get(id);
    if (!node) return 'un gruppo non più nel poster';
    if (node.kind !== 'branch') return taxonDisplayName(node);
    const names = membersOf(id).map((member) => articled(taxonDisplayName(member), isPlural(member.id)));
    return names.length ? groupOf(names) : 'un gruppo anonimo';
  };
  return Object.assign(nameOf, {
    isGroup: (id: string) => nodeById.get(id)?.kind === 'branch',
    membersOf,
    isPlural,
    the: (id: string) => articled(nameOf(id), isPlural(id)),
    isClade: (id: string) => nodeById.get(id)?.kind === 'clade'
  });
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

/** The children below a drawn junction, through the junctions below it. */
const leavesOf = (junction: DrawnJunction): string[] =>
  junction.arms.flatMap((arm) => ('childId' in arm ? [arm.childId] : leavesOf(arm)));

/** The children a drawn junction's arm stands for, as named in a sentence. */
function armName(arm: DrawnJunction['arms'][number], nameOf: NameOf): string {
  if ('childId' in arm) return nameOf.the(arm.childId);
  return groupOf(leavesOf(arm).map(nameOf.the));
}

/** Arms of a rake named in full before the rest are counted (see groupedWith). */
const RAKE_ARMS_NAMED = 6;

/**
 * The grouping a status line judges, from the arm of `armId`: 'con Chloranthales
 * e le magnoliidi', the children of the junction's other arms. A rake names
 * every arm, up to RAKE_ARMS_NAMED: once a grouping the studies reject has
 * dissolved into it, a short list could leave out just the arm that grouping
 * left outside, and read as if the rejected grouping were the one supported.
 */
function groupedWith(junction: DrawnJunction, armId: string, nameOf: NameOf): string {
  const others = junction.arms
    .flatMap((arm) => ('childId' in arm ? (arm.childId === armId ? [] : [arm.childId]) : leavesOf(arm)))
    .map(nameOf.the);
  const named = junction.shape === 'rake' && others.length <= RAKE_ARMS_NAMED ? listOf(others) : shortList(others);
  return `con ${named}`;
}

/**
 * The rest of a nested member once `taken` are out of it, after 'sia': its
 * other members by name when it is an anonymous clade that holds them all
 * ('da Cucurbitales'), or 'dal resto delle rosidi'.
 */
function restOf(memberId: string, taken: string[], nameOf: NameOf): string {
  if (nameOf.isGroup(memberId)) {
    const members = nameOf.membersOf(memberId);
    const rest = members.filter((member) => !taken.includes(member.id));
    if (rest.length && taken.every((id) => members.some((member) => member.id === id))) {
      return from(shortList(rest.map((member) => nameOf.the(member.id))));
    }
  }
  return `dal resto ${of(nameOf.the(memberId))}`;
}

/** Named clades first, as a list leads with them: 'il clade COM e Zygophyllales'. */
const cladesFirst = (ids: string[], nameOf: NameOf) =>
  [...ids].sort((a, b) => Number(nameOf.isClade(b)) - Number(nameOf.isClade(a)));

/**
 * The taxa whose placement the synthetic tree disputes at a junction where a
 * child is nested in a sibling (its clade holds the sibling: see analyzeUnits in
 * scripts/lib/split-analysis.mjs), in short, two taxa a clause at most: the
 * canvas dashes their own arms, whose Inspector says it in full
 * (uncertainPlacementLine), not this fork, which keeps the stroke of its evidence. Some group with the sibling (Dilleniales with
 * Gunnerales), others sit outside both (Vitales beside Saxifragales and the other
 * rosids), as the plan records them (nestedVia). Never the whole child inside the
 * sibling: a single member is to blame. With no member recorded, it says only
 * that the arms are not apart. A contradicted clade whose alternatives already
 * place every crossing taxon (Fagales with Fabales, above Rosales) needs no second
 * line to say it.
 */
function forkUncertainLine(above: JunctionAbove, data: VerdictData, nameOf: NameOf): VerdictLine | null {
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
  // Each taxon's own Inspector names it in full: here two at most, then how many more.
  const named = (ids: string[]) => {
    const names = cladesFirst(ids, nameOf).map(nameOf.the);
    return names.length > 2 ? `${names[0]} e altri ${names.length - 1}` : listOf(names);
  };
  const groups = vias.flatMap((via) => {
    const siblings = listOf(via.siblings.map(nameOf.the));
    const outside = `fuori sia ${from(siblings)} sia ${restOf(via.member, [...via.with, ...via.outside], nameOf)}`;
    return [
      ...(via.with.length ? [`${named(via.with)} con ${siblings}`] : []),
      ...(via.outside.length ? [`${named(via.outside)} ${outside}`] : [])
    ];
  });
  if (!groups.length) {
    return [`Per ${SYNTH}, ${listOf(junction.arms.map((arm) => armName(arm, nameOf)))} non sono separati`];
  }
  const taxa = vias.reduce((count, via) => count + via.with.length + via.outside.length, 0);
  return [`${taxa > 1 ? 'Posizioni incerte' : 'Posizione incerta'} per ${SYNTH}: ${groups.join('; ')}`];
}

/** A taxon whose arm the canvas dashes because Open Tree places it elsewhere (see describeBranches). */
export interface UncertainArm {
  nodeId: string;
  /** Outermost first: the line says the first, which the inner ones only refine. */
  placements: readonly UncertainPlacement[];
}

/**
 * Why the canvas dashes a taxon's own arm: where the synthetic tree places it
 * instead, at the outermost fork it crosses. It groups with that fork's other
 * arm ('Metteniusales si raggruppa con le campanulidi'), or sits outside both
 * that arm and the rest of its own ('Pinales sta fuori sia da Gnetopsida sia dal
 * resto di Pinopsida'). The forks it crosses at, inside that one, are about
 * smaller groups of the synthetic tree, which a single sentence would blur:
 * their own lines say them (forkUncertainLine).
 */
function uncertainPlacementLine({ nodeId, placements }: UncertainArm, nameOf: NameOf): VerdictLine | null {
  const [placement] = placements;
  if (!placement) return null;
  const many = nameOf.isPlural(nodeId);
  const siblings = listOf(placement.siblings.map(nameOf.the));
  const where =
    placement.kind === 'with'
      ? `si raggrupp${many ? 'ano' : 'a'} con ${siblings}`
      : `${many ? 'stanno' : 'sta'} fuori sia ${from(siblings)} sia ${restOf(placement.member, [nodeId], nameOf)}`;
  return [`Posizione incerta: per ${SYNTH} ${nameOf.the(nodeId)} ${where}`];
}

/**
 * Children whose members Open Tree scatters in one polytomy with their
 * siblings' (see analyzeUnits in scripts/lib/split-analysis.mjs): it does not
 * resolve their order. Two arms claim no order, so this is not the rake's line,
 * and it dashes nothing (strokeOf).
 */
function unresolvedLine(junction: DrawnJunction, planned: Junction | null, nameOf: NameOf): VerdictLine | null {
  const unresolved = new Set(planned?.unresolvedMembers);
  const isMixed = (arm: DrawnJunction['arms'][number]) => 'childId' in arm && unresolved.has(arm.childId);
  const mixed = junction.arms.filter(isMixed).map((arm) => armName(arm, nameOf));
  if (!mixed.length) return null;
  const others = junction.arms.filter((arm) => !isMixed(arm)).map((arm) => armName(arm, nameOf));
  if (!others.length) return [`Open Tree non risolve l’ordine tra i membri ${of(listOf(mixed))}`];
  return [`Open Tree non risolve l’ordine tra ${listOf([...mixed, ...others])}`];
}

/**
 * The groupings the studies reject among the arms of a rake (dissolved into it,
 * see isRejected in scripts/lib/policy.mjs) that hold the arm of `armId`, with
 * the studies for and against each: why its order is not known. The children
 * of each are joined by '+', as the grouping the canvas does not draw. An arm
 * that none of them holds is the one they would leave out: the line names the
 * largest ones, which would exclude it.
 */
function dissolvedLine(above: JunctionAbove, nameOf: NameOf): VerdictLine | null {
  const dissolved = above.planned?.dissolved ?? [];
  const members = (grouping: (typeof dissolved)[number]) => grouping.arms.flat();
  const holding = dissolved.filter((grouping) => members(grouping).includes(above.armId));
  // The groupings no other one holds, when none holds the arm.
  const rejected = holding.length
    ? holding
    : dissolved.filter(
        (grouping) =>
          !dissolved.some(
            (other) =>
              other !== grouping &&
              members(other).length > members(grouping).length &&
              members(grouping).every((id) => members(other).includes(id))
          )
      );
  if (!rejected.length) return null;
  const groupings = rejected.map((grouping) => {
    const counts = `${new Set(grouping.supportingStudies).size} contro ${new Set(grouping.contestingStudies).size}`;
    return `${members(grouping).map(nameOf).join(' + ')} (${counts})`;
  });
  const many = rejected.length > 1;
  const excluding = holding.length
    ? ''
    : `, che ${many ? 'escluderebbero' : 'escluderebbe'} ${nameOf.the(above.armId)}`;
  return [
    `Gli studi respingono ${many ? 'i raggruppamenti' : 'il raggruppamento'} ${listOf(groupings)}${excluding}: ` +
      'l’ordine di questi rami non è noto'
  ];
}

/** Studies with results both ways, which count on neither side (mixedStudies): 'A ha risultati in entrambi i sensi'. */
function mixedStudiesLine(planned: Junction | null, data: VerdictData): VerdictLine | null {
  const { parts, count } = studyList(planned?.evidence?.mixedStudies ?? [], data);
  return count ? [...parts, `${count === 1 ? ' ha' : ' hanno'} risultati in entrambi i sensi`] : null;
}

/** Whether two lists hold the same units. */
const sameUnits = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((unit) => b.includes(unit));

/**
 * What the synthetic tree groups instead of a grouping it contradicts, in one
 * sentence: the alternatives recorded for an anonymous clade (the root of its
 * own plan), with those of an anonymous clade among its arms that place one of
 * its arms (Rosales with Cucurbitales, beside Fabales with Fagales), and the
 * poster taxa from outside that it groups with the junction's members
 * (mixedWith, Aquifoliales beside Garryales among the lamiids). Those are not in
 * the smallest synthetic group that holds the clade's own members, not in an
 * alternative: beside one, the sentence says the synthetic tree does not
 * separate those members from them. With no alternative, it names the arms
 * that cross (the clade COM, not the nitrogen-fixing clade beside it), or all.
 */
function contradictedLine(above: JunctionAbove, data: VerdictData, nameOf: NameOf): VerdictLine {
  const { junction, planned } = above;
  const clade = junction.id === 'root' ? data.clades[above.parentId] : undefined;
  const armIds = junction.arms.flatMap((arm) => ('childId' in arm ? [arm.childId] : []));
  const alternatives = [...(clade?.synthAlternatives ?? [])];
  for (const armId of clade ? armIds.filter(nameOf.isGroup) : []) {
    for (const alternative of data.clades[armId]?.synthAlternatives ?? []) {
      const placesAnArm = alternative.units.some((unit) => armIds.includes(unit));
      if (placesAnArm && !alternatives.some(({ units }) => sameUnits(units, alternative.units))) {
        alternatives.push(alternative);
      }
    }
  }
  const groups = alternatives.map(({ units }) => {
    const [first, ...rest] = units.map(nameOf.the);
    return rest.length ? `${first} con ${listOf(rest)}` : first;
  });
  // A comma before the 'e' that joins the groups, whose own lists run on 'e'.
  const instead = groups.length > 1 ? `${groups.slice(0, -1).join(', ')}, e ${groups.at(-1)}` : groups[0];
  const mixedWith = (junction.id === 'root' ? clade?.mixedWith : planned?.mixedWith) ?? [];
  const others = mixedWith.length ? listOf(mixedWith.map(nameOf.the)) : null;
  const head = `${SYNTH.charAt(0).toLocaleUpperCase('it')}${SYNTH.slice(1)}`;
  if (instead && others) {
    const members = shortList(nameOf.membersOf(above.parentId).map((member) => nameOf.the(member.id)));
    // A semicolon after several groups, each already joined by a comma and an 'e'.
    const between = groups.length > 1 ? ';' : ', e';
    return [`${head} raggruppa invece ${instead}${between} non separa ${members} ${from(others)}`];
  }
  if (instead) return [`${head} raggruppa invece ${instead}`];
  // The arms that cross, by name, or every arm, a child before a group, whose own list would blur where the arms part.
  const crossing = junction.arms.filter((arm) => 'childId' in arm && data.uncertainPlacements?.[arm.childId]?.length);
  const isGroup = (arm: DrawnJunction['arms'][number]) => Number(!('childId' in arm) || nameOf.isGroup(arm.childId));
  const arms = (crossing.length ? crossing : [...junction.arms].sort((a, b) => isGroup(a) - isGroup(b))).map((arm) =>
    armName(arm, nameOf)
  );
  if (others) return [`${head} raggruppa invece ${listOf(arms)} con ${others}`];
  return [`${head} disegna diversamente questo raggruppamento`];
}

/**
 * One line for the status of a junction, if it says anything: the grouping it
 * judges, from the arm of the node (see groupedWith), and who supports it, or
 * why it is uncertain.
 */
function statusLine(above: JunctionAbove, data: VerdictData, nameOf: NameOf): VerdictLine | null {
  const { junction, planned } = above;
  const evidence = planned?.evidence;
  const supporting = [...new Set(evidence?.supportingStudies ?? [])];
  const contesting = [...new Set(evidence?.contestingStudies ?? [])];
  const studies = (count: number) => plural(count, 'studio', 'studi');
  const grouping = () => groupedWith(junction, above.armId, nameOf);
  const uncertain = () => `Incerto il raggruppamento ${grouping()}: `;
  switch (junction.status) {
    case 'given':
      return ['Posizione data dalla classificazione'];
    case 'supported':
      return [`Raggruppamento ${grouping()} sostenuto da ${studies(supporting.length)}`, ...cited(supporting, data)];
    case 'contested': {
      // The majority rule of strokeOf.
      if (supporting.length > contesting.length && !evidence?.unsampledUnits.length) {
        // Its only dissent may have results both ways, which the mixed studies' line names.
        if (!contesting.length) {
          return [
            `Raggruppamento ${grouping()} sostenuto da ${studies(supporting.length)}`,
            ...cited(supporting, data)
          ];
        }
        return [
          `Raggruppamento ${grouping()} sostenuto da ${studies(supporting.length)}, ` +
            `contestato da ${studies(contesting.length)}`,
          ...cited(contesting, data)
        ];
      }
      // Outnumbered by its supporters, a contested grouping is uncertain when they leave a child unsampled.
      const unsampled =
        supporting.length > contesting.length ? ', che però non includono tutti i gruppi coinvolti' : '';
      if (!contesting.length) {
        // The studies cited after their count, before what they leave out.
        return supporting.length
          ? [
              `${uncertain()}sostenuto da ${studies(supporting.length)}`,
              ...cited(supporting, data),
              ...(unsampled ? [unsampled] : [])
            ]
          : [`${uncertain()}nessuno studio di Open Tree lo decide`];
      }
      return [
        `${uncertain()}contestato da ${studies(contesting.length)}`,
        ...cited(contesting, data),
        ...(supporting.length ? [`, sostenuto da ${studies(supporting.length)}${unsampled}`] : [])
      ];
    }
    case 'contradicted':
      return contradictedLine(above, data, nameOf);
    case 'taxonomy_only':
      return [`${uncertain()}lo sostiene soltanto la tassonomia di Open Tree`];
    case 'no_direct_support':
      return [`${uncertain()}nessuno studio di Open Tree lo mette alla prova`];
    case 'untestable':
      return [`Raggruppamento ${grouping()} non verificabile: Open Tree non colloca i suoi membri`];
    default:
      // Unresolved (the order line says it) or unverified.
      return null;
  }
}

/**
 * What the Inspector says of the grouping above a node, from the innermost
 * junction its arm leaves (see describeBranches): a fork whose children changed
 * after the verification claims nothing; a child Open Tree cannot place says
 * so. Otherwise it leads with the reason the arm is drawn as it is: where Open
 * Tree places the node instead, when only that dashes its arm (`uncertain`);
 * an order that is not known (a rake), with the groupings the studies reject
 * there; the status of the grouping with the studies behind it, which a given
 * one leaves out beside a disputed placement. Then the taxa whose placement Open
 * Tree disputes at the fork, children whose order it does not resolve, and
 * studies with results both ways.
 */
export function placementLines(
  above: JunctionAbove | null,
  nameOf: NameOf,
  data: VerdictData = BRANCH_SUPPORT,
  uncertain: UncertainArm | null = null
): VerdictLine[] {
  const own = uncertain && uncertainPlacementLine(uncertain, nameOf);
  if (!above) return own ? [own] : [];
  const { junction, plan, planned, armId } = above;
  if (junction.status === 'unverified') return [[UNVERIFIED_LINE], ...(own ? [own] : [])];
  if (plan?.root.unplacedMembers.includes(armId)) return [['Non collocabile nell’albero di Open Tree']];
  // The rake's own words only where the canvas draws one, or Open Tree resolves nothing.
  const order =
    junction.shape === 'rake'
      ? (dissolvedLine(above, nameOf) ?? [RAKE_LEGEND])
      : junction.status === 'unresolved_in_synth'
        ? [RAKE_LEGEND]
        : null;
  const status = own && junction.status === 'given' ? null : statusLine(above, data, nameOf);
  const lines = junction.stroke === 'dashed' ? [order, status, own] : [own, order, status];
  lines.push(forkUncertainLine(above, data, nameOf), unresolvedLine(junction, planned, nameOf));
  lines.push(mixedStudiesLine(planned, data));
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
 * Said after a parent's count when its children are not those the verification
 * counted (a taxon added, moved in or moved away since): the numbers are the
 * verification's.
 */
const COVERAGE_CHANGED_LINE = 'Conti non aggiornati: i figli del gruppo sono cambiati dopo la verifica su Open Tree';

/**
 * What the Inspector says of a parent's members (its coverage): how many of its
 * children in Open Tree's taxonomy the poster shows and some that it does not
 * ('Mancano' when the list is complete, 'Mancano, tra gli altri' when it is a
 * selection), or that it shows them all; then local children Open Tree places
 * elsewhere or does not know. Species lists hold synonyms and hybrids, so at
 * that level there are neither numbers nor examples, only whether the poster
 * shows one species or some; when nothing is counted because Open Tree files the
 * poster's children elsewhere, that leads, with no '0 of N'; and when Open Tree
 * lumps poster children into one of its groups (Aroideae and Zamioculcadoideae),
 * that leads too, with neither the count nor the missing groups, which are Open
 * Tree's and not the cards'. Children left out of a count, and the warning that
 * the count predates a local change (`changed`), only beside a count they
 * qualify. An anonymous clade is complete by construction, and an unknown count
 * says nothing (Ginkgo's 104 species are almost all fossils): neither has a line
 * of its own.
 */
export function coverageLines(
  parentId: string,
  parentName: string,
  nameOf: NameOf,
  data: VerdictData = BRANCH_SUPPORT,
  changed = false
): VerdictLine[] {
  const coverage = data.coverage[parentId];
  if (!coverage || coverage.reason === 'local_clade') return [];
  const lines: VerdictLine[] = [];
  const named = (ids: string[] | undefined) => listOf((ids ?? []).map(nameOf.the));
  const ofParent = of(articled(parentName, nameOf.isPlural(parentId)));
  const lumped = Object.entries(coverage.mergedChildIds ?? {});
  for (const [unit, ids] of lumped) lines.push([`Open Tree riunisce ${named(ids)} in un solo gruppo, ${unit}`]);
  // Whether a line gives a count, which a change since the verification makes stale.
  let counted = false;
  const { represented, total } = coverage;
  if (represented !== undefined && total !== undefined && !coverage.representedElsewhere) {
    const members = nameOf.membersOf(parentId);
    const memberRanks = members.map(posterRankOf);
    if (coverage.status === 'partial' && lumped.length) {
      const noun = rankNoun(coverage, memberRanks);
      lines.push([`Nel poster solo ${noun.feminine ? 'alcune' : 'alcuni'} ${noun.many} ${ofParent}`]);
    } else if (coverage.status === 'partial' && coverage.countsReliable === false) {
      // A poster species Open Tree does not know, or a hybrid left out of the count, is still one of the genus'.
      if (represented > 0 || coverage.unmatchedChildIds?.length || coverage.excludedChildIds?.length) {
        // One species, as the verification counted them: after a change, how many the poster shows is not its to say.
        const one = members.length === 1 && !changed;
        lines.push([`Nel poster ${one ? 'una sola specie' : 'solo alcune specie'} ${ofParent}`]);
      }
    } else if (coverage.status === 'partial') {
      counted = true;
      lines.push([`Nel poster ${represented} ${ofThe(total, rankNoun(coverage, memberRanks))} ${ofParent}`]);
      const examples = coverage.missingExamples ?? [];
      // Every missing unit is listed while they are few (see missingExamples), a selection otherwise.
      if (examples.length) {
        const more = total - represented > examples.length;
        lines.push([`Mancano${more ? ', tra gli altri' : ''}: ${listOf(examples)}`]);
      }
    } else if (coverage.status === 'complete') {
      counted = true;
      const noun = rankNoun(coverage, memberRanks);
      const breakdown = rankBreakdown(coverage, memberRanks);
      lines.push([
        total === 1
          ? `L’unic${noun.feminine ? 'a' : 'o'} ${noun.one} ${ofParent} è nel poster`
          : `${allOf(noun)} ${ofParent} sono nel poster${breakdown ? ` (${breakdown})` : ''}`
      ]);
    }
  }
  if (coverage.outsideChildIds?.length) {
    const where = coverage.outsideChildIds.map((id) => {
      const taxon = coverage.outsideIn?.[id];
      return `${nameOf.the(id)} ${taxon ? `in ${taxon}` : 'altrove'}`;
    });
    // Where it explains a count of nothing, it leads: with representedElsewhere there is no count before it.
    lines.push([`Open Tree colloca ${listOf(where)}`]);
  }
  // Left out of the count by Open Tree's flags or by the generator's own rules (a hybrid), so blamed on neither.
  if (counted && coverage.excludedChildIds?.length) {
    const excluded = coverage.excludedChildIds;
    lines.push([`${excluded.length === 1 ? 'Escluso' : 'Esclusi'} dal conteggio dei membri: ${named(excluded)}`]);
  }
  if (coverage.unmatchedChildIds?.length) {
    lines.push([`Senza un taxon proprio in Open Tree: ${named(coverage.unmatchedChildIds)}`]);
  }
  if (counted && changed) lines.push([COVERAGE_CHANGED_LINE]);
  return lines;
}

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
