export type Point = [number, number];

/** World box of a laid-out node: a card's outer border box, or a junction's 1 px point. */
export interface AnchorBox {
  x: number;
  y: number;
  width: number;
  height: number;
  junction: boolean;
}

/** World endpoints of a cladogram edge. */
export interface EdgeAnchors {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
}

/**
 * Where an edge leaves its parent and reaches its child. A trunk starts on the
 * parent card's right border and an arm ends on the child card's left border (the
 * rank stripe). A junction is a single point, its lane point: the edge into it ends
 * where its arms start, computed by the same expression, so a fork meets exactly.
 */
export function cladogramAnchors(parent: AnchorBox, child: AnchorBox): EdgeAnchors {
  return {
    sx: parent.x + parent.width,
    sy: parent.y + parent.height / 2,
    tx: child.junction ? child.x + child.width : child.x,
    ty: child.y + child.height / 2
  };
}

/**
 * The corners of `points` rounded by up to `radius` (never more than half a
 * segment): for each inner point, where its curve starts and ends, or null where
 * the corner stays sharp.
 */
function roundedCorners(points: Point[], radius: number): Array<{ corner: Point; start: Point; end: Point } | null> {
  const corners: Array<{ corner: Point; start: Point; end: Point } | null> = [];
  for (let index = 1; index < points.length - 1; index += 1) {
    const [px, py] = points[index - 1];
    const [cx, cy] = points[index];
    const [nx, ny] = points[index + 1];
    const inLength = Math.hypot(cx - px, cy - py);
    const outLength = Math.hypot(nx - cx, ny - cy);
    const r = Math.min(radius, inLength / 2, outLength / 2);
    corners.push(
      r < 0.5
        ? null
        : {
            corner: [cx, cy],
            start: [cx - ((cx - px) / inLength) * r, cy - ((cy - py) / inLength) * r],
            end: [cx + ((nx - cx) / outLength) * r, cy + ((ny - cy) / outLength) * r]
          }
    );
  }
  return corners;
}

/** SVG path through `points` with each corner rounded by up to `radius` (never more than half a segment). */
export function roundedPath(points: Point[], radius: number): string {
  const [first, ...rest] = points;
  let path = `M ${first[0]} ${first[1]}`;
  roundedCorners(points, radius).forEach((rounded, index) => {
    const [cx, cy] = points[index + 1];
    path += rounded
      ? ` L ${rounded.start[0]} ${rounded.start[1]} Q ${cx} ${cy} ${rounded.end[0]} ${rounded.end[1]}`
      : ` L ${cx} ${cy}`;
  });
  const last = rest[rest.length - 1] ?? first;
  return `${path} L ${last[0]} ${last[1]}`;
}

/** Arc length of the quadratic Bézier from `start` to `end` around `control`, in closed form. */
function quadraticLength(start: Point, control: Point, end: Point): number {
  const ax = start[0] - 2 * control[0] + end[0];
  const ay = start[1] - 2 * control[1] + end[1];
  const bx = 2 * (control[0] - start[0]);
  const by = 2 * (control[1] - start[1]);
  // |B'(t)|² = a t² + b t + c
  const a = 4 * (ax * ax + ay * ay);
  const b = 4 * (ax * bx + ay * by);
  const c = bx * bx + by * by;
  if (a < 1e-9) return Math.hypot(end[0] - start[0], end[1] - start[1]);
  const rootA = Math.sqrt(a);
  const primitive = (t: number) => {
    const q = Math.sqrt(a * t * t + b * t + c);
    return (
      ((2 * a * t + b) * q) / (4 * a) +
      ((4 * a * c - b * b) / (8 * a * rootA)) * Math.log(2 * rootA * q + 2 * a * t + b)
    );
  };
  return primitive(1) - primitive(0);
}

/** Length of the path `roundedPath(points, radius)` draws. */
export function roundedPathLength(points: Point[], radius: number): number {
  let length = 0;
  let from = points[0];
  roundedCorners(points, radius).forEach((rounded, index) => {
    const corner = points[index + 1];
    if (!rounded) {
      length += Math.hypot(corner[0] - from[0], corner[1] - from[1]);
      from = corner;
      return;
    }
    length += Math.hypot(rounded.start[0] - from[0], rounded.start[1] - from[1]);
    length += quadraticLength(rounded.start, rounded.corner, rounded.end);
    from = rounded.end;
  });
  const last = points[points.length - 1];
  return length + Math.hypot(last[0] - from[0], last[1] - from[1]);
}

/** The corners an orthogonal cladogram connector turns (see cladogramEdgePath), before they are rounded. */
export function cladogramEdgePoints(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  fromJunction: boolean
): Point[] {
  if (fromJunction) {
    return [
      [sourceX, sourceY],
      [sourceX, targetY],
      [targetX, targetY]
    ];
  }
  if (Math.abs(sourceY - targetY) < 0.5) {
    return [
      [sourceX, sourceY],
      [targetX, targetY]
    ];
  }
  const middleX = (sourceX + targetX) / 2;
  return [
    [sourceX, sourceY],
    [middleX, sourceY],
    [middleX, targetY],
    [targetX, targetY]
  ];
}

/** Corner radius of a cladogram connector. */
const EDGE_RADIUS = 10;

/**
 * Orthogonal cladogram connector. From a junction the line drops vertically
 * then runs across; between cards it steps down halfway along.
 */
export function cladogramEdgePath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  fromJunction: boolean,
  radius = EDGE_RADIUS
): string {
  const points = cladogramEdgePoints(sourceX, sourceY, targetX, targetY, fromJunction);
  if (points.length === 2) return `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`;
  return roundedPath(points, radius);
}

/** Length of the connector cladogramEdgePath draws, in world px (what its dashes are fitted to). */
export function cladogramEdgeLength(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  fromJunction: boolean,
  radius = EDGE_RADIUS
): number {
  return roundedPathLength(cladogramEdgePoints(sourceX, sourceY, targetX, targetY, fromJunction), radius);
}
