import { describe, expect, it } from 'vitest';
import { BRANCH_DASH, branchDasharray, capCompensatedDash, isDashedBranch, sharedBarDasharray } from './branchStroke';

/**
 * The dash array a browser computes from branchDasharray or sharedBarDasharray,
 * in world px, for a stroke width `w` (--edge-w) at the zoom band `k` (--edge-k).
 * The CSS maths they use (calc, min, max, clamp, round to 1) is rewritten as the
 * JavaScript it means.
 */
function computedDash(value: string, w: number, k: number): number[] {
  const css = value.replaceAll('var(--edge-k, 1)', String(k)).replaceAll('var(--edge-w)', String(w));
  const entries: string[] = [];
  let depth = 0;
  let current = '';
  for (const character of css) {
    if (character === ' ' && depth === 0) {
      entries.push(current);
      current = '';
      continue;
    }
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    current += character;
  }
  entries.push(current);
  return entries.map((entry) => {
    const script = entry
      .replaceAll('px', '')
      .replaceAll('calc(', '(')
      .replaceAll('max(', 'Math.max(')
      .replaceAll('min(', 'Math.min(')
      .replace(/round\(([^,]+), 1\)/g, 'Math.round($1)');
    expect(script.replace(/Math\.(max|min|round)|clamp/g, '')).toMatch(/^[\d\s.+\-*/(),]*$/);
    const clamp = (low: number, value: number, high: number) => Math.min(Math.max(low, value), high);
    return Number(new Function('clamp', `return ${script};`)(clamp));
  });
}

describe('tratto dei rami', () => {
  it('tratteggia solo i bracci delle relazioni incerte', () => {
    expect(isDashedBranch({ visualStroke: 'dashed' })).toBe(true);
    expect(isDashedBranch({ visualStroke: 'solid' })).toBe(false);
    // A trunk, or the branch to a lone child, leaves no junction.
    expect(isDashedBranch({})).toBe(false);
    // The arm into a taxon whose placement Open Tree disputes, whatever its fork, a lone child's branch included.
    expect(isDashedBranch({ visualStroke: 'solid', visualPlacementUncertain: true })).toBe(true);
    expect(isDashedBranch({ visualPlacementUncertain: true })).toBe(true);
  });

  it('compensa le estremità arrotondate: ogni spessore mostra lo stesso ritmo', () => {
    expect(capCompensatedDash(1.5)).toEqual({ on: 3.5, off: 5.5 });
    for (const width of [1, 1.5, 1.8, 2.2, 2.6, 3]) {
      const { on, off } = capCompensatedDash(width);
      // A round cap adds half the width at each end of a dash.
      expect(on + width).toBeCloseTo(BRANCH_DASH.on, 9);
      expect(off - width).toBeCloseTo(BRANCH_DASH.off, 9);
    }
  });

  it('centra un trattino sulla biforcazione e chiude il ramo su un trattino', () => {
    for (const [length, w, k] of [
      [140.2, 1.5, 1],
      [417.9, 2.6, 1],
      [66.35, 1, 10.54],
      [35, 1, 12],
      [900, 2.2, 0.85]
    ]) {
      const [head, gap, tail, joint] = computedDash(branchDasharray(length), w, k);
      // Half a dash at each end of a period, joined across periods by an empty gap.
      expect(tail).toBeCloseTo(head, 9);
      expect(joint).toBe(0);
      expect(gap).toBeGreaterThan(0);
      // A whole number of periods fills the arm, so its end falls between two
      // half dashes: on ink, like its start.
      const periods = length / (head + gap + tail + joint);
      expect(periods).toBeCloseTo(Math.round(periods), 6);
      expect(Math.round(periods)).toBe(Math.max(1, Math.round(length / (9 * k))));
      // The dash keeps the designed rhythm, stretched by at most half a period.
      const unit = (head + tail + gap) / (BRANCH_DASH.on + BRANCH_DASH.off);
      expect((head + tail) / unit + w).toBeCloseTo(BRANCH_DASH.on, 9);
      expect(gap / unit - w).toBeCloseTo(BRANCH_DASH.off, 9);
      if (length >= 9 * k * 5) expect(Math.abs(unit / k - 1)).toBeLessThan(0.1);
    }
  });

  it('da un ramo più corto di un periodo traccia comunque due mezzi trattini', () => {
    const [head, gap, tail] = computedDash(branchDasharray(20), 1, 12);
    expect(head + gap + tail).toBeCloseTo(20, 9);
    expect(head).toBeGreaterThan(0);
  });
});

