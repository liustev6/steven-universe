import { arc, polyline, v2, type Collider, type Vec2 } from "../common/collision";
import { BAY_FACE_Z, liftColliders, buildingConfig, OPENING_HALF_W, type AreaLightConfig, type Interactable } from "../common/buildingConfig";
import type { BeamConfig } from "./about-me/ProjectorBeam";
import type { HostLookConfig } from "./hostLook";

/**
 * The building's floors. Each is its own page (route) for now: the lift's floor buttons go to
 * that page, where you arrive in the lift. Every floor's doorway is where the lobby's is, so the
 * one lift (shell.glb) serves them all.
 *
 * In website.blend each floor is a scene, built side by side: floor 2 is 20 m along +X from the
 * lobby (its "F2 Lift (Shell instance)" is the lift moved by the same 20 m). `offset` moves each
 * floor's GLB back so its doorway meets the lift.
 */

export type FloorId = "lobby" | "about-me" | "gallery";

export type FloorLighting = {
  /** Light the room with the GLB's spots (each one costs per-pixel work on every surface). */
  glbLights: boolean;
  /**
   * Stands in for the light Blender bounces around the room (no baking yet): surfaces facing
   * down get `fromBelow`, the light bounced off the floor; up, `fromAbove`; walls, a mix.
   */
  bounceFill: { fromAbove: number; fromBelow: number; color: string };
  /** A neutral studio environment, mainly for reflections on satin surfaces. */
  environmentIntensity: number;
  /** The floor's area lights from Blender, rebuilt as RectAreaLights (glTF has none). */
  areaLights: AreaLightConfig[];
};

/** Where the host (host.glb) is on a floor, and what it's doing. */
export type HostPlacement = {
  /** The clip it plays (an NLA track on "Host v5 rig" in Blender): "Idle", "Sit". */
  clip: string;
  /**
   * Where its rig goes, in the GLB's coordinates (glTF, Y up: x = blenderX, y = blenderZ,
   * z = -blenderY), and which way it faces (degrees about Y, as Blender's Z rotation): as its copy
   * stands in that floor's Blender scene. Unset: where Blender placed it (the lobby).
   */
  rig?: { position: [number, number, number]; yawDegrees: number };
  /** Turns its head (and body) to look at you. */
  look: boolean;
  /** How it looks at you, if not the default (e.g. turning with the chest, to keep a camera on you). */
  lookTuning?: Partial<HostLookConfig>;
  /** Props in host.glb to show on this floor (e.g. "Host_camera"); the rest stay hidden. */
  props?: string[];
};

export type FloorConfig = {
  id: FloorId;
  /** Its button in the lift (Floor_N in shell.glb). */
  number: number;
  name: string;
  route: string;
  asset: string;
  /** Moves the floor's GLB from Blender's coordinates into place (see above). */
  offset: [number, number, number];
  /** Where you start when you open the page directly; yaw 0 faces -Z (into the room). */
  spawn: Vec2;
  spawnYaw: number;
  /** The room's walls and furniture (the lift's are added: liftColliders). */
  colliders: Collider[];
  /** The landing's clickable objects: the call button by the door. */
  interactables: Record<string, Interactable>;
  lighting: FloorLighting;
  /** Meshes that only work in Blender and are hidden on the web (e.g. a volume for haze). */
  hidden?: string[];
  /**
   * Blender meshes that are invisible to the camera but cast shadows (Object › Visibility), like
   * a gobo shaping a light. On the web they're drawn into the shadow maps only.
   */
  shadowOnly?: string[];
  /** GLB lights that cast shadows (a floor with any turns shadows on; each one costs a shadow map). */
  shadowLights?: string[];
  /** A projector's beam in haze, faked for the web (Blender draws it with a volume). */
  beam?: BeamConfig;
  /** The host on this floor (it's collided with through the floor's colliders). */
  host?: HostPlacement;
  /** The lobby's live welcome board. */
  welcomeBoard?: boolean;
};

