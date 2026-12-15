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

/** Integrate a damped spring in normalized coordinates; dt is in seconds. */
export function springQuad(current, target, velocities, dt) {
  if (!target) return { corners: null, velocities: null };
  if (!current || !velocities) return { corners: target.map(p => ({ ...p })), velocities: target.map(() => ({ x: 0, y: 0 })) };
  const step = Math.min(Math.max(dt, 0), .032);
  const nextVelocity = [], corners = target.map((p, i) => {
    const v = {};
    const q = {};
    for (const axis of ['x', 'y']) {
      v[axis] = (velocities[i][axis] + (p[axis] - current[i][axis]) * 180 * step) * Math.exp(-23 * step);
      q[axis] = Math.max(0, Math.min(1, current[i][axis] + v[axis] * step));
    }
    nextVelocity.push(v);
    return q;
  });
  return { corners, velocities: nextVelocity };
}

/** Mean absolute luminance difference, for devices without motion sensors. */
export function opticalMotion(previous, current) {
  if (!previous || previous.length !== current.length || !current.length) return null;
  let sum = 0;
  for (let i = 0; i < current.length; i++) sum += Math.abs(current[i] - previous[i]);
  return sum / current.length;
}
