// ============================================================================
// Page renderer with caching
// ----------------------------------------------------------------------------
// A page recipe = { source, corners, rotation, filter, adjust }.
// Rendering = warp (expensive, depends on corners/rotation/size) followed by
// enhance (depends on filter/adjust). Both stages are cached so changing a
// filter or slider only re-runs the cheap enhance step.
// ============================================================================

import { enhanceBufferDetailedAsync, warpBufferAsync } from './workerPool.js';
import { enhanceImage } from './engine.js';
import { dataURLToCanvas, makeCanvas, ctx2d, canvasToDataURL } from './image.js';
import { ID_CARD, JPEG_QUALITY } from './constants.js';
import { isHydratedCloudPage } from './cloudCodec.js';

const sourceCache = new Map(); // dataUrl -> Promise<{canvas, imageData}>
const warpCache = new Map(); // key -> {data, width, height}
const WARP_CACHE_MAX = 4;

export function cornersKey(corners) {
  if (!corners || corners.length !== 4) return 'full';
  return corners.map((c) => `${c.x.toFixed(4)},${c.y.toFixed(4)}`).join(';');
}

export function adjustKey(adjust) {
  if (!adjust) return '0,0,0';
  return `${adjust.brightness || 0},${adjust.contrast || 0},${adjust.sharpness || 0}`;
}

/** Recipe signature used to know whether a stored output is still current. */
export function recipeKey(page, { idCard = false, maxEdge = 0 } = {}) {
  return [
    page.source ? page.source.length + ':' + page.source.slice(-48) : '',
    cornersKey(page.corners),
    page.autoDetected ? 'trim' : 'manual',
    page.rotation || 0,
    page.filter || 'magic',
    adjustKey(page.adjust),
    idCard ? 'id' : 'doc',
    maxEdge || 'x',
  ].join('|');
}

/** Load + cache the source canvas and its ImageData. */
export async function getSourceInfo(sourceUrl) {
  const cached = sourceCache.get(sourceUrl);
  if (cached) {
    // LRU refresh
    sourceCache.delete(sourceUrl);
    sourceCache.set(sourceUrl, cached);
    return cached;
  }
  const promise = (async () => {
    const canvas = await dataURLToCanvas(sourceUrl);
    const ctx = ctx2d(canvas, { willReadFrequently: true });
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { canvas, imageData };
  })();
  sourceCache.set(sourceUrl, promise);
  while (sourceCache.size > 6) {
    sourceCache.delete(sourceCache.keys().next().value);
  }
  try {
    return await promise;
  } catch (err) {
    sourceCache.delete(sourceUrl);
    throw err;
  }
}

/** Forget cached decoded sources (e.g. after deleting a document). */
export function clearRendererCaches() {
  sourceCache.clear();
  warpCache.clear();
}

/**
 * Warp a page recipe into a flat RGBA buffer (cached).
 * @returns {Promise<{data: Uint8ClampedArray, width: number, height: number, key: string}>}
 */
export async function getWarpedPage(page, { maxEdge = 1100, idCard = false } = {}) {
  const key = [
    page.source ? page.source.length + ':' + page.source.slice(-48) : '',
    cornersKey(page.corners),
    page.rotation || 0,
    maxEdge,
    idCard ? 'id' : 'doc',
    page.autoDetected ? 'trim' : 'manual',
  ].join('|');
  const hit = warpCache.get(key);
  if (hit) {
    warpCache.delete(key);
    warpCache.set(key, hit);
    return { ...hit, key };
  }
  const { imageData } = await getSourceInfo(page.source);
  const warped = await warpBufferAsync({
    data: imageData.data,
    width: imageData.width,
    height: imageData.height,
    corners: page.corners,
    trim: Boolean(page.autoDetected),
    rotation: page.rotation || 0,
    targetAspect: idCard ? ID_CARD.aspect : null,
    ensureLandscape: idCard,
    maxEdge,
  });
  const rec = { data: warped.data, width: warped.width, height: warped.height };
  warpCache.set(key, rec);
  while (warpCache.size > WARP_CACHE_MAX) {
    warpCache.delete(warpCache.keys().next().value);
  }
  return { ...rec, key };
}

