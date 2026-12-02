import type { ScreenFonts } from "@/app/_shared/fonts";
import {
  BOARD,
  EMAIL_TEXT,
  HEADLINE,
  MARGIN_X,
  TILES,
  readClock,
  tileRect,
  type Clock,
  type Tile,
  type TileId,
} from "./welcomeBoard";

/**
 * Draws the welcome board onto a canvas, for the wall screen's texture in the 3D lobby. It's the
 * same design as LobbyWelcomeScreen (the DOM version in Storybook), redrawn with the 2D canvas API
 * so it can be mapped onto the curved screen, lit with the room, and updated live.
 *
 * Only the tiles, the dial and the date change; the rest is drawn once into a cached layer.
 */

/** The fonts' CSS families (next/font's `style.fontFamily`). */
export type BoardFonts = ScreenFonts;

export type BoardState = { now: Date | null; hovered: TileId | null };

const { width: W, height: H } = BOARD;
const INK = "#eef8fc";
const SOFT = "#d8ecf6";
const MUTED = "#7d97a4";
const ACCENT = "#6fd3ff";
const ACCENT_RGB = "111,211,255";

/** Every face the board uses, to load before drawing (canvas text doesn't wait for fonts). */
const FACES = (f: BoardFonts) => [
  `300 39px ${f.sans}`,
  `700 87px ${f.sans}`,
  `400 17px ${f.sans}`,
  `600 17px ${f.sans}`,
  `400 13px ${f.mono}`,
];

export async function loadBoardFonts(fonts: BoardFonts) {
  await Promise.all(FACES(fonts).map((face) => document.fonts.load(face)));
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  return canvas;
}

type TextStyle = {
  family: string;
  size: number;
  weight: number;
  color: string;
  /** Letter spacing in em, like Tailwind's tracking. */
  tracking?: number;
  /** Line box height in px (CSS line-height); defaults to the font size (leading-none). */
  lineHeight?: number;
  align?: CanvasTextAlign;
};

/**
 * Text placed like CSS places it: `top` is the top of its line box, and the glyphs sit where
 * CSS puts them in that box (half the leading above and below the font's ascent + descent).
 */
function text(c: CanvasRenderingContext2D, str: string, x: number, top: number, s: TextStyle) {
  c.font = `${s.weight} ${s.size}px ${s.family}`;
  if ("letterSpacing" in c) c.letterSpacing = `${(s.tracking ?? 0) * s.size}px`;
  c.textAlign = s.align ?? "left";
  c.textBaseline = "alphabetic";
  c.fillStyle = s.color;
  const m = c.measureText(str);
  const ascent = m.fontBoundingBoxAscent;
  const descent = m.fontBoundingBoxDescent;
  const lineHeight = s.lineHeight ?? s.size;
  c.fillText(str, x, top + (lineHeight - (ascent + descent)) / 2 + ascent);
  if ("letterSpacing" in c) c.letterSpacing = "0px";
}

