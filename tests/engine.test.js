import { describe, it, expect } from 'vitest';
import {
  enhanceImage,
  warpPerspective,
  computeWarpSize,
  solveHomography,
  rotateBuffer90CW,
} from '../src/lib/engine.js';

/** Build a synthetic "photo of a document": yellowish paper, shadow gradient,
 *  dark text stripes and a red stamp. Returns RGBA buffer. */
function makeDocPhoto(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      // Illumination: shadow across the page (left 0.55 → right 1.0) + corner vignette
      const u = x / w;
      const v = y / h;
      const illum = 0.58 + 0.42 * u;
      const vign = 1 - 0.18 * Math.hypot(u - 0.5, v - 0.5);
      const k = illum * vign;
      // Yellow paper: R 250, G 244, B 214
      let r = 250 * k;
      let g = 244 * k;
      let b = 214 * k;
      // Text stripes: dark ink rows in the middle of the page
      const inTextZone = x > w * 0.12 && x < w * 0.88;
      if (inTextZone && y > h * 0.2 && y < h * 0.75) {
        const band = Math.floor((y - h * 0.2) / (h * 0.05));
        const inBand = (y - h * 0.2) % (h * 0.05);
        const isLine = band % 2 === 0 && inBand > h * 0.018 && inBand < h * 0.03;
        const stripe = Math.sin(x * 0.45) > -0.2;
        if (isLine && stripe && x < w * (0.3 + 0.55 * ((band * 37) % 10) / 10)) {
          // Blue-ish pen ink
          r = 30 * k;
          g = 50 * k;
          b = 150 * k;
        }
      }
      // Red stamp circle
      const cx = w * 0.72;
      const cy = h * 0.82;
      const d = Math.hypot(x - cx, y - cy);
      if (d < w * 0.07) {
        r = 210 * k;
        g = 30 * k;
        b = 40 * k;
      }
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }
  return data;
}

function stats(data) {
  let min = 255;
  let max = 0;
  let sum = 0;
  let white = 0;
  let dark = 0;
  const n = data.length / 4;
  for (let p = 0; p < data.length; p += 4) {
    const l = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    if (l < min) min = l;
    if (l > max) max = l;
    sum += l;
    if (l > 240) white++;
    if (l < 80) dark++;
  }
  return { min, max, mean: sum / n, whiteFrac: white / n, darkFrac: dark / n };
}

describe('enhanceImage — Crystal Clear (magic)', () => {
  const w = 400;
  const h = 520;
  const src = makeDocPhoto(w, h);

  it('removes the shadow and yellow tint so paper becomes near-white', () => {
    const out = enhanceImage({ data: src, width: w, height: h, filter: 'magic' });
    // A pure paper patch on the dark (left) side of the photo
    const patch = (x0, y0, r) => {
      let s = [0, 0, 0];
      let c = 0;
      for (let y = y0; y < y0 + r; y++)
        for (let x = x0; x < x0 + r; x++) {
          const p = (y * w + x) * 4;
          s[0] += out[p];
          s[1] += out[p + 1];
          s[2] += out[p + 2];
          c++;
        }
      return s.map((v) => v / c);
    };
    const darkSide = patch(4, 30, 14); // was in deep shadow + yellow
    const brightSide = patch(w - 30, 30, 14);
    // Paper must be essentially white on both sides (no shadow, no yellow)
    for (const side of [darkSide, brightSide]) {
      expect(side[0]).toBeGreaterThan(240);
      expect(side[1]).toBeGreaterThan(240);
      expect(side[2]).toBeGreaterThan(235);
      // White balance: channel spread should be tiny
      expect(Math.max(...side) - Math.min(...side)).toBeLessThan(14);
    }
    // Shadow removal: dark side within a few levels of the bright side
    expect(Math.abs(darkSide[0] - brightSide[0])).toBeLessThan(8);
  });

  it('keeps blue ink and the red stamp coloured and dark', () => {
    const out = enhanceImage({ data: src, width: w, height: h, filter: 'magic' });
    // Find the reddest pixel (stamp)
    let bestRed = -1;
    let bestIdx = 0;
    for (let p = 0; p < out.length; p += 4) {
      const redness = out[p] - (out[p + 1] + out[p + 2]) / 2;
      if (redness > bestRed) {
        bestRed = redness;
        bestIdx = p;
      }
    }
    expect(bestRed).toBeGreaterThan(60);
    expect(out[bestIdx + 1]).toBeLessThan(120);

    // Blue ink: bluest pixel should be darker than mid-gray and clearly blue
    let bestBlue = -1;
    let blueIdx = 0;
    for (let p = 0; p < out.length; p += 4) {
      const b = out[p + 2] - (out[p] + out[p + 1]) / 2;
      if (b > bestBlue) {
        bestBlue = b;
        blueIdx = p;
      }
    }
    expect(bestBlue).toBeGreaterThan(40);
    const blueLuma = 0.299 * out[blueIdx] + 0.587 * out[blueIdx + 1] + 0.114 * out[blueIdx + 2];
    expect(blueLuma).toBeLessThan(170);
  });
});

