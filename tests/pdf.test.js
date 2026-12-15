import { describe, it, expect } from 'vitest';
import { resolvePageGeometry, formatArgs, fitInside, presetSize, marginPt, qualitySpec } from '../src/lib/pdf.js';

describe('PDF page geometry', () => {
  it('portrait A4 is 595.28 × 841.89', () => {
    const g = resolvePageGeometry({ pageSize: 'a4', orientation: 'portrait', imgW: 1000, imgH: 1400 });
    expect(g.width).toBeCloseTo(595.28, 1);
    expect(g.height).toBeCloseTo(841.89, 1);
  });

  it('landscape A4 swaps the edges', () => {
    const g = resolvePageGeometry({ pageSize: 'a4', orientation: 'landscape', imgW: 1000, imgH: 1400 });
    expect(g.width).toBeCloseTo(841.89, 1);
    expect(g.height).toBeCloseTo(595.28, 1);
  });

  it('auto orientation follows the image aspect', () => {
    const portrait = resolvePageGeometry({ pageSize: 'a4', orientation: 'auto', imgW: 1000, imgH: 1400 });
    expect(portrait.height).toBeGreaterThan(portrait.width);
    const landscape = resolvePageGeometry({ pageSize: 'a4', orientation: 'auto', imgW: 1400, imgH: 1000 });
    expect(landscape.width).toBeGreaterThan(landscape.height);
    expect(landscape.width).toBeCloseTo(841.89, 1);
    expect(landscape.height).toBeCloseTo(595.28, 1);
  });

  it('Letter and Legal sizes are correct', () => {
    const letter = resolvePageGeometry({ pageSize: 'letter', orientation: 'portrait', imgW: 800, imgH: 1000 });
    expect(letter).toEqual({ width: 612, height: 792 });
    const legal = resolvePageGeometry({ pageSize: 'legal', orientation: 'portrait', imgW: 800, imgH: 1000 });
    expect(legal).toEqual({ width: 612, height: 1008 });
    const legalL = resolvePageGeometry({ pageSize: 'legal', orientation: 'landscape', imgW: 800, imgH: 1000 });
    expect(legalL).toEqual({ width: 1008, height: 612 });
  });

  it('auto page size matches the image aspect ratio exactly', () => {
    const g = resolvePageGeometry({ pageSize: 'auto', orientation: 'auto', imgW: 2000, imgH: 1000 });
    expect(g.width / g.height).toBeCloseTo(2, 3);
    expect(g.width).toBeCloseTo(841.89, 1);
    const p = resolvePageGeometry({ pageSize: 'auto', orientation: 'auto', imgW: 1000, imgH: 1500 });
    expect(p.height).toBeCloseTo(841.89, 1);
    expect(p.width / p.height).toBeCloseTo(2 / 3, 3);
  });

  it('auto page size respects forced orientation', () => {
    // Auto-fit page with a landscape image keeps landscape
    const land = resolvePageGeometry({ pageSize: 'auto', orientation: 'landscape', imgW: 1500, imgH: 1000 });
    expect(land.width).toBeCloseTo(841.89, 1);
    expect(land.width / land.height).toBeCloseTo(1.5, 3);
    // Portrait image but landscape forced → at least as wide as tall (square)
    const g = resolvePageGeometry({ pageSize: 'auto', orientation: 'landscape', imgW: 1000, imgH: 1500 });
    expect(g.width).toBeCloseTo(841.89, 1);
    expect(g.height).toBeLessThanOrEqual(g.width + 1e-6);
    // Landscape image but portrait forced → at least as tall as wide
    const p = resolvePageGeometry({ pageSize: 'auto', orientation: 'portrait', imgW: 1500, imgH: 1000 });
    expect(p.height).toBeCloseTo(841.89, 1);
    expect(p.width).toBeLessThanOrEqual(p.height + 1e-6);
  });

  it('presetSize always returns portrait edges', () => {
    expect(presetSize('a4')).toEqual({ width: 595.28, height: 841.89 });
    expect(presetSize('unknown')).toEqual({ width: 595.28, height: 841.89 });
    expect(presetSize('auto')).toBeNull();
  });

  it('formatArgs always passes [long, short] with matching orientation', () => {
    expect(formatArgs(595.28, 841.89)).toEqual({ format: [841.89, 595.28], orientation: 'p' });
    expect(formatArgs(841.89, 595.28)).toEqual({ format: [841.89, 595.28], orientation: 'l' });
    expect(formatArgs(1008, 612)).toEqual({ format: [1008, 612], orientation: 'l' });
    expect(formatArgs(612, 1008)).toEqual({ format: [1008, 612], orientation: 'p' });
  });

  it('fitInside centers the image and preserves the aspect ratio', () => {
    const f = fitInside(1000, 1400, 559.28, 805.89);
    expect(f.w / f.h).toBeCloseTo(1000 / 1400, 5);
    expect(f.x * 2 + f.w).toBeCloseTo(559.28, 5);
    expect(f.y * 2 + f.h).toBeCloseTo(805.89, 5);
    // Wide image inside a portrait box → width-limited
    const f2 = fitInside(2000, 500, 500, 800);
    expect(f2.w).toBeCloseTo(500, 5);
    expect(f2.h).toBeCloseTo(125, 5);
    expect(f2.y).toBeCloseTo((800 - 125) / 2, 5);
  });

  it('margin and quality helpers resolve with fallbacks', () => {
    expect(marginPt('none')).toBe(0);
    expect(marginPt('small')).toBe(18);
    expect(marginPt('medium')).toBe(36);
    expect(marginPt('bogus')).toBe(0);
    expect(qualitySpec('high').longEdge).toBe(2339);
    expect(qualitySpec('bogus').id).toBe('high');
  });
});
