/**
 * The pure colour part of the grade: a function of the input colour only,
 * which is baked into a 3D LUT (see lut.ts).
 *
 * Pipeline (input: encoded sRGB 0..1):
 *  1. reference colour transfer (Reinhard in CIE Lab, needs the image's own Lab stats)
 *  2. white balance (temperature / tint) — linear light, luminance preserving gains
 *  3. exposure — linear light, with a smooth highlight shoulder instead of hard clipping
 *  4. tone curve — perceptual (sRGB encoded) space: blacks/whites, shadows/highlights
 *     with smooth masks, contrast S-curve pivoting on mid grey. Applied as a 50/50 mix of
 *     a luminance-ratio application (hue/saturation preserving) and per-channel (film-like).
 *  5. vibrance / saturation — chroma scaling in Oklab (hue preserving)
 *  6. split toning — Oklab a/b offsets weighted by luminance, with balance
 *  7. skin protect — skin-like ORIGINAL pixels get their hue/chroma pulled back toward
 *     the colour after only the corrective steps (white balance + exposure)
 *  8. gamut mapping (chroma reduction in Oklab, no hue-shifting clipping)
 *  9. fade (matte lift of blacks), monochrome (luminance mix)
 * 10. intensity mix with the original colour
 */
import type { ColorStats, GradeParams } from '../types';
import {
  clamp,
  clamp01,
  hueDirectionOklab,
  labToLinear,
  linearToLab,
  linearToOklab,
  linearToSrgb,
  luminance,
  oklabToLinearGamut,
  smoothstep,
  srgbToLinear,
} from './color';

/** Internal: a fully resolved reference transfer (image stats -> reference stats). */
export interface ColorTransfer {
  src: ColorStats;
  ref: ColorStats;
  /** 0..1 */
  strength: number;
}

const MID_GREY = 0.46; // sRGB encoding of 18% grey

/** True when the colour part of the grade is a no-op. */
export function isColorIdentity(p: GradeParams, transfer?: ColorTransfer | null): boolean {
  if (p.intensity <= 0) return true;
  const st = p.splitToning;
  return (
    p.exposure === 0 &&
    p.contrast === 0 &&
    p.highlights === 0 &&
    p.shadows === 0 &&
    p.whites === 0 &&
    p.blacks === 0 &&
    p.temperature === 0 &&
    p.tint === 0 &&
    p.vibrance === 0 &&
    p.saturation === 0 &&
    p.fade === 0 &&
    !p.monochrome &&
    (st.shadowSat === 0 || st.balance === 100) &&
    (st.highlightSat === 0 || st.balance === -100) &&
    (!transfer || transfer.strength <= 0)
  );
}

/** Builds the 1D tone curve on perceptual (encoded) values. Returns null when identity. */
export function makeToneCurve(p: GradeParams): ((x: number) => number) | null {
  const blacks = clamp(p.blacks, -100, 100) / 100;
  const whites = clamp(p.whites, -100, 100) / 100;
  const sh = clamp(p.shadows, -100, 100) / 100;
  const hi = clamp(p.highlights, -100, 100) / 100;
  const c = clamp(p.contrast, -100, 100) / 100;
  if (blacks === 0 && whites === 0 && sh === 0 && hi === 0 && c === 0) return null;

  // shadow mask x(1-x)^4 peaks at x=0.2; multiplicative so pure black stays black (no wash-out)
  const kS = sh >= 0 ? sh * 1.4 : sh * 0.7;
  // highlight mask mirrored: peaks at x=0.8, pure white stays put (whites slider moves it)
  const kH = hi <= 0 ? -hi * 1.3 : -hi * 0.65;
  const p0 = MID_GREY;

  return (x0: number) => {
    let x = x0;
    // white / black points: smooth cubic offsets anchored at the opposite end
    if (blacks !== 0) {
      const u = 1 - x;
      x += blacks * 0.1 * u * u * u;
    }
    if (whites !== 0) x += whites * 0.14 * x * x * x;
    x = clamp01(x);
    if (kS !== 0) {
      const u = 1 - x;
      x += kS * x * u * u * u * u;
    }
    if (kH !== 0) {
      let z = 1 - x;
      const u = 1 - z;
      z += kH * z * u * u * u * u;
      x = 1 - z;
    }
    x = clamp01(x);
    if (c > 0) {
      // S-curve with slope 2 at mid grey, mixed in by contrast amount
      const s = x < p0 ? p0 * (x / p0) * (x / p0) : 1 - (1 - p0) * ((1 - x) / (1 - p0)) * ((1 - x) / (1 - p0));
      const a = c * 0.75;
      x = x + (s - x) * a;
    } else if (c < 0) {
      // flatten toward mid grey (blacks lift, whites dim)
      const a = -c * 0.6;
      const s = p0 + (x - p0) * 0.5;
      x = x + (s - x) * a;
    }
    return clamp01(x);
  };
}

