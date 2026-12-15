import type { GradeParams, ReferenceMatch } from '../../shared/types';
import type { BackgroundSpec, Pixels } from '../lib/types';

export type WorkerRequest =
  | {
      type: 'preview';
      jobId: number;
      photoId: string;
      /** Cache key of the base image (background settings). */
      sourceKey: string;
      /** Sent when the worker doesn't have this sourceKey cached yet. */
      source?: { image: Pixels; background?: BackgroundSpec };
      params: GradeParams;
      reference?: ReferenceMatch;
      seed: number;
    }
  | {
      type: 'export';
      jobId: number;
      file: Blob;
      params: GradeParams;
      reference?: ReferenceMatch;
      seed: number;
      background?: BackgroundSpec;
      quality: number;
    }
  | { type: 'drop'; jobId: number; photoId?: string };

export type WorkerResponse =
  | { jobId: number; ok: true; blob?: Blob; width?: number; height?: number }
  | { jobId: number; ok: false; error: string; code?: 'no-source' };
