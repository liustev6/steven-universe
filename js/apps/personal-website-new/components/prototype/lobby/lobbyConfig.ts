import { arc, polyline, v2, type Collider, type Vec2 } from "./collision";

/**
 * Everything tunable about the lobby, in one place.
 *
 * Coordinates are three.js metres with the origin where the GLBs put it (they're offset by
 * `worldOffset`): +Y up, the screen and desk toward -Z, the lift toward +Z.
 * From Blender (Z up): x = blenderX + 7.3, z = 8.0 - blenderY.
 */

// --- Room geometry (measured from website.blend, scene "Floor 1") ----------------------------
// The lobby is round: one wall of radius 4 m around ROOM_CENTRE, cut flat where the lift door is.
const R = 4.0;
const ROOM_CENTRE = v2(0, 0.5); // under the ring light (Blender -7.3, 7.5)
const BAY_FACE_Z = 4.097; // room face of the flat wall the lift door sits in
const BAY_BACK_Z = 4.297; // lift-side face of that wall (0.2 m thick)
const CAR_BACK_Z = 8.097; // the car's back wall, where the control screen is (4 m from BAY_FACE_Z)
const CAR_HALF_W = 1.75; // car interior is 3.5 m wide (also the flat wall's half-width)
const OPENING_HALF_W = 1.0; // the doorway is 2.0 m wide
const DOOR_PLANE_Z = 4.197; // where the sliding panels run, mid-wall

const deg = (d: number) => (d * Math.PI) / 180;

/**
 * How far away you can click or hover anything (metres, from your eyes to the point clicked): the
 * lift's call button, the buttons on the lift's control screen, and the wall monitor's tiles.
 * Arm's length plus a step, so you walk up to things to use them. Against the desk's front the
 * monitor's tiles are 2.7–2.9 m away, just inside this. (The car is 3.8 m deep, so its control
 * screen can't be pressed from the lobby.)
 */
export const INTERACT_DISTANCE = 3.0;

/** Angle on the wall's circle where it meets the flat door bay. */
const BAY_ANGLE = (Math.asin((BAY_FACE_Z - ROOM_CENTRE.z) / R) * 180) / Math.PI;

export type InteractionAction =
  | { type: "door"; command: "open" | "close" | "toggle" };

export type Interactable = {
  action: InteractionAction;
  label: string;
  /**
   * Other objects that also press this one, e.g. the whole plate around a small button. Hovering
   * them highlights this object.
   */
  hitArea?: string[];
};

export type AreaLightConfig = {
  name: string;
  position: [number, number, number];
  /** The light faces this point. */
  target: [number, number, number];
  width: number;
  height: number;
  /** Power as set in Blender; converted to three.js luminance. */
  blenderWatts: number;
  /** Light colour as set in Blender (linear RGB). */
  color: [number, number, number];
};

