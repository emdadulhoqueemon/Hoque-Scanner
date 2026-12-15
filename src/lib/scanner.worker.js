// Web Worker entry point: runs the pixel engine off the main thread.
import { enhanceImage, warpPerspective, detectDocumentCorners } from './engine.js';

self.onmessage = (e) => {
  const { id, op, payload } = e.data || {};
  try {
    let result;
    if (op === 'enhance') {
      const { data, width, height, filter, adjust } = payload;
      const out = enhanceImage({ data, width, height, filter, adjust });
      result = { data: out };
    } else if (op === 'detect') {
      result = { corners: detectDocumentCorners(payload.data, payload.width, payload.height, payload.options) };
    } else if (op === 'warp') {
      result = warpPerspective(payload);
    } else {
      throw new Error(`Unknown worker op: ${op}`);
    }
    self.postMessage({ id, ok: true, result }, result.data ? [result.data.buffer] : []);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
};