/** The wall the lift door sits in, from a corner of the room to the doorway's jamb. */
const bay = (x: number) => v2(x, BAY_FACE_Z);

// --- Floor 1, the lobby: round, radius 4 m around the ring light (Blender -7.3, 7.5) -----------
const LOBBY_R = 4.0;
const LOBBY_CENTRE = v2(0, 0.5);
/** Angle on the wall's circle where it meets the flat door bay. */
const LOBBY_BAY_ANGLE = (Math.asin((BAY_FACE_Z - LOBBY_CENTRE.z) / LOBBY_R) * 180) / Math.PI;

const lobby: FloorConfig = {
  id: "lobby",
  number: 1,
  name: "Lobby",
  route: "/3d/home",
  asset: "/3d/lobby/floor_1.glb",
  offset: buildingConfig.worldOffset,
  spawn: v2(0, 1.85), // 2.57 m from the desk, short of where the lift door opens (z 2.35)
  spawnYaw: 0,
  colliders: [
    // From the right jamb, along the bay, all the way round the wall (through the screen end, at
    // -90°) to the bay's other side and the left jamb.
    ...polyline([bay(OPENING_HALF_W), ...arc(LOBBY_CENTRE, LOBBY_R, LOBBY_BAY_ANGLE, -180 - LOBBY_BAY_ANGLE), bay(-OPENING_HALF_W)]),
    // The four pillars, half sunk into the wall (plinth radius).
    ...[v2(3.186, -1.895), v2(-3.186, -1.895), v2(-3.324, 2.699), v2(3.324, 2.699)].map(
      (center): Collider => ({ kind: "circle", center, radius: 0.206 }),
    ),
    // Reception desk: its top, the widest part (3.75 × 0.70 m, corners rounded 0.33 m).
    { kind: "roundedBox", center: v2(0, -1.07), half: v2(1.875, 0.349), cornerRadius: 0.33 },
    // The host behind it.
    { kind: "circle", center: buildingConfig.host.position, radius: buildingConfig.host.radius },
  ],
  interactables: {
    Door_Button: {
      action: { type: "door", command: "toggle" },
      label: "Call the lift",
      hitArea: ["Door_control_panel"], // the whole plate around the button
    },
  },
  lighting: {
    // The six ceiling downlights stay decorative: their discs glow but light nothing, which saves
    // about a third of the per-pixel lighting cost on phones.
    glbLights: false,
    bounceFill: { fromAbove: 0.05, fromBelow: 0.3, color: "#fff4e8" },
    environmentIntensity: 0.08,
    areaLights: [
      {
        name: "Ring light area", // 2.2 m disk in Blender: an equal-area square
        position: [0, 2.84, LOBBY_CENTRE.z],
        target: [0, 0, LOBBY_CENTRE.z],
        width: 1.95,
        height: 1.95,
        blenderWatts: 448,
        color: [1, 0.98, 0.95],
      },
    ],
  },
  // The receptionist behind the desk, as Blender placed it, looking at you.
  host: { clip: "Idle", look: true },
  welcomeBoard: true,
};

// --- Floor 2, About me: a dark home theatre, 4.5 × 6 m (Blender x 10.45–14.95, y 3.9–9.9) -------
// Its coordinates here: x = blenderX - 12.7, z = 8.0 - blenderY.
const ABOUT_HALF_W = 2.25;
const ABOUT_BACK_Z = -1.9; // the screen wall

