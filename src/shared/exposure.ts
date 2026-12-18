import model from './exposure-model.json';
import type { ImageStats } from './types';

// Same feature scaling for fitting and inference. Single-channel clipping can
// also mean colourful decorations, so include saturation alongside it.
export function features(s: ImageStats) {
  return [1, (s.meanLuma - .45) * 3, (s.lumaStd - .2) * 5,
    Math.sqrt(s.clippedHighlights), Math.sqrt(s.clippedShadows), s.meanSat];
}

// Fitted by scripts/train-exposure.ts. See README for the source and split.
const { weights } = model;
export function estimateExposure(stats: ImageStats) {
  return features(stats).reduce((sum, x, i) => sum + x * weights[i], 0);
}
