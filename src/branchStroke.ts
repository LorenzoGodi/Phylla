import type { VisualPlacement } from './cladogram';

/**
 * Whether a branch is drawn dashed: the one place that decides it. An arm is
 * dashed when the junction it leaves is an uncertain grouping (its stroke, see
 * classifyFork). The canvas dashes the arm, and the legend keys the dash, from
 * this answer alone.
 */
export function isDashedBranch(placement: Pick<VisualPlacement, 'visualStroke'>): boolean {
  return placement.visualStroke === 'dashed';
}

/**
 * Visible dash and gap of a dashed branch, in on-screen px at zoom 1 (see
 * edgeScaleFor for other zooms), whatever its stroke width.
 */
export const BRANCH_DASH = { on: 5, off: 4 } as const;
const BRANCH_DASH_PERIOD = BRANCH_DASH.on + BRANCH_DASH.off;

/**
 * Dash and gap to draw for a stroke `width` px wide with round caps. A cap
 * reaches half a stroke past each end of a dash, so the dash is drawn one
 * width shorter and the gap one width longer: every width shows BRANCH_DASH.
 */
export function capCompensatedDash(width: number): { on: number; off: number } {
  return { on: BRANCH_DASH.on - width, off: BRANCH_DASH.off + width };
}

/**
 * Inline dash array of a dashed arm `length` world px long. It is the CSS form
 * of capCompensatedDash: the edge's state sets its width (--edge-w, unitless),
 * the zoom band sets --edge-k (see edgeScaleFor), and the pattern follows both.
 *
 * Every arm holds a whole number of periods, the nearest to its length at the
 * current band (at least one), stretched to fit exactly. Each period is a half
 * dash, a gap and a half dash, so an arm starts and ends on half a dash: at a
 * fork the half dashes of its arms join into one dash centred on the fork, and
 * at the card the pattern ends on ink rather than in a gap.
 */
export function branchDasharray(length: number): string {
  const worldLength = Number(length.toFixed(3));
  const periods = `max(1, round(${worldLength} / (${BRANCH_DASH_PERIOD} * var(--edge-k, 1)), 1))`;
  // World px per designed px: --edge-k, adjusted so the periods fill the arm.
  const unit = `${worldLength}px / (${BRANCH_DASH_PERIOD} * ${periods})`;
  const halfDash = `calc((${BRANCH_DASH.on} - var(--edge-w)) * ${unit} / 2)`;
  const gap = `calc((${BRANCH_DASH.off} + var(--edge-w)) * ${unit})`;
  return `${halfDash} ${gap} ${halfDash} 0`;
}

/**
 * The coverage mark (see coverageMarks in relayout.ts): a column of dots below
 * where a parent's branches leave, saying the group has more members than the
 * poster shows. In on-screen px at zoom 1, scaled like the strokes (--edge-k):
 * the dots' radius and pitch, the first dot's centre below the branch it hangs
 * from (clear of that branch's stroke and round cap), and, for a lone child's
 * branch, the dots' distance from the parent card.
 */
export const COVERAGE_DOTS = { radius: 1.1, pitch: 3.5, first: 3.6, gutter: 6 } as const;
