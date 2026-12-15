// ============================================================================
// PDF Export Engine
// ----------------------------------------------------------------------------
// Builds clean, watermark-free PDFs with jsPDF. Supports:
//   - Multi-page documents (each page image fitted to A4 / Letter / Legal)
//   - Auto-Fit page size (each page takes the pixel aspect of its image)
//   - Per-page orientation (auto / portrait / landscape)
//   - ID card sheets (front + back on a single A4 page, stacked or side-by-side)
//
// Rules for jsPDF page geometry:
//   new jsPDF({ format: [w, h], orientation }) swaps w/h when they disagree
//   with the orientation, so we always pass (longSide, shortSide) for
//   landscape and (shortSide, longSide) for portrait.
// ============================================================================

import { jsPDF } from 'jspdf';
import { PAGE_PRESETS, MARGIN_OPTIONS, QUALITY_OPTIONS } from './constants.js';

/** Output pixel long edge (during export) and JPEG quality for a quality id. */
export function qualitySpec(qualityId) {
  return QUALITY_OPTIONS.find((q) => q.id === qualityId) || QUALITY_OPTIONS[1];
}

export function marginPt(marginId) {
  return (MARGIN_OPTIONS.find((m) => m.id === marginId) || MARGIN_OPTIONS[0]).pt;
}

/** Resolve portrait page dimensions (width <= height) for a preset id. */
export function presetSize(pageSize) {
  const preset = PAGE_PRESETS[pageSize] || PAGE_PRESETS.a4;
  if (pageSize === 'auto') return null;
  const w = Math.min(preset.width, preset.height);
  const h = Math.max(preset.width, preset.height);
  return { width: w, height: h };
}

/**
 * Resolve final page width/height (pt) for one image.
 *  - orientation 'portrait'  → short edge is width
 *  - orientation 'landscape' → long edge is width
 *  - orientation 'auto'      → page follows the image (landscape image →
 *                              landscape page), keeping the preset's long edge
 *  - pageSize 'auto'         → page takes the image's aspect ratio, with the
 *                              long edge fixed to the A4 long edge (841.89pt)
 */
export function resolvePageGeometry({ pageSize, orientation = 'auto', imgW, imgH }) {
  const REF_LONG = PAGE_PRESETS.a4.height; // 841.89 pt (~297 mm)
  const aspect = Math.max(0.05, imgW / Math.max(1, imgH));

  if (pageSize === 'auto') {
    let landscape;
    if (orientation === 'portrait') landscape = false;
    else if (orientation === 'landscape') landscape = true;
    else landscape = aspect >= 1;
    // Landscape pages are as wide as the image is wide (or square if the
    // image is portrait and landscape was forced); portrait pages vice versa.
    const pageAspect = landscape ? Math.max(aspect, 1) : Math.min(aspect, 1);
    if (landscape) {
      return { width: REF_LONG, height: REF_LONG / pageAspect };
    }
    return { width: REF_LONG * pageAspect, height: REF_LONG };
  }

  const base = presetSize(pageSize);
  let landscape;
  if (orientation === 'portrait') landscape = false;
  else if (orientation === 'landscape') landscape = true;
  else landscape = aspect >= 1; // auto: follow image

  return landscape ? { width: base.height, height: base.width } : { width: base.width, height: base.height };
}

/** jsPDF format args for a page of width × height (pt). */
export function formatArgs(width, height) {
  // jsPDF expects [longSide, shortSide] for both orientations and swaps
  // internally when needed.
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  return { format: [long, short], orientation: width >= height ? 'l' : 'p' };
}

/** Fit a rect of (iw × ih) inside (cww × chh) keeping aspect; returns {x,y,w,h} (centered). */
export function fitInside(iw, ih, boxW, boxH) {
  const scale = Math.min(boxW / iw, boxH / ih);
  const w = iw * scale;
  const h = ih * scale;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

/** Load a data URL into an HTMLImageElement. */
function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load page image.'));
    img.src = dataUrl;
  });
}

