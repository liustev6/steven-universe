'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Canvas, events as pointerEvents, useFrame, useThree } from "@react-three/fiber";
import { PerformanceMonitor, useGLTF, useProgress } from "@react-three/drei";
import { AgXToneMapping } from "three";
import { useInputDevice, useIsPortrait } from "@/app/_shared/hooks/useInputDevice";
import { BuildingLighting } from "./common/BuildingLighting";
import { ColliderDebug } from "./common/ColliderDebug";
import type { DoorAutomation } from "./common/doorAutomation";
import type { DoorController } from "./common/doorController";
import { Floor } from "./floor/Floor";
import { disposeFloor, FloorCache } from "./common/floorCache";
import { FloorManager, type FloorEffect } from "./common/floorManager";
import { collidersFor, floorByNumber, floorByRoute, FLOORS, LIFT_FLOORS, type FloorId } from "./floor/floors";
import { Interactive } from "./common/interaction";
import { NO_MOVE, type MoveInput } from "./common/joystick";
import { Lift } from "./common/Lift";
import type { LiftScreenState } from "./common/liftScreenPainter";
import { MoveHint } from "./common/MoveHint";
import { buildingConfig, type InteractionAction } from "./common/buildingConfig";
import { PlayerControls, spawnPose, startPose, type PlayerHandle } from "./common/PlayerControls";
import { RotatePrompt } from "./common/RotatePrompt";
import { TouchJoystick } from "./common/TouchJoystick";
import { CLASSIC_HREF, GITHUB_REPO } from "./floor/lobby/welcomeBoard";
import MusicHint from "@/app/_shared/sound/MusicHint";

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

const now = () => performance.now() / 1000;

/**
 * Covers the building until the first floor is ready to enter (see SceneReady), and takes the
 * clicks meanwhile, so nothing can be pressed or captured in a half-loaded room.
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
 * Mounted once the lift and the first floor have loaded: compiles every shader the scene needs
 * (off the main thread where the browser can), so the first frame you see is complete, without a
 * stutter, then reports the building ready to enter.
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

/** Every lift button, 1–6, with its floor's name (built or still to come). */
const SCREEN_FLOORS: LiftScreenState["floors"] = LIFT_FLOORS;

/**
 * Runs the floor manager every frame: carries out what it asks (the doors, moving the player, the
 * car's tremble), keeps the lift's screen up to date, and tells React when the floor shown or the
 * fade changes.
 */
function Director({
  manager,
  apply,
  doorRef,
  playerRef,
  busyRef,
  screenRef,
  loadingRef,
  loaded,
  onShown,
  onFade,
}: {
  manager: FloorManager;
  apply: (effects: FloorEffect[]) => void;
  doorRef: React.RefObject<DoorController | null>;
  playerRef: React.RefObject<PlayerHandle | null>;
  busyRef: React.RefObject<boolean>;
  screenRef: React.RefObject<LiftScreenState | null>;
  /** 0–1: how far the files downloading now have got. */
  loadingRef: React.RefObject<number>;
  loaded: React.RefObject<Set<FloorId>>;
  onShown: (floor: FloorId) => void;
  onFade: (on: boolean) => void;
}) {
  const last = useRef({ shown: manager.shown, fade: false });
  const [cache] = useState(() => {
    const c = new FloorCache(buildingConfig.ride.keepFloors);
    c.visit(manager.shown);
    return c;
  });
  useFrame(() => {
    const door = doorRef.current;
    const t = now();
    apply(manager.tick({ now: t, doorClosed: door ? door.closed : true, loaded: (f) => loaded.current.has(f) }));
    busyRef.current = manager.busy;
    const changing = manager.phase === "closing" || manager.phase === "riding";
    screenRef.current = {
      floors: SCREEN_FLOORS,
      current: FLOORS[changing ? manager.from : manager.shown].number,
      target: changing ? FLOORS[manager.target].number : null,
      phase: manager.phase === "closing" ? "closing" : manager.phase === "riding" ? "riding" : "idle",
      ride: manager.rideFraction(t),
      loading: loaded.current.has(manager.shown) ? 1 : loadingRef.current,
      doors: !door || door.closed ? "closed" : door.wantsOpen && door.slid >= buildingConfig.door.slideDistance - 1e-3 ? "open" : "moving",
    };
    if (playerRef.current) playerRef.current.shake = manager.riding ? buildingConfig.ride.shake : 0;
    if (manager.shown !== last.current.shown) {
      last.current.shown = manager.shown;
      onShown(manager.shown);
      // The floor you left is unmounting; one visited longer ago than that is freed.
      for (const old of cache.visit(manager.shown)) disposeFloor(FLOORS[old]);
    }
    const fade = manager.phase === "fadingOut" || manager.phase === "fadedOut";
    if (fade !== last.current.fade) {
      last.current.fade = fade;
      onFade(fade);
    }
  });
  return null;
}

