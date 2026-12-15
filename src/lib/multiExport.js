import { exportDocBlob, renderPage, FINAL_LONG_EDGE } from './docActions.js';
import { composeIdCardSheet } from './pdf.js';
import { dataURLToCanvas } from './image.js';
import { openPdf, renderPdfPage } from './pdfTools.js';
import { sanitizeFilename } from './utils.js';

/** Fit an image without cropping to the requested white frame. */
export function frameSize(width, height, frame) {
  if (frame === 'original') return { width, height };
  const ratio = frame === 'a4' ? 1 / Math.SQRT2 : 3 / 4;
  const portrait = height >= width;
  const target = portrait ? ratio : 1 / ratio;
  return width / height > target ? { width, height: Math.ceil(width / target) } : { width: Math.ceil(height * target), height };
}

async function imagePages(doc, assets) {
  if (doc.kind === 'pdf') {
    if (!assets.blob) throw new Error('PDF is unavailable.');
    const { doc: pdf, pageCount } = await openPdf(await assets.blob.arrayBuffer());
    try {
      const out = [];
      for (let i = 1; i <= pageCount; i++) out.push((await renderPdfPage(pdf, i, { maxEdge: 2339, quality: .94 })).dataUrl);
      return out;
    } finally { await pdf.destroy(); }
  }
  if (doc.kind === 'id') {
    const front = await dataURLToCanvas(assets.front.output), back = await dataURLToCanvas(assets.back.output);
    return [composeIdCardSheet({ front, back, layout: doc.idLayout || assets.layout || 'stacked', pageSize: 'a4' }).canvas.toDataURL('image/jpeg', .94)];
  }
  const out = [];
  for (const page of assets.pages || []) out.push(page.output || (await renderPage(page, { maxEdge: FINAL_LONG_EDGE })).dataUrl);
  if (!out.length) throw new Error('This document has no pages.');
  return out;
}
async function imageBlob(url, format, frame) {
  const source = await dataURLToCanvas(url);
  const size = frameSize(source.width, source.height, frame);
  const canvas = document.createElement('canvas'); canvas.width = size.width; canvas.height = size.height;
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size.width, size.height);
  ctx.drawImage(source, Math.floor((size.width-source.width)/2), Math.floor((size.height-source.height)/2));
  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, .94));
  if (!blob) throw new Error('Could not create image.');
  return { blob, width: size.width, height: size.height };
}
/** Builds a shareable file. Multi-page image exports are packaged as a ZIP. */
export async function buildExport({ doc, assets, format, scope = 'all', pageIndex = 0, frame = 'original' }) {
  const name = sanitizeFilename(doc.title || 'Scan', 'Scan');
  const select = list => scope === 'current' ? [list[Math.max(0, Math.min(list.length-1, pageIndex))]] : list;
  if (format === 'pdf') {
    const { blob, pageCount } = await exportDocBlob(doc, assets);
    if (scope !== 'current' || pageCount <= 1) return new File([blob], `${name}.pdf`, { type: 'application/pdf' });
    const { PDFDocument } = await import('pdf-lib'); const src = await PDFDocument.load(await blob.arrayBuffer());
    const out = await PDFDocument.create(); const [page] = await out.copyPages(src, [Math.max(0, Math.min(src.getPageCount()-1, pageIndex))]); out.addPage(page);
    return new File([await out.save()], `${name}-page-${pageIndex+1}.pdf`, { type: 'application/pdf' });
  }
  const urls = select(await imagePages(doc, assets));
  if (format === 'docx') {
    const { Document, Packer, Paragraph, ImageRun, AlignmentType } = await import('docx');
    const paragraphs = [];
    for (let i=0; i<urls.length; i++) {
      const image = await imageBlob(urls[i], 'png', 'original');
      const scale = Math.min(624/image.width, 936/image.height);
      paragraphs.push(new Paragraph({ pageBreakBefore: i > 0, alignment: AlignmentType.CENTER, children: [new ImageRun({ type: 'png', data: new Uint8Array(await image.blob.arrayBuffer()), transformation: { width: Math.max(1,Math.round(image.width*scale)), height: Math.max(1,Math.round(image.height*scale)) } })] }));
    }
    const blob = await Packer.toBlob(new Document({ sections: [{ children: paragraphs }] }));
    return new File([blob], `${name}.docx`, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }
  if (!['jpg','png'].includes(format)) throw new Error('Unsupported export format.');
  const images = [];
  for (const url of urls) images.push((await imageBlob(url, format, frame)).blob);
  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  if (images.length === 1) return new File([images[0]], `${name}.${format}`, { type: mime });
  const { default: JSZip } = await import('jszip'); const zip = new JSZip();
  images.forEach((blob,i) => zip.file(`${name}-${String(i+1).padStart(2,'0')}.${format}`, blob));
  return new File([await zip.generateAsync({ type: 'blob' })], `${name}-images.zip`, { type: 'application/zip' });
}