const aboutMe: FloorConfig = {
  id: "about-me",
  number: 2,
  name: "About me",
  route: "/3d/about-me",
  asset: "/3d/lobby/floor_2.glb",
  offset: [buildingConfig.worldOffset[0] - 20, buildingConfig.worldOffset[1], buildingConfig.worldOffset[2]],
  // Beside the sofa on the right, turned to the screen. (Everywhere behind the sofa is close
  // enough to the lift to open its door.)
  spawn: v2(1.65, 2.0),
  spawnYaw: Math.atan2(1.65, 2.0 - ABOUT_BACK_Z), // ≈ 23° left: towards the screen's middle
  colliders: [
    // From the right jamb round the room to the left jamb.
    ...polyline([
      bay(OPENING_HALF_W),
      bay(ABOUT_HALF_W),
      v2(ABOUT_HALF_W, ABOUT_BACK_Z),
      v2(-ABOUT_HALF_W, ABOUT_BACK_Z),
      bay(-ABOUT_HALF_W),
      bay(-OPENING_HALF_W),
    ]),
    // The sofa, arms included (2.3 × 0.95 m), facing the screen.
    { kind: "roundedBox", center: v2(0, 2.0), half: v2(1.15, 0.475), cornerRadius: 0.05 },
    // The tea table in front of it (1.75 × 0.8 m).
    { kind: "roundedBox", center: v2(0, 0.65), half: v2(0.875, 0.4), cornerRadius: 0.02 },
  ],
  interactables: {
    F2_Door_Button: {
      action: { type: "door", command: "toggle" },
      label: "Call the lift",
      hitArea: ["F2_Door_control_panel"],
    },
  },
  lighting: {
    // The projector's spot is the room's main light.
    glbLights: true,
    // A dark room (Blender's world is 0.01 grey): almost no fill, so the screen carries it.
    bounceFill: { fromAbove: 0.002, fromBelow: 0.008, color: "#e6ecff" },
    environmentIntensity: 0.004,
    areaLights: [
      {
        name: "F2 Screen bounce", // the projected picture lighting the room back
        position: [0, 1.597, -1.65],
        target: [0, 1.597, 0],
        width: 3.9,
        height: 2.19375,
        blenderWatts: 12,
        color: [0.9, 0.93, 1],
        scale: 0.55, // matched to a Blender render from the spawn point (walls, ceiling, floor)
      },
      {
        name: "F2 About Me | wall spill", // the sign's warm glow on the room
        position: [-2.201, 1.94, 1.609],
        target: [0, 1.94, 1.609],
        width: 2.88,
        height: 0.4,
        blenderWatts: 10,
        color: [1, 0.91, 0.8],
        scale: 0.55,
      },
    ],
  },
  // A Principled Volume (the projector beam's haze) can't go to the web: glTF has no volumes, so it
  // arrives as a solid box filling the room.
  hidden: ["F2_Haze"],
  // The projector's mask: a frame round the lens, seen by shadows only, that cuts the beam down to
  // the screen's rectangle. Without it the spot lights an oval of wall round the screen.
  // Sitting on the sofa's middle seat, watching the screen: "F2 Host rig" in Blender (12.7, 6.08,
  // turned 180°), a linked copy of the host playing its "sit v5" action. The sofa's collider
  // covers it.
  host: { clip: "Sit", rig: { position: [12.7, 0, -6.08], yawDegrees: 180 }, look: false },
  shadowOnly: ["F2_Projector_mask"],
  shadowLights: ["F2_Projector_beam"],
  // The beam the haze shows in Blender, from the lens to the screen.
  beam: {
    lens: "F2_Projector_lens",
    screen: "F2_Projector_screen",
    color: [0.95, 0.97, 1],
    intensity: 0.5,
    falloff: 0.45, // matched to Blender renders: the glow lives within the first metre or so
  },
};

// --- Floor 5, Gallery: a half-round room, radius 6 m round the door wall's middle --------------
// (Blender x 66.7–78.7, y 3.9–9.9; centre 72.7, 3.9). Its coordinates here: x = blenderX - 72.7,
// z = 8.0 - blenderY. 30 framed photos on its walls; the host, as a photographer, by the lift.
const GALLERY_R = 6.0;
const GALLERY_CENTRE = v2(0, 8.0 - 3.9);
/** The photographer's feet ("F5 Host rig" in Blender, 76.286, 6.614). */
const PHOTOGRAPHER = v2(76.286 - 72.7, 8.0 - 6.614);