/** Convert an RGBA buffer to a canvas. */
export function bufferToCanvas(data, width, height) {
  const canvas = makeCanvas(width, height);
  const ctx = ctx2d(canvas);
  const img = ctx.createImageData(width, height);
  img.data.set(data);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Render a page recipe to a JPEG data URL + canvas.
 * @returns {Promise<{dataUrl: string, canvas: HTMLCanvasElement, width: number, height: number, key: string}>}
 */
export async function renderPageRecipe(
  page,
  { maxEdge = 1100, idCard = false, quality = 0.86, filter = page.filter, adjust = page.adjust } = {},
) {
  // Cloud-originated pages (pulled from Firestore) have no original photo:
  // their `output` already IS the processed image. Until the user changes the
  // filter or fine-tune sliders, return it as-is instead of re-filtering.
  if (isHydratedCloudPage(page, filter, adjust)) {
    const canvas = await dataURLToCanvas(page.output);
    return {
      dataUrl: page.output,
      canvas,
      width: canvas.width,
      height: canvas.height,
      key: `cloud|${page.output.length}|${page.output.slice(-32)}|${filter}|${adjustKey(adjust)}|${maxEdge}`,
    };
  }
  const warped = await getWarpedPage(page, { maxEdge, idCard });
  const enhanced = await enhanceBufferDetailedAsync({
    data: warped.data,
    width: warped.width,
    height: warped.height,
    filter: filter || 'magic',
    adjust: adjust || null,
  });
  const canvas = bufferToCanvas(enhanced.data, enhanced.width, enhanced.height);
  const dataUrl = canvasToDataURL(canvas, 'image/jpeg', quality);
  return {
    dataUrl,
    canvas,
    width: enhanced.width,
    height: enhanced.height,
    key: `${warped.key}|${filter || 'magic'}|${adjustKey(adjust)}|${maxEdge}|${quality}`,
  };
}

/**
 * Render small filter preview thumbnails for the crop result.
 * Runs synchronously — the buffers are tiny (~48k pixels).
 * @returns {Promise<Record<string, string>>} filter id → data URL
 */
export async function renderFilterThumbs(page, { idCard = false, filters = ['original', 'lighten', 'enhance', 'magic', 'clean-white', 'no-shadow', 'no-handwritten', 'bw', 'eco', 'gray', 'invert'] } = {}) {
  const warped = await getWarpedPage(page, { maxEdge: 320, idCard });
  const out = {};
  for (const f of filters) {
    // Adjustments are ignored in thumbnails (they show the pure filter look).
    const enhanced = enhanceImage({
      data: warped.data,
      width: warped.width,
      height: warped.height,
      filter: f,
      adjust: null,
    });
    const canvas = bufferToCanvas(enhanced.data, enhanced.width, enhanced.height);
    out[f] = canvasToDataURL(canvas, 'image/jpeg', 0.78);
  }
  return out;
}

/** Rotated source preview canvas (display orientation) for the crop stage. */
export async function getDisplayCanvas(sourceUrl, rotation, maxEdge = 1400) {
  const { canvas } = await getSourceInfo(sourceUrl);
  const r = (((Math.round((rotation || 0) / 90) * 90) % 360) + 360) % 360;
  const sw = canvas.width;
  const sh = canvas.height;
  const swap = r === 90 || r === 270;
  const dw = swap ? sh : sw;
  const dh = swap ? sw : sh;
  const scale = Math.min(1, maxEdge / Math.max(dw, dh));
  const drawW = Math.max(1, Math.round(sw * scale));
  const drawH = Math.max(1, Math.round(sh * scale));
  const outW = swap ? drawH : drawW;
  const outH = swap ? drawW : drawH;
  const out = makeCanvas(outW, outH);
  const ctx = ctx2d(out);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((r * Math.PI) / 180);
  ctx.drawImage(canvas, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
  return out;
}

/** Final export quality settings for rendered pages. */
export const FINAL_QUALITY = JPEG_QUALITY;
