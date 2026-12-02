import { arc, polyline, v2, type Collider, type Vec2 } from "../common/collision";
import { BAY_FACE_Z, liftColliders, buildingConfig, OPENING_HALF_W, type AreaLightConfig, type Interactable } from "../common/buildingConfig";
import type { BeamConfig } from "./about-me/ProjectorBeam";
import type { HostLookConfig } from "./hostLook";
import type { NeonLoopConfig } from "./my-server/neon";

/**
 * The building's floors. Each is its own page (route) for now: the lift's floor buttons go to
 * that page, where you arrive in the lift. Every floor's doorway is where the lobby's is, so the
 * one lift (shell.glb) serves them all.
 *
 * In website.blend each floor is a scene, built side by side: floor 2 is 20 m along +X from the
 * lobby (its "F2 Lift (Shell instance)" is the lift moved by the same 20 m). `offset` moves each
 * floor's GLB back so its doorway meets the lift.
 */

export type FloorId = "lobby" | "about-me" | "my-server" | "my-projects" | "gallery";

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
  /** The clip it plays (an NLA track on "Host v5 rig" in Blender): "Idle", "Sit", "Photo", "LieBed". */
  clip: string;
  /**
   * Where its rig goes, in the GLB's coordinates (glTF, Y up: x = blenderX, y = blenderZ,
   * z = -blenderY), and which way it faces (degrees about Y, as Blender's Z rotation): as its copy
   * stands in that floor's Blender scene. Unset: where Blender placed it (the lobby).
   * `pitchDegrees` tips it about X first (as Blender's X rotation): -90 lays it on its back, head
   * to -Z. (Lying down is the rig's rotation, not its bones': the rig is scaled 2.067 across but
   * 1.95 up, so laying the bones down inside it would stretch him 6%.)
   */
  rig?: { position: [number, number, number]; yawDegrees: number; pitchDegrees?: number };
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
  /** A rainbow neon loop whose colours turn round the room (floor 3). */
  neon?: NeonLoopConfig;
  /** Office chairs (GLB nodes) you can drag to turn, as in the 2D site's server room. */
  swivelChairs?: string[];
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

// --- Floor 3, My Server: a neon-lit bedroom-office, 4.5 × 5 m (Blender x 30.45–34.95, y 3.9–8.9) --
// Its coordinates here: x = blenderX - 32.7, z = 8.0 - blenderY. A bed on the left (its head at the
// far wall), an L-shaped desk in the far right corner (curved round its chair), a whiteboard on the
// right wall; no ceiling light: a rainbow neon tube round the top of the walls lights it.
const SERVER_HALF_W = 2.25;
const SERVER_BACK_Z = -0.9; // the far wall
/** The desk's chair, where its curves are centred ("F3 Gaming chair", Blender 33.8, 7.75). */
const SERVER_SEAT = v2(33.8 - 32.7, 8.0 - 7.75);

const myServer: FloorConfig = {
  id: "my-server",
  number: 3,
  name: "My Server",
  route: "/3d/my-server",
  asset: "/3d/lobby/floor_3.glb",
  // The lift's copy in this scene ("F3 Lift (Shell instance)") is 40 m along +X.
  offset: [buildingConfig.worldOffset[0] - 40, buildingConfig.worldOffset[1], buildingConfig.worldOffset[2]],
  spawn: v2(0, 1.85), // as in the lobby: facing the far wall (bed left, desk right), short of the door's opening
  spawnYaw: 0,
  colliders: [
    // From the right jamb round the room to the left jamb.
    ...polyline([
      bay(OPENING_HALF_W),
      bay(SERVER_HALF_W),
      v2(SERVER_HALF_W, SERVER_BACK_Z),
      v2(-SERVER_HALF_W, SERVER_BACK_Z),
      bay(-SERVER_HALF_W),
      bay(-OPENING_HALF_W),
    ]),
    // The bed (a California queen, 1.52 × 2.13 m mattress, its frame and the duvet's overhang).
    { kind: "roundedBox", center: v2(-1.415, 0.245), half: v2(0.815, 1.125), cornerRadius: 0.02 },
    // The desk: its arm along the far wall (2 m) and along the right wall (1.6 m, the PC on it)...
    { kind: "roundedBox", center: v2(1.245, -0.59), half: v2(0.995, 0.3), cornerRadius: 0.01 },
    { kind: "roundedBox", center: v2(1.94, 0.205), half: v2(0.3, 0.495), cornerRadius: 0.01 },
    // ...the corner its inner edge curves into (a 0.55 m radius round the chair)...
    { kind: "roundedBox", center: v2(1.585, -0.235), half: v2(0.065, 0.065), cornerRadius: 0 },
    // ...and the chair.
    { kind: "circle", center: SERVER_SEAT, radius: 0.36 },
  ],
  interactables: {
    F3_Door_Button: {
      action: { type: "door", command: "toggle" },
      label: "Call the lift",
      hitArea: ["F3_Door_control_panel"],
    },
  },
  lighting: {
    glbLights: false, // it has none: its lights are area lights (below)
    // A dark room (Blender's world is 0.01 grey, as the theatre's): the neon and the screens carry
    // it, so almost no fill.
    bounceFill: { fromAbove: 0.002, fromBelow: 0.01, color: "#ffffff" },
    environmentIntensity: 0.005,
    areaLights: [
      // Under the neon tube, one per wall, tilted 45° down into the room. Their colours here are
      // where the rainbow starts; NeonLoop turns them with it.
      ...(
        [
          ["F3 Neon light (lift wall)", [0, 2.925, 4.07], [0, 2.218, 3.363], 4.44, 4.933, [1, 0.727, 0]],
          ["F3 Neon light (right wall)", [2.22, 2.925, 1.6], [1.513, 2.218, 1.6], 4.94, 5.489, [0, 1, 0.238]],
          ["F3 Neon light (far wall)", [0, 2.925, -0.87], [0, 2.218, -0.163], 4.44, 4.933, [0, 0.273, 1]],
          ["F3 Neon light (left wall)", [-2.22, 2.925, 1.6], [-1.513, 2.218, 1.6], 4.94, 5.489, [1, 0, 0.784]],
        ] as const
      ).map(([name, position, target, width, blenderWatts, color]): AreaLightConfig => ({
        name,
        position: [...position],
        target: [...target],
        width,
        height: 0.04,
        blenderWatts,
        color: [...color],
      })),
      {
        name: "F3 Monitor glow", // the ultrawide's light on the chair and desk
        position: [1.765, 1.077, -0.415],
        target: [1.058, 1.077, 0.292],
        width: 1.0,
        height: 0.3,
        blenderWatts: 10,
        color: [0.75, 0.88, 1],
      },
    ],
  },
  // Lying on the bed, knees up, hands behind his head ("F3 Host rig" in Blender: 31.546, 6.725,
  // 0.768, laid on its back: -90° about X), playing "LieBed". The bed's collider covers him.
  host: { clip: "LieBed", rig: { position: [31.546, 0.768, -6.725], yawDegrees: 0, pitchDegrees: -90 }, look: false },
  // The desk's gaming chair: drag it to turn it (its collider is a circle, so it can turn freely).
  swivelChairs: ["F3_Gaming_chair"],
  neon: {
    material: "Server room | Neon strip",
    lapSeconds: 8,
    // Each light's stretch, as a fraction of the way round the loop (from the lift wall's left end).
    lights: [
      { name: "F3 Neon light (lift wall)", loopU: 0.121 },
      { name: "F3 Neon light (right wall)", loopU: 0.373 },
      { name: "F3 Neon light (far wall)", loopU: 0.621 },
      { name: "F3 Neon light (left wall)", loopU: 0.869 },
    ],
  },
};