/** Words wrapped greedily to `width`, measured in the current font. */
function wrap(c: CanvasRenderingContext2D, str: string, width: number) {
  const lines: string[] = [];
  for (const word of str.split(" ")) {
    const last = lines[lines.length - 1];
    if (last !== undefined && c.measureText(`${last} ${word}`).width <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** The board's backdrop: deep navy, lighter towards the upper left. */
function fillBackground(c: CanvasRenderingContext2D) {
  const cx = 0.35 * W;
  const cy = 0.28 * H;
  const rx = 0.85 * W;
  const ry = 0.95 * H;
  c.save();
  c.translate(cx, cy);
  c.scale(rx / ry, 1); // an elliptical gradient is a circular one, stretched
  const g = c.createRadialGradient(0, 0, 0, 0, 0, ry);
  g.addColorStop(0, "#0f2533");
  g.addColorStop(0.45, "#0b1c28");
  g.addColorStop(1, "#060f16");
  c.fillStyle = g;
  c.fillRect(-cx / (rx / ry), -cy, W / (rx / ry), H);
  c.restore();
}

/** Feather icons (react-icons' Fi*), as SVG paths in their 24-unit box. */
const ICONS: Record<TileId, { size: number; stroke: number; path: string }> = {
  guide: { size: 24, stroke: 1.8, path: "M5 12H19M12 5L19 12L12 19" },
  classic: { size: 26, stroke: 1.6, path: "M7 17L17 7M7 7H17V17" },
  github: {
    size: 22,
    stroke: 1.6,
    path: "M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26Z",
  },
};

const GLASS = {
  primary: { tint: "45,145,195", top: 0.45, bottom: 0.4, rim: "rgba(120,200,240,0.4)" },
  secondary: { tint: "165,185,200", top: 0.18, bottom: 0.1, rim: "rgba(255,255,255,0.13)" },
};

export class WelcomeBoardPainter {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly base: HTMLCanvasElement;

  /** Call `loadBoardFonts` first: text drawn before a font loads is drawn in the fallback. */
  constructor(
    private readonly fonts: BoardFonts,
    private readonly pixelRatio = 2,
  ) {
    this.canvas = makeCanvas(W * pixelRatio, H * pixelRatio);
    this.ctx = this.canvas.getContext("2d")!;
    this.base = makeCanvas(W * pixelRatio, H * pixelRatio);
    this.paintBase();
  }

  /** Draws the whole board for this moment and hover. */
  paint({ now, hovered }: BoardState) {
    const c = this.ctx;
    const clock = now ? readClock(now) : null;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.base, 0, 0);
    c.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    TILES.forEach((tile, i) => this.paintTile(c, tile, i, hovered === tile.id));
    this.paintDial(c, clock);
    // The footer, right: the date (right edge 58 px in, as the DOM's -mr cancels the last letter's tracking).
    text(c, (clock?.date ?? "").toUpperCase(), W - MARGIN_X + 0.28 * 13, H - 16 - 13, {
      family: this.fonts.mono, size: 13, weight: 400, color: MUTED, tracking: 0.28, align: "right",
    });
  }

  /** Everything that never changes: backdrop, grid, light, rules, headline, footer email. */
  private paintBase() {
    const c = this.base.getContext("2d")!;
    const { sans, mono } = this.fonts;
    c.scale(this.pixelRatio, this.pixelRatio);
    fillBackground(c);

    // A faint 40 px grid, fading out towards the edges.
    const grid = makeCanvas(W * this.pixelRatio, H * this.pixelRatio);
    const g = grid.getContext("2d")!;
    g.scale(this.pixelRatio, this.pixelRatio);
    g.fillStyle = "rgba(255,255,255,0.035)";
    for (let y = 0; y < H; y += 40) g.fillRect(0, y, W, 1);
    for (let x = 0; x < W; x += 40) g.fillRect(x, 0, 1, H);
    g.globalCompositeOperation = "destination-in";
    g.translate(W / 2, H / 2);
    g.scale((0.7 * W) / (0.8 * H), 1);
    const mask = g.createRadialGradient(0, 0, 0, 0, 0, 0.8 * H);
    mask.addColorStop(0.3, "rgba(0,0,0,1)");
    mask.addColorStop(0.85, "rgba(0,0,0,0)");
    g.fillStyle = mask;
    g.fillRect(-W, -H, 2 * W, 2 * H);
    c.drawImage(grid, 0, 0, W, H);

    // The header and footer rules.
    for (const y of [44, H - 44 - 1]) {
      const rule = c.createLinearGradient(28, 0, W - 28, 0);
      rule.addColorStop(0, "rgba(125,190,225,0)");
      rule.addColorStop(0.03, "rgba(125,190,225,0.38)");
      rule.addColorStop(0.97, "rgba(125,190,225,0.38)");
      rule.addColorStop(1, "rgba(125,190,225,0)");
      c.fillStyle = rule;
      c.fillRect(28, y, W - 56, 1);
    }

    // A soft light behind the dial.
    const glow = c.createRadialGradient(1095, 270, 0, 1095, 270, 0.68 * 180 * Math.SQRT2);
    glow.addColorStop(0, `rgba(${ACCENT_RGB},0.16)`);
    glow.addColorStop(1, `rgba(${ACCENT_RGB},0)`);
    c.fillStyle = glow;
    c.fillRect(915, 90, 360, 360);

    text(c, HEADLINE.kicker, MARGIN_X, 88, { family: sans, size: 39, weight: 300, color: SOFT, tracking: -0.02 });
    text(c, HEADLINE.title, MARGIN_X - 2, 146, { family: sans, size: 87, weight: 700, color: INK, tracking: -0.025 });
    text(c, HEADLINE.subtitle, MARGIN_X, 250, { family: sans, size: 17, weight: 400, color: MUTED, tracking: 0.01 });
    text(c, EMAIL_TEXT, MARGIN_X, H - 16 - 13, { family: mono, size: 13, weight: 400, color: MUTED, tracking: 0.12 });
  }

  /** A square glass tile: number, icon, label, corner brackets; brighter while hovered. */
  private paintTile(c: CanvasRenderingContext2D, tile: Tile, i: number, hovered: boolean) {
    const { x, y, w, h } = tileRect(i);
    const glass = tile.primary ? GLASS.primary : GLASS.secondary;
    const pr = this.pixelRatio;

    // Shadows, outside the tile only (a CSS box-shadow doesn't show through a see-through box).
    c.save();
    c.beginPath();
    c.rect(0, 0, W, H);
    c.rect(x, y, w, h);
    c.clip("evenodd");
    c.fillStyle = "#000";
    c.shadowColor = "rgba(0,0,0,0.3)";
    c.shadowOffsetY = 18 * pr;
    c.shadowBlur = 40 * pr;
    c.fillRect(x, y, w, h);
    if (tile.primary) {
      c.shadowColor = `rgba(${ACCENT_RGB},0.18)`;
      c.shadowOffsetY = 0;
      c.shadowBlur = 28 * pr;
      c.fillRect(x, y, w, h);
    }
    c.restore();

    // Frosted glass: what's behind, blurred (the grid blurs away, leaving the backdrop), then the tint.
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    fillBackground(c);
    const tint = c.createLinearGradient(0, y, 0, y + h);
    tint.addColorStop(0, `rgba(${glass.tint},${glass.top})`);
    tint.addColorStop(1, `rgba(${glass.tint},${glass.bottom})`);
    c.fillStyle = tint;
    c.fillRect(x, y, w, h);
    c.fillStyle = "rgba(255,255,255,0.16)"; // light catching the top edge
    c.fillRect(x + 1, y + 1, w - 2, 1);
    c.fillStyle = "rgba(255,255,255,0.04)";
    c.fillRect(x + 1, y + h - 2, w - 2, 1);
    if (hovered) {
      c.fillStyle = "rgba(255,255,255,0.08)";
      c.fillRect(x, y, w, h);
    }
    c.restore();
    c.strokeStyle = glass.rim;
    c.lineWidth = 1;
    c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

    // Number, top left; icon, top right.
    text(c, tile.index, x + 16, y + 16, { family: this.fonts.mono, size: 11, weight: 400, color: MUTED, tracking: 0.2 });
    const icon = ICONS[tile.id];
    c.save();
    c.translate(x + w - 16 - icon.size, y + 16);
    c.scale(icon.size / 24, icon.size / 24);
    c.lineWidth = icon.stroke;
    c.lineCap = "round";
    c.lineJoin = "round";
    c.strokeStyle = INK;
    c.stroke(new Path2D(icon.path));
    c.restore();

    // Label, along the bottom.
    const label = { family: this.fonts.sans, size: 17, weight: 600, color: INK, tracking: 0.06, lineHeight: 17 * 1.15 };
    c.font = `${label.weight} ${label.size}px ${label.family}`;
    if ("letterSpacing" in c) c.letterSpacing = `${label.tracking * label.size}px`;
    const lines = wrap(c, tile.label.toUpperCase(), w - 32);
    const top = y + h - 16 - lines.length * label.lineHeight;
    lines.forEach((line, n) => text(c, line, x + 16, top + n * label.lineHeight, label));

    // Corner brackets, 4 px outside the tile.
    const bright = tile.primary;
    c.strokeStyle = bright ? ACCENT : `rgba(${ACCENT_RGB},${hovered ? 0.8 : 0.45})`;
    c.lineWidth = 1.5;
    c.lineCap = "butt";
    c.lineJoin = "miter";
    const o = 4;
    const len = 12;
    const half = 0.75;
    for (const [cx, cy, sx, sy] of [
      [x - o, y - o, 1, 1],
      [x + w + o, y - o, -1, 1],
      [x - o, y + h + o, 1, -1],
      [x + w + o, y + h + o, -1, -1],
    ] as const) {
      c.beginPath();
      c.moveTo(cx + sx * half, cy + sy * len);
      c.lineTo(cx + sx * half, cy + sy * half);
      c.lineTo(cx + sx * len, cy + sy * half);
      c.stroke();
    }
  }

  /**
   * The 24-hour dial (380 px, drawn in its 300-unit box like the SVG): 00 at the top, the day's
   * arc and a dot at now; 60 second ticks inside; the time in the middle.
   */
  private paintDial(c: CanvasRenderingContext2D, clock: Clock | null) {
    const size = 380;
    const k = size / 300;
    const cx = 905 + size / 2;
    const cy = 80 + size / 2;
    const C = 150;
    const RING = 140;
    const LABEL = 113;
    const SECOND = 96;
    const glow = (on: boolean) => {
      c.shadowColor = on ? `rgba(${ACCENT_RGB},0.85)` : "transparent";
      c.shadowBlur = on ? 4 * k * this.pixelRatio : 0;
    };
    const at = (deg: number, r: number) => {
      const a = ((deg - 90) * Math.PI) / 180;
      return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) };
    };
    const line = (deg: number, r1: number, r2: number) => {
      const a = at(deg, r1);
      const b = at(deg, r2);
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    };

    c.save();
    c.translate(cx - C * k, cy - C * k);
    c.scale(k, k);
    c.lineCap = "round";

    c.strokeStyle = "rgba(255,255,255,0.1)";
    c.lineWidth = 1;
    c.beginPath();
    c.arc(C, C, RING, 0, Math.PI * 2);
    c.stroke();

    for (let s = 0; s < 60; s++) {
      const current = clock?.seconds === s;
      const past = clock !== null && s < clock.seconds;
      c.strokeStyle = current ? "#ffffff" : past ? `rgba(${ACCENT_RGB},0.55)` : "rgba(238,248,252,0.1)";
      c.lineWidth = current ? 1.6 : 1;
      glow(current);
      line(s * 6, SECOND + 4, SECOND - (s % 5 === 0 ? 5 : 3));
    }
    glow(false);

    for (let hour = 0; hour < 24; hour++) {
      const major = hour % 6 === 0;
      c.strokeStyle = major ? "rgba(238,248,252,0.55)" : "rgba(238,248,252,0.2)";
      c.lineWidth = major ? 1.5 : 1;
      line(hour * 15, RING - 6, RING - (major ? 16 : 10));
    }

    c.font = `400 10px ${this.fonts.mono}`;
    if ("letterSpacing" in c) c.letterSpacing = "0.8px";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = MUTED;
    for (const hour of [0, 6, 12, 18]) {
      const p = at(hour * 15, LABEL);
      c.fillText(String(hour).padStart(2, "0"), p.x, p.y);
    }
    if ("letterSpacing" in c) c.letterSpacing = "0px";

    if (clock) {
      const day = ((clock.hours * 60 + clock.minutes) / 1440) * 360;
      glow(true);
      if (day > 0) {
        c.strokeStyle = ACCENT;
        c.lineWidth = 2;
        c.beginPath();
        c.arc(C, C, RING, -Math.PI / 2, ((day - 90) * Math.PI) / 180);
        c.stroke();
      }
      const now = at(day, RING);
      c.fillStyle = "#ffffff";
      c.beginPath();
      c.arc(now.x, now.y, 4, 0, Math.PI * 2);
      c.fill();
      glow(false);
    }
    c.restore();

    // HH:MM with the seconds small underneath (76 + 8 + 14 px), centred together in the dial.
    const top = cy - (76 + 8 + 14) / 2;
    text(c, clock?.time ?? "--:--", cx, top, {
      family: this.fonts.sans, size: 76, weight: 300, color: INK, tracking: -0.04, align: "center",
    });
    // The DOM's -mr cancels the tracking after the last digit, centring the digits themselves.
    text(c, clock ? String(clock.seconds).padStart(2, "0") : "--", cx + (0.2 * 14) / 2, top + 76 + 8, {
      family: this.fonts.mono, size: 14, weight: 400, color: MUTED, tracking: 0.2, align: "center",
    });
  }
}
