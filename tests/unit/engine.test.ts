import { describe, expect, it } from 'vitest';
import {
  applyGrade,
  blurImage,
  buildLut,
  compositeBackground,
  computeColorStats,
  computeImageStats,
  exportCube,
  makeGradientBackground,
  makeSolidBackground,
  type RGBAImage,
} from '../../src/shared/engine/index';
import { DEFAULT_PARAMS } from '../../src/shared/params';
import { PRESETS, presetForCategory } from '../../src/shared/presets';
import { LOOK_CATEGORIES, type GradeParams } from '../../src/shared/types';
import { linearToLab, srgbToLinear } from '../../src/shared/engine/color';

function params(over: Partial<GradeParams> = {}): GradeParams {
  return { ...structuredClone(DEFAULT_PARAMS), ...over };
}

/** Deterministic pseudo-random image covering the whole RGB cube plus smooth gradients. */
function synthImage(w: number, h: number, seed = 1): RGBAImage {
  const data = new Uint8ClampedArray(w * h * 4);
  let s = seed >>> 0;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      if (y < h / 2) {
        data[p] = rnd() * 256;
        data[p + 1] = rnd() * 256;
        data[p + 2] = rnd() * 256;
      } else {
        data[p] = (x / w) * 255;
        data[p + 1] = (y / h) * 255;
        data[p + 2] = 128 + 100 * Math.sin(x * 0.05);
      }
      data[p + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

function solid(w: number, h: number, r: number, g: number, b: number, a = 255): RGBAImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < data.length; p += 4) {
    data[p] = r;
    data[p + 1] = g;
    data[p + 2] = b;
    data[p + 3] = a;
  }
  return { data, width: w, height: h };
}

function maxDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

function meanChannel(img: RGBAImage, c: number): number {
  let s = 0;
  for (let p = c; p < img.data.length; p += 4) s += img.data[p];
  return s / (img.data.length / 4);
}

function lab(r: number, g: number, b: number) {
  return linearToLab(srgbToLinear(r / 255), srgbToLinear(g / 255), srgbToLinear(b / 255));
}

