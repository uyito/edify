import type {
  BackgroundMode,
  BatchMode,
  ColorStats,
  GradeParams,
  ImageStats,
  LookCategory,
  ProviderId,
  VibeId,
} from '../../shared/types';

/** Plain RGBA pixels (structurally identical to the engine's RGBAImage). */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Single-channel person mask, 255 = person. */
export interface MaskData {
  data: Uint8Array;
  width: number;
  height: number;
}

export type PhotoStatus = 'ready' | 'analyzing' | 'graded' | 'error';

export interface Photo {
  id: string;
  /** Insertion order within the batch. */
  order: number;
  /** Full-resolution source: the original file, or its converted JPEG for HEIC/TIFF etc. */
  file: Blob;
  name: string;
  /** Oriented full-resolution size. */
  width: number;
  height: number;
  /** Preview pixels (<= 1024px) used for AI + editing. */
  preview: Pixels;
  /** Object URL of the ungraded preview (the "before"). */
  previewUrl: string;
  jpegBase64: string;
  stats: ImageStats;
  seed: number;
  status: PhotoStatus;
  error?: string;
  /** AI result (the "AI look"). */
  ai?: { lookName: string; category: LookCategory; reasoning: string; params: GradeParams };
  /** Current look (AI look, possibly edited). */
  look?: { lookName: string; category: LookCategory; params: GradeParams; edited: boolean };
  gradedUrl?: string;
  /** Signature of the look the current gradedUrl was rendered with. */
  renderedSig?: string;
  mask?: MaskData;
  maskError?: string;
}

/** Background spec passed to the render worker. */
export interface BackgroundSpec {
  mode: Exclude<BackgroundMode, 'none'>;
  color: string;
  color2: string;
  blurAmount: number;
  /** For 'image' and 'ai'. */
  image?: Blob;
  mask: MaskData;
}

export interface BackgroundState {
  mode: BackgroundMode;
  adaptiveBlur?: boolean;
  color: string;
  color2: string;
  blurAmount: number;
  prompt: string;
  /** Uploaded background (mode 'image'). */
  uploaded?: { blob: Blob; url: string; name: string };
  /** AI-generated background (mode 'ai'). */
  generated?: { blob: Blob; url: string; prompt: string };
}

export interface ReferenceState {
  name: string;
  url: string;
  stats: ColorStats;
  strength: number;
}

export interface ProviderSettings {
  provider: ProviderId;
  apiKeys: Partial<Record<ProviderId, string>>;
  models: Partial<Record<ProviderId, string>>;
  baseUrl: string;
}

export interface AppSettings {
  provider: ProviderSettings;
  vibe: VibeId;
  notes: string;
  mode: BatchMode;
}
