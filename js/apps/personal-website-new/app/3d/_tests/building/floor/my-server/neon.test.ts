import { describe, expect, it } from "vitest";
import { neonHue, neonTurn } from "@/app/3d/_components/building/floor/my-server/neon";
import { FLOORS } from "@/app/3d/_components/building/floor/floors";

describe("floor 3's turning neon", () => {
  it("turns once round the room per lap", () => {
    expect(neonTurn(0, 8)).toBe(0);
    expect(neonTurn(2, 8)).toBeCloseTo(0.25);
    expect(neonTurn(8, 8)).toBe(0);
    expect(neonTurn(10, 8)).toBeCloseTo(0.25);
  });

  it("shows, at each place, the hue that was a turn behind it", () => {
    expect(neonHue(0.5, 0, 8)).toBeCloseTo(0.5);
    expect(neonHue(0.5, 2, 8)).toBeCloseTo(0.25);
    expect(neonHue(0.1, 2, 8)).toBeCloseTo(0.85); // wraps round, 0–1
  });

  it("starts each wall's light at its colour in Blender (the hue of its stretch)", () => {
    const neon = FLOORS["my-server"].neon!;
    const { areaLights } = FLOORS["my-server"].lighting;
    for (const { name, loopU } of neon.lights) {
      const [red, green, blue] = areaLights.find((l) => l.name === name)!.color;
      const max = Math.max(red, green, blue);
      const min = Math.min(red, green, blue);
      const sector = max === red ? (green - blue) / (max - min) : max === green ? 2 + (blue - red) / (max - min) : 4 + (red - green) / (max - min);
      expect(neonHue(loopU, 0, neon.lapSeconds)).toBeCloseTo((((sector / 6) % 1) + 1) % 1, 2);
    }
  });
});