describe('applyGrade basics', () => {
  const img = synthImage(256, 256);

  it('identity params give back the original (and do not mutate input)', () => {
    const copy = new Uint8ClampedArray(img.data);
    const out = applyGrade(img, params());
    expect(out).not.toBe(img);
    expect(out.data).not.toBe(img.data);
    expect(maxDiff(out.data, img.data)).toBeLessThanOrEqual(1);
    expect(maxDiff(img.data, copy)).toBe(0);
  });

  it('identity LUT through the trilinear path is near-exact', () => {
    // applyGrade short-circuits identity, so check the LUT itself: trilinear
    // interpolation of an exact identity grid is exact
    const lut = buildLut(params());
    const n = 33;
    let worst = 0;
    for (let b = 0; b < n; b++)
      for (let g = 0; g < n; g++)
        for (let r = 0; r < n; r++) {
          const o = ((b * n + g) * n + r) * 3;
          worst = Math.max(worst, Math.abs(lut[o] - r / 32), Math.abs(lut[o + 1] - g / 32), Math.abs(lut[o + 2] - b / 32));
        }
    expect(worst * 255).toBeLessThan(0.5);
  });

  it('intensity 0 is identity even for a heavy grade', () => {
    const heavy = { ...PRESETS.find((p) => p.id === 'rave-neon')!.params, intensity: 0 };
    const out = applyGrade(img, heavy);
    expect(maxDiff(out.data, img.data)).toBeLessThanOrEqual(1);
  });

  it('alpha is preserved', () => {
    const a = solid(16, 16, 100, 150, 200, 77);
    const out = applyGrade(a, params({ exposure: 1, grain: 50, vignette: -50 }));
    for (let p = 3; p < out.data.length; p += 4) expect(out.data[p]).toBe(77);
  });

  it('monochrome gives R=G=B', () => {
    const out = applyGrade(img, params({ monochrome: true, contrast: 30, saturation: 50, splitToning: { shadowHue: 200, shadowSat: 50, highlightHue: 40, highlightSat: 50, balance: 0 } }));
    for (let p = 0; p < out.data.length; p += 4) {
      expect(out.data[p]).toBe(out.data[p + 1]);
      expect(out.data[p + 1]).toBe(out.data[p + 2]);
    }
  });

  it('exposure +1 brightens, -1 darkens', () => {
    const base = computeImageStats(img.data, img.width, img.height).meanLuma;
    const up = applyGrade(img, params({ exposure: 1 }));
    const down = applyGrade(img, params({ exposure: -1 }));
    expect(computeImageStats(up.data, 256, 256).meanLuma).toBeGreaterThan(base + 0.05);
    expect(computeImageStats(down.data, 256, 256).meanLuma).toBeLessThan(base - 0.05);
  });

  it('temperature +50 increases mean(R)-mean(B); -50 decreases it', () => {
    const d0 = meanChannel(img, 0) - meanChannel(img, 2);
    const warm = applyGrade(img, params({ temperature: 50 }));
    const cool = applyGrade(img, params({ temperature: -50 }));
    expect(meanChannel(warm, 0) - meanChannel(warm, 2)).toBeGreaterThan(d0 + 10);
    expect(meanChannel(cool, 0) - meanChannel(cool, 2)).toBeLessThan(d0 - 10);
  });

  it('tint +50 makes it more magenta (less green)', () => {
    const out = applyGrade(img, params({ tint: 50 }));
    const gm = (im: RGBAImage) => meanChannel(im, 1) - (meanChannel(im, 0) + meanChannel(im, 2)) / 2;
    expect(gm(out)).toBeLessThan(gm(img) - 5);
  });

  it('saturation -100 gives grey', () => {
    const out = applyGrade(img, params({ saturation: -100 }));
    for (let p = 0; p < out.data.length; p += 4) {
      const mx = Math.max(out.data[p], out.data[p + 1], out.data[p + 2]);
      const mn = Math.min(out.data[p], out.data[p + 1], out.data[p + 2]);
      expect(mx - mn).toBeLessThanOrEqual(2);
    }
  });

  it('saturation/vibrance +50 increase mean saturation', () => {
    const s0 = computeImageStats(img.data, 256, 256).meanSat;
    expect(computeImageStats(applyGrade(img, params({ saturation: 50 })).data, 256, 256).meanSat).toBeGreaterThan(s0 + 0.02);
    expect(computeImageStats(applyGrade(img, params({ vibrance: 50 })).data, 256, 256).meanSat).toBeGreaterThan(s0 + 0.01);
  });

  it('contrast increases luma std, negative contrast decreases it', () => {
    const s0 = computeImageStats(img.data, 256, 256).lumaStd;
    expect(computeImageStats(applyGrade(img, params({ contrast: 50 })).data, 256, 256).lumaStd).toBeGreaterThan(s0 + 0.01);
    expect(computeImageStats(applyGrade(img, params({ contrast: -50 })).data, 256, 256).lumaStd).toBeLessThan(s0 - 0.01);
  });

  it('shadows +50 lifts dark tones but keeps pure black; highlights -50 darkens bright tones', () => {
    const ramp = makeGradientBackground(4, 256, '#000000', '#ffffff');
    const lifted = applyGrade(ramp, params({ shadows: 50 }));
    const rec = applyGrade(ramp, params({ highlights: -50 }));
    const at = (im: RGBAImage, y: number) => im.data[y * 16];
    expect(at(lifted, 0)).toBeLessThanOrEqual(2);
    expect(at(lifted, 50)).toBeGreaterThan(at(ramp, 50) + 8);
    expect(at(rec, 210)).toBeLessThan(at(ramp, 210) - 8);
    // monotonic tone response
    for (let y = 1; y < 256; y++) {
      expect(at(lifted, y)).toBeGreaterThanOrEqual(at(lifted, y - 1));
      expect(at(rec, y)).toBeGreaterThanOrEqual(at(rec, y - 1));
    }
  });

  it('fade lifts blacks', () => {
    const black = solid(8, 8, 0, 0, 0);
    expect(applyGrade(black, params({ fade: 60 })).data[0]).toBeGreaterThan(15);
  });

  it('vignette darkens corners, not the centre', () => {
    const grey = solid(201, 151, 128, 128, 128);
    const out = applyGrade(grey, params({ vignette: -60 }));
    const px = (x: number, y: number) => out.data[(y * 201 + x) * 4];
    expect(px(100, 75)).toBe(128);
    expect(px(0, 0)).toBeLessThan(100);
    expect(px(200, 150)).toBeLessThan(100);
    const light = applyGrade(grey, params({ vignette: 60 }));
    expect(light.data[0]).toBeGreaterThan(140);
  });

  it('grain is deterministic per seed and differs between seeds', () => {
    const grey = solid(300, 200, 128, 128, 128);
    const a = applyGrade(grey, params({ grain: 50 }), { seed: 42 });
    const b = applyGrade(grey, params({ grain: 50 }), { seed: 42 });
    const c = applyGrade(grey, params({ grain: 50 }), { seed: 43 });
    expect(maxDiff(a.data, b.data)).toBe(0);
    expect(maxDiff(a.data, c.data)).toBeGreaterThan(0);
    expect(maxDiff(a.data, grey.data)).toBeGreaterThan(2);
    // monochromatic grain keeps greys grey
    for (let p = 0; p < a.data.length; p += 4) expect(a.data[p]).toBe(a.data[p + 2]);
  });

  it('skinProtect keeps skin closer to natural under a strong teal grade', () => {
    const skin = solid(16, 16, 224, 172, 140);
    const teal = (sp: number) =>
      params({
        // white balance / exposure count as corrections and are not protected;
        // skin protection guards against the creative colour grade
        saturation: 30,
        splitToning: { shadowHue: 185, shadowSat: 80, highlightHue: 185, highlightSat: 80, balance: 0 },
        skinProtect: sp,
      });
    const ref = lab(224, 172, 140);
    const dE = (im: RGBAImage) => {
      const l = lab(im.data[0], im.data[1], im.data[2]);
      return Math.hypot(l[1] - ref[1], l[2] - ref[2]);
    };
    const hueShift = (im: RGBAImage) => {
      const l = lab(im.data[0], im.data[1], im.data[2]);
      const d = Math.abs(Math.atan2(l[2], l[1]) - Math.atan2(ref[2], ref[1])) * (180 / Math.PI);
      return Math.min(d, 360 - d);
    };
    const g0 = applyGrade(skin, teal(0));
    const g100 = applyGrade(skin, teal(100));
    const d0 = dE(g0);
    const d100 = dE(g100);
    expect(d0).toBeGreaterThan(5);
    expect(d100).toBeLessThan(d0 * 0.75);
    expect(hueShift(g0)).toBeGreaterThan(8);
    expect(hueShift(g100)).toBeLessThan(hueShift(g0) * 0.3);
    // a non-skin colour (saturated blue) is not protected
    const blue = solid(4, 4, 40, 60, 200);
    const b0 = applyGrade(blue, teal(0)).data;
    const b100 = applyGrade(blue, teal(100)).data;
    expect(maxDiff(b0, b100)).toBeLessThanOrEqual(2);
  });

  it('reference match moves the Lab mean toward the reference', () => {
    const src = computeColorStats(img);
    const ref = { mean: [src.mean[0] + 10, src.mean[1] + 12, src.mean[2] + 20] as [number, number, number], std: src.std };
    const out = applyGrade(img, params(), { reference: { stats: ref, strength: 100 } });
    const got = computeColorStats(out);
    const dist = (m: number[]) => Math.hypot(m[0] - ref.mean[0], m[1] - ref.mean[1], m[2] - ref.mean[2]);
    expect(dist(got.mean)).toBeLessThan(dist(src.mean) * 0.5);
    // strength 0 = no-op
    const none = applyGrade(img, params(), { reference: { stats: ref, strength: 0 } });
    expect(maxDiff(none.data, img.data)).toBeLessThanOrEqual(1);
  });

  it('every preset produces finite, valid, changed output', () => {
    for (const p of PRESETS) {
      const out = applyGrade(img, p.params, { seed: 7 });
      expect(out.data.length).toBe(img.data.length);
      expect(maxDiff(out.data, img.data)).toBeGreaterThan(3);
      const st = computeImageStats(out.data, 256, 256);
      expect(Number.isFinite(st.meanLuma)).toBe(true);
      expect(st.meanLuma).toBeGreaterThan(0.1);
      expect(st.meanLuma).toBeLessThan(0.9);
      const lut = buildLut(p.params);
      let bad = 0;
      for (const v of lut) if (!(v >= 0 && v <= 1)) bad++;
      expect(bad).toBe(0);
    }
  });
});

