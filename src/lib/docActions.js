// ============================================================================
// Document actions: recipes → processed pages → saved documents → PDFs
// ----------------------------------------------------------------------------
// A "page" is stored as a small recipe (source image + crop corners + rotation
// + filter + adjustments) plus its rendered output. Keeping the source lets
// users change the filter or crop later without losing quality.
// ============================================================================

import { processPage, makeThumb } from './pipeline.js';
import { dataURLToCanvas } from './image.js';
import { isHydratedCloudPage } from './cloudCodec.js';
import { exportDocumentPDF, exportIdCardPDF } from './pdf.js';
import { ID_CARD, PAGE_PRESETS, DEFAULT_PDF_OPTIONS, defaultDocTitle } from './constants.js';
import { sanitizeFilename, downloadBlob } from './utils.js';

/** Output long edge for document pages (≈200 DPI on A4) */
export const FINAL_LONG_EDGE = 2339;
/** Output long edge for ID card images (card is 85.6 mm wide → 1011 px @300 DPI) */
export const CARD_LONG_EDGE = 1600;
/** Preview long edge while editing */
export const PREVIEW_LONG_EDGE = 1100;

/* ------------------------------------------------------------------ */
/* Runtime source canvas cache                                          */
/* ------------------------------------------------------------------ */
const canvasCache = new Map();
const CACHE_MAX = 8;

export async function getSourceCanvas(dataUrl) {
  if (canvasCache.has(dataUrl)) {
    const c = canvasCache.get(dataUrl);
    // refresh LRU position
    canvasCache.delete(dataUrl);
    canvasCache.set(dataUrl, c);
    return c;
  }
  const canvas = await dataURLToCanvas(dataUrl);
  canvasCache.set(dataUrl, canvas);
  if (canvasCache.size > CACHE_MAX) {
    const first = canvasCache.keys().next().value;
    canvasCache.delete(first);
  }
  return canvas;
}

/* ------------------------------------------------------------------ */
/* Processing                                                           */
/* ------------------------------------------------------------------ */

/** Render a page recipe into a JPEG data URL. */
export async function renderPage(
  page,
  { maxEdge = FINAL_LONG_EDGE, idCard = false, quality = 0.9, sourceCanvas = null } = {},
) {
  // Cloud-originated pages (pulled from Firestore) have no original photo:
  // their `output` already IS the processed image, so return it untouched
  // until the user edits the recipe (which clears `cloudHydrated`).
  if (isHydratedCloudPage(page) && !sourceCanvas) {
    return {
      dataUrl: page.output,
      width: page.outW || page.srcW || 0,
      height: page.outH || page.srcH || 0,
    };
  }
  const canvas = sourceCanvas || (await getSourceCanvas(page.source));
  const res = await processPage({
    sourceCanvas: canvas,
    corners: page.corners,
    rotation: page.rotation || 0,
    filter: page.filter || 'magic',
    adjust: page.adjust || null,
    targetAspect: idCard ? ID_CARD.aspect : null,
    ensureLandscape: idCard,
    maxEdge,
    quality,
  });
  return { dataUrl: res.dataUrl, width: res.width, height: res.height };
}

/** Render preview + update the draft in place-ish (returns patched draft). */
export async function renderDraftPreview(draft, opts = {}) {
  const out = await renderPage(draft, { maxEdge: PREVIEW_LONG_EDGE, quality: 0.82, ...opts });
  return { ...draft, preview: out.dataUrl, previewW: out.width, previewH: out.height };
}

/* ------------------------------------------------------------------ */
/* Asset <-> persisted page conversion                                  */
/* ------------------------------------------------------------------ */

/** Strip runtime-only fields before persisting a page. */
export function pageToStorage(page) {
  return {
    id: page.id,
    name: page.name || '',
    // Cloud-originated pages have no original photo: keep `source: null` so
    // the stored asset stays compact (the output is the source of truth).
    source: page.cloud && page.source === page.output ? null : page.source,
    srcW: page.srcW,
    srcH: page.srcH,
    corners: page.corners,
    rotation: page.rotation || 0,
    filter: page.filter || 'magic',
    adjust: page.adjust || { brightness: 0, contrast: 0, sharpness: 0 },
    output: page.output || null,
    outW: page.outW || null,
    outH: page.outH || null,
    // Cloud sync markers (only present on pages pulled from Firestore).
    ...(page.cloudRev ? { cloudRev: page.cloudRev, cloudOutRev: page.cloudOutRev || null, cloud: true } : {}),
  };
}

