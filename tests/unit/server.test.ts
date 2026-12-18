import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { extractJson } from '../../src/server/prompt';
import { mergeUnified } from '../../src/server/analyze';
import type { Segmenter } from '../../src/server/segmentation/segmenter';
import type { AnalyzeResponse, ProviderInfo } from '../../src/shared/types';

/* ------------------------------------------------------------------ */
/* Mock provider server                                                */
/* ------------------------------------------------------------------ */

interface Recorded {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage['headers'];
  body: any;
}
type Handler = (r: Recorded, res: ServerResponse) => void;

let mock: Server;
let mockUrl = '';
let recorded: Recorded[] = [];
let handler: Handler = (_r, res) => json(res, 500, { error: { message: 'no handler' } });

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

let app: Server;
let appUrl = '';
let fakeSegCalls = 0;
const fakeSegmenter: Segmenter = {
  async segment(buf) {
    fakeSegCalls++;
    const meta = await sharp(buf).metadata();
    const maskPng = await sharp({ create: { width: meta.width!, height: meta.height!, channels: 3, background: '#000000' } })
      .toColourspace('b-w')
      .png()
      .toBuffer();
    return { width: meta.width!, height: meta.height!, maskPng };
  },
};

let tinyJpeg = '';

beforeAll(async () => {
  mock = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      const u = new URL(req.url ?? '/', 'http://x');
      const r: Recorded = {
        method: req.method ?? '',
        path: u.pathname,
        query: u.searchParams,
        headers: req.headers,
        body: data ? JSON.parse(data) : undefined,
      };
      recorded.push(r);
      handler(r, res);
    });
  });
  await new Promise<void>((ok) => mock.listen(0, '127.0.0.1', ok));
  mockUrl = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;

  const env = {
    OPENAI_BASE_URL: mockUrl,
    ANTHROPIC_BASE_URL: mockUrl,
    GEMINI_BASE_URL: mockUrl,
    MOONSHOT_BASE_URL: `${mockUrl}/v1`,
    GOOGLE_API_KEY: 'server-google-key',
  };
  const express = createApp({ env, segmenter: fakeSegmenter });
  app = await new Promise<Server>((ok) => {
    const s = express.listen(0, '127.0.0.1', () => ok(s));
  });
  appUrl = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;

  tinyJpeg = (await sharp({ create: { width: 48, height: 32, channels: 3, background: '#996644' } }).jpeg().toBuffer()).toString('base64');
});

afterAll(async () => {
  await new Promise((ok) => app.close(ok));
  await new Promise((ok) => mock.close(ok));
});

beforeEach(() => {
  recorded = [];
});

async function post(path: string, body: unknown) {
  const res = await fetch(appUrl + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
}

const goodAnswer = {
  lookName: 'Soft Golden Wedding',
  category: 'warm-film',
  reasoning: 'Lifted exposure and warm highlights.',
  params: {
    exposure: 9, // out of range -> 3
    contrast: -250, // -> -100
    temperature: 12,
    splitToning: { shadowHue: 400, shadowSat: 150, highlightHue: 40, highlightSat: 10, balance: 0 },
    monochrome: 'false',
    skinProtect: 80,
  },
};

function chatCompletion(content: string) {
  return { id: 'x', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] };
}

function anthropicMessage(text: string, stop_reason = 'end_turn') {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text }],
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  };
}

const req = (provider: Record<string, unknown>, n = 1, extra: Record<string, unknown> = {}) => ({
  provider,
  vibe: 'wedding',
  notes: 'keep skin natural',
  mode: 'per-photo',
  images: Array.from({ length: n }, (_, i) => ({ id: `img${i}`, jpegBase64: tinyJpeg })),
  ...extra,
});

/* ------------------------------------------------------------------ */

