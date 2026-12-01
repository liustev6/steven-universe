import { Gochi_Hand } from "next/font/google";
import { distanceField } from "./distance-field";
import type { Note, Point } from "./layout";

/** The hand-lettered marker voice of the floor notes. */
export const notesFont = Gochi_Hand({ subsets: ["latin"], weight: "400" });

/**
 * The patch of floor the notes are painted on (m: x left → right, z far → near), and how finely.
 * 512 px per metre is about one texel per screen pixel in the final view; the distance field keeps
 * edges sharp well past that, for a camera that later comes closer (scrolling).
 */
export const AREA = { x: [-2, 2] as const, z: [0, 2] as const };
const PX_PER_M = 512;
/** How far (px) the distance field reaches either side of an edge: enough for the blur of far-off mip levels. */
const SPREAD = 12;
/** A marker's lean. */
const SLANT = -0.12;
/** Bold text (the font has one weight): its letters traced with a stroke this share of the size wide. */
const BOLD = 0.05;

export const WIDTH = (AREA.x[1] - AREA.x[0]) * PX_PER_M;
export const HEIGHT = (AREA.z[1] - AREA.z[0]) * PX_PER_M;

/** Floor metres → canvas px (its top is the far edge, so text reads upright from the camera). */
const px = ([x, z]: Point) => [(x - AREA.x[0]) * PX_PER_M, (z - AREA.z[0]) * PX_PER_M] as const;

export async function loadNotesFont() {
  await document.fonts.load(`64px ${notesFont.style.fontFamily}`);
}

/** Paints the notes as ink on a canvas, then returns them as a distance field (one byte a pixel, WIDTH × HEIGHT). Load the font first. */
export function paintNotes(notes: readonly Note[]): Uint8Array {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = ctx.strokeStyle = "#000";
  ctx.lineCap = ctx.lineJoin = "round";

  for (const note of notes) {
    ctx.save();
    if (note.kind === "text") {
      const [x, y] = px(note.at);
      ctx.font = `${note.size * PX_PER_M}px ${notesFont.style.fontFamily}`;
      ctx.textAlign = note.align;
      ctx.translate(x, y);
      ctx.rotate(((note.rotate ?? 0) * Math.PI) / 180);
      ctx.transform(1, 0, SLANT, 1, 0, 0);
      ctx.fillText(note.text, 0, 0);
      if (note.bold) {
        ctx.lineWidth = note.size * PX_PER_M * BOLD;
        ctx.strokeText(note.text, 0, 0);
      }
    } else if (note.kind === "icon") {
      const [x, y] = px(note.at);
      const size = note.size * PX_PER_M;
      ctx.translate(x - size / 2, y - size / 2);
      ctx.scale(size / 256, size / 256);
      ctx.fill(new Path2D(note.path));
    } else {
      const [from, via, to] = [px(note.from), px(note.via), px(note.to)];
      ctx.lineWidth = note.width * PX_PER_M;
      ctx.beginPath();
      ctx.moveTo(...from);
      ctx.quadraticCurveTo(...via, ...to);
      // The head: two short strokes back from the tip, either side of the line's last direction.
      const angle = Math.atan2(to[1] - via[1], to[0] - via[0]);
      const head = ctx.lineWidth * 4.5;
      for (const side of [-1, 1]) {
        ctx.moveTo(...to);
        ctx.lineTo(to[0] - head * Math.cos(angle + side * 0.5), to[1] - head * Math.sin(angle + side * 0.5));
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  return distanceField(ctx.getImageData(0, 0, WIDTH, HEIGHT).data, WIDTH, HEIGHT, SPREAD);
}
