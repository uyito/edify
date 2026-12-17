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
    throw new Error("Camera RAW files (CR2, NEF, ARW, DNG, RAF...) aren't supported yet. Export them as JPEG, TIFF or HEIC first.");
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
