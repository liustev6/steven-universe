import { sphereConfig } from "./sphere-config";

const { intro, about } = sphereConfig;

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

/**
 * Home ↔ About: how far into it the scene is (`t`, seconds of the transition's timeline, 0 = Home,
 * aboutSeconds = About), and where it's heading (`target`). Scrolling through the transition's
 * zone sets the target from the scroll position and `t` eases after it (smoothing a mouse wheel's
 * steps); a jump (a tab, a key) sets `auto`, and `t` plays toward the target at normal speed.
 * Moved on every frame by stepAbout.
 */
export type About = { t: number; target: number; auto: boolean };
export const atHome = (): About => ({ t: 0, target: 0, auto: false });
/** Seconds from the scroll until the About text is fully in. */
export const aboutSeconds = about.textIn + about.textFade;
/** How quickly `t` catches up with the scroll (per second): fast enough to feel attached, slow enough to smooth a wheel's steps. */
const FOLLOW = 10;

/** Move the transition on by `dt` seconds (with reduced motion, straight to where it's heading). */
export function stepAbout(state: About, dt: number, still: boolean) {
  if (still) state.t = state.target;
  else if (state.auto) state.t += Math.sign(state.target - state.t) * Math.min(Math.abs(state.target - state.t), dt);
  else state.t += (state.target - state.t) * (1 - Math.exp(-FOLLOW * dt));
}

/** How far the scene has cleared for About, 0 → 1: the floor, its light, the fog and the notes fade out. */
export function clearAmount(state: About) {
  const t = Math.min(1, state.t / about.clear);
  return t * t * (3 - 2 * t);
}

/** How far the About text has faded in, 0 → 1 (the dots fade out as it does). */
export function aboutTextAmount(state: About) {
  return Math.min(1, Math.max(0, (state.t - about.textIn) / about.textFade));
}

/** How far the title is into becoming the sphere, 0 → 1 (the fog fades in with it). */
export const morphProgress = (state: Intro, still: boolean) => Math.min(1, introTime(state, still) / introSeconds);
