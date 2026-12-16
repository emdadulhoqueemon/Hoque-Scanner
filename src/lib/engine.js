// ============================================================================
// Hoque Scanner — Pixel Processing Engine
// ----------------------------------------------------------------------------
// A fast, dependency-free image enhancement engine built on plain typed arrays
// (no OpenCV / WASM). Every export here is a pure function that can run inside
// a Web Worker (and inside Node for unit tests).
//
// Contents:
//   - enhanceImage()      : real-time scanner filters (Crystal Clear, B&W, Gray, Original)
//   - warpPerspective()   : 4-corner perspective correction (inverse homography, bilinear)
//   - applyAdjustments()  : brightness / contrast / sharpness (unsharp mask)
// ============================================================================

// ---------------------------------------------------------------------------
// Small math helpers
// ---------------------------------------------------------------------------

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

// ---------------------------------------------------------------------------
// 1. Background (paper illumination) estimation
// ---------------------------------------------------------------------------
// Estimates the local paper colour across the page:
//   1. box-average downscale to ~192px (fast, sampled)
//   2. separable max filter ("dilation") — grows bright paper over dark ink
//   3. 3× box blur passes — smooth illumination map
// The map is later sampled bilinearly per pixel.

function boxDownscaleRGB(data, w, h, bw, bh) {
  const fx = w / bw;
  const fy = h / bh;
  const step = Math.max(1, Math.floor(Math.min(fx, fy) / 2));
  const sums = new Float32Array(bw * bh * 3);
  const counts = new Float32Array(bw * bh);

  for (let y = 0; y < h; y += step) {
    const by = Math.min(bh - 1, (y / fy) | 0);
    const rowOff = by * bw;
    const srcRow = y * w * 4;
    for (let x = 0; x < w; x += step) {
      const bx = Math.min(bw - 1, (x / fx) | 0);
      const bi = rowOff + bx;
      const si = srcRow + x * 4;
      sums[bi * 3] += data[si];
      sums[bi * 3 + 1] += data[si + 1];
      sums[bi * 3 + 2] += data[si + 2];
      counts[bi] += 1;
    }
  }

  // Fill empty bins (possible at extreme aspect ratios) with a neutral white.
  const out = new Float32Array(bw * bh * 3);
  for (let i = 0; i < bw * bh; i++) {
    const c = counts[i];
    if (c > 0) {
      const inv = 1 / c;
      out[i * 3] = sums[i * 3] * inv;
      out[i * 3 + 1] = sums[i * 3 + 1] * inv;
      out[i * 3 + 2] = sums[i * 3 + 2] * inv;
    } else {
      out[i * 3] = 245;
      out[i * 3 + 1] = 245;
      out[i * 3 + 2] = 245;
    }
  }
  return out;
}

function maxFilterRGB(src, w, h, radius) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const r = Math.max(1, radius | 0);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = x - r < 0 ? 0 : x - r;
      const x1 = x + r >= w ? w - 1 : x + r;
      let m0 = 0;
      let m1 = 0;
      let m2 = 0;
      for (let k = x0; k <= x1; k++) {
        const i = (row + k) * 3;
        if (src[i] > m0) m0 = src[i];
        if (src[i + 1] > m1) m1 = src[i + 1];
        if (src[i + 2] > m2) m2 = src[i + 2];
      }
      const o = (row + x) * 3;
      tmp[o] = m0;
      tmp[o + 1] = m1;
      tmp[o + 2] = m2;
    }
  }

  // Vertical pass
  for (let y = 0; y < h; y++) {
    const y0 = y - r < 0 ? 0 : y - r;
    const y1 = y + r >= h ? h - 1 : y + r;
    for (let x = 0; x < w; x++) {
      let m0 = 0;
      let m1 = 0;
      let m2 = 0;
      for (let k = y0; k <= y1; k++) {
        const i = (k * w + x) * 3;
        if (tmp[i] > m0) m0 = tmp[i];
        if (tmp[i + 1] > m1) m1 = tmp[i + 1];
        if (tmp[i + 2] > m2) m2 = tmp[i + 2];
      }
      const o = (y * w + x) * 3;
      out[o] = m0;
      out[o + 1] = m1;
      out[o + 2] = m2;
    }
  }
  return out;
}

function boxBlurRGB(src, w, h, radius, passes = 3) {
  const r = Math.max(1, radius | 0);
  let cur = src;
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);

  for (let p = 0; p < passes; p++) {
    // Horizontal: cur -> tmp
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      // initial window [-r, r]
      for (let k = 0; k <= Math.min(r, w - 1); k++) {
        const i = (row + k) * 3;
        s0 += cur[i];
        s1 += cur[i + 1];
        s2 += cur[i + 2];
      }
      for (let x = 0; x < w; x++) {
        const x0 = x - r < 0 ? 0 : x - r;
        const x1 = x + r >= w ? w - 1 : x + r;
        const count = x1 - x0 + 1;
        const o = (row + x) * 3;
        tmp[o] = s0 / count;
        tmp[o + 1] = s1 / count;
        tmp[o + 2] = s2 / count;
        // slide window
        const addX = x + r + 1;
        const remX = x - r;
        if (addX < w) {
          const ai = (row + addX) * 3;
          s0 += cur[ai];
          s1 += cur[ai + 1];
          s2 += cur[ai + 2];
        }
        if (remX >= 0) {
          const ri = (row + remX) * 3;
          s0 -= cur[ri];
          s1 -= cur[ri + 1];
          s2 -= cur[ri + 2];
        }
      }
    }
    // Vertical: tmp -> out
    for (let x = 0; x < w; x++) {
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      for (let k = 0; k <= Math.min(r, h - 1); k++) {
        const i = (k * w + x) * 3;
        s0 += tmp[i];
        s1 += tmp[i + 1];
        s2 += tmp[i + 2];
      }
      for (let y = 0; y < h; y++) {
        const y0 = y - r < 0 ? 0 : y - r;
        const y1 = y + r >= h ? h - 1 : y + r;
        const count = y1 - y0 + 1;
        const o = (y * w + x) * 3;
        out[o] = s0 / count;
        out[o + 1] = s1 / count;
        out[o + 2] = s2 / count;
        const addY = y + r + 1;
        const remY = y - r;
        if (addY < h) {
          const ai = (addY * w + x) * 3;
          s0 += tmp[ai];
          s1 += tmp[ai + 1];
          s2 += tmp[ai + 2];
        }
        if (remY >= 0) {
          const ri = (remY * w + x) * 3;
          s0 -= tmp[ri];
          s1 -= tmp[ri + 1];
          s2 -= tmp[ri + 2];
        }
      }
    }
    // The vertical pass consumed `cur`; results now live in `out`. On the next
    // pass the horizontal pass reads `out` and writes `tmp`, then the vertical
    // pass reads `tmp` and writes `out` again — no aliasing, no copies.
    cur = out;
  }
  return cur;
}

