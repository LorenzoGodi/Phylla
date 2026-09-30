import { describe, expect, it } from 'vitest';
import {
  anchorWorldPoint,
  boundsOf,
  easeInOutCubic,
  fitBounds,
  positionsMoved,
  viewportPath,
  zoomAround
} from './viewport';

const geometry = {
  positions: { a: { x: 0, y: 0 }, b: { x: 400, y: 300 }, junction: { x: 200, y: 150 } },
  widths: { a: 148, b: 244 },
  cardWidth: 148,
  cardHeight: 36
};

describe('viewport', () => {
  it('misura il riquadro dei nodi indicati o di tutti', () => {
    expect(boundsOf(geometry)).toEqual({ x: 0, y: 0, width: 644, height: 336 });
    expect(boundsOf(geometry, ['a'])).toEqual({ x: 0, y: 0, width: 148, height: 36 });
    expect(boundsOf(geometry, ['missing'])).toBeNull();
  });

  it('riconosce un nuovo layout che non sposta nulla', () => {
    const { positions } = geometry;
    expect(positionsMoved(positions, { ...positions })).toBe(false);
    expect(positionsMoved(positions, { ...positions, b: { x: 400, y: 336 } })).toBe(true);
    expect(positionsMoved(positions, { ...positions, c: { x: 0, y: 400 } })).toBe(true);
    const withoutJunction = Object.fromEntries(Object.entries(positions).filter(([id]) => id !== 'junction'));
    expect(positionsMoved(positions, withoutJunction)).toBe(true);
    expect(positionsMoved(positions, { ...withoutJunction, other: { x: 200, y: 150 } })).toBe(true);
  });

  it('inquadra dentro un’area sfalsata e rifiuta un’area vuota', () => {
    const area = { x: 100, y: 0, width: 800, height: 600 };
    const viewport = fitBounds({ x: 0, y: 0, width: 400, height: 300 }, area, 0.1, 2, 0);
    expect(viewport?.zoom).toBeCloseTo(2);
    // Centre of the bounds (200, 150) lands on the centre of the area (500, 300).
    expect((viewport?.x ?? 0) + 200 * (viewport?.zoom ?? 0)).toBeCloseTo(500);
    expect((viewport?.y ?? 0) + 150 * (viewport?.zoom ?? 0)).toBeCloseTo(300);
    expect(fitBounds({ x: 0, y: 0, width: 10, height: 10 }, { x: 0, y: 0, width: 0, height: 0 }, 0.1, 2, 0)).toBeNull();
  });

  it('zooma tenendo fermo il punto di ancoraggio e rispetta i limiti', () => {
    const next = zoomAround({ x: 10, y: 20, zoom: 1 }, 2, 300, 200, 0.1, 4);
    const worldBefore = { x: (300 - 10) / 1, y: (200 - 20) / 1 };
    expect(next.zoom).toBe(2);
    expect(next.x + worldBefore.x * next.zoom).toBeCloseTo(300);
    expect(next.y + worldBefore.y * next.zoom).toBeCloseTo(200);
    expect(zoomAround({ x: 0, y: 0, zoom: 3 }, 2, 0, 0, 0.1, 4).zoom).toBe(4);
  });

  it('riporta un punto del mondo sulla stessa posizione a schermo', () => {
    const next = anchorWorldPoint({ x: 0, y: 0, zoom: 0.5 }, { x: 800, y: 200 }, 120, 90);
    expect(next.x + 800 * 0.5).toBeCloseTo(120);
    expect(next.y + 200 * 0.5).toBeCloseTo(90);
  });

  it('interpola dagli estremi senza scatti', () => {
    const from = { x: 0, y: 0, zoom: 0.1 };
    const to = { x: -900, y: -300, zoom: 1.35 };
    for (const mode of ['smooth', 'linear'] as const) {
      const at = viewportPath(from, to, 1200, 800, mode);
      expect(at(0).zoom).toBeCloseTo(from.zoom);
      expect(at(0).x).toBeCloseTo(from.x);
      expect(at(1)).toEqual(to);
      const middle = at(0.5);
      expect(Number.isFinite(middle.x) && Number.isFinite(middle.zoom)).toBe(true);
    }
    // A pure pan at constant zoom stays level in linear mode.
    const slide = viewportPath({ x: 0, y: 0, zoom: 0.8 }, { x: 300, y: 0, zoom: 0.8 }, 1200, 800, 'linear');
    expect(slide(0.5).zoom).toBeCloseTo(0.8);
    expect(slide(0.5).x).toBeCloseTo(150);
  });

  it('usa una curva di easing simmetrica', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
    expect(easeInOutCubic(1)).toBe(1);
  });
});
