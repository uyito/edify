/**
 * "Edify Local": a deterministic, no-API-key analyser (also the fallback when an
 * LLM provider fails). Auto-corrects exposure / white balance / clipping from cheap
 * image stats, then layers a creative look picked from the vibe, the stats and the
 * user's free-text notes.
 */
import type { GradeParams, ImageStats, LookCategory, VibeId } from './types';
import { sanitizeParams } from './params';
import { PRESETS, getPreset, presetForCategory, type Preset } from './presets';

export interface LocalAnalysis {
  lookName: string;
  category: LookCategory;
  reasoning: string;
  params: GradeParams;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

function srgbToLinear(v: number) {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function finite(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

interface Correction {
  exposure: number;
  temperature: number;
  tint: number;
  highlights: number;
  shadows: number;
  contrast: number;
  vibrance: number;
  notes: string[];
}

const NOTE_CATEGORIES: [RegExp, LookCategory, string?][] = [
  [/\bnoir\b/, 'black-white', 'classic-noir'],
  [/black\s*(and|&|n)\s*white|\bb\s*&\s*w\b|\bb\/w\b|\bbw\b|monochrome|\bmono\b|gr[ae]yscale/, 'black-white'],
  [/\bneon\b|\bclub\b|\brave\b|night\s*life|nightclub/, 'neon-night'],
  [/vintage|retro|\b70s\b|seventies|nostalgi/, 'retro'],
  [/pastel/, 'pastel'],
  [/\bmatte\b|faded|washed/, 'matte'],
  [/cinematic|movie|film\s*look|teal|blockbuster/, 'cinematic'],
  [/\bfilm\b|analog|kodak|portra|35\s*mm/, 'warm-film'],
  [/moody|dramatic|\bdark\b|gloomy/, 'moody'],
  [/bright|airy|light\s*and|high[-\s]?key/, 'bright-airy'],
  [/vibrant|punchy|colou?rful|\bpop\b|saturated|vivid/, 'vibrant'],
  [/natural|realistic|true[-\s]?to[-\s]?life|clean/, 'natural'],
];

function correctionFromStats(stats: ImageStats, vibe: VibeId): Correction {
  const notes: string[] = [];
  const meanLuma = clamp(finite(stats.meanLuma, 0.45), 0, 1);
  const std = clamp(finite(stats.lumaStd, 0.2), 0, 1);
  const clipH = clamp(finite(stats.clippedHighlights, 0), 0, 1);
  const clipS = clamp(finite(stats.clippedShadows, 0), 0, 1);
  const sat = clamp(finite(stats.meanSat, 0.25), 0, 1);
  const rgb = Array.isArray(stats.meanRgb) ? stats.meanRgb.map((v) => clamp(finite(v, 0.45), 0, 1)) : [0.45, 0.45, 0.45];

  // exposure toward a pleasing mean (lower for night / moody vibes)
  const night = vibe === 'rave' || vibe === 'cinematic';
  const target = night ? 0.36 : 0.46;
  let exposure = 0;
  // bright scenes (overcast sky, snow, high-key) are often meant to be bright: only
  // pull down gently, mostly when highlights are actually clipping
  const tooBright = meanLuma > 0.62 && (meanLuma > 0.72 || clipH > 0.05);
  if (meanLuma < target - 0.05 || tooBright) {
    const ev = Math.log2(srgbToLinear(target) / Math.max(srgbToLinear(meanLuma), 0.002));
    exposure = ev > 0 ? clamp(ev * 0.65, 0, 1.25) : clamp(ev * 0.35, -0.6, 0);
    // already clipped highlights: don't push brighter much
    if (exposure > 0 && clipH > 0.03) exposure *= 0.5;
    if (Math.abs(exposure) >= 0.1) notes.push(exposure > 0 ? 'brightened the underexposed frame' : 'pulled down the overexposed frame');
    else exposure = 0;
  }

  // white balance: partial grey-world (keeps some intentional warmth, e.g. sunsets)
  const m = (rgb[0] + rgb[1] + rgb[2]) / 3;
  let temperature = 0;
  let tint = 0;
  if (m > 0.04) {
    // Grey-world is only trustworthy on low-colour scenes: a colourful subject (green leaves,
    // a red apple, a sunset) is not a colour cast, so back off as mean saturation rises.
    const satT = clamp((sat - 0.18) / 0.27, 0, 1);
    const colourTrust = 1 - satT * satT * (3 - 2 * satT) * 0.85;
    const wbStrength = (vibe === 'rave' ? 0.25 : 0.6) * colourTrust;
    const warm = (rgb[0] - rgb[2]) / m; // >0 = warm cast
    const green = (rgb[1] - (rgb[0] + rgb[2]) / 2) / m; // >0 = green cast
    if (Math.abs(warm) > 0.08) temperature = clamp(-warm * 60 * wbStrength, -20, 20);
    if (Math.abs(green) > 0.04) tint = clamp(green * 120 * wbStrength, -15, 15);
    if (Math.abs(temperature) >= 4) notes.push(temperature < 0 ? 'neutralised a warm cast' : 'neutralised a cool cast');
    else temperature = 0;
    if (Math.abs(tint) >= 4) notes.push(tint > 0 ? 'removed a green tint' : 'removed a magenta tint');
    else tint = 0;
  }

  let highlights = 0;
  if (clipH > 0.01 || meanLuma > 0.65) {
    highlights = -clamp(15 + clipH * 250, 15, 40);
    notes.push('recovered bright highlights');
  }
  let shadows = 0;
  if (clipS > 0.04 || (meanLuma < 0.3 && !night)) {
    shadows = clamp(10 + clipS * 150, 10, 40);
    notes.push('lifted crushed shadows');
  }
  let contrast = 0;
  if (std < 0.14) {
    contrast = 12;
    notes.push('added depth to the flat tones');
  } else if (std > 0.32) contrast = -8;
  const vibrance = sat < 0.12 ? 12 : 0;
  return { exposure, temperature, tint, highlights, shadows, contrast, vibrance, notes };
}

function pickCategory(stats: ImageStats, vibe: VibeId, text: string): { category: LookCategory; presetId?: string; why: string } {
  for (const [re, cat, presetId] of NOTE_CATEGORIES) {
    if (re.test(text)) return { category: cat, presetId, why: 'your notes' };
  }
  const luma = finite(stats.meanLuma, 0.45);
  const sat = finite(stats.meanSat, 0.25);
  switch (vibe) {
    case 'wedding':
      return { category: 'bright-airy', presetId: 'golden-wedding', why: 'the wedding vibe' };
    case 'rave':
      return { category: 'neon-night', presetId: 'rave-neon', why: 'the rave vibe' };
    case 'event':
      return { category: 'vibrant', why: 'the party vibe' };
    case 'portrait':
      return { category: 'natural', why: 'the portrait vibe' };
    case 'travel':
      return luma < 0.3 ? { category: 'cinematic', why: 'the travel vibe at night' } : { category: 'vibrant', why: 'the travel vibe' };
    case 'fashion':
      return { category: luma > 0.55 ? 'matte' : 'cinematic', why: 'the editorial vibe' };
    case 'street':
      return { category: sat < 0.2 ? 'black-white' : 'moody', why: 'the street vibe' };
    case 'retro':
      return { category: 'retro', why: 'the retro vibe' };
    case 'black-white':
      return { category: 'black-white', why: 'the black & white vibe' };
    case 'cinematic':
      return { category: 'cinematic', why: 'the cinematic vibe' };
    case 'food':
      return { category: 'vibrant', why: 'the food vibe' };
    default: {
      if (luma < 0.3 && sat < 0.2) return { category: 'moody', why: 'the dim, muted light' };
      if (luma < 0.3) return { category: 'cinematic', why: 'the low-light scene' };
      if (sat > 0.35 && luma > 0.4) return { category: 'vibrant', why: 'the colourful daylight scene' };
      if (luma > 0.6) return { category: 'bright-airy', why: 'the bright, high-key scene' };
      if (sat < 0.15) return { category: 'matte', why: 'the soft, muted palette' };
      return { category: 'natural', why: 'the well-balanced scene' };
    }
  }
}

export function localAnalyze(stats: ImageStats, vibe: VibeId, notes?: string): LocalAnalysis {
  const safeStats: ImageStats = stats && typeof stats === 'object' ? stats : ({} as ImageStats);
  const text = String(notes ?? '').toLowerCase();
  const corr = correctionFromStats(safeStats, vibe);
  const pick = pickCategory(safeStats, vibe, text);
  let preset: Preset = (pick.presetId && getPreset(pick.presetId)) || presetForCategory(pick.category);
  if (preset.category !== pick.category) preset = presetForCategory(pick.category);
  const base = structuredClone(preset.params);

  // merge: corrections stack on top of the look so the photo is fixed AND styled
  const p: GradeParams = {
    ...base,
    exposure: base.exposure + corr.exposure,
    temperature: base.temperature + corr.temperature,
    tint: base.tint + corr.tint,
    highlights: Math.min(base.highlights, base.highlights * 0.5 + corr.highlights),
    shadows: Math.max(base.shadows, base.shadows * 0.5 + corr.shadows),
    contrast: base.contrast + corr.contrast,
    vibrance: base.vibrance + corr.vibrance,
  };

  const extras: string[] = [];
  if (/\bwarm(er)?\b|golden/.test(text)) {
    p.temperature += 12;
    extras.push('warmer');
  }
  if (/\bcool(er)?\b|\bcold\b|icy/.test(text)) {
    p.temperature -= 12;
    extras.push('cooler');
  }
  if (/\bbright(er)?\b/.test(text) && pick.category !== 'bright-airy') {
    p.exposure += 0.2;
    extras.push('brighter');
  }
  if (/\bgrain|grainy/.test(text) && !/no\s+grain/.test(text)) p.grain = Math.max(p.grain, 20);
  if (/no\s+grain/.test(text)) p.grain = 0;
  if (/skin/.test(text) || vibe === 'portrait' || vibe === 'wedding') p.skinProtect = Math.max(p.skinProtect, vibe === 'portrait' ? 85 : 75);
  if (/subtle|light touch|gentle/.test(text)) p.intensity = Math.min(p.intensity, 70);

  const params = sanitizeParams(p);
  // tidy numbers (LLM-like, readable in the UI)
  for (const k of Object.keys(params) as (keyof GradeParams)[]) {
    const v = params[k];
    if (typeof v === 'number') (params as unknown as Record<string, number>)[k] = k === 'exposure' ? Math.round(v * 100) / 100 : Math.round(v);
  }
  const fixes = corr.notes.length ? corr.notes.join(', ') : 'kept the balanced exposure and colour';
  const reasoning =
    `Edify Local ${fixes}, then applied the "${preset.name}" ${preset.category.replace(/-/g, ' ')} look based on ${pick.why}` +
    (extras.length ? `, nudged ${extras.join(' and ')} per your notes.` : '.');
  return { lookName: preset.name, category: preset.category, reasoning, params };
}

/** All preset ids known to the local analyser (handy for UIs / tests). */
export const LOCAL_PRESET_IDS = PRESETS.map((p) => p.id);
