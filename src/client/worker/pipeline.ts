/**
 * Rendering pipeline shared by preview and full-res export. Only uses
 * OffscreenCanvas + the engine, so it runs inside a Web Worker.
 */
import {
  applyGrade,
  blurImage,
  compositeBackground,
  makeGradientBackground,
  makeSolidBackground,
  type RGBAImage,
} from '../../shared/engine';
import type { BackgroundSpec, MaskData } from '../lib/types';

function ctx2d(w: number, h: number): OffscreenCanvasRenderingContext2D {
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('OffscreenCanvas 2D is not available');
  return ctx;
}

/** Upscales (or downscales) a mask to w×h with smooth interpolation. */
export function resizeMask(mask: MaskData, w: number, h: number): Uint8Array {
  if (mask.width === w && mask.height === h) return mask.data;
  const src = ctx2d(mask.width, mask.height);
  const img = src.createImageData(mask.width, mask.height);
  for (let i = 0, j = 0; j < mask.data.length; i += 4, j++) {
    const v = mask.data[j];
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  src.putImageData(img, 0, 0);
  const dst = ctx2d(w, h);
  dst.imageSmoothingEnabled = true;
  dst.imageSmoothingQuality = 'high';
  dst.drawImage(src.canvas, 0, 0, w, h);
  const { data } = dst.getImageData(0, 0, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = data[i];
  return out;
}

/** Draws an image "cover"-fitted (centered crop) into w×h. */
export async function coverFit(blob: Blob, w: number, h: number): Promise<RGBAImage> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  try {
    const scale = Math.max(w / bmp.width, h / bmp.height);
    const dw = bmp.width * scale;
    const dh = bmp.height * scale;
    const ctx = ctx2d(w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, (w - dw) / 2, (h - dh) / 2, dw, dh);
    const id = ctx.getImageData(0, 0, w, h);
    return { data: id.data, width: w, height: h };
  } finally {
    bmp.close();
  }
}

/** Blur radius scales with image size so preview and export look the same. */
export function blurRadiusFor(amount: number, w: number, h: number): number {
  return Math.max(1, Math.round((Math.max(0, Math.min(100, amount)) / 100) * Math.max(w, h) * 0.035));
}

/** Composites a new background behind the person. Person pixels are untouched. */
export async function buildBase(img: RGBAImage, bg: BackgroundSpec | undefined): Promise<RGBAImage> {
  if (!bg) return img;
  const { width: w, height: h } = img;
  const mask = resizeMask(bg.mask, w, h);
  let back: RGBAImage;
  switch (bg.mode) {
    case 'blur':
      back = blurImage(img, blurRadiusFor(bg.blurAmount, w, h));
      break;
    case 'color':
      back = makeSolidBackground(w, h, bg.color);
      break;
    case 'gradient':
      back = makeGradientBackground(w, h, bg.color, bg.color2);
      break;
    case 'image':
    case 'ai':
      if (!bg.image) return img;
      back = await coverFit(bg.image, w, h);
      break;
    default:
      return img;
  }
  return compositeBackground(img, mask, back);
}

export function decodeToPixels(bmp: ImageBitmap): RGBAImage {
  const ctx = ctx2d(bmp.width, bmp.height);
  ctx.drawImage(bmp, 0, 0);
  const id = ctx.getImageData(0, 0, bmp.width, bmp.height);
  return { data: id.data, width: bmp.width, height: bmp.height };
}

export function encodeJpeg(img: RGBAImage, quality: number): Promise<Blob> {
  const ctx = ctx2d(img.width, img.height);
  const data = new ImageData(new Uint8ClampedArray(img.data.buffer as ArrayBuffer, img.data.byteOffset, img.data.length), img.width, img.height);
  ctx.putImageData(data, 0, 0);
  return ctx.canvas.convertToBlob({ type: 'image/jpeg', quality });
}

export { applyGrade };
