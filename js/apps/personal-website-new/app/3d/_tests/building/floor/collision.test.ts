import { describe, expect, it } from "vitest";
import { arc, moveCircle, polyline, v2, type Collider } from "@/app/3d/_components/building/common/collision";
import { collidersFor, FLOORS } from "@/app/3d/_components/building/floor/floors";
import { doorPanelColliders, buildingConfig } from "@/app/3d/_components/building/common/buildingConfig";

const lobby = collidersFor(FLOORS.lobby);
const aboutMe = collidersFor(FLOORS["about-me"]);
const myServer = collidersFor(FLOORS["my-server"]);
const gallery = collidersFor(FLOORS.gallery);
const projects = collidersFor(FLOORS["my-projects"]);

const r = buildingConfig.player.radius;
const { planeZ: DOOR_Z, roomFaceZ: ROOM_FACE_Z, carFaceZ: CAR_FACE_Z } = buildingConfig.door;

/** Walk at walking speed in 60 fps steps and return where the player ends up. */
function walk(from: [number, number], dir: [number, number], metres: number, colliders: Collider[] = lobby) {
  const p = v2(...from);
  const step = buildingConfig.player.walkSpeed / 60;
  const n = Math.hypot(...dir);
  for (let t = 0; t < metres / step; t++) moveCircle(p, (dir[0] / n) * step, (dir[1] / n) * step, r, colliders);
  return p;
}

const withDoor = (slid: number, room: Collider[] = lobby) => [...room, ...doorPanelColliders(slid)];

describe("collision shapes", () => {
  it("stops at a wall segment, one radius away", () => {
    const wall = polyline([v2(-5, 2), v2(5, 2)]);
    expect(walk([0, 0], [0, 1], 5, wall).z).toBeCloseTo(2 - r, 3);
  });

  it("slides along a wall hit at an angle instead of sticking", () => {
    const wall = polyline([v2(-5, 2), v2(5, 2)]);
    const p = walk([0, 0], [1, 1], 4, wall);
    expect(p.z).toBeCloseTo(2 - r, 3);
    expect(p.x).toBeGreaterThan(2); // kept moving along the wall
  });

  it("keeps out of a circle by both radii", () => {
    const pillar: Collider = { kind: "circle", center: v2(0, 2), radius: 0.3 };
    expect(walk([0, 0], [0, 1], 5, [pillar]).z).toBeCloseTo(2 - 0.3 - r, 3);
  });

  it("goes round a rounded box's corner", () => {
    const box: Collider = { kind: "roundedBox", center: v2(0, 0), half: v2(1, 1), cornerRadius: 0.3 };
    const p = walk([2, 2], [-1, -1], 5, [box]);
    const corner = v2(0.7, 0.7); // centre of the corner's rounding
    expect(Math.hypot(p.x - corner.x, p.z - corner.z)).toBeCloseTo(0.3 + r, 3);
  });

  it("doesn't tunnel through a thin wall on a long frame", () => {
    const wall = polyline([v2(-5, 1), v2(5, 1)]);
    const p = v2(0, 0);
    moveCircle(p, 0, 3, r, wall); // 3 m in a single call
    expect(p.z).toBeCloseTo(1 - r, 3);
  });

  it("arc() samples evenly and includes both ends", () => {
    const pts = arc(v2(0, 0), 2, 0, 90, 30);
    expect(pts).toHaveLength(4);
    expect(pts[0].x).toBeCloseTo(2);
    expect(pts[3].z).toBeCloseTo(2);
  });
});

