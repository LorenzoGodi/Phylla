import { describe, expect, it } from 'vitest';
import {
  anchorWorldPoint,
  boundsOf,
  easeInOutCubic,
  EDGE_SCALE_BAND,
  EDGE_SCALE_FLOOR_ZOOM,
  edgeScaleFor,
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

  describe('peso dei rami', () => {
    // On-screen width of a stroke designed `width` px wide, at `zoom`.
    const onScreen = (zoom: number, width = 1) => width * edgeScaleFor(zoom) * zoom;

    it('cambia solo al passaggio da una fascia di zoom all’altra', () => {
      expect(edgeScaleFor(1)).toBe(1);
      // A band spans one zoom step, centred on a power of the step.
      for (const zoom of [0.86, 0.95, 1.1, 1.18]) expect(edgeScaleFor(zoom)).toBe(1);
      expect(edgeScaleFor(0.84)).toBeCloseTo(EDGE_SCALE_BAND);
      expect(edgeScaleFor(0.1069)).toBe(edgeScaleFor(0.0935));
      expect(edgeScaleFor(0.1069)).not.toBe(edgeScaleFor(0.1315));
      // Each press of a zoom button crosses exactly one band.
      const scales = [0, 1, 2, 3, 4, 5, 6, 7].map((steps) => edgeScaleFor(EDGE_SCALE_BAND ** -steps));
      expect(new Set(scales).size).toBe(scales.length);
    });

    it('tiene il tratto al suo peso da lontano, entro la tolleranza di una fascia', () => {
      for (let zoom = EDGE_SCALE_FLOOR_ZOOM; zoom <= 1; zoom *= 1.03) {
        expect(onScreen(zoom)).toBeGreaterThanOrEqual(1 / Math.sqrt(EDGE_SCALE_BAND) - 1e-9);
        expect(onScreen(zoom)).toBeLessThanOrEqual(Math.sqrt(EDGE_SCALE_BAND) + 1e-9);
      }
      // The landing views at 1280, 1440 and 1920 px wide draw a 1 px far stroke about 1 px wide.
      for (const fit of [0.0935, 0.1069, 0.1315]) expect(onScreen(fit)).toBeCloseTo(1, 0);
    });

    it('smette di allargare i rami nel mondo quando la vista è molto lontana', () => {
      // The detailed overview and the minimum zoom: a 1 px stroke stays at most
      // 12 world px wide, 0.4 × the 30 world px between the closest lanes.
      for (const zoom of [0.07, 0.035, 0.025]) {
        expect(edgeScaleFor(zoom)).toBeCloseTo(12);
        expect(onScreen(zoom)).toBeLessThan(1);
      }
    });

    it('fa crescere il tratto come la radice dello zoom da vicino', () => {
      expect(edgeScaleFor(EDGE_SCALE_BAND ** 2)).toBeCloseTo(1 / EDGE_SCALE_BAND);
      // The focus zoom: 1.5 px on screen at zoom 1 grows to about 1.5·√1.35.
      expect(onScreen(1.35, 1.5)).toBeCloseTo(1.5 * Math.sqrt(1.35), 1);
      // The maximum zoom: about 2.3 px, well short of the 3.6 px of a world-scaled stroke.
      expect(onScreen(2.4, 1.5) / (1.5 * Math.sqrt(2.4))).toBeGreaterThan(0.9);
      expect(onScreen(2.4, 1.5) / (1.5 * Math.sqrt(2.4))).toBeLessThan(1.1);
      // From band to band the weight never shrinks as the view comes closer.
      const centres = [-6, -4, -2, 0, 1, 2, 3].map((band) => onScreen(EDGE_SCALE_BAND ** band));
      for (let index = 1; index < centres.length; index += 1) {
        expect(centres[index]).toBeGreaterThanOrEqual(centres[index - 1] - 1e-9);
      }
    });
  });

  it('usa una curva di easing simmetrica', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
    expect(easeInOutCubic(1)).toBe(1);
  });
});
