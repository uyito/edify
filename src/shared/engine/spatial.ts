/** Spatial (position dependent) passes: vignette, film grain, blur. */
import { ENC_SIZE, LINEAR_TO_SRGB8, SRGB8_TO_LINEAR, smoothstep } from './color';
import type { RGBAImage } from './types';

/**
 * Elliptical, smooth vignette relative to the image size, applied in linear light.
 * amount -1..1 (negative darkens edges, positive lightens). In-place on `data`.
 */
export function applyVignette(data: Uint8ClampedArray, width: number, height: number, amount: number): void {
  if (amount === 0 || width === 0 || height === 0) return;
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  // ellipse follows the frame but is pulled slightly toward a circle so wide frames
  // do not get a squashed look
  const diag = Math.hypot(width, height) / 2;
  const rx = 0.75 * (width / 2) + 0.25 * diag;
  const ry = 0.75 * (height / 2) + 0.25 * diag;
  const cornerR2 = (cx / rx) ** 2 + (cy / ry) ** 2 || 1;
  // mask as function of normalised r^2 (corner = 1)
  const MT = 4096;
  const maskT = new Float32Array(MT + 1);
  for (let i = 0; i <= MT; i++) {
    const r = Math.sqrt(i / MT);
    const m = smoothstep(0.38, 1.0, r);
    maskT[i] = m * m * (amount < 0 ? 0.85 : 0.32) * Math.abs(amount);
  }
  const dx2 = new Float32Array(width);
  for (let x = 0; x < width; x++) dx2[x] = ((x - cx) / rx) ** 2 / cornerR2;
  const encMax = ENC_SIZE - 1;
  const darken = amount < 0;
  for (let y = 0; y < height; y++) {
    const dy2 = ((y - cy) / ry) ** 2 / cornerR2;
    let p = y * width * 4;
    for (let x = 0; x < width; x++, p += 4) {
      let q = dx2[x] + dy2;
      if (q > 1) q = 1;
      const m = maskT[(q * MT) | 0];
      if (m <= 0) continue;
      for (let c = 0; c < 3; c++) {
        let l = SRGB8_TO_LINEAR[data[p + c]];
        l = darken ? l * (1 - m) : l + (1 - l) * m;
        data[p + c] = LINEAR_TO_SRGB8[(l * encMax + 0.5) | 0];
      }
    }
  }
}

/** Small fast deterministic PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic, luminance-weighted monochromatic film grain. The grain cell size
 * scales with the image's short side so a preview and the full-res export look alike.
 * amount 0..1. In-place.
 */
export function applyGrain(data: Uint8ClampedArray, width: number, height: number, amount: number, seed = 0x9e3779b9): void {
  if (amount <= 0 || width === 0 || height === 0) return;
  // Reference resolution: a short side of GRAIN_REF px has 1px grain cells. Bigger images
  // get proportionally bigger cells; smaller previews get weaker grain (what a downscaled
  // full-res render would show), so previews and exports look alike.
  const GRAIN_REF = 800;
  const short = Math.min(width, height);
  const cell = Math.max(1, short / GRAIN_REF);
  const smallScale = Math.pow(Math.min(1, short / GRAIN_REF), 0.85);
  const gw = Math.ceil(width / cell) + 2;
  const gh = Math.ceil(height / cell) + 2;
  const rnd = mulberry32(seed ^ 0x51ed270b);
  const grid = new Float32Array(gw * gh);
  for (let i = 0; i < grid.length; i++) {
    // approx. gaussian, unit variance
    grid[i] = (rnd() + rnd() + rnd() - 1.5) * 2;
  }
  // bilinear interpolation lowers variance; compensate when cells are larger than a pixel
  const comp = cell > 1.2 ? 1.45 : 1;
  const amp = amount * 0.13 * 255 * comp * smallScale;
  // luminance weighting: strongest in midtones, gentle in deep shadows / highlights
  const wl = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const l = i / 255;
    wl[i] = amp * (0.3 + 0.7 * Math.pow(4 * l * (1 - l), 0.8));
  }
  const ix = new Int32Array(width);
  const fx = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const s = x / cell;
    ix[x] = Math.floor(s);
    fx[x] = s - ix[x];
  }
  for (let y = 0; y < height; y++) {
    const sy = y / cell;
    const iy = Math.floor(sy);
    const fy = sy - iy;
    const row0 = iy * gw;
    const row1 = row0 + gw;
    let p = y * width * 4;
    for (let x = 0; x < width; x++, p += 4) {
      const i = ix[x];
      const f = fx[x];
      const a = grid[row0 + i] + (grid[row0 + i + 1] - grid[row0 + i]) * f;
      const b = grid[row1 + i] + (grid[row1 + i + 1] - grid[row1 + i]) * f;
      const n = a + (b - a) * fy;
      const r = data[p];
      const g = data[p + 1];
      const bl = data[p + 2];
      const luma = (r * 54 + g * 183 + bl * 19) >> 8;
      const d = n * wl[luma];
      data[p] = r + d;
      data[p + 1] = g + d;
      data[p + 2] = bl + d;
    }
  }
}

