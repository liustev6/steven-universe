const INF = 1e20;

/**
 * Turns a painted canvas's coverage (its alpha) into a signed distance field: each pixel says how
 * far it is from the nearest edge of the ink, 0.5 on the edge, above inside, below outside, reaching
 * 0 or 1 at `spread` px. Sampled with smoothing on that 0.5 line, edges stay sharp even when the
 * texture is magnified many times (a camera close to the floor), where plain pixels would blur.
 *
 * The exact Euclidean distance transform (Felzenszwalb & Huttenlocher), seeded with the alpha's
 * anti-aliasing for sub-pixel edges, as in Mapbox's tiny-sdf (BSD-2-Clause).
 */
export function distanceField(rgba: Uint8ClampedArray, width: number, height: number, spread: number): Uint8Array {
  const n = width * height;
  const outer = new Float64Array(n); // squared distance to the ink, for pixels outside it
  const inner = new Float64Array(n); // squared distance to the blank, for pixels inside
  for (let i = 0; i < n; i++) {
    const a = rgba[i * 4 + 3] / 255;
    if (a === 1) {
      inner[i] = INF;
    } else if (a === 0) {
      outer[i] = INF;
    } else {
      outer[i] = Math.max(0, 0.5 - a) ** 2;
      inner[i] = Math.max(0, a - 0.5) ** 2;
    }
  }
  const scratch = scratchFor(Math.max(width, height));
  transform(outer, width, height, scratch);
  transform(inner, width, height, scratch);

  const field = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const d = Math.sqrt(outer[i]) - Math.sqrt(inner[i]); // px, + outside the ink
    field[i] = Math.round(255 * Math.min(1, Math.max(0, 0.5 - d / (2 * spread))));
  }
  return field;
}

type Scratch = { f: Float64Array; z: Float64Array; v: Uint32Array };
const scratchFor = (length: number): Scratch => ({ f: new Float64Array(length), z: new Float64Array(length + 1), v: new Uint32Array(length) });

/** Squared distances in 2D: along every column, then every row. */
function transform(grid: Float64Array, width: number, height: number, scratch: Scratch) {
  for (let x = 0; x < width; x++) line(grid, x, width, height, scratch);
  for (let y = 0; y < height; y++) line(grid, y * width, 1, width, scratch);
}

/** One line's squared distances: the lower envelope of the parabolas rooted at each pixel. */
function line(grid: Float64Array, offset: number, stride: number, length: number, { f, z, v }: Scratch) {
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  f[0] = grid[offset];
  for (let q = 1, k = 0, s = 0; q < length; q++) {
    f[q] = grid[offset + q * stride];
    const q2 = q * q;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  for (let q = 0, k = 0; q < length; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    grid[offset + q * stride] = f[r] + (q - r) * (q - r);
  }
}
