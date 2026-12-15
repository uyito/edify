/** Real U²-Net human segmentation on a real photo, through the HTTP route. */
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { OnnxSegmenter } from '../../src/server/segmentation/segmenter';

const sample = (name: string) => fileURLToPath(new URL(`../../samples/${name}`, import.meta.url));

let app: Server;
let url = '';

beforeAll(async () => {
  const express = createApp({ env: {}, segmenter: new OnnxSegmenter() });
  app = await new Promise<Server>((ok) => {
    const s = express.listen(0, '127.0.0.1', () => ok(s));
  });
  url = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((ok) => app.close(ok));
});

async function segment(file: string) {
  const input = await sharp(readFileSync(sample(file))).resize(1024, 1024, { fit: 'inside' }).jpeg({ quality: 88 }).toBuffer();
  const meta = await sharp(input).metadata();
  const res = await fetch(`${url}/api/segment`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ imageBase64: input.toString('base64') }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { width: number; height: number; maskPngBase64: string };
  expect(body.width).toBe(meta.width);
  expect(body.height).toBe(meta.height);
  const png = Buffer.from(body.maskPngBase64, 'base64');
  const pngMeta = await sharp(png).metadata();
  expect(pngMeta.format).toBe('png');
  expect(pngMeta.channels).toBe(1);
  const { data, info } = await sharp(png).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

function coverage(m: { data: Buffer }) {
  let n = 0;
  for (const v of m.data) if (v > 127) n++;
  return n / m.data.length;
}

function cornerMean(m: { data: Buffer; w: number; h: number }) {
  const s = Math.max(4, Math.round(Math.min(m.w, m.h) * 0.06));
  const means: number[] = [];
  for (const [x0, y0] of [
    [0, 0],
    [m.w - s, 0],
    [0, m.h - s],
    [m.w - s, m.h - s],
  ]) {
    let sum = 0;
    for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) sum += m.data[y * m.w + x];
    means.push(sum / (s * s));
  }
  return means;
}

describe('person segmentation (real model)', () => {
  it('portrait: person covered, background ~0', { timeout: 300_000 }, async () => {
    const m = await segment('mediapipe-assets_portrait.jpg');
    const cov = coverage(m);
    expect(cov).toBeGreaterThan(0.05);
    expect(cov).toBeLessThan(0.9);
    // portrait has the subject touching the bottom edge, so check the top corners strictly
    const [tl, tr] = cornerMean(m);
    expect(tl).toBeLessThan(30);
    expect(tr).toBeLessThan(30);
    // centre of the face is person
    expect(m.data[Math.round(m.h * 0.15) * m.w + Math.round(m.w / 2)]).toBeGreaterThan(200);
  });

  it('full-body pose: all four corners background', { timeout: 300_000 }, async () => {
    const m = await segment('mediapipe-assets_pose.jpg');
    const cov = coverage(m);
    expect(cov).toBeGreaterThan(0.03);
    expect(cov).toBeLessThan(0.9);
    for (const c of cornerMean(m)) expect(c).toBeLessThan(30);
  });
});