describe('enhanceImage — B&W Document', () => {
  const w = 360;
  const h = 480;
  const src = makeDocPhoto(w, h);

  it('produces crisp two-tone output where paper is white and ink is black', () => {
    const out = enhanceImage({ data: src, width: w, height: h, filter: 'bw' });
    let pureWhite = 0;
    let pureBlack = 0;
    for (let p = 0; p < out.length; p += 4) {
      expect(out[p]).toBe(out[p + 1]);
      expect(out[p + 1]).toBe(out[p + 2]);
      if (out[p] === 255) pureWhite++;
      else if (out[p] === 0) pureBlack++;
    }
    const n = w * h;
    expect(pureWhite / n).toBeGreaterThan(0.6);
    expect(pureBlack / n).toBeGreaterThan(0.02);
    expect((pureWhite + pureBlack) / n).toBe(1);
  });

  it('does not hollow out the solid red stamp (large dark region stays mostly black)', () => {
    const out = enhanceImage({ data: src, width: w, height: h, filter: 'bw' });
    const cx = Math.round(w * 0.72);
    const cy = Math.round(h * 0.82);
    let black = 0;
    let total = 0;
    for (let dy = -10; dy <= 10; dy++) {
      for (let dx = -10; dx <= 10; dx++) {
        const p = ((cy + dy) * w + (cx + dx)) * 4;
        total++;
        if (out[p] === 0) black++;
      }
    }
    expect(black / total).toBeGreaterThan(0.85);
  });
});

describe('enhanceImage — Grayscale & Original', () => {
  const w = 300;
  const h = 300;
  const src = makeDocPhoto(w, h);

  it('grayscale is neutral and shadow-free', () => {
    const out = enhanceImage({ data: src, width: w, height: h, filter: 'gray' });
    for (let p = 0; p < out.length; p += 4) {
      expect(out[p]).toBe(out[p + 1]);
      expect(out[p + 1]).toBe(out[p + 2]);
    }
    const s = stats(out);
    expect(s.whiteFrac).toBeGreaterThan(0.5);
    expect(s.min).toBeLessThan(120);
  });

  it('original leaves pixels untouched without adjustments', () => {
    const out = enhanceImage({ data: src, width: w, height: h, filter: 'original' });
    expect(Array.from(out.slice(0, 400))).toEqual(Array.from(src.slice(0, 400)));
  });

  it('brightness and contrast adjustments change output', () => {
    const base = enhanceImage({ data: src, width: w, height: h, filter: 'original' });
    const bright = enhanceImage({
      data: src,
      width: w,
      height: h,
      filter: 'original',
      adjust: { brightness: 40, contrast: 0, sharpness: 0 },
    });
    expect(stats(bright).mean).toBeGreaterThan(stats(base).mean + 15);
    const contrast = enhanceImage({
      data: src,
      width: w,
      height: h,
      filter: 'original',
      adjust: { brightness: 0, contrast: 60, sharpness: 0 },
    });
    const sb = stats(base);
    const sc = stats(contrast);
    expect(sc.max - sc.min).toBeGreaterThan(sb.max - sb.min);
  });

  it('sharpness only affects edges (flat area stays ~constant)', () => {
    const flat = new Uint8ClampedArray(64 * 64 * 4).fill(180);
    const out = enhanceImage({
      data: flat,
      width: 64,
      height: 64,
      filter: 'original',
      adjust: { brightness: 0, contrast: 0, sharpness: 80 },
    });
    expect(out[0]).toBe(180);
    expect(out[out.length - 2]).toBe(180);
  });
});

