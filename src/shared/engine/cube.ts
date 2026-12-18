import type { ColorStats, GradeParams, ReferenceMatch } from '../types';
import { DEFAULT_LUT_SIZE, buildLut } from './lut';

/**
 * Adobe / DaVinci Resolve compatible .cube text of the colour part of the grade
 * (includes the intensity mix; excludes blur, sharpening, grain and vignette, which are spatial).
 * Reference matching only applies when `opts.srcStats` (Lab stats of the image the
 * LUT is meant for) is supplied; otherwise the reference is ignored.
 */
export function exportCube(
  params: GradeParams,
  reference?: ReferenceMatch,
  opts: { size?: number; title?: string; srcStats?: ColorStats } = {},
): string {
  const size = Math.max(2, Math.min(129, Math.round(opts.size ?? DEFAULT_LUT_SIZE) || DEFAULT_LUT_SIZE));
  const lut = buildLut(params, reference, size, opts.srcStats);
  const title = String(opts.title ?? 'Edify Look').replace(/["\r\n]/g, ' ').trim() || 'Edify Look';
  const lines: string[] = [
    `TITLE "${title}"`,
    `LUT_3D_SIZE ${size}`,
    'DOMAIN_MIN 0.0 0.0 0.0',
    'DOMAIN_MAX 1.0 1.0 1.0',
  ];
  for (let i = 0; i < lut.length; i += 3) {
    lines.push(`${lut[i].toFixed(6)} ${lut[i + 1].toFixed(6)} ${lut[i + 2].toFixed(6)}`);
  }
  return lines.join('\n') + '\n';
}