/** Smooth skin-likeness 0..1 of an encoded sRGB colour (CIE Lab hue/chroma/lightness window). */
export function skinWeight(r: number, g: number, b: number): number {
  const lab = linearToLab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
  const L = lab[0];
  const C = Math.hypot(lab[1], lab[2]);
  if (C < 4 || L < 12) return 0;
  let h = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
  if (h < 0) h += 360;
  // typical skin hue (all ethnicities) ~ 30..80 deg in CIE Lab, centred ~55
  const dh = Math.min(Math.abs(h - 55), 360 - Math.abs(h - 55));
  const wh = Math.exp(-(dh * dh) / (2 * 20 * 20));
  const wc = smoothstep(4, 12, C) * (1 - smoothstep(48, 70, C));
  const wl = smoothstep(12, 28, L) * (1 - smoothstep(90, 98, L));
  return wh * wc * wl;
}

/**
 * Creates the colour grading function. The returned function maps encoded sRGB 0..1
 * (r,g,b) to encoded sRGB 0..1 written into `out`.
 */
export function makeColorGrader(p: GradeParams, transfer?: ColorTransfer | null) {
  const intensity = clamp(p.intensity, 0, 100) / 100;

  // --- reference transfer setup ---
  let tr: null | { sm: number[]; ss: number[]; rm: number[]; k: number } = null;
  if (transfer && transfer.strength > 0) {
    const { src, ref } = transfer;
    const ratio = (i: number, lo: number, hi: number) => {
      const s = Math.max(src.std[i], i === 0 ? 3 : 1.5);
      return clamp(ref.std[i] / s, lo, hi);
    };
    tr = {
      sm: [...src.mean],
      ss: [ratio(0, 0.6, 1.6), ratio(1, 0.4, 2.2), ratio(2, 0.4, 2.2)],
      rm: [...ref.mean],
      k: clamp01(transfer.strength),
    };
  }

  // --- white balance gains (linear light), normalised to keep white's luminance ---
  const t = clamp(p.temperature, -100, 100) / 100;
  const ti = clamp(p.tint, -100, 100) / 100;
  let gR = Math.pow(2, t * 0.42);
  let gB = Math.pow(2, -t * 0.62);
  let gG = Math.pow(2, -ti * 0.32);
  // magenta tint also nudges R and B up slightly (green-magenta axis)
  gR *= Math.pow(2, ti * 0.08);
  gB *= Math.pow(2, ti * 0.08);
  const norm = luminance(gR, gG, gB);
  gR /= norm;
  gG /= norm;
  gB /= norm;
  const ev = Math.pow(2, clamp(p.exposure, -3, 3));
  const mR = gR * ev;
  const mG = gG * ev;
  const mB = gB * ev;
  const mMax = Math.max(mR, mG, mB);
  const wbExpIdentity = mR === 1 && mG === 1 && mB === 1;
  // smooth highlight shoulder: maps [knee, mMax] -> [knee, 1] with slope 1 at the knee
  const knee = 0.72;
  const D = mMax - knee;
  const R = 1 - knee;
  const shoulderK = mMax > 1 ? 1 / R - 1 / D : 0;
  const shoulder = (v: number) => (v <= knee || shoulderK === 0 ? v : knee + (v - knee) / (1 + (v - knee) * shoulderK));

  const tone = makeToneCurve(p);

  // --- chroma ops ---
  const vib = clamp(p.vibrance, -100, 100) / 100;
  const sat = clamp(p.saturation, -100, 100) / 100;
  const satFactor = sat >= 0 ? 1 + sat * 0.9 : 1 + sat;
  const st = p.splitToning;
  const bal = clamp(st.balance, -100, 100) / 100;
  const sAmt = (clamp(st.shadowSat, 0, 100) / 100) * 0.075 * (bal > 0 ? 1 - bal : 1);
  const hAmt = (clamp(st.highlightSat, 0, 100) / 100) * 0.065 * (bal < 0 ? 1 + bal : 1);
  const sDir = hueDirectionOklab(st.shadowHue);
  const hDir = hueDirectionOklab(st.highlightHue);
  const skinK = clamp(p.skinProtect, 0, 100) / 100;
  const fade = clamp(p.fade, 0, 100) / 100;
  const mono = !!p.monochrome;
  const needOklab = vib !== 0 || sat !== 0 || sAmt > 0 || hAmt > 0 || (skinK > 0 && !mono);

  const lab = [0, 0, 0];
  const lin = [0, 0, 0];
  const ok = [0, 0, 0];
  const base = [0, 0, 0];

  return function grade(r0: number, g0: number, b0: number, out: Float32Array | number[], o = 0) {
    let r = r0;
    let g = g0;
    let b = b0;

    // 1. reference transfer (Lab Reinhard)
    if (tr) {
      linearToLab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b), lab);
      const L = lab[0];
      const A = lab[1];
      const B = lab[2];
      const L2 = (L - tr.sm[0]) * tr.ss[0] + tr.rm[0];
      const A2 = (A - tr.sm[1]) * tr.ss[1] + tr.rm[1];
      const B2 = (B - tr.sm[2]) * tr.ss[2] + tr.rm[2];
      labToLinear(
        clamp(L + (L2 - L) * tr.k, 0, 100),
        A + (A2 - A) * tr.k,
        B + (B2 - B) * tr.k,
        lin,
      );
      r = linearToSrgb(clamp01(lin[0]));
      g = linearToSrgb(clamp01(lin[1]));
      b = linearToSrgb(clamp01(lin[2]));
    }

    // 2-3. white balance + exposure in linear light
    let lr = srgbToLinear(r);
    let lg = srgbToLinear(g);
    let lb = srgbToLinear(b);
    if (!wbExpIdentity) {
      lr = shoulder(lr * mR);
      lg = shoulder(lg * mG);
      lb = shoulder(lb * mB);
    }
    base[0] = lr;
    base[1] = lg;
    base[2] = lb;

    // 4. tone curve
    if (tone) {
      const y = luminance(lr, lg, lb);
      // per channel
      const pr = srgbToLinear(tone(linearToSrgb(clamp01(lr))));
      const pg = srgbToLinear(tone(linearToSrgb(clamp01(lg))));
      const pb = srgbToLinear(tone(linearToSrgb(clamp01(lb))));
      // luminance ratio
      let qr = pr;
      let qg = pg;
      let qb = pb;
      // share of the luminance-ratio path; reduced when the ratio gets large (deep
      // shadows being lifted), which would otherwise amplify colour noise in near-blacks
      let wr = 0.5;
      if (y > 1e-6) {
        const k = srgbToLinear(tone(linearToSrgb(clamp01(y)))) / y;
        if (k > 1.5) wr = 0.75 / k;
        qr = lr * k;
        qg = lg * k;
        qb = lb * k;
        const mx = Math.max(qr, qg, qb);
        if (mx > 1) {
          // keep hue: desaturate toward the target luminance instead of clipping
          const yt = y * k;
          const s = (1 - yt) / (mx - yt);
          qr = yt + (qr - yt) * s;
          qg = yt + (qg - yt) * s;
          qb = yt + (qb - yt) * s;
        }
      } else wr = 0;
      lr = pr + (qr - pr) * wr;
      lg = pg + (qg - pg) * wr;
      lb = pb + (qb - pb) * wr;
    }

    // 5-8. chroma operations in Oklab
    if (needOklab) {
      linearToOklab(Math.max(0, lr), Math.max(0, lg), Math.max(0, lb), ok);
      const L = ok[0];
      let A = ok[1];
      let B = ok[2];
      const skin = skinK > 0 || vib !== 0 ? skinWeight(r0, g0, b0) : 0;
      if (vib !== 0 || sat !== 0) {
        const C = Math.hypot(A, B);
        let f = satFactor;
        if (vib !== 0) {
          const sn = clamp01(C / 0.2);
          const room = (1 - sn) * (1 - sn);
          if (vib > 0) f *= 1 + vib * 1.1 * room * (1 - 0.7 * skin);
          else f *= 1 + vib * (0.45 + 0.45 * room);
        }
        A *= f;
        B *= f;
      }
      if (sAmt > 0 || hAmt > 0) {
        const tl = clamp01(L + bal * 0.12);
        const ws = 1 - smoothstep(0.2, 0.72, tl);
        const wh = smoothstep(0.5, 0.92, tl);
        // keep tint subtle very near pure black (avoids coloured noise in crushed areas)
        const atten = smoothstep(0.0, 0.18, L);
        A += (sDir[0] * sAmt * ws + hDir[0] * hAmt * wh) * atten;
        B += (sDir[1] * sAmt * ws + hDir[1] * hAmt * wh) * atten;
      }
      if (skinK > 0 && !mono && skin > 0) {
        linearToOklab(Math.max(0, base[0]), Math.max(0, base[1]), Math.max(0, base[2]), lab);
        const C0 = Math.hypot(lab[1], lab[2]);
        const C = Math.hypot(A, B);
        if (C0 > 1e-4) {
          // natural hue, chroma follows the grade only mildly (but a full desaturation
          // still wins, so saturation -100 is always grey)
          const Cp = C0 * clamp(C / C0, Math.min(0.8, satFactor), 1.15);
          const pa = (lab[1] / C0) * Cp;
          const pb = (lab[2] / C0) * Cp;
          const w = skin * skinK;
          A += (pa - A) * w;
          B += (pb - B) * w;
        }
      }
      oklabToLinearGamut(L, A, B, lin);
      lr = lin[0];
      lg = lin[1];
      lb = lin[2];
    }

    // back to encoded
    let er = linearToSrgb(clamp01(lr));
    let eg = linearToSrgb(clamp01(lg));
    let eb = linearToSrgb(clamp01(lb));

    // 9. fade (matte): lift blacks, slightly soften the top end
    if (fade > 0) {
      const fd = (x: number) => {
        const u = 1 - x;
        return x + fade * 0.2 * u * u * u - fade * 0.06 * x * x * x;
      };
      er = fd(er);
      eg = fd(eg);
      eb = fd(eb);
    }

    if (mono) {
      const y = linearToSrgb(clamp01(luminance(srgbToLinear(er), srgbToLinear(eg), srgbToLinear(eb))));
      er = eg = eb = y;
    }

    // 10. intensity mix with the original colour
    if (intensity < 1) {
      er = r0 + (er - r0) * intensity;
      eg = g0 + (eg - g0) * intensity;
      eb = b0 + (eb - b0) * intensity;
    }
    out[o] = clamp01(er);
    out[o + 1] = clamp01(eg);
    out[o + 2] = clamp01(eb);
  };
}
