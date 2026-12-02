/**
 * The landing page's (/ and /2.5d/home) main knobs: STEV.LIU, which turns into Steven Universe's particle
 * sphere over a dark floor with a pool of light. Ported from Steven_Universe_Hologram.blend.
 * Finer details (noise, sample counts, the Blender import) live as constants in the file that uses
 * them.
 */

/**
 * The standard length of a transition (s): landing → sphere, sphere → About, and any to come.
 * Their steps below are shares of it, so changing this one number speeds them all up or slows
 * them down together, keeping their choreography.
 */
const T = 2.5;

export const sphereConfig = {
  transitionSeconds: T,
  /** Blender's "Plain Dark" world: the page, and the far floor fades into it. */
  background: "#05060b",
  /** Device pixel ratio cap: fill rate is the hidden cost on phones. */
  dpr: [1, 1.5] as [number, number],

  /** Each ball's size against its size from Blender (1 = as exported). */
  ballScale: 1,
  /** Seconds for one slow turn of the flowing sphere. */
  loopSeconds: 640 / 60,

  /** Five light sweeps cross the camera-facing side, each fading 0 → 1 → 0, on this loop (s). */
  light: {
    loopSeconds: 480 / 60,
    /** Brightness of a ball no sweep is on, and how much a sweep adds. */
    unlit: 0.1,
    lit: 0.85,
  },

  /** The white fog in the centre. */
  fog: {
    /** Glow per metre of fog looked through. */
    brightness: 0.9,
    /** Full at 0.03 m from the centre, gone by 0.3 m. */
    fade: [0.03, 0.3] as const,
  },

  /**
   * Landing → sphere ("View in 2.5D"), seconds from the click: the title fades out over dots in its
   * letters, then they fly into the sphere (the last lands at 0.82 T) as the camera walks in (see
   * camera.lift, ending at T) and the tab bar fades in.
   */
  intro: {
    /** The title fades out over this long, */
    titleFade: 0.28 * T,
    /** every dot stays in its letter this long, */
    hold: 0.2 * T,
    /** then leaves within this much more (the centre first), */
    spread: 0.18 * T,
    /** and flies this long to the sphere. */
    flight: 0.44 * T,
    /** The tab bar fades in from this long after, over this long. */
    tabsIn: 0.52 * T,
    tabsFade: 0.28 * T,
    /** The dots' size in the letters (CSS px). */
    dotPx: 1.7,
  },

  /**
   * The 2.5D site's scroll: each page holds over its range (vh of scroll), and between two pages is
   * their transition, following the scroll (halfway through the gap, halfway through the
   * transition). Choosing a tab jumps straight to its page and plays the transition instead.
   */
  pages: [
    [0, 100], // Home
    [200, 425], // About (longer when its text needs it): see about.scroll
  ] as [number, number][],

  /**
   * Home → About, the intro the other way round, on a timeline of T seconds (the scroll moves
   * along it; a jump plays it): the scene clears (the floor's light, the floor itself, the fog and
   * the notes fade into the dark) over `clear`; then the sphere's dots fly into the About text, its
   * top lines first (the flight is the longest part; the last dot lands at 0.86 T), and as they land
   * the real text fades in (done at T) and they fade out.
   */
  about: {
    clear: 0.2 * T,
    /** The dots leave the sphere from this long after, within this much more (the top lines first), */
    start: 0.06 * T,
    spread: 0.25 * T,
    /** fly this long to their words, */
    flight: 0.55 * T,
    /** and the text fades in from this long after, over this long (the dots fade out as it does). */
    textIn: 0.82 * T,
    textFade: 0.18 * T,
    /**
     * About's page, in vh of scroll from its start (pages): still for `lead`; then its text is read,
     * moving up through its window, over `read` (or, when more of it is hidden than that, longer:
     * px for px, and the page is as much longer); then all of it (words and
     * signature) zooms out to `zoomTo` of its size over `shrink`. They add up to About's range.
     */
    scroll: { lead: 50, read: 100, shrink: 75 },
    zoomTo: 0.94,
  },

  /**
   * Dragging across the sphere: balls near the pointer's path are carried with it, harder the
   * faster it moves, stretching into long strands, then glide slowly back.
   */
  swipe: {
    /** Pull reaches this far (CSS px) from the pointer's path. */
    radius: 60,
    gain: 5,
    /** Pointer speeds above this (px/s) pull no harder. */
    maxSpeed: 6000,
    /** The spring: natural rate (per s) and damping (0 = bounces forever, 1 = no bounce). */
    hz: 0.7,
    damping: 0.8,
    /** No ball moves further than this (CSS px). */
    maxPx: 360,
  },

  /** Dragging also nudges the camera against the drag, so the floor slides behind the sphere. */
  parallax: {
    /** Metres of camera travel per unit of drag push, and the most it ever moves (m; the sphere is 1 m). */
    gain: 0.01,
    max: 0.8,
  },

  /** The dark floor under the sphere, from Blender's "Ground | Dark floor with light pool". */
  floor: {
    /** Metres below the sphere's centre (its bottom is at −0.5). */
    y: -0.75,
    /** Deep navy (sRGB). */
    colour: [0.035, 0.045, 0.075] as const,
    /** The light pool under the sphere: radius (m), brightness, cool white (sRGB). */
    pool: { radius: 0.65, strength: 0.32, colour: [0.78, 0.83, 0.95] as const },
    /**
     * A wide, soft light on the floor in front of the sphere, where the notes are written: centred
     * this far (m) toward the viewer, this wide and deep (m), this bright. It fades in at the end of
     * the walk in, so the landing page's line stays as it is.
     */
    reading: { centreZ: 0.6, radius: [2.4, 0.6] as const, strength: 0.45 },
  },

  /**
   * The notes written on the floor in front of the sphere ("Chat with StevenAI", "Scroll down to
   * view more"): dark ink, legible only where the floor is lit. Laid out in floor-notes/layout.ts.
   */
  notes: {
    /** The ink (sRGB) and how opaque it is. */
    ink: "#121318",
    opacity: 0.92,
  },

  /**
   * On the landing page the camera stands far back, just above the floor, so the light pool is a
   * thin line under the title. On Continue it walks in and rises until it looks down on the sphere.
   */
  camera: {
    fov: 35,
    /**
     * The sphere's size after Continue: max(`minPx`, `fill` × the screen's shorter side), like CSS
     * `max(330px, 45vmin)`, but no more than the final pose's `heightShare` of the screen's height
     * (so the notes on the floor below it fit).
     */
    fill: 0.45,
    minPx: 330,
    /** Landing: metres from the sphere (the same on every screen) and above the floor, tilted down this many degrees. */
    landing: { distance: 8.65, aboveFloor: 1, lookDown: 6.4 },
    /**
     * After Continue, one pose per screen shape (landscape: wider than tall): looking down from
     * this many degrees up, with the sphere's centre this far down the screen (0.5 = the middle; a
     * little less leaves it slightly high) and at most this share of the screen's height. The steep
     * look down keeps the notes on the floor around the sphere's foot in view.
     */
    final: {
      landscape: { elevation: 46, centre: 0.42, heightShare: 0.44 },
      portrait: { elevation: 46, centre: 0.4, heightShare: 0.4 },
    },
    /** The walk in: from this many seconds after Continue, over this many (ending at T). */
    lift: { start: 0.08 * T, seconds: 0.92 * T },
  },
};