describe('basic routes', () => {
  it('health', async () => {
    const res = await fetch(`${appUrl}/api/health`);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('lists providers with serverKeyConfigured from env', async () => {
    const list = (await (await fetch(`${appUrl}/api/providers`)).json()) as ProviderInfo[];
    expect(list.map((p) => p.id)).toEqual(['openrouter', 'openai', 'anthropic', 'gemini', 'kimi', 'openai-compatible', 'local']);
    const by = Object.fromEntries(list.map((p) => [p.id, p]));
    expect(by.gemini.serverKeyConfigured).toBe(true); // GOOGLE_API_KEY
    expect(by.openai.serverKeyConfigured).toBe(false);
    expect(by.openai.defaultModel).toBe('gpt-5-mini');
    expect(by.anthropic.defaultModel).toBe('claude-opus-5-5');
    expect(by.gemini.defaultModel).toBe('gemini-2.5-flash');
    expect(by.kimi.defaultModel).toBe('kimi-latest');
    expect(by.local.label).toContain('Edify Local');
    expect(by.openai.supportsImageGeneration && by.gemini.supportsImageGeneration).toBe(true);
    expect(by.anthropic.supportsImageGeneration).toBe(false);
    expect(JSON.stringify(list)).not.toContain('server-google-key');
  });

  it('unknown api route -> 404 json', async () => {
    const res = await fetch(`${appUrl}/api/nope`);
    expect(res.status).toBe(404);
  });

  it('invalid JSON body -> 400', async () => {
    const res = await fetch(`${appUrl}/api/analyze`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
    expect(res.status).toBe(400);
  });
});

describe('analyze validation', () => {
  it('21 images -> 400', async () => {
    const r = await post('/api/analyze', req({ provider: 'openai', apiKey: 'k' }, 21));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/at most 20/);
    expect(recorded).toHaveLength(0);
  });
  it('0 images, bad vibe, bad mode, missing base64 -> 400', async () => {
    expect((await post('/api/analyze', req({ provider: 'openai', apiKey: 'k' }, 0))).status).toBe(400);
    expect((await post('/api/analyze', req({ provider: 'openai', apiKey: 'k' }, 1, { vibe: 'disco' }))).status).toBe(400);
    expect((await post('/api/analyze', req({ provider: 'openai', apiKey: 'k' }, 1, { mode: 'all' }))).status).toBe(400);
    const r = await post('/api/analyze', { ...req({ provider: 'openai', apiKey: 'k' }), images: [{ id: 'a' }] });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/jpegBase64/);
  });
  it('oversized image -> 400', async () => {
    const big = 'A'.repeat(12 * 1024 * 1024);
    const r = await post('/api/analyze', { ...req({ provider: 'openai', apiKey: 'k' }), images: [{ id: 'a', jpegBase64: big }] });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/8 MB/);
  });
  it('missing key -> 400 with a clear message', async () => {
    const r = await post('/api/analyze', req({ provider: 'openai' }));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/No API key.*OPENAI_API_KEY/);
    expect(recorded).toHaveLength(0);
  });
  it('openai-compatible without baseUrl -> 400', async () => {
    const r = await post('/api/analyze', req({ provider: 'openai-compatible', model: 'llava' }));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/base URL/);
  });
});

