import { parseHex } from './color';
import type { RGBAImage } from './types';

/**
 * out = fg*a + bg*(1-a) with a = mask/255 (255 = keep foreground).
 * Where mask == 255 the foreground pixel is copied bit-exact; where 0, the background.
 * Throws if dimensions differ.
 */
export function compositeBackground(fg: RGBAImage, mask: Uint8ClampedArray | Uint8Array, bg: RGBAImage): RGBAImage {
  const { width, height } = fg;
  const n = width * height;
  if (bg.width !== width || bg.height !== height) {
    throw new Error(`compositeBackground: background is ${bg.width}x${bg.height}, expected ${width}x${height}`);
  }
  if (mask.length !== n) throw new Error(`compositeBackground: mask has ${mask.length} values, expected ${n}`);
  if (fg.data.length < n * 4 || bg.data.length < n * 4) throw new Error('compositeBackground: pixel buffer too small');
  const f = fg.data;
  const b = bg.data;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const a = mask[i];
    if (a === 255) {
      out[p] = f[p];
      out[p + 1] = f[p + 1];
      out[p + 2] = f[p + 2];
      out[p + 3] = f[p + 3];
    } else if (a === 0) {
      out[p] = b[p];
      out[p + 1] = b[p + 1];
      out[p + 2] = b[p + 2];
      out[p + 3] = b[p + 3];
    } else {
      const ia = 255 - a;
      out[p] = (f[p] * a + b[p] * ia + 127) / 255;
      out[p + 1] = (f[p + 1] * a + b[p + 1] * ia + 127) / 255;
      out[p + 2] = (f[p + 2] * a + b[p + 2] * ia + 127) / 255;
      out[p + 3] = (f[p + 3] * a + b[p + 3] * ia + 127) / 255;
    }
  }
  return { data: out, width, height };
}

/** Solid opaque background. Invalid hex -> black. */
export function makeSolidBackground(width: number, height: number, hex: string): RGBAImage {
  const [r, g, b] = parseHex(hex);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < data.length; p += 4) {
    data[p] = r;
    data[p + 1] = g;
    data[p + 2] = b;
    data[p + 3] = 255;
  }
  return { data, width, height };
}

/** Opaque vertical gradient, top = hex1, bottom = hex2 (interpolated in sRGB like CSS). */
export function makeGradientBackground(width: number, height: number, hex1: string, hex2: string): RGBAImage {
  const c1 = parseHex(hex1);
  const c2 = parseHex(hex2);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const t = height > 1 ? y / (height - 1) : 0;
    const r = c1[0] + (c2[0] - c1[0]) * t;
    const g = c1[1] + (c2[1] - c1[1]) * t;
    const b = c1[2] + (c2[2] - c1[2]) * t;
    let p = y * width * 4;
    for (let x = 0; x < width; x++, p += 4) {
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }
  return { data, width, height };
}