export const lobbyConfig = {
  assets: {
    shell: "/prototype/lobby/shell.glb",
    floor: "/prototype/lobby/floor_1.glb",
    host: "/prototype/lobby/host.glb",
  },
  /** Moves the Blender-exported scene so the room centre sits at the origin. */
  worldOffset: [7.3, 0, 8.0] as [number, number, number],

  camera: { fov: 60, near: 0.05, far: 60 },

  player: {
    spawn: v2(0, 1.85), // 2.57 m from the desk, short of where the lift door opens (z 2.35)
    /** Radians about +Y; 0 faces the desk, host and screen (-Z), Math.PI faces the lift (+Z). */
    spawnYaw: 0,
    eyeHeight: 1.75, // a 1.85 m visitor: eyes about 10 cm below the top of the head
    radius: 0.25,
    walkSpeed: 2.2, // m/s
    mouseSensitivity: 0.0022, // radians per pixel of mouse movement, while the mouse is captured
    touchSensitivity: 0.006, // radians per dragged pixel, on touch screens (a full-width swipe on a phone turns ~250°)
    maxPitch: (75 * Math.PI) / 180,
  },

  render: {
    /**
     * Most pixels rendered per screen pixel (capped by the screen's own density). Phones get less:
     * every pixel is lit by every light, so 2x on a phone is ~1M lit pixels a frame.
     * While the frame rate struggles, resolution steps down towards `min` in small steps, and
     * back up once it recovers.
     */
    resolution: { mouse: 2, touch: 1.5, min: 1 },
    /**
     * Texture samples taken for surfaces seen at an angle (anisotropic filtering), capped by the
     * GPU. Keeps the screens' small text sharp from the side; costs next to nothing.
     */
    textureAnisotropy: 16,
    exposure: 1.0,
    background: "#0b0c0e",
    /**
     * glTF stores lights in photometric units (candela), Blender works in watts. Scaling by 1/683
     * gives three.js the same numbers Blender renders with, so the GLB's spots match Blender.
     */
    glbLightScale: 1 / 683,
    /**
     * The six ceiling downlights in the GLB. Off makes them decorative: their discs still glow but
     * they light nothing, which saves about a third of the per-pixel lighting cost on phones.
     */
    glbLights: false,
    /**
     * Stands in for the light Blender bounces around the room (no baking yet). It's a hemisphere
     * light: surfaces facing down (the ceiling) get `fromBelow`, the light bounced off the floor;
     * surfaces facing up get `fromAbove`; walls get a mix. Tuned against Blender renders.
     */
    bounceFill: { fromAbove: 0.05, fromBelow: 0.3, color: "#fff4e8" },
    /** A neutral studio environment, mainly for reflections on the satin surfaces. */
    environmentIntensity: 0.08,
    /**
     * glTF has no area lights, so the two from Blender are rebuilt here as RectAreaLights.
     * Drop these once the lighting is baked into lightmaps.
     */
    areaLights: [
      {
        name: "Ring light area", // 2.2 m disk in Blender: an equal-area square
        position: [0, 2.84, ROOM_CENTRE.z],
        target: [0, 0, ROOM_CENTRE.z],
        width: 1.95,
        height: 1.95,
        blenderWatts: 448,
        color: [1, 0.98, 0.95],
      },
      {
        name: "Elevator light",
        position: [0, 2.55, (BAY_BACK_Z + CAR_BACK_Z) / 2],
        target: [0, 0, (BAY_BACK_Z + CAR_BACK_Z) / 2],
        width: 3.0,
        height: 3.6,
        blenderWatts: 272,
        color: [1, 0.97, 0.92],
      },
    ] satisfies AreaLightConfig[],
  },

  door: {
    clip: "DoorOpen",
    /** Panel whose travel is measured to know how far the door is open. */
    panel: "Door_Left",
    /** How far each panel slides into its pocket. */
    slideDistance: 1.03,
    planeZ: DOOR_PLANE_Z,
    openingHalfWidth: OPENING_HALF_W,
    roomFaceZ: BAY_FACE_Z,
    carFaceZ: BAY_BACK_Z,
    /**
     * Walking this close to the doorway opens the door, measured from the player's centre to the
     * wall face on that side (the closest anyone can stand is 0.15 m from it). The car side is
     * shorter: a zone covering the whole car would keep the door open as long as anyone is
     * inside. At 1 m, walking further into the car (3.8 m deep) lets it close behind you.
     */
    openWithinLobbySide: 1.75,
    openWithinCarSide: 1.0,
    /** Once open, the door closes after this long with nobody that close. */
    closeAfterSeconds: 1.5,
    /** Like a real lift: a closing door re-opens if someone is standing in it. */
    reopenWhenObstructed: true,
  },

  /** The receptionist (host.glb), placed in Blender. */
  host: {
    /** Looping clip from the GLB: an 8 s breathing, slightly shifting stand. */
    idleClip: "Idle",
    /** Where the host stands (centred behind the desk, facing the room), for its collider. */
    position: v2(0, -1.92),
    radius: 0.3,
    /** The host turns its head to look at you, and its body when you're too far round. */
    look: {
      /** The node that turns to face you: the rig ("Host v5 rig" in Blender), which carries the mesh. */
      body: "Host_v5_rig",
      /** Bones as three.js names them (the GLB's "mixamorig:Head" loses its colon). */
      bones: { chest: "mixamorigSpine2", neck: "mixamorigNeck", head: "mixamorigHead" },
      /** Follows you within this distance (metres); further away, it looks ahead again. */
      range: 9,
      /** How far the head turns left or right before the body has to help. */
      maxHeadTurn: deg(70),
      maxLookUp: deg(20),
      maxLookDown: deg(30),
      /** How a sideways turn is shared out: the chest and neck carry some, so it isn't all neck. */
      turnShare: { chest: 0.2, neck: 0.3, head: 0.5 },
      /** Same for looking up or down: mostly the head, some neck. */
      tiltShare: { chest: 0, neck: 0.4, head: 0.6 },
      /** How quickly the head catches up with you (higher is snappier). */
      headFollow: 5,
      /** Once you're further round than this, the body turns to face you... */
      turnBodyBeyond: deg(55),
      /** ...until it's within this of facing you. */
      bodySettlesWithin: deg(8),
      /** How quickly the body turns, and its top speed (radians per second). */
      bodyFollow: 2.5,
      bodyMaxSpeed: deg(120),
    },
  },

  /** Clickable objects by node name (as three.js sees it: spaces become underscores). */
  interactables: {
    Door_Button: {
      action: { type: "door", command: "toggle" },
      label: "Call the lift",
      hitArea: ["Door_control_panel"], // the whole plate around the button
    },
    Door_Open_Btn: { action: { type: "door", command: "open" }, label: "Open doors" },
    Door_Close_Btn: { action: { type: "door", command: "close" }, label: "Close doors" },
  } satisfies Record<string, Interactable>,
  /**
   * The wall screen behind the desk, drawn live (welcomeBoardPainter): a clock that ticks, and
   * tiles you can point at and click (within INTERACT_DISTANCE, like everything else).
   */
  welcomeBoard: {
    /** The screen mesh (Blender "Wall screen"); its material's emission is replaced by the drawing. */
    mesh: "Wall_screen",
    /** Canvas pixels per board pixel: 2 gives 2780×1080, sharp from the desk. */
    pixelRatio: { mouse: 2, touch: 1.5 },
  },
  interaction: {
    /** Anything further away than this ignores hover and clicks. */
    maxReach: INTERACT_DISTANCE,
    /** Emissive multiplier while the cursor is over an interactable. */
    hoverGlow: 2.2,
    /** Pointer travel (px) that turns a click into a drag-to-look. */
    clickTolerancePx: 6,
  },

  touch: {
    /**
     * Diameter of the on-screen walking stick. It follows the screen's shorter side (30% of it),
     * from 96 px on small phones up to 160 px on tablets.
     */
    joystickSize: "clamp(96px, 30vmin, 160px)",
    /** Share of the radius around the centre that a resting thumb can sit in without walking. */
    deadzone: 0.15,
  },

  debug: {
    /** Draw the colliders on the floor. Also on with ?colliders in the URL. */
    showColliders: false,
    /**
     * Start somewhere else with ?at=x,z,yawDegrees in the URL (yaw 0 faces the desk, 180 the
     * lift), e.g. ?at=2,-0.3,45, to check a view.
     */
    startParam: "at",
  },
};