describe('OpenAI', () => {
  it('sends the right request and returns sanitized params', async () => {
    handler = (_r, res) => json(res, 200, chatCompletion(JSON.stringify(goodAnswer)));
    const r = await post('/api/analyze', req({ provider: 'openai', apiKey: 'sk-test-123456' }, 2));
    expect(r.status).toBe(200);
    const body = r.body as AnalyzeResponse;
    expect(body.provider).toBe('openai');
    expect(body.model).toBe('gpt-5-mini');
    expect(body.errors).toEqual([]);
    expect(body.results.map((x) => x.id).sort()).toEqual(['img0', 'img1']);
    const p = body.results[0].params;
    expect(p.exposure).toBe(3);
    expect(p.contrast).toBe(-100);
    expect(p.temperature).toBe(12);
    expect(p.splitToning.shadowHue).toBe(40);
    expect(p.splitToning.shadowSat).toBe(100);
    expect(p.monochrome).toBe(false);
    expect(p.intensity).toBe(100);
    expect(body.results[0].category).toBe('warm-film');
    expect(body.results[0].lookName).toBe('Soft Golden Wedding');

    expect(recorded).toHaveLength(2);
    const call = recorded[0];
    expect(call.method).toBe('POST');
    expect(call.path).toBe('/v1/chat/completions');
    expect(call.headers.authorization).toBe('Bearer sk-test-123456');
    expect(call.body.model).toBe('gpt-5-mini');
    expect(call.body.response_format).toEqual({ type: 'json_object' });
    expect(call.body.max_completion_tokens).toBeGreaterThan(1000);
    expect(call.body.max_tokens).toBeUndefined();
    expect(call.body.temperature).toBeUndefined();
    expect(call.body.messages[0].role).toBe('system');
    expect(call.body.messages[0].content).toMatch(/colorist/);
    const parts = call.body.messages[1].content;
    const img = parts.find((p: any) => p.type === 'image_url');
    expect(img.image_url.url.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(img.image_url.url.slice(23)).toBe(tinyJpeg);
    expect(img.image_url.detail).toBe('high');
    const text = parts.find((p: any) => p.type === 'text').text;
    expect(text).toMatch(/Wedding/);
    expect(text).toMatch(/keep skin natural/);
  });

  it('includes provided stats as hints', async () => {
    handler = (_r, res) => json(res, 200, chatCompletion(JSON.stringify(goodAnswer)));
    const stats = { meanLuma: 0.21, lumaStd: 0.1, clippedHighlights: 0.02, clippedShadows: 0.1, meanSat: 0.3, meanRgb: [0.4, 0.3, 0.2] };
    const r = await post('/api/analyze', { ...req({ provider: 'openai', apiKey: 'k' }), images: [{ id: 'a', jpegBase64: tinyJpeg, stats }] });
    expect(r.status).toBe(200);
    const text = recorded[0].body.messages[1].content.at(-1).text;
    expect(text).toMatch(/mean luminance 0\.21/);
    expect(text).toMatch(/warm\/orange cast/);
  });

  it('handles fenced JSON and retries once on garbage', async () => {
    let n = 0;
    handler = (_r, res) => {
      n++;
      json(res, 200, chatCompletion(n === 1 ? 'Sure! I would grade it warm and soft.' : 'Here you go:\n```json\n' + JSON.stringify(goodAnswer) + '\n```\nEnjoy'));
    };
    const r = await post('/api/analyze', req({ provider: 'openai', apiKey: 'k' }));
    expect(r.status).toBe(200);
    expect(r.body.results).toHaveLength(1);
    expect(r.body.results[0].params.exposure).toBe(3);
    expect(recorded).toHaveLength(2);
    expect(recorded[1].body.messages[1].content.at(-1).text).toMatch(/Return valid JSON only/);
  });

  it('reports a per-image error after two garbage answers without failing the batch', async () => {
    handler = (_r, res) => json(res, 200, chatCompletion('no json here'));
    const r = await post('/api/analyze', req({ provider: 'openai', apiKey: 'k' }));
    expect(r.status).toBe(200);
    expect(r.body.results).toHaveLength(0);
    expect(r.body.errors[0].message).toMatch(/JSON/);
  });

  it('401 -> clear invalid key error', async () => {
    handler = (_r, res) => json(res, 401, { error: { message: 'Incorrect API key provided: sk-bad***', type: 'invalid_request_error', code: 'invalid_api_key' } });
    const r = await post('/api/analyze', req({ provider: 'openai', apiKey: 'sk-bad-key-000' }, 3));
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/Invalid API key/);
    expect(r.body.error).not.toContain('sk-bad-key-000');
  });

  it('404 model -> tells the user to fetch models', async () => {
    handler = (_r, res) => json(res, 404, { error: { message: 'The model `gpt-9` does not exist', code: 'model_not_found' } });
    const r = await post('/api/analyze', req({ provider: 'openai', apiKey: 'k', model: 'gpt-9' }));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Model "gpt-9" not found.*Fetch models/);
  });

  it('429 on some images -> partial success with errors[]', async () => {
    handler = (r, res) => {
      const isSecond = JSON.stringify(r.body).includes(tinyJpeg) && recorded.length === 2;
      if (isSecond) json(res, 429, { error: { message: 'Rate limit reached' } });
      else json(res, 200, chatCompletion(JSON.stringify(goodAnswer)));
    };
    const r = await post('/api/analyze', req({ provider: 'openai', apiKey: 'k' }, 3));
    expect(r.status).toBe(200);
    expect(r.body.results).toHaveLength(2);
    expect(r.body.errors).toHaveLength(1);
    expect(r.body.errors[0].message).toMatch(/rate limit/i);
  });

  it('unified mode: one request, look + per-image corrections merged', async () => {
    handler = (_r, res) =>
      json(
        res,
        200,
        chatCompletion(
          JSON.stringify({
            lookName: 'Golden Hour Set',
            category: 'bright-airy',
            reasoning: 'Consistent airy look.',
            look: { exposure: 0.3, temperature: 10, tint: 2, highlights: -20, shadows: 15, contrast: -5, vibrance: 10 },
            perImage: [
              { id: 'img0', exposure: 0.5, temperature: -15, tint: 0, highlights: -10, shadows: 10 },
              { id: 'img1', exposure: 2.9, temperature: 100, tint: '3', highlights: 0, shadows: 0 },
            ],
          }),
        ),
      );
    const r = await post('/api/analyze', req({ provider: 'openai', apiKey: 'k' }, 3, { mode: 'unified' }));
    expect(r.status).toBe(200);
    expect(recorded).toHaveLength(1);
    const parts = recorded[0].body.messages[1].content;
    expect(parts.filter((p: any) => p.type === 'image_url')).toHaveLength(3);
    const labels = parts.filter((p: any) => p.type === 'text').map((p: any) => p.text);
    expect(labels).toContain('Image id=img0');
    expect(labels).toContain('Image id=img2');
    expect(parts[0]).toEqual({ type: 'text', text: 'Image id=img0' });
    expect(parts[1].type).toBe('image_url');

    const by = Object.fromEntries((r.body as AnalyzeResponse).results.map((x) => [x.id, x]));
    expect(by.img0.params.exposure).toBeCloseTo(0.8);
    expect(by.img0.params.temperature).toBe(-5);
    expect(by.img0.params.highlights).toBe(-30);
    expect(by.img0.params.shadows).toBe(25);
    expect(by.img0.params.vibrance).toBe(10);
    expect(by.img1.params.exposure).toBe(3); // 0.3 + 2.9 clamped
    expect(by.img1.params.temperature).toBe(100); // clamped
    expect(by.img1.params.tint).toBe(5);
    expect(by.img2.params.exposure).toBeCloseTo(0.3); // omitted -> look only
    expect(by.img2.params.temperature).toBe(10);
    for (const x of Object.values(by)) {
      expect(x.lookName).toBe('Golden Hour Set');
      expect(x.category).toBe('bright-airy');
    }
  });

  it('lists models (filters non-chat models)', async () => {
    handler = (r, res) =>
      r.path === '/v1/models'
        ? json(res, 200, { object: 'list', data: [{ id: 'gpt-5-mini' }, { id: 'gpt-5' }, { id: 'text-embedding-3-small' }, { id: 'whisper-1' }, { id: 'gpt-4o' }] })
        : json(res, 404, {});
    const r = await post('/api/providers/models', { provider: { provider: 'openai', apiKey: 'k' } });
    expect(r.status).toBe(200);
    expect(r.body.models).toEqual(['gpt-4o', 'gpt-5', 'gpt-5-mini']);
    expect(recorded[0].method).toBe('GET');
    expect(recorded[0].headers.authorization).toBe('Bearer k');
  });

  it('test connection: ok, invalid key, unknown model', async () => {
    handler = (r, res) =>
      r.headers.authorization === 'Bearer good'
        ? json(res, 200, { data: [{ id: 'gpt-5-mini' }] })
        : json(res, 401, { error: { message: 'Incorrect API key provided' } });
    let r = await post('/api/providers/test', { provider: { provider: 'openai', apiKey: 'good' } });
    expect(r.body.ok).toBe(true);
    r = await post('/api/providers/test', { provider: { provider: 'openai', apiKey: 'bad' } });
    expect(r.body).toMatchObject({ ok: false });
    expect(r.body.message).toMatch(/Invalid API key/);
    r = await post('/api/providers/test', { provider: { provider: 'openai', apiKey: 'good', model: 'gpt-nope' } });
    expect(r.body.ok).toBe(false);
    expect(r.body.message).toMatch(/gpt-nope.*not found/);
    r = await post('/api/providers/test', { provider: { provider: 'anthropic' } });
    expect(r.body.ok).toBe(false);
    expect(r.body.message).toMatch(/No API key/);
  });

  it('generates a background with gpt-image-1', async () => {
    handler = (_r, res) => json(res, 200, { data: [{ b64_json: 'iVBORw0KGgoAAAA' }] });
    const r = await post('/api/background/generate', { provider: { provider: 'openai', apiKey: 'k' }, prompt: 'a sunny beach', width: 1600, height: 900 });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ imageBase64: 'iVBORw0KGgoAAAA', mimeType: 'image/png' });
    expect(recorded[0].path).toBe('/v1/images/generations');
    expect(recorded[0].body.model).toBe('gpt-image-1');
    expect(recorded[0].body.size).toBe('1536x1024');
    expect(recorded[0].body.prompt).toMatch(/sunny beach/);
    expect(recorded[0].body.prompt).toMatch(/no people/i);

    await post('/api/background/generate', { provider: { provider: 'openai', apiKey: 'k' }, prompt: 'x', width: 800, height: 1200 });
    expect(recorded[1].body.size).toBe('1024x1536');
  });
});

