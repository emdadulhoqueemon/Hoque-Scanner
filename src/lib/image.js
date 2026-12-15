// Image I/O helpers: decoding user files, resizing, DataURL conversion, and
// geometry helpers. Everything here is browser-only (Canvas / createImageBitmap).

import { MAX_INPUT_EDGE, JPEG_QUALITY } from './constants.js';

/** Create an offscreen canvas (works even when detached). */
export function makeCanvas(width, height) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

export function ctx2d(canvas, opts) {
  const ctx = canvas.getContext('2d', opts);
  if (!ctx) throw new Error('Canvas 2D context is not available in this browser.');
  return ctx;
}

/**
 * Decode an image File/Blob into an ImageBitmap, honouring EXIF orientation.
 */
export async function decodeFile(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      // Some browsers reject options on certain formats — fall through.
      try {
        return await createImageBitmap(file);
      } catch {
        /* fall through to <img> path */
      }
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not read image: ${file.name || 'image'}`));
      el.src = url;
    });
    return img;
  } finally {
    // The bitmap/img keeps its decoded pixels; the URL can be freed now.
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
}

export function sourceSize(src) {
  return {
    width: src.naturalWidth || src.width || 0,
    height: src.naturalHeight || src.height || 0,
  };
}

/** Draw a decoded source (ImageBitmap | HTMLImageElement | HTMLCanvasElement) scaled to fit maxEdge. */
export function drawSourceToCanvas(src, { maxEdge = MAX_INPUT_EDGE } = {}) {
  const { width: sw, height: sh } = sourceSize(src);
  if (!sw || !sh) throw new Error('Image has no dimensions.');
  const scale = Math.min(1, maxEdge / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const canvas = makeCanvas(w, h);
  const ctx = ctx2d(canvas);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return canvas;
}

export function canvasToDataURL(canvas, type = 'image/jpeg', quality = JPEG_QUALITY) {
  return canvas.toDataURL(type, quality);
}

export function canvasToBlob(canvas, type = 'image/jpeg', quality = JPEG_QUALITY) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode image.'))),
      type,
      quality,
    );
  });
}

export async function dataURLToCanvas(dataUrl) {
  const img = new Image();
  img.decoding = 'async';
  await new Promise((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Could not load stored image.'));
    img.src = dataUrl;
  });
  const canvas = makeCanvas(img.naturalWidth, img.naturalHeight);
  ctx2d(canvas).drawImage(img, 0, 0);
  return canvas;
}

/** Approximate byte size of a base64 data URL. */
export function dataUrlBytes(dataUrl) {
  if (!dataUrl) return 0;
  const idx = dataUrl.indexOf(',');
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

/** Rotate an image 90° clockwise / counter-clockwise (returns a new canvas). */
export function rotateCanvas(srcCanvas, clockwise = true) {
  const { width: sw, height: sh } = srcCanvas;
  const out = makeCanvas(sh, sw);
  const ctx = ctx2d(out);
  ctx.translate(sh / 2, sw / 2);
  ctx.rotate(((clockwise ? 90 : -90) * Math.PI) / 180);
  ctx.drawImage(srcCanvas, -sw / 2, -sh / 2);
  return out;
}

/** Rotate a processed bitmap by 0/90/180/270 degrees (multiples of 90). */
export function rotateCanvasBy(srcCanvas, degrees) {
  const d = ((degrees % 360) + 360) % 360;
  if (d === 0) return srcCanvas;
  if (d === 90) return rotateCanvas(srcCanvas, true);
  if (d === 270) return rotateCanvas(srcCanvas, false);
  // 180°
  const out = makeCanvas(srcCanvas.width, srcCanvas.height);
  const ctx = ctx2d(out);
  ctx.translate(srcCanvas.width, srcCanvas.height);
  ctx.rotate(Math.PI);
  ctx.drawImage(srcCanvas, 0, 0);
  return out;
}
