// ============================================================================
// Coordinate helpers: display-space <-> source-space corners
// ----------------------------------------------------------------------------
// The crop view shows the source image rotated clockwise by `rotation` degrees.
// Corners are stored in SOURCE space in [TL, TR, BR, BL] order.
// In display space the corners are the rotated points, re-indexed so index 0 is
// the visual top-left. These helpers convert both ways losslessly.
// ============================================================================

import { rotatePointClockwise } from './engine.js';

function normDeg(rotation) {
  return (((Math.round(rotation / 90) * 90) % 360) + 360) % 360;
}

/** Source-space corners → display-space corners (rotated + re-indexed). */
export function sourceToDisplayCorners(corners, rotation) {
  const deg = normDeg(rotation);
  const mapped = corners.map((c) => rotatePointClockwise(c, deg));
  if (deg === 0) return mapped;
  const shift = deg / 90;
  return mapped.map((_, i) => mapped[(i + 4 - shift) % 4]);
}

/** Display-space corners → source-space corners (inverse mapping). */
export function displayToSourceCorners(displayCorners, rotation) {
  const deg = normDeg(rotation);
  if (deg === 0) return displayCorners.map((c) => ({ x: c.x, y: c.y }));
  const shift = deg / 90;
  const out = new Array(4);
  for (let k = 0; k < 4; k++) {
    const j = (k + shift) % 4;
    out[k] = rotatePointClockwise(displayCorners[j], (360 - deg) % 360);
  }
  return out;
}

/** Display-space corner → source-space point (no re-indexing). */
export function displayPointToSource(p, rotation) {
  return rotatePointClockwise(p, (360 - normDeg(rotation)) % 360);
}

/** Source-space point → display-space point. */
export function sourcePointToDisplay(p, rotation) {
  return rotatePointClockwise(p, normDeg(rotation));
}

/** Display dimensions (w, h) for a source of (srcW, srcH) at `rotation`. */
export function displaySize(srcW, srcH, rotation) {
  const deg = normDeg(rotation);
  return deg === 90 || deg === 270 ? { width: srcH, height: srcW } : { width: srcW, height: srcH };
}

/** Polygon points "x,y x,y ..." for an SVG polyline. */
export function cornersToPoints(corners, w, h) {
  return corners.map((c) => `${(c.x * w).toFixed(2)},${(c.y * h).toFixed(2)}`).join(' ');
}
