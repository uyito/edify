/**
 * Person segmentation with U²-Net (human seg) on onnxruntime-node.
 * Mirrors rembg's pre/post-processing.
 */
import sharp from 'sharp';
import { DEFAULT_MODEL_PATH, ensureModel } from './fetchModel';

export interface SegmentResult {
  width: number;
  height: number;
  /** Single-channel 8-bit grayscale PNG, 255 = person, same size as the input. */
  maskPng: Buffer;
}

/** Injectable so tests can use a fake. */
export interface Segmenter {
  segment(image: Buffer): Promise<SegmentResult>;
}

export interface OnnxSegmenterOptions {
  modelPath?: string;
  /** network input size (square) */
  size?: number;
  mean?: [number, number, number];
  std?: [number, number, number];
  /** download the model on first use when missing (default true) */
  autoDownload?: boolean;
}

type Ort = typeof import('onnxruntime-node');
type Session = import('onnxruntime-node').InferenceSession;

export class OnnxSegmenter implements Segmenter {
  private sessionPromise: Promise<{ ort: Ort; session: Session }> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly opts: Required<OnnxSegmenterOptions>;

  constructor(opts: OnnxSegmenterOptions = {}) {
    this.opts = {
      modelPath: opts.modelPath ?? DEFAULT_MODEL_PATH,
      size: opts.size ?? 320,
      mean: opts.mean ?? [0.485, 0.456, 0.406],
      std: opts.std ?? [0.229, 0.224, 0.225],
      autoDownload: opts.autoDownload ?? true,
    };
  }

  private load() {
    if (!this.sessionPromise) {
      this.sessionPromise = (async () => {
        const path = this.opts.autoDownload ? await ensureModel(this.opts.modelPath) : this.opts.modelPath;
        const ort = await import('onnxruntime-node');
        const session = await ort.InferenceSession.create(path, { graphOptimizationLevel: 'all' });
        return { ort, session };
      })();
      // allow a retry after a failed load (e.g. network hiccup while downloading)
      this.sessionPromise.catch(() => {
        this.sessionPromise = null;
      });
    }
    return this.sessionPromise;
  }

  /** Inference calls are serialized: one at a time on the shared session. */
  segment(image: Buffer): Promise<SegmentResult> {
    const run = this.queue.then(() => this.run(image));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async run(image: Buffer): Promise<SegmentResult> {
    const { size, mean, std } = this.opts;
    const base = sharp(image, { failOn: 'none' }).rotate(); // honour EXIF orientation
    const meta = await base.clone().metadata();
    // after .rotate() the output size is swapped for orientations 5..8
    const swap = (meta.orientation ?? 1) >= 5;
    const width = (swap ? meta.height : meta.width) ?? 0;
    const height = (swap ? meta.width : meta.height) ?? 0;
    if (!width || !height) throw new Error('Could not read image dimensions');

    const { data } = await base
      .clone()
      .removeAlpha()
      .toColourspace('srgb')
      .resize(size, size, { fit: 'fill', kernel: 'lanczos3' })
      .raw()
      .toBuffer({ resolveWithObject: true });

    let max = 0;
    for (let i = 0; i < data.length; i++) if (data[i] > max) max = data[i];
    const scale = 1 / Math.max(max, 1e-6);
    const plane = size * size;
    const input = new Float32Array(3 * plane);
    for (let p = 0; p < plane; p++) {
      for (let c = 0; c < 3; c++) {
        input[c * plane + p] = (data[p * 3 + c] * scale - mean[c]) / std[c];
      }
    }

    const { ort, session } = await this.load();
    const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, size, size]) };
    const outputs = await session.run(feeds);
    const out = outputs[session.outputNames[0]];
    const pred = out.data as Float32Array;
    const dims = out.dims;
    const oh = Number(dims[dims.length - 2]);
    const ow = Number(dims[dims.length - 1]);
    const n = oh * ow; // channel 0 of batch 0

    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < n; i++) {
      const v = pred[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const range = hi - lo > 1e-9 ? hi - lo : 1;
    const small = Buffer.alloc(n);
    for (let i = 0; i < n; i++) small[i] = Math.round(((pred[i] - lo) / range) * 255);
    for (const t of Object.values(outputs)) (t as { dispose?: () => void }).dispose?.();

    const maskPng = await sharp(small, { raw: { width: ow, height: oh, channels: 1 } })
      .resize(width, height, { fit: 'fill', kernel: 'lanczos3' })
      .toColourspace('b-w')
      .png({ compressionLevel: 6 })
      .toBuffer();
    return { width, height, maskPng };
  }
}

let shared: OnnxSegmenter | null = null;
export function getDefaultSegmenter(): Segmenter {
  if (!shared) shared = new OnnxSegmenter();
  return shared;
}
