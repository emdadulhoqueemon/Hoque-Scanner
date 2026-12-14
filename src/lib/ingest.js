// ============================================================================
// File ingestion: File → downscaled source canvas → stored source data URL
// ============================================================================

import { decodeFile, drawSourceToCanvas, ctx2d, canvasToDataURL, sourceSize } from './image.js';
import { defaultDocCorners, defaultCardCorners, detectDocumentCorners } from './engine.js';
import { uid } from './utils.js';
import { MAX_INPUT_EDGE, ID_CARD } from './constants.js';

/**
 * Decode one image file into a page draft.
 *
 * @param {File|Blob} file
 * @param {object} [opts]
 * @param {boolean} [opts.idCard]     use ID-card default framing
 * @param {boolean} [opts.autoDetect] try to detect the document edges
 * @param {string}  [opts.filter]     initial filter
 * @returns {Promise<object>} draft page
 */
export async function ingestImageFile(file, { idCard = false, autoDetect = true, filter = 'magic' } = {}) {
  if (!file || !file.type?.startsWith('image/')) {
    throw new Error(`“${file?.name || 'File'}” is not an image.`);
  }
  let bitmap;
  try {
    bitmap = await decodeFile(file);
  } catch {
    throw new Error(`Could not read “${file.name || 'image'}”. It may be a damaged or unsupported file.`);
  }
  const { width: rawW, height: rawH } = sourceSize(bitmap);
  if (!rawW || !rawH) throw new Error(`“${file.name || 'image'}” appears to be empty.`);

  // Downscale huge phone photos once; everything after works on this canvas.
  const canvas = drawSourceToCanvas(bitmap, { maxEdge: MAX_INPUT_EDGE });
  try {
    bitmap.close?.();
  } catch {
    /* ignore */
  }
  const w = canvas.width;
  const h = canvas.height;

  // Persist as high-quality JPEG source
  const source = canvasToDataURL(canvas, 'image/jpeg', 0.9);

  let corners;
  let autoDetected = false;
  if (idCard) {
    corners = defaultCardCorners(w, h, ID_CARD.aspect);
  } else {
    corners = defaultDocCorners(0.012);
    if (autoDetect) {
      try {
        const ctx = ctx2d(canvas, { willReadFrequently: true });
        const data = ctx.getImageData(0, 0, w, h).data;
        const detected = detectDocumentCorners(data, w, h);
        if (detected) {
          corners = detected;
          autoDetected = true;
        }
      } catch {
        /* keep default corners */
      }
    }
  }

  return {
    id: uid('page'),
    name: file.name || '',
    source,
    srcW: w,
    srcH: h,
    corners,
    rotation: 0,
    filter,
    adjust: { brightness: 0, contrast: 0, sharpness: 0 },
    autoDetected,
    preview: null,
    output: null,
    outW: null,
    outH: null,
  };
}

/**
 * Ingest a list of files, reporting progress and skipping broken ones.
 * @returns {Promise<{pages: object[], errors: string[]}>}
 */
export async function ingestImageFiles(files, opts = {}, onProgress) {
  const list = Array.from(files || []);
  const pages = [];
  const errors = [];
  for (let i = 0; i < list.length; i++) {
    try {
      const page = await ingestImageFile(list[i], opts);
      pages.push(page);
    } catch (err) {
      errors.push(err?.message || 'Could not read a file.');
    }
    onProgress?.(i + 1, list.length);
    // Yield to the UI between files
    await new Promise((r) => setTimeout(r, 0));
  }
  return { pages, errors };
}
