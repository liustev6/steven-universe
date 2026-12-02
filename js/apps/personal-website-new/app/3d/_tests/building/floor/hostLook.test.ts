import { describe, expect, it } from "vitest";
import { Object3D, Vector3 } from "three";
import { bodyShouldTurn, headAim, HostLook, wrapAngle } from "@/app/3d/_components/building/floor/hostLook";
import { buildingConfig } from "@/app/3d/_components/building/common/buildingConfig";

const cfg = {
  ...buildingConfig.host.look,
  body: "Body",
  bones: { chest: "Chest", neck: "Neck", head: "Head" },
};
const deg = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

/** A stand-in skeleton facing +Z: body at the origin, head 1.7 m up. */
function makeHost() {
  const body = new Object3D();
  body.name = "Body";
  const bones = ["Chest", "Neck", "Head"].map((name, i) => {
    const bone = new Object3D();
    bone.name = name;
    bone.position.y = [1.3, 0.25, 0.15][i];
    return bone;
  });
  body.add(bones[0]);
  bones[0].add(bones[1]);
  bones[1].add(bones[2]);
  return { body, bones, head: bones[2] };
}

/** Runs the controller for `seconds`, resetting the bones each frame like the idle animation does. */
function run(host: ReturnType<typeof makeHost>, look: HostLook, target: Vector3, seconds: number) {
  for (let frame = 0; frame < Math.round(seconds * 60); frame++) {
    for (const bone of host.bones) bone.quaternion.identity();
    look.update(1 / 60, target);
  }
}

const heading = (o: Object3D) => {
  const d = o.getWorldDirection(new Vector3());
  return Math.atan2(d.x, d.z);
};
const elevation = (o: Object3D) => Math.asin(o.getWorldDirection(new Vector3()).y);
/** A point at eye height, `distance` away at `angle` round from straight ahead (+X is positive). */
const at = (angle: number, distance = 3, y = 1.6) =>
  new Vector3(Math.sin(angle) * distance, y, Math.cos(angle) * distance);

describe("HostLook", () => {
  it("turns only the head for someone slightly to one side", () => {
    const host = makeHost();
    const look = new HostLook(host.body, cfg);
    run(host, look, at(deg(30)), 3);
    expect(toDeg(heading(host.head))).toBeCloseTo(30, 0);
    expect(toDeg(heading(host.body))).toBeCloseTo(0, 5); // the body stays put
  });

  it("looks up or down at the target's eyes", () => {
    const host = makeHost();
    const look = new HostLook(host.body, cfg);
    run(host, look, new Vector3(0, 1.7 + 1, 3), 3); // 1 m above the head, 3 m away: ~18° up
    expect(toDeg(elevation(host.head))).toBeCloseTo(toDeg(Math.atan2(1, 3)), 0);
  });

  it("turns the body for someone too far round, then the head finishes the job", () => {
    const host = makeHost();
    const look = new HostLook(host.body, cfg);
    run(host, look, at(deg(-120)), 6);
    const bodyOff = toDeg(wrapAngle(heading(host.body) - deg(-120)));
    expect(Math.abs(bodyOff)).toBeLessThanOrEqual(toDeg(cfg.bodySettlesWithin) + 0.5);
    expect(toDeg(heading(host.head))).toBeCloseTo(-120, 0);
  });

  it("never turns its body faster than a person would", () => {
    const host = makeHost();
    const look = new HostLook(host.body, cfg);
    run(host, look, at(deg(170)), 0.5);
    expect(Math.abs(heading(host.body))).toBeLessThanOrEqual(cfg.bodyMaxSpeed * 0.5 + 1e-6);
  });

  it("looks ahead again once the target is out of range", () => {
    const host = makeHost();
    const look = new HostLook(host.body, cfg);
    run(host, look, at(deg(40)), 3);
    run(host, look, at(deg(40), cfg.range + 1), 3);
    expect(toDeg(heading(host.head))).toBeCloseTo(0, 0);
  });
});

describe("bodyShouldTurn", () => {
  it("starts past turnBodyBeyond and keeps going until within bodySettlesWithin", () => {
    expect(bodyShouldTurn(false, cfg.turnBodyBeyond - 0.01, cfg)).toBe(false);
    expect(bodyShouldTurn(false, -(cfg.turnBodyBeyond + 0.01), cfg)).toBe(true);
    expect(bodyShouldTurn(true, cfg.bodySettlesWithin + 0.01, cfg)).toBe(true); // still turning
    expect(bodyShouldTurn(true, cfg.bodySettlesWithin - 0.01, cfg)).toBe(false);
  });
});

describe("headAim", () => {
  it("keeps the head within what a neck can do", () => {
    expect(headAim(deg(150), deg(80), cfg)).toEqual({ turn: cfg.maxHeadTurn, pitch: cfg.maxLookUp });
    expect(headAim(deg(-150), deg(-80), cfg)).toEqual({ turn: -cfg.maxHeadTurn, pitch: -cfg.maxLookDown });
  });
});
