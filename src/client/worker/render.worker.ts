/// <reference lib="webworker" />
/**
 * Render worker. Keeps a per-photo cache of the "base" preview image (the
 * photo with any background composited) so slider moves only re-grade.
 * Full-resolution exports decode the original File here, off the UI thread.
 */
import { applyGrade, buildBase, decodeToPixels, encodeJpeg } from './pipeline';
import { computeColorStats, type RGBAImage } from '../../shared/engine';
import type { WorkerRequest, WorkerResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const sources = new Map<string, { key: string; base: RGBAImage; stats?: ReturnType<typeof computeColorStats> }>();

function reply(msg: WorkerResponse): void {
  self.postMessage(msg);
}

async function handle(msg: WorkerRequest): Promise<void> {
  switch (msg.type) {
    case 'preview': {
      let entry = sources.get(msg.photoId);
      if (msg.source) {
        const base = await buildBase(msg.source.image, msg.source.background);
        entry = { key: msg.sourceKey, base, stats: msg.source.background ? computeColorStats(msg.source.image) : undefined };
        sources.set(msg.photoId, entry);
      }
      if (!entry || entry.key !== msg.sourceKey) {
        reply({ jobId: msg.jobId, ok: false, error: 'Source not cached', code: 'no-source' });
        return;
      }
      const graded = applyGrade(entry.base, msg.params, { sourceStats: entry.stats, reference: msg.reference, seed: msg.seed });
      const blob = await encodeJpeg(graded, 0.9);
      reply({ jobId: msg.jobId, ok: true, blob, width: graded.width, height: graded.height });
      return;
    }
    case 'export': {
      const bmp = await createImageBitmap(msg.file, { imageOrientation: 'from-image' });
      let img: RGBAImage;
      try {
        img = decodeToPixels(bmp);
      } finally {
        bmp.close();
      }
      const sourceStats = msg.background && msg.reference ? computeColorStats(img) : undefined;
      const base = await buildBase(img, msg.background);
      img = undefined as unknown as RGBAImage;
      const graded = applyGrade(base, msg.params, { sourceStats, reference: msg.reference, seed: msg.seed });
      const blob = await encodeJpeg(graded, msg.quality);
      reply({ jobId: msg.jobId, ok: true, blob, width: graded.width, height: graded.height });
      return;
    }
    case 'drop': {
      if (msg.photoId) sources.delete(msg.photoId);
      else sources.clear();
      reply({ jobId: msg.jobId, ok: true });
      return;
    }
  }
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  handle(msg).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    reply({
      jobId: msg.jobId,
      ok: false,
      error: /memory|allocation|Array buffer/i.test(message)
        ? 'Not enough memory to render this photo at full resolution.'
        : message,
    });
  });
};
