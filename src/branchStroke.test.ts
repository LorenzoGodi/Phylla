import { describe, expect, it } from 'vitest';
import { BRANCH_DASH, branchDasharray, capCompensatedDash, isDashedBranch } from './branchStroke';

/**
 * The dash array a browser computes from branchDasharray, in world px, for a
 * stroke width `w` (--edge-w) at the zoom band `k` (--edge-k). The CSS maths
 * it uses (calc, max, round to 1) is rewritten as the JavaScript it means.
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
      .replace(/round\(([^,]+), 1\)/g, 'Math.round($1)');
    expect(script.replace(/Math\.(max|round)/g, '')).toMatch(/^[\d\s.+\-*/(),]*$/);
    return Number(new Function(`return ${script};`)());
  });
}

describe('tratto dei rami', () => {
  it('tratteggia solo i bracci delle relazioni incerte', () => {
    expect(isDashedBranch({ visualStroke: 'dashed' })).toBe(true);
    expect(isDashedBranch({ visualStroke: 'solid' })).toBe(false);
    // A trunk, or the branch to a lone child, leaves no junction.
    expect(isDashedBranch({})).toBe(false);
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
