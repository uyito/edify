import type { GradeParams, LookCategory } from './types';
import { LOOK_CATEGORIES } from './types';

export const DEFAULT_PARAMS: GradeParams = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,
  fade: 0,
  splitToning: { shadowHue: 220, shadowSat: 0, highlightHue: 40, highlightSat: 0, balance: 0 },
  monochrome: false,
  sharpness: 0,
  backgroundBlur: 0,
  grain: 0,
  vignette: 0,
  skinProtect: 50,
  intensity: 100,
};

type NumKey = Exclude<keyof GradeParams, 'splitToning' | 'monochrome'>;

/** [min, max] for every numeric field. */
export const PARAM_RANGES: Record<NumKey, [number, number]> = {
  exposure: [-3, 3],
  contrast: [-100, 100],
  highlights: [-100, 100],
  shadows: [-100, 100],
  whites: [-100, 100],
  blacks: [-100, 100],
  temperature: [-100, 100],
  tint: [-100, 100],
  vibrance: [-100, 100],
  saturation: [-100, 100],
  fade: [0, 100],
  sharpness: [0, 100],
  backgroundBlur: [0, 100],
  grain: [0, 100],
  vignette: [-100, 100],
  skinProtect: [0, 100],
  intensity: [0, 100],
};

export const SPLIT_RANGES = {
  shadowHue: [0, 360],
  shadowSat: [0, 100],
  highlightHue: [0, 360],
  highlightSat: [0, 100],
  balance: [-100, 100],
} as const;

function toNum(v: unknown, fallback: number): number {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function wrapHue(h: number): number {
  return ((h % 360) + 360) % 360;
}

/**
 * Turns any (possibly malformed, partial, out-of-range) object from an LLM
 * into a valid GradeParams. Never throws.
 */
export function sanitizeParams(input: unknown): GradeParams {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out = structuredClone(DEFAULT_PARAMS);
  for (const key of Object.keys(PARAM_RANGES) as NumKey[]) {
    const [lo, hi] = PARAM_RANGES[key];
    out[key] = clamp(toNum(src[key], DEFAULT_PARAMS[key]), lo, hi);
  }
  const mono = src.monochrome;
  out.monochrome = mono === true || mono === 'true' || mono === 1;
  const st = (src.splitToning && typeof src.splitToning === 'object' ? src.splitToning : {}) as Record<string, unknown>;
  out.splitToning = {
    shadowHue: wrapHue(toNum(st.shadowHue, DEFAULT_PARAMS.splitToning.shadowHue)),
    shadowSat: clamp(toNum(st.shadowSat, 0), 0, 100),
    highlightHue: wrapHue(toNum(st.highlightHue, DEFAULT_PARAMS.splitToning.highlightHue)),
    highlightSat: clamp(toNum(st.highlightSat, 0), 0, 100),
    balance: clamp(toNum(st.balance, 0), -100, 100),
  };
  return out;
}

export function sanitizeCategory(v: unknown): LookCategory {
  return (LOOK_CATEGORIES as readonly string[]).includes(v as string) ? (v as LookCategory) : 'natural';
}
