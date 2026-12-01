'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { AdditiveBlending, BufferAttribute, BufferGeometry, Vector2, Vector3, Vector4, type PerspectiveCamera, type ShaderMaterial } from "three";
import Link from "next/link";
import { sans as monitorSans } from "@/components/3d/building/common/fonts";
import { useInputDevice } from "@/hooks/useInputDevice";
import landing from "../Landing.module.css";
import AboutText from "../AboutText";
import ScrollIndex, { type SectionId } from "../ScrollIndex";
import CentreFog from "./CentreFog";
import Floor from "./Floor";
import FloorNotes from "./floor-notes/FloorNotes";
import { notesText } from "./floor-notes/layout";
import { aboutSeconds, aboutTextAmount, atHome, introTime, stepAbout, walkProgress, type About, type Intro } from "./morph";
import { sphereConfig } from "./sphere-config";
import { particleFragment, particleVertex } from "./sphere-shaders";
import { letterPoints, pairWithSphere, pairWithText, paragraphPoints } from "./text-points";
import { scrollHeight, useScrollTimeline } from "./use-scroll-timeline";
import { SWIPE_LIFE, SWIPE_SAMPLES, useSwipes, type Swipe } from "./use-swipes";

const { background, intro, about, parallax, camera: cameraConfig } = sphereConfig;

/** 2,500 balls exported from Blender, 5 floats each: x, y, z (cloud-local, Blender axes, Z up), diameter, twinkle phase. */
const PARTICLES_URL = "/landing/sphere-particles.bin";
const FLOATS = 5;

/** Where the landing page (/) leads: the sphere after the transition, and the 3D site. */
export const HOME_25D_HREF = "/25d/home";
const VIEW_3D_HREF = "/3d/home";
/** The 2.5D site's sections that exist so far, in scrolling order (their scroll ranges: sphereConfig.pages). */
const SCENE_SECTIONS: readonly SectionId[] = ["home", "about"];

/**
 * The page's hook into the scene's frames: `onFrame` first thing every frame (first in the scene,
 * so everything else draws with what it sets), and `onDraw` handed the way to ask for a frame
 * (with reduced motion the scene only draws when asked).
 */
function FrameHook({ onFrame, onDraw }: { onFrame: (delta: number) => void; onDraw: (draw: () => void) => void }) {
  const draw = useThree((s) => s.invalidate);
  useEffect(() => onDraw(() => draw()), [onDraw, draw]);
  useFrame((_, delta) => onFrame(delta));
  return null;
}

/** The intro long finished: the sphere formed, the camera walked in (an enteredAt far in the past). */
const FORMED: Intro = { enteredAt: -1e6 };
const NOT_ENTERED: Intro = { enteredAt: null };

/** A plain rectangle with square corners, white on the dark page (the old landing page's buttons, inverted). */
const button =
  "flex h-12 min-w-52 cursor-pointer items-center justify-center border-2 border-white px-6 text-base font-semibold transition-[color,background-color,opacity] duration-300 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white";

/**
 * The camera's drag nudge: drags in the last 0.6 s count, fading at 5/s; the camera follows on a
 * heavy spring (stiffness and damping per second), so it's slower than the balls' pull.
 */
const NUDGE = { window: 0.6, decay: 5, stiffness: 18, damping: 7 };

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
/** Scratch vector for the camera's facing direction, reused every frame. */
const forward = new Vector3();

/** Each dot's home in some text (CSS px from the screen's centre) and when it leaves for it, or from it. */
type Letters = ReturnType<typeof pairWithSphere>;

/** The particles' resting places on the sphere (cloud-local, Blender axes), from the exported file. */
function restPositions(data: Float32Array) {
  const n = data.length / FLOATS;
  const position = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) position.set(data.subarray(i * FLOATS, i * FLOATS + 3), i * 3);
  return position;
}

/**
 * The balls: rest position, diameter, twinkle phase, shimmer direction, and (once known) their
 * homes in the title (after Continue) and in the About text (when it's scrolled to), with delays.
 */