export function pageFromStorage(p) {
  return {
    id: p.id,
    name: p.name || '',
    source: p.source,
    canvas: null,
    srcW: p.srcW,
    srcH: p.srcH,
    corners: p.corners,
    rotation: p.rotation || 0,
    filter: p.filter || 'magic',
    adjust: p.adjust || { brightness: 0, contrast: 0, sharpness: 0 },
    output: p.output || null,
    outW: p.outW || null,
    outH: p.outH || null,
    ...(p.cloudRev ? { cloudRev: p.cloudRev, cloudOutRev: p.cloudOutRev || null, cloud: true } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Saving                                                               */
/* ------------------------------------------------------------------ */

/** Build the persisted metadata for a scan document from its pages. */
export async function buildScanDocMeta({ id, title, pages, pdfOptions, createdAt, thumb }) {
  let thumbUrl = thumb || null;
  if (!thumbUrl) {
    const first = pages[0];
    const src = first?.output || first?.preview || first?.source;
    if (src) {
      try {
        thumbUrl = await makeThumb(src, 240, 320, 0.7);
      } catch {
        thumbUrl = null;
      }
    }
  }
  const now = Date.now();
  return {
    id,
    kind: 'scan',
    title: title || defaultDocTitle('scan'),
    createdAt: createdAt || now,
    updatedAt: now,
    thumb: thumbUrl,
    pageCount: pages.length,
    filter: pages[0]?.filter || 'magic',
    adjust: pages[0]?.adjust || null,
    pdfOptions: { ...DEFAULT_PDF_OPTIONS, ...(pdfOptions || {}) },
  };
}

/** Build assets payload for a scan document. */
export function buildScanAssets(pages) {
  return { pages: pages.map(pageToStorage) };
}

/** Build metadata for an ID card document. */
export async function buildIdDocMeta({ id, title, front, back, layout, filter, createdAt }) {
  const sheetThumbSource = front?.output || front?.preview || back?.output || back?.preview || null;
  let thumbUrl = null;
  if (sheetThumbSource) {
    try {
      thumbUrl = await makeThumb(sheetThumbSource, 240, 320, 0.7);
    } catch {
      thumbUrl = null;
    }
  }
  const now = Date.now();
  return {
    id,
    kind: 'id',
    title: title || defaultDocTitle('id'),
    createdAt: createdAt || now,
    updatedAt: now,
    thumb: thumbUrl,
    pageCount: 1,
    idLayout: layout || 'stacked',
    filter: filter || 'magic',
    pdfOptions: { pageSize: 'a4', orientation: 'portrait', margin: 'none', quality: 'high' },
  };
}

export function buildIdAssets({ front, back, layout, filter }) {
  const strip = (p) => ({
    ...pageToStorage(p),
    preview: p.preview || null,
  });
  return { front: strip(front), back: strip(back), layout: layout || 'stacked', filter: filter || 'magic' };
}

/* ------------------------------------------------------------------ */
/* Export                                                               */
/* ------------------------------------------------------------------ */

/**
 * Export any saved document to a PDF Blob.
 * @param {object} doc     stored document metadata
 * @param {object} assets  stored assets payload
 * @param {object} [opts]  overrides for pdfOptions
 */
export async function exportDocBlob(doc, assets, opts = {}) {
  if (!assets) throw new Error('This document has no stored pages.');
  const pdfOptions = { ...DEFAULT_PDF_OPTIONS, ...(doc.pdfOptions || {}), ...opts };

  if (doc.kind === 'id') {
    const front = assets.front;
    const back = assets.back;
    if (!front?.output || !back?.output) throw new Error('Both ID card sides are needed to export.');
    const { blob, pageCount } = await exportIdCardPDF({
      frontDataUrl: front.output,
      backDataUrl: back.output,
      layout: doc.idLayout || assets.layout || 'stacked',
    });
    return { blob, pageCount };
  }

  if (doc.kind === 'pdf') {
    if (!assets.blob) throw new Error('No PDF stored for this document.');
    return { blob: assets.blob, pageCount: doc.pageCount || 1 };
  }

  const pages = assets.pages || [];
  if (!pages.length) throw new Error('This document has no pages.');
  const exportPages = [];
  for (const p of pages) {
    let dataUrl = p.output;
    if (!dataUrl) {
      const rendered = await renderPage(p, { maxEdge: FINAL_LONG_EDGE });
      dataUrl = rendered.dataUrl;
    }
    exportPages.push({ dataUrl });
  }
  const { blob, pageCount } = await exportDocumentPDF({
    pages: exportPages,
    pageSize: pdfOptions.pageSize || 'a4',
    orientation: pdfOptions.orientation || 'auto',
    margin: pdfOptions.margin || 'small',
    quality: pdfOptions.quality || 'high',
  });
  return { blob, pageCount };
}

export function pdfFilename(doc) {
  return `${sanitizeFilename(doc?.title, doc?.kind === 'id' ? 'ID Card' : 'Scan')}.pdf`;
}

/** Export + trigger browser download. */
export async function downloadDocPdf(doc, assets, opts) {
  const { blob, pageCount } = await exportDocBlob(doc, assets, opts);
  downloadBlob(blob, pdfFilename(doc));
  return { blob, pageCount };
}

/** Human-readable summary of a document's PDF options. */
export function describePdfOptions(doc) {
  const o = { ...DEFAULT_PDF_OPTIONS, ...(doc?.pdfOptions || {}) };
  if (doc?.kind === 'id') return 'A4 · 1 page · 300 DPI';
  const preset = PAGE_PRESETS[o.pageSize] || PAGE_PRESETS.a4;
  const size = o.pageSize === 'auto' ? 'Auto-fit' : preset.label;
  return `${size} · ${o.orientation === 'auto' ? 'Auto orientation' : o.orientation === 'landscape' ? 'Landscape' : 'Portrait'}`;
}
