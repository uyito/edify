/** Main-thread image helpers: decoding, preview copies, base64, masks. */
import type { MaskData, Pixels } from './types';

export const PREVIEW_MAX_EDGE = 1024;
// Phones often report HEIC with an empty MIME type, so extensions are listed too.
const IMAGE_EXT = /\.(jpe?g|jfif|png|webp|gif|avif|bmp|svg|ico|heic|heif|tiff?|cr2|cr3|nef|arw|dng|raf|orf|rw2)$/i;
export const ACCEPT_ATTR = 'image/*,.heic,.heif,.tif,.tiff,.avif,.bmp,.gif,.svg,.jfif,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2';
export const FORMATS_LABEL = 'JPEG, PNG, WebP, HEIC/HEIF, TIFF, AVIF, GIF, BMP, SVG and embedded RAW previews';

export function isAcceptedFile(f: File): boolean {
  return f.type.startsWith('image/') || IMAGE_EXT.test(f.name);
}

export function decodeFile(file: Blob): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: 'from-image' });
}

/** Asks the Edify server to convert a format this browser can't decode (HEIC, TIFF...) to JPEG. */
async function convertOnServer(file: Blob, raw = false): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(raw ? '/api/convert?raw=1' : '/api/convert', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file });
  } catch {
    throw new Error("This format needs the Edify server to convert it, and the server can't be reached.");
  }
  if (!res.ok) {
    let msg = `Could not convert this file (${res.status}).`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      /* keep default */
    }
    throw new Error(msg);
  }
  return res.blob();
}

/**
 * Opens any supported image. Formats the browser can't decode are converted by the server first.
 * `source` is the blob to use from now on (the original file, or its converted JPEG).
 */
export async function openImage(file: Blob): Promise<{ bitmap: ImageBitmap; source: Blob }> {
  if (file instanceof File && /[.](cr2|cr3|nef|arw|dng|raf|orf|rw2)$/i.test(file.name)) {
    const source = await convertOnServer(file, true);
    return { bitmap: await decodeFile(source), source };
  }
  try {
    return { bitmap: await decodeFile(file), source: file };
  } catch {
    const source = await convertOnServer(file);
    return { bitmap: await decodeFile(source), source };
  }
}

export function fitWithin(w: number, h: number, maxEdge: number): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

function canvas2d(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D is not available in this browser');
  return [c, ctx];
}

/** Draws a bitmap scaled to fit maxEdge and returns its RGBA pixels. */
export function bitmapToPixels(bmp: ImageBitmap, maxEdge: number): Pixels {
  const { width, height } = fitWithin(bmp.width, bmp.height, maxEdge);
  const [, ctx] = canvas2d(width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, width, height);
  const id = ctx.getImageData(0, 0, width, height);
  return { data: id.data, width, height };
}

function pixelsToCanvas(px: Pixels): HTMLCanvasElement {
  const [c, ctx] = canvas2d(px.width, px.height);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0);
  return c;
}

export function pixelsToBlob(px: Pixels, type = 'image/jpeg', quality = 0.9): Promise<Blob> {
  const c = pixelsToCanvas(px);
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image'))), type, quality),
  );
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result);
      resolve(s.slice(s.indexOf(',') + 1));
    };
    r.onerror = () => reject(r.error ?? new Error('Could not read image'));
    r.readAsDataURL(blob);
  });
}

export function base64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** Decodes a grayscale PNG mask (255 = person) to a w*h single-channel array. */
export async function decodeMaskPng(b64: string): Promise<MaskData> {
  const bmp = await createImageBitmap(base64ToBlob(b64, 'image/png'), {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });
  const [, ctx] = canvas2d(bmp.width, bmp.height);
  ctx.drawImage(bmp, 0, 0);
  const { data } = ctx.getImageData(0, 0, bmp.width, bmp.height);
  const out = new Uint8Array(bmp.width * bmp.height);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    // Works for plain grayscale PNGs and for gray+alpha PNGs.
    out[j] = Math.round((data[i] * data[i + 3]) / 255);
  }
  const res = { data: out, width: bmp.width, height: bmp.height };
  bmp.close();
  return res;
}

/** Stable 32-bit seed from a string (FNV-1a). */
export function seedFrom(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function exportName(original: string): string {
  const base = original.replace(/\.[^.]+$/, '') || 'photo';
  return `${base}-edify.jpg`;
}
