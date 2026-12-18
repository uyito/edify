/**
 * "Edify Local": a deterministic, no-API-key analyser (also the fallback when an
 * LLM provider fails). Auto-corrects exposure / white balance / clipping from cheap
 * image stats, then layers a creative look picked from the vibe, the stats and the
 * user's free-text notes.
 */
import { estimateExposure } from './exposure';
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
  const occasion = vibe === 'wedding' || vibe === 'event' || vibe === 'birthday';
  const target = night ? 0.36 : occasion && meanLuma < 0.3 ? 0.35 : 0.46;
  let exposure = 0;
  // bright scenes (overcast sky, snow, high-key) are often meant to be bright: only
  // pull down gently, mostly when highlights are actually clipping
  const tooBright = meanLuma > 0.62 && (meanLuma > 0.72 || clipH > 0.05);
  if (meanLuma < target - 0.05 || tooBright) {
    const ev = Math.log2(srgbToLinear(target) / Math.max(srgbToLinear(meanLuma), 0.002));
    exposure = ev > 0 ? clamp(ev * 0.65, 0, 1.25) : clamp(ev * 0.35, -0.6, 0);
    // Retain the direction of the technical fix. Keep intentional low-key
    // lighting and avoid driving the entire scene toward daylight.
    const estimate = estimateExposure(stats);
    if (!night && Number.isFinite(estimate)) {
      exposure = exposure * .65 + .35 * (ev > 0 ? clamp(estimate, 0, 1) : clamp(estimate, -.6, 0));
    }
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
    notes.push('softened bright highlights');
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
    case 'memorial':
    case 'home':
    case 'pets':
    case 'wildlife':
    case 'nature':
      return { category: 'natural', why: 'the ' + vibe + ' setting' };
    case 'birthday':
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

export function localAnalyze(stats: ImageStats, vibe: VibeId, notes?: string, lookStats?: ImageStats): LocalAnalysis {
  const safeStats: ImageStats = stats && typeof stats === 'object' ? stats : ({} as ImageStats);
  const text = String(notes ?? '').toLowerCase();
  if (vibe === 'auto') {
    if (/\b(wedding|bridal|bride|groom|nuptials)\b/.test(text)) vibe = 'wedding';
    else if (/\b(funeral|memorial|wake)\b/.test(text)) vibe = 'memorial';
    else if (/\b(interior|house|home|real estate|architecture)\b/.test(text)) vibe = 'home';
    else if (/\b(dogs?|puppy|cats?|pets?)\b/.test(text)) vibe = 'pets';
    else if (/\b(wildlife|birds?|safari)\b/.test(text)) vibe = 'wildlife';
    else if (/\b(nature|landscape|mountains?|forest)\b/.test(text)) vibe = 'nature';
    else if (/\bbirthday\b/.test(text)) vibe = 'birthday';
    else if (/\b(party|graduation|anniversary|quinceañera|celebration|baby shower)\b/.test(text)) vibe = 'event';
  }
  const scene = lookStats ?? safeStats;
  if (vibe === 'auto' && scene.faceLuma !== undefined) vibe = 'portrait';
  const corr = correctionFromStats(safeStats, vibe);
  const pick = pickCategory(scene, vibe, text);
  let preset: Preset = (pick.presetId && getPreset(pick.presetId)) || presetForCategory(pick.category);
  if (preset.category !== pick.category) preset = presetForCategory(pick.category);
  const base = structuredClone(preset.params);

  const wedding = pick.presetId === 'golden-wedding';
  const party = (vibe === 'event' || vibe === 'birthday') && pick.why !== 'your notes';
  const people = ['wedding', 'portrait', 'event', 'birthday', 'memorial'].includes(vibe);
  const center = safeStats.faceLuma ?? safeStats.centerLuma;
  if (typeof center === 'number' && center < .33 && safeStats.meanLuma - center > .12 && vibe !== 'rave') {
    corr.shadows = Math.max(corr.shadows, 30);
    corr.highlights = Math.min(corr.highlights, -20);
    corr.notes.push(safeStats.faceLuma !== undefined
      ? 'lifted shadows for the backlit face' : 'opened the dark centre while holding bright edges');
  }
  const detail = ['home', 'pets', 'wildlife', 'nature'].includes(vibe);
  base.sharpness = safeStats.meanLuma < .23 || base.grain > 15 ? 0 : detail ? 28 : people ? 12 : 16;
  if ((vibe === 'portrait' && safeStats.faceLuma !== undefined) || /blur (the )?background/.test(text)) base.backgroundBlur = 18;
  if (/no blur|keep (the )?background sharp/.test(text)) base.backgroundBlur = 0;
  if (/no sharpen/.test(text)) base.sharpness = 0;
  if (vibe === 'memorial' && pick.why !== 'your notes') {
    base.vibrance = 0;
    base.contrast = 3;
    base.saturation = -7;
    base.shadows = 18;
  }
  if (vibe === 'home' && safeStats.clippedHighlights > .01) {
    base.highlights = -36;
    base.shadows = 22;
  }
  if (detail && scene.meanSat > .32) base.vibrance = 0;
  if (vibe === 'nature' && scene.meanSat < .22) base.vibrance = 17;
  if (wedding) {
    // Keep white fabrics neutral and preserve the black point at receptions.
    base.temperature = 5;
    base.splitToning.highlightSat = 5;
    base.splitToning.shadowSat = 0;
    base.fade = 2;
    base.shadows = 12;
    base.exposure = safeStats.meanLuma > .55 || safeStats.clippedHighlights > .01 || safeStats.meanLuma < .3 ? 0 : .1;
  }
  if (party) {
    base.contrast = 8;
    base.vibrance = 18;
    base.saturation = 0;
    base.whites = 0;
    base.skinProtect = 82;
  }
  if (party || wedding) {
    if (scene.meanSat > .32) base.vibrance = 4;
    if (safeStats.clippedHighlights > .03) base.highlights = -35;
    if (/candle|lantern|golden hour/.test(text)) {
      corr.temperature *= .25;
      corr.exposure = Math.min(.35, corr.exposure);
      corr.shadows = Math.min(15, corr.shadows);
    }
  }

  // merge: corrections stack on top of the look so the photo is fixed AND styled
  const creative = lookStats ? correctionFromStats(scene, vibe) : corr;
  const p: GradeParams = {
    ...base,
    exposure: base.exposure + corr.exposure,
    temperature: base.temperature + corr.temperature,
    tint: base.tint + corr.tint,
    highlights: Math.min(base.highlights, base.highlights * 0.5 + corr.highlights),
    shadows: Math.max(base.shadows, base.shadows * 0.5 + corr.shadows),
    contrast: base.contrast + creative.contrast,
    vibrance: base.vibrance + creative.vibrance,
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
  if (/skin/.test(text) || people) p.skinProtect = Math.max(p.skinProtect, vibe === 'portrait' ? 85 : 75);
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
