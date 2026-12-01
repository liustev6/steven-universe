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

/** How far the title is into becoming the sphere, 0 → 1 (the fog fades in with it). */
export const morphProgress = (state: Intro, still: boolean) => Math.min(1, introTime(state, still) / introSeconds);
