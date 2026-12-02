/**
 * Draws the lift's control screen onto a canvas, for its texture in the car: where the lift is,
 * where it's going, the floor buttons, the doors. Same look as the welcome board (Chakra Petch,
 * JetBrains Mono, cyan on deep navy), redrawn whenever the lift's state changes.
 *
 * The clickable buttons are separate meshes over the screen, each showing its own patch of this
 * texture; their patches (`LIFT_SCREEN_BUTTONS`) are where the buttons are drawn, so a button is
 * drawn exactly where it's pressed. They come from the meshes' UVs in shell.glb (Blender); if the
 * screen is redesigned there, update them (read them from the GLB: u·W, v·H).
 */

import type { ScreenFonts } from "@/app/_shared/fonts";

/** The texture's size: the image the GLB's screen material was made with. */
export const LIFT_SCREEN = { width: 2560, height: 1431 };

type Rect = { x: number; y: number; w: number; h: number };
const rect = (x0: number, x1: number, y0: number, y1: number): Rect => ({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });

/** Where each button mesh shows the texture (pixels), from their UVs. */
export const LIFT_SCREEN_BUTTONS = {
  floors: {
    1: rect(840, 1170, 764, 1214),
    2: rect(1210, 1540, 764, 1214),
    3: rect(1580, 1910, 764, 1214),
    4: rect(840, 1170, 270, 720),
    5: rect(1210, 1540, 270, 720),
    6: rect(1580, 1910, 270, 720),
  } as Record<number, Rect>,
  open: rect(2020, 2490, 950, 1090),
  close: rect(2020, 2490, 1120, 1260),
};

export type LiftScreenState = {
  /** Every floor button, 1–6: its name, and whether that floor is built yet. */
  floors: { number: number; name: string; built: boolean }[];
  /** The floor the lift is at (or leaving). */
  current: number;
  /** Where it's going, while changing floor. */
  target: number | null;
  /** Changing floor: doors closing, riding, or not. */
  phase: "idle" | "closing" | "riding";
  /** 0–1 through the ride (the shaft marker moves with it). */
  ride: number;
  /** 0–1 of the destination's download, while riding. */
  loading: number;
  doors: "open" | "closed" | "moving";
};

const { width: W, height: H } = LIFT_SCREEN;
const INK = "#eef8fc";
const SOFT = "#d8ecf6";
const MUTED = "#7d97a4";
const ACCENT = "#6fd3ff";
const ACCENT_RGB = "111,211,255";

const FACES = (f: ScreenFonts) => [`300 100px ${f.sans}`, `500 40px ${f.sans}`, `600 40px ${f.sans}`, `400 28px ${f.mono}`];

export async function loadLiftScreenFonts(fonts: ScreenFonts) {
  await Promise.all(FACES(fonts).map((face) => document.fonts.load(face)));
}

function roundRect(c: CanvasRenderingContext2D, r: Rect, radius: number) {
  c.beginPath();
  c.roundRect(r.x, r.y, r.w, r.h, radius);
}

