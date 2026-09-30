import { getViewportForBounds, type Viewport } from '@xyflow/react';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** World-space geometry of the laid-out cards, as returned by the layout worker. */
export interface NodeGeometry {
  positions: Record<string, { x: number; y: number }>;
  widths: Record<string, number>;
  cardWidth: number;
  cardHeight: number;
}

/** Bounding box of the given nodes, or of every positioned node when `ids` is omitted. */
export function boundsOf(geometry: NodeGeometry, ids?: Iterable<string>): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const id of ids ?? Object.keys(geometry.positions)) {
    const position = geometry.positions[id];
    if (!position) continue;
    minX = Math.min(minX, position.x);
    minY = Math.min(minY, position.y);
    maxX = Math.max(maxX, position.x + (geometry.widths[id] ?? geometry.cardWidth));
    maxY = Math.max(maxY, position.y + geometry.cardHeight);
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}

/** Whether a relayout moved anything: a node placed elsewhere, added or taken away. */
export function positionsMoved(before: NodeGeometry['positions'], after: NodeGeometry['positions']): boolean {
  const ids = Object.keys(before);
  if (ids.length !== Object.keys(after).length) return true;
  return ids.some((id) => after[id]?.x !== before[id].x || after[id]?.y !== before[id].y);
}

/** Viewport that fits `bounds` inside `area`, a sub-rectangle of the canvas in screen pixels. */
export function fitBounds(
  bounds: Rect,
  area: Rect,
  minZoom: number,
  maxZoom: number,
  padding: number
): Viewport | null {
  if (area.width <= 0 || area.height <= 0) return null;
  const viewport = getViewportForBounds(bounds, area.width, area.height, minZoom, maxZoom, padding);
  return { x: viewport.x + area.x, y: viewport.y + area.y, zoom: viewport.zoom };
}

/** Zooms by `factor` while keeping the screen point (anchorX, anchorY) still. */
export function zoomAround(
  viewport: Viewport,
  factor: number,
  anchorX: number,
  anchorY: number,
  minZoom: number,
  maxZoom: number
): Viewport {
  const zoom = Math.min(maxZoom, Math.max(minZoom, viewport.zoom * factor));
  const scale = zoom / viewport.zoom;
  return { zoom, x: anchorX - (anchorX - viewport.x) * scale, y: anchorY - (anchorY - viewport.y) * scale };
}

/** Moves the viewport so that `world` lands on the screen point (screenX, screenY), keeping the zoom. */
export function anchorWorldPoint(
  viewport: Viewport,
  world: { x: number; y: number },
  screenX: number,
  screenY: number
): Viewport {
  return { zoom: viewport.zoom, x: screenX - world.x * viewport.zoom, y: screenY - world.y * viewport.zoom };
}

/** Zoom ratio between two branch-weight bands: one step of the zoom buttons. */
export const EDGE_SCALE_BAND = 1.4;

/** Below this zoom card text is unreadable: cards render as rank-coloured tiles and fine marks step out. */
export const LOD_NEAR_ZOOM = 0.34;

/**
 * Farthest zoom whose branch weight is held on screen. Past it the branches thin
 * out with the canvas again: a 1 px far stroke is then at most 12 world px wide,
 * 0.4 × the 30 world px between the closest parallel lanes, so neighbouring lanes
 * never merge into bars (the detailed overview fits at about zoom 0.035).
 */
export const EDGE_SCALE_FLOOR_ZOOM = 1 / 12;

/**
 * Factor on the branches' stroke widths and dashes (world units, since the zoom
 * scales the whole viewport) that gives them a designed on-screen weight: the
 * same as at zoom 1 when zoomed out, and growing as √zoom when zoomed in, so they
 * stay in proportion with the cards. The zoom is snapped to bands one zoom step
 * wide, so the factor only changes when a band is crossed, a few times per
 * flight; within a band the weight drifts by up to ±18%.
 */
export function edgeScaleFor(zoom: number): number {
  const band = Math.round(Math.log(zoom) / Math.log(EDGE_SCALE_BAND));
  const bandZoom = Math.max(EDGE_SCALE_FLOOR_ZOOM, EDGE_SCALE_BAND ** band);
  return bandZoom <= 1 ? 1 / bandZoom : 1 / Math.sqrt(bandZoom);
}

/**
 * The largest stroke factor at which a lone child's coverage mark is drawn: from
 * the zoom band of about 0.6 up (the band round 1 / EDGE_SCALE_BAND, from zoom
 * 0.604). Further out the 139 lone-child marks would read as noise; a fork's
 * marks stay down to the far level of detail.
 */
export const LONE_COVERAGE_EDGE_SCALE = edgeScaleFor(1 / EDGE_SCALE_BAND);

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

type ZoomPath = (t: number) => { cx: number; cy: number; w: number };

/**
 * Smooth zoom-and-pan path between two views (van Wijk & Nuij, 2003): a view is
 * its centre plus its width in world units. Large jumps pull back to keep the
 * context visible; nearby moves stay almost level.
 */
function smoothZoomPath(
  from: { cx: number; cy: number; w: number },
  to: { cx: number; cy: number; w: number }
): ZoomPath {
  const rho = Math.SQRT2;
  const rho2 = 2;
  const rho4 = 4;
  const dx = to.cx - from.cx;
  const dy = to.cy - from.cy;
  const d2 = dx * dx + dy * dy;

  if (d2 < 1e-12) {
    const s = Math.log(to.w / from.w) / rho;
    return (t) => ({ cx: from.cx + t * dx, cy: from.cy + t * dy, w: from.w * Math.exp(rho * t * s) });
  }

  const d1 = Math.sqrt(d2);
  const b0 = (to.w * to.w - from.w * from.w + rho4 * d2) / (2 * from.w * rho2 * d1);
  const b1 = (to.w * to.w - from.w * from.w - rho4 * d2) / (2 * to.w * rho2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const s = (r1 - r0) / rho;
  return (t) => {
    const si = t * s;
    const coshR0 = Math.cosh(r0);
    const u = (from.w / (rho2 * d1)) * (coshR0 * Math.tanh(rho * si + r0) - Math.sinh(r0));
    return { cx: from.cx + u * dx, cy: from.cy + u * dy, w: (from.w * coshR0) / Math.cosh(rho * si + r0) };
  };
}

/**
 * Returns a function giving the viewport at progress t ∈ [0, 1] between `from`
 * and `to` on a canvas of the given size. `smooth` follows the van Wijk path;
 * `linear` keeps the zoom and slides straight (used when cards morph in place).
 */
export function viewportPath(
  from: Viewport,
  to: Viewport,
  width: number,
  height: number,
  mode: 'smooth' | 'linear' = 'smooth'
): (t: number) => Viewport {
  const toView = (viewport: Viewport) => ({
    cx: (width / 2 - viewport.x) / viewport.zoom,
    cy: (height / 2 - viewport.y) / viewport.zoom,
    w: width / viewport.zoom
  });
  const start = toView(from);
  const end = toView(to);
  const path: ZoomPath =
    mode === 'smooth'
      ? smoothZoomPath(start, end)
      : (t) => ({
          cx: start.cx + (end.cx - start.cx) * t,
          cy: start.cy + (end.cy - start.cy) * t,
          w: start.w * (end.w / start.w) ** t
        });
  return (t) => {
    if (t >= 1) return to;
    const { cx, cy, w } = path(t);
    const zoom = width / w;
    return { zoom, x: width / 2 - cx * zoom, y: height / 2 - cy * zoom };
  };
}