/**
 * Estimate local paper/background illumination (RGB, low-res).
 * Returns { bg, bw, bh, fx, fy } where bg is Float32Array(bw*bh*3).
 */
export function estimateBackground(data, w, h, maxDim = 176) {
  const factor = Math.max(1, Math.max(w, h) / maxDim);
  const bw = Math.max(6, Math.round(w / factor));
  const bh = Math.max(6, Math.round(h / factor));
  const small = boxDownscaleRGB(data, w, h, bw, bh);
  const minSide = Math.min(bw, bh);
  // Dilation just needs to bridge text strokes / small stamps (a few pixels at
  // this resolution) so ink does not drag the paper estimate down. Keeping it
  // small also stops shadowy corners from borrowing brightness from brighter
  // neighbours, which keeps illumination normalisation accurate edge-to-edge.
  const dilateR = Math.max(2, Math.round(minSide * 0.03));
  const blurredR = Math.max(2, Math.round(minSide * 0.045));
  const dilated = maxFilterRGB(small, bw, bh, dilateR);
  const bg = boxBlurRGB(dilated, bw, bh, blurredR, 3);
  return { bg, bw, bh, fx: w / bw, fy: h / bh };
}

/** Precompute bilinear sampling tables for the background map. */
function buildBilinearTables(bgInfo) {
  const { bw, bh, fx, fy } = bgInfo;
  const xs = [];
  for (let x = 0; x < bw; x++) xs.push(x);
  return { bw, bh, fx, fy };
}

function sampleBgLuma(bgInfo, X, Y) {
  // X, Y are precomputed bilinear corner info
  const { bg, bw } = bgInfo;
  const { x0, x1, tx, y0, y1, ty } = X;
  const i00 = (y0 * bw + x0) * 3;
  const i10 = (y0 * bw + x1) * 3;
  const i01 = (y1 * bw + x0) * 3;
  const i11 = (y1 * bw + x1) * 3;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  const r = bg[i00] * w00 + bg[i10] * w10 + bg[i01] * w01 + bg[i11] * w11;
  const g = bg[i00 + 1] * w00 + bg[i10 + 1] * w10 + bg[i01 + 1] * w01 + bg[i11 + 1] * w11;
  const b = bg[i00 + 2] * w00 + bg[i10 + 2] * w10 + bg[i01 + 2] * w01 + bg[i11 + 2] * w11;
  return { r, g, b, l: 0.299 * r + 0.587 * g + 0.114 * b };
}

// ---------------------------------------------------------------------------
// 2. Adjustments: brightness / contrast / sharpness
// ---------------------------------------------------------------------------

function buildLut(brightness, contrast) {
  const lut = new Uint8ClampedArray(256);
  const c = clamp(contrast, -100, 100);
  // contrast -100 => flat gray, 0 => 1x, +100 => 2.2x
  const cf = c >= 0 ? 1 + (c / 100) * 1.2 : 1 + c / 100;
  const b = (clamp(brightness, -100, 100) / 100) * 90;
  for (let i = 0; i < 256; i++) {
    lut[i] = Math.round((i - 128) * cf + 128 + b);
  }
  return lut;
}

function hasAdjust(adjust) {
  if (!adjust) return false;
  return Boolean(adjust.brightness || adjust.contrast || adjust.sharpness);
}

/** Unsharp mask on luma, applied equally to R/G/B to avoid colour fringing. */
function unsharpRGB(data, w, h, amount) {
  const n = w * h;
  const luma = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    luma[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  // Horizontal 3-tap blur → tmp ; Vertical 3-tap blur → blur
  const tmp = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const l = luma[row + (x > 0 ? x - 1 : 0)];
      const c = luma[row + x];
      const r = luma[row + (x < w - 1 ? x + 1 : w - 1)];
      tmp[row + x] = (l + 2 * c + r) * 0.25;
    }
  }
  const blur = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const up = (y > 0 ? y - 1 : 0) * w;
    const dn = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      blur[row + x] = (tmp[up + x] + 2 * tmp[row + x] + tmp[dn + x]) * 0.25;
    }
  }
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const delta = (luma[i] - blur[i]) * amount;
    if (delta > 0.25 || delta < -0.25) {
      const r = data[p] + delta;
      const g = data[p + 1] + delta;
      const b = data[p + 2] + delta;
      data[p] = r < 0 ? 0 : r > 255 ? 255 : r;
      data[p + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      data[p + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
  }
}

function unsharpGray(gray, w, h, amount) {
  const n = w * h;
  const tmp = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const l = gray[row + (x > 0 ? x - 1 : 0)];
      const c = gray[row + x];
      const r = gray[row + (x < w - 1 ? x + 1 : w - 1)];
      tmp[row + x] = (l + 2 * c + r) * 0.25;
    }
  }
  const blur = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const up = (y > 0 ? y - 1 : 0) * w;
    const dn = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      blur[row + x] = (tmp[up + x] + 2 * tmp[row + x] + tmp[dn + x]) * 0.25;
    }
  }
  for (let i = 0; i < n; i++) {
    gray[i] = gray[i] + (gray[i] - blur[i]) * amount;
  }
}

/** Apply brightness / contrast / sharpness in place on an RGBA buffer. */
export function applyAdjustments(data, w, h, adjust) {
  const brightness = adjust?.brightness || 0;
  const contrast = adjust?.contrast || 0;
  const sharpness = adjust?.sharpness || 0;

  if (brightness || contrast) {
    const lut = buildLut(brightness, contrast);
    const n = w * h * 4;
    for (let p = 0; p < n; p += 4) {
      data[p] = lut[data[p]];
      data[p + 1] = lut[data[p + 1]];
      data[p + 2] = lut[data[p + 2]];
    }
  }
  if (sharpness > 0) {
    unsharpRGB(data, w, h, (clamp(sharpness, 0, 100) / 100) * 1.5);
  }
  return data;
}

// ---------------------------------------------------------------------------
// 3. Filters
// ---------------------------------------------------------------------------