describe('Anthropic', () => {
  it('uses the SDK with fallbacks beta for claude-opus-5-5', async () => {
    handler = (_r, res) => json(res, 200, anthropicMessage('```json\n' + JSON.stringify(goodAnswer) + '\n```'));
    const r = await post('/api/analyze', req({ provider: 'anthropic', apiKey: 'sk-ant-test' }));
    expect(r.status).toBe(200);
    expect(r.body.model).toBe('claude-opus-5-5');
    expect(r.body.results[0].params.exposure).toBe(3);
    const call = recorded[0];
    expect(call.path).toBe('/v1/messages');
    // SDK 1.x authenticates with x-api-key or Authorization: Bearer depending on the API version
    expect(call.headers['x-api-key'] === 'sk-ant-test' || call.headers.authorization === 'Bearer sk-ant-test').toBe(true);
    expect(call.headers['anthropic-version']).toBeTruthy();
    expect(String(call.headers['anthropic-beta'])).toContain('server-side-fallback-2026-07-01');
    expect(call.body.fallbacks).toBe('default');
    expect(call.body.model).toBe('claude-opus-5-5');
    expect(call.body.max_tokens).toBe(16000);
    expect(call.body.temperature).toBeUndefined();
    expect(call.body.top_p).toBeUndefined();
    expect(call.body.thinking).toBeUndefined();
    expect(call.body.betas).toBeUndefined();
    const content = call.body.messages[0].content;
    expect(call.body.messages).toHaveLength(1);
    expect(content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: tinyJpeg } });
    expect(content.at(-1).type).toBe('text');
    expect(JSON.stringify(call.body.system)).toMatch(/colorist/);
  });

  it('plain messages.create for other models', async () => {
    handler = (_r, res) => json(res, 200, anthropicMessage(JSON.stringify(goodAnswer)));
    const r = await post('/api/analyze', req({ provider: 'anthropic', apiKey: 'sk-ant-test', model: 'claude-haiku-4-5' }));
    expect(r.status).toBe(200);
    expect(recorded[0].path).toBe('/v1/messages');
    expect(recorded[0].headers['anthropic-beta']).toBeUndefined();
    expect(recorded[0].body.fallbacks).toBeUndefined();
    expect(recorded[0].body.model).toBe('claude-haiku-4-5');
  });

  it('refusal -> per-image error', async () => {
    handler = (_r, res) => json(res, 200, anthropicMessage('', 'refusal'));
    const r = await post('/api/analyze', req({ provider: 'anthropic', apiKey: 'sk-ant-test' }));
    expect(r.status).toBe(200);
    expect(r.body.results).toHaveLength(0);
    expect(r.body.errors[0].message).toMatch(/declined/);
  });

  it('401 -> invalid key', async () => {
    handler = (_r, res) => json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    const r = await post('/api/analyze', req({ provider: 'anthropic', apiKey: 'sk-ant-bad' }));
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/Invalid API key for Anthropic/);
  });

  it('lists models', async () => {
    handler = (r, res) =>
      r.path === '/v1/models'
        ? json(res, 200, {
            data: [
              { id: 'claude-opus-5-5', type: 'model', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z' },
              { id: 'claude-sonnet-5-5', type: 'model', display_name: 'Claude Sonnet 5.5', created_at: '2026-01-01T00:00:00Z' },
            ],
            has_more: false,
            first_id: 'claude-opus-5-5',
            last_id: 'claude-sonnet-5-5',
          })
        : json(res, 404, {});
    const r = await post('/api/providers/models', { provider: { provider: 'anthropic', apiKey: 'sk-ant-test' } });
    expect(r.status).toBe(200);
    expect(r.body.models).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5']);
    expect(recorded[0].headers['x-api-key'] === 'sk-ant-test' || recorded[0].headers.authorization === 'Bearer sk-ant-test').toBe(true);
  });

  it('background generation is refused with 400', async () => {
    const r = await post('/api/background/generate', { provider: { provider: 'anthropic', apiKey: 'k' }, prompt: 'beach', width: 100, height: 100 });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("This provider can't generate images; choose OpenAI or Gemini, or upload a background.");
    expect(recorded).toHaveLength(0);
  });
});

