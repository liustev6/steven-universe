'use client';

import { useEffect, useRef } from "react";
import { sphereConfig } from "./particle-sphere/sphere-config";

/** The 2.5D site's sections, in scrolling order. */
export const SECTIONS = [
  { id: "home", label: "Home" },
  { id: "about", label: "About" },
  { id: "work", label: "Work" },
  { id: "gallery", label: "Gallery" },
  { id: "misc", label: "Misc" },
] as const;

export type SectionId = (typeof SECTIONS)[number]["id"];

const TAU = Math.PI * 2;
/** The bar is full size from this screen width (CSS px; Tailwind's `lg`), compact below. */
const FULL_SIZE_FROM = 1024;

/**
 * The loop round the current section: a rounded rectangle drawn by hand (its edges a little wavy,
 * leaning slightly, and running on past where it started, drifting outward a touch by then), made
 * of small soft grey dots like the sphere's dimmer ones, which flow round it. When the choice
 * changes it draws itself in round the new one.
 */
const LOOP = {
  dots: 120,
  /** How far round it goes (1 = exactly once), and where it starts (share of the way round, from the top-left corner). */
  turns: 1.1,
  start: 0.04,
  /**
   * How far it reaches past the word's button (CSS px, either side; negative is inside it), on
   * the compact and full-size bar: hugging the word, a few px clear of the letters.
   */
  pad: { phone: [-1, -4], wide: [-3, -5] },
  /** The corners' radius, as a share of the half-height. */
  corner: 0.6,
  /** Its lean (radians), how far its edge wanders in and out (px), and how far its end has drifted out from its start (px). */
  tilt: -0.035,
  wobble: 0.8,
  drift: 3,
  /** Dots flow round it this many times a second; it draws in over this long (ms). */
  flow: 0.05,
  drawMs: 550,
  /** The dots' colour (a cool grey, like the sphere's unlit balls), how bright they get, their glow, and size range (CSS px). */
  colour: "150, 158, 176",
  brightness: 0.75,
  glow: 0.08,
  size: [0.6, 1.4],
};

/** A fixed pseudo-random number in 0..1 for each dot (size, sparkle, how far it strays off the line). */
const hash = (n: number) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * A point on a rounded rectangle (half-sizes hx, hy, corner radius r, centred on 0, 0), `u` 0 → 1
 * once round it clockwise from the top edge's left end, with the outward normal there.
 */
function roundedRect(u: number, hx: number, hy: number, r: number) {
  const sx = 2 * (hx - r);
  const sy = 2 * (hy - r);
  const arc = (Math.PI / 2) * r;
  // The eight pieces in order: top, corner, right, corner, bottom, corner, left, corner.
  const pieces: [number, (f: number) => readonly [number, number, number, number]][] = [
    [sx, (f) => [-hx + r + f * sx, -hy, 0, -1]],
    [arc, (f) => corner(hx - r, -hy + r, -Math.PI / 2 + (f * Math.PI) / 2, r)],
    [sy, (f) => [hx, -hy + r + f * sy, 1, 0]],
    [arc, (f) => corner(hx - r, hy - r, (f * Math.PI) / 2, r)],
    [sx, (f) => [hx - r - f * sx, hy, 0, 1]],
    [arc, (f) => corner(-hx + r, hy - r, Math.PI / 2 + (f * Math.PI) / 2, r)],
    [sy, (f) => [-hx, hy - r - f * sy, -1, 0]],
    [arc, (f) => corner(-hx + r, -hy + r, Math.PI + (f * Math.PI) / 2, r)],
  ];
  let d = (((u % 1) + 1) % 1) * pieces.reduce((sum, [length]) => sum + length, 0);
  for (const [length, at] of pieces) {
    if (d <= length) return at(length > 0 ? d / length : 0);
    d -= length;
  }
  return pieces[0][1](0);
}
const corner = (cx: number, cy: number, a: number, r: number) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.cos(a), Math.sin(a)] as const;