/** Box sizes for n box blurs approximating a gaussian of std-dev sigma. */
function boxesForGauss(sigma: number, n: number): number[] {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  const sizes: number[] = [];
  for (let i = 0; i < n; i++) sizes.push(i < m ? wl : wu);
  return sizes.map((s) => Math.max(0, (s - 1) / 2));
}

function boxH(src: Float32Array, dst: Float32Array, w: number, h: number, r: number) {
  const iarr = 1 / (r + r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const first = src[row];
    const last = src[row + w - 1];
    let acc = (r + 1) * first;
    for (let j = 0; j < r; j++) acc += src[row + Math.min(j, w - 1)];
    for (let x = 0; x < w; x++) {
      const addI = x + r;
      const subI = x - r - 1;
      acc += addI < w ? src[row + addI] : last;
      acc -= subI >= 0 ? src[row + subI] : first;
      dst[row + x] = acc * iarr;
    }
  }
}

function boxV(src: Float32Array, dst: Float32Array, w: number, h: number, r: number) {
  const iarr = 1 / (r + r + 1);
  for (let x = 0; x < w; x++) {
    const first = src[x];
    const last = src[x + (h - 1) * w];
    let acc = (r + 1) * first;
    for (let j = 0; j < r; j++) acc += src[x + Math.min(j, h - 1) * w];
    for (let y = 0; y < h; y++) {
      const addI = y + r;
      const subI = y - r - 1;
      acc += addI < h ? src[x + addI * w] : last;
      acc -= subI >= 0 ? src[x + subI * w] : first;
      dst[x + y * w] = acc * iarr;
    }
  }
}

/**
 * Fast separable blur: 3 box-blur passes approximating a gaussian whose
 * std-dev is `radius` px. Edges are clamped. Returns a new image (all 4 channels blurred).
 */
export function blurImage(img: RGBAImage, radius: number): RGBAImage {
  const { width: w, height: h } = img;
  const out = new Uint8ClampedArray(img.data);
  if (!(radius > 0) || w === 0 || h === 0) return { data: out, width: w, height: h };
  const boxes = boxesForGauss(radius, 3).map((b) => Math.round(b));
  const n = w * h;
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let c = 0; c < 4; c++) {
    let allSame = true;
    const v0 = img.data[c];
    for (let i = 0, p = c; i < n; i++, p += 4) {
      const v = img.data[p];
      a[i] = v;
      if (v !== v0) allSame = false;
    }
    if (allSame) continue;
    for (const r of boxes) {
      if (r <= 0) continue;
      boxH(a, b, w, h, r);
      boxV(b, a, w, h, r);
    }
    for (let i = 0, p = c; i < n; i++, p += 4) out[p] = a[i];
  }
  return { data: out, width: w, height: h };
}

/** Bounded luminance sharpening. Three rolling rows keep full-size exports cheap. */
export function sharpen(data: Uint8ClampedArray, width: number, height: number, amount: number) {
  if (width < 3 || height < 3 || amount <= 0) return;
  const rows = Array.from({ length: 3 }, () => new Float32Array(width));
  for (let y = 0; y < height; y++) {
    const below = rows[y % 3];
    for (let x = 0, i = y * width * 4; x < width; x++, i += 4) {
      below[x] = .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
    }
    if (y < 2) continue;
    const mid = rows[(y + 2) % 3], above = rows[(y + 1) % 3];
    for (let x = 1; x < width - 1; x++) {
      const detail = mid[x] - (mid[x - 1] + mid[x + 1] + above[x] + below[x]) / 4;
      if (Math.abs(detail) < 3) continue;
      const delta = Math.max(-20, Math.min(20, detail)) * amount;
      const offset = ((y - 1) * width + x) * 4;
      for (let c = 0; c < 3; c++) data[offset + c] += delta;
    }
  }
}