describe("lobby colliders (the round room)", () => {
  /** The wall's circle: radius 4 around (0, 0.5), under the ring light. */
  const fromCentre = (p: { x: number; z: number }) => Math.hypot(p.x, p.z - 0.5);

  it("stops at the round wall, one radius in, all the way round", () => {
    // Straight out from the centre in every direction that's clear of the desk, pillars and bay.
    for (const deg of [10, 0, -15, -60, -120, -165, 180, 170]) {
      const a = (deg * Math.PI) / 180;
      const p = walk([0, 0.5], [Math.cos(a), Math.sin(a)], 6);
      expect(fromCentre(p), `${deg}°`).toBeCloseTo(4 - r, 2);
    }
  });

  it("stops at the curved screen-end wall beside the desk", () => {
    expect(fromCentre(walk([2.3, 0], [0, -1], 10))).toBeCloseTo(4 - r, 2);
  });

  it("stops at the reception desk's front", () => {
    expect(walk([0, 0.5], [0, -1], 5).z).toBeCloseTo(-0.721 + r, 3); // front face at z = -0.721
  });

  it("keeps clear of a pillar", () => {
    const pillar = v2(3.324, 2.699);
    const p = walk([2.6, 1.8], [pillar.x - 2.6, pillar.z - 1.8], 5);
    expect(Math.hypot(p.x - pillar.x, p.z - pillar.z)).toBeCloseTo(0.206 + r, 3);
  });

  it("can't reach the host behind the desk", () => {
    const p = walk([2.6, -1.9], [-1, 0], 6); // along behind the desk, towards the host
    expect(Math.hypot(p.x - 0, p.z + 1.92)).toBeGreaterThanOrEqual(0.3 + r - 1e-3);
  });

  it("spawns standing clear of everything", () => {
    const { spawn } = FLOORS.lobby;
    const p = v2(spawn.x, spawn.z);
    moveCircle(p, 0, 0, r, lobby); // resolve in place: nothing should push it
    expect(p).toEqual(spawn);
  });

  it("stops at the wall beside the lift door", () => {
    expect(walk([-1.4, 2], [0, 1], 10, withDoor(1.03)).z).toBeCloseTo(ROOM_FACE_Z - r, 3);
  });

  it("the closed door blocks the doorway", () => {
    expect(walk([0, 2], [0, 1], 10, withDoor(0)).z).toBeCloseTo(DOOR_Z - r, 3);
  });

  it("a door open less than the player's width still blocks", () => {
    expect(walk([0, 2], [0, 1], 10, withDoor(0.2)).z).toBeLessThan(DOOR_Z);
  });

  it("the open door lets the player into the car, up to its back wall", () => {
    expect(walk([0, 2], [0, 1], 10, withDoor(1.03)).z).toBeCloseTo(8.097 - r, 3);
  });

  it("the car's side walls hold the player in", () => {
    expect(walk([0, (CAR_FACE_Z + 8.097) / 2], [1, 0], 5, withDoor(1.03)).x).toBeCloseTo(1.75 - r, 3);
  });

  it("no panel colliders once the door is fully open", () => {
    expect(doorPanelColliders(buildingConfig.door.slideDistance)).toHaveLength(0);
  });
});

describe("about-me colliders (the 4.5 × 6 m home theatre)", () => {
  it("stops at its walls", () => {
    expect(walk([0, -0.8], [0, -1], 10, aboutMe).z).toBeCloseTo(-1.9 + r, 3); // the screen wall
    expect(walk([1.6, -1], [1, 0], 10, aboutMe).x).toBeCloseTo(2.25 - r, 3);
    expect(walk([-1.6, -1], [-1, 0], 10, aboutMe).x).toBeCloseTo(-2.25 + r, 3);
    expect(walk([2.0, 3], [0, 1], 10, aboutMe).z).toBeCloseTo(4.097 - r, 3); // the lift wall, beside the door
  });

  it("stops at the sofa's back and front, and the tea table", () => {
    expect(walk([0, 3.2], [0, -1], 5, aboutMe).z).toBeCloseTo(2.475 + r, 2); // from the lift: the sofa's back
    expect(walk([0, -1.0], [0, 1], 5, aboutMe).z).toBeCloseTo(0.25 - r, 2); // from the screen: the table
  });

  it("you can walk round the sofa and the table to the screen", () => {
    const p = walk([1.65, 2.0], [0, -1], 3, aboutMe); // down the right-hand side
    expect(p.z).toBeLessThan(-0.5);
  });

  it("the open door lets the player into the lift from here too", () => {
    expect(walk([0, 3.0], [0, 1], 10, withDoor(1.03, aboutMe)).z).toBeCloseTo(8.097 - r, 3);
  });

  it("spawns standing clear", () => {
    const { spawn } = FLOORS["about-me"];
    const p = v2(spawn.x, spawn.z);
    moveCircle(p, 0, 0, r, aboutMe);
    expect(p).toEqual(spawn);
  });

  it("its spawn is clear of the lift door's opening zone", () => {
    const { spawn } = FLOORS["about-me"];
    const { openingHalfWidth, roomFaceZ, openWithinLobbySide } = buildingConfig.door;
    const near = Math.abs(spawn.x) <= openingHalfWidth + r && spawn.z >= roomFaceZ - openWithinLobbySide;
    expect(near).toBe(false);
  });
});

