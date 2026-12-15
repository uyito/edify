import type { GradeParams, LookCategory } from './types';
import { DEFAULT_PARAMS } from './params';

export interface Preset {
  id: string;
  name: string;
  category: LookCategory;
  description: string;
  params: GradeParams;
}

type Overrides = Partial<Omit<GradeParams, 'splitToning'>> & { splitToning?: Partial<GradeParams['splitToning']> };

function make(over: Overrides): GradeParams {
  const p = structuredClone(DEFAULT_PARAMS);
  const { splitToning, ...rest } = over;
  Object.assign(p, rest);
  if (splitToning) p.splitToning = { ...p.splitToning, ...splitToning };
  return p;
}

export const PRESETS: Preset[] = [
  {
    id: 'clean-natural',
    name: 'Clean Natural',
    category: 'natural',
    description: 'True-to-life colour with a little extra depth and gently recovered highlights.',
    params: make({ contrast: 10, highlights: -15, shadows: 10, vibrance: 12, skinProtect: 60 }),
  },
  {
    id: 'bright-airy',
    name: 'Bright & Airy',
    category: 'bright-airy',
    description: 'Light, open and soft: lifted shadows, gentle contrast and clean warm whites.',
    params: make({
      exposure: 0.3,
      contrast: -12,
      highlights: -30,
      shadows: 30,
      whites: 8,
      temperature: 5,
      saturation: -8,
      vibrance: 8,
      fade: 6,
      splitToning: { highlightHue: 45, highlightSat: 8 },
      skinProtect: 65,
    }),
  },
  {
    id: 'warm-film',
    name: 'Warm Film',
    category: 'warm-film',
    description: 'Kodak-inspired warmth with soft matte blacks, muted greens and fine grain.',
    params: make({
      temperature: 16,
      contrast: 10,
      highlights: -18,
      shadows: 10,
      saturation: -10,
      vibrance: 6,
      fade: 14,
      splitToning: { shadowHue: 195, shadowSat: 12, highlightHue: 38, highlightSat: 18, balance: 10 },
      grain: 18,
      vignette: -15,
      skinProtect: 55,
    }),
  },
  {
    id: 'teal-orange',
    name: 'Teal & Orange',
    category: 'cinematic',
    description: 'Blockbuster look: teal shadows, warm highlights, deep contrast, natural skin.',
    params: make({
      contrast: 20,
      highlights: -22,
      shadows: 6,
      blacks: -8,
      saturation: -8,
      vibrance: 10,
      splitToning: { shadowHue: 190, shadowSat: 40, highlightHue: 32, highlightSat: 28, balance: -10 },
      vignette: -20,
      skinProtect: 70,
    }),
  },
  {
    id: 'moody',
    name: 'Moody Shadows',
    category: 'moody',
    description: 'Darker, desaturated and cool with heavy shadows and restrained highlights.',
    params: make({
      exposure: -0.25,
      contrast: 16,
      highlights: -30,
      shadows: -8,
      blacks: -8,
      temperature: -8,
      saturation: -28,
      splitToning: { shadowHue: 210, shadowSat: 20, highlightHue: 40, highlightSat: 8 },
      fade: 8,
      vignette: -30,
      skinProtect: 60,
    }),
  },
  {
    id: 'rich-bw',
    name: 'Rich Black & White',
    category: 'black-white',
    description: 'Deep, rich monochrome with full tonal range and a hint of grain.',
    params: make({
      monochrome: true,
      contrast: 24,
      highlights: -18,
      shadows: 12,
      blacks: -10,
      whites: 8,
      grain: 10,
      vignette: -12,
    }),
  },
  {
    id: 'retro-70s',
    name: 'Retro 70s',
    category: 'retro',
    description: 'Faded vintage print: warm cast, lifted blacks, greenish shadows and grain.',
    params: make({
      temperature: 20,
      tint: 5,
      contrast: -8,
      highlights: -15,
      fade: 28,
      saturation: -15,
      splitToning: { shadowHue: 165, shadowSat: 16, highlightHue: 42, highlightSat: 24 },
      grain: 25,
      vignette: -20,
      skinProtect: 40,
    }),
  },
  {
    id: 'vibrant-pop',
    name: 'Vibrant Pop',
    category: 'vibrant',
    description: 'Punchy, colourful and crisp while keeping skin tones believable.',
    params: make({ contrast: 16, highlights: -15, shadows: 12, whites: 5, vibrance: 35, saturation: 8, skinProtect: 60 }),
  },
  {
    id: 'neon-night',
    name: 'Neon Night',
    category: 'neon-night',
    description: 'Cool magenta-violet club light, deep blacks and saturated colour.',
    params: make({
      contrast: 18,
      blacks: -10,
      highlights: -12,
      temperature: -14,
      tint: 8,
      vibrance: 30,
      saturation: 8,
      splitToning: { shadowHue: 255, shadowSat: 35, highlightHue: 315, highlightSat: 12 },
      vignette: -25,
      skinProtect: 55,
    }),
  },
  {
    id: 'soft-pastel',
    name: 'Soft Pastel',
    category: 'pastel',
    description: 'Airy, low-contrast pastel palette with powdery highlights.',
    params: make({
      exposure: 0.2,
      contrast: -25,
      highlights: -15,
      shadows: 25,
      saturation: -20,
      vibrance: 12,
      fade: 18,
      splitToning: { shadowHue: 200, shadowSat: 10, highlightHue: 330, highlightSat: 10 },
      skinProtect: 60,
    }),
  },
  {
    id: 'matte-film',
    name: 'Matte Film',
    category: 'matte',
    description: 'Flat matte blacks, softened colour and gentle cool shadows.',
    params: make({
      fade: 35,
      contrast: 10,
      highlights: -10,
      saturation: -12,
      splitToning: { shadowHue: 210, shadowSat: 10, highlightHue: 40, highlightSat: 6 },
      grain: 8,
      skinProtect: 50,
    }),
  },
  {
    id: 'golden-wedding',
    name: 'Golden Wedding',
    category: 'bright-airy',
    description: 'Soft golden-hour glow for weddings: bright, warm, gentle and flattering on skin.',
    params: make({
      exposure: 0.2,
      temperature: 18,
      contrast: -6,
      highlights: -28,
      shadows: 25,
      fade: 8,
      vibrance: 10,
      saturation: -5,
      splitToning: { highlightHue: 40, highlightSat: 18, shadowHue: 30, shadowSat: 6 },
      skinProtect: 75,
    }),
  },
  {
    id: 'rave-neon',
    name: 'Rave Neon',
    category: 'neon-night',
    description: 'High-energy club look: electric blues and magentas, deep blacks, punchy colour.',
    params: make({
      contrast: 26,
      blacks: -15,
      highlights: -15,
      temperature: -20,
      tint: 12,
      vibrance: 45,
      saturation: 15,
      splitToning: { shadowHue: 240, shadowSat: 45, highlightHue: 300, highlightSat: 20, balance: -10 },
      vignette: -30,
      grain: 8,
      skinProtect: 50,
    }),
  },
  {
    id: 'classic-noir',
    name: 'Classic Noir',
    category: 'black-white',
    description: 'Hard-hitting film-noir monochrome: inky blacks, bright highlights, grain and vignette.',
    params: make({
      monochrome: true,
      contrast: 42,
      blacks: -18,
      whites: 10,
      highlights: -10,
      shadows: -5,
      grain: 22,
      vignette: -35,
    }),
  },
];

export function presetForCategory(c: LookCategory): Preset {
  return PRESETS.find((p) => p.category === c) ?? PRESETS[0];
}

export function getPreset(id: string): Preset | undefined {
  return PRESETS.find((p) => p.id === id);
}
