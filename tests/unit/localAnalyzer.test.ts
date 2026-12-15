import { describe, expect, it } from 'vitest';
import { localAnalyze } from '../../src/shared/localAnalyzer';
import { sanitizeParams } from '../../src/shared/params';
import { LOOK_CATEGORIES, VIBES, type ImageStats } from '../../src/shared/types';
import { applyGrade, computeImageStats } from '../../src/shared/engine/index';

const normal: ImageStats = {
  meanLuma: 0.46,
  lumaStd: 0.22,
  clippedHighlights: 0.002,
  clippedShadows: 0.005,
  meanSat: 0.28,
  meanRgb: [0.46, 0.45, 0.44],
};

describe('localAnalyze', () => {
  it('returns valid, sanitized params for every vibe', () => {
    for (const v of VIBES) {
      const r = localAnalyze(normal, v.id);
      expect(r.params).toEqual(sanitizeParams(r.params));
      expect(LOOK_CATEGORIES).toContain(r.category);
      expect(r.lookName.length).toBeGreaterThan(2);
      expect(r.reasoning).toMatch(/^[A-Z].+\.$/);
    }
  });

  it('maps vibes to sensible looks', () => {
    expect(localAnalyze(normal, 'rave').category).toBe('neon-night');
    expect(localAnalyze(normal, 'black-white').params.monochrome).toBe(true);
    expect(localAnalyze(normal, 'retro').category).toBe('retro');
    expect(localAnalyze(normal, 'cinematic').category).toBe('cinematic');
    expect(['bright-airy', 'warm-film']).toContain(localAnalyze(normal, 'wedding').category);
    const portrait = localAnalyze(normal, 'portrait');
    expect(portrait.category).toBe('natural');
    expect(portrait.params.skinProtect).toBeGreaterThanOrEqual(80);
    expect(localAnalyze(normal, 'event').category).toBe('vibrant');
  });

  it('auto picks from stats', () => {
    expect(['moody', 'cinematic']).toContain(localAnalyze({ ...normal, meanLuma: 0.18, meanSat: 0.1 }, 'auto').category);
    expect(['vibrant', 'natural']).toContain(localAnalyze({ ...normal, meanLuma: 0.5, meanSat: 0.45 }, 'auto').category);
  });

  it('notes keywords influence the look', () => {
    expect(localAnalyze(normal, 'wedding', 'make it black and white please').params.monochrome).toBe(true);
    expect(localAnalyze(normal, 'auto', 'B&W').category).toBe('black-white');
    expect(localAnalyze(normal, 'auto', 'vintage feel').category).toBe('retro');
    expect(localAnalyze(normal, 'auto', 'moody and dramatic').category).toBe('moody');
    expect(localAnalyze(normal, 'auto', 'analog film').category).toBe('warm-film');
    const warm = localAnalyze(normal, 'portrait', 'warm').params.temperature;
    const cool = localAnalyze(normal, 'portrait', 'cool tones').params.temperature;
    expect(warm).toBeGreaterThan(cool);
  });

  it('corrects a dark image with positive exposure', () => {
    const dark: ImageStats = { ...normal, meanLuma: 0.15, clippedShadows: 0.2 };
    for (const v of ['auto', 'portrait', 'wedding', 'event'] as const) {
      const r = localAnalyze(dark, v);
      expect(r.params.exposure).toBeGreaterThan(0.3);
      expect(r.params.shadows).toBeGreaterThan(0);
    }
  });

  it('darkens a bright image and recovers clipped highlights', () => {
    const r = localAnalyze({ ...normal, meanLuma: 0.78, clippedHighlights: 0.08 }, 'portrait');
    expect(r.params.exposure).toBeLessThan(0);
    expect(r.params.highlights).toBeLessThan(-20);
  });

  it('neutralises a colour cast', () => {
    const warmCast = localAnalyze({ ...normal, meanRgb: [0.6, 0.45, 0.3] }, 'portrait');
    expect(warmCast.params.temperature).toBeLessThan(0);
    const coolCast = localAnalyze({ ...normal, meanRgb: [0.3, 0.45, 0.6] }, 'portrait');
    expect(coolCast.params.temperature).toBeGreaterThan(0);
    const green = localAnalyze({ ...normal, meanRgb: [0.4, 0.55, 0.4] }, 'portrait');
    expect(green.params.tint).toBeGreaterThan(0);
  });

  it('is robust to garbage stats', () => {
    const r = localAnalyze({} as ImageStats, 'auto', undefined);
    expect(r.params).toEqual(sanitizeParams(r.params));
    const r2 = localAnalyze({ ...normal, meanLuma: Number.NaN, meanRgb: [NaN, 1, 2] as never }, 'event');
    expect(Number.isFinite(r2.params.exposure)).toBe(true);
  });

  it('end to end: graded dark image ends up brighter', () => {
    const w = 64;
    const h = 64;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = 20 + (i % 40);
      data[i * 4 + 1] = 18 + (i % 30);
      data[i * 4 + 2] = 15 + (i % 25);
      data[i * 4 + 3] = 255;
    }
    const img = { data, width: w, height: h };
    const stats = computeImageStats(data, w, h);
    const r = localAnalyze(stats, 'auto');
    const out = applyGrade(img, r.params);
    expect(computeImageStats(out.data, w, h).meanLuma).toBeGreaterThan(stats.meanLuma + 0.05);
  });
});
