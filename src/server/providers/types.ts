import type { ProviderConfig, ProviderId, ProviderInfo } from '../../shared/types';

export type Env = Record<string, string | undefined>;

/** Runtime dependencies, injected so tests can point at mock servers. */
export interface ProviderContext {
  fetchImpl: typeof fetch;
  env: Env;
  /** per-request timeout in ms (default 120s) */
  timeoutMs?: number;
}

/** A config with key/model/baseUrl resolved from the request + env + defaults. */
export interface ResolvedConfig {
  provider: ProviderId;
  apiKey?: string;
  model: string;
  baseUrl: string;
}

export interface VisionImage {
  /** base64 without data: prefix */
  base64: string;
  mimeType: string;
  /** optional text label sent right before the image (unified mode) */
  label?: string;
}

export interface AnalyzeCall {
  system: string;
  user: string;
  images: VisionImage[];
  /** output token budget */
  maxTokens?: number;
}

export interface GeneratedImage {
  base64: string;
  mimeType: string;
}

export interface ProviderAdapter {
  info: Omit<ProviderInfo, 'serverKeyConfigured'> & { envKeys: string[] };
  /** whether an API key is mandatory (false for local / self-hosted) */
  requiresKey: boolean;
  resolve(config: ProviderConfig, env: Env): ResolvedConfig;
  analyze(call: AnalyzeCall, cfg: ResolvedConfig, ctx: ProviderContext): Promise<string>;
  listModels(cfg: ResolvedConfig, ctx: ProviderContext): Promise<string[]>;
  generateImage?(prompt: string, width: number, height: number, cfg: ResolvedConfig, ctx: ProviderContext): Promise<GeneratedImage>;
}

export type ProviderErrorKind = 'config' | 'auth' | 'model' | 'rate' | 'upstream' | 'refusal' | 'parse' | 'timeout' | 'bad-request';

/** An error whose message is safe and useful to show to the end user. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly kind: ProviderErrorKind,
    /** HTTP status to return from our API when this error is fatal for the request */
    readonly httpStatus: number,
    readonly upstreamStatus?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export function configError(message: string): ProviderError {
  return new ProviderError(message, 'config', 400);
}