describe('Gemini', () => {
  it('generateContent with inline_data, JSON mime type and env key', async () => {
    handler = (_r, res) =>
      json(res, 200, { candidates: [{ content: { parts: [{ text: JSON.stringify(goodAnswer) }] }, finishReason: 'STOP' }] });
    const r = await post('/api/analyze', req({ provider: 'gemini' })); // key from GOOGLE_API_KEY env
    expect(r.status).toBe(200);
    expect(r.body.results[0].params.contrast).toBe(-100);
    const call = recorded[0];
    expect(call.path).toBe('/v1beta/models/gemini-2.5-flash:generateContent');
    expect(call.headers['x-goog-api-key']).toBe('server-google-key');
    expect(call.body.generationConfig.responseMimeType).toBe('application/json');
    expect(call.body.systemInstruction.parts[0].text).toMatch(/colorist/);
    const parts = call.body.contents[0].parts;
    expect(parts[0]).toEqual({ inline_data: { mime_type: 'image/jpeg', data: tinyJpeg } });
    expect(parts.at(-1).text).toMatch(/Wedding/);
  });

  it('bad key (400 API key not valid) -> 401', async () => {
    handler = (_r, res) => json(res, 400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } });
    const r = await post('/api/analyze', req({ provider: 'gemini', apiKey: 'bad' }));
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/Invalid API key/);
  });

  it('lists models', async () => {
    handler = (_r, res) =>
      json(res, 200, {
        models: [
          { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent', 'countTokens'] },
        ],
      });
    const r = await post('/api/providers/models', { provider: { provider: 'gemini', apiKey: 'g' } });
    expect(r.body.models).toEqual(['gemini-2.5-flash', 'gemini-2.5-pro']);
    expect(recorded[0].path).toBe('/v1beta/models');
    expect(recorded[0].headers['x-goog-api-key']).toBe('g');
  });

  it('generates a background with gemini-2.5-flash-image', async () => {
    handler = (_r, res) =>
      json(res, 200, { candidates: [{ content: { parts: [{ text: 'here' }, { inlineData: { mimeType: 'image/png', data: 'iVBORgemini' } }] } }] });
    const r = await post('/api/background/generate', { provider: { provider: 'gemini', apiKey: 'g' }, prompt: 'snowy forest', width: 1000, height: 1000 });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ imageBase64: 'iVBORgemini', mimeType: 'image/png' });
    expect(recorded[0].path).toBe('/v1beta/models/gemini-2.5-flash-image:generateContent');
    expect(recorded[0].body.generationConfig.responseModalities).toEqual(['IMAGE']);
    expect(recorded[0].body.contents[0].parts[0].text).toMatch(/snowy forest/);
  });
});