const gallery: FloorConfig = {
  id: "gallery",
  number: 5,
  name: "Gallery",
  route: "/3d/gallery",
  asset: "/3d/lobby/floor_5.glb",
  // The lift's copy in this scene ("F5 Lift (Shell instance)") is 80 m along +X.
  offset: [buildingConfig.worldOffset[0] - 80, buildingConfig.worldOffset[1], buildingConfig.worldOffset[2]],
  spawn: v2(0, 1.85), // as in the lobby: facing the curved wall, short of where the lift door opens
  spawnYaw: 0,
  colliders: [
    // From the right jamb, along the door wall to its corner, round the curved wall (through its
    // far point, at -90°) to the other corner, and back along the door wall to the left jamb.
    ...polyline([bay(OPENING_HALF_W), ...arc(GALLERY_CENTRE, GALLERY_R, 0, -180), bay(-OPENING_HALF_W)]),
    { kind: "circle", center: PHOTOGRAPHER, radius: buildingConfig.host.radius },
  ],
  interactables: {
    F5_Door_Button: {
      action: { type: "door", command: "toggle" },
      label: "Call the lift",
      hitArea: ["F5_Door_control_panel"],
    },
  },
  lighting: {
    glbLights: false, // it has none: its one light is an area light (below)
    // Blender's world is a 0.15 grey, as bright as the lobby's: the same fill.
    bounceFill: { fromAbove: 0.05, fromBelow: 0.3, color: "#fff4e8" },
    environmentIntensity: 0.08,
    areaLights: [
      {
        name: "F5 Gallery light", // a 3.6 m disk above the floor's middle: an equal-area square
        position: [0, 2.9, 8.0 - 6.446],
        target: [0, 0, 8.0 - 6.446],
        width: 3.19,
        height: 3.19,
        blenderWatts: 650,
        color: [1, 0.97, 0.93],
      },
    ],
  },
  // The photographer by the lift ("F5 Host rig": 76.286, 6.614, turned -52.9°), playing "Photo"
  // with the camera to its eye, and keeping it on you: the chest does most of the turning, so the
  // arms and camera come round with the head, and the body turns sooner than the receptionist's.
  host: {
    clip: "Photo",
    rig: { position: [76.286, 0, -6.614], yawDegrees: -52.9 },
    look: true,
    lookTuning: {
      maxHeadTurn: (45 * Math.PI) / 180,
      turnShare: { chest: 0.6, neck: 0.25, head: 0.15 },
      tiltShare: { chest: 0.5, neck: 0.3, head: 0.2 },
      turnBodyBeyond: (30 * Math.PI) / 180,
      bodySettlesWithin: (5 * Math.PI) / 180,
    },
    props: ["Host_camera"],
  },
};

export const FLOORS: Record<FloorId, FloorConfig> = { lobby, "about-me": aboutMe, gallery };

/** The floor at this address (/3d/home → the lobby), if any. */
export const floorByRoute = (path: string) => Object.values(FLOORS).find((f) => f.route === path) ?? null;

/** The floor a lift button goes to, if it's built yet. */
export const floorByNumber = (n: number) => Object.values(FLOORS).find((f) => f.number === n) ?? null;

/** The floors planned but not built yet, by their lift button (they show "Coming soon"). */
const PLANNED: Record<number, string> = {
  3: "My Server",
  4: "My Projects",
  6: "Fluffy",
};

/** Every lift button, 1–6: the floor's name, and whether it's built yet. */
export const LIFT_FLOORS = [1, 2, 3, 4, 5, 6].map((n) => {
  const floor = floorByNumber(n);
  return { number: n, name: floor?.name ?? PLANNED[n] ?? `Floor ${n}`, built: floor !== null };
});

/** Everything the player can't walk through on a floor (not counting the door panels). */
export const collidersFor = (floor: FloorConfig): Collider[] => [...floor.colliders, ...liftColliders];
