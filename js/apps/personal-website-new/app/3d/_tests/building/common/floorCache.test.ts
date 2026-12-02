import { describe, expect, it } from "vitest";
import { FloorCache } from "@/app/3d/_components/building/common/floorCache";

describe("which floors stay in memory", () => {
  it("keeps the floor you're on and the last one; frees older ones", () => {
    const cache = new FloorCache(2);
    expect(cache.visit("lobby")).toEqual([]);
    expect(cache.visit("about-me")).toEqual([]); // two floors: both kept
    // (A third floor doesn't exist yet: reuse the two to check the order.)
    expect(cache.visit("lobby")).toEqual([]); // back to one you've got
  });

  it("drops the least recently visited once there are too many", () => {
    const cache = new FloorCache(1);
    expect(cache.visit("lobby")).toEqual([]);
    expect(cache.visit("about-me")).toEqual(["lobby"]);
    expect(cache.visit("about-me")).toEqual([]); // the same floor again frees nothing
    expect(cache.visit("lobby")).toEqual(["about-me"]);
  });
});
