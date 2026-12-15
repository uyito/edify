/**
 * Small pool of render workers. Preview jobs for a photo are always routed
 * to the same worker ("sticky") so its base image stays cached there.
 * Export jobs go to the least busy worker.
 */
import type { GradeParams, ReferenceMatch } from '../../shared/types';
import type { WorkerRequest, WorkerResponse } from '../worker/protocol';
import type { BackgroundSpec, Pixels } from './types';

type Pending = { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void; worker: number };

// Distributive Omit so each union member keeps its own fields.
type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
type RequestBody = DistributiveOmit<WorkerRequest, 'jobId'>;

export class RenderPool {
  private workers: Worker[] = [];
  private busy: number[] = [];
  private cached: Map<string, string>[] = [];
  private pending = new Map<number, Pending>();
  private nextJob = 1;
  private sticky = new Map<string, number>();
  private nextSticky = 0;

  constructor(size: number) {
    for (let i = 0; i < size; i++) this.spawn(i);
  }

  get size(): number {
    return this.workers.length;
  }

  private spawn(i: number): void {
    const w = new Worker(new URL('../worker/render.worker.ts', import.meta.url), { type: 'module', name: `edify-render-${i}` });
    w.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const p = this.pending.get(e.data.jobId);
      if (!p) return;
      this.pending.delete(e.data.jobId);
      this.busy[i] = Math.max(0, this.busy[i] - 1);
      p.resolve(e.data);
    };
    w.onerror = (e) => {
      e.preventDefault();
      // A crashed worker (e.g. out of memory): fail its jobs and replace it.
      const err = new Error(e.message || 'Render worker crashed');
      for (const [id, p] of this.pending) {
        if (p.worker === i) {
          this.pending.delete(id);
          p.reject(err);
        }
      }
      w.terminate();
      this.spawn(i);
    };
    this.workers[i] = w;
    this.busy[i] = 0;
    this.cached[i] = new Map();
  }

  private post(i: number, body: RequestBody, transfer: Transferable[] = []): Promise<WorkerResponse> {
    const jobId = this.nextJob++;
    this.busy[i]++;
    return new Promise((resolve, reject) => {
      this.pending.set(jobId, { resolve, reject, worker: i });
      this.workers[i].postMessage({ ...body, jobId } as WorkerRequest, transfer);
    });
  }

  private workerFor(photoId: string): number {
    let i = this.sticky.get(photoId);
    if (i === undefined) {
      i = this.nextSticky++ % this.workers.length;
      this.sticky.set(photoId, i);
    }
    return i;
  }

  /** Renders a graded preview JPEG blob. */
  async preview(args: {
    photoId: string;
    sourceKey: string;
    getSource: () => { image: Pixels; background?: BackgroundSpec };
    params: GradeParams;
    reference?: ReferenceMatch;
    seed: number;
  }): Promise<Blob> {
    const i = this.workerFor(args.photoId);
    const send = (withSource: boolean) =>
      this.post(i, {
        type: 'preview',
        photoId: args.photoId,
        sourceKey: args.sourceKey,
        source: withSource ? args.getSource() : undefined,
        params: args.params,
        reference: args.reference,
        seed: args.seed,
      });
    const needsSource = this.cached[i].get(args.photoId) !== args.sourceKey;
    if (needsSource) this.cached[i].set(args.photoId, args.sourceKey);
    let res = await send(needsSource);
    if (!res.ok && res.code === 'no-source') {
      this.cached[i].set(args.photoId, args.sourceKey);
      res = await send(true);
    }
    if (!res.ok) {
      this.cached[i].delete(args.photoId);
      throw new Error(res.error);
    }
    return res.blob!;
  }

  /** Renders a full-resolution JPEG from the original file. */
  async export(args: {
    file: Blob;
    params: GradeParams;
    reference?: ReferenceMatch;
    seed: number;
    background?: BackgroundSpec;
    quality?: number;
  }): Promise<Blob> {
    let best = 0;
    for (let i = 1; i < this.workers.length; i++) if (this.busy[i] < this.busy[best]) best = i;
    const res = await this.post(best, { type: 'export', quality: 0.92, ...args });
    if (!res.ok) throw new Error(res.error);
    return res.blob!;
  }

  /** Forget cached sources (one photo, or everything). */
  drop(photoId?: string): void {
    this.workers.forEach((_, i) => {
      if (photoId) this.cached[i].delete(photoId);
      else this.cached[i].clear();
      void this.post(i, { type: 'drop', photoId }).catch(() => undefined);
    });
    if (photoId) this.sticky.delete(photoId);
    else this.sticky.clear();
  }
}

let pool: RenderPool | null = null;

export function getPool(): RenderPool {
  if (!pool) {
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    pool = new RenderPool(Math.max(2, Math.min(4, cores - 1)));
  }
  return pool;
}

/** Runs async tasks with a concurrency limit, in order. */
export async function runLimited<T>(items: T[], limit: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  });
  await Promise.all(runners);
}