describe('warpPerspective', () => {
  // Create an image with 4 distinctly coloured quadrants (red TL, green TR, blue BL, yellow BR)
  function quadImage(w, h) {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const left = x < w / 2;
        const top = y < h / 2;
        let c = [0, 0, 0];
        if (top && left) c = [255, 0, 0];
        else if (top && !left) c = [0, 255, 0];
        else if (!top && left) c = [0, 0, 255];
        else c = [255, 255, 0];
        d[p] = c[0];
        d[p + 1] = c[1];
        d[p + 2] = c[2];
        d[p + 3] = 255;
      }
    }
    return d;
  }

  it('identity warp preserves an unrotated full-frame image', () => {
    const w = 120;
    const h = 80;
    const d = quadImage(w, h);
    const out = warpPerspective({
      data: d,
      width: w,
      height: h,
      corners: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
      maxEdge: 4000,
    });
    expect(out.width).toBe(w);
    expect(out.height).toBe(h);
    // centre pixels of each quadrant keep their colour
    const at = (x, y) => {
      const p = (y * out.width + x) * 4;
      return [out.data[p], out.data[p + 1], out.data[p + 2]];
    };
    expect(at(20, 20)).toEqual([255, 0, 0]);
    expect(at(100, 20)).toEqual([0, 255, 0]);
    expect(at(20, 60)).toEqual([0, 0, 255]);
    expect(at(100, 60)).toEqual([255, 255, 0]);
  });

  it('rotates 90° clockwise correctly', () => {
    const w = 120;
    const h = 80;
    const d = quadImage(w, h);
    const out = warpPerspective({
      data: d,
      width: w,
      height: h,
      corners: null,
      rotation: 90,
      maxEdge: 4000,
    });
    expect(out.width).toBe(h);
    expect(out.height).toBe(w);
    // After 90° CW rotation: TL(red) → TR, TR(green) → BR, BR(yellow) → BL, BL(blue) → TL
    const at = (x, y) => {
      const p = (y * out.width + x) * 4;
      return [out.data[p], out.data[p + 1], out.data[p + 2]];
    };
    expect(at(out.width - 15, 15)).toEqual([255, 0, 0]); // red now top-right
    expect(at(out.width - 15, out.height - 15)).toEqual([0, 255, 0]); // green bottom-right
    expect(at(15, 15)).toEqual([0, 0, 255]); // blue top-left
    expect(at(15, out.height - 15)).toEqual([255, 255, 0]); // yellow bottom-left
  });

  it('rotations are consistent for 0/90/180/270 (composition property)', () => {
    const w = 100;
    const h = 60;
    const d = quadImage(w, h);
    const r0 = warpPerspective({ data: d, width: w, height: h, corners: null, rotation: 0 });
    const r90 = warpPerspective({ data: d, width: w, height: h, corners: null, rotation: 90 });
    const r180 = warpPerspective({ data: d, width: w, height: h, corners: null, rotation: 180 });
    const r270 = warpPerspective({ data: d, width: w, height: h, corners: null, rotation: 270 });
    const rot = rotateBuffer90CW({ data: r90.data, width: r90.width, height: r90.height });
    // rot(90) then 90CW should equal 180
    expect(rot.width).toBe(r180.width);
    expect(rot.height).toBe(r180.height);
    const mid = ((r180.height >> 1) * r180.width + (r180.width >> 1)) * 4;
    // Compare a full row near the top band where colours are solid
    let mismatches = 0;
    for (let x = 10; x < r180.width - 10; x += 7) {
      const p = (10 * r180.width + x) * 4;
      const q = (10 * rot.width + x) * 4;
      if (Math.abs(rot.data[q] - r180.data[p]) > 40) mismatches++;
    }
    expect(mismatches).toBe(0);
    // 270 + 90 = 360 = original dimensions
    const rot270 = rotateBuffer90CW({ data: r270.data, width: r270.width, height: r270.height });
    expect(rot270.width).toBe(r0.width);
    expect(rot270.height).toBe(r0.height);
  });

  it('warps a tilted inner quad to the right aspect and orientation', () => {
    const w = 200;
    const h = 200;
    const d = quadImage(w, h);
    // Select a rotated/tilted inner quad
    const corners = [
      { x: 0.3, y: 0.1 },
      { x: 0.9, y: 0.22 },
      { x: 0.8, y: 0.9 },
      { x: 0.2, y: 0.78 },
    ];
    const out = warpPerspective({ data: d, width: w, height: h, corners, maxEdge: 4000 });
    const avgW = (Math.hypot((0.9 - 0.3) * w, (0.22 - 0.1) * h) + Math.hypot((0.8 - 0.2) * w, (0.9 - 0.78) * h)) / 2;
    const avgH = (Math.hypot((0.2 - 0.3) * w, (0.78 - 0.1) * h) + Math.hypot((0.8 - 0.9) * w, (0.9 - 0.22) * h)) / 2;
    expect(Math.abs(out.width - Math.round(avgW))).toBeLessThanOrEqual(1);
    expect(Math.abs(out.height - Math.round(avgH))).toBeLessThanOrEqual(1);
    // Top-left output pixel comes from the top-left corner region (red quadrant)
    const p = (4 * out.width + 4) * 4;
    expect(out.data[p]).toBeGreaterThan(200);
    expect(out.data[p + 1]).toBeLessThan(40);
    // Top-right output is green
    const q = (4 * out.width + out.width - 5) * 4;
    expect(out.data[q + 1]).toBeGreaterThan(200);
  });

  it('ID card mode enforces landscape & card aspect from a sideways quad', () => {
    const w = 400;
    const h = 600;
    // Portrait selection (card photographed sideways)
    const corners = [
      { x: 0.2, y: 0.1 },
      { x: 0.8, y: 0.1 },
      { x: 0.8, y: 0.6 },
      { x: 0.2, y: 0.6 },
    ];
    const aspect = 85.6 / 53.98;
    const info = computeWarpSize(w, h, corners, { targetAspect: aspect, ensureLandscape: true });
    expect(info.width).toBeGreaterThan(info.height);
    expect(info.width / info.height).toBeCloseTo(aspect, 1);
    // A user rotation by 90° keeps the card landscape (folded to 0/180)
    const info2 = computeWarpSize(w, h, corners, {
      targetAspect: aspect,
      ensureLandscape: true,
      rotation: 90,
    });
    expect(info2.width).toBeGreaterThan(info2.height);
    expect(info2.width / info2.height).toBeCloseTo(aspect, 1);
  });

  it('falls back to full frame for missing corners', () => {
    const w = 50;
    const h = 40;
    const d = new Uint8ClampedArray(w * h * 4).fill(128);
    const out = warpPerspective({ data: d, width: w, height: h, corners: null, maxEdge: 500 });
    expect(out.width).toBe(w);
    expect(out.height).toBe(h);
  });

  it('rejects degenerate quads', () => {
    const d = new Uint8ClampedArray(100 * 100 * 4).fill(255);
    expect(() =>
      warpPerspective({
        data: d,
        width: 100,
        height: 100,
        corners: [
          { x: 0.5, y: 0.5 },
          { x: 0.5, y: 0.5 },
          { x: 0.5, y: 0.5 },
          { x: 0.5, y: 0.5 },
        ],
      }),
    ).toThrow(/too small/i);
  });

  it('solveHomography maps points exactly', () => {
    const from = [
      { x: 0, y: 0 },
      { x: 100, y: 10 },
      { x: 90, y: 120 },
      { x: -5, y: 100 },
    ];
    const to = [
      { x: 0, y: 0 },
      { x: 80, y: 0 },
      { x: 80, y: 60 },
      { x: 0, y: 60 },
    ];
    const h = solveHomography(from, to);
    for (let i = 0; i < 4; i++) {
      const { x, y } = from[i];
      const den = h[6] * x + h[7] * y + 1;
      const X = (h[0] * x + h[1] * y + h[2]) / den;
      const Y = (h[3] * x + h[4] * y + h[5]) / den;
      expect(X).toBeCloseTo(to[i].x, 6);
      expect(Y).toBeCloseTo(to[i].y, 6);
    }
  });
});

