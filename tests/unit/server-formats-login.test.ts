import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { convertToJpeg } from '../../src/server/convert';

const HEIC = fileURLToPath(new URL('../../samples/formats/examples_example.heic', import.meta.url));

let mock: Server;
let app: Server;
let appUrl = '';
const calls: { path: string; auth?: string; body: any }[] = [];

beforeAll(async () => {
  mock = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      const body = data ? JSON.parse(data) : undefined;
      calls.push({ path: req.url ?? '', auth: req.headers.authorization, body });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/auth/keys') {
        if (body?.code === 'good-code') res.end(JSON.stringify({ key: 'sk-or-v1-from-login', user_id: 'u1' }));
        else {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: { message: 'Invalid code or code_verifier' } }));
        }
      } else if (req.url === '/chat/completions') {
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ lookName: 'OR Look', category: 'cinematic', reasoning: 'r', params: { contrast: 20 } }) } }] }));
      } else if (req.url === '/models') {
        res.end(JSON.stringify({ data: [{ id: 'google/gemini-2.5-flash' }, { id: 'anthropic/claude-opus-5.5' }] }));
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  await new Promise<void>((ok) => mock.listen(0, '127.0.0.1', ok));
  const mockUrl = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
  app = createApp({ env: { OPENROUTER_BASE_URL: mockUrl, OPENROUTER_AUTH_URL: `${mockUrl}/auth` } }).listen(0);
  await new Promise<void>((ok) => app.once('listening', ok));
  appUrl = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

afterAll(() => {
  mock.close();
  app.close();
});

const post = (path: string, body: unknown) =>
  fetch(appUrl + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('OpenRouter login', () => {
  const verifier = 'v'.repeat(64);

  it('exposes the login URL', async () => {
    const r = await (await fetch(`${appUrl}/api/openrouter/config`)).json();
    expect(r.authUrl).toMatch(/\/auth$/);
  });

  it('lists openrouter as a login-capable provider', async () => {
    const list = await (await fetch(`${appUrl}/api/providers`)).json();
    const or = list.find((p: any) => p.id === 'openrouter');
    expect(or.supportsLogin).toBe(true);
    expect(or.serverKeyConfigured).toBe(false);
  });

  it('exchanges the code for a key with PKCE fields', async () => {
    const res = await post('/api/openrouter/exchange', { code: 'good-code', codeVerifier: verifier });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ key: 'sk-or-v1-from-login' });
    const call = calls.find((c) => c.path === '/auth/keys')!;
    expect(call.body).toEqual({ code: 'good-code', code_verifier: verifier, code_challenge_method: 'S256' });
  });

  it('reports a rejected code clearly', async () => {
    const res = await post('/api/openrouter/exchange', { code: 'bad', codeVerifier: verifier });
    expect(res.ok).toBe(false);
    expect((await res.json()).error).toMatch(/OpenRouter/);
  });

  it('rejects a missing or short verifier', async () => {
    expect((await post('/api/openrouter/exchange', { code: 'good-code' })).status).toBe(400);
    expect((await post('/api/openrouter/exchange', { code: 'good-code', codeVerifier: 'short' })).status).toBe(400);
  });

  it('grades through OpenRouter with the login key and default model', async () => {
    const jpeg = (await sharp({ create: { width: 32, height: 32, channels: 3, background: '#886644' } }).jpeg().toBuffer()).toString('base64');
    const res = await post('/api/analyze', {
      provider: { provider: 'openrouter', apiKey: 'sk-or-v1-from-login' },
      vibe: 'cinematic',
      mode: 'per-photo',
      images: [{ id: 'a', jpegBase64: jpeg }],
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.results[0].lookName).toBe('OR Look');
    expect(body.results[0].params.contrast).toBe(20);
    const call = calls.find((c) => c.path === '/chat/completions')!;
    expect(call.auth).toBe('Bearer sk-or-v1-from-login');
    expect(call.body.model).toBe('google/gemini-2.5-flash');
    expect(JSON.stringify(call.body.messages)).toContain('data:image/jpeg;base64,');
  });

  it('requires a key and lists models', async () => {
    const noKey = await post('/api/analyze', { provider: { provider: 'openrouter' }, vibe: 'auto', mode: 'per-photo', images: [{ id: 'a', jpegBase64: 'AAAA' }] });
    expect(noKey.status).toBe(400);
    const models = await (await post('/api/providers/models', { provider: { provider: 'openrouter', apiKey: 'k-123456' } })).json();
    expect(models.models).toContain('google/gemini-2.5-flash');
  });
});

describe('image format conversion', () => {
  const convert = (buf: Buffer) =>
    fetch(`${appUrl}/api/convert`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(buf) });

  it('converts TIFF to JPEG at the same size', async () => {
    const tiff = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#3366cc' } }).tiff().toBuffer();
    const res = await convert(tiff);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 300, 200]);
  });

  it('keeps colours through conversion', async () => {
    const tiff = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#3366cc' } }).tiff().toBuffer();
    const px = await sharp(await convertToJpeg(tiff)).resize(1, 1).raw().toBuffer();
    expect(Math.abs(px[0] - 0x33)).toBeLessThan(4);
    expect(Math.abs(px[1] - 0x66)).toBeLessThan(4);
    expect(Math.abs(px[2] - 0xcc)).toBeLessThan(4);
  });

  it('applies EXIF orientation', async () => {
    const rotated = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#808080' } })
      .withMetadata({ orientation: 6 })
      .tiff()
      .toBuffer();
    const meta = await sharp(await convertToJpeg(rotated)).metadata();
    expect([meta.width, meta.height]).toEqual([200, 300]);
    expect(meta.orientation ?? 1).toBe(1);
  });

  it('flattens transparency onto white', async () => {
    const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const px = await sharp(await convertToJpeg(png)).resize(1, 1).raw().toBuffer();
    expect(px[0]).toBeGreaterThan(250);
  });

  it.skipIf(!existsSync(HEIC))('converts a real HEIC photo', async () => {
    const res = await convert(readFileSync(HEIC));
    expect(res.status).toBe(200);
    const out = Buffer.from(await res.arrayBuffer());
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBeGreaterThan(500);
    const stats = await sharp(out).stats();
    expect(stats.channels[0].stdev).toBeGreaterThan(5); // a real picture, not a blank frame
  });

  it('rejects non-images with a clear message', async () => {
    const res = await convert(Buffer.from('this is definitely not an image file at all'));
    expect(res.status).toBe(415);
    expect((await res.json()).error).toMatch(/not an image/i);
  });

  it('explains that camera RAW is unsupported', async () => {
    const fakeRaw = Buffer.concat([Buffer.from('FUJIFILMCCD-RAW 0201'), Buffer.alloc(64)]);
    const res = await convert(fakeRaw);
    expect(res.status).toBe(415);
    expect((await res.json()).error).toMatch(/RAW/);
  });

  it('rejects an empty upload', async () => {
    expect((await convert(Buffer.alloc(0))).status).toBe(400);
  });
});