describe('Kimi and OpenAI-compatible', () => {
  it('kimi uses /v1/chat/completions on the Moonshot base with max_tokens', async () => {
    handler = (_r, res) => json(res, 200, chatCompletion(JSON.stringify(goodAnswer)));
    const r = await post('/api/analyze', req({ provider: 'kimi', apiKey: 'moon' }));
    expect(r.status).toBe(200);
    expect(r.body.model).toBe('kimi-latest');
    const call = recorded[0];
    expect(call.path).toBe('/v1/chat/completions');
    expect(call.headers.authorization).toBe('Bearer moon');
    expect(call.body.model).toBe('kimi-latest');
    expect(call.body.max_tokens).toBeGreaterThan(0);
    expect(call.body.max_completion_tokens).toBeUndefined();
    expect(call.body.response_format).toEqual({ type: 'json_object' });
  });

  it('openai-compatible uses config baseUrl/model and works without a key', async () => {
    handler = (_r, res) => json(res, 200, chatCompletion(JSON.stringify(goodAnswer)));
    const r = await post('/api/analyze', req({ provider: 'openai-compatible', baseUrl: `${mockUrl}/api/v1/`, model: 'qwen2.5-vl' }));
    expect(r.status).toBe(200);
    expect(recorded[0].path).toBe('/api/v1/chat/completions');
    expect(recorded[0].headers.authorization).toBeUndefined();
    expect(recorded[0].body.model).toBe('qwen2.5-vl');
  });

  it('openai-compatible retries without response_format when rejected', async () => {
    handler = (r, res) =>
      r.body.response_format
        ? json(res, 400, { error: { message: "'response_format.type' must be 'json_schema' or 'text'" } })
        : json(res, 200, chatCompletion(JSON.stringify(goodAnswer)));
    const r = await post('/api/analyze', req({ provider: 'openai-compatible', baseUrl: `${mockUrl}/v1`, model: 'm', apiKey: 'or-key' }));
    expect(r.status).toBe(200);
    expect(recorded).toHaveLength(2);
    expect(recorded[0].headers.authorization).toBe('Bearer or-key');
  });

  it('openai-compatible without model -> 400', async () => {
    const r = await post('/api/analyze', req({ provider: 'openai-compatible', baseUrl: `${mockUrl}/v1` }));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/model/i);
  });

  it('kimi background -> 400', async () => {
    const r = await post('/api/background/generate', { provider: { provider: 'kimi', apiKey: 'k' }, prompt: 'x', width: 1, height: 1 });
    expect(r.status).toBe(400);
  });
});