function particleGeometry(data: Float32Array, rest: Float32Array, letters: Letters | null, aboutHomes: Letters | null) {
  const n = rest.length / 3;
  const size = new Float32Array(n);
  const phase = new Float32Array(n);
  const jitter = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    size[i] = data[i * FLOATS + 3];
    phase[i] = data[i * FLOATS + 4];
    for (let k = 0; k < 3; k++) jitter[i * 3 + k] = Math.random() * 2 - 1;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(rest, 3));
  geometry.setAttribute("aSize", new BufferAttribute(size, 1));
  geometry.setAttribute("aPhase", new BufferAttribute(phase, 1));
  geometry.setAttribute("aJitter", new BufferAttribute(jitter, 3));
  geometry.setAttribute("aText", new BufferAttribute(letters?.home ?? new Float32Array(n * 2), 2));
  geometry.setAttribute("aDelay", new BufferAttribute(letters?.delay ?? new Float32Array(n), 1));
  geometry.setAttribute("aAbout", new BufferAttribute(aboutHomes?.home ?? new Float32Array(n * 2), 2));
  geometry.setAttribute("aAboutDelay", new BufferAttribute(aboutHomes?.delay ?? new Float32Array(n), 1));
  return geometry;
}

/**
 * The camera. On the landing page it stands `landing.distance` back, just above the floor, looking
 * almost level, so the light pool is a thin line under the title (the same on every screen, since
 * the title is a fixed size). On Continue it walks in and rises, round the sphere's centre, until it
 * looks down from the final pose for the screen's shape, far enough back that the sphere is
 * max(`minPx`, `fill` × the shorter side) across, capped so the notes on the floor fit below it. The distance closes by the same ratio each moment, so the walk feels steady.
 * Dragging nudges it against the drag, still aimed at the sphere: the floor slides behind it.
 */
function Framing({ swipes, still, introRef }: { swipes: RefObject<Swipe[]>; still: boolean; introRef: RefObject<Intro> }) {
  const nudge = useRef({ x: 0, y: 0, vx: 0, vy: 0 });
  useFrame(({ camera, size }, delta) => {
    const { fov, fill, minPx, landing: from } = cameraConfig;
    const final = cameraConfig.final[size.width >= size.height ? "landscape" : "portrait"];
    // Far enough that the 1 m sphere is `across` CSS px wide (the screen is 2·distance·tan(fov/2) metres tall).
    const across = Math.min(Math.max(fill * Math.min(size.width, size.height), minPx), final.heightShare * size.height);
    const distance = size.height / (2 * Math.tan(toRadians(fov / 2)) * across);

    const e = walkProgress(introRef.current, still);
    const fromY = sphereConfig.floor.y + from.aboveFloor;
    const fromAngle = Math.atan2(fromY, from.distance);
    const fromRadius = Math.hypot(fromY, from.distance);
    const fromAimY = fromY - from.distance * Math.tan(toRadians(from.lookDown));
    // The final aim: the point under the sphere that puts its centre `final.centre` down the screen.
    const [toY, toZ] = [distance * Math.sin(toRadians(final.elevation)), distance * Math.cos(toRadians(final.elevation))];
    const below = Math.atan((0.5 - final.centre) * 2 * Math.tan(toRadians(fov / 2)));
    const toAimY = toY - toZ * Math.tan(Math.atan2(toY, toZ) + below);
    const angle = fromAngle + (toRadians(final.elevation) - fromAngle) * e;
    const radius = fromRadius * (distance / fromRadius) ** e;
    const aimY = fromAimY + (toAimY - fromAimY) * e;

    const n = nudge.current;
    if (!still) {
      // Where the camera wants to be: against the recent drags, fading with age.
      let tx = 0;
      let ty = 0;
      const now = performance.now() / 1000;
      for (const s of swipes.current) {
        const age = now - s.t;
        if (age > NUDGE.window) continue;
        const w = Math.exp(-age * NUDGE.decay) * parallax.gain;
        tx -= s.px * w;
        ty -= s.py * w;
      }
      const far = Math.hypot(tx, ty);
      if (far > parallax.max) {
        tx *= parallax.max / far;
        ty *= parallax.max / far;
      }
      // A heavy spring toward it.
      const dt = Math.min(delta, 0.05);
      const settle = Math.exp(-NUDGE.damping * dt);
      n.vx = (n.vx + (tx - n.x) * NUDGE.stiffness * dt) * settle;
      n.vy = (n.vy + (ty - n.y) * NUDGE.stiffness * dt) * settle;
      n.x += n.vx * dt;
      n.y += n.vy * dt;
    }
    camera.position.set(n.x, radius * Math.sin(angle) + n.y, radius * Math.cos(angle));
    camera.lookAt(0, aimY, 0);
  });
  return null;
}

