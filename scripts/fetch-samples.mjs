// Downloads a set of public test photos into ./samples (people, events, landscapes, food...).
import { mkdir, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';

const SOURCES = [
  'https://raw.githubusercontent.com/ultralytics/yolov5/master/data/images/zidane.jpg',
  'https://raw.githubusercontent.com/ultralytics/yolov5/master/data/images/bus.jpg',
  'https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/messi5.jpg',
  'https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/lena.jpg',
  'https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/baboon.jpg',
  'https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/fruits.jpg',
  'https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/home.jpg',
  'https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/building.jpg',
  'https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/butterfly.jpg',
  'https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/orange.jpg',
  'https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/apple.jpg',
  'https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/sudoku.png',
  'https://storage.googleapis.com/mediapipe-assets/portrait.jpg',
  'https://storage.googleapis.com/mediapipe-assets/pose.jpg',
  'https://storage.googleapis.com/mediapipe-assets/burger.jpg',
  'https://storage.googleapis.com/mediapipe-assets/cats_and_dogs.jpg',
  'https://storage.googleapis.com/mediapipe-assets/portrait_rotated.jpg',
  'https://storage.googleapis.com/mediapipe-assets/pointing_up.jpg',
  'https://storage.googleapis.com/mediapipe-assets/victory.jpg',
  'https://storage.googleapis.com/mediapipe-assets/fist.jpg',
  'https://storage.googleapis.com/mediapipe-assets/multi_objects.jpg',
  'https://raw.githubusercontent.com/tensorflow/models/master/research/object_detection/test_images/image1.jpg',
  'https://raw.githubusercontent.com/tensorflow/models/master/research/object_detection/test_images/image2.jpg',
  'https://raw.githubusercontent.com/pytorch/hub/master/images/dog.jpg',
  'https://raw.githubusercontent.com/pytorch/hub/master/images/deeplab1.png',
  // HEIC (iPhone format) for the conversion tests; lives in samples/formats so batches of photos stay 25
  'https://raw.githubusercontent.com/strukturag/libheif/master/examples/example.heic',
];

const dir = path.resolve('samples');
await mkdir(dir, { recursive: true });
let ok = 0;
for (const url of SOURCES) {
  const name = url.split('/').slice(-2).join('_');
  const isFormat = /\.heic$/i.test(name);
  if (isFormat) await mkdir(path.join(dir, 'formats'), { recursive: true });
  const file = isFormat ? path.join(dir, 'formats', name) : path.join(dir, name);
  try {
    await stat(file);
    ok++;
    continue;
  } catch {}
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 5000) throw new Error('too small');
    await writeFile(file, buf);
    ok++;
    console.log('ok  ', name, buf.length);
  } catch (e) {
    console.log('skip', name, String(e.message || e));
  }
}
console.log(`${ok} sample images in ${dir}`);
