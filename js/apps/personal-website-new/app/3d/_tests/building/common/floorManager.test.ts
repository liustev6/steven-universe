import { describe, expect, it } from "vitest";
import { FloorManager, type FloorEffect } from "@/app/3d/_components/building/common/floorManager";
import type { FloorId } from "@/app/3d/_components/building/floor/floors";

const timing = { minRide: 2.5, fade: 0.35 };

/** A building to drive: the doors shut when asked (after a moment), floors load when told. */
function building(start: FloorId = "lobby") {
  const m = new FloorManager(start, timing);
  const loaded = new Set<FloorId>([start]);
  let doorClosed = false;
  let now = 0;
  const effects: FloorEffect[] = [];
  const apply = (out: FloorEffect[]) => {
    effects.push(...out);
    for (const e of out) {
      if (e.type === "snapDoorClosed") doorClosed = true;
      if (e.type === "openDoor") doorClosed = false;
    }
  };
  return {
    m,
    effects,
    loaded,
    shutDoors: () => (doorClosed = true),
    request: (floor: FloorId, source: "lift" | "url", inCar = true) => apply(m.request(floor, source, inCar, now)),
    /** Advance the clock and tick. */
    at: (t: number) => {
      now = t;
      apply(m.tick({ now, doorClosed, loaded: (f) => loaded.has(f) }));
    },
  };
}

describe("riding the lift", () => {
  it("closes the doors, swaps the floor behind them, rides, then opens once it's loaded", () => {
    const b = building();
    b.request("about-me", "lift");
    expect(b.effects).toEqual([{ type: "closeDoor" }]);
    expect(b.m.phase).toBe("closing");
    b.at(0.5);
    expect(b.m.shown).toBe("lobby"); // doors still closing: nothing swapped yet

    b.shutDoors();
    b.at(1.0);
    expect(b.m.phase).toBe("riding");
    expect(b.m.shown).toBe("about-me"); // swapped behind the shut doors: it starts loading

    b.loaded.add("about-me");
    b.at(3.0); // loaded, but the ride has lasted 2 s
    expect(b.m.phase).toBe("riding");
    b.at(3.6); // 2.6 s
    expect(b.m.phase).toBe("idle");
    expect(b.effects.at(-1)).toEqual({ type: "openDoor" });
  });

  it("waits behind shut doors for a slow download, however long the ride", () => {
    const b = building();
    b.request("about-me", "lift");
    b.shutDoors();
    b.at(1);
    b.at(10);
    expect(b.m.phase).toBe("riding");
    b.loaded.add("about-me");
    b.at(10.1);
    expect(b.m.phase).toBe("idle");
  });

  it("a new destination mid-ride changes where it's going, without stopping", () => {
    const b = building();
    b.request("about-me", "lift");
    b.shutDoors();
    b.at(1);
    b.request("lobby", "lift"); // changed their mind
    expect(b.m.shown).toBe("lobby");
    expect(b.m.target).toBe("lobby");
    b.at(3.6);
    expect(b.m.phase).toBe("idle");
    expect(b.effects.filter((e) => e.type === "closeDoor")).toHaveLength(1);
  });

  it("the floor you're on opens the doors", () => {
    const b = building();
    b.request("lobby", "lift");
    expect(b.effects).toEqual([{ type: "openDoor" }]);
    expect(b.m.phase).toBe("idle");
  });

  it("is busy while changing floor (the door automation and buttons leave the doors alone)", () => {
    const b = building();
    expect(b.m.busy).toBe(false);
    b.request("about-me", "lift");
    expect(b.m.busy).toBe(true);
  });
});

describe("the address changing (back/forward, a link)", () => {
  it("in the lift: rides there", () => {
    const b = building();
    b.request("about-me", "url", true);
    expect(b.effects).toEqual([{ type: "closeDoor" }]);
  });

  it("in a room: fades to black, moves you to the floor's spawn point, fades back once loaded", () => {
    const b = building();
    b.request("about-me", "url", false);
    expect(b.effects).toEqual([{ type: "fadeOut" }]);
    b.at(0.2);
    expect(b.m.shown).toBe("lobby"); // still fading out
    b.at(0.4);
    expect(b.m.shown).toBe("about-me");
    expect(b.effects.slice(1)).toEqual([{ type: "snapDoorClosed" }, { type: "teleport", floor: "about-me" }]);
    b.at(0.5);
    expect(b.m.phase).toBe("fadedOut"); // not loaded yet: stays black
    b.loaded.add("about-me");
    b.at(0.6);
    expect(b.effects.at(-1)).toEqual({ type: "fadeIn" });
    expect(b.m.phase).toBe("idle");
  });

  it("the address of the floor you're on does nothing", () => {
    const b = building();
    b.request("lobby", "url", false);
    expect(b.effects).toEqual([]);
  });

  it("the address following a lift press (it pushes the new address) changes nothing", () => {
    const b = building();
    b.request("about-me", "lift");
    b.request("about-me", "url", true);
    expect(b.effects).toEqual([{ type: "closeDoor" }]);
  });
});