function Balls({ geometry, still, introRef, aboutRef, swipes }: { geometry: BufferGeometry; still: boolean; introRef: RefObject<Intro>; aboutRef: RefObject<About>; swipes: RefObject<Swipe[]> }) {
  // A new geometry arrives when the dots get homes in some text; let the old one go.
  useEffect(() => () => geometry.dispose(), [geometry]);
  // With reduced motion the canvas only draws on demand: draw again when the dots change.
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [geometry, invalidate]);
  const material = useRef<ShaderMaterial>(null);
  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelScale: { value: 1 },
      uIntroTime: { value: 0 },
      uAboutTime: { value: 0 },
      uPerCssPx: { value: 0.001 },
      uTextDot: { value: 1 },
      uScreenCss: { value: new Vector2() },
      uSwipe: { value: Array.from({ length: SWIPE_SAMPLES }, () => new Vector4()) },
      uSwipeAge: { value: new Array<number>(SWIPE_SAMPLES).fill(SWIPE_LIFE) },
    }),
    [],
  );
  useFrame(({ clock, size, viewport, camera }) => {
    if (!material.current) return;
    const tanHalf = Math.tan(toRadians((camera as PerspectiveCamera).fov / 2));
    // How much one CSS px measures at the sphere's depth (its distance along the view).
    const depth = -camera.position.dot(camera.getWorldDirection(forward));
    const u = material.current.uniforms;
    u.uTime.value = still ? 3 : clock.elapsedTime;
    u.uPixelScale.value = (size.height * viewport.dpr) / (2 * tanHalf);
    u.uIntroTime.value = introTime(introRef.current, still);
    u.uAboutTime.value = aboutRef.current.t;
    u.uPerCssPx.value = (2 * depth * tanHalf) / size.height;
    u.uTextDot.value = intro.dotPx * viewport.dpr;
    u.uScreenCss.value.set(size.width, size.height);
    // The pointer's recent movements, and how long ago each was (older than SWIPE_LIFE: ignored).
    const now = performance.now() / 1000;
    const list = swipes.current;
    for (let i = 0; i < SWIPE_SAMPLES; i++) {
      const s = list[i];
      if (s) u.uSwipe.value[i].set(s.x, s.y, s.px, s.py);
      u.uSwipeAge.value[i] = s ? now - s.t : SWIPE_LIFE;
    }
  });
  return (
    <points geometry={geometry} frustumCulled={false} renderOrder={2}>
      <shaderMaterial ref={material} vertexShader={particleVertex} fragmentShader={particleFragment} uniforms={uniforms} blending={AdditiveBlending} depthWrite={false} transparent />
    </points>
  );
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The landing page (/) and the 2.5D site's home (/25d/home), one page. On / the STEV.LIU title
 * slides in over a thin line of light on the floor, with two choices. "View in 3D" goes to the 3D
 * site. "View in 2.5D" plays the transition in place: the text fades out over dots in its letters,
 * which fly into Steven Universe's particle sphere as the camera walks in and rises, and the
 * address becomes /25d/home (without leaving the page). Opened at /25d/home, the sphere is already
 * formed. Back from there returns to the title; forward, to the sphere. With reduced motion: no
 * slide, and the transition switches straight to a still sphere.
 *
 * On the 2.5D site the page scrolls through sphereConfig.pages: each page holds over its range,
 * and between pages the transition follows the scroll (use-scroll-timeline.ts). The tab bar (and
 * the keys) jump straight to a page instead, and the transition plays itself.
 * Home → About clears the scene and sends the sphere's dots into the About text (see
 * sphereConfig.about); back to Home rewinds it.
 */
