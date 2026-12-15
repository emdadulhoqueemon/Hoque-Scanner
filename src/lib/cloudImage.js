// ============================================================================
// Cloud image compression
// ----------------------------------------------------------------------------
// Each processed page is re-encoded as a crisp, high-resolution WebP (JPEG
// where WebP encoding is unavailable) tuned to land at ~150–220 KB — sharp
// enough to zoom and to print, while staying far below Firestore's 1 MiB
// per-document limit. A full 8-page assignment is ≈ 1.4 MB of cloud data.
// ============================================================================

import { dataURLToCanvas, dataUrlBytes, makeCanvas, ctx2d } from './image.js';
import { CLOUD_IMAGE_LIMITS } from './cloudCodec.js';

let webpSupport = null;

/** Does this browser's canvas encoder actually produce WebP? */
export function supportsWebpEncoding() {
  if (webpSupport !== null) return webpSupport;
  try {
    const c = makeCanvas(2, 2);
    webpSupport = String(c.toDataURL('image/webp', 0.8)).startsWith('data:image/webp');
  } catch {
    webpSupport = false;
  }
  return webpSupport;
}

/** Flatten a canvas onto white and cap its long edge at `maxEdge`. */
function flattenToCanvas(srcCanvas, maxEdge) {
  const w0 = srcCanvas.width;
  const h0 = srcCanvas.height;
  const scale = Math.min(1, maxEdge / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const canvas = makeCanvas(w, h);
  const ctx = ctx2d(canvas);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, 0, 0, w, h);
  return canvas;
}

function rescale(canvas, factor) {
  const w = Math.max(1, Math.round(canvas.width * factor));
  const h = Math.max(1, Math.round(canvas.height * factor));
  const out = makeCanvas(w, h);
  const ctx = ctx2d(out);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, w, h);
  return out;
}

function encode(canvas, mime, quality) {
  const dataUrl = canvas.toDataURL(mime, quality);
  return { dataUrl, bytes: dataUrlBytes(dataUrl) };
}

/**
 * Highest quality in [minQ, maxQ] whose encoded size stays within `budget`.
 * Tries maxQ first (most pages already fit), then binary-searches downward.
 */
function bestQuality(canvas, mime, budget, minQ, maxQ, steps = 7) {
  const top = encode(canvas, mime, maxQ);
  if (top.bytes <= budget) return { ...top, quality: maxQ };
  let lo = minQ;
  let hi = maxQ;
  let best = null;
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    const enc = encode(canvas, mime, mid);
    if (enc.bytes <= budget) {
      best = { ...enc, quality: mid };
      lo = mid;
    } else {
      hi = mid;
    }
  }
  if (best) return best;
  const low = encode(canvas, mime, minQ);
  return { ...low, quality: minQ };
}

/**
 * Compress one processed page (data URL) for cloud sync.
 *
 * @param {string} dataUrl  JPEG/WebP/PNG data URL of the processed page
 * @param {object} [opts]   overrides for CLOUD_IMAGE_LIMITS (+ maxEdge)
 * @returns {Promise<{dataUrl:string, mime:string, bytes:number, quality:number, width:number, height:number}>}
 */
export async function compressPageImage(dataUrl, opts = {}) {
  const cfg = { ...CLOUD_IMAGE_LIMITS, maxEdge: 2339, ...opts };
  const { targetBytes, maxBytes, minQuality, maxQuality, maxEdge } = cfg;
  if (!dataUrl) throw new Error('Nothing to compress.');

  const src = await dataURLToCanvas(dataUrl);
  const mime = opts.mime || (supportsWebpEncoding() ? 'image/webp' : 'image/jpeg');
  let canvas = flattenToCanvas(src, maxEdge);
  let enc = bestQuality(canvas, mime, targetBytes, minQuality, maxQuality);

  // If even the lowest quality is over budget, step the resolution down.
  let guard = 0;
  while (enc.bytes > maxBytes && guard < 5 && Math.max(canvas.width, canvas.height) > 700) {
    canvas = rescale(canvas, 0.85);
    enc = bestQuality(canvas, mime, targetBytes, minQuality, maxQuality);
    guard++;
  }

  return {
    dataUrl: enc.dataUrl,
    mime,
    bytes: enc.bytes,
    quality: Math.round((enc.quality || 0) * 100) / 100,
    width: canvas.width,
    height: canvas.height,
  };
}
