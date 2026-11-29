import { polyline, v2, type Collider, type Vec2 } from "./collision";

/**
 * What the 3D building shares on every floor: the lift (shell.glb), the player, the door, the
 * host and the welcome board's settings. Each floor's own room is in floors.ts.
 *
 * Coordinates are three.js metres with the origin at the lobby's (floor 1's) centre: +Y up, the
 * room toward -Z, the lift toward +Z. From Blender (Z up): x = blenderX + 7.3, z = 8.0 - blenderY.
 * Every floor's doorway is in the same place, so the one lift serves them all.
 */

// --- The lift and its doorway (website.blend, the "Door" rig; the same on every floor) --------
export const BAY_FACE_Z = 4.097; // room face of the flat wall the lift door sits in
const BAY_BACK_Z = 4.297; // lift-side face of that wall (0.2 m thick)
const CAR_BACK_Z = 8.097; // the car's back wall, where the control screen is (4 m from BAY_FACE_Z)
const CAR_HALF_W = 1.75; // car interior is 3.5 m wide (also the flat wall's half-width)
export const OPENING_HALF_W = 1.0; // the doorway is 2.0 m wide
const DOOR_PLANE_Z = 4.197; // where the sliding panels run, mid-wall
const BOUNCE_SCALE = 0.6; // the web's area light is stronger than EEVEE's for the same watts: matched by renders of the car's ceiling

const deg = (d: number) => (d * Math.PI) / 180;

/**
 * How far away you can click or hover anything (metres, from your eyes to the point clicked): the
 * lift's call button, the buttons on the lift's control screen, and the wall monitor's tiles.
 * Arm's length plus a step, so you walk up to things to use them. Against the desk's front the
 * monitor's tiles are 2.7–2.9 m away, just inside this. (The car is 3.8 m deep, so its control
 * screen can't be pressed from the lobby.)
 */
export const INTERACT_DISTANCE = 3.0;

export type InteractionAction =
  | { type: "door"; command: "open" | "close" | "toggle" }
  /** A floor button in the lift: goes to that floor's page (see floors.ts). */
  | { type: "floor"; floor: number };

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
  /**
   * The web's answer to the same watts can differ from Blender's (EEVEE vs three.js's area
   * lights): a multiplier, tuned by comparing renders from the same spot. Default 1.
   */
  scale?: number;
};

