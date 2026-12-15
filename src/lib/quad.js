// Quad geometry helpers for the 4-corner perspective cropper.
// Corners are normalised {x, y} in 0..1 and ordered [TL, TR, BR, BL].

/** Clamp a normalised point to the image bounds. */
export function clampPoint(p) {
  return {
    x: p.x < 0 ? 0 : p.x > 1 ? 1 : p.x,
    y: p.y < 0 ? 0 : p.y > 1 ? 1 : p.y,
  };
}

/**
 * Re-order any 4 points into clockwise [TL, TR, BR, BL] order.
 * Works for convex quads; for twisted input it picks the convex hull order.
 */
export function normalizeQuad(points) {
  if (!points || points.length !== 4) return points;
  const cx = (points[0].x + points[1].x + points[2].x + points[3].x) / 4;
  const cy = (points[0].y + points[1].y + points[2].y + points[3].y) / 4;
  // atan2 with screen coordinates (y down): ascending angle = clockwise ring
  const ring = points
    .map((p) => ({ x: p.x, y: p.y, a: Math.atan2(p.y - cy, p.x - cx) }))
    .sort((a, b) => a.a - b.a)
    .map(({ a, ...p }) => p);
  // rotate the ring so the top-left-most corner comes first
  let best = 0;
  let bestScore = Infinity;
  for (let i = 0; i < 4; i++) {
    const score = ring[i].x + ring[i].y;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return [...ring.slice(best), ...ring.slice(0, best)];
}

/** Is the quad self-intersecting (bow-tie)? */
export function isSelfIntersecting(q) {
  if (!q || q.length !== 4) return false;
  const [a, b, c, d] = q;
  return segmentsIntersect(a, b, c, d) || segmentsIntersect(b, c, d, a);
}

function orient(p, q, r) {
  return (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
}
function segmentsIntersect(p1, p2, p3, p4) {
  const o1 = orient(p1, p2, p3);
  const o2 = orient(p1, p2, p4);
  const o3 = orient(p3, p4, p1);
  const o4 = orient(p3, p4, p2);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/** Signed area (positive for clockwise ring in screen coordinates). */
export function quadArea(q) {
  let s = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i];
    const b = q[(i + 1) % q.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** Move all corners by (dx, dy), clamped so the quad stays inside the frame. */
export function translateQuad(q, dx, dy) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of q) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const cdx = Math.max(-minX, Math.min(1 - maxX, dx));
  const cdy = Math.max(-minY, Math.min(1 - maxY, dy));
  return q.map((p) => ({ x: p.x + cdx, y: p.y + cdy }));
}

/** Point-in-quad test (ray casting). */
export function pointInQuad(p, q) {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const xi = q[i].x;
    const yi = q[i].y;
    const xj = q[j].x;
    const yj = q[j].y;
    const intersect = yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Distance between two normalised points in "aspect-aware" space. */
export function pointDistance(a, b, aspect = 1) {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}
