import type { ColorStats, GradeParams, ReferenceMatch } from '../types';
import { makeColorGrader, type ColorTransfer } from './colorGrade';
import type { RGBAImage } from './types';

export const DEFAULT_LUT_SIZE = 33;

/** Resolves a ReferenceMatch + the image's own Lab stats into an internal transfer (or null = no-op). */
export function resolveTransfer(reference?: ReferenceMatch, srcStats?: ColorStats): ColorTransfer | null {
  if (!reference || !srcStats) return null;
  const strength = Math.min(1, Math.max(0, (Number(reference.strength) || 0) / 100));
  if (strength <= 0) return null;
  return { src: srcStats, ref: reference.stats, strength };
}

/**
 * 3D LUT of the pure colour part of the grade (everything except vignette/grain).
 * size^3*3 floats in 0..1, .cube order (red varies fastest).
 *
 * Reference matching needs the Lab statistics of the image being graded (the
 * transfer maps image stats -> reference stats). Pass them as `srcStats`; when
 * omitted, `reference` is ignored (no-op), because a LUT alone cannot know the image.
 */
export function buildLut(
  params: GradeParams,
  reference?: ReferenceMatch,
  size: number = DEFAULT_LUT_SIZE,
  srcStats?: ColorStats,
): Float32Array {
  return buildLutFromTransfer(params, resolveTransfer(reference, srcStats), size);
}

export function buildLutFromTransfer(params: GradeParams, transfer: ColorTransfer | null, size = DEFAULT_LUT_SIZE): Float32Array {
  const n = Math.max(2, Math.min(129, Math.round(size) || DEFAULT_LUT_SIZE));
  const lut = new Float32Array(n * n * n * 3);
  const grade = makeColorGrader(params, transfer);
  const inv = 1 / (n - 1);
  let o = 0;
  for (let bi = 0; bi < n; bi++) {
    for (let gi = 0; gi < n; gi++) {
      for (let ri = 0; ri < n; ri++) {
        grade(ri * inv, gi * inv, bi * inv, lut, o);
        o += 3;
      }
    }
  }
  return lut;
}

/**
 * Applies a LUT (as produced by buildLut) to an RGBA image with trilinear
 * interpolation. Alpha is copied. Writes into `out` (may equal img.data).
 */
export function applyLut(img: RGBAImage, lut: Float32Array, size: number, out: Uint8ClampedArray): void {
  const n = size;
  const n2 = n * n;
  // scale lut to 0..255 once
  const L = new Float32Array(lut.length);
  for (let i = 0; i < lut.length; i++) L[i] = lut[i] * 255;
  // per 8-bit value: base index and fraction along an axis
  const idx = new Int32Array(256);
  const frac = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    const x = (v / 255) * (n - 1);
    let i = Math.floor(x);
    if (i >= n - 1) i = n - 2;
    idx[v] = i;
    frac[v] = x - i;
  }
  const sR = 3;
  const sG = 3 * n;
  const sB = 3 * n2;
  const src = img.data;
  const len = img.width * img.height * 4;
  for (let p = 0; p < len; p += 4) {
    const r = src[p];
    const g = src[p + 1];
    const b = src[p + 2];
    const fr = frac[r];
    const fg = frac[g];
    const fb = frac[b];
    const i000 = idx[r] * sR + idx[g] * sG + idx[b] * sB;
    const i100 = i000 + sR;
    const i010 = i000 + sG;
    const i110 = i010 + sR;
    const i001 = i000 + sB;
    const i101 = i001 + sR;
    const i011 = i001 + sG;
    const i111 = i011 + sR;
    const w000 = (1 - fr) * (1 - fg) * (1 - fb);
    const w100 = fr * (1 - fg) * (1 - fb);
    const w010 = (1 - fr) * fg * (1 - fb);
    const w110 = fr * fg * (1 - fb);
    const w001 = (1 - fr) * (1 - fg) * fb;
    const w101 = fr * (1 - fg) * fb;
    const w011 = (1 - fr) * fg * fb;
    const w111 = fr * fg * fb;
    out[p] =
      L[i000] * w000 + L[i100] * w100 + L[i010] * w010 + L[i110] * w110 +
      L[i001] * w001 + L[i101] * w101 + L[i011] * w011 + L[i111] * w111;
    out[p + 1] =
      L[i000 + 1] * w000 + L[i100 + 1] * w100 + L[i010 + 1] * w010 + L[i110 + 1] * w110 +
      L[i001 + 1] * w001 + L[i101 + 1] * w101 + L[i011 + 1] * w011 + L[i111 + 1] * w111;
    out[p + 2] =
      L[i000 + 2] * w000 + L[i100 + 2] * w100 + L[i010 + 2] * w010 + L[i110 + 2] * w110 +
      L[i001 + 2] * w001 + L[i101 + 2] * w101 + L[i011 + 2] * w011 + L[i111 + 2] * w111;
    out[p + 3] = src[p + 3];
  }
}