/**
 * The 3D building, in the /3d layout: one canvas that stays up while you go between floors (the
 * pages, /3d/home and /3d/about-me, only name the floor and its title). The floor comes from the
 * address; the lift's floor buttons change the address and ride there.
 */
export default function Building() {
  const floor = floorByRoute(usePathname());
  return floor ? <BuildingFrom urlFloor={floor.id} /> : null;
}

function BuildingFrom({ urlFloor }: { urlFloor: FloorId }) {
  const { camera, player, render } = buildingConfig;
  const router = useRouter();
  /** The floor you came in on: where the building starts. */
  const [initial] = useState(urlFloor);
  const [manager] = useState(() => new FloorManager(initial, { minRide: buildingConfig.ride.minRide, fade: buildingConfig.ride.fade }));
  /** The floor shown now (follows the manager; see Director). */
  const [shown, setShown] = useState<FloorId>(initial);
  const floor = FLOORS[shown];
  const colliders = useMemo(() => collidersFor(floor), [floor]);
  /** The address as the page opened (?at=…, a debug start position). */
  const [start] = useState(() => startPose(FLOORS[initial], typeof window === "undefined" ? "" : window.location.search));

  // Entering: the lift and the first floor load, then their shaders compile, then you're in.
  const [liftLoaded, setLiftLoaded] = useState(false);
  const [firstFloorLoaded, setFirstFloorLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  const onLiftLoaded = useCallback(() => setLiftLoaded(true), []);
  /** Floors mounted and loaded right now (the doors open onto one only once it's in here). */
  const loaded = useRef(new Set<FloorId>());
  const onFloorLoaded = useCallback((id: FloorId) => {
    loaded.current.add(id);
    setFirstFloorLoaded(true);
  }, []);
  const onFloorUnloaded = useCallback((id: FloorId) => {
    loaded.current.delete(id);
  }, []);

  // Start downloading the first floor (and its host, if it has one) before the canvas exists; the
  // lift starts on import. A floor without a host never downloads it.
  useEffect(() => {
    useGLTF.preload(FLOORS[initial].asset);
    if (FLOORS[initial].host) useGLTF.preload(buildingConfig.assets.host);
  }, [initial]);

  const doorRef = useRef<DoorController | null>(null);
  const automationRef = useRef<DoorAutomation | null>(null);
  const playerRef = useRef<PlayerHandle | null>(null);
  const busyRef = useRef(false);
  const screenRef = useRef<LiftScreenState | null>(null);
  const loadingRef = useRef(1);
  const { progress } = useProgress();
  useEffect(() => {
    loadingRef.current = progress / 100;
  }, [progress]);
  const moveRef = useRef<MoveInput>(NO_MOVE);
  const [fade, setFade] = useState(false);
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

  /**
   * Open the lift door and hold it open a while before deciding to close (door.holdOpenSeconds):
   * for every open someone asked for (arriving, a call button, the lift's Open), not for walking
   * up to it.
   */
  const openAndHold = useCallback(() => {
    doorRef.current?.open();
    automationRef.current?.holdOpen(buildingConfig.door.holdOpenSeconds);
  }, []);

  /** Carry out what the floor manager asks: the doors and the player (React state follows in Director). */
  const apply = useCallback((effects: FloorEffect[]) => {
    for (const effect of effects) {
      const door = doorRef.current;
      if (effect.type === "closeDoor") door?.close();
      else if (effect.type === "openDoor") openAndHold(); // arrived, or pressed the floor you're on
      else if (effect.type === "snapDoorClosed") door?.snapClosed();
      else if (effect.type === "teleport") playerRef.current?.teleport(spawnPose(FLOORS[effect.floor]));
    }
    busyRef.current = manager.busy;
  }, [manager, openAndHold]);

  // The address changed: a lift button pushed it (the manager is already on its way), or back,
  // forward or a link did (ride if you're in the lift, fade if you're in a room).
  useEffect(() => {
    apply(manager.request(urlFloor, "url", playerRef.current?.inCar() ?? false, now()));
  }, [urlFloor, manager, apply]);

  /** Pointing at a floor button starts downloading that floor, so the ride is quick. */
  const onHoverAction = (action: InteractionAction) => {
    if (action.type !== "floor") return;
    const target = floorByNumber(action.floor);
    if (!target || target.id === manager.shown) return;
    useGLTF.preload(target.asset);
    if (target.host) useGLTF.preload(buildingConfig.assets.host);
  };

  const onAction = (action: InteractionAction) => {
    if (action.type === "door") {
      const door = doorRef.current;
      if (manager.busy || !door) return;
      // A call button toggles: it opens a door that's closed or closing.
      const opens = action.command === "open" || (action.command === "toggle" && !door.wantsOpen);
      if (opens) openAndHold();
      else door[action.command]();
      return;
    }
    const target = floorByNumber(action.floor);
    if (!target) return;
    apply(manager.request(target.id, "lift", true, now()));
    if (target.id !== urlFloor) router.push(target.route, { scroll: false });
  };

  return (
    <div className="relative h-dvh w-full select-none overflow-hidden">
      <Canvas
        camera={{
          fov: camera.fov,
          near: camera.near,
          far: camera.far,
          position: [start.position.x, player.eyeHeight, start.position.z], // PlayerControls places it each frame
        }}
        dpr={[min, resolution]}
        // Shadow maps are only drawn for lights that cast shadows (the theatre's projector), so
        // having them on costs nothing on floors without one.
        shadows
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
        <BuildingLighting lighting={floor.lighting} doorRef={doorRef} />
        <Interactive hover={device === "mouse"} onHoverChange={setHoverLabel} onHoverAction={onHoverAction} onAction={onAction}>
          <Suspense fallback={null}>
            <Lift doorRef={doorRef} automationRef={automationRef} busyRef={busyRef} screenRef={screenRef} onLoaded={onLiftLoaded} />
          </Suspense>
          {/* Its own boundary, keyed by floor: a floor loading (behind shut doors) leaves the lift up. */}
          <Suspense key={floor.id} fallback={null}>
            <Floor floor={floor} hover={device === "mouse"} onLoaded={onFloorLoaded} onUnloaded={onFloorUnloaded} />
          </Suspense>
        </Interactive>
        <Director
          manager={manager}
          apply={apply}
          doorRef={doorRef}
          playerRef={playerRef}
          busyRef={busyRef}
          screenRef={screenRef}
          loadingRef={loadingRef}
          loaded={loaded}
          onShown={setShown}
          onFade={setFade}
        />
        {ready && <PlayerControls start={start} colliders={colliders} handleRef={playerRef} doorRef={doorRef} moveRef={moveRef} />}
        <ColliderDebug colliders={colliders} />
        {liftLoaded && firstFloorLoaded && !ready && <SceneReady onReady={onReady} />}
      </Canvas>

      <LoadingOverlay name={FLOORS[initial].name} ready={ready} />
      {/* Changing floor from a room (back/forward): a short fade to black and back. */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 bg-black transition-opacity ease-in-out ${fade ? "opacity-100" : "opacity-0"}`}
        style={{ transitionDuration: `${buildingConfig.ride.fade * 1000}ms` }}
      />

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

      {(device === "mouse" || !portrait) && (
        // With a mouse: how to walk (until the first step), then how to switch mouse mode from the
        // current one. Always (with touch, alone): the background music's on/off.
        <div className="pointer-events-none absolute right-4 top-4 flex items-stretch gap-2">
          {device === "mouse" && (
            <>
              <MoveHint />
              <p className="flex items-center rounded-lg bg-black/45 px-3 py-2 text-xs text-white/85 backdrop-blur">
                <kbd className="mr-1.5 rounded border border-white/30 px-1.5 py-0.5 font-sans">
                  {mouseCaptured ? "Esc" : "Click"}
                </kbd>
                {mouseCaptured ? "to release the mouse" : "to look around"}
              </p>
            </>
          )}
          <MusicHint />
        </div>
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