import {
  rotateBuffer,
  rotateCornersClockwise,
  rotatePointClockwise,
  defaultCardCorners,
  detectDocumentCorners,
} from '../src/lib/engine.js';

describe('rotateBuffer & corner rotation helpers', () => {
  it('rotateBuffer 90° CW moves TL pixel to TR and is reversible', () => {
    const w = 4;
    const h = 3;
    const d = new Uint8ClampedArray(w * h * 4);
    // paint pixel (0,0) red, (3,0) green
    d[(0 * w + 0) * 4] = 255;
    d[(0 * w + 3) * 4 + 1] = 255;
    const r90 = rotateBuffer({ data: d, width: w, height: h }, 90);
    expect(r90.width).toBe(h);
    expect(r90.height).toBe(w);
    // (0,0) -> (h-1, 0) = (2,0) red
    expect(r90.data[(0 * r90.width + 2) * 4]).toBe(255);
    // (3,0) -> (2,3) green
    expect(r90.data[(3 * r90.width + 2) * 4 + 1]).toBe(255);
    const back = rotateBuffer(r90, 270);
    expect(Array.from(back.data)).toEqual(Array.from(d));
  });

  it('rotateBuffer 0° is identity (same reference), 180° reverses', () => {
    const w = 2;
    const h = 2;
    const d = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255]);
    expect(rotateBuffer({ data: d, width: w, height: h }, 0).data).toBe(d);
    const r180 = rotateBuffer({ data: d, width: w, height: h }, 180);
    expect(Array.from(r180.data.slice(0, 4))).toEqual([255, 255, 0, 255]); // old BR
  });

  it('rotatePointClockwise matches the 90° buffer rotation formula', () => {
    // point (0,0) → (1,0) under 90° CW
    expect(rotatePointClockwise({ x: 0, y: 0 }, 90)).toEqual({ x: 1, y: 0 });
    expect(rotatePointClockwise({ x: 1, y: 0 }, 90)).toEqual({ x: 1, y: 1 });
    expect(rotatePointClockwise({ x: 0.25, y: 0.1 }, 180)).toEqual({ x: 0.75, y: 0.9 });
    expect(rotatePointClockwise({ x: 0.2, y: 0.3 }, 270)).toEqual({ x: 0.3, y: 0.8 });
  });

  it('rotateCornersClockwise keeps TL,TR,BR,BL ordering', () => {
    const c = [
      { x: 0.1, y: 0.2 },
      { x: 0.8, y: 0.2 },
      { x: 0.8, y: 0.7 },
      { x: 0.1, y: 0.7 },
    ];
    const r = rotateCornersClockwise(c, 90);
    // rotated TL (0.1,0.2) → (0.8,0.1) should now be the TR corner (index 1)
    expect(r[1]).toEqual({ x: 0.8, y: 0.1 });
    // rotated TR (0.8,0.2) → (0.8,0.8) should be BR (index 2)
    expect(r[2]).toEqual({ x: 0.8, y: 0.8 });
    // rotating 4× 90° returns to the original ordering
    let x = c;
    for (let i = 0; i < 4; i++) x = rotateCornersClockwise(x, 90);
    for (let i = 0; i < 4; i++) {
      expect(x[i].x).toBeCloseTo(c[i].x, 10);
      expect(x[i].y).toBeCloseTo(c[i].y, 10);
    }
  });

  it('defaultCardCorners fits inside the frame at the card aspect', () => {
    const c = defaultCardCorners(1000, 1000, 85.6 / 53.98);
    const w = (c[1].x - c[0].x) * 1000;
    const h = (c[3].y - c[0].y) * 1000;
    expect(w / h).toBeCloseTo(85.6 / 53.98, 5);
    for (const p of c) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(1);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(1);
    }
    // wide image: card limited by height
    const c2 = defaultCardCorners(2000, 800, 85.6 / 53.98);
    expect(c2[0].y).toBeGreaterThan(0);
  });
});

