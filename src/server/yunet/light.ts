import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import type { InferenceSession } from 'onnxruntime-node';

const path = fileURLToPath(new URL('./face_detection_yunet_2023mar.onnx', import.meta.url));
const size = 640;
const plane = size * size;
let session: Promise<InferenceSession> | undefined;

/** YuNet on a letterboxed BGR preview. Keep only the most prominent confident
 * detection. No face crops, landmarks or coordinates leave this function. */
export async function faceLight(preview: Buffer) {
  const pixels = await sharp(preview, { limitInputPixels: 16_000_000 })
    .rotate().resize(size, size, { fit: 'contain' }).removeAlpha().toColourspace('srgb').raw().toBuffer();
  const ort = await import('onnxruntime-node');
  session ??= ort.InferenceSession.create(path, { intraOpNumThreads: 1 });
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = pixels[3 * i + 2];
    input[i + plane] = pixels[3 * i + 1];
    input[i + 2 * plane] = pixels[3 * i];
  }
  const result = await (await session).run({ input: new ort.Tensor('float32', input, [1, 3, size, size]) });
  let largest = 0;
  let luma: number | undefined;
  for (const stride of [8, 16, 32]) {
    const cols = size / stride;
    const cls = result['cls_' + stride].data as Float32Array;
    const obj = result['obj_' + stride].data as Float32Array;
    const box = result['bbox_' + stride].data as Float32Array;
    for (let i = 0; i < cls.length; i++) {
      if (Math.sqrt(cls[i] * obj[i]) < .85) continue;
      const x = (i % cols + box[4 * i]) * stride;
      const y = (Math.floor(i / cols) + box[4 * i + 1]) * stride;
      const w = Math.exp(box[4 * i + 2]) * stride;
      const h = Math.exp(box[4 * i + 3]) * stride;
      if (w * h <= largest || w < 28 || h < 28) continue;
      // Inner half avoids hair, shoulders and most background.
      let sum = 0, count = 0;
      for (let row = Math.max(0, Math.ceil(y - h / 4)); row < Math.min(size, y + h / 4); row++) {
        for (let col = Math.max(0, Math.ceil(x - w / 4)); col < Math.min(size, x + w / 4); col++) {
          const p = (row * size + col) * 3;
          sum += .2126 * pixels[p] + .7152 * pixels[p + 1] + .0722 * pixels[p + 2];
          count++;
        }
      }
      if (count) {
        largest = w * h;
        luma = sum / count / 255;
      }
    }
  }
  return luma;
}
