'use client';

import { Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Canvas, events as pointerEvents, useThree } from "@react-three/fiber";
import { PerformanceMonitor, useGLTF, useProgress } from "@react-three/drei";
import { AgXToneMapping } from "three";
import { useInputDevice, useIsPortrait } from "@/hooks/useInputDevice";
import { ColliderDebug } from "./ColliderDebug";
import type { DoorController } from "./doorController";
import { floorByNumber, FLOORS, type FloorId } from "./floors";
import { NO_MOVE, type MoveInput } from "./joystick";
import { LobbyHost } from "./LobbyHost";
import { LobbyLighting } from "./LobbyLighting";
import { LobbyScene } from "./LobbyScene";
import { lobbyConfig } from "./lobbyConfig";
import { LIFT_ARRIVAL_PARAM, PlayerControls } from "./PlayerControls";
import { RotatePrompt } from "./RotatePrompt";
import { TouchJoystick } from "./TouchJoystick";
import { CLASSIC_HREF, GITHUB_REPO } from "./welcomeBoard";

/**
 * R3F's pointer events, except that while the mouse is captured (pointer lock) every raycast
 * goes through the screen centre, where the crosshair is: a locked mouse has no position.
 */
const crosshairEvents: typeof pointerEvents = (store) => ({
  ...pointerEvents(store),
  compute(event, state) {
    if (document.pointerLockElement === state.gl.domElement) state.pointer.set(0, 0);
    else state.pointer.set((event.offsetX / state.size.width) * 2 - 1, -(event.offsetY / state.size.height) * 2 + 1);
    state.raycaster.setFromCamera(state.pointer, state.camera);
  },
});

const subscribePointerLock = (onChange: () => void) => {
  document.addEventListener("pointerlockchange", onChange);
  return () => document.removeEventListener("pointerlockchange", onChange);
};

/**
 * Covers the floor until it's ready to enter (see SceneReady), and takes the clicks meanwhile, so
 * nothing can be pressed or captured in a half-loaded room.
 */
function LoadingOverlay({ name, ready }: { name: string; ready: boolean }) {
  const { progress } = useProgress();
  if (ready) return null;
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-background">
      <p className="text-sm uppercase tracking-[0.3em] text-white/60">
        {progress < 100 ? `Loading ${name} ${Math.round(progress)}%` : `Preparing ${name}`}
      </p>
    </div>
  );
}

/**
 * Rendered inside the same Suspense boundary as the floor's required assets, so it only mounts
 * once they've all loaded. It then compiles every shader the scene needs (off the main thread
 * where the browser can), so the first frame you see is complete, without a stutter, and reports
 * the floor ready.
 */
function SceneReady({ onReady }: { onReady: () => void }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    let cancelled = false;
    const { gl, scene, camera } = get();
    gl.compileAsync(scene, camera)
      .catch(() => {}) // a failed pre-compile only means shaders compile on first draw instead
      .then(() => requestAnimationFrame(() => !cancelled && onReady()));
    return () => {
      cancelled = true;
    };
  }, [get, onReady]);
  return null;
}

/**
 * A walkable floor of the 3D building, with the lift: a full-screen canvas. With a mouse: a hint,
 * and a crosshair while the mouse is captured. With touch: a walking stick in landscape, and a
 * prompt to turn the phone in portrait.
 *
 * Each floor is its own page; the lift's floor buttons go to the floor's page, arriving in the
 * lift (?via=lift).
 */
