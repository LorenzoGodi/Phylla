import type { ForkDescription } from './cladogram';

/**
 * Legend key of a dashed bracket. It states the whole rule of the README: a
 * named fork stays dashed until a source certifies its child set, so dashes do
 * not always mean that children are missing.
 */
export const PARTIAL_BRANCH_LEGEND = 'Ramo parziale · sono mostrati solo alcuni figli o la copertura non è dimostrata';
/**
 * Legend key of a branch the user moved with a proposal (the amber arm), in the
 * words of the Inspector's badge for it: every proposal cites a source.
 */
export const OVERRIDE_BRANCH_LEGEND = 'Collocazione locale · override con fonte';

/**
 * What a fork, or one arm of it, says about the children below it. An arm's own
 * data carries no hidden-child count, so its partial line gives no reason.
 */
export type ForkStatus = Partial<Pick<ForkDescription, 'completeness' | 'resolution' | 'source' | 'hiddenChildCount'>>;

// No-break spaces keep a count with its noun and a release with its number.
const plural = (count: number, one: string, many: string) => `${count}\u00a0${count === 1 ? one : many}`;

/**
 * One line per fact, composed rather than chosen: a fork can be partial and
 * unresolved, or partial and resolved by OpenTree, and each fact is stated.
 */
export function forkStatusLines(status: ForkStatus): string[] {
  const lines: string[] = [];
  if (status.completeness === 'partial') {
    const hidden = status.hiddenChildCount;
    lines.push(
      hidden == null
        ? 'Ramo parziale'
        : hidden > 0
          ? `Ramo parziale · ${plural(hidden, 'figlio nascosto', 'figli nascosti')} dalla vista`
          : 'Ramo parziale · copertura dei figli non dimostrata'
    );
  } else if (status.completeness === 'complete') {
    lines.push('Ramo completo');
  }
  // The fact alone, whatever shape the canvas gives the polytomy.
  if (status.resolution === 'unresolved') lines.push('Politomia irrisolta');
  if (status.resolution === 'source_backed' && status.source) {
    const release = status.source.datasetVersion.replace(/^opentree/, 'synth\u00a0');
    lines.push(`Risoluzione OpenTree ${release} · ${plural(status.source.supportingStudies, 'studio', 'studi')}`);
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