/** Decode + resize a data URL onto a white-backed canvas at the export resolution. */
async function prepareExportCanvas(dataUrl, longEdge, quality) {
  const img = await loadImage(dataUrl);
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const scale = Math.min(1, longEdge / Math.max(iw, ih));
  const w = Math.max(1, Math.round(iw * scale));
  const h = Math.max(1, Math.round(ih * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  return { canvas, dataUrl: canvas.toDataURL('image/jpeg', quality), width: w, height: h };
}

/**
 * Export a multi-page document to a PDF Blob.
 *
 * @param {object} opts
 * @param {Array<{dataUrl: string, width?: number, height?: number}>} opts.pages
 * @param {'a4'|'letter'|'legal'|'auto'} opts.pageSize
 * @param {'auto'|'portrait'|'landscape'} [opts.orientation]
 * @param {'none'|'small'|'medium'} [opts.margin]
 * @param {'standard'|'high'|'max'} [opts.quality]
 * @param {(done:number,total:number)=>void} [opts.onProgress]
 * @returns {Promise<{blob: Blob, pageCount: number}>}
 */
export async function exportDocumentPDF({
  pages,
  pageSize = 'a4',
  orientation = 'auto',
  margin = 'small',
  quality = 'high',
  onProgress,
}) {
  if (!pages || pages.length === 0) throw new Error('There are no pages to export.');
  const { longEdge, jpeg } = qualitySpec(quality);
  const marginPts = marginPt(margin);

  let doc = null;
  let first = true;

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const prepared = await prepareExportCanvas(page.dataUrl, longEdge, jpeg);
    // Use the ORIGINAL image aspect for layout decisions (resized keeps aspect).
    const geom = resolvePageGeometry({
      pageSize,
      orientation,
      imgW: prepared.width,
      imgH: prepared.height,
    });
    const W = geom.width;
    const H = geom.height;

    if (first) {
      const args = formatArgs(W, H);
      doc = new jsPDF({
        unit: 'pt',
        format: args.format,
        orientation: args.orientation,
        compress: true,
        putOnlyUsedFonts: true,
      });
      first = false;
    } else {
      const args = formatArgs(W, H);
      doc.addPage(args.format, args.orientation);
    }

    const boxW = Math.max(1, W - marginPts * 2);
    const boxH = Math.max(1, H - marginPts * 2);
    const fit = fitInside(prepared.width, prepared.height, boxW, boxH);
    // jsPDF can embed the JPEG stream directly as DCTDecode — no re-encoding.
    doc.addImage(prepared.dataUrl, 'JPEG', marginPts + fit.x, marginPts + fit.y, fit.w, fit.h, `p${i}`, 'FAST');

    if (onProgress) onProgress(i + 1, pages.length);
    // Let the UI breathe between pages.
    await new Promise((r) => setTimeout(r, 0));
  }

  doc.setProperties({
    title: 'Scanned Document',
    subject: 'Hoque Scanner',
    creator: 'Hoque Scanner',
    producer: 'Hoque Scanner (jsPDF)',
  });
  const blob = doc.output('blob');
  return { blob, pageCount: pages.length };
}

// ---------------------------------------------------------------------------
// ID card sheet composer
// ---------------------------------------------------------------------------

/**
 * Compose an A4 ID card sheet canvas (front + back), print-ready at 300 DPI.
 *
 * @param {object} opts
 * @param {HTMLImageElement|HTMLCanvasElement} opts.front
 * @param {HTMLImageElement|HTMLCanvasElement} opts.back
 * @param {'stacked'|'side'} [opts.layout]
 * @param {'a4'|'letter'} [opts.pageSize]
 * @returns {{canvas: HTMLCanvasElement, width: number, height: number}}
 */
export function composeIdCardSheet({ front, back, layout = 'stacked', pageSize = 'a4' }) {
  const DPI = 300;
  const preset = PAGE_PRESETS[pageSize] || PAGE_PRESETS.a4;
  const W = Math.round((preset.width / 72) * DPI); // A4 2480 x 3508
  const H = Math.round((preset.height / 72) * DPI);
  const cardW = Math.round((85.6 / 25.4) * DPI); // 1011 px
  const cardH = Math.round((53.98 / 25.4) * DPI); // 638 px

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  const gap = Math.round(cardH * 0.28);
  const drawCard = (img, x, y) => {
    ctx.save();
    ctx.shadowColor = 'rgba(15, 31, 28, 0.18)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, cardW, cardH);
    ctx.restore();
    ctx.drawImage(img, x, y, cardW, cardH);
    ctx.strokeStyle = '#D9E2E0';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, cardW - 2, cardH - 2);
  };

  if (layout === 'side') {
    const totalW = cardW * 2 + gap;
    const x0 = Math.round((W - totalW) / 2);
    const y = Math.round((H - cardH) / 2);
    drawCard(front, x0, y);
    drawCard(back, x0 + cardW + gap, y);
  } else {
    const totalH = cardH * 2 + gap;
    const x = Math.round((W - cardW) / 2);
    const y0 = Math.round((H - totalH) / 2);
    drawCard(front, x, y0);
    drawCard(back, x, y0 + cardH + gap);
  }
  return { canvas, width: W, height: H };
}

/** Export an ID card sheet as a single-page, high-resolution PDF Blob. */
export async function exportIdCardPDF({ frontDataUrl, backDataUrl, layout = 'stacked', onProgress }) {
  const [frontImg, backImg] = await Promise.all([loadImage(frontDataUrl), loadImage(backDataUrl)]);
  const { canvas } = composeIdCardSheet({ front: frontImg, back: backImg, layout, pageSize: 'a4' });
  // JPEG 0.95 keeps text, photos and barcodes razor-sharp without bloating.
  const jpegData = canvas.toDataURL('image/jpeg', 0.95);
  const A4 = PAGE_PRESETS.a4;
  const doc = new jsPDF({
    unit: 'pt',
    format: [A4.height, A4.width],
    orientation: 'p',
    compress: true,
  });
  doc.addImage(jpegData, 'JPEG', 0, 0, A4.width, A4.height, 'idcard', 'FAST');
  doc.setProperties({
    title: 'ID Card',
    subject: 'Scanned ID Card (Front & Back)',
    creator: 'Hoque Scanner',
    producer: 'Hoque Scanner (jsPDF)',
  });
  if (onProgress) onProgress(1, 1);
  return { blob: doc.output('blob'), pageCount: 1, sheetCanvas: canvas };
}