describe('local provider (end-to-end with a real photo)', () => {
  const sample = fileURLToPath(new URL('../../samples/mediapipe-assets_portrait.jpg', import.meta.url));
  it('per-photo and unified, stats computed on the server', async () => {
    const jpeg = (await sharp(readFileSync(sample)).resize(1024, 1024, { fit: 'inside' }).jpeg({ quality: 85 }).toBuffer()).toString('base64');
    const dark = (await sharp(readFileSync(sample)).resize(512).modulate({ brightness: 0.4 }).jpeg().toBuffer()).toString('base64');
    for (const mode of ['per-photo', 'unified']) {
      const r = await post('/api/analyze', {
        provider: { provider: 'local' },
        vibe: 'auto',
        mode,
        images: [
          { id: 'a', jpegBase64: jpeg },
          { id: 'b', jpegBase64: `data:image/jpeg;base64,${dark}` },
        ],
      });
      expect(r.status).toBe(200);
      const body = r.body as AnalyzeResponse;
      expect(body.provider).toBe('local');
      expect(body.errors).toEqual([]);
      expect(body.results).toHaveLength(2);
      for (const res of body.results) {
        expect(typeof res.lookName).toBe('string');
        expect(res.params.exposure).toBeGreaterThanOrEqual(-3);
        expect(res.params.exposure).toBeLessThanOrEqual(3);
      }
      const [a, b] = body.results;
      // the darkened copy should be brightened more
      expect(b.params.exposure).toBeGreaterThanOrEqual(a.params.exposure);
      if (mode === 'unified') {
        expect(a.lookName).toBe(b.lookName);
        const reversed = await post('/api/analyze', {
          provider: { provider: 'local' }, vibe: 'auto', mode,
          images: [{ id: 'b', jpegBase64: dark }, { id: 'a', jpegBase64: jpeg }],
        });
        expect((reversed.body as AnalyzeResponse).results).toEqual([b, a]);
      }
    }
    expect(recorded).toHaveLength(0);
  });

  it('local models + test', async () => {
    expect((await post('/api/providers/models', { provider: { provider: 'local' } })).body.models).toEqual(['edify-local']);
    expect((await post('/api/providers/test', { provider: { provider: 'local' } })).body.ok).toBe(true);
  });
});

describe('segment route (injected segmenter)', () => {
  it('returns mask dims and png', async () => {
    const r = await post('/api/segment', { imageBase64: tinyJpeg });
    expect(r.status).toBe(200);
    expect(r.body.width).toBe(48);
    expect(r.body.height).toBe(32);
    expect(Buffer.from(r.body.maskPngBase64, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect(fakeSegCalls).toBe(1);
  });
  it('missing image -> 400', async () => {
    expect((await post('/api/segment', {})).status).toBe(400);
  });
});

describe('prompt helpers', () => {
  it('extractJson handles fences, prose, trailing commas', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure: {"a":{"b":2},} thanks')).toEqual({ a: { b: 2 } });
    expect(() => extractJson('nothing')).toThrow();
  });
  it('mergeUnified falls back to the look when perImage is missing', () => {
    const out = mergeUnified(['x'], { lookName: 'L', category: 'nonsense', look: { exposure: 0.5 } });
    expect(out[0].params.exposure).toBe(0.5);
    expect(out[0].category).toBe('natural');
  });
});