describe('presets', () => {
  it('cover every look category and have unique ids', () => {
    for (const c of LOOK_CATEGORIES) expect(presetForCategory(c).category).toBe(c);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    expect(PRESETS.length).toBeGreaterThanOrEqual(LOOK_CATEGORIES.length + 2);
  });
});

describe('stats', () => {
  it('computeImageStats sanity', () => {
    const w = solid(10, 10, 255, 255, 255);
    const s = computeImageStats(w.data, 10, 10);
    expect(s.meanLuma).toBeCloseTo(1, 5);
    expect(s.clippedHighlights).toBe(1);
    expect(s.clippedShadows).toBe(0);
    expect(s.lumaStd).toBeCloseTo(0, 5);
    const r = computeImageStats(solid(10, 10, 255, 0, 0).data, 10, 10);
    expect(r.meanSat).toBeCloseTo(1, 5);
    expect(r.meanRgb[0]).toBeCloseTo(1, 5);
    expect(r.meanRgb[2]).toBeCloseTo(0, 5);
    const k = computeImageStats(solid(10, 10, 0, 0, 0).data, 10, 10);
    expect(k.clippedShadows).toBe(1);
    // RGB (3 channel) input
    const rgb = new Uint8Array([0, 0, 0, 255, 255, 255]);
    const s3 = computeImageStats(rgb, 2, 1, 3);
    expect(s3.meanLuma).toBeCloseTo(0.5, 5);
    expect(s3.lumaStd).toBeCloseTo(0.5, 5);
  });

  it('computeColorStats on known colours', () => {
    const white = computeColorStats(solid(8, 8, 255, 255, 255));
    expect(white.mean[0]).toBeCloseTo(100, 1);
    expect(Math.abs(white.mean[1])).toBeLessThan(0.5);
    expect(Math.abs(white.mean[2])).toBeLessThan(0.5);
    const red = computeColorStats(solid(8, 8, 255, 0, 0));
    // sRGB red: L*=53.24, a*=80.09, b*=67.20
    expect(red.mean[0]).toBeCloseTo(53.24, 0);
    expect(red.mean[1]).toBeCloseTo(80.09, 0);
    expect(red.mean[2]).toBeCloseTo(67.2, 0);
    expect(red.std[0]).toBeCloseTo(0, 3);
  });
});

