/**
 * `count` points spread evenly over the letters of real, on-screen text: each element (e.g. the
 * title's "STEV" and ".LIU") is redrawn on a hidden canvas exactly where and how the browser drew
 * it (its font, size, letter spacing and line box, read from the page), and the points are picked
 * from the canvas's filled pixels. Returned in CSS px from the screen's centre, y up, so the dots
 * land on the letters they replace. Browser only.
 */
export function letterPoints(elements: readonly Element[], count: number, resolution = 3): Float32Array {
  const rects = elements.map((el) => el.getBoundingClientRect());
  const pad = 8;
  const left = Math.min(...rects.map((r) => r.left)) - pad;
  const top = Math.min(...rects.map((r) => r.top)) - pad;
  const W = Math.ceil((Math.max(...rects.map((r) => r.right)) + pad - left) * resolution);
  const H = Math.ceil((Math.max(...rects.map((r) => r.bottom)) + pad - top) * resolution);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "alphabetic";
  elements.forEach((el, i) => {
    const style = getComputedStyle(el);
    const fontSize = parseFloat(style.fontSize);
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${fontSize * resolution}px ${style.fontFamily}`;
    ctx.letterSpacing = `${(parseFloat(style.letterSpacing) || 0) * resolution}px`; // "normal" → 0
    const text = el.textContent ?? "";
    const m = ctx.measureText(text);
    // Where CSS puts the baseline in a line box: half the spare height above the font's ascent.
    const lineHeight = (parseFloat(style.lineHeight) || fontSize * 1.2) * resolution;
    const ascent = m.fontBoundingBoxAscent;
    const baseline = (rects[i].top - top) * resolution + (lineHeight - ascent - m.fontBoundingBoxDescent) / 2 + ascent;
    ctx.fillText(text, (rects[i].left - left) * resolution, baseline);
  });
  const alpha = ctx.getImageData(0, 0, W, H).data;
  const filled = (x: number, y: number) => alpha[(Math.floor(y) * W + Math.floor(x)) * 4 + 3] > 128;

  let total = 0;
  for (let i = 3; i < alpha.length; i += 4) if (alpha[i] > 128) total++;

  // A grid over the letters, one candidate per filled cell; shrink the cells until there are enough.
  let step = Math.sqrt(total / (count * 1.15));
  let cells: number[] = [];
  for (let tries = 0; tries < 20; tries++, step *= 0.93) {
    cells = [];
    for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) if (filled(x, y)) cells.push(x, y);
    if (cells.length / 2 >= count) break;
  }

  // Keep `count` of them at random, each nudged a little inside its cell so the grid doesn't show.
  const n = cells.length / 2;
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const points = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const c = order[i % n];
    const x = left + (cells[c * 2] + (Math.random() - 0.5) * step * 0.6) / resolution;
    const y = top + (cells[c * 2 + 1] + (Math.random() - 0.5) * step * 0.6) / resolution;
    points[i * 2] = x - window.innerWidth / 2;
    points[i * 2 + 1] = window.innerHeight / 2 - y;
  }
  return points;
}

/**
 * Gives each sphere particle a letter home: both sorted left to right and matched in order, so
 * particles mostly travel a little instead of crossing the screen. Each also gets a delay: `hold`,
 * then up to `spread` more, growing with its distance from the text's centre, so the letters come
 * apart from the middle outwards.
 */
export function pairWithSphere(rest: Float32Array, letters: Float32Array, hold: number, spread: number) {
  const n = rest.length / 3;
  const byX = (xs: (i: number) => number) => Array.from({ length: n }, (_, i) => i).sort((a, b) => xs(a) - xs(b));
  const sphereOrder = byX((i) => rest[i * 3]); // Blender x is three's x
  const letterOrder = byX((i) => letters[i * 2]);
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    cx += letters[i * 2] / n;
    cy += letters[i * 2 + 1] / n;
  }
  let far = 0;
  for (let i = 0; i < n; i++) far = Math.max(far, Math.hypot(letters[i * 2] - cx, letters[i * 2 + 1] - cy));
  const home = new Float32Array(n * 2);
  const delay = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    const s = sphereOrder[j];
    const t = letterOrder[j];
    home[s * 2] = letters[t * 2];
    home[s * 2 + 1] = letters[t * 2 + 1];
    const out = Math.hypot(letters[t * 2] - cx, letters[t * 2 + 1] - cy) / far;
    delay[s] = hold + spread * (out * 0.8 + Math.random() * 0.2);
  }
  return { home, delay };
}
