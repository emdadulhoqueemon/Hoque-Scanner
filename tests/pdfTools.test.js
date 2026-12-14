import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { mergePdfs, compressPdf, parsePageRanges } from '../src/lib/pdfTools.js';

describe('PDF toolkit', () => {
  it('merges selected pages from multiple documents in order', async () => {
    const a = await PDFDocument.create(); a.addPage([200, 300]); a.addPage([400, 500]);
    const b = await PDFDocument.create(); b.addPage([600, 700]);
    const result = await mergePdfs([{ bytes: await a.save(), pages: [2] }, { bytes: await b.save() }]);
    const merged = await PDFDocument.load(result.bytes);
    expect(result.pageCount).toBe(2);
    expect(merged.getPages().map(p => p.getWidth())).toEqual([400, 600]);
  });
  it('losslessly rewrites a PDF with the low compression preset', async () => {
    const input = await PDFDocument.create(); input.addPage([200, 300]);
    const result = await compressPdf(await input.save(), { level: 'light' });
    const output = await PDFDocument.load(result.bytes);
    expect(result.pageCount).toBe(1);
    expect(output.getPage(0).getSize()).toEqual({ width: 200, height: 300 });
  });
  it('parses page ranges without duplicates or out-of-range pages', () => {
    expect(parsePageRanges('1-3, 2, 8', 4)).toEqual([1, 2, 3]);
  });
});