/** Text with a baseline set from the top of its box (like CSS line boxes, leading-none). */
function text(c: CanvasRenderingContext2D, s: string, x: number, top: number, font: string, size: number, color: string, opts: { align?: CanvasTextAlign; tracking?: number } = {}) {
  c.font = `${font.replace("SIZE", `${size}px`)}`;
  if ("letterSpacing" in c) c.letterSpacing = `${(opts.tracking ?? 0) * size}px`;
  c.textAlign = opts.align ?? "left";
  c.textBaseline = "alphabetic";
  c.fillStyle = color;
  const m = c.measureText(s);
  c.fillText(s, x, top + (size - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent);
  if ("letterSpacing" in c) c.letterSpacing = "0px";
}

export class LiftScreenPainter {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  constructor(private readonly fonts: ScreenFonts) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext("2d")!;
  }

  paint(s: LiftScreenState, time = 0) {
    const c = this.ctx;
    const sans = (weight: number) => `${weight} SIZE ${this.fonts.sans}`;
    const mono = `400 SIZE ${this.fonts.mono}`;
    const moving = s.phase !== "idle" && s.target !== null;
    const pulse = 0.5 + 0.5 * Math.sin(time * 5); // the destination breathes while the lift goes there

    // Backdrop: deep navy, lighter towards the upper left; a faint grid.
    const bg = c.createRadialGradient(W * 0.3, H * 0.25, 0, W * 0.3, H * 0.25, W * 0.9);
    bg.addColorStop(0, "#0f2533");
    bg.addColorStop(0.45, "#0b1c28");
    bg.addColorStop(1, "#060f16");
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    c.fillStyle = "rgba(255,255,255,0.03)";
    for (let y = 0; y < H; y += 64) c.fillRect(0, y, W, 2);
    for (let x = 0; x < W; x += 64) c.fillRect(x, 0, 2, H);

    // Header and footer rules, and the column dividers.
    c.fillStyle = "rgba(125,190,225,0.38)";
    c.fillRect(60, 168, W - 120, 2);
    c.fillRect(60, 1312, W - 120, 2);
    c.fillRect(780, 200, 2, 1080);
    c.fillRect(1960, 200, 2, 1080);

    // Header: the lift, and that it's working.
    for (let i = 0; i < 10; i++) {
      c.fillStyle = SOFT;
      c.fillRect(70 + i * 34, 52, 22, 8);
    }
    text(c, "LIFT", 70, 86, sans(600), 52, INK, { tracking: 0.06 });
    text(c, `${s.floors.filter((f) => f.built).length} of ${s.floors.length} floors open`, 220, 100, mono, 28, MUTED, { tracking: 0.08 });
    c.fillStyle = ACCENT;
    c.beginPath();
    c.arc(2240, 112, 10, 0, Math.PI * 2);
    c.fill();
    text(c, moving ? "MOVING" : "ONLINE", 2266, 98, mono, 30, SOFT, { tracking: 0.14 });

    // Left: where the lift is, and what it's doing.
    const here = s.floors.find((f) => f.number === s.current);
    const there = s.target !== null ? s.floors.find((f) => f.number === s.target) : null;
    text(c, "CURRENT FLOOR", 70, 210, mono, 28, MUTED, { tracking: 0.14 });
    text(c, String(s.current), 60, 270, sans(300), 420, INK, { tracking: -0.04 });
    if (moving && there) {
      // Up or down, breathing.
      const up = there.number > s.current;
      c.fillStyle = `rgba(${ACCENT_RGB},${0.55 + 0.45 * pulse})`;
      c.beginPath();
      if (up) {
        c.moveTo(560, 450);
        c.lineTo(650, 450);
        c.lineTo(605, 380);
      } else {
        c.moveTo(560, 380);
        c.lineTo(650, 380);
        c.lineTo(605, 450);
      }
      c.fill();
    }
    text(c, here?.name ?? "", 70, 800, sans(600), 76, INK);
    const status =
      moving && there
        ? s.phase === "closing"
          ? "Doors closing"
          : `Going to ${there.number} · ${there.name}`
        : s.doors === "open"
          ? "Doors open"
          : s.doors === "moving"
            ? "Doors moving"
            : "Doors closed";
    text(c, status, 70, 900, mono, 34, MUTED, { tracking: 0.04 });
    // The bar: the destination's download while riding, full when ready.
    const bar = { x: 70, y: 990, w: 640, h: 26 };
    c.fillStyle = "rgba(255,255,255,0.08)";
    roundRect(c, bar, 13);
    c.fill();
    const fill = moving ? Math.max(0.03, s.phase === "riding" ? s.loading : 0) : 1;
    c.save();
    c.shadowColor = `rgba(${ACCENT_RGB},0.8)`;
    c.shadowBlur = 24;
    c.fillStyle = ACCENT;
    roundRect(c, { ...bar, w: bar.w * fill }, 13);
    c.fill();
    c.restore();
    const caption = moving ? (s.phase === "riding" && s.loading < 1 ? `Loading ${Math.round(s.loading * 100)}%` : "On the way") : "Ready";
    text(c, caption, 70, 1040, mono, 26, MUTED, { tracking: 0.08 });

    // Middle: the floor buttons, drawn where their meshes show the texture.
    text(c, "SELECT FLOOR", 840, 210, mono, 28, MUTED, { tracking: 0.14 });
    for (const f of s.floors) {
      const r = LIFT_SCREEN_BUTTONS.floors[f.number];
      if (!r) continue;
      const isHere = !moving && f.number === s.current;
      const isTarget = moving && f.number === s.target;
      c.save();
      c.globalAlpha = f.built ? 1 : 0.45;
      roundRect(c, r, 26);
      c.fillStyle = isHere ? "rgba(45,145,195,0.42)" : isTarget ? `rgba(45,145,195,${0.18 + 0.22 * pulse})` : "rgba(165,185,200,0.08)";
      c.fill();
      if (isHere || isTarget) {
        c.shadowColor = `rgba(${ACCENT_RGB},0.9)`;
        c.shadowBlur = 30;
      }
      c.lineWidth = isHere || isTarget ? 5 : 3;
      c.strokeStyle = isHere ? ACCENT : isTarget ? `rgba(${ACCENT_RGB},${0.5 + 0.5 * pulse})` : "rgba(125,190,225,0.35)";
      c.stroke();
      c.restore();
      c.save();
      c.globalAlpha = f.built ? 1 : 0.45;
      text(c, String(f.number), r.x + r.w / 2, r.y + 70, sans(300), 200, isHere ? ACCENT : INK, { align: "center" });
      text(c, f.name, r.x + r.w / 2, r.y + r.h - (f.built ? 100 : 128), sans(500), 44, SOFT, { align: "center" });
      if (!f.built) text(c, "COMING SOON", r.x + r.w / 2, r.y + r.h - 70, mono, 22, MUTED, { align: "center", tracking: 0.14 });
      c.restore();
    }

    // Right: the shaft, top floor first, with the car's position (it moves between floors while riding).
    text(c, "SHAFT", 2020, 210, mono, 28, MUTED, { tracking: 0.14 });
    const rows = [...s.floors].sort((a, b) => b.number - a.number);
    const rowTop = (n: number) => 270 + rows.findIndex((f) => f.number === n) * 105;
    rows.forEach((f) => {
      const y = rowTop(f.number);
      const row = { x: 2020, y, w: 470, h: 92 };
      roundRect(c, row, 16);
      c.fillStyle = "rgba(165,185,200,0.07)";
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = "rgba(125,190,225,0.3)";
      c.stroke();
      c.save();
      c.globalAlpha = f.built ? 1 : 0.45;
      text(c, String(f.number), 2050, y + 26, mono, 40, SOFT);
      text(c, f.name, 2110, y + 30, sans(500), 36, SOFT);
      c.restore();
    });
    const from = rowTop(s.current);
    const to = s.target !== null ? rowTop(s.target) : from;
    const carY = moving && s.phase === "riding" ? from + (to - from) * s.ride : from;
    c.save();
    c.shadowColor = `rgba(${ACCENT_RGB},0.9)`;
    c.shadowBlur = 24;
    c.lineWidth = 5;
    c.strokeStyle = ACCENT;
    roundRect(c, { x: 2020, y: carY, w: 470, h: 92 }, 16);
    c.stroke();
    c.fillStyle = ACCENT;
    c.fillRect(2430, carY + 26, 40, 40);
    c.restore();

    // The door buttons.
    for (const [key, label] of [["open", "OPEN"], ["close", "CLOSE"]] as const) {
      const r = LIFT_SCREEN_BUTTONS[key];
      roundRect(c, r, 22);
      c.fillStyle = "rgba(165,185,200,0.1)";
      c.fill();
      c.lineWidth = 3;
      c.strokeStyle = "rgba(125,190,225,0.45)";
      c.stroke();
      // ◀▶ opens, ▶◀ closes.
      const cx = r.x + 95;
      const cy = r.y + r.h / 2;
      c.fillStyle = INK;
      c.beginPath();
      const tri = (tipX: number, baseX: number) => {
        c.moveTo(tipX, cy);
        c.lineTo(baseX, cy - 30);
        c.lineTo(baseX, cy + 30);
        c.closePath();
      };
      if (key === "open") {
        tri(cx - 52, cx - 8);
        tri(cx + 52, cx + 8);
      } else {
        tri(cx - 8, cx - 52);
        tri(cx + 8, cx + 52);
      }
      c.fill();
      text(c, label, r.x + 190, r.y + r.h / 2 - 28, sans(600), 56, INK, { tracking: 0.08 });
    }

    // Footer: the lift's status line.
    const doorWord = s.doors === "open" ? "OPEN" : s.doors === "moving" ? "MOVING" : "CLOSED";
    text(c, "SYS OK", 70, 1352, mono, 28, ACCENT, { tracking: 0.12 });
    text(c, `DOORS ${doorWord}   ·   FLOOR ${s.current} OF ${s.floors.length}`, 250, 1352, mono, 28, MUTED, { tracking: 0.12 });
  }
}
