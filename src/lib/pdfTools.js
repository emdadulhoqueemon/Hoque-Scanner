// ============================================================================
// PDF tools: inspect, render pages, merge and compress — fully in the browser
// ----------------------------------------------------------------------------
// - pdf-lib handles structural operations (merge, page copy, compression).
// - pdfjs-dist renders pages as images when we "rasterize" to shrink size.
// Both libraries are loaded lazily so the main app stays light.
// ============================================================================

let pdfjsPromise = null;
let pdfLibPromise = null;

/** Load pdfjs-dist (with its worker configured once). */
export async function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const pdfjs = await import('pdfjs-dist');
      const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      return pdfjs;
    })();
  }
  return pdfjsPromise;
}

export async function getPdfLib() {
  if (!pdfLibPromise) {
    pdfLibPromise = import('pdf-lib');
  }
  return pdfLibPromise;
}

function assetBase() {
  // Vite injects BASE_URL; with HashRouter the page URL never changes.
  return `${import.meta.env.BASE_URL || './'}pdfjs/`;
}

/**
 * Open a PDF from an ArrayBuffer.
 * @returns {Promise<{pdfjs: object, doc: object, pageCount: number}>}
 */
export async function openPdf(arrayBuffer) {
  const pdfjs = await getPdfjs();
  const base = assetBase();
  const task = pdfjs.getDocument({
    data: new Uint8Array(arrayBuffer),
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    isEvalSupported: false,
  });
  const doc = await task.promise;
  // pdf.js v6 moved destroy() from the document proxy to the loading task.
  // Shim it onto the proxy so callers can keep using doc.destroy().
  if (typeof doc.destroy !== 'function') {
    doc.destroy = () => task.destroy();
  }
  return { pdfjs, doc, pageCount: doc.numPages };
}

/** Render one page (1-based) to a JPEG data URL. */
export async function renderPdfPage(doc, pageNumber, { maxEdge = 1654, quality = 0.82, background = '#ffffff' } = {}) {
  const page = await doc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.min(4, maxEdge / Math.max(baseViewport.width, baseViewport.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport, background }).promise;
  page.cleanup?.();
  return {
    dataUrl: canvas.toDataURL('image/jpeg', quality),
    width: canvas.width,
    height: canvas.height,
  };
}

/** Quick metadata for an uploaded PDF. */
export async function inspectPdf(arrayBuffer) {
  const { doc, pageCount } = await openPdf(arrayBuffer);
  const meta = await doc.getMetadata().catch(() => null);
  const info = meta?.info || {};
  let firstPageSize = null;
  try {
    const p1 = await doc.getPage(1);
    const vp = p1.getViewport({ scale: 1 });
    firstPageSize = { width: vp.width, height: vp.height };
  } catch {
    /* ignore */
  }
  const out = {
    pageCount,
    title: info.Title || '',
    firstPageSize,
  };
  await (doc.destroy?.() ?? doc.loadingTask?.destroy?.());
  return out;
}

/* ------------------------------------------------------------------ */
/* Merge                                                                */
/* ------------------------------------------------------------------ */

/**
 * Merge several PDFs (each a Uint8Array / ArrayBuffer) into one document.
 * Optionally a subset/order of pages can be chosen per file.
 *
 * @param {Array<{name: string, bytes: Uint8Array, pages?: number[]}>} files
 *   `pages` is a list of 1-based page numbers; omitted = all pages.
 * @returns {Promise<{bytes: Uint8Array, pageCount: number}>}
 */
export async function mergePdfs(files, onProgress) {
  const { PDFDocument } = await getPdfLib();
  const out = await PDFDocument.create();
  let total = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const src = await PDFDocument.load(f.bytes, { ignoreEncryption: true });
    const indices = f.pages?.length
      ? f.pages.map((n) => n - 1).filter((n) => n >= 0 && n < src.getPageCount())
      : src.getPageIndices();
    const copied = await out.copyPages(src, indices);
    copied.forEach((p) => out.addPage(p));
    total += copied.length;
    onProgress?.(i + 1, files.length);
    await new Promise((r) => setTimeout(r, 0));
  }
  out.setProducer('Hoque Scanner');
  out.setCreator('Hoque Scanner');
  const bytes = await out.save({ useObjectStreams: true });
  return { bytes, pageCount: total };
}

/* ------------------------------------------------------------------ */
/* Compress                                                             */
/* ------------------------------------------------------------------ */

/**
 * Compress a PDF.
 *  - level 'light'  : structural optimisation only (lossless, object streams)
 *  - level 'medium' : rasterise pages to ~1500 px long edge JPEG 0.72
 *  - level 'strong' : rasterise pages to ~1100 px long edge JPEG 0.6
 *
 * Rasterising is a true "flatten" — text becomes pixels — so we report both
 * options and let the caller choose, defaulting to 'medium'.
 *
 * @param {Uint8Array} bytes
 * @param {{level?: 'light'|'medium'|'strong', onProgress?: Function}} opts
 * @returns {Promise<{bytes: Uint8Array, pageCount: number}>}
 */
export async function compressPdf(bytes, { level = 'medium', onProgress } = {}) {
  const { PDFDocument } = await getPdfLib();

  if (level === 'light') {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const out = await doc.save({ useObjectStreams: true });
    return { bytes: out, pageCount: doc.getPageCount() };
  }

  const { doc: pdfjsDoc, pageCount } = await openPdf(bytes.slice().buffer);
  const out = await PDFDocument.create();
  const maxEdge = level === 'strong' ? 1100 : 1500;
  const quality = level === 'strong' ? 0.6 : 0.72;

  try {
    for (let p = 1; p <= pageCount; p++) {
      const page = await pdfjsDoc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const rendered = await renderPdfPage(pdfjsDoc, p, { maxEdge, quality });
      const img = await out.embedJpg(rendered.dataUrl);
      // Keep original page dimensions (points) so print size is unchanged.
      const pageW = vp.width;
      const pageH = vp.height;
      const newPage = out.addPage([pageW, pageH]);
      newPage.drawImage(img, { x: 0, y: 0, width: pageW, height: pageH });
      onProgress?.(p, pageCount);
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    await (pdfjsDoc.destroy?.() ?? pdfjsDoc.loadingTask?.destroy?.());
  }
  out.setProducer('Hoque Scanner');
  out.setCreator('Hoque Scanner');
  const saved = await out.save({ useObjectStreams: true });
  return { bytes: saved, pageCount };
}

/**
 * Compress a PDF by dropping the heaviest embedded streams — kept for
 * completeness; currently identical to 'light' structural optimisation.
 */
export async function optimizePdf(bytes) {
  return compressPdf(bytes, { level: 'light' });
}

/** Parse page ranges like "1-3, 5, 8-10" → [1,2,3,5,8,9,10]. Empty = all. */
export function parsePageRanges(spec, pageCount) {
  const text = String(spec || '').trim();
  if (!text) return null;
  const set = new Set();
  for (const part of text.split(',')) {
    const m = part.trim().match(/^(\d+)\s*(?:-\s*(\d+))?$/);
    if (!m) continue;
    let a = parseInt(m[1], 10);
    let b = m[2] ? parseInt(m[2], 10) : a;
    if (a > b) [a, b] = [b, a];
    a = Math.max(1, a);
    b = Math.min(pageCount, b);
    for (let i = a; i <= b; i++) set.add(i);
  }
  const list = [...set].sort((x, y) => x - y);
  return list.length ? list : null;
}
