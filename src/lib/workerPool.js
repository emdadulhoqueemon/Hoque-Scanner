// ============================================================================
// Scanner Worker Pool
// ----------------------------------------------------------------------------
// Runs the pixel engine off the main thread so filtering / warping never
// freezes the UI. Falls back to synchronous main-thread execution when
// workers are unavailable (very old browsers, unit tests).
// ============================================================================

import { enhanceImage, warpPerspective, detectDocumentCorners, applyAdjustments, computeWarpSize, rotateBuffer, trimQuad } from './engine.js';

let cvWorker = null, cvReady = false, cvPromise = null, cvSequence = 0;
const cvPending = new Map();
// Retry on reconnection after an offline first load, without retrying every frame.
if (typeof window !== 'undefined') window.addEventListener('online', () => {
  if (!cvReady && cvPromise) { cvWorker?.terminate(); cvWorker = null; cvPromise = null; }
});
/** Start OpenCV in a separate classic worker. Callers never need to await it. */
export function ensureOpenCvReady() {
  if (cvPromise) return cvPromise;
  if (typeof Worker === 'undefined') return Promise.resolve(false);
  cvPromise = new Promise(resolve => {
    let settled = false;
    const finish = value => { if (settled) return; settled = true; clearTimeout(timeout); cvReady = value; resolve(value); };
    const timeout = setTimeout(() => { cvWorker?.terminate(); cvWorker = null; finish(false); }, 30000);
    try {
      cvWorker = new Worker(`${import.meta.env.BASE_URL}cv/worker.js`);
      cvWorker.onmessage = e => {
        const msg = e.data || {};
        if (msg.type === 'ready') { finish(true); return; }
        if (msg.type === 'unavailable') { finish(false); return; }
        const job = cvPending.get(msg.id); if (!job) return;
        cvPending.delete(msg.id); clearTimeout(job.timeout);
        if (msg.ok) job.resolve(msg.result); else job.reject(new Error(msg.error || 'OpenCV operation failed'));
      };
      cvWorker.onerror = () => {
        finish(false); cvReady = false; cvWorker?.terminate(); cvWorker = null;
        for (const job of cvPending.values()) { clearTimeout(job.timeout); job.reject(new Error('OpenCV worker unavailable')); }
        cvPending.clear();
      };
    } catch { finish(false); }
  });
  return cvPromise;
}
function cvJob(op, payload) {
  ensureOpenCvReady();
  if (!cvReady || !cvWorker) return null;
  const id = ++cvSequence, data = new Uint8ClampedArray(payload.data);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cvPending.delete(id); reject(new Error('OpenCV operation timed out')); }, 30000);
    cvPending.set(id, {resolve, reject, timeout});
    try { cvWorker.postMessage({id, op, payload: {...payload, data}}, [data.buffer]); }
    catch (err) {clearTimeout(timeout); cvPending.delete(id); reject(err);}
  });
}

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
  if (filter === 'magic' || filter === 'bw') {
    try {
      const job = cvJob('enhance', {data, width, height, filter, upscale:false});
      if (job) {
        const result = await job;
        if (adjust) applyAdjustments(result.data, width, height, adjust);
        return result.data;
      }
    } catch { /* Fall back to the original filter. */ }
  }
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

/** Full-resolution rendering may retain OpenCV's upscaled dimensions. */
export async function enhanceBufferDetailedAsync({ data, width, height, filter, adjust }) {
  if (filter === 'magic' || filter === 'bw') {
    try {
      const job = cvJob('enhance', {data, width, height, filter, upscale:true});
      if (job) {
        const result = await job;
        if (adjust) applyAdjustments(result.data, result.width, result.height, adjust);
        return result;
      }
    } catch { /* Keep rendering available offline or after CV errors. */ }
  }
  return {data: await enhanceBufferAsync({data,width,height,filter,adjust}), width, height};
}

/** Perspective-warp an RGBA buffer off the main thread. Returns Promise<{data,width,height}>. */
export async function warpBufferAsync(payload) {
  try {
    const quad = payload.trim ? trimQuad(payload.corners) : payload.corners;
    const info = computeWarpSize(payload.width, payload.height, quad, {...payload, smartEdges: payload.trim});
    const swap = info.rotation === 90 || info.rotation === 270;
    const job = cvJob('warp', {...payload, corners:quad, outWidth:swap ? info.height : info.width, outHeight:swap ? info.width : info.height});
    if (job) return rotateBuffer(await job, info.rotation);
  } catch { /* Preserve the JS warp if OpenCV is unavailable. */ }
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
  try {
    const job = cvJob('detect', {data, width, height});
    if (job) {
      const result = await job;
      if (result.corners) return options?.detailed ? {kind:'page', corners:result.corners} : result.corners;
    }
  } catch { /* Use the JS detector if OpenCV is unavailable. */ }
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