export default function LobbyExperience({ floorId }: { floorId: FloorId }) {
  const floor = FLOORS[floorId];
  const { camera, player, render } = lobbyConfig;
  const router = useRouter();
  /**
   * The address as the page opened (?via=lift, ?at=…), read before the effect below tidies it:
   * the canvas's contents render a moment after this component's effects have run.
   */
  const [search] = useState(() => (typeof window === "undefined" ? "" : window.location.search));
  /** The floor's required assets are loaded and its shaders compiled: you can enter. */
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);

  // Start downloading the floor (and its host, if it has one) before the canvas exists; the lift
  // starts on import. A floor without a host never downloads it.
  useEffect(() => {
    useGLTF.preload(floor.asset);
    if (floor.host) useGLTF.preload(lobbyConfig.assets.host);
  }, [floor.asset, floor.host]);
  const doorRef = useRef<DoorController | null>(null);
  const moveRef = useRef<MoveInput>(NO_MOVE);
  const device = useInputDevice();
  const portrait = useIsPortrait();
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);
  /**
   * 0–1, from the performance monitor: 1 renders at the device's full resolution, 0 at the
   * minimum. It steps down while the frame rate struggles and back up once it recovers.
   */
  const [quality, setQuality] = useState(1);
  const { min, [device]: max } = render.resolution;
  const resolution = min + quality * (max - min);
  const mouseCaptured = useSyncExternalStore(
    subscribePointerLock,
    () => document.pointerLockElement !== null,
    () => false,
  );

  // Arrived by lift: the start position has been read (PlayerControls), so drop ?via=lift from the
  // address, or a reload would put you back in the lift.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get(LIFT_ARRIVAL_PARAM[0]) !== LIFT_ARRIVAL_PARAM[1]) return;
    url.searchParams.delete(LIFT_ARRIVAL_PARAM[0]);
    window.history.replaceState(window.history.state, "", url);
  }, []);

  /** A floor button in the lift: this floor opens the door; another goes to its page. */
  const goToFloor = (n: number) => {
    const target = floorByNumber(n);
    if (!target) return;
    if (target.id === floor.id) doorRef.current?.open();
    else router.push(`${target.route}?${LIFT_ARRIVAL_PARAM[0]}=${LIFT_ARRIVAL_PARAM[1]}`);
  };

  return (
    <div className="relative h-dvh w-full select-none overflow-hidden">
      <Canvas
        camera={{
          fov: camera.fov,
          near: camera.near,
          far: camera.far,
          position: [floor.spawn.x, player.eyeHeight, floor.spawn.z], // PlayerControls places it each frame
        }}
        dpr={[min, resolution]}
        // Only floors with a shadow-casting light pay for shadow maps.
        shadows={(floor.shadowLights?.length ?? 0) > 0}
        events={crosshairEvents}
        gl={{ antialias: true, powerPreference: "high-performance" }}
        onCreated={({ gl }) => {
          gl.toneMapping = AgXToneMapping; // the view transform the scene was lit with in Blender
          gl.toneMappingExposure = render.exposure;
        }}
      >
        <color attach="background" args={[render.background]} />
        {/*
          The frame rate is averaged over one window of render.resolution.sampleMs: under minFps,
          quality steps 0.1 down; within 90% of the display's refresh rate (the fastest window
          seen), 0.1 up. Only real changes are acted on: the monitor also reports "incline" while
          already at full quality, which is why it's not used as a toggle.
        */}
        <PerformanceMonitor
          factor={1}
          step={0.1}
          ms={render.resolution.sampleMs}
          iterations={1}
          bounds={(refreshRate) => [render.resolution.minFps, refreshRate * 0.9]}
          onChange={({ factor }) => setQuality(Math.round(factor * 10) / 10)}
        />
        <LobbyLighting lighting={floor.lighting} doorRef={doorRef} />
        {/*
          One boundary for everything the floor needs: the floor's GLB, the lift, and the host where
          there is one. Nothing inside shows, and you can't walk, until all of it has loaded.
        */}
        <Suspense fallback={null}>
          <LobbyScene floor={floor} doorRef={doorRef} hover={device === "mouse"} onHoverChange={setHoverLabel} onFloor={goToFloor} />
          {floor.host && <LobbyHost />}
          <PlayerControls floor={floor} search={search} doorRef={doorRef} moveRef={moveRef} />
          <ColliderDebug floor={floor} />
          <SceneReady onReady={onReady} />
        </Suspense>
      </Canvas>

      <LoadingOverlay name={floor.name} ready={ready} />

      {/*
        The welcome board's links for keyboards and screen readers, which can't point at the wall
        screen: hidden until tabbed to.
      */}
      <nav
        aria-label="Lobby"
        className="sr-only flex gap-2 focus-within:not-sr-only focus-within:absolute focus-within:left-4 focus-within:top-4"
      >
        <a className="rounded-lg bg-black/70 px-3 py-2 text-sm text-white" href={CLASSIC_HREF}>
          Return to 2D site
        </a>
        <a className="rounded-lg bg-black/70 px-3 py-2 text-sm text-white" href={GITHUB_REPO} target="_blank" rel="noreferrer">
          View on GitHub
        </a>
      </nav>

      {device === "mouse" && (
        // How to switch mouse mode from the current one.
        <p className="pointer-events-none absolute right-4 top-4 flex items-center rounded-lg bg-black/45 px-3 py-2 text-xs text-white/85 backdrop-blur">
          <kbd className="mr-1.5 rounded border border-white/30 px-1.5 py-0.5 font-sans">
            {mouseCaptured ? "Esc" : "Click"}
          </kbd>
          {mouseCaptured ? "to release the mouse" : "to look around"}
        </p>
      )}
      {device === "touch" && !portrait && <TouchJoystick moveRef={moveRef} />}
      {device === "touch" && portrait && <RotatePrompt />}

      {/* The crosshair is for aiming a captured mouse; on touch you tap the button itself. */}
      {device === "mouse" && mouseCaptured && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/90 ring-1 ring-black/40" />
      )}
      {hoverLabel && (
        <div className="pointer-events-none absolute left-1/2 top-[calc(50%+18px)] -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-xs text-white/90 backdrop-blur">
          {hoverLabel}
        </div>
      )}
    </div>
  );
}
