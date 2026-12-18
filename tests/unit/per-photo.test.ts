import { expect, it } from 'vitest';
import sharp from 'sharp';
import { buildPerPhotoPrompt, buildSystemPrompt } from '../../src/server/prompt';
import { rawPreview } from '../../src/server/convert';
import { localAnalyze } from '../../src/shared/localAnalyzer';
import { applyGrade, computeImageStats } from '../../src/shared/engine';
import { DEFAULT_PARAMS, sanitizeParams } from '../../src/shared/params';
import type { ImageStats } from '../../src/shared/types';

const scene: ImageStats = {
  meanLuma: .47, meanSat: .4, lumaStd: .24,
  clippedHighlights: .04, clippedShadows: 0, meanRgb: [.5, .45, .43],
};

it('protects colourful birthdays and preserves requested styles', () => {
  const grade = localAnalyze(scene, 'auto', 'birthday party').params;
  expect(grade.skinProtect).toBeGreaterThanOrEqual(80);
  expect(grade.vibrance).toBeLessThan(10);
  expect(grade.highlights).toBeLessThan(-25);
  expect(localAnalyze(scene, 'memorial', 'black and white').params.monochrome).toBe(true);
  expect(localAnalyze(scene, 'pets', 'cinematic').category).toBe('cinematic');
});

it('uses a dark centre to lift shadows without brightening a sky', () => {
  const pixels = new Uint8Array(8 * 8).fill(190);
  for (let y = 2; y < 6; y++) pixels.fill(40, y * 8 + 2, y * 8 + 6);
  const stats = computeImageStats(pixels, 8, 8, 1);
  expect(stats.centerLuma).toBeCloseTo(40 / 255);
  const p = localAnalyze({ ...stats, faceLuma: .2, centerLuma: .55 }, 'auto').params;
  expect(p.exposure).toBeLessThanOrEqual(0);
  expect(p.shadows).toBeGreaterThanOrEqual(30);
  expect(p.backgroundBlur).toBeGreaterThan(0);
  expect(localAnalyze(stats, 'wildlife').params.backgroundBlur).toBe(0);
});

it('sharpens edges without modifying alpha, flat areas or input', () => {
  const data = new Uint8ClampedArray(9 * 4);
  for (let i = 0; i < 9; i++) data.set([100,100,100,255], i * 4);
  data.set([120,120,120], 16);
  const img = { width: 3, height: 3, data };
  const grade = sanitizeParams({ sharpness: 200, backgroundBlur: -10 });
  expect(grade.sharpness).toBe(100);
  expect(grade.backgroundBlur).toBe(0);
  expect(applyGrade(img, grade).data[16]).toBeGreaterThan(120);
  expect(data[16]).toBe(120);
  expect(applyGrade(img, grade).data[19]).toBe(255);
  expect(applyGrade(img, { ...grade, intensity: 0 }).data).toEqual(data);
  data.fill(100);
  expect(applyGrade(img, { ...DEFAULT_PARAMS, sharpness: 50 }).data).toEqual(data);
});

it('sends measured reference context and independent filter instructions', () => {
  const text = buildPerPhotoPrompt('birthday', '', { ...scene, centerLuma: .22 });
  expect(text).toContain('independently');
  expect(text).toContain('0.22');
  expect(text).toContain('backgroundBlur');
  expect(buildSystemPrompt()).toContain('birthday');
  expect(buildSystemPrompt()).toContain('sharpness');
});

it('extracts the larger embedded JPEG and rejects missing previews', async () => {
  const jpeg = (width: number) => sharp({ create: { width, height: 400, channels: 3, background: 'blue' } }).jpeg().toBuffer();
  const raw = Buffer.concat([Buffer.from('FUJIFILMCCD-RAW'), await jpeg(640), await jpeg(1280)]);
  expect((await sharp(await rawPreview(raw)).metadata()).width).toBe(1280);
  await expect(rawPreview(Buffer.alloc(64))).rejects.toThrow(/RAW/);
});