describe('exportCube', () => {
  it('has header and 33^3 rows; identity rows match the grid', () => {
    const txt = exportCube(params(), undefined, { title: 'Test "Look"' });
    const lines = txt.trim().split('\n');
    expect(lines[0]).toBe('TITLE "Test  Look"');
    expect(lines[1]).toBe('LUT_3D_SIZE 33');
    expect(lines[2]).toBe('DOMAIN_MIN 0.0 0.0 0.0');
    expect(lines[3]).toBe('DOMAIN_MAX 1.0 1.0 1.0');
    const rows = lines.slice(4);
    expect(rows.length).toBe(33 ** 3);
    for (let i = 0; i < rows.length; i += 97) {
      const r = i % 33;
      const g = Math.floor(i / 33) % 33;
      const b = Math.floor(i / 1089);
      const v = rows[i].split(' ').map(Number);
      expect(rows[i]).toMatch(/^\d\.\d{6} \d\.\d{6} \d\.\d{6}$/);
      expect(v[0]).toBeCloseTo(r / 32, 5);
      expect(v[1]).toBeCloseTo(g / 32, 5);
      expect(v[2]).toBeCloseTo(b / 32, 5);
    }
  });

  it('respects size and intensity', () => {
    const p = params({ exposure: 1, intensity: 50 });
    const txt = exportCube(p, undefined, { size: 17 });
    expect(txt).toContain('LUT_3D_SIZE 17');
    expect(txt.trim().split('\n').length).toBe(4 + 17 ** 3);
    const full = buildLut(params({ exposure: 1 }), undefined, 17);
    const half = buildLut(p, undefined, 17);
    const i = (8 * 17 * 17 + 8 * 17 + 8) * 3; // mid grey
    expect(half[i]).toBeCloseTo(0.5 + (full[i] - 0.5) * 0.5, 4);
  });
});