/** The stretches a dash array inks along a path `length` long, repeating as SVG does, with touching ones merged. */
function inkOf(dash: readonly number[], length: number): Array<[number, number]> {
  const ink: Array<[number, number]> = [];
  for (let at = 0, index = 0; at < length; index += 1) {
    const step = dash[index % dash.length];
    const end = Math.min(length, at + step);
    if (index % 2 === 0 && step > 0) {
      const last = ink.at(-1);
      if (last && at - last[1] < 1e-9) last[1] = end;
      else ink.push([at, end]);
    }
    at += step;
    if (index > 100000) throw new Error('dash array without length');
  }
  return ink;
}

/** The part of `ink` between `from` and `to`, shifted to start at 0; a thousandth of a px past either is float noise. */
const inkBetween = (ink: ReadonlyArray<[number, number]>, from: number, to: number) =>
  ink
    .filter(([start, end]) => end > from + 1e-3 && start < to - 1e-3)
    .map(([start, end]): [number, number] => [Math.max(start, from) - from, Math.min(end, to) - from]);

describe('trattini sulla barra condivisa di un rastrello', () => {
  it('ripete i trattini del braccio esterno fino alla T, poi chiude il suo tratto su un trattino', () => {
    // The outer arm's length, the inner arm's run down the bar and across, the width and the band:
    // T in a gap, in a first or a second half dash, on a period's end, a short run, a far band.
    for (const [outer, bar, run, w, k] of [
      [181.4, 52, 96.3, 1.5, 1],
      [181.4, 50.2, 96.3, 2.6, 1],
      [181.4, 56.4, 96.3, 1.5, 1],
      [180, 45, 60, 1.5, 1],
      [240.7, 118.25, 12, 1, 0.79],
      [612.3, 301.9, 140.8, 1, 4.2]
    ]) {
      const length = bar + run;
      const dash = computedDash(sharedBarDasharray(outer, bar, run, k), w, k);
      // Spelled out to the card, never restarting on the arm.
      expect(dash.reduce((sum, step) => sum + step, 0)).toBeGreaterThan(length);
      const ink = inkOf(dash, length);
      // Down the bar, the outer arm's ink exactly, up to the T.
      const outerInk = inkOf(computedDash(branchDasharray(outer), w, k), outer);
      const onBar = inkBetween(ink, 0, bar);
      const outerOnBar = inkBetween(outerInk, 0, bar);
      expect(onBar.length, `${outer} ${bar}`).toBe(outerOnBar.length);
      onBar.forEach(([start, end], index) => {
        expect(start).toBeCloseTo(outerOnBar[index][0], 4);
        expect(end).toBeCloseTo(outerOnBar[index][1], 4);
      });
      // Across, the run's own fitted dashes: from half a dash at the T to half a dash at the card.
      const across = inkBetween(ink, bar, length);
      const ownInk = inkOf(computedDash(branchDasharray(run), w, k), run);
      expect(across.length).toBe(ownInk.length);
      across.forEach(([start, end], index) => {
        expect(start).toBeCloseTo(ownInk[index][0], 4);
        expect(end).toBeCloseTo(ownInk[index][1], 4);
      });
      expect(across[0][0]).toBeCloseTo(0, 4);
      expect(ink.at(-1)![1]).toBeCloseTo(length, 4);
    }
  });
});
