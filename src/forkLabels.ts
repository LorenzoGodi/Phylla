import { forkJunctions, type ForkDescription } from './cladogram';

/**
 * Legend key of a dashed arm: the junction it leaves is an uncertain grouping,
 * by the generator's rule (strokeOf in branchSupport.ts).
 */
export const DASHED_BRANCH_LEGEND = 'Relazione incerta: gli studi non concordano o Open Tree non la conferma';
/**
 * Legend key of a branch the user moved with a proposal (the amber arm), in the
 * words of the Inspector's badge for it: every proposal cites a source.
 */
export const OVERRIDE_BRANCH_LEGEND = 'Collocazione locale · override con fonte';

// No-break spaces keep a count with its noun.
const plural = (count: number, one: string, many: string) => `${count}\u00a0${count === 1 ? one : many}`;

/**
 * One line per fact about the fork below a parent, composed rather than chosen:
 * whether its order was verified on Open Tree, how many of its groupings Open
 * Tree supports and how many are uncertain (the dashed junctions), whether some
 * arms leave one bar in no known order, and how many children the view hides.
 * The root of a named parent is the parent itself: a given grouping, which says
 * nothing unless Open Tree nests one of its children in another.
 */
export function forkStatusLines(fork: Pick<ForkDescription, 'root' | 'hiddenChildCount'>): string[] {
  const lines: string[] = [];
  if (fork.root.status === 'unverified') {
    lines.push('Ordine non verificato: il gruppo è cambiato dopo la verifica su Open Tree');
  } else {
    const junctions = forkJunctions(fork.root);
    const claims = junctions.filter((junction) => junction.status !== 'given' || junction.stroke === 'dashed');
    const uncertain = claims.filter((junction) => junction.stroke === 'dashed').length;
    const supported = claims.length - uncertain;
    if (supported) {
      lines.push(`${plural(supported, 'raggruppamento sostenuto', 'raggruppamenti sostenuti')} da Open Tree`);
    }
    if (uncertain) lines.push(plural(uncertain, 'raggruppamento incerto', 'raggruppamenti incerti'));
    if (junctions.some((junction) => junction.shape === 'rake')) lines.push('Ordine di divergenza non noto');
  }
  if (fork.hiddenChildCount > 0) {
    lines.push(`${plural(fork.hiddenChildCount, 'figlio nascosto', 'figli nascosti')} dalla vista`);
  }
  return lines;
}

/**
 * What a collapsed branch hides, as the Inspector says it: the taxa the canvas
 * counts beside its wedge (collapsedTaxaCount in domain.ts). Nothing below it is
 * drawn, so there is no fork to describe.
 */
export function collapsedBranchLine(hiddenCount: number): string {
  return `Ramo compresso · ${plural(hiddenCount, 'taxon nascosto', 'taxa nascosti')}`;
}