describe('blur and compositing', () => {
  it('blur preserves the mean of a flat image and smooths an edge', () => {
    const flat = solid(50, 40, 90, 120, 200);
    const b = blurImage(flat, 5);
    expect(maxDiff(b.data, flat.data)).toBe(0);
    const edge = makeGradientBackground(40, 40, '#000000', '#000000');
    for (let y = 0; y < 40; y++) for (let x = 20; x < 40; x++) edge.data[(y * 40 + x) * 4] = 255;
    const be = blurImage(edge, 3);
    const v = be.data[(20 * 40 + 20) * 4];
    expect(v).toBeGreaterThan(60);
    expect(v).toBeLessThan(220);
    expect(meanChannel(be, 0)).toBeCloseTo(meanChannel(edge, 0), 0);
    expect(blurImage(edge, 0).data).toEqual(edge.data);
  });

  it('compositeBackground: exact fg where mask=255, bg where mask=0, mix between', () => {
    const fg = synthImage(20, 10, 3);
    const bg = makeSolidBackground(20, 10, '#00ff00');
    const mask = new Uint8Array(200);
    for (let i = 0; i < 200; i++) mask[i] = i < 100 ? 255 : i < 150 ? 0 : 128;
    const out = compositeBackground(fg, mask, bg);
    for (let i = 0; i < 200; i++) {
      const p = i * 4;
      if (i < 100) for (let c = 0; c < 4; c++) expect(out.data[p + c]).toBe(fg.data[p + c]);
      else if (i < 150) for (let c = 0; c < 4; c++) expect(out.data[p + c]).toBe(bg.data[p + c]);
      else expect(Math.abs(out.data[p + 1] - (fg.data[p + 1] * 128 + 255 * 127) / 255)).toBeLessThanOrEqual(1);
    }
    expect(() => compositeBackground(fg, mask, makeSolidBackground(10, 10, '#000'))).toThrow();
    expect(() => compositeBackground(fg, new Uint8Array(5), bg)).toThrow();
  });

  it('solid and gradient backgrounds', () => {
    const s = makeSolidBackground(3, 2, '#336699');
    expect(Array.from(s.data.slice(0, 4))).toEqual([0x33, 0x66, 0x99, 255]);
    expect(Array.from(makeSolidBackground(1, 1, '#abc').data)).toEqual([0xaa, 0xbb, 0xcc, 255]);
    const g = makeGradientBackground(2, 11, '#000000', '#ffffff');
    expect(g.data[0]).toBe(0);
    expect(g.data[(10 * 2) * 4]).toBe(255);
    expect(g.data[(5 * 2) * 4]).toBeGreaterThanOrEqual(127);
    expect(g.data[(5 * 2) * 4]).toBeLessThanOrEqual(128);
  });
});

describe('performance', () => {
  it('applyGrade on 4000x3000 in < 2s', () => {
    const w = 4000;
    const h = 3000;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = (i >> 2) & 255;
      data[i + 1] = (i >> 10) & 255;
      data[i + 2] = (i >> 7) & 255;
      data[i + 3] = 255;
    }
    const img = { data, width: w, height: h };
    const p = PRESETS.find((x) => x.id === 'warm-film')!.params; // colour + grain + vignette
    applyGrade({ data: data.subarray(0, 400 * 300 * 4), width: 400, height: 300 }, p); // warm-up
    const t0 = performance.now();
    const out = applyGrade(img, p, { seed: 1 });
    const ms = performance.now() - t0;
    const t1 = performance.now();
    applyGrade(img, p, { reference: { stats: { mean: [60, 5, 10], std: [20, 10, 12] }, strength: 80 } });
    const msRef = performance.now() - t1;
    console.log(`[perf] applyGrade 4000x3000 (warm-film): ${ms.toFixed(0)} ms; with reference match: ${msRef.toFixed(0)} ms`);
    expect(out.data.length).toBe(data.length);
    expect(ms).toBeLessThan(2000);
  });
});