/** "Crystal Clear Scan" (Magic Color): illumination-normalised, vivid colour. */
function filterMagic(data, w, h, adjust) {
  const bgInfo = estimateBackground(data, w, h);
  const { bg, bw, bh, fx, fy } = bgInfo;

  // Bilinear sampling tables
  const xIdx0 = new Int32Array(w);
  const xIdx1 = new Int32Array(w);
  const xT = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const lx = clamp((x + 0.5) / fx - 0.5, 0, bw - 1);
    const x0 = Math.floor(lx);
    xIdx0[x] = x0;
    xIdx1[x] = Math.min(bw - 1, x0 + 1);
    xT[x] = lx - x0;
  }

  const WHITE = 247;
  const BP = 5;
  const WP = 238;
  const LEVEL = 255 / (WP - BP);
  const SAT = 1.14;

  for (let y = 0; y < h; y++) {
    const ly = clamp((y + 0.5) / fy - 0.5, 0, bh - 1);
    const y0 = Math.floor(ly);
    const y1 = Math.min(bh - 1, y0 + 1);
    const ty = ly - y0;
    const rowA = y0 * bw;
    const rowB = y1 * bw;
    const rowOff = y * w * 4;

    for (let x = 0; x < w; x++) {
      const x0 = xIdx0[x];
      const x1 = xIdx1[x];
      const tx = xT[x];
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const a = (rowA + x0) * 3;
      const b = (rowA + x1) * 3;
      const c = (rowB + x0) * 3;
      const d = (rowB + x1) * 3;
      const br = bg[a] * w00 + bg[b] * w10 + bg[c] * w01 + bg[d] * w11;
      const bgG = bg[a + 1] * w00 + bg[b + 1] * w10 + bg[c + 1] * w01 + bg[d + 1] * w11;
      const bb = bg[a + 2] * w00 + bg[b + 2] * w10 + bg[c + 2] * w01 + bg[d + 2] * w11;
      const lBg = 0.299 * br + 0.587 * bgG + 0.114 * bb;

      const p = rowOff + x * 4;
      const r = data[p];
      const g = data[p + 1];
      const bl = data[p + 2];
      const lSrc = 0.299 * r + 0.587 * g + 0.114 * bl;

      // Blend factor: lift paper / shadows fully, keep dark coloured content
      // (photos, ink, stamps) closer to the source so colours stay vivid.
      const ratioLuma = lSrc / (lBg > 16 ? lBg : 16);
      const t = smoothstep(0.42, 0.78, ratioLuma);

      let rr = WHITE / (br > 16 ? br : 16);
      let rg = WHITE / (bgG > 16 ? bgG : 16);
      let rb = WHITE / (bb > 16 ? bb : 16);
      rr = rr > 3.4 ? 3.4 : rr < 1 ? 1 : rr;
      rg = rg > 3.4 ? 3.4 : rg < 1 ? 1 : rg;
      rb = rb > 3.4 ? 3.4 : rb < 1 ? 1 : rb;
      rr = 1 + (rr - 1) * t;
      rg = 1 + (rg - 1) * t;
      rb = 1 + (rb - 1) * t;

      let nr = (r * rr - BP) * LEVEL;
      let ng = (g * rg - BP) * LEVEL;
      let nb = (bl * rb - BP) * LEVEL;
      nr = nr < 0 ? 0 : nr > 255 ? 255 : nr;
      ng = ng < 0 ? 0 : ng > 255 ? 255 : ng;
      nb = nb < 0 ? 0 : nb > 255 ? 255 : nb;

      // Slight saturation boost for vivid stamps / ink / photos
      const nl = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      nr = nl + (nr - nl) * SAT;
      ng = nl + (ng - nl) * SAT;
      nb = nl + (nb - nl) * SAT;

      data[p] = nr;
      data[p + 1] = ng;
      data[p + 2] = nb;
    }
  }

  if (hasAdjust(adjust)) applyAdjustments(data, w, h, adjust);
  return data;
}

/** Normalised grayscale (luma only) shared by Gray and B&W filters. */
function normalizedGray(data, w, h) {
  const n = w * h;
  const bgInfo = estimateBackground(data, w, h);
  const { bg, bw, bh, fx, fy } = bgInfo;
  const gray = new Float32Array(n);

  const xIdx0 = new Int32Array(w);
  const xIdx1 = new Int32Array(w);
  const xT = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const lx = clamp((x + 0.5) / fx - 0.5, 0, bw - 1);
    const x0 = Math.floor(lx);
    xIdx0[x] = x0;
    xIdx1[x] = Math.min(bw - 1, x0 + 1);
    xT[x] = lx - x0;
  }

  const WHITE = 248;
  const BP = 4;
  const WP = 240;
  const LEVEL = 255 / (WP - BP);

  for (let y = 0; y < h; y++) {
    const ly = clamp((y + 0.5) / fy - 0.5, 0, bh - 1);
    const y0 = Math.floor(ly);
    const y1 = Math.min(bh - 1, y0 + 1);
    const ty = ly - y0;
    const rowA = y0 * bw;
    const rowB = y1 * bw;
    const rowOff = y * w * 4;
    const grow = y * w;

    for (let x = 0; x < w; x++) {
      const x0 = xIdx0[x];
      const x1 = xIdx1[x];
      const tx = xT[x];
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const a = (rowA + x0) * 3;
      const b = (rowA + x1) * 3;
      const c = (rowB + x0) * 3;
      const d = (rowB + x1) * 3;
      const br = bg[a] * w00 + bg[b] * w10 + bg[c] * w01 + bg[d] * w11;
      const bgG = bg[a + 1] * w00 + bg[b + 1] * w10 + bg[c + 1] * w01 + bg[d + 1] * w11;
      const bb = bg[a + 2] * w00 + bg[b + 2] * w10 + bg[c + 2] * w01 + bg[d + 2] * w11;
      const lBg = 0.299 * br + 0.587 * bgG + 0.114 * bb;

      const p = rowOff + x * 4;
      const lSrc = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      const ratioLuma = lSrc / (lBg > 16 ? lBg : 16);
      const t = smoothstep(0.42, 0.78, ratioLuma);
      let r = WHITE / (lBg > 16 ? lBg : 16);
      r = r > 3.4 ? 3.4 : r < 1 ? 1 : r;
      r = 1 + (r - 1) * t;
      gray[grow + x] = (lSrc * r - BP) * LEVEL;
    }
  }
  return gray;
}

/** "Grayscale Clean": neutral gray with shadow-free paper. */
function filterGray(data, w, h, adjust) {
  const gray = normalizedGray(data, w, h);
  const n = w * h;

  const brightness = adjust?.brightness || 0;
  const contrast = adjust?.contrast || 0;
  const sharpness = adjust?.sharpness || 0;

  if (sharpness > 0) unsharpGray(gray, w, h, (clamp(sharpness, 0, 100) / 100) * 1.5);
  const lut = buildLut(brightness, contrast);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    let v = gray[i];
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    const o = lut[v | 0];
    data[p] = o;
    data[p + 1] = o;
    data[p + 2] = o;
  }
  return data;
}

