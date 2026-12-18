import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { MAX_BATCH, VIBES, type GenerateBackgroundResponse, type ProviderId, type SegmentResponse, type VibeId } from '../shared/types';
import { runAnalyze, stripDataPrefix } from './analyze';
import { listProviders, LOCAL_INFO, resolveProvider } from './providers/registry';
import { exchangeOpenRouterCode, openRouterAuthUrl } from './providers/openrouter';
import { convertToJpeg, rawPreview } from './convert';
import { ProviderError, type Env, type ProviderContext } from './providers/types';
import { getDefaultSegmenter, type Segmenter } from './segmentation/segmenter';

export interface AppOptions {
  fetchImpl?: typeof fetch;
  env?: Env;
  segmenter?: Segmenter;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_SEGMENT_BYTES = 25 * 1024 * 1024;

const decodedSize = (b64: string) => Math.floor((b64.length * 3) / 4);

const providerIds = ['openrouter', 'openai', 'anthropic', 'gemini', 'kimi', 'openai-compatible', 'local'] as const satisfies readonly ProviderId[];
const vibeIds = VIBES.map((v) => v.id) as [VibeId, ...VibeId[]];

const ProviderSchema = z.object({
  provider: z.enum(providerIds, { error: `provider must be one of: ${providerIds.join(', ')}` }),
  apiKey: z.string().max(4096).optional(),
  model: z.string().max(200).optional(),
  baseUrl: z.string().max(2048).optional(),
});

const ExchangeSchema = z.object({ code: z.string().min(1).max(2048), codeVerifier: z.string().min(43).max(128) });

const StatsSchema = z
  .object({
    meanLuma: z.number(),
    centerLuma: z.number().min(0).max(1).optional(),
    lumaStd: z.number(),
    clippedHighlights: z.number(),
    clippedShadows: z.number(),
    meanSat: z.number(),
    meanRgb: z.tuple([z.number(), z.number(), z.number()]),
  })
  .optional()
  .catch(undefined); // bad stats are just hints: drop them rather than fail

const ImageSchema = z.object({
  id: z.string().min(1, 'image id is required').max(200),
  jpegBase64: z
    .string({ error: 'jpegBase64 is required' })
    .min(16, 'jpegBase64 is empty')
    .transform(stripDataPrefix)
    .refine((s) => decodedSize(s) <= MAX_IMAGE_BYTES, 'image is larger than 8 MB; send a smaller preview (longest edge <= 1024px)')
    .refine((s) => /^[A-Za-z0-9+/_-]+={0,2}$/.test(s), 'jpegBase64 is not valid base64'),
  stats: StatsSchema,
});

const AnalyzeSchema = z.object({
  provider: ProviderSchema,
  vibe: z.enum(vibeIds, { error: `vibe must be one of: ${vibeIds.join(', ')}` }),
  notes: z.string().max(2000).optional(),
  mode: z.enum(['per-photo', 'unified'], { error: 'mode must be "per-photo" or "unified"' }),
  images: z
    .array(ImageSchema)
    .min(1, 'send at least one image')
    .max(MAX_BATCH, `a batch can contain at most ${MAX_BATCH} images`)
    .refine((arr) => new Set(arr.map((i) => i.id)).size === arr.length, 'image ids must be unique'),
});

const ProviderBodySchema = z.object({ provider: ProviderSchema });

const SegmentSchema = z.object({
  imageBase64: z
    .string({ error: 'imageBase64 is required' })
    .min(16, 'imageBase64 is empty')
    .transform(stripDataPrefix)
    .refine((s) => decodedSize(s) <= MAX_SEGMENT_BYTES, 'image is larger than 25 MB'),
});

const BackgroundSchema = z.object({
  provider: ProviderSchema,
  prompt: z.string().trim().min(1, 'describe the background you want').max(1000),
  width: z.number().positive().max(20000),
  height: z.number().positive().max(20000),
});

function zodMessage(err: z.ZodError): string {
  const issue = err.issues[0];
  const path = issue?.path?.length ? `${issue.path.join('.')}: ` : '';
  return `Invalid request: ${path}${issue?.message ?? 'bad input'}`;
}

function parseBody<T extends z.ZodType>(schema: T, req: Request, res: Response): z.infer<T> | undefined {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: zodMessage(parsed.error) });
    return undefined;
  }
  return parsed.data;
}

function sendProviderError(res: Response, err: unknown) {
  if (err instanceof ProviderError) {
    res.status(err.httpStatus).json({ error: err.message });
    return;
  }
  throw err;
}

export function buildBackgroundPrompt(prompt: string): string {
  return (
    `Photographic background plate for compositing a person in front of it: ${prompt.trim()}. ` +
    'Empty scene with no people, no animals in the foreground, no text, no logos, no watermark. ' +
    'Realistic natural perspective at eye level, soft natural lighting, high detail, slightly shallow depth of field.'
  );
}

