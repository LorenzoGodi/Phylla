type Point = [number, number];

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

/** SVG path through `points` with each corner rounded by up to `radius` (never more than half a segment). */
export function roundedPath(points: Point[], radius: number): string {
  const [first, ...rest] = points;
  let path = `M ${first[0]} ${first[1]}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const [px, py] = points[index - 1];
    const [cx, cy] = points[index];
    const [nx, ny] = points[index + 1];
    const inLength = Math.hypot(cx - px, cy - py);
    const outLength = Math.hypot(nx - cx, ny - cy);
    const r = Math.min(radius, inLength / 2, outLength / 2);
    if (r < 0.5) {
      path += ` L ${cx} ${cy}`;
      continue;
    }
    const startX = cx - ((cx - px) / inLength) * r;
    const startY = cy - ((cy - py) / inLength) * r;
    const endX = cx + ((nx - cx) / outLength) * r;
    const endY = cy + ((ny - cy) / outLength) * r;
    path += ` L ${startX} ${startY} Q ${cx} ${cy} ${endX} ${endY}`;
  }
  const last = rest[rest.length - 1] ?? first;
  return `${path} L ${last[0]} ${last[1]}`;
}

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
  radius = 10
): string {
  if (fromJunction) {
    return roundedPath(
      [
        [sourceX, sourceY],
        [sourceX, targetY],
        [targetX, targetY]
      ],
      radius
    );
  }
  if (Math.abs(sourceY - targetY) < 0.5) return `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`;
  const middleX = (sourceX + targetX) / 2;
  return roundedPath(
    [
      [sourceX, sourceY],
      [middleX, sourceY],
      [middleX, targetY],
      [targetX, targetY]
    ],
    radius
  );
}
