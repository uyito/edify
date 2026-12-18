import { faceLight } from './yunet/light';
/** Orchestrates a batch analysis: per-photo (parallel) or unified (one request for the set). */
import sharp from 'sharp';
import { computeImageStats } from '../shared/engine/index';
import { localAnalyze } from '../shared/localAnalyzer';
import { sanitizeCategory, sanitizeParams } from '../shared/params';
import type { AnalyzeImage, AnalyzeRequest, AnalyzeResponse, GradeParams, ImageStats, PhotoAnalysis } from '../shared/types';
import { buildPerPhotoPrompt, buildSystemPrompt, buildUnifiedPrompt, clampText, extractJson, RETRY_NOTE } from './prompt';
import { resolveProvider } from './providers/registry';
import { ProviderError, type AnalyzeCall, type ProviderAdapter, type ProviderContext, type ResolvedConfig, type VisionImage } from './providers/types';

export const PER_PHOTO_CONCURRENCY = 4;
const LOOK_NAME_MAX = 60;
const REASONING_MAX = 400;
/** errors that will fail every image the same way: stop early and report them */
const FATAL_KINDS = new Set(['auth', 'config', 'model']);

export interface AnalyzeOutcome {
  status: number;
  body: AnalyzeResponse | { error: string };
}

export function stripDataPrefix(b64: string): string {
  const i = b64.indexOf('base64,');
  return (b64.startsWith('data:') && i >= 0 ? b64.slice(i + 7) : b64).replace(/\s+/g, '');
}

export function sniffMime(b64: string): string {
  if (b64.startsWith('iVBOR')) return 'image/png';
  if (b64.startsWith('UklGR')) return 'image/webp';
  if (b64.startsWith('R0lGOD')) return 'image/gif';
  return 'image/jpeg';
}

function toVision(img: AnalyzeImage, label?: string): VisionImage {
  const base64 = stripDataPrefix(img.jpegBase64);
  return { base64, mimeType: sniffMime(base64), label };
}

function errMessage(err: unknown): string {
  if (err instanceof ProviderError) return err.message;
  return `Analysis failed: ${(err as Error)?.message ?? String(err)}`;
}

/** Calls the model and parses JSON; on a parse failure retries once with a "valid JSON only" note. */
async function callForJson(
  adapter: ProviderAdapter,
  call: AnalyzeCall,
  cfg: ResolvedConfig,
  ctx: ProviderContext,
): Promise<Record<string, unknown>> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const c = attempt === 0 ? call : { ...call, user: call.user + RETRY_NOTE };
    try {
      const text = await adapter.analyze(c, cfg, ctx);
      return extractJson(text);
    } catch (err) {
      lastErr = err;
      const retryable = !(err instanceof ProviderError) || err.kind === 'parse';
      if (!retryable) throw err;
    }
  }
  if (lastErr instanceof ProviderError) throw lastErr;
  throw new ProviderError(`The model did not return valid JSON (${(lastErr as Error)?.message ?? 'unknown error'}).`, 'parse', 502);
}

function toAnalysis(id: string, obj: Record<string, unknown>, params: GradeParams): PhotoAnalysis {
  return {
    id,
    lookName: clampText(obj.lookName ?? obj.look_name ?? obj.name, LOOK_NAME_MAX, 'Custom Grade'),
    category: sanitizeCategory(typeof obj.category === 'string' ? obj.category.trim().toLowerCase() : obj.category),
    reasoning: clampText(obj.reasoning ?? obj.reason ?? obj.explanation, REASONING_MAX, ''),
    params,
  };
}

/** Parses a per-photo answer. Accepts params nested under "params" or (leniently) at the top level. */
export function parsePerPhoto(id: string, obj: Record<string, unknown>): PhotoAnalysis {
  const raw = obj.params && typeof obj.params === 'object' ? obj.params : obj;
  return toAnalysis(id, obj, sanitizeParams(raw));
}

const TECH_KEYS = ['exposure', 'temperature', 'tint', 'highlights', 'shadows'] as const;

