/**
 * Floor 3's neon: a tube right round the top of its walls, glowing with a rainbow along its length
 * (an emission texture across its U, which runs once round the loop). The rainbow turns round the
 * room, a lap every `lapSeconds`, and each wall's area light takes the colour of its stretch.
 *
 * In Blender the texture slides the same way (a driver on the frame), so Play shows it turning.
 */
export type NeonLoopConfig = {
  /** The tube's material (its emissive map is the rainbow). */
  material: string;
  /** Seconds for the colours to go once round the room. */
  lapSeconds: number;
  /** The area lights under the tube (floors.ts lighting), and where their stretch sits round the loop (0–1). */
  lights: { name: string; loopU: number }[];
};

/** How far round the loop the colours have turned after `seconds` (0–1). */
export const neonTurn = (seconds: number, lapSeconds: number) => (((seconds / lapSeconds) % 1) + 1) % 1;

/**
 * The hue (0–1) showing at `loopU` round the loop after `seconds`: the rainbow's hue is its U, and
 * sliding the texture by -turn shows what was `turn` behind.
 */
export const neonHue = (loopU: number, seconds: number, lapSeconds: number) => (((loopU - neonTurn(seconds, lapSeconds)) % 1) + 1) % 1;
