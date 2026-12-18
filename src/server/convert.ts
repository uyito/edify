import sharp from 'sharp';

/**
 * Converts image formats that browsers can't decode (HEIC/HEIF from phones, TIFF, JPEG 2000 where
 * supported, ...) into a high-quality, correctly oriented JPEG the client can work with.
 * Throws an Error with a user-facing message when the file can't be read.
 */
export async function convertToJpeg(input: Buffer): Promise<Buffer> {
  const heif = isHeif(input);
  if (!heif) {
    try {
      return await viaSharp(input);
    } catch {
      /* fall through to the format-specific message below */
    }
  } else {
    try {
      return await viaHeic(input);
    } catch {
      // AVIF-in-HEIF and some HEIF variants are handled by sharp instead.
      try {
        return await viaSharp(input);
      } catch {
        /* fall through */
      }
    }
  }
  if (isCameraRaw(input)) {
    throw new Error("Cannot read this camera RAW file. Export as JPEG or TIFF first.");
  }
  throw new Error('This file is not an image Edify can read. Supported: JPEG, PNG, WebP, GIF, AVIF, BMP, SVG, HEIC/HEIF and TIFF.');
}

async function viaSharp(input: Buffer): Promise<Buffer> {
  return sharp(input, { failOn: 'none', limitInputPixels: 200_000_000 })
    .rotate() // apply EXIF orientation
    .flatten({ background: '#ffffff' })
    .toColorspace('srgb')
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

async function viaHeic(input: Buffer): Promise<Buffer> {
  const { default: heicConvert } = (await import('heic-convert')) as {
    default: (o: { buffer: Uint8Array; format: 'JPEG' | 'PNG'; quality?: number }) => Promise<ArrayBuffer>;
  };
  const out = await heicConvert({ buffer: new Uint8Array(input), format: 'JPEG', quality: 0.95 });
  return Buffer.from(out);
}

function isHeif(b: Buffer): boolean {
  if (b.length < 12 || b.toString('latin1', 4, 8) !== 'ftyp') return false;
  return /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(b.toString('latin1', 8, 12));
}

function isCameraRaw(b: Buffer): boolean {
  if (b.length < 16) return false;
  const head = b.toString('latin1', 0, 16);
  // TIFF-based raws (CR2 has "CR" at 8; NEF/ARW/DNG are plain TIFF containers sharp could not decode), RAF, CR3, ORF, RW2
  return (
    head.startsWith('FUJIFILMCCD-RAW') ||
    b.toString('latin1', 8, 12) === 'crx ' ||
    /^(II\*\0|MM\0\*|IIRO|IIRS|IIU\0)/.test(head)
  );
}

/** Camera files can contain both a thumbnail and a larger JPEG preview.
 * Inspect a bounded number of start markers and decode the largest valid candidate. */
export async function rawPreview(input: Buffer): Promise<Buffer> {
  const marker = Buffer.from([0xff, 0xd8, 0xff]);
  const candidates: { offset: number; area: number }[] = [];
  let offset = 0;
  for (let i = 0; i < 24; i++) {
    offset = input.indexOf(marker, offset);
    if (offset < 0) break;
    try {
      const m = await sharp(input.subarray(offset), { limitInputPixels: 80_000_000 }).metadata();
      if (m.format === 'jpeg' && Math.max(m.width, m.height) >= 640) {
        candidates.push({ offset, area: m.width * m.height });
      }
    } catch { /* A marker inside compressed data may be accidental. */ }
    offset += marker.length;
  }
  for (const candidate of candidates.sort((a, b) => b.area - a.area).slice(0, 3)) {
    try {
      return await sharp(input.subarray(candidate.offset), { limitInputPixels: 80_000_000 })
        .rotate().jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer();
    } catch { /* Try the next preview. */ }
  }
  throw new Error('No usable embedded JPEG preview in this camera RAW file. Export as JPEG or TIFF first.');
}
