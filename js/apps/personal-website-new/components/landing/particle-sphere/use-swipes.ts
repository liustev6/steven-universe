import { useEffect, useRef, type RefObject } from "react";
import { sphereConfig } from "./sphere-config";
import { stageCentre } from "./stage";

const { swipe } = sphereConfig;

/**
 * How many recent pointer movements are remembered (movements closer than `MERGE_MS` are merged
 * into one, so this covers ~2.4 s of dragging), and for how long (s) they still pull.
 */
export const SWIPE_SAMPLES = 96;
export const SWIPE_LIFE = 2.6;
const MERGE_MS = 16;
/** Pull grows with speed: ×1 at this many px/s. */
const SPEED_REF = 1000;

/**
 * One pointer movement: where (CSS px from the stage's centre, y up), the push it gives (px:
 * velocity × time × speed / SPEED_REF, so faster swipes push harder), and when (seconds).
 */
export type Swipe = { x: number; y: number; px: number; py: number; t: number };

/**
 * The pointer's recent movements over the page (mouse, pen or touch), newest last, at most
 * `SWIPE_SAMPLES`. Read it each frame; it's kept in a ref, not state, so moving doesn't re-render.
 */
export function useSwipes(enabled: boolean, stage: RefObject<HTMLElement | null>) {
  const swipes = useRef<Swipe[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let last: { x: number; y: number; t: number } | null = null;
    const move = (e: PointerEvent) => {
      if (!stage.current) return;
      const centre = stageCentre(stage.current);
      const x = e.clientX - centre.x;
      const y = centre.y - e.clientY;
      const t = e.timeStamp / 1000;
      if (last && t > last.t) {
        const dt = Math.max(t - last.t, 0.001);
        let vx = (x - last.x) / dt;
        let vy = (y - last.y) / dt;
        const speed = Math.hypot(vx, vy);
        if (speed > swipe.maxSpeed) {
          vx *= swipe.maxSpeed / speed;
          vy *= swipe.maxSpeed / speed;
        }
        const strength = (Math.min(speed, swipe.maxSpeed) / SPEED_REF) * dt;
        const list = swipes.current;
        const newest = list[list.length - 1];
        if (newest && (t - newest.t) * 1000 < MERGE_MS) {
          // Close together: one movement, its push added up, at the latest place.
          newest.x = x;
          newest.y = y;
          newest.px += vx * strength;
          newest.py += vy * strength;
        } else {
          list.push({ x, y, px: vx * strength, py: vy * strength, t });
          if (list.length > SWIPE_SAMPLES) list.shift();
        }
      }
      last = { x, y, t };
    };
    const leave = () => (last = null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerleave", leave);
    window.addEventListener("pointerup", leave);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerleave", leave);
      window.removeEventListener("pointerup", leave);
    };
  }, [enabled, stage]);
  return swipes;
}