/** "B&W Document": illumination-normalised adaptive threshold via integral image. */
function filterBW(data, w, h, adjust) {
  const gray = normalizedGray(data, w, h);
  const n = w * h;

  const brightness = adjust?.brightness || 0;
  const contrast = adjust?.contrast || 0;
  const sharpness = adjust?.sharpness || 0;

  if (sharpness > 0) unsharpGray(gray, w, h, (clamp(sharpness, 0, 100) / 100) * 1.5);

  // Brightness / contrast on gray, then quantise to Uint8
  const g8 = new Uint8Array(n);
  const lut = brightness || contrast ? buildLut(brightness, contrast) : null;
  for (let i = 0; i < n; i++) {
    let v = gray[i];
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    g8[i] = lut ? lut[v | 0] : v | 0;
  }

  // Integral image (summed-area table)
  const iw = w + 1;
  const integ = new Uint32Array(iw * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const srcRow = y * w;
    const prevRow = y * iw;
    const curRow = (y + 1) * iw;
    for (let x = 0; x < w; x++) {
      rowSum += g8[srcRow + x];
      integ[curRow + x + 1] = integ[prevRow + x + 1] + rowSum;
    }
  }

  const minSide = Math.min(w, h);
  let radius = Math.round(minSide / 26);
  if (radius < 11) radius = 11;
  if (radius > 90) radius = 90;

  // Threshold: pixel is ink when it is meaningfully darker than local mean.
  const K = 0.9; // pixel < mean * K  → ink
  const C = 8; // minimum absolute margin (noise guard)

  for (let y = 0; y < h; y++) {
    const y0 = y - radius < 0 ? 0 : y - radius;
    const y1 = y + radius + 1 > h ? h : y + radius + 1;
    const row0 = y0 * iw;
    const row1 = y1 * iw;
    const outRow = y * w * 4;
    const gRow = y * w;
    const height = y1 - y0;
    for (let x = 0; x < w; x++) {
      const x0 = x - radius < 0 ? 0 : x - radius;
      const x1 = x + radius + 1 > w ? w : x + radius + 1;
      const sum = integ[row1 + x1] - integ[row0 + x1] - integ[row1 + x0] + integ[row0 + x0];
      const mean = sum / (height * (x1 - x0));
      let thr = mean * K;
      if (mean - thr < C) thr = mean - C;
      const v = g8[gRow + x];
      // Inside large dark areas (photos, solid fills, stamps) the local mean
      // itself is dark — keep those pixels solid black instead of hollowing
      // them out, which a purely local threshold would do.
      const ink = v < thr || (mean < 105 && v < 128);
      const o = ink ? 0 : 255;
      const p = outRow + x * 4;
      data[p] = o;
      data[p + 1] = o;
      data[p + 2] = o;
    }
  }
  return data;
}

// Normalize the estimated paper illumination per channel without changing ink hue.
function normalizeLighting(data, w, h) {
  const { bg, bw, bh, fx, fy } = estimateBackground(data, w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = clamp(Math.floor(x / fx), 0, bw - 1), gy = clamp(Math.floor(y / fy), 0, bh - 1);
    const b = (gy * bw + gx) * 3, p = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) data[p+c] = clamp(data[p+c] * Math.min(2.5, 240 / Math.max(24, bg[b+c])), 0, 255);
  }
  return data;
}
function filterLighten(data, w, h, adjust) {
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) {
    const v = data[i+c] / 255; data[i+c] = 255 * Math.pow(v, .78);
  }
  if (hasAdjust(adjust)) applyAdjustments(data, w, h, adjust);
  return data;
}
function filterEnhance(data, w, h, adjust) {
  normalizeLighting(data, w, h);
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i+c] = clamp((data[i+c]-128)*1.12+130, 0, 255);
  unsharpRGB(data, w, h, .45);
  if (hasAdjust(adjust)) applyAdjustments(data, w, h, adjust);
  return data;
}
function filterNoHandwritten(data, w, h, adjust) {
  normalizeLighting(data, w, h);
  for (let i = 0; i < data.length; i += 4) {
    const r=data[i], g=data[i+1], b=data[i+2], l=.299*r+.587*g+.114*b;
    const colored = Math.max(r,g,b)-Math.min(r,g,b) > 28 && l > 75;
    const faint = l > 125 && l < 225;
    if (colored || faint) for (let c=0;c<3;c++) data[i+c] = Math.round(data[i+c]*.2+255*.8);
  }
  if (hasAdjust(adjust)) applyAdjustments(data,w,h,adjust);
  return data;
}
function filterEco(data, w, h, adjust) {
  filterGray(data,w,h,adjust);
  for (let i=0;i<data.length;i+=4) { const v=data[i] > 190 ? 255 : Math.min(255, Math.round(data[i] * .8 + 48)); data[i]=data[i+1]=data[i+2]=v; }
  return data;
}

/**
 * Enhance an RGBA buffer with a scanner filter and manual adjustments.
 * Returns a NEW Uint8ClampedArray (input is not mutated).
 *
 * @param {{data: Uint8ClampedArray, width: number, height: number, filter?: string, adjust?: object}} opts
 */
export function enhanceImage({ data, width, height, filter = 'magic', adjust = null }) {
  const w = width | 0;
  const h = height | 0;
  const out = new Uint8ClampedArray(data);
  const adj = adjust || {};

  switch (filter) {
    case 'invert':
      for (let i = 0; i < out.length; i += 4) { out[i] = 255-out[i]; out[i+1] = 255-out[i+1]; out[i+2] = 255-out[i+2]; }
      if (hasAdjust(adj)) applyAdjustments(out, w, h, adj);
      return out;
    case 'clean-white':
      normalizeLighting(out, w, h);
      for (let i = 0; i < out.length; i += 4) { const l = .299*out[i]+.587*out[i+1]+.114*out[i+2]; if (l > 195) { out[i] = out[i+1] = out[i+2] = 255; } }
      if (hasAdjust(adj)) applyAdjustments(out, w, h, adj);
      return out;
    case 'lighten': return filterLighten(out, w, h, adj);
    case 'enhance': return filterEnhance(out, w, h, adj);
    case 'no-shadow': normalizeLighting(out, w, h); if (hasAdjust(adj)) applyAdjustments(out, w, h, adj); return out;
    case 'no-handwritten': return filterNoHandwritten(out, w, h, adj);
    case 'eco': return filterEco(out, w, h, adj);
    case 'magic':
      return filterMagic(out, w, h, adj);
    case 'bw':
      return filterBW(out, w, h, adj);
    case 'gray':
      return filterGray(out, w, h, adj);
    case 'original':
    default:
      if (hasAdjust(adj)) applyAdjustments(out, w, h, adj);
      return out;
  }
}

// ---------------------------------------------------------------------------
// 4. Perspective warp (4-corner crop)
// ---------------------------------------------------------------------------

