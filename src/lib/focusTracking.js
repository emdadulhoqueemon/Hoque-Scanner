/** Smooth normalized document corners and require one second of stable frames. */
export function trackQuad(previous, next, now, { alpha = .35, tolerance = .025, stableMs = 1000 } = {}) {
  if (!next || next.length !== 4) return { corners: null, stableSince: null, ready: false };
  if (!previous?.corners) return { corners: next.map(p => ({ ...p })), stableSince: now, ready: false };
  const distance = Math.max(...next.map((p, i) => Math.hypot(p.x - previous.corners[i].x, p.y - previous.corners[i].y)));
  const stableSince = distance <= tolerance ? (previous.stableSince ?? now) : now;
  return { corners: next.map((p, i) => ({ x: previous.corners[i].x * (1-alpha) + p.x * alpha, y: previous.corners[i].y * (1-alpha) + p.y * alpha })), stableSince, ready: now - stableSince >= stableMs };
}
/** Object-fit cover transform from intrinsic video pixels to viewport pixels. */
export function coverGeometry(containerWidth, containerHeight, videoWidth, videoHeight) {
  if (!containerWidth || !containerHeight || !videoWidth || !videoHeight) return null;
  const scale = Math.max(containerWidth / videoWidth, containerHeight / videoHeight);
  return { scale, offsetX: (containerWidth - videoWidth * scale) / 2, offsetY: (containerHeight - videoHeight * scale) / 2 };
}

/** Map a viewport tap to normalized video coordinates, accounting for object-fit. */
export function videoPoint(x, y, rect, width, height, fit = 'contain') {
  if (!width || !height || !rect.width || !rect.height) return null;
  const scale = (fit === 'cover' ? Math.max : Math.min)(rect.width / width, rect.height / height);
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

/** Auto-capture gate: re-arm only after the captured page leaves or shifts. */
export function updateCaptureGate(state, corners, width, height) {
  const gate = state || { armed: true, previous: null, captured: null, stableFrames: 0, missed: 0 };
  const distance = (a, b) => Math.max(...a.map((p,i) => Math.hypot((p.x-b[i].x)*width, (p.y-b[i].y)*height))) / Math.hypot(width,height);
  if (!corners || corners.length !== 4) {
    const missed = gate.missed + 1;
    return { ...gate, missed, previous: null, stableFrames: 0, armed: gate.armed || missed >= 5, captured: missed >= 5 ? null : gate.captured };
  }
  const shifted = !gate.armed && gate.captured && distance(corners, gate.captured) > .1;
  const stable = gate.previous && distance(corners, gate.previous) < .015;
  return { ...gate, armed: gate.armed || Boolean(shifted), captured: shifted ? null : gate.captured, missed: 0, previous: corners.map(p=>({...p})), stableFrames: stable ? gate.stableFrames + 1 : 1 };
}
export function disarmCaptureGate(state, corners) {
  return { ...state, armed: false, captured: corners?.map(p=>({...p})) || null, missed: 0, stableFrames: 0 };
}