/** Unified mode: per-photo params = shared look + per-image technical offsets, then sanitized. */
export function mergeUnified(ids: string[], obj: Record<string, unknown>): PhotoAnalysis[] {
  const lookRaw = (obj.look && typeof obj.look === 'object' ? obj.look : obj.params) ?? {};
  const look = sanitizeParams(lookRaw);
  const per = new Map<string, Record<string, unknown>>();
  const list = Array.isArray(obj.perImage) ? obj.perImage : Array.isArray(obj.per_image) ? obj.per_image : [];
  for (const entry of list as unknown[]) {
    if (entry && typeof entry === 'object' && 'id' in entry) per.set(String((entry as { id: unknown }).id), entry as Record<string, unknown>);
  }
  return ids.map((id) => {
    const adj = per.get(id);
    const merged: GradeParams = structuredClone(look);
    if (adj) {
      for (const k of TECH_KEYS) {
        const v = typeof adj[k] === 'string' ? Number(adj[k]) : adj[k];
        if (typeof v === 'number' && Number.isFinite(v)) merged[k] = look[k] + v;
      }
    }
    return toAnalysis(id, obj, sanitizeParams(merged));
  });
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Decodes an image and computes ImageStats with the shared engine. */
export async function statsFromBase64(b64: string): Promise<ImageStats> {
  const { data, info } = await sharp(Buffer.from(stripDataPrefix(b64), 'base64'), { failOn: 'none' })
    .rotate()
    .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const px = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
  return computeImageStats(px, info.width, info.height, 4);
}

function finish(provider: AnalyzeRequest['provider']['provider'], model: string, results: PhotoAnalysis[], errors: AnalyzeResponse['errors'], fatal?: ProviderError): AnalyzeOutcome {
  if (results.length === 0 && fatal) return { status: fatal.httpStatus, body: { error: fatal.message } };
  return { status: 200, body: { provider, model, results, errors } };
}

async function analyzeLocal(req: AnalyzeRequest): Promise<AnalyzeOutcome> {
  const results: PhotoAnalysis[] = [];
  const errors: AnalyzeResponse['errors'] = [];
  const perImage: { id: string; stats: ImageStats }[] = [];
  for (const img of req.images) {
    try {
      const stats = img.stats ?? (await statsFromBase64(img.jpegBase64));
      // Optional metering must never block grading on an unsupported runtime.
      const faceLuma = await faceLight(Buffer.from(stripDataPrefix(img.jpegBase64), 'base64')).catch(() => undefined);
      perImage.push({ id: img.id, stats: { ...stats, faceLuma } });
    } catch (err) {
      errors.push({ id: img.id, message: `Could not read this image: ${(err as Error)?.message ?? String(err)}` });
    }
  }
  let scene: ImageStats | undefined;
  if (req.mode === 'unified' && perImage.length > 1) {
    // Component medians prevent a single flash or dark opener setting the look.
    const median = (read: (s: ImageStats) => number) => {
      const values = perImage.map(({ stats }) => read(stats)).sort((a, b) => a - b);
      const mid = Math.floor(values.length / 2);
      return (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2;
    };
    scene = {
      faceLuma: perImage.filter(({ stats }) => stats.faceLuma !== undefined).length > perImage.length / 2
        ? median(s => s.faceLuma ?? s.meanLuma) : undefined,
      meanLuma: median(s => s.meanLuma), meanSat: median(s => s.meanSat),
      lumaStd: median(s => s.lumaStd), clippedHighlights: median(s => s.clippedHighlights),
      clippedShadows: median(s => s.clippedShadows),
      meanRgb: [median(s => s.meanRgb[0]), median(s => s.meanRgb[1]), median(s => s.meanRgb[2])],
    };
  }
  for (const { id, stats } of perImage) {
    const a = localAnalyze(stats, req.vibe, req.notes, scene);
    results.push(toAnalysis(id, { ...a }, a.params));
  }
  return finish('local', 'edify-local', results, errors);
}

export async function runAnalyze(req: AnalyzeRequest, ctx: ProviderContext): Promise<AnalyzeOutcome> {
  if (req.provider.provider === 'local') return analyzeLocal(req);

  let adapter: ProviderAdapter;
  let cfg: ResolvedConfig;
  try {
    ({ adapter, cfg } = resolveProvider(req.provider, ctx.env));
  } catch (err) {
    if (err instanceof ProviderError) return { status: err.httpStatus, body: { error: err.message } };
    throw err;
  }
  const system = buildSystemPrompt();
  const results: PhotoAnalysis[] = [];
  const errors: AnalyzeResponse['errors'] = [];

  if (req.mode === 'unified') {
    const call: AnalyzeCall = {
      system,
      user: buildUnifiedPrompt(req.vibe, req.notes, req.images),
      images: req.images.map((im) => toVision(im, `Image id=${im.id}`)),
      maxTokens: 16000,
    };
    try {
      const obj = await callForJson(adapter, call, cfg, ctx);
      results.push(...mergeUnified(req.images.map((i) => i.id), obj));
      return finish(cfg.provider, cfg.model, results, errors);
    } catch (err) {
      const msg = errMessage(err);
      for (const im of req.images) errors.push({ id: im.id, message: msg });
      const fatal = err instanceof ProviderError && FATAL_KINDS.has(err.kind) ? err : undefined;
      return finish(cfg.provider, cfg.model, results, errors, fatal);
    }
  }

  let fatal: ProviderError | undefined;
  const outcomes = await mapPool(req.images, PER_PHOTO_CONCURRENCY, async (img) => {
    if (fatal) return { id: img.id, error: fatal.message };
    try {
      const obj = await callForJson(
        adapter,
        { system, user: buildPerPhotoPrompt(req.vibe, req.notes, img.stats), images: [toVision(img)] },
        cfg,
        ctx,
      );
      return { id: img.id, result: parsePerPhoto(img.id, obj) };
    } catch (err) {
      if (err instanceof ProviderError && FATAL_KINDS.has(err.kind)) fatal ??= err;
      return { id: img.id, error: errMessage(err) };
    }
  });
  for (const o of outcomes) {
    if ('result' in o && o.result) results.push(o.result);
    else errors.push({ id: o.id, message: o.error ?? 'Unknown error' });
  }
  return finish(cfg.provider, cfg.model, results, errors, fatal);
}