/** A point on the hand-drawn loop, `t` 0 → 1 along it, round a word centred at (cx, cy), reaching hx, hy out from its centre. */
function loopPoint(t: number, cx: number, cy: number, hx: number, hy: number, seed: number) {
  const u = LOOP.start + t * LOOP.turns;
  const [x0, y0, nx, ny] = roundedRect(u, hx, hy, hy * LOOP.corner);
  // In and out along the edge: a slow wander and a quicker shake, plus the drift outward as it goes.
  const out = LOOP.wobble * (Math.sin(u * TAU * 3 + seed) + 0.5 * Math.sin(u * TAU * 7 + seed * 1.7)) + LOOP.drift * (t - 0.5);
  const x = x0 + nx * out;
  const y = y0 + ny * out;
  return [cx + x * Math.cos(LOOP.tilt) - y * Math.sin(LOOP.tilt), cy + x * Math.sin(LOOP.tilt) + y * Math.cos(LOOP.tilt)] as const;
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * The 2.5D site's section index, centred at the top of the page (whatever else sits up there),
 * full size from 1024 px wide and compact below (phones either way up, small tablets):
 * the words in a row in grey (soft white on hover), and the current one in that soft white with a
 * loop of flowing dots round it (see LOOP). The page says which is current (scrolling moves it),
 * and choosing one asks the page to go there.
 */
export default function ScrollIndex({ visible, current, onSelect }: { visible: boolean; current: SectionId; onSelect: (id: SectionId) => void }) {
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const chosen = useRef({ index: 0, at: 0 });

  // A new choice: the loop draws itself in round it.
  useEffect(() => {
    chosen.current = { index: SECTIONS.findIndex((s) => s.id === current), at: performance.now() };
  }, [current]);

  // Draw the loop every frame while the index is showing.
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!visible || !el || !ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const box = el.getBoundingClientRect();
      if (el.width !== Math.round(box.width * dpr) || el.height !== Math.round(box.height * dpr)) {
        el.width = Math.round(box.width * dpr);
        el.height = Math.round(box.height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, box.width, box.height);
      const { index, at } = chosen.current;
      const word = items.current[index]?.getBoundingClientRect();
      if (!word) return;
      const [padX, padY] = window.innerWidth < FULL_SIZE_FROM ? LOOP.pad.phone : LOOP.pad.wide;
      const cx = word.left - box.left + word.width / 2;
      const cy = word.top - box.top + word.height / 2;
      const rx = word.width / 2 + padX;
      const ry = word.height / 2 + padY;
      const drawn = still ? 1 : smooth(0, 1, (now - at) / LOOP.drawMs);
      const flow = still ? 0 : (now / 1000) * LOOP.flow;
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < LOOP.dots; i++) {
        const t = (i / LOOP.dots + flow) % 1;
        if (t > drawn) continue;
        // Fainter at the stroke's two ends, like a pen landing and lifting; each dot sparkles.
        const ends = smooth(0, 0.08, t) * (1 - smooth(0.9, 1, t));
        const sparkle = still ? 0.8 : 0.55 + 0.45 * Math.sin(hash(i) * TAU + now / 300);
        const [x, y] = loopPoint(t, cx, cy, rx, ry, index * 2.3);
        const stray = (hash(i + 0.5) - 0.5) * 2.4; // a little either side of the line: a marker's width
        const size = LOOP.size[0] + hash(i + 0.25) * (LOOP.size[1] - LOOP.size[0]);
        const alpha = ends * sparkle * LOOP.brightness;
        ctx.fillStyle = `rgba(${LOOP.colour}, ${alpha * LOOP.glow})`;
        ctx.beginPath();
        ctx.arc(x, y + stray, size * 2.2, 0, TAU);
        ctx.fill();
        ctx.fillStyle = `rgba(${LOOP.colour}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(x, y + stray, size, 0, TAU);
        ctx.fill();
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [visible]);

  return (
    <nav
      aria-label="Sections"
      aria-hidden={!visible}
      className={`fixed left-1/2 top-4 z-50 -translate-x-1/2 transition-opacity lg:top-6 ${visible ? "opacity-100" : "pointer-events-none opacity-0"}`}
      // In near the end of the landing → sphere transition (sphereConfig.intro); out quickly.
      style={visible ? { transitionDuration: `${sphereConfig.intro.tabsFade}s`, transitionDelay: `${sphereConfig.intro.tabsIn}s` } : { transitionDuration: "0.3s" }}
    >
      <div className="relative">
        <canvas ref={canvas} aria-hidden className="pointer-events-none absolute -inset-4 h-[calc(100%+2rem)] w-[calc(100%+2rem)]" />
        <ul className="relative flex items-center gap-1 font-sans lg:gap-3">
          {SECTIONS.map(({ id, label }, i) => (
            <li key={id}>
              <button
                ref={(el) => {
                  items.current[i] = el;
                }}
                type="button"
                aria-current={current === id ? "true" : undefined}
                tabIndex={visible ? undefined : -1}
                onClick={() => onSelect(id)}
                className={`cursor-pointer rounded-md px-2 py-2 text-[13px] font-semibold tracking-wide transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-white/70 lg:px-3 lg:text-base ${
                  current === id ? "text-white/85" : "text-white/50 hover:text-white/85"
                }`}
              >
                {label}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
