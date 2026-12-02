/**
 * Points spread evenly over real, on-screen text, so dots can land exactly on the letters the
 * browser drew: the text is redrawn on a hidden canvas where and how the page shows it (its font,
 * size, weight, letter spacing and position, read from the page), and `count` points are picked
 * from the canvas's filled pixels. Returned in CSS px from `centre` (the stage's: see stage.ts), y
 * up. Browser only.
 */

/** A point on the page, in CSS px from the window's top left. */
export type Centre = { x: number; y: number };

type Box = { left: number; top: number; right: number; bottom: number };

/** Redraws text with `draw` on a canvas covering `box` (CSS px, `resolution` canvas px each), then picks `count` points from the ink. */
function sampleInk(box: Box, count: number, resolution: number, centre: Centre, draw: (ctx: CanvasRenderingContext2D, left: number, top: number) => void) {
  const pad = 8;
  const left = box.left - pad;
  const top = box.top - pad;
  const W = Math.ceil((box.right + pad - left) * resolution);
  const H = Math.ceil((box.bottom + pad - top) * resolution);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "alphabetic";
  draw(ctx, left, top);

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
    points[i * 2] = x - centre.x;
    points[i * 2 + 1] = centre.y - y;
  }
  return points;
}

/** The canvas font for an element's text, at `resolution`. */
function applyFont(ctx: CanvasRenderingContext2D, el: Element, resolution: number) {
  const style = getComputedStyle(el);
  const fontSize = parseFloat(style.fontSize);
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${fontSize * resolution}px ${style.fontFamily}`;
  ctx.letterSpacing = `${(parseFloat(style.letterSpacing) || 0) * resolution}px`; // "normal" → 0
  return { style, fontSize };
}

/**
 * Points over single-line text elements (e.g. the title's "STEV" and ".LIU"), each redrawn at its
 * box, on the baseline CSS gives it in its line box.
 */
export function letterPoints(elements: readonly Element[], count: number, centre: Centre, resolution = 3): Float32Array {
  const rects = elements.map((el) => el.getBoundingClientRect());
  const box = {
    left: Math.min(...rects.map((r) => r.left)),
    top: Math.min(...rects.map((r) => r.top)),
    right: Math.max(...rects.map((r) => r.right)),
    bottom: Math.max(...rects.map((r) => r.bottom)),
  };
  return sampleInk(box, count, resolution, centre, (ctx, left, top) => {
    elements.forEach((el, i) => {
      const { style, fontSize } = applyFont(ctx, el, resolution);
      const text = el.textContent ?? "";
      const m = ctx.measureText(text);
      // Where CSS puts the baseline in a line box: half the spare height above the font's ascent.
      const lineHeight = (parseFloat(style.lineHeight) || fontSize * 1.2) * resolution;
      const ascent = m.fontBoundingBoxAscent;
      const baseline = (rects[i].top - top) * resolution + (lineHeight - ascent - m.fontBoundingBoxDescent) / 2 + ascent;
      ctx.fillText(text, (rects[i].left - left) * resolution, baseline);
    });
  });
}

/**
 * Points over all the text inside `root`, however it wraps: each word is redrawn where the browser
 * put it (found with a Range), in its own element's font (so bold and italic words stay so); and
 * any images in it (a signature), drawn where they are, their opaque parts counting as ink. Load
 * the images first (img.decode()).
 */
export function paragraphPoints(root: Element, count: number, centre: Centre, resolution = 2): Float32Array {
  const r = root.getBoundingClientRect();
  return sampleInk({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }, count, resolution, centre, (ctx, left, top) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (!node.parentElement) continue;
      applyFont(ctx, node.parentElement, resolution);
      for (const match of node.data.matchAll(/\S+/g)) {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const word = range.getBoundingClientRect();
        if (word.width === 0) continue;
        // A range's box is the text's own: its top is the font's ascent above the baseline.
        const ascent = ctx.measureText(match[0]).fontBoundingBoxAscent;
        ctx.fillText(match[0], (word.left - left) * resolution, (word.top - top) * resolution + ascent);
      }
    }
    for (const img of root.querySelectorAll("img")) {
      const box = img.getBoundingClientRect();
      if (img.complete && box.width > 0) ctx.drawImage(img, (box.left - left) * resolution, (box.top - top) * resolution, box.width * resolution, box.height * resolution);
    }
  });
}

/**
 * Gives each sphere particle a home in some text: both sorted left to right and matched in order,
 * so particles mostly travel a little instead of crossing the screen; and a delay, from `delayOf`
 * its home (CSS px, y up).
 */
function pairByX(rest: Float32Array, points: Float32Array, delayOf: (x: number, y: number) => number) {
  const n = rest.length / 3;
  const byX = (xs: (i: number) => number) => Array.from({ length: n }, (_, i) => i).sort((a, b) => xs(a) - xs(b));
  const sphereOrder = byX((i) => rest[i * 3]); // Blender x is three's x
  const pointOrder = byX((i) => points[i * 2]);
  const home = new Float32Array(n * 2);
  const delay = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    const s = sphereOrder[j];
    const t = pointOrder[j];
    home[s * 2] = points[t * 2];
    home[s * 2 + 1] = points[t * 2 + 1];
    delay[s] = delayOf(points[t * 2], points[t * 2 + 1]);
  }
  return { home, delay };
}

/**
 * The title's letters → the sphere: each dot waits `hold`, then up to `spread` more, growing with
 * its distance from the text's centre, so the letters come apart from the middle outwards.
 */
export function pairWithSphere(rest: Float32Array, letters: Float32Array, hold: number, spread: number) {
  const n = letters.length / 2;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    cx += letters[i * 2] / n;
    cy += letters[i * 2 + 1] / n;
  }
  let far = 0;
  for (let i = 0; i < n; i++) far = Math.max(far, Math.hypot(letters[i * 2] - cx, letters[i * 2 + 1] - cy));
  return pairByX(rest, letters, (x, y) => hold + spread * ((Math.hypot(x - cx, y - cy) / far) * 0.8 + Math.random() * 0.2));
}

/**
 * The sphere → a block of text: each dot leaves after `start`, then up to `spread` more, the ones
 * bound for the top lines first, so the text fills in from the top down, as if being written.
 */
export function pairWithText(rest: Float32Array, points: Float32Array, start: number, spread: number) {
  let top = -Infinity;
  let bottom = Infinity;
  for (let i = 1; i < points.length; i += 2) {
    top = Math.max(top, points[i]);
    bottom = Math.min(bottom, points[i]);
  }
  const height = Math.max(1, top - bottom);
  return pairByX(rest, points, (_, y) => start + spread * (((top - y) / height) * 0.75 + Math.random() * 0.25));
}
