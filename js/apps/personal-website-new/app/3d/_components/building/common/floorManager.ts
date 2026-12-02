import type { FloorId } from "../floor/floors";

/**
 * Which floor the building shows, and how it changes floor: the agreed architecture (one lift
 * car that never moves; the world outside is swapped while the doors are closed).
 *
 *   idle ─(another floor)→ closing → riding → idle (doors open)     you're in the lift
 *   idle ─(another floor)→ fading out → faded out → idle (fade in)   you're in a room (back/forward)
 *
 * During a ride the floor is swapped as soon as the doors are shut, so the new floor loads (and
 * its shaders compile) behind them; the doors open once it has loaded and the ride has lasted at
 * least `minRide`. Asking for another floor mid-way just changes the destination.
 *
 * Plain TypeScript, no three.js or React: `request` and `tick` return the effects for the caller
 * to carry out (move the doors, the player, the fade), so every transition can be unit-tested.
 */

export type FloorRequestSource = "lift" | "url";

export type FloorEffect =
  | { type: "closeDoor" }
  | { type: "openDoor" }
  /** Shut the doors at once, without the animation (the screen is black). */
  | { type: "snapDoorClosed" }
  | { type: "fadeOut" }
  | { type: "fadeIn" }
  /** Put the player at this floor's spawn point (the screen is black). */
  | { type: "teleport"; floor: FloorId };

export type FloorPhase = "idle" | "closing" | "riding" | "fadingOut" | "fadedOut";

export type FloorTiming = {
  /** Seconds a ride lasts at least, from the doors shutting to them opening. */
  minRide: number;
  /** Seconds the fade to black takes. */
  fade: number;
};

export type FloorTick = {
  /** Seconds, from any steady clock. */
  now: number;
  doorClosed: boolean;
  /** The floor's assets have loaded (it's mounted and shown). */
  loaded: (floor: FloorId) => boolean;
};

export class FloorManager {
  /** The floor the building shows now. */
  shown: FloorId;
  /** Where it's going (the shown floor, when idle). */
  target: FloorId;
  /** Where the current change of floor started (the shown floor, when idle). */
  from: FloorId;
  phase: FloorPhase = "idle";
  /** When the current timed phase started (riding, fading out). */
  private since = 0;

  constructor(
    initial: FloorId,
    private readonly timing: FloorTiming,
  ) {
    this.shown = initial;
    this.target = initial;
    this.from = initial;
  }

  /** 0–1 through the ride's minimum length (1 once it's over, or when not riding). */
  rideFraction(now: number) {
    return this.phase === "riding" ? Math.min(1, (now - this.since) / this.timing.minRide) : this.phase === "closing" ? 0 : 1;
  }

  /** The lift is changing floor: its doors and the door automation leave it alone. */
  get busy() {
    return this.phase !== "idle";
  }

  /** Riding between floors: the moment to shake the car a little. */
  get riding() {
    return this.phase === "riding";
  }

  /**
   * Go to `target`: from a lift button, or because the address changed (back/forward, a link).
   * `playerInCar` decides how, for an address change: ride if you're in the lift, fade if not.
   */
  request(target: FloorId, source: FloorRequestSource, playerInCar: boolean, now: number): FloorEffect[] {
    if (this.phase !== "idle") {
      // Already on the way somewhere: just change where to. Behind shut doors, swap now.
      this.target = target;
      if (this.phase === "riding") this.shown = target;
      return [];
    }
    if (target === this.shown) return source === "lift" ? [{ type: "openDoor" }] : [];
    this.from = this.shown;
    this.target = target;
    if (source === "lift" || playerInCar) {
      this.phase = "closing";
      return [{ type: "closeDoor" }];
    }
    this.phase = "fadingOut";
    this.since = now;
    return [{ type: "fadeOut" }];
  }

  /** Advance: call every frame. */
  tick({ now, doorClosed, loaded }: FloorTick): FloorEffect[] {
    switch (this.phase) {
      case "closing":
        if (!doorClosed) return [];
        this.shown = this.target; // behind shut doors: the new floor starts loading now
        this.phase = "riding";
        this.since = now;
        return [];
      case "riding":
        this.shown = this.target;
        if (!loaded(this.shown) || now - this.since < this.timing.minRide) return [];
        this.phase = "idle";
        this.from = this.shown;
        return [{ type: "openDoor" }];
      case "fadingOut":
        if (now - this.since < this.timing.fade) return [];
        this.shown = this.target;
        this.phase = "fadedOut";
        return [{ type: "snapDoorClosed" }, { type: "teleport", floor: this.shown }];
      case "fadedOut":
        if (this.shown !== this.target) {
          this.shown = this.target;
          return [{ type: "teleport", floor: this.shown }];
        }
        if (!loaded(this.shown)) return [];
        this.phase = "idle";
        this.from = this.shown;
        return [{ type: "fadeIn" }];
      default:
        return [];
    }
  }
}
