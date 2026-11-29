import { Quaternion, Vector3, type Object3D } from "three";

export type HostLookConfig = {
  body: string;
  bones: { chest: string; neck: string; head: string };
  range: number;
  maxHeadTurn: number;
  maxLookUp: number;
  maxLookDown: number;
  turnShare: { chest: number; neck: number; head: number };
  tiltShare: { chest: number; neck: number; head: number };
  headFollow: number;
  turnBodyBeyond: number;
  bodySettlesWithin: number;
  bodyFollow: number;
  bodyMaxSpeed: number;
};

const UP = new Vector3(0, 1, 0);

/** The same angle in -π..π. */
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Heading of a horizontal direction: 0 along +Z, positive towards +X. */
const headingOf = (x: number, z: number) => Math.atan2(x, z);

/**
 * Whether the body should be turning towards the target, `offset` being how far round the target
 * is from where the body faces. It starts past `turnBodyBeyond` and carries on until within
 * `bodySettlesWithin`, so it doesn't stop and start at the edge.
 */
export function bodyShouldTurn(turning: boolean, offset: number, cfg: HostLookConfig) {
  const away = Math.abs(offset);
  return turning ? away > cfg.bodySettlesWithin : away > cfg.turnBodyBeyond;
}

/** Where the head aims, relative to the body: clamped to what a neck can do. */
export function headAim(offset: number, pitch: number, cfg: HostLookConfig) {
  return {
    turn: Math.max(-cfg.maxHeadTurn, Math.min(cfg.maxHeadTurn, offset)),
    pitch: Math.max(-cfg.maxLookDown, Math.min(cfg.maxLookUp, pitch)),
  };
}

const _parent = new Quaternion();
const _local = new Quaternion();
const _turn = new Quaternion();
const _tilt = new Quaternion();
const _axis = new Vector3();
const _headPos = new Vector3();
const _forward = new Vector3();

/** Rotates a bone about its own pivot by a rotation given in world space. */
function rotateInWorld(bone: Object3D, world: Quaternion) {
  bone.parent!.getWorldQuaternion(_parent);
  // local' = parent⁻¹ · world · parent · local
  _local.copy(_parent).invert().multiply(world).multiply(_parent);
  bone.quaternion.premultiply(_local);
  bone.updateMatrixWorld(true);
}

/**
 * Makes the host look at a point (the player's eyes): the chest, neck and head share the turn,
 * and the whole body turns in place once the point is too far round for the head alone.
 *
 * It adds to whatever pose the animation set this frame, so call `update` right after the
 * mixer's: the idle's breathing carries on underneath.
 */
export class HostLook {
  private readonly chest: Object3D;
  private readonly neck: Object3D;
  private readonly head: Object3D;
  /** The body's rotation as exported; turning is added on top. */
  private readonly restBody: Quaternion;
  private bodyTurn = 0;
  private turning = false;
  private headTurn = 0;
  private headPitch = 0;

  constructor(
    private readonly body: Object3D,
    private readonly cfg: HostLookConfig,
  ) {
    const find = (name: string) => {
      const bone = body.getObjectByName(name);
      if (!bone) throw new Error(`Host bone "${name}" is missing from the GLB`);
      return bone;
    };
    this.chest = find(cfg.bones.chest);
    this.neck = find(cfg.bones.neck);
    this.head = find(cfg.bones.head);
    this.restBody = body.quaternion.clone();
  }

  update(dt: number, target: Vector3) {
    const { cfg } = this;
    const follow = (rate: number) => 1 - Math.exp(-rate * dt);

    // Where the target is, seen from the head (as the animation left it this frame).
    this.body.updateMatrixWorld(true);
    this.head.getWorldPosition(_headPos);
    const dx = target.x - _headPos.x;
    const dz = target.z - _headPos.z;
    const flat = Math.hypot(dx, dz);
    const inRange = flat <= cfg.range;
    _forward.set(0, 0, 1).applyQuaternion(this.body.getWorldQuaternion(_parent));
    const facing = headingOf(_forward.x, _forward.z);
    const offset = inRange ? wrapAngle(headingOf(dx, dz) - facing) : 0;

    // Body: turn in place towards the target when it's too far round, never faster than a person.
    this.turning = inRange && bodyShouldTurn(this.turning, offset, cfg);
    let turned = 0;
    if (this.turning) {
      const max = cfg.bodyMaxSpeed * dt;
      turned = Math.max(-max, Math.min(max, offset * follow(cfg.bodyFollow)));
      this.bodyTurn += turned;
    }
    this.body.quaternion.setFromAxisAngle(UP, this.bodyTurn).multiply(this.restBody);
    this.body.updateMatrixWorld(true);

    // Head: ease towards the target (or back to straight ahead when out of range).
    const aim = inRange
      ? headAim(offset - turned, Math.atan2(target.y - _headPos.y, flat), cfg)
      : { turn: 0, pitch: 0 };
    this.headTurn += (aim.turn - this.headTurn) * follow(cfg.headFollow);
    this.headPitch += (aim.pitch - this.headPitch) * follow(cfg.headFollow);

    // Share it out down the spine. Each bone turns about the world's up axis, and tilts about the
    // axis across the direction the head ends up facing (a positive tilt looks up).
    const lookHeading = facing + turned + this.headTurn;
    _axis.set(Math.sin(lookHeading), 0, Math.cos(lookHeading)).cross(UP).normalize();
    for (const part of ["chest", "neck", "head"] as const) {
      _turn.setFromAxisAngle(UP, this.headTurn * cfg.turnShare[part]);
      _tilt.setFromAxisAngle(_axis, this.headPitch * cfg.tiltShare[part]);
      rotateInWorld(this[part], _turn.premultiply(_tilt));
    }
  }
}
