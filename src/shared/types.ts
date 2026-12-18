/**
 * Edify shared contracts. Used by the grading engine, the server (LLM
 * providers) and the client. Keep this file dependency-free.
 *
 * Core principle: the AI never edits pixels. It only chooses GradeParams.
 * The deterministic engine applies them, so the subject is never altered.
 */

/** Every numeric slider is in the range given in its comment. 0 = no change. */
export interface GradeParams {
  /** Exposure in stops, -3..3 */
  exposure: number;
  /** -100..100 */
  contrast: number;
  /** -100..100. Negative recovers bright areas. */
  highlights: number;
  /** -100..100. Positive lifts dark areas. */
  shadows: number;
  /** -100..100. Moves the white point. */
  whites: number;
  /** -100..100. Moves the black point (negative = deeper blacks). */
  blacks: number;
  /** -100..100. Negative = cooler/bluer, positive = warmer/amber. */
  temperature: number;
  /** -100..100. Negative = green, positive = magenta. */
  tint: number;
  /** -100..100. Smart saturation that protects already saturated colors and skin. */
  vibrance: number;
  /** -100..100. -100 = fully desaturated. */
  saturation: number;
  /** 0..100. Lifts blacks for a matte / film look. */
  fade: number;
  splitToning: SplitToning;
  /** Converts to black and white (after all colour ops, uses a luminance mix). */
  monochrome: boolean;
  /** 0..100. Film grain amount. */
  grain: number;
  /** Edge contrast and suggested masked background blur, both 0..100. */
  sharpness: number;
  backgroundBlur: number;
  /** -100..100. Negative darkens edges, positive lightens edges. */
  vignette: number;
  /** 0..100. Keeps skin tones close to natural when grading hard. */
  skinProtect: number;
  /** 0..100. Global mix between original (0) and full grade (100). */
  intensity: number;
}

export interface SplitToning {
  /** 0..360 */
  shadowHue: number;
  /** 0..100 */
  shadowSat: number;
  /** 0..360 */
  highlightHue: number;
  /** 0..100 */
  highlightSat: number;
  /** -100..100. Negative favours shadows, positive favours highlights. */
  balance: number;
}

/** Colour statistics in CIE L*a*b* space, used for "match a reference photo". */
export interface ColorStats {
  mean: [number, number, number];
  std: [number, number, number];
}

export interface ReferenceMatch {
  stats: ColorStats;
  /** 0..100 */
  strength: number;
}

/** Look categories the AI picks from. */
export const LOOK_CATEGORIES = [
  'natural',
  'bright-airy',
  'warm-film',
  'cinematic',
  'moody',
  'black-white',
  'retro',
  'vibrant',
  'neon-night',
  'pastel',
  'matte',
] as const;
export type LookCategory = (typeof LOOK_CATEGORIES)[number];

/** Vibes the user can pick for a batch. */
export const VIBES = [
  { id: 'auto', label: 'Let AI decide' },
  { id: 'wedding', label: 'Wedding' },
  { id: 'rave', label: 'Rave / Club' },
  { id: 'event', label: 'Event / Party' },
  { id: 'birthday', label: 'Birthday' },
  { id: 'memorial', label: 'Funeral / Memorial' },
  { id: 'home', label: 'Homes / Interiors' },
  { id: 'pets', label: 'Pets' },
  { id: 'wildlife', label: 'Wildlife' },
  { id: 'nature', label: 'Nature' },
  { id: 'portrait', label: 'Portrait' },
  { id: 'travel', label: 'Travel' },
  { id: 'fashion', label: 'Fashion / Editorial' },
  { id: 'street', label: 'Street' },
  { id: 'retro', label: 'Retro / Vintage' },
  { id: 'black-white', label: 'Black & White' },
  { id: 'cinematic', label: 'Cinematic' },
  { id: 'food', label: 'Food / Product' },
] as const;
export type VibeId = (typeof VIBES)[number]['id'];

export type ProviderId = 'openrouter' | 'openai' | 'anthropic' | 'gemini' | 'kimi' | 'openai-compatible' | 'local';

export interface ProviderConfig {
  provider: ProviderId;
  /** API key. Optional when the server has one configured via env. Never logged. */
  apiKey?: string;
  /** Model id override; the server has a sensible default per provider. */
  model?: string;
  /** Base URL, only for 'openai-compatible' (e.g. OpenRouter, Ollama, LM Studio). */
  baseUrl?: string;
}

export type BatchMode = 'per-photo' | 'unified';

/** One image sent for analysis: a small JPEG preview, never the full file. */
export interface AnalyzeImage {
  id: string;
  /** base64 JPEG without data: prefix, longest edge <= 1024px */
  jpegBase64: string;
  /** Optional cheap pre-computed stats to help the model (and local mode). */
  stats?: ImageStats;
}

export interface ImageStats {
  /** mean luminance 0..1 */
  meanLuma: number;
  /** Mean of the middle half of the image, a possible backlight cue. */
  centerLuma?: number;
  faceLuma?: number;
  /** std-dev of luminance 0..1 */
  lumaStd: number;
  /** fraction of pixels clipped near white / black */
  clippedHighlights: number;
  clippedShadows: number;
  /** mean saturation 0..1 */
  meanSat: number;
  /** average R,G,B 0..1 (for white balance hints) */
  meanRgb: [number, number, number];
}

export interface AnalyzeRequest {
  provider: ProviderConfig;
  vibe: VibeId;
  /** Free-text notes from the user, e.g. "golden hour feel, keep skin natural" */
  notes?: string;
  mode: BatchMode;
  images: AnalyzeImage[];
}

export interface PhotoAnalysis {
  id: string;
  /** Short human name of the look, e.g. "Soft Golden Wedding" */
  lookName: string;
  category: LookCategory;
  /** One or two sentences explaining the choice */
  reasoning: string;
  params: GradeParams;
}

export interface AnalyzeResponse {
  provider: ProviderId;
  model: string;
  results: PhotoAnalysis[];
  /** Per-image failures, the rest still succeed */
  errors: { id: string; message: string }[];
}

/* ---------------- Background ---------------- */

export type BackgroundMode = 'none' | 'blur' | 'color' | 'gradient' | 'image' | 'ai';

export interface BackgroundSettings {
  mode: BackgroundMode;
  /** for 'color' and first stop of 'gradient', CSS hex like #RRGGBB */
  color?: string;
  /** second stop for 'gradient' */
  color2?: string;
  /** 0..100 for 'blur' */
  blurAmount?: number;
  /** for 'ai': text prompt describing the new background */
  prompt?: string;
}

export interface SegmentRequest {
  /** base64 JPEG/PNG without data: prefix */
  imageBase64: string;
}

export interface SegmentResponse {
  width: number;
  height: number;
  /** base64 of a single-channel 8-bit PNG alpha mask (255 = person). Same size as the input image. */
  maskPngBase64: string;
}

export interface GenerateBackgroundRequest {
  provider: ProviderConfig;
  prompt: string;
  /** aspect hint */
  width: number;
  height: number;
}

export interface GenerateBackgroundResponse {
  /** base64 PNG/JPEG without prefix */
  imageBase64: string;
  mimeType: string;
}

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  defaultModel: string;
  /** true when the server has an API key for it in env, so the user doesn't need one */
  serverKeyConfigured: boolean;
  supportsVision: boolean;
  supportsImageGeneration: boolean;
  keyHelpUrl?: string;
  /** true when the user can connect by logging in at the provider (OAuth) instead of pasting a key */
  supportsLogin?: boolean;
}

export interface ApiError {
  error: string;
}

export const MAX_BATCH = 20;