export const buildingConfig = {
  assets: {
    shell: "/3d/lobby/shell.glb",
    host: "/3d/lobby/host.glb",
  },
  /** Moves the lift (and floor 1, and the host) from Blender's coordinates to the origin. */
  worldOffset: [7.3, 0, 8.0] as [number, number, number],

  camera: { fov: 60, near: 0.05, far: 60 },

  player: {
    eyeHeight: 1.75, // a 1.85 m visitor: eyes about 10 cm below the top of the head
    radius: 0.25,
    walkSpeed: 2.2, // m/s
    mouseSensitivity: 0.0022, // radians per pixel of mouse movement, while the mouse is captured
    touchSensitivity: 0.006, // radians per dragged pixel, on touch screens (a full-width swipe on a phone turns ~250°)
    maxPitch: (75 * Math.PI) / 180,
  },

  render: {
    /**
     * Most pixels rendered per screen pixel (capped by the screen's own density). Whenever the
     * frame rate averages under `minFps` over `sampleMs`, resolution steps 0.1 down towards
     * `min`, and back up once it averages near the display's refresh rate.
     */
    resolution: { mouse: 2, touch: 2, min: 1, minFps: 30, sampleMs: 2500 },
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
     * The lift's own light (an area light in Blender, so rebuilt as a RectAreaLight: glTF has
     * none). Each floor adds its own lights (floors.ts).
     */
    liftLights: [
      {
        name: "Elevator light",
        position: [0, 2.55, (BAY_BACK_Z + CAR_BACK_Z) / 2],
        target: [0, 0, (BAY_BACK_Z + CAR_BACK_Z) / 2],
        width: 3.0,
        height: 3.6,
        blenderWatts: 272,
        color: [1, 0.97, 0.92],
      },
      {
        // Blender "Lift bounce" (Shell, on the car's floor, facing up): stands in for the lift light
        // bouncing off the floor onto the ceiling. Without it the car's ceiling only gets the floor's
        // world light: grey in the lobby, black in the dark theatre.
        name: "Lift bounce",
        position: [0, 0.02, (BAY_BACK_Z + CAR_BACK_Z) / 2],
        target: [0, 2, (BAY_BACK_Z + CAR_BACK_Z) / 2],
        width: CAR_HALF_W * 2,
        height: CAR_BACK_Z - BAY_BACK_Z,
        blenderWatts: 24,
        color: [1, 0.97, 0.92],
        scale: BOUNCE_SCALE,
      },
    ] satisfies AreaLightConfig[],
  },

  /** Changing floor (floorManager.ts). */
  ride: {
    /** Seconds a ride lasts at least, from the doors shutting to them opening. */
    minRide: 2.5,
    /** Seconds of the fade to black when the floor changes while you're in a room (back/forward). */
    fade: 0.35,
    /** How much the car trembles while riding (1 = a few millimetres). */
    shake: 1,
    /** Floors kept in memory: the one you're on and the last one (older ones are freed). */
    keepFloors: 2,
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
    /**
     * Whenever someone opens the door (arriving at a floor, pressing the floor you're on, a call
     * button on a landing, the lift's Open), it stays open this long whoever is near, then closes
     * at once if nobody is near it (DoorAutomation.holdOpen). Walking up to it opens it without.
     */
    holdOpenSeconds: 5,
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

  /**
   * The lift's clickable objects, by node name (as three.js sees it: spaces become underscores).
   * Each floor adds its landing's call button (floors.ts). The floor buttons' labels come from
   * floors.ts too.
   */
  interactables: {
    Door_Open_Btn: { action: { type: "door", command: "open" }, label: "Open doors" },
    Door_Close_Btn: { action: { type: "door", command: "close" }, label: "Close doors" },
    ...Object.fromEntries(
      [1, 2, 3, 4, 5, 6].map((n) => [`Floor_${n}`, { action: { type: "floor", floor: n }, label: `Floor ${n}` }]),
    ),
  } as Record<string, Interactable>,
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
     * Start somewhere else with ?at=x,z,yawDegrees[,pitchDegrees] in the URL (yaw 0 faces into
     * the room, 180 the lift; pitch 90 looks straight up), e.g. ?at=2,-0.3,45, to check a view.
     */
    startParam: "at",
  },
};

const wall = (from: Vec2, to: Vec2) => polyline([from, to]);

/**
 * The lift's walls, the same on every floor: the doorway's jambs through the 0.2 m wall, and the
 * car. Each floor adds its room (floors.ts); the door panels are added per frame by how far the
 * door is open.
 */
export const liftColliders: Collider[] = [
  ...wall(v2(OPENING_HALF_W, BAY_FACE_Z), v2(OPENING_HALF_W, BAY_BACK_Z)),
  ...wall(v2(-OPENING_HALF_W, BAY_FACE_Z), v2(-OPENING_HALF_W, BAY_BACK_Z)),
  ...polyline([
    v2(OPENING_HALF_W, BAY_BACK_Z),
    v2(CAR_HALF_W, BAY_BACK_Z),
    v2(CAR_HALF_W, CAR_BACK_Z),
    v2(-CAR_HALF_W, CAR_BACK_Z),
    v2(-CAR_HALF_W, BAY_BACK_Z),
    v2(-OPENING_HALF_W, BAY_BACK_Z),
  ]),
];

/** The parts of the doorway still covered by the panels, given how far they've slid. */
export function doorPanelColliders(slid: number): Collider[] {
  const { planeZ: z, openingHalfWidth: w } = buildingConfig.door;
  if (slid >= w) return [];
  return [...wall(v2(-w, z), v2(-slid, z)), ...wall(v2(slid, z), v2(w, z))];
}
