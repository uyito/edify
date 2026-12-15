/**
 * Downloads the person-segmentation ONNX model into <repo>/models.
 * Runnable as a script: `npm run fetch:model`.
 */
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

export const MODEL_FILE = 'u2net_human_seg.onnx';
export const MODEL_URL = `https://github.com/danielgatis/rembg/releases/download/v0.0.0/${MODEL_FILE}`;

const here = dirname(fileURLToPath(import.meta.url));
/** <repo>/models */
export const MODELS_DIR = resolve(here, '../../../models');
export const DEFAULT_MODEL_PATH = resolve(MODELS_DIR, MODEL_FILE);

/** Minimum plausible size, guards against saving an HTML error page. */
const MIN_BYTES = 10 * 1024 * 1024;

let inflight: Promise<string> | null = null;

/** Ensures the model is on disk and returns its path. Concurrent callers share one download. */
export function ensureModel(path = DEFAULT_MODEL_PATH, url = MODEL_URL): Promise<string> {
  if (existsSync(path) && statSync(path).size > MIN_BYTES) return Promise.resolve(path);
  if (!inflight) {
    inflight = download(url, path).finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

async function download(url: string, path: string): Promise<string> {
  mkdirSync(dirname(path), { recursive: true });
  const part = `${path}.part`;
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Model download failed: HTTP ${res.status} from ${url}`);
  try {
    await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), createWriteStream(part));
    const size = statSync(part).size;
    if (size < MIN_BYTES) throw new Error(`Model download looks truncated (${size} bytes)`);
    renameSync(part, path);
  } catch (err) {
    rmSync(part, { force: true });
    throw err;
  }
  return path;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const started = Date.now();
  console.log(`Fetching ${MODEL_FILE} ...`);
  ensureModel()
    .then((p) => console.log(`Model ready at ${p} (${((Date.now() - started) / 1000).toFixed(1)}s)`))
    .catch((err) => {
      console.error(String(err?.message ?? err));
      process.exit(1);
    });
}