export default function ParticleSphere({ start }: { start: "landing" | "home" }) {
  const [data, setData] = useState<Float32Array | null>(null);
  const [still] = useState(prefersReducedMotion);
  const [entered, setEntered] = useState(start === "home");
  const [letters, setLetters] = useState<Letters | null>(null);
  const introRef = useRef<Intro>(start === "home" ? FORMED : NOT_ENTERED);
  // The 2.5D site's sections: the tab bar's current one, and Home ↔ About's clock and the dots' homes in the About text.
  const [section, setSection] = useState<SectionId>("home");
  const [aboutHomes, setAboutHomes] = useState<Letters | null>(null);
  const aboutRef = useRef<About>(atHome());
  const invalidate = useRef(() => {});
  const aboutText = useRef<HTMLDivElement>(null);
  // Where the scene is along SCENE_SECTIONS: 0 Home, 1 About, in between during the transition.
  const position = useRef(0);
  // The pointer's recent drags: they pull the balls and nudge the camera. Off with reduced motion.
  const swipes = useSwipes(!still);
  const title = useRef<HTMLHeadingElement>(null);
  const input = useInputDevice();
  const rest = useMemo(() => (data ? restPositions(data) : null), [data]);
  const geometry = useMemo(() => (data && rest ? particleGeometry(data, rest, letters, aboutHomes) : null), [data, rest, letters, aboutHomes]);

  useEffect(() => {
    let cancelled = false;
    fetch(PARTICLES_URL)
      .then((r) => r.arrayBuffer())
      .then((buffer) => {
        if (!cancelled) setData(new Float32Array(buffer));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Back to / shows the title again; forward to /25d/home, the formed sphere.
  useEffect(() => {
    const onHistory = () => {
      const home = window.location.pathname === HOME_25D_HREF;
      setEntered(home);
      setLetters(null);
      introRef.current = home ? FORMED : NOT_ENTERED;
      setSection("home");
      aboutRef.current = atHome();
      position.current = 0;
      window.scrollTo({ top: 0, behavior: "instant" });
    };
    window.addEventListener("popstate", onHistory);
    return () => window.removeEventListener("popstate", onHistory);
  }, []);

  // View in 2.5D: dots appear in the title's letters (exactly where the browser drew them), behind it; it fades out, then they fly.
  const onView25d = () => {
    if (!rest || !title.current) return;
    const points = letterPoints([...title.current.children], rest.length / 3);
    setLetters(pairWithSphere(rest, points, intro.hold, intro.spread));
    setEntered(true);
    introRef.current = { enteredAt: performance.now() };
    // The address follows, without leaving the page (Next.js keeps its router in step).
    window.history.pushState(null, "", HOME_25D_HREF);
  };

  // The dots' homes in the About text, measured once it's laid out (and again when the screen
  // changes size), so they're ready before the scroll starts moving them.
  useEffect(() => {
    if (!entered || !rest) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (aboutText.current) setAboutHomes(pairWithText(rest, paragraphPoints(aboutText.current, rest.length / 3), about.start, about.spread));
      });
    };
    void document.fonts.ready.then(measure);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
    };
  }, [entered, rest]);

  // Scrolling: inside a transition's zone, the scene follows the scroll; the tab bar switches halfway.
  const onScroll = useCallback((at: number) => {
    position.current = at;
    aboutRef.current.target = Math.min(1, Math.max(0, at)) * aboutSeconds;
    aboutRef.current.auto = false;
    setSection(SCENE_SECTIONS[Math.round(Math.min(SCENE_SECTIONS.length - 1, at))]);
    invalidate.current();
  }, []);
  // Jumping (a tab, a key): straight to that page, the scene playing its way there.
  const onJump = useCallback((index: number) => {
    position.current = index;
    aboutRef.current.target = index >= 1 ? aboutSeconds : 0;
    aboutRef.current.auto = true;
    setSection(SCENE_SECTIONS[index]);
    invalidate.current();
  }, []);
  const jumpTo = useScrollTimeline(entered, sphereConfig.pages, position, onScroll, onJump);
  // Every frame: Home ↔ About moves on (see stepAbout), and the About text fades with it.
  const onFrame = useCallback(
    (delta: number) => {
      stepAbout(aboutRef.current, Math.min(delta, 0.1), still);
      if (aboutText.current) aboutText.current.style.opacity = String(aboutTextAmount(aboutRef.current));
    },
    [still],
  );
  const onDraw = useCallback((draw: () => void) => {
    invalidate.current = draw;
  }, []);
  const onSelect = (id: SectionId) => {
    const index = SCENE_SECTIONS.indexOf(id);
    if (index >= 0) jumpTo(index);
    else setSection(id); // Work, Gallery and Misc aren't built yet: choosing one only moves the tab bar's loop
  };
  const onAbout = section === "about";

  return (
    // The page itself scrolls (on the 2.5D site), with the browser's scrollbar on the right: an
    // empty page as tall as sphereConfig.pages needs, under everything else, which stays put (fixed).
    <div className={landing.scrollPage} style={{ background }}>
      <div aria-hidden style={{ height: `${entered ? scrollHeight(sphereConfig.pages) : 100}dvh` }} />
      <div className={`fixed inset-0 ${entered ? "touch-pan-y" : "touch-none"}`} aria-hidden>
        <Canvas
          dpr={sphereConfig.dpr}
          camera={{ fov: cameraConfig.fov, near: 0.05, far: 100 }}
          gl={{ antialias: true, powerPreference: "high-performance" }}
          frameloop={still ? "demand" : "always"}
        >
          <color attach="background" args={[background]} />
          <FrameHook onFrame={onFrame} onDraw={onDraw} />
          <Framing swipes={swipes} still={still} introRef={introRef} />
          <Floor still={still} introRef={introRef} aboutRef={aboutRef} />
          <FloorNotes still={still} introRef={introRef} aboutRef={aboutRef} />
          <CentreFog still={still} introRef={introRef} aboutRef={aboutRef} />
          {geometry && <Balls geometry={geometry} still={still} introRef={introRef} aboutRef={aboutRef} swipes={swipes} />}
        </Canvas>
      </div>

      {/* The title's slide-in (Landing.module.css), then the two choices; both fade out on the way in. */}
      <div className={`fixed inset-0 flex flex-col items-center justify-center px-6 font-sans text-white ${entered ? "pointer-events-none" : ""}`} aria-hidden={entered}>
        <h1 ref={title} className={`flex text-6xl font-bold transition-opacity duration-1000 ${entered ? "opacity-0" : ""}`}>
          <span className={landing.slideIn}>STEV</span>
          <span className={`${landing.slideIn} ml-2`}>.LIU</span>
        </h1>
        <nav aria-label="Choose a version of the site" className={`${landing.choices} mt-12`}>
          <div className={`flex flex-col gap-3 transition-opacity duration-300 sm:flex-row sm:gap-4 ${entered ? "opacity-0" : ""}`}>
            <button type="button" onClick={onView25d} disabled={!rest || entered} className={`${button} text-white hover:bg-white hover:text-black`}>
              View in 2.5D
            </button>
            {/* In the lobby monitor's font (Chakra Petch): a taste of the 3D site. */}
            <Link href={VIEW_3D_HREF} tabIndex={entered ? -1 : undefined} className={`${button} ${monitorSans.className} bg-white text-black hover:bg-black hover:text-white`}>
              View in 3D
            </Link>
          </div>
        </nav>
      </div>

      {/* The About text: always laid out (the dots aim at its words), shown once they've landed. */}
      <AboutText ref={aboutText} shown={onAbout} />
      {/* The 2.5D site's section index, top centre, once the camera has walked in. */}
      <ScrollIndex visible={entered} current={section} onSelect={onSelect} />
      {/* The floor notes, for screen readers (on screen they're painted on the floor). */}
      {entered && !onAbout && <p className="sr-only">{notesText(input)}</p>}
    </div>
  );
}
