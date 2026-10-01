import type { VisualPlacement } from './cladogram';

/**
 * Whether a branch is drawn dashed: the one place that decides it. An arm is
 * dashed when the junction it leaves is an uncertain grouping (its stroke, see
 * classifyFork), and so is any branch into a taxon whose placement Open Tree
 * disputes (visualPlacementUncertain), a lone child's included. The canvas
 * dashes the arm, and the legend keys the dash, from this answer alone.
 */
export function isDashedBranch(placement: Pick<VisualPlacement, 'visualStroke' | 'visualPlacementUncertain'>): boolean {
  return placement.visualStroke === 'dashed' || Boolean(placement.visualPlacementUncertain);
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
 * The periods branchDasharray fits to a run `length` world px long at the stroke
 * factor `edgeScale`, and its world px per designed px.
 */
function dashFit(length: number, edgeScale: number): { count: number; unit: number } {
  const worldLength = Number(length.toFixed(3));
  const count = Math.max(1, Math.round(worldLength / (BRANCH_DASH_PERIOD * edgeScale)));
  return { count, unit: worldLength / (BRANCH_DASH_PERIOD * count) };
}

/**
 * Inline dash array of an inner arm of a rake that shares its bar with a longer
 * dashed arm, `barLength` world px long (see shareBarDashes in relayout.ts). Its
 * `bar` world px down the bar repeat that arm's dashes, so the two coincide there,
 * and wherever its T falls in them; its `run` across to the card holds a whole
 * number of periods of its own, so it leaves the T and ends at the card on half
 * a dash, as every arm does at its ends.
 *
 * Two rhythms do not fit one repeating pattern, so the list is spelled out
 * period by period, and ends in a gap longer than the arm. Its period counts are
 * those branchDasharray takes at the stroke factor `edgeScale` of the current zoom
 * band (--edge-k, see edgeScaleFor); the dashes still follow the width (--edge-w).
 */
export function sharedBarDasharray(barLength: number, bar: number, run: number, edgeScale: number): string {
  const px = (value: number) => `${Number(value.toFixed(6))}px`;
  const halfDash = (unit: number) => `(${BRANCH_DASH.on} - var(--edge-w)) * ${px(unit)} / 2`;
  const gap = (unit: number) => `(${BRANCH_DASH.off} + var(--edge-w)) * ${px(unit)}`;
  const periods = (unit: number, count: number) =>
    Array.from({ length: count }, () => [
      `calc(${halfDash(unit)})`,
      `calc(${gap(unit)})`,
      `calc(${halfDash(unit)})`,
      '0px'
    ]).flat();
  const barUnit = dashFit(barLength, edgeScale).unit;
  const whole = Math.floor(bar / (BRANCH_DASH_PERIOD * barUnit) + 1e-9);
  const rest = bar - whole * BRANCH_DASH_PERIOD * barUnit;
  // Where the T cuts a period short: as much of its half dash, gap and half dash as it reaches.
  const cut =
    rest > 1e-4
      ? [
          `min(${px(rest)}, ${halfDash(barUnit)})`,
          `clamp(0px, ${px(rest)} - ${halfDash(barUnit)}, ${gap(barUnit)})`,
          `max(0px, ${px(rest)} - ${halfDash(barUnit)} - ${gap(barUnit)})`,
          '0px'
        ]
      : [];
  const fit = dashFit(run, edgeScale);
  const across = periods(fit.unit, fit.count);
  across[across.length - 1] = px(bar + run);
  return [...periods(barUnit, whole), ...cut, ...across].join(' ');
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

/**
 * The mark of a fork whose children changed after the verification (an
 * unverified rake): a small open ring on its junction, so it is not read as a
 * rake whose order Open Tree does not know. In on-screen px at zoom 1, scaled
 * like the strokes (--edge-k): its radius and the width of its line.
 */
export const UNVERIFIED_RING = { radius: 2.6, width: 1.2 } as const;