/** Solve an n×n linear system with partial pivoting. */
function solveLinear(A, b) {
  const n = b.length;
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    }
    if (piv !== col) {
      const tmpA = A[piv];
      A[piv] = A[col];
      A[col] = tmpA;
      const tb = b[piv];
      b[piv] = b[col];
      b[col] = tb;
    }
    const d = A[col][col] || 1e-12;
    for (let r = col + 1; r < n; r++) {
      const f = A[r][col] / d;
      if (f === 0) continue;
      for (let c = col; c < n; c++) A[r][c] -= f * A[col][c];
      b[r] -= f * b[col];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < n; c++) s -= A[r][c] * x[c];
    x[r] = s / (A[r][r] || 1e-12);
  }
  return x;
}

/**
 * Compute homography H (3×3, h22 = 1) mapping `from` points → `to` points.
 * Each point: {x, y}. Returns flat array [a,b,c,d,e,f,g,h].
 */
export function solveHomography(from, to) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i];
    const X = to[i].x;
    const Y = to[i].y;
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]);
    b.push(X);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]);
    b.push(Y);
  }
  const h = solveLinear(A, b);
  return h;
}

function matMul3(m1, m2) {
  // 3×3 row-major multiply (m1 · m2)
  const out = new Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = m1[r * 3] * m2[c] + m1[r * 3 + 1] * m2[3 + c] + m1[r * 3 + 2] * m2[6 + c];
    }
  }
  return out;
}

/**
 * Geometry of the warped output for a set of normalised corners.
 *
 * Invariant: the output equals  Rot_r( warp_quad(source) )  — i.e. exactly the
 * framing the user sees in the crop view, which displays the image rotated
 * clockwise by `rotation` (corners are expressed in SOURCE space).
 *
 * Modes:
 *  - Documents: the warp rect follows the quad's source-space width/height;
 *    the user rotation is applied on top. Output = display framing.
 *  - ID cards (targetAspect + ensureLandscape): the output is forced to the
 *    card aspect and kept landscape. If the framed quad appears sideways in
 *    the current display rotation, an extra 90° is applied so the card lands
 *    upright and landscape without ever stretching it.
 *
 * Returns { width, height, rotation, scale } in final (post-rotation) pixels.
 */
export function computeWarpSize(width, height, corners, opts = {}) {
  const { targetAspect = null, ensureLandscape = false, rotation = 0, maxEdge = 2600, smartEdges = false } = opts;
  const quad = corners && corners.length === 4 ? corners : null;
  const userRot = (((Math.round(rotation / 90) * 90) % 360) + 360) % 360;

  let avgW;
  let avgH;
  if (quad) {
    const [tl, tr, br, bl] = quad.map((c) => ({
      x: clamp(c.x, 0, 1) * width,
      y: clamp(c.y, 0, 1) * height,
    }));
    const widths = [dist(tl.x, tl.y, tr.x, tr.y), dist(bl.x, bl.y, br.x, br.y)];
    const heights = [dist(tl.x, tl.y, bl.x, bl.y), dist(tr.x, tr.y, br.x, br.y)];
    avgW = smartEdges && !targetAspect ? Math.max(...widths) : (widths[0] + widths[1]) / 2;
    avgH = smartEdges && !targetAspect ? Math.max(...heights) : (heights[0] + heights[1]) / 2;
  } else {
    avgW = width;
    avgH = height;
  }

  let pw;
  let ph;
  let finalRot = userRot;

  if (targetAspect && ensureLandscape) {
    // Quad dimensions as seen in the rotated display
    const swapR = userRot === 90 || userRot === 270;
    const Wd = swapR ? avgH : avgW;
    const Hd = swapR ? avgW : avgH;
    let r = userRot;
    let L; // card width in display pixels
    if (Wd >= Hd) {
      L = Wd;
    } else {
      // Sideways in this display rotation → auto-rotate 90° more
      r = (r + 90) % 360;
      L = Hd;
    }
    const swapFinal = r === 90 || r === 270;
    // Pre-rotation rect such that Rot_r(rect) = (L, L / aspect)
    pw = swapFinal ? L / targetAspect : L;
    ph = swapFinal ? L : L / targetAspect;
    finalRot = r;
  } else {
    if (targetAspect) {
      pw = avgW;
      ph = avgW / targetAspect;
    } else {
      pw = avgW;
      ph = avgH;
    }
  }

  const swap = finalRot === 90 || finalRot === 270;
  const fw = swap ? ph : pw;
  const fh = swap ? pw : ph;
  const s = Math.min(1, maxEdge / Math.max(fw, fh));
  return {
    width: Math.max(1, Math.round(fw * s)),
    height: Math.max(1, Math.round(fh * s)),
    rotation: finalRot,
    scale: s,
  };
}

/**
 * Perspective-warp a quadrilateral from the source image into a flat
 * rectangle. Corners are normalised (0..1) in order: TL, TR, BR, BL.
 *
 * @param {object} opts
 * @param {Uint8ClampedArray} opts.data RGBA source
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {Array<{x:number,y:number}>} [opts.corners] normalised TL,TR,BR,BL (null = full frame)
 * @param {number} [opts.rotation] clockwise rotation (0/90/180/270)
 * @param {number|null} [opts.targetAspect] e.g. ID card aspect (width/height)
 * @param {boolean} [opts.ensureLandscape]
 * @param {number} [opts.maxEdge]
 * @returns {{data: Uint8ClampedArray, width: number, height: number}}
 */
export function trimQuad(corners, amount = .008) {
  if (!corners || corners.length !== 4) return corners;
  const center = corners.reduce((a,p) => ({x:a.x+p.x/4,y:a.y+p.y/4}), {x:0,y:0});
  return corners.map(p => ({x:p.x+(center.x-p.x)*amount,y:p.y+(center.y-p.y)*amount}));
}