const wall = (from: Vec2, to: Vec2) => polyline([from, to]);

/**
 * The walls and obstacles the player can't walk through. The door panels are added per frame
 * by the scene, from how far the door is open.
 */
export const staticColliders: Collider[] = [
  // Room outline: from the right jamb of the doorway, along the bay, then all the way round the
  // circular wall (through the screen end, at -90°) to the bay's other side and the left jamb.
  ...polyline([
    v2(OPENING_HALF_W, BAY_FACE_Z),
    ...arc(ROOM_CENTRE, R, BAY_ANGLE, -180 - BAY_ANGLE),
    v2(-OPENING_HALF_W, BAY_FACE_Z),
  ]),
  // Doorway jambs through the 0.2 m wall.
  ...wall(v2(OPENING_HALF_W, BAY_FACE_Z), v2(OPENING_HALF_W, BAY_BACK_Z)),
  ...wall(v2(-OPENING_HALF_W, BAY_FACE_Z), v2(-OPENING_HALF_W, BAY_BACK_Z)),
  // Lift car.
  ...polyline([
    v2(OPENING_HALF_W, BAY_BACK_Z),
    v2(CAR_HALF_W, BAY_BACK_Z),
    v2(CAR_HALF_W, CAR_BACK_Z),
    v2(-CAR_HALF_W, CAR_BACK_Z),
    v2(-CAR_HALF_W, BAY_BACK_Z),
    v2(-OPENING_HALF_W, BAY_BACK_Z),
  ]),
  // The four pillars, half sunk into the wall (plinth radius).
  ...[v2(3.186, -1.895), v2(-3.186, -1.895), v2(-3.324, 2.699), v2(3.324, 2.699)].map(
    (center): Collider => ({ kind: "circle", center, radius: 0.206 }),
  ),
  // Reception desk: its top, the widest part (3.75 × 0.70 m, corners rounded 0.33 m).
  { kind: "roundedBox", center: v2(0, -1.07), half: v2(1.875, 0.349), cornerRadius: 0.33 },
  // The host behind it.
  { kind: "circle", center: lobbyConfig.host.position, radius: lobbyConfig.host.radius },
];

/** The parts of the doorway still covered by the panels, given how far they've slid. */
export function doorPanelColliders(slid: number): Collider[] {
  const { planeZ: z, openingHalfWidth: w } = lobbyConfig.door;
  if (slid >= w) return [];
  return [...wall(v2(-w, z), v2(-slid, z)), ...wall(v2(slid, z), v2(w, z))];
}
