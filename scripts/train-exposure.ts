// Supply finished photographs. Learn the inverse of simulated exposure errors
// in linear light. Split by photograph before augmentation to avoid leakage.
import { basename, dirname } from 'node:path';
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { computeImageStats } from '../src/shared/engine/stats';
import { features } from '../src/shared/exposure';

const files = process.argv.slice(2).sort();
const profiles: Record<string, number[][]> = {};
if (files.length < 10) throw Error('Supply at least ten finished photos');
type Row = { x: number[]; y: number };
const train: Row[] = [], test: Row[] = [];
for (const [i, file] of files.entries()) {
  const { data, info } = await sharp(file).rotate().resize(320, 320, { fit: 'inside' })
    .removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const group = basename(dirname(file));
  const profile = profiles[group] ??= [[], [], []];
  const original = computeImageStats(data, info.width, info.height, 3);
  [original.meanLuma, original.lumaStd, original.meanSat].forEach((v, j) => profile[j].push(v));
  for (const ev of [-1.5, -1, -.5, 0, .5, 1, 1.5]) {
    const lut = Array.from({ length: 256 }, (_, j) => {
      const v = j / 255;
      const linear = (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4) * 2 ** ev;
      return Math.min(255, Math.round(255 * (linear <= .0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - .055)));
    });
    const stats = computeImageStats(data.map(v => lut[v]), info.width, info.height, 3);
    (i % 5 ? train : test).push({ x: features(stats), y: -ev });
  }
}
const weights = train[0].x.map(() => 0);
const predict = (x: number[]) => x.reduce((sum, v, j) => sum + v * weights[j], 0);
for (let step = 0; step < 2000; step++) {
  const gradient = weights.map(v => .005 * v);
  for (const { x, y } of train) {
    const error = predict(x) - y;
    x.forEach((v, j) => gradient[j] += v * error / train.length);
  }
  weights.forEach((v, j) => weights[j] = v - .2 * gradient[j]);
}
console.log({ train: train.length, test: test.length,
  heldOutMAE: test.reduce((sum, { x, y }) => sum + Math.abs(predict(x) - y), 0) / test.length,
  weights: weights.map(v => +v.toFixed(5)) });

const summaries = Object.fromEntries(Object.entries(profiles).map(([name, columns]) => {
  const medians = columns.map(column => {
    column.sort((a,b) => a-b);
    const mid = Math.floor(column.length / 2);
    return +((column[mid] + column[Math.floor((column.length-1)/2)]) / 2).toFixed(2);
  });
  return [name, { count: columns[0].length, medians }];
}));
writeFileSync('src/shared/exposure-model.json', JSON.stringify({
  weights: weights.map(v => +v.toFixed(5)), profiles: summaries
}, null, 2) + '\n');
