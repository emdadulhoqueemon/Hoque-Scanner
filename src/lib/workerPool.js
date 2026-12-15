// ============================================================================
// Scanner Worker Pool
// ----------------------------------------------------------------------------
// Runs the pixel engine off the main thread so filtering / warping never
// freezes the UI. Falls back to synchronous main-thread execution when
// workers are unavailable (very old browsers, unit tests).
// ============================================================================

import { enhanceImage, warpPerspective, detectDocumentCorners } from './engine.js';

let workers = [];
let rr = 0;
let seq = 0;
const pending = new Map();
let workersBroken = false;

function poolSize() {
  const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
  return Math.max(1, Math.min(2, hw - 1 || 1));
}

function spawnWorker() {
  // Vite statically detects this pattern and bundles the worker for production.
  const w = new Worker(new URL('./scanner.worker.js', import.meta.url), { type: 'module' });
  w.onmessage = (e) => {
    const { id, ok, result, error } = e.data || {};
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (ok) entry.resolve(result);
    else entry.reject(new Error(error || 'Processing failed.'));
  };
  w.onerror = () => {
    // Worker failed to boot (e.g. strict CSP). Reject everything tied to it and
    // disable workers so callers fall back to main-thread processing.
    workersBroken = true;
    for (const [id, entry] of pending) {
      pending.delete(id);
      entry.reject(new Error('worker-unavailable'));
    }
    for (const wk of workers) {
      try {
        wk.terminate();
      } catch {
        /* ignore */
      }
    }
    workers = [];
  };
  return w;
}

function ensureWorkers() {
  if (workersBroken) return null;
  if (typeof Worker === 'undefined') return null;
  if (workers.length === 0) {
    try {
      const n = poolSize();
      for (let i = 0; i < n; i++) workers.push(spawnWorker());
    } catch {
      workersBroken = true;
      workers = [];
      return null;
    }
  }
  return workers;
}

function runInWorker(op, payload, transfer) {
  const pool = ensureWorkers();
  if (!pool) return null;
  const w = pool[rr++ % pool.length];
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      w.postMessage({ id, op, payload }, transfer || []);
    } catch (err) {
      pending.delete(id);
      reject(err);
    }
  });
}

/** Enhance an RGBA buffer off the main thread. Returns Promise<Uint8ClampedArray>. */
export async function enhanceBufferAsync({ data, width, height, filter, adjust }) {
  // Copy so the caller's buffer stays reusable (re-filtering, loupe, etc.)
  // and can be transferred to the worker without detaching the original.
  const copy = new Uint8ClampedArray(data);
  const job = runInWorker('enhance', { data: copy, width, height, filter, adjust }, [copy.buffer]);
  if (job) {
    try {
      const res = await job;
      if (res && res.data) return res.data;
    } catch (err) {
      if (err?.message !== 'worker-unavailable' && workersBroken === false) throw err;
    }
  }
  return enhanceImage({ data, width, height, filter, adjust });
}

/** Perspective-warp an RGBA buffer off the main thread. Returns Promise<{data,width,height}>. */
export async function warpBufferAsync(payload) {
  const copy = new Uint8ClampedArray(payload.data);
  const job = runInWorker('warp', { ...payload, data: copy }, [copy.buffer]);
  if (job) {
    try {
      const res = await job;
      if (res && res.data) return res;
    } catch (err) {
      if (err?.message !== 'worker-unavailable' && workersBroken === false) throw err;
    }
  }
  return warpPerspective(payload);
}

/** Detect a page without blocking camera controls. */
export async function detectCornersAsync({ data, width, height, options }) {
  const copy = new Uint8ClampedArray(data);
  const job = runInWorker('detect', { data: copy, width, height, options }, [copy.buffer]);
  if (job) {
    try { return (await job).corners; }
    catch (err) { if (err?.message !== 'worker-unavailable' && !workersBroken) throw err; }
  }
  return detectDocumentCorners(data, width, height, options);
}

/** Warm up the worker pool so the first filter click is instant. */
export function warmWorkers() {
  ensureWorkers();
}

/** Terminate workers (tests / HMR cleanup). */
export function terminateWorkers() {
  for (const w of workers) {
    try {
      w.terminate();
    } catch {
      /* ignore */
    }
  }
  workers = [];
  for (const [, entry] of pending) entry.reject(new Error('worker-terminated'));
  pending.clear();
}