describe("gallery colliders (the half-round room, radius 6 m)", () => {
  it("stops at the curved wall, one radius in, wherever you walk", () => {
    const far = walk([0, 1], [0, -1], 10, gallery); // straight at its far point
    // The wall is straight 5° pieces, just inside the circle where two meet: within a centimetre.
    expect(Math.abs(far.z - (4.1 - 6 + r))).toBeLessThan(0.01);
    const side = walk([-1, 2], [-1, -1], 10, gallery); // off at an angle, sliding round
    expect(Math.hypot(side.x, side.z - 4.1)).toBeLessThanOrEqual(6 - r + 0.01);
  });

  it("stops at the door wall beside the doorway", () => {
    expect(walk([-4, 3], [0, 1], 10, gallery).z).toBeCloseTo(4.097 - r, 2);
  });

  it("walks round the photographer, not through", () => {
    const { center, radius } = FLOORS.gallery.colliders.at(-1) as { center: { x: number; z: number }; radius: number };
    const p = walk([center.x, center.z - 2], [0, 1], 3, gallery);
    expect(Math.hypot(p.x - center.x, p.z - center.z)).toBeGreaterThanOrEqual(radius + r - 0.01);
  });

  it("spawns standing clear, outside the lift door's opening zone", () => {
    const { spawn } = FLOORS.gallery;
    const p = v2(spawn.x, spawn.z);
    moveCircle(p, 0, 0, r, gallery);
    expect(p).toEqual(spawn);
    const { openingHalfWidth, roomFaceZ, openWithinLobbySide } = buildingConfig.door;
    expect(Math.abs(spawn.x) <= openingHalfWidth + r && spawn.z >= roomFaceZ - openWithinLobbySide).toBe(false);
  });
});

describe("my-server colliders (the 4.5 × 5 m server room)", () => {
  it("stops at the far wall in the open middle, one radius in", () => {
    expect(walk([-0.3, 1.5], [0, -1], 5, myServer).z).toBeCloseTo(-0.9 + r, 2);
  });

  it("keeps you off the bed on the left", () => {
    // Walking left across the room at the bed's middle stops at its room-side edge.
    expect(walk([0, 0.25], [-1, 0], 4, myServer).x).toBeCloseTo(-0.6 + r, 2);
  });

  it("keeps you out from behind the desk", () => {
    // Along the right wall toward the far wall: stopped at the end of the desk's right-wall arm.
    expect(walk([1.9, 2.0], [0, -1], 4, myServer).z).toBeCloseTo(0.7 + r, 2);
    // Toward the far wall in front of its far-wall arm (left of the chair): stopped at its front edge.
    expect(walk([0.4, 1.0], [0, -1], 4, myServer).z).toBeGreaterThanOrEqual(-0.29 + r - 0.01);
  });

  it("walks round the desk's chair, not through", () => {
    const { center, radius } = FLOORS["my-server"].colliders.at(-1) as { center: { x: number; z: number }; radius: number };
    const p = walk([center.x, center.z + 1.5], [0, -1], 3, myServer);
    expect(Math.hypot(p.x - center.x, p.z - center.z)).toBeGreaterThanOrEqual(radius + r - 0.01);
  });

  it("spawns standing clear, outside the lift door's opening zone", () => {
    const { spawn } = FLOORS["my-server"];
    const p = v2(spawn.x, spawn.z);
    moveCircle(p, 0, 0, r, myServer);
    expect(p).toEqual(spawn);
    const { openingHalfWidth, roomFaceZ, openWithinLobbySide } = buildingConfig.door;
    expect(Math.abs(spawn.x) <= openingHalfWidth + r && spawn.z >= roomFaceZ - openWithinLobbySide).toBe(false);
  });
});

describe("my-projects colliders (the 2.8 × 11.6 m corridor)", () => {
  it("stops at its side walls, doors included, and at the far end", () => {
    expect(walk([0, -2], [1, 0], 5, projects).x).toBeCloseTo(1.4 - r, 3); // past door 002's side
    expect(walk([0, 2], [-1, 0], 5, projects).x).toBeCloseTo(-1.4 + r, 3); // straight at door 001
    expect(walk([0, 0], [0, -1], 12, projects).z).toBeCloseTo(-7.5 + r, 3); // the "My Projects" wall
  });

  it("the open door lets the player into the lift from the corridor", () => {
    expect(walk([0, 3.0], [0, 1], 10, withDoor(1.03, projects)).z).toBeCloseTo(8.097 - r, 3);
  });

  it("spawns standing clear, outside the lift door's opening zone", () => {
    const { spawn } = FLOORS["my-projects"];
    const p = v2(spawn.x, spawn.z);
    moveCircle(p, 0, 0, r, projects);
    expect(p).toEqual(spawn);
    const { openingHalfWidth, roomFaceZ, openWithinLobbySide } = buildingConfig.door;
    expect(Math.abs(spawn.x) <= openingHalfWidth + r && spawn.z >= roomFaceZ - openWithinLobbySide).toBe(false);
  });
});