// --- Floor 4, My Projects: a long, narrow corridor, 2.8 × 11.6 m (Blender x 51.3–54.1, y 3.9–15.5) ---
// Its coordinates here: x = blenderX - 52.7, z = 8.0 - blenderY. Four doors a side, each glowing in
// its own colour with its room number and name (floor4_build.py in the .blend); "My Projects,
// 2020 | 2027" on the far wall. The doors are for looking at: the wall runs on across them.
const PROJECTS_HALF_W = 1.4;
const PROJECTS_END_Z = 8.0 - 15.5; // the far wall

const myProjects: FloorConfig = {
  id: "my-projects",
  number: 4,
  name: "My Projects",
  route: "/3d/my-projects",
  asset: "/3d/lobby/floor_4.glb",
  // The lift's copy in this scene ("F4 Lift (Shell instance)") is 60 m along +X.
  offset: [buildingConfig.worldOffset[0] - 60, buildingConfig.worldOffset[1], buildingConfig.worldOffset[2]],
  spawn: v2(0, 1.85), // as in the lobby: looking down the corridor, short of where the lift door opens
  spawnYaw: 0,
  colliders: [
    ...polyline([
      bay(OPENING_HALF_W),
      bay(PROJECTS_HALF_W),
      v2(PROJECTS_HALF_W, PROJECTS_END_Z),
      v2(-PROJECTS_HALF_W, PROJECTS_END_Z),
      bay(-PROJECTS_HALF_W),
      bay(-OPENING_HALF_W),
    ]),
  ],
  interactables: {
    F4_Door_Button: {
      action: { type: "door", command: "toggle" },
      label: "Call the lift",
      hitArea: ["F4_Door_control_panel"],
    },
  },
  lighting: {
    // No lights of its own on the web: the doors and signs glow (emissive), and each door's pool of
    // colour on the floor and walls is painted on ("F4 Door NNN floor / wall / across glow"), where
    // Blender uses eight area lights that phones couldn't afford. A low fill so the dark walls
    // and frames read between the doors' colours.
    glbLights: false,
    bounceFill: { fromAbove: 0.1, fromBelow: 0.2, color: "#c8c8ff" },
    environmentIntensity: 0.04, // more, and the glossy floor shows a grey sheen
    areaLights: [],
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

export const FLOORS: Record<FloorId, FloorConfig> = { lobby, "about-me": aboutMe, "my-server": myServer, "my-projects": myProjects, gallery };

/** The floor at this address (/3d/home → the lobby), if any. */
export const floorByRoute = (path: string) => Object.values(FLOORS).find((f) => f.route === path) ?? null;

/** The floor a lift button goes to, if it's built yet. */
export const floorByNumber = (n: number) => Object.values(FLOORS).find((f) => f.number === n) ?? null;

/** The floors planned but not built yet, by their lift button (they show "Coming soon"). */
const PLANNED: Record<number, string> = {
  6: "Fluffy",
};

/** Every lift button, 1–6: the floor's name, and whether it's built yet. */
export const LIFT_FLOORS = [1, 2, 3, 4, 5, 6].map((n) => {
  const floor = floorByNumber(n);
  return { number: n, name: floor?.name ?? PLANNED[n] ?? `Floor ${n}`, built: floor !== null };
});

/** Everything the player can't walk through on a floor (not counting the door panels). */
export const collidersFor = (floor: FloorConfig): Collider[] => [...floor.colliders, ...liftColliders];