export function createApp(opts: AppOptions = {}): express.Express {
  const env: Env = opts.env ?? process.env;
  const ctx: ProviderContext = {
    fetchImpl: opts.fetchImpl ?? globalThis.fetch.bind(globalThis),
    env,
    timeoutMs: env.EDIFY_PROVIDER_TIMEOUT_MS ? Number(env.EDIFY_PROVIDER_TIMEOUT_MS) : undefined,
  };
  const segmenter = () => opts.segmenter ?? getDefaultSegmenter();

  const app = express();
  app.disable('x-powered-by');
  // Raw upload for formats browsers can't decode (HEIC, TIFF, ...). Must come before the JSON parser.
  app.post('/api/convert', express.raw({ type: () => true, limit: '200mb' }), async (req, res) => {
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length === 0) {
      res.status(400).json({ error: 'No image data received.' });
      return;
    }
    try {
      const jpeg = req.query.raw === '1' ? await rawPreview(buf) : await convertToJpeg(buf);
      res.setHeader('content-type', 'image/jpeg');
      res.send(jpeg);
    } catch (err) {
      res.status(415).json({ error: (err as Error).message });
    }
  });

  app.use('/api', express.json({ limit: '60mb' }));

  app.get('/api/openrouter/config', (_req, res) => {
    res.json({ authUrl: openRouterAuthUrl(env) });
  });

  app.post('/api/openrouter/exchange', async (req, res) => {
    const body = parseBody(ExchangeSchema, req, res);
    if (!body) return;
    try {
      res.json({ key: await exchangeOpenRouterCode(body.code, body.codeVerifier, ctx) });
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/providers', (_req, res) => {
    res.json(listProviders(env));
  });

  app.post('/api/providers/models', async (req, res) => {
    const body = parseBody(ProviderBodySchema, req, res);
    if (!body) return;
    if (body.provider.provider === 'local') {
      res.json({ models: [LOCAL_INFO.defaultModel] });
      return;
    }
    try {
      const { adapter, cfg } = resolveProvider(body.provider, env);
      res.json({ models: await adapter.listModels(cfg, ctx) });
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.post('/api/providers/test', async (req, res) => {
    const body = parseBody(ProviderBodySchema, req, res);
    if (!body) return;
    if (body.provider.provider === 'local') {
      res.json({ ok: true, message: 'Edify Local is built in and needs no API key.' });
      return;
    }
    try {
      const { adapter, cfg } = resolveProvider(body.provider, env);
      const models = await adapter.listModels(cfg, ctx);
      const wanted = cfg.model.replace(/^models\//, '');
      if (wanted && models.length > 0 && !models.includes(wanted)) {
        res.json({
          ok: false,
          message: `Key works, but model "${wanted}" was not found for this key. Click "Fetch models" and pick one of the ${models.length} available models.`,
        });
        return;
      }
      res.json({
        ok: true,
        message: `Connected to ${adapter.info.label}${wanted ? ` (model ${wanted})` : ''}. ${models.length} model${models.length === 1 ? '' : 's'} available.`,
      });
    } catch (err) {
      if (err instanceof ProviderError) {
        res.json({ ok: false, message: err.message });
        return;
      }
      throw err;
    }
  });

  app.post('/api/analyze', async (req, res) => {
    const body = parseBody(AnalyzeSchema, req, res);
    if (!body) return;
    const outcome = await runAnalyze(body, ctx);
    res.status(outcome.status).json(outcome.body);
  });

  app.post('/api/segment', async (req, res) => {
    const body = parseBody(SegmentSchema, req, res);
    if (!body) return;
    const buf = Buffer.from(body.imageBase64, 'base64');
    let result;
    try {
      result = await segmenter().segment(buf);
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      const isInput = /unsupported image format|Input buffer|corrupt|dimensions/i.test(msg);
      res.status(isInput ? 400 : 500).json({
        error: isInput ? 'Could not read this image for person segmentation.' : `Person segmentation failed: ${msg.slice(0, 200)}`,
      });
      return;
    }
    const out: SegmentResponse = { width: result.width, height: result.height, maskPngBase64: result.maskPng.toString('base64') };
    res.json(out);
  });

  app.post('/api/background/generate', async (req, res) => {
    const body = parseBody(BackgroundSchema, req, res);
    if (!body) return;
    const id = body.provider.provider;
    if (id !== 'openai' && id !== 'gemini') {
      res.status(400).json({ error: "This provider can't generate images; choose OpenAI or Gemini, or upload a background." });
      return;
    }
    try {
      const { adapter, cfg } = resolveProvider(body.provider, env);
      if (!adapter.generateImage) throw new ProviderError("This provider can't generate images.", 'config', 400);
      const img = await adapter.generateImage(buildBackgroundPrompt(body.prompt), body.width, body.height, cfg, ctx);
      const out: GenerateBackgroundResponse = { imageBase64: img.base64, mimeType: img.mimeType };
      res.json(out);
    } catch (err) {
      sendProviderError(res, err);
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // JSON body errors and anything unexpected. Never echo request bodies (keys, images).
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const e = err as { type?: string; status?: number; message?: string };
    if (e?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON body' });
      return;
    }
    if (e?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request too large. Send smaller previews or fewer photos at once.' });
      return;
    }
    console.error('[edify] unexpected error:', e?.message ?? String(err));
    res.status(e?.status && e.status >= 400 && e.status < 600 ? e.status : 500).json({ error: 'Internal server error' });
  });

  return app;
}
