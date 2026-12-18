import type { ColorStats, GradeParams, ReferenceMatch } from '../types';
import { isColorIdentity } from './colorGrade';
import { DEFAULT_LUT_SIZE, applyLut, buildLutFromTransfer, resolveTransfer } from './lut';
import { sharpen, applyGrain, applyVignette } from './spatial';
import { computeColorStats } from './stats';
import type { RGBAImage } from './types';

/**
 * Applies a grade. Returns a NEW image; never mutates the input.
 *
 * The colour part (everything except vignette and grain) is a pure function of
 * the input colour and is baked into a 33^3 LUT applied with trilinear
 * interpolation. When `opts.reference` is given, the image's own Lab stats are
 * computed here and the Reinhard transfer is baked into the LUT.
 * Vignette and grain are then applied spatially, both scaled by intensity.
 */
export function applyGrade(
  img: RGBAImage,
  params: GradeParams,
  opts: { sourceStats?: ColorStats; reference?: ReferenceMatch; seed?: number } = {},
): RGBAImage {
  const { width, height } = img;
  const out = new Uint8ClampedArray(img.data);
  const result: RGBAImage = { data: out, width, height };
  const intensity = Math.min(1, Math.max(0, (Number(params.intensity) || 0) / 100));
  if (intensity <= 0 || width === 0 || height === 0) return result;

  const transfer =
    opts.reference && opts.reference.strength > 0
      ? resolveTransfer(opts.reference, opts.sourceStats ?? computeColorStats(img))
      : null;
  if (!isColorIdentity(params, transfer)) {
    const lut = buildLutFromTransfer(params, transfer, DEFAULT_LUT_SIZE);
    applyLut(img, lut, DEFAULT_LUT_SIZE, out);
  }
  if (params.sharpness > 0) sharpen(out, width, height, params.sharpness * intensity / 100);
  const vig = Math.min(1, Math.max(-1, (Number(params.vignette) || 0) / 100)) * intensity;
  if (vig !== 0) applyVignette(out, width, height, vig);
  const grain = Math.min(1, Math.max(0, (Number(params.grain) || 0) / 100)) * intensity;
  if (grain > 0) applyGrain(out, width, height, grain, opts.seed ?? 0x9e3779b9);
  return result;
}
