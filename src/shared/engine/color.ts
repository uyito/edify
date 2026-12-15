/**
 * Colour-space helpers shared by the engine. Pure math, no DOM / Node APIs.
 *
 * Conventions:
 * - "encoded" = sRGB transfer-encoded value 0..1 (what is stored in 8-bit images)
 * - "linear"  = linear-light sRGB/Rec.709 primaries, D65 white
 */

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** sRGB EOTF (encoded 0..1 -> linear). Values outside 0..1 are extended linearly/by power symmetrically. */
export function srgbToLinear(v: number): number {
  if (v <= 0.04045) return v / 12.92;
  return Math.pow((v + 0.055) / 1.055, 2.4);
}

/** Inverse sRGB EOTF (linear -> encoded). */
export function linearToSrgb(v: number): number {
  if (v <= 0.0031308) return v * 12.92;
  return 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/** 8-bit sRGB -> linear lookup table. */
export const SRGB8_TO_LINEAR: Float32Array = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) t[i] = srgbToLinear(i / 255);
  return t;
})();

/** Size of the linear -> 8-bit encode table (index = round(linear * (ENC_SIZE-1))). */
export const ENC_SIZE = 8192;
/** linear (quantised to ENC_SIZE steps) -> encoded 0..255 (float, not rounded). */
export const LINEAR_TO_SRGB8: Float32Array = (() => {
  const t = new Float32Array(ENC_SIZE);
  for (let i = 0; i < ENC_SIZE; i++) t[i] = linearToSrgb(i / (ENC_SIZE - 1)) * 255;
  return t;
})();

/** Rec.709 luminance of linear RGB. */
export function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/* ---------------- CIE L*a*b* (D65) ---------------- */

const XN = 0.95047;
const YN = 1.0;
const ZN = 1.08883;
const LAB_E = 216 / 24389;
const LAB_K = 24389 / 27;

function labF(t: number): number {
  return t > LAB_E ? Math.cbrt(t) : (LAB_K * t + 16) / 116;
}
function labFInv(t: number): number {
  const t3 = t * t * t;
  return t3 > LAB_E ? t3 : (116 * t - 16) / LAB_K;
}

/** linear sRGB -> CIE Lab (out is written and returned). */
export function linearToLab(r: number, g: number, b: number, out: number[] | Float64Array = [0, 0, 0]) {
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / XN;
  const y = (0.2126729 * r + 0.7151522 * g + 0.072175 * b) / YN;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / ZN;
  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);
  out[0] = 116 * fy - 16;
  out[1] = 500 * (fx - fy);
  out[2] = 200 * (fy - fz);
  return out;
}

/** CIE Lab -> linear sRGB (unclamped). */
export function labToLinear(L: number, a: number, bb: number, out: number[] | Float64Array = [0, 0, 0]) {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - bb / 200;
  const x = labFInv(fx) * XN;
  const y = (L > LAB_K * LAB_E ? fy * fy * fy : L / LAB_K) * YN;
  const z = labFInv(fz) * ZN;
  out[0] = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  out[1] = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  out[2] = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return out;
}

/* ---------------- Oklab (perceptual, hue-linear; used for chroma ops) ---------------- */

export function linearToOklab(r: number, g: number, b: number, out: number[] | Float64Array = [0, 0, 0]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return out;
}

export function oklabToLinear(L: number, a: number, b: number, out: number[] | Float64Array = [0, 0, 0]) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  out[0] = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  out[1] = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  out[2] = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return out;
}

/**
 * Oklab -> linear sRGB, reducing chroma (keeping L and hue) until the colour
 * fits the [0,1] gamut. Avoids the hue shifts and neon artefacts of plain clipping.
 */
export function oklabToLinearGamut(L: number, a: number, b: number, out: number[] | Float64Array = [0, 0, 0]) {
  const EPS = 1e-6;
  oklabToLinear(L, a, b, out);
  if (inGamut(out, EPS)) return clampRgb(out);
  if (L >= 1) {
    out[0] = out[1] = out[2] = 1;
    return out;
  }
  if (L <= 0) {
    out[0] = out[1] = out[2] = 0;
    return out;
  }
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) * 0.5;
    oklabToLinear(L, a * mid, b * mid, out);
    if (inGamut(out, EPS)) lo = mid;
    else hi = mid;
  }
  oklabToLinear(L, a * lo, b * lo, out);
  return clampRgb(out);
}

function inGamut(c: number[] | Float64Array, eps: number): boolean {
  return c[0] >= -eps && c[0] <= 1 + eps && c[1] >= -eps && c[1] <= 1 + eps && c[2] >= -eps && c[2] <= 1 + eps;
}

function clampRgb(c: number[] | Float64Array) {
  c[0] = clamp01(c[0]);
  c[1] = clamp01(c[1]);
  c[2] = clamp01(c[2]);
  return c;
}

/** Hue in degrees (HSL convention: 0 red, 120 green, 240 blue) -> fully saturated encoded sRGB. */
export function hueToRgb(h: number): [number, number, number] {
  const hh = (((h % 360) + 360) % 360) / 60;
  const x = 1 - Math.abs((hh % 2) - 1);
  if (hh < 1) return [1, x, 0];
  if (hh < 2) return [x, 1, 0];
  if (hh < 3) return [0, 1, x];
  if (hh < 4) return [0, x, 1];
  if (hh < 5) return [x, 0, 1];
  return [1, 0, x];
}

/** Unit (a,b) direction in Oklab for an HSL hue angle. */
export function hueDirectionOklab(h: number): [number, number] {
  const [r, g, b] = hueToRgb(h);
  const lab = linearToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
  const len = Math.hypot(lab[1], lab[2]) || 1;
  return [lab[1] / len, lab[2] / len];
}

/**
 * Parses "#rgb", "#rrggbb" (with or without '#', also "#rrggbbaa" ignoring alpha).
 * Invalid input yields black [0,0,0].
 */
export function parseHex(hex: string): [number, number, number] {
  let s = String(hex ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3,4}$/i.test(s)) s = s.slice(0, 3).split('').map((c) => c + c).join('');
  if (/^[0-9a-f]{8}$/i.test(s)) s = s.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(s)) return [0, 0, 0];
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}