export function warpPerspective({
  data,
  width,
  height,
  corners,
  rotation = 0,
  targetAspect = null,
  ensureLandscape = false,
  maxEdge = 2600,
  trim = false,
}) {
  const quad = corners && corners.length === 4 ? (trim ? trimQuad(corners) : corners) : null;
  const info = computeWarpSize(width, height, quad, {
    targetAspect,
    ensureLandscape,
    rotation,
    maxEdge,
    smartEdges: trim,
  });
  const outW = info.width;
  const outH = info.height;
  const rot = info.rotation;
  const swap = rot === 90 || rot === 270;

  // Pre-rotation rectangle in output pixels (exactly consistent with outW/outH)
  const pw = swap ? outH : outW;
  const ph = swap ? outW : outH;

  const src = (
    quad || [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ]
  ).map((c) => ({
    x: clamp(c.x, 0, 1) * width,
    y: clamp(c.y, 0, 1) * height,
  }));
  const [tl, tr, br, bl] = src;

  // Reject degenerate quads
  const area =
    Math.abs(
      tl.x * tr.y - tr.x * tl.y +
        (tr.x * br.y - br.x * tr.y) +
        (br.x * bl.y - bl.x * br.y) +
        (bl.x * tl.y - tl.x * bl.y),
    ) / 2;
  if (area < 16) throw new Error('Crop area is too small. Drag the corners to select the document.');
  const minEdge = Math.min(
    dist(tl.x, tl.y, tr.x, tr.y),
    dist(tr.x, tr.y, br.x, br.y),
    dist(br.x, br.y, bl.x, bl.y),
    dist(bl.x, bl.y, tl.x, tl.y),
  );
  if (minEdge < 4) throw new Error('Crop area is too small. Drag the corners to select the document.');

  // Homography: destination (pre-rotation rect) → source image
  const dstPts = [
    { x: 0, y: 0 },
    { x: pw, y: 0 },
    { x: pw, y: ph },
    { x: 0, y: ph },
  ];
  const H = solveHomography(dstPts, src); // [a,b,c,d,e,f,g,h]

  // Rotation matrix T: final pixel (fx,fy) → pre-rotation point (px,py)
  let T;
  if (rot === 0) {
    T = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  } else if (rot === 90) {
    // final = (ph - py, px)  →  pre = (fy, ph - fx)
    T = [0, 1, 0, -1, 0, ph, 0, 0, 1];
  } else if (rot === 180) {
    // pre = (pw - fx, ph - fy)
    T = [-1, 0, pw, 0, -1, ph, 0, 0, 1];
  } else {
    // 270°: final = (py, pw - px)  →  pre = (pw - fy, fx)
    T = [0, -1, pw, 1, 0, 0, 0, 0, 1];
  }
  const M = matMul3([H[0], H[1], H[2], H[3], H[4], H[5], H[6], H[7], 1], T);

  const a = M[0];
  const b = M[1];
  const c = M[2];
  const d = M[3];
  const e = M[4];
  const f = M[5];
  const g = M[6];
  const h = M[7];

  const out = new Uint8ClampedArray(outW * outH * 4);
  const maxX = width - 1;
  const maxY = height - 1;

  for (let y = 0; y < outH; y++) {
    const Y = y + 0.5;
    // Incremental evaluation across x (pixel centres), step 1
    let nU = a * 0.5 + b * Y + c;
    let nV = d * 0.5 + e * Y + f;
    let den = g * 0.5 + h * Y + 1;
    const outRow = y * outW * 4;
    for (let x = 0; x < outW; x++) {
      const inv = den === 0 ? 0 : 1 / den;
      let u = nU * inv - 0.5;
      let v = nV * inv - 0.5;
      nU += a;
      nV += d;
      den += g;

      if (u < 0) u = 0;
      else if (u > maxX) u = maxX;
      if (v < 0) v = 0;
      else if (v > maxY) v = maxY;

      const x0 = u | 0;
      const y0 = v | 0;
      const x1 = x0 < maxX ? x0 + 1 : maxX;
      const y1 = y0 < maxY ? y0 + 1 : maxY;
      const tx = u - x0;
      const ty = v - y0;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;

      const p = outRow + x * 4;
      out[p] = data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11;
      out[p + 1] = data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11;
      out[p + 2] = data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11;
      out[p + 3] = 255;
    }
  }
  return { data: out, width: outW, height: outH };
}

// ---------------------------------------------------------------------------
// 5. Utility filters used by tooling / tests
// ---------------------------------------------------------------------------

/** Rotate an RGBA buffer by 90° clockwise. */
export function rotateBuffer90CW({ data, width, height }) {
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const nx = height - 1 - y;
      const ny = x;
      const di = (ny * height + nx) * 4;
      out[di] = data[si];
      out[di + 1] = data[si + 1];
      out[di + 2] = data[si + 2];
      out[di + 3] = data[si + 3];
    }
  }
  return { data: out, width: height, height: width };
}

/** Mirror an RGBA buffer horizontally. */
export function flipHorizontal({ data, width, height }) {
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const di = (y * width + (width - 1 - x)) * 4;
      out[di] = data[si];
      out[di + 1] = data[si + 1];
      out[di + 2] = data[si + 2];
      out[di + 3] = data[si + 3];
    }
  }
  return { data: out, width, height };
}

// ---------------------------------------------------------------------------
// 6. Rotation helpers (display-space <-> source-space) & auto-detection
// ---------------------------------------------------------------------------

/**
 * Rotate an RGBA buffer clockwise by 0/90/180/270 degrees.
 * Returns the same object when deg is 0 (no copy).
 */
export function rotateBuffer({ data, width, height }, degrees) {
  const d = (((Math.round(degrees / 90) * 90) % 360) + 360) % 360;
  if (d === 0) return { data, width, height };
  const out = new Uint8ClampedArray(data.length);
  if (d === 90) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const si = (y * width + x) * 4;
        const di = (x * height + (height - 1 - y)) * 4;
        out[di] = data[si];
        out[di + 1] = data[si + 1];
        out[di + 2] = data[si + 2];
        out[di + 3] = data[si + 3];
      }
    }
    return { data: out, width: height, height: width };
  }
  if (d === 180) {
    const n = width * height;
    for (let i = 0; i < n; i++) {
      const si = i * 4;
      const di = (n - 1 - i) * 4;
      out[di] = data[si];
      out[di + 1] = data[si + 1];
      out[di + 2] = data[si + 2];
      out[di + 3] = data[si + 3];
    }
    return { data: out, width, height };
  }
  // 270° clockwise = 90° counter-clockwise
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const di = ((width - 1 - x) * height + y) * 4;
      out[di] = data[si];
      out[di + 1] = data[si + 1];
      out[di + 2] = data[si + 2];
      out[di + 3] = data[si + 3];
    }
  }
  return { data: out, width: height, height: width };
}

/** Rotate a normalised point clockwise by `deg` (multiples of 90). */
export function rotatePointClockwise(p, deg) {
  const d = (((Math.round(deg / 90) * 90) % 360) + 360) % 360;
  if (d === 0) return { x: p.x, y: p.y };
  if (d === 90) return { x: 1 - p.y, y: p.x };
  if (d === 180) return { x: 1 - p.x, y: 1 - p.y };
  return { x: p.y, y: 1 - p.x };
}

/** Rotate a set of normalised corners clockwise, keeping [TL,TR,BR,BL] order. */
export function rotateCornersClockwise(corners, deg) {
  const d = (((Math.round(deg / 90) * 90) % 360) + 360) % 360;
  const mapped = corners.map((c) => rotatePointClockwise(c, d));
  if (d === 0) return mapped;
  // After a clockwise rotation the old TL moves to TR, so the new TL is the
  // mapped old BL. Re-index to keep [TL, TR, BR, BL] order.
  const shift = d / 90;
  return mapped.map((_, i) => mapped[(i + 4 - shift) % 4]);
}