describe('detectDocumentCorners', () => {
  function docOnTable(w, h, quad) {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        // dark wooden table
        d[p] = 62;
        d[p + 1] = 46;
        d[p + 2] = 36;
        d[p + 3] = 255;
      }
    }
    // Rasterise the quad (even-odd point-in-polygon) as white paper
    const [a, b, c, e] = quad.map((q) => ({ x: q.x * w, y: q.y * h }));
    const poly = [a, b, c, e];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let inside = false;
        for (let i = 0, j = 3; i < 4; j = i++) {
          const xi = poly[i].x;
          const yi = poly[i].y;
          const xj = poly[j].x;
          const yj = poly[j].y;
          const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
          if (intersect) inside = !inside;
        }
        if (inside) {
          const p = (y * w + x) * 4;
          d[p] = 230;
          d[p + 1] = 226;
          d[p + 2] = 205;
        }
      }
    }
    return d;
  }

  it('finds the four corners of a tilted document on a dark table', () => {
    const w = 240;
    const h = 320;
    const truth = [
      { x: 0.12, y: 0.08 },
      { x: 0.9, y: 0.14 },
      { x: 0.86, y: 0.93 },
      { x: 0.08, y: 0.86 },
    ];
    const d = docOnTable(w, h, truth);
    const corners = detectDocumentCorners(d, w, h);
    expect(corners).not.toBeNull();
    for (let i = 0; i < 4; i++) {
      expect(Math.abs(corners[i].x - truth[i].x)).toBeLessThan(0.06);
      expect(Math.abs(corners[i].y - truth[i].y)).toBeLessThan(0.06);
    }
  });

  it('finds a perspective page with shadows, texture and text, and warps without desk borders', () => {
    const w = 320, h = 420;
    const truth = [{x:.17,y:.09},{x:.87,y:.15},{x:.92,y:.89},{x:.09,y:.93}];
    const d = docOnTable(w, h, truth);
    for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
      const i=(y*w+x)*4;
      if (d[i] > 150) {
        const shadow = 35 * (1-x/w) + 12 * y/h;
        const text = y > 100 && y < 320 && x > 85 && x < 250 && y % 21 < 3;
        d[i]=text?30:d[i]-shadow; d[i+1]=text?30:d[i+1]-shadow; d[i+2]=text?30:d[i+2]-shadow;
      } else { const noise=(x*7+y*11)%17; d[i]+=noise; d[i+1]+=noise; d[i+2]+=noise; }
    }
    const corners=detectDocumentCorners(d,w,h);
    expect(corners).not.toBeNull();
    corners.forEach((p,i)=>{ expect(Math.abs(p.x-truth[i].x)).toBeLessThan(.025); expect(Math.abs(p.y-truth[i].y)).toBeLessThan(.025); });
    const out=warpPerspective({data:d,width:w,height:h,corners,maxEdge:400});
    for (const [x,y] of [[3,3],[out.width-4,3],[out.width-4,out.height-4],[3,out.height-4]]) {
      expect(out.data[(y*out.width+x)*4]).toBeGreaterThan(150);
    }
  });

  it('does not claim a page whose outside boundary is clipped by the frame', () => {
    const w=240,h=320;
    const d=docOnTable(w,h,[{x:0,y:.1},{x:.85,y:.1},{x:.85,y:.9},{x:0,y:.9}]);
    expect(detectDocumentCorners(d,w,h)).toBeNull();
  });

  it('returns null for a plain photo (no clear document boundary)', () => {
    const w = 120;
    const h = 120;
    const d = new Uint8ClampedArray(w * h * 4).fill(120);
    for (let i = 0; i < d.length; i += 4) d[i + 3] = 255;
    expect(detectDocumentCorners(d, w, h)).toBeNull();
  });

  it('returns null when the paper fills almost the entire frame', () => {
    const w = 120;
    const h = 120;
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < d.length; i += 4) {
      d[i] = 240;
      d[i + 1] = 238;
      d[i + 2] = 230;
      d[i + 3] = 255;
    }
    expect(detectDocumentCorners(d, w, h)).toBeNull();
  });
});

