// ============================================================================
// Canvas-level processing pipeline
// ----------------------------------------------------------------------------
// Bridges DOM canvases and the pure pixel engine / worker pool:
//   - processPage(): perspective warp → filter + adjustments → data URL
//   - makeThumb():   small preview JPEG for lists
//   - boost resolution for crisp scans
// ============================================================================

import { makeCanvas, ctx2d, canvasToDataURL, dataURLToCanvas } from './image.js';
import { enhanceBufferDetailedAsync, warpBufferAsync } from './workerPool.js';
import { computeWarpSize, rotateBuffer } from './engine.js';
import { JPEG_QUALITY } from './constants.js';

/**
 * Build the processed page from a working (source-space) canvas.
 *
 * @param {object} opts
 * @param {HTMLCanvasElement} opts.sourceCanvas source-space pixels (already downscaled)
 * @param {Array<{x:number,y:number}>|null} opts.corners normalised SOURCE-space TL,TR,BR,BL
 * @param {number} [opts.rotation] clockwise rotation of the display (0/90/180/270)
 * @param {string} [opts.filter] 'magic' | 'bw' | 'gray' | 'original'
 * @param {{brightness:number,contrast:number,sharpness:number}} [opts.adjust]
 * @param {number|null} [opts.targetAspect] ID card aspect (w/h)
 * @param {boolean} [opts.ensureLandscape]
 * @param {number} [opts.maxEdge] max long edge of the warped page before filtering
 * @returns {Promise<{dataUrl: string, canvas: HTMLCanvasElement, width: number, height: number}>}
 */
export async function processPage({
  sourceCanvas,
  corners = null,
  rotation = 0,
  filter = 'magic',
  adjust = null,
  targetAspect = null,
  ensureLandscape = false,
  maxEdge = 2400,
  quality = JPEG_QUALITY,
}) {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  const ctx = ctx2d(sourceCanvas, { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, sw, sh);

  // 1) Perspective correction (+ rotation) in source space
  const warped = await warpBufferAsync({
    data: img.data,
    width: sw,
    height: sh,
    corners,
    rotation,
    targetAspect,
    ensureLandscape,
    maxEdge,
  });

  // 2) Scanner filter + manual adjustments
  const enhanced = await enhanceBufferDetailedAsync({
    data: warped.data,
    width: warped.width,
    height: warped.height,
    filter,
    adjust,
  });

  // 3) Back to a canvas → data URL
  const out = makeCanvas(enhanced.width, enhanced.height);
  const octx = ctx2d(out);
  const outImg = octx.createImageData(enhanced.width, enhanced.height);
  outImg.data.set(enhanced.data);
  octx.putImageData(outImg, 0, 0);
  const dataUrl = canvasToDataURL(out, 'image/jpeg', quality);
  return { dataUrl, canvas: out, width: enhanced.width, height: enhanced.height };
}

/**
 * Synchronous variant used for tiny previews (crop view live preview).
 * Returns a canvas rather than a data URL.
 */
export function flatWarpCanvas(sourceCanvas, { corners = null, rotation = 0, targetAspect = null, ensureLandscape = false, maxEdge = 1000 } = {}) {
  // Imported lazily to keep the hot path small
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  const info = computeWarpSize(sw, sh, corners, { targetAspect, ensureLandscape, rotation, maxEdge });
  return { width: info.width, height: info.height, rotation: info.rotation };
}

/** Create a small JPEG thumbnail data URL from a canvas or data URL. */
export async function makeThumb(source, maxW = 240, maxH = 320, quality = 0.72) {
  let canvas;
  if (typeof source === 'string') {
    canvas = await dataURLToCanvas(source);
  } else {
    canvas = source;
  }
  const scale = Math.min(maxW / canvas.width, maxH / canvas.height, 1);
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = Math.max(1, Math.round(canvas.height * scale));
  const t = makeCanvas(w, h);
  const tctx = ctx2d(t);
  tctx.imageSmoothingEnabled = true;
  tctx.imageSmoothingQuality = 'high';
  tctx.fillStyle = '#ffffff';
  tctx.fillRect(0, 0, w, h);
  tctx.drawImage(canvas, 0, 0, w, h);
  return canvasToDataURL(t, 'image/jpeg', quality);
}

/** Rotate a stored data-URL image by 90° (clockwise or counter-clockwise). */
export async function rotateDataUrl(dataUrl, clockwise = true) {
  const src = await dataURLToCanvas(dataUrl);
  const sw = src.width;
  const sh = src.height;
  const out = makeCanvas(sh, sw);
  const ctx = ctx2d(out);
  ctx.translate(sh / 2, sw / 2);
  ctx.rotate(((clockwise ? 90 : -90) * Math.PI) / 180);
  ctx.drawImage(src, -sw / 2, -sh / 2);
  return { dataUrl: canvasToDataURL(out, 'image/jpeg', JPEG_QUALITY), width: sh, height: sw };
}

/** Rotate an RGBA buffer (re-export for components that operate on raw pixels). */
export { rotateBuffer };