/** Default crop for a regular document: the full frame with a tiny edge trim. */
export function defaultDocCorners(inset = 0.015) {
  return [
    { x: inset, y: inset },
    { x: 1 - inset, y: inset },
    { x: 1 - inset, y: 1 - inset },
    { x: inset, y: 1 - inset },
  ];
}

/** Default crop for an ID card: a centred card-aspect rectangle. */
export function defaultCardCorners(width, height, aspect = 85.6 / 53.98) {
  // Work in pixel space, then normalise.
  const W = width;
  const H = height;
  let cw = W * 0.8;
  let ch = cw / aspect;
  if (ch > H * 0.75) {
    ch = H * 0.75;
    cw = ch * aspect;
  }
  const x0 = (W - cw) / 2;
  const y0 = (H - ch) / 2;
  return [
    { x: x0 / W, y: y0 / H },
    { x: (x0 + cw) / W, y: y0 / H },
    { x: (x0 + cw) / W, y: (y0 + ch) / H },
    { x: x0 / W, y: (y0 + ch) / H },
  ];
}

/**
 * Detect a bright page against a darker surface. Multiple luminance thresholds
 * produce connected contours; a convex quadrilateral and two-scale boundary
 * contrast reject text blocks and weak/partial outlines. Returns null when the
 * complete outer boundary is uncertain so the user can adjust it manually.
 */