describe('warpPerspective — WYSIWYG rotation invariant', () => {
  function quadImage(w, h) {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const left = x < w / 2;
        const top = y < h / 2;
        let c = [0, 0, 0];
        if (top && left) c = [255, 0, 0];
        else if (top && !left) c = [0, 255, 0];
        else if (!top && left) c = [0, 0, 255];
        else c = [255, 255, 0];
        d[p] = c[0];
        d[p + 1] = c[1];
        d[p + 2] = c[2];
        d[p + 3] = 255;
      }
    }
    return d;
  }

  it('warp(corners, rot=r) equals rotate(warp(corners, rot=0), r) for r in 0..270', () => {
    const w = 240;
    const h = 180;
    const d = quadImage(w, h);
    const corners = [
      { x: 0.08, y: 0.06 },
      { x: 0.94, y: 0.1 },
      { x: 0.9, y: 0.92 },
      { x: 0.05, y: 0.88 },
    ];
    const base = warpPerspective({ data: d, width: w, height: h, corners, rotation: 0, maxEdge: 4000 });
    for (const r of [90, 180, 270]) {
      const direct = warpPerspective({ data: d, width: w, height: h, corners, rotation: r, maxEdge: 4000 });
      const rotated = rotateBuffer(base, r);
      expect(direct.width).toBe(rotated.width);
      expect(direct.height).toBe(rotated.height);
      let diff = 0;
      let n = 0;
      for (let y = 2; y < direct.height - 2; y += 5) {
        for (let x = 2; x < direct.width - 2; x += 5) {
          const p = (y * direct.width + x) * 4;
          const q = (y * rotated.width + x) * 4;
          if (
            Math.abs(direct.data[p] - rotated.data[q]) > 60 ||
            Math.abs(direct.data[p + 1] - rotated.data[q + 1]) > 60 ||
            Math.abs(direct.data[p + 2] - rotated.data[q + 2]) > 60
          ) {
            diff++;
          }
          n++;
        }
      }
      // Allow a handful of edge-mismatch samples from rounding at quadrant borders
      expect(diff / n).toBeLessThan(0.03);
    }
  });

  it('ID card output is upright: a card-shaped quad with text orientation stays landscape and the aspect is exact', () => {
    const w = 400;
    const h = 300;
    const d = quadImage(w, h);
    const aspect = 85.6 / 53.98;
    // Card-shaped quad (landscape) in the middle of the photo
    const corners = [
      { x: 0.1, y: 0.2 },
      { x: 0.9, y: 0.2 },
      { x: 0.9, y: 0.8 },
      { x: 0.1, y: 0.8 },
    ];
    const out = warpPerspective({
      data: d,
      width: w,
      height: h,
      corners,
      targetAspect: aspect,
      ensureLandscape: true,
    });
    expect(out.width).toBeGreaterThan(out.height);
    expect(out.width / out.height).toBeCloseTo(aspect, 1);
    // Top-left of output = top-left of the quad = red quadrant
    const p = (6 * out.width + 6) * 4;
    expect(out.data[p]).toBeGreaterThan(200);
    expect(out.data[p + 1]).toBeLessThan(60);
    // Top-right of output = green quadrant
    const q = (6 * out.width + out.width - 7) * 4;
    expect(out.data[q + 1]).toBeGreaterThan(200);
  });
});

describe('additional scanner filters', () => {
  it.each(['lighten', 'enhance', 'no-shadow', 'no-handwritten', 'eco', 'clean-white', 'invert'])('%s processes pixels without mutating the source', (filter) => {
    const width = 48, height = 48;
    const data = makeDocPhoto(width, height);
    const before = data.slice();
    const out = enhanceImage({ data, width, height, filter });
    expect(out).toHaveLength(data.length);
    expect(data).toEqual(before);
    expect(out).not.toEqual(before);
    expect(out[3]).toBe(255);
  });
});
