/** An 8-bit RGBA image (row-major, 4 bytes per pixel). */
export interface RGBAImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}
