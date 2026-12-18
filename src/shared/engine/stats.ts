import type { ColorStats, ImageStats } from '../types';
import { SRGB8_TO_LINEAR, linearToLab } from './color';
import type { RGBAImage } from './types';

/** Pixel stride so that roughly `target` pixels are sampled. */
function sampleStep(nPixels: number, target: number): number {
  return Math.max(1, Math.floor(nPixels / target));
}

/**
 * Cheap global statistics on (encoded) sRGB data. Big images are subsampled.
 * `channels` = bytes per pixel (4 = RGBA default, 3 = RGB, 1/2 = grey(+alpha)).
 */
export function computeImageStats(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  channels = 4,
): ImageStats {
  const n = Math.min(width * height, Math.floor(data.length / channels));
  const step = sampleStep(n, 400_000);
  const grey = channels < 3;
  let count = 0;
  let center = 0, centerCount = 0;
  let sumL = 0;
  let sumL2 = 0;
  let clipH = 0;
  let clipS = 0;
  let sumSat = 0;
  let sr = 0;
  let sg = 0;
  let sb = 0;
  for (let i = 0; i < n; i += step) {
    const p = i * channels;
    const r = data[p];
    const g = grey ? r : data[p + 1];
    const b = grey ? r : data[p + 2];
    const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const x = i % width;
    const y = Math.floor(i / width);
    if (x >= width / 4 && x < width * .75 && y >= height / 4 && y < height * .75) {
      center += l;
      centerCount++;
    }
    sumL += l;
    sumL2 += l * l;
    const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
    const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
    if (mx >= 250) clipH++;
    if (mx <= 5) clipS++;
    sumSat += mx > 0 ? (mx - mn) / mx : 0;
    sr += r;
    sg += g;
    sb += b;
    count++;
  }
  if (count === 0) {
    return { meanLuma: 0, lumaStd: 0, clippedHighlights: 0, clippedShadows: 0, meanSat: 0, meanRgb: [0, 0, 0] };
  }
  const meanLuma = sumL / count;
  const variance = Math.max(0, sumL2 / count - meanLuma * meanLuma);
  return {
    meanLuma,
    centerLuma: centerCount ? center / centerCount : meanLuma,
    lumaStd: Math.sqrt(variance),
    clippedHighlights: clipH / count,
    clippedShadows: clipS / count,
    meanSat: sumSat / count,
    meanRgb: [sr / count / 255, sg / count / 255, sb / count / 255],
  };
}

/** CIE L*a*b* (sRGB, D65) per-channel mean and std-dev. Subsampled for big images. */
export function computeColorStats(img: RGBAImage): ColorStats {
  const { data, width, height } = img;
  const n = Math.min(width * height, Math.floor(data.length / 4));
  const step = sampleStep(n, 150_000);
  const lab = [0, 0, 0];
  const s = [0, 0, 0];
  const s2 = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < n; i += step) {
    const p = i * 4;
    linearToLab(SRGB8_TO_LINEAR[data[p]], SRGB8_TO_LINEAR[data[p + 1]], SRGB8_TO_LINEAR[data[p + 2]], lab);
    for (let c = 0; c < 3; c++) {
      s[c] += lab[c];
      s2[c] += lab[c] * lab[c];
    }
    count++;
  }
  if (count === 0) return { mean: [0, 0, 0], std: [0, 0, 0] };
  const mean = s.map((v) => v / count) as [number, number, number];
  const std = s2.map((v, c) => Math.sqrt(Math.max(0, v / count - mean[c] * mean[c]))) as [number, number, number];
  return { mean, std };
}
