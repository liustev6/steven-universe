import { sphereConfig } from "./sphere-config";

const { intro } = sphereConfig;

/** When Continue was pressed (performance.now(), ms), or null before. */
export type Intro = { enteredAt: number | null };

/** Seconds from Continue until the last dot has landed on the sphere. */
export const introSeconds = intro.hold + intro.spread + intro.flight;

/** Seconds since Continue: 0 before it; with reduced motion, straight to the end. */
export function introTime(state: Intro, still: boolean) {
  if (state.enteredAt === null) return 0;
  if (still) return introSeconds;
  return (performance.now() - state.enteredAt) / 1000;
}

/** How far the camera's walk in has got, 0 (landing page) → 1, eased in and out. */
export function walkProgress(state: Intro, still: boolean) {
  const { start, seconds } = sphereConfig.camera.lift;
  const p = Math.min(1, Math.max(0, (introTime(state, still) - start) / seconds));
  return p * p * (3 - 2 * p);
}

/** The reading light and the floor notes: they come up over the last half of the walk in, 0 → 1. */
export function readingAmount(state: Intro, still: boolean) {
  const t = Math.min(1, Math.max(0, walkProgress(state, still) * 2 - 1));
  return t * t * (3 - 2 * t);
}

/** How far the title is into becoming the sphere, 0 → 1 (the fog fades in with it). */
export const morphProgress = (state: Intro, still: boolean) => Math.min(1, introTime(state, still) / introSeconds);