export function detectDocumentCorners(data, width, height, { centerWeighted = false, focusPoint = null, detailed = false } = {}) {
  if (!data || width < 16 || height < 16) return null;
  const scale = Math.min(1, 420 / Math.max(width, height));
  const w = Math.max(16, Math.round(width * scale)), h = Math.max(16, Math.round(height * scale));
  const lum = new Float32Array(w * h), border = [];
  const sampleSource = (x, y) => {
    const i = ((Math.min(height - 1, Math.max(0, y | 0))) * width + Math.min(width - 1, Math.max(0, x | 0))) * 4;
    return .299 * data[i] + .587 * data[i + 1] + .114 * data[i + 2];
  };
  const fx = width / w, fy = height / h, margin = Math.max(2, Math.round(Math.min(w, h) * .04));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = (sampleSource((x+.25)*fx, (y+.25)*fy) + sampleSource((x+.75)*fx, (y+.25)*fy) + sampleSource((x+.25)*fx, (y+.75)*fy) + sampleSource((x+.75)*fx, (y+.75)*fy)) / 4;
    lum[y*w+x] = v;
    if (x < margin || y < margin || x >= w-margin || y >= h-margin) border.push(v);
  }
  border.sort((a,b) => a-b);
  const bg = border[Math.floor(border.length * .45)];
  const at = (x,y) => lum[Math.max(0,Math.min(h-1,Math.round(y)))*w+Math.max(0,Math.min(w-1,Math.round(x)))];
  const cross = (o,a,b) => (a.x-o.x)*(b.y-o.y)-(a.y-o.y)*(b.x-o.x);
  const area = points => Math.abs(points.reduce((sum,p,i) => { const q=points[(i+1)%points.length]; return sum+p.x*q.y-q.x*p.y; }, 0))/2;
  const hullOf = points => {
    points.sort((a,b) => a.x-b.x || a.y-b.y);
    const lower=[], upper=[];
    for (const p of points) { while(lower.length>=2 && cross(lower[lower.length-2],lower[lower.length-1],p)<=0) lower.pop(); lower.push(p); }
    for (let i=points.length-1;i>=0;i--) { const p=points[i]; while(upper.length>=2 && cross(upper[upper.length-2],upper[upper.length-1],p)<=0) upper.pop(); upper.push(p); }
    lower.pop(); upper.pop(); return lower.concat(upper);
  };
  let best=null, bestScore=-Infinity;
  // Different thresholds recover boundaries under moderately uneven lighting.
  for (const offset of [14, 24, 38]) {
    const threshold = Math.max(bg + offset, bg * (1 + offset / 180));
    if (threshold >= 250) continue;
    const mask = new Uint8Array(w*h), seen = new Uint8Array(w*h), stack = new Int32Array(w*h);
    for(let i=0;i<mask.length;i++) mask[i] = lum[i] > threshold ? 1 : 0;
    for(let start=0;start<mask.length;start++) {
      if(!mask[start] || seen[start]) continue;
      let sp=0, size=0, sx=0, sy=0, touches=false;
      const boundary=[];
      stack[sp++]=start; seen[start]=1;
      while(sp) {
        const i=stack[--sp], x=i%w, y=(i/w)|0;
        size++; sx+=x; sy+=y;
        if(x<=1 || y<=1 || x>=w-2 || y>=h-2) touches=true;
        let edge = x === 0 || y === 0 || x === w-1 || y === h-1;
        if (x>0) { const j=i-1; if (!mask[j]) edge=true; else if(!seen[j]) { seen[j]=1; stack[sp++]=j; } }
        if (x<w-1) { const j=i+1; if (!mask[j]) edge=true; else if(!seen[j]) { seen[j]=1; stack[sp++]=j; } }
        if (y>0) { const j=i-w; if (!mask[j]) edge=true; else if(!seen[j]) { seen[j]=1; stack[sp++]=j; } }
        if (y<h-1) { const j=i+w; if (!mask[j]) edge=true; else if(!seen[j]) { seen[j]=1; stack[sp++]=j; } }
        if(edge) boundary.push({x,y});
      }
      if(touches || size < w*h*.11 || size > w*h*.94 || boundary.length < 12) continue;
      const cx=sx/size/w, cy=sy/size/h;
      if(centerWeighted && !focusPoint && (cx<.15 || cx>.85 || cy<.15 || cy>.85)) continue;
      const hull=hullOf(boundary);
      if(hull.length<4) continue;
      const hullArea=area(hull);
      if(hullArea < w*h*.12 || size/hullArea < .68) continue;
      while(hull.length>4) {
        let idx=0, min=Infinity;
        for(let i=0;i<hull.length;i++) {
          const v=Math.abs(cross(hull[(i+hull.length-1)%hull.length],hull[i],hull[(i+1)%hull.length]));
          if(v<min) { min=v; idx=i; }
        }
        hull.splice(idx,1);
      }
      // Hull order is clockwise in image coordinates; rotate to top-left.
      let first=0;
      for(let i=1;i<4;i++) if(hull[i].x/w+hull[i].y/h < hull[first].x/w+hull[first].y/h) first=i;
      const q=[0,1,2,3].map(i=>hull[(first+i)%4]);
      const qa=area(q);
      if(qa < w*h*.12 || qa/hullArea < .87 || size/qa < .70) continue;
      let gradient=0, support=0, minSide=Infinity, valid=true;
      for(let i=0;i<4;i++) {
        const a=q[i], b=q[(i+1)%4], dx=b.x-a.x, dy=b.y-a.y, len=Math.hypot(dx,dy);
        minSide=Math.min(minSide,len);
        const c=q[(i+2)%4];
        if(cross(a,b,c) <= 0) { valid=false; break; }
        const nx=-dy/len, ny=dx/len;
        let side=0, sideSupport=0;
        for(let j=1;j<=16;j++) {
          const t=j/17, x=a.x+dx*t, y=a.y+dy*t;
          const g1=at(x+nx*2,y+ny*2)-at(x-nx*2,y-ny*2);
          const g2=at(x+nx*5,y+ny*5)-at(x-nx*5,y-ny*5);
          const g=Math.max(g1,g2);
          side+=g; if(g>10) sideSupport++;
        }
        if(side/16 < 9 || sideSupport < 7) { valid=false; break; }
        gradient+=side/16; support+=sideSupport/16;
      }
      if(!valid || minSide < Math.min(w,h)*.18) continue;
      const target=focusPoint || {x:.5,y:.5}, distance=Math.hypot(cx-target.x,cy-target.y);
      const focusInside = focusPoint && q.every((p,i) => cross(p,q[(i+1)%4],{x:focusPoint.x*w,y:focusPoint.y*h}) >= 0);
      const score=qa/(w*h)*3 + Math.min(gradient/4,100)/100 + support/4 - (focusPoint || centerWeighted ? distance*.7 : 0) + (focusInside ? 1.5 : 0);
      if(score>bestScore) { bestScore=score; best=q.map(p=>({...p})); }
    }
  }
  if (!best) {
    // A partial page can contain no outer contour. Group locally dense Sobel
    // responses into a conservative content envelope, never a page lock.
    if (!detailed) return null;
    const tile = 8, tw = Math.ceil(w / tile), th = Math.ceil(h / tile);
    const energy = new Float32Array(tw * th);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const gx = lum[(y-1)*w+x+1] + 2*lum[y*w+x+1] + lum[(y+1)*w+x+1] - lum[(y-1)*w+x-1] - 2*lum[y*w+x-1] - lum[(y+1)*w+x-1];
      const gy = lum[(y+1)*w+x-1] + 2*lum[(y+1)*w+x] + lum[(y+1)*w+x+1] - lum[(y-1)*w+x-1] - 2*lum[(y-1)*w+x] - lum[(y-1)*w+x+1];
      if (Math.hypot(gx, gy) > 90) energy[((y/tile)|0)*tw+((x/tile)|0)]++;
    }
    const active = [];
    for (let y=1;y<th-1;y++) for (let x=1;x<tw-1;x++) {
      let n=0; for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) n+=energy[(y+dy)*tw+x+dx];
      if (n > 40 && energy[y*tw+x] > 3) active.push({x,y});
    }
    if (active.length < 8) return null;
    const xs=active.map(p=>p.x), ys=active.map(p=>p.y);
    const left=Math.max(0,(Math.min(...xs)-1)*tile/w), right=Math.min(1,(Math.max(...xs)+2)*tile/w);
    const top=Math.max(0,(Math.min(...ys)-1)*tile/h), bottom=Math.min(1,(Math.max(...ys)+2)*tile/h);
    if ((right-left)*(bottom-top) < .025 || (right-left)*(bottom-top) > .92) return null;
    return { kind:'content', corners:[{x:left,y:top},{x:right,y:top},{x:right,y:bottom},{x:left,y:bottom}] };
  }
  // Refine each contour edge with oriented Sobel responses at two scales, fit
  // a line to its strongest local responses, then intersect adjacent lines.
  const lines = best.map((a, i) => {
    const b = best[(i+1)%4], dx=b.x-a.x, dy=b.y-a.y, len=Math.hypot(dx,dy), nx=-dy/len, ny=dx/len;
    let sw=0, st=0, so=0, stt=0, sto=0, count=0;
    for(let j=2;j<=18;j++) {
      const t=j/20, x=a.x+dx*t, y=a.y+dy*t;
      let strength=0, offset=0;
      for(let o=-4;o<=4;o++) {
        const px=x+nx*o, py=y+ny*o;
        const sobel = step => {
          const gx=(at(px+step,py-step)+2*at(px+step,py)+at(px+step,py+step)-at(px-step,py-step)-2*at(px-step,py)-at(px-step,py+step))/4;
          const gy=(at(px-step,py+step)+2*at(px,py+step)+at(px+step,py+step)-at(px-step,py-step)-2*at(px,py-step)-at(px+step,py-step))/4;
          return gx*nx+gy*ny;
        };
        const g=Math.max(sobel(1),sobel(2));
        if(g>strength) { strength=g; offset=o; }
      }
      if(strength<12) continue;
      const weight=Math.min(strength,100); sw+=weight; st+=weight*t; so+=weight*offset; stt+=weight*t*t; sto+=weight*t*offset; count++;
    }
    const den=sw*stt-st*st;
    if(count<9 || Math.abs(den)<1e-6) return { a, b };
    const slope=(sw*sto-st*so)/den, intercept=(so-slope*st)/sw;
    return { a:{x:a.x+nx*intercept,y:a.y+ny*intercept}, b:{x:b.x+nx*(intercept+slope),y:b.y+ny*(intercept+slope)} };
  });
  const refined = best.map((p,i) => {
    const l=lines[(i+3)%4], r=lines[i], ax=l.b.x-l.a.x, ay=l.b.y-l.a.y, bx=r.b.x-r.a.x, by=r.b.y-r.a.y;
    const det=ax*by-ay*bx;
    if(Math.abs(det)<1e-6) return p;
    const t=((r.a.x-l.a.x)*by-(r.a.y-l.a.y)*bx)/det;
    const q={x:l.a.x+t*ax,y:l.a.y+t*ay};
    return Math.hypot(q.x-p.x,q.y-p.y)<=6 && q.x>1 && q.y>1 && q.x<w-2 && q.y<h-2 ? q : p;
  });
  best = refined;
  // Pull the sampling boundary inward by one detector pixel to avoid including
  // antialiased desk pixels, while leaving the original source untouched.
  const cx=best.reduce((n,p)=>n+p.x,0)/4, cy=best.reduce((n,p)=>n+p.y,0)/4;
  const result = best.map(p=>{ const d=Math.hypot(cx-p.x,cy-p.y)||1; return { x:clamp((p.x+(cx-p.x)/d+.5)/w,0,1), y:clamp((p.y+(cy-p.y)/d+.5)/h,0,1) }; });
  return detailed ? { kind: 'page', corners: result } : result;
}
