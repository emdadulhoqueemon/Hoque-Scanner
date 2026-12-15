/** Smooth normalized document corners and require one second of stable frames. */
export function trackQuad(previous, next, now, { alpha = .35, tolerance = .025, stableMs = 1000 } = {}) {
  if (!next || next.length !== 4) return { corners: null, stableSince: null, ready: false };
  if (!previous?.corners) return { corners: next.map(p => ({ ...p })), stableSince: now, ready: false };
  const distance = Math.max(...next.map((p, i) => Math.hypot(p.x - previous.corners[i].x, p.y - previous.corners[i].y)));
  const stableSince = distance <= tolerance ? (previous.stableSince ?? now) : now;
  return { corners: next.map((p, i) => ({ x: previous.corners[i].x * (1-alpha) + p.x * alpha, y: previous.corners[i].y * (1-alpha) + p.y * alpha })), stableSince, ready: now - stableSince >= stableMs };
}
/** Map a point in an object-fit: contain viewport to normalized video coordinates. */
export function videoPoint(x, y, rect, width, height) {
  if (!width || !height || !rect.width || !rect.height) return null;
  const scale = Math.min(rect.width / width, rect.height / height);
  const left = rect.left + (rect.width - width * scale) / 2;
  const top = rect.top + (rect.height - height * scale) / 2;
  const px = (x-left)/(width*scale), py = (y-top)/(height*scale);
  return px >= 0 && px <= 1 && py >= 0 && py <= 1 ? { x: px, y: py } : null;
}
