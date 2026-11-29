'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { DoubleSide, type Light, type Mesh, type MeshStandardMaterial, type Object3D, type SpotLight, type Texture } from "three";
import { DoorAutomation } from "./doorAutomation";
import { DoorController } from "./doorController";
import { floorByNumber, type FloorConfig } from "./floors";
import { findInteractable, pressTargetsFor } from "./interactables";
import { lobbyConfig, type Interactable, type InteractionAction } from "./lobbyConfig";
import { isPointerLocked, mouseUsesCrosshair } from "./PlayerControls";
import { ProjectorBeam } from "./ProjectorBeam";
import { useWelcomeBoard } from "./useWelcomeBoard";
import { CLASSIC_HREF, GITHUB_REPO, type Tile, type TileId } from "./welcomeBoard";

const { assets, door: doorConfig, interaction, render, player, welcomeBoard } = lobbyConfig;

useGLTF.preload(assets.shell);

/**
 * Everything clickable on a floor: the lift's buttons (the floor buttons named after the floors
 * that are built) and the floor's own, like its call button.
 */
function interactablesFor(floor: FloorConfig): Record<string, Interactable> {
  const items: Record<string, Interactable> = { ...lobbyConfig.interactables, ...floor.interactables };
  for (const [name, item] of Object.entries(lobbyConfig.interactables)) {
    if (item.action.type !== "floor") continue;
    const n = item.action.floor;
    const target = floorByNumber(n);
    items[name] = { ...item, label: target ? `Floor ${n} · ${target.name}` : `Floor ${n} (coming soon)` };
  }
  return items;
}

/** Buttons whose material is already their own (see giveOwnMaterial). */
const ownMaterial = new WeakSet<Object3D>();

/**
 * Give a button its own material, so its hover glow doesn't light up everything that shares it
 * (the floor buttons share the lift screen's material).
 */
function giveOwnMaterial(button: Object3D) {
  if (ownMaterial.has(button)) return;
  ownMaterial.add(button);
  button.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const material = (mesh.material as MeshStandardMaterial).clone();
    material.userData.baseEmissiveIntensity = material.emissiveIntensity;
    mesh.material = material;
  });
}

/** GLB scenes are cached and shared, so they're prepared once, not once per mount. */
const prepared = new WeakSet<Object3D>();

function prepare(
  root: Object3D,
  {
    maxAnisotropy,
    glbLights,
    hidden = [],
    shadowOnly = [],
    shadowLights = [],
  }: {
    maxAnisotropy: number;
    glbLights: boolean;
    hidden?: string[];
    shadowOnly?: string[];
    shadowLights?: string[];
  },
) {
  if (prepared.has(root)) return;
  prepared.add(root);
  const anisotropy = Math.min(render.textureAnisotropy, maxAnisotropy);
  // Blender-only meshes go entirely: hidden would still catch clicks.
  for (const name of hidden) root.getObjectByName(name)?.removeFromParent();
  if (shadowLights.length) {
    root.traverse((o) => {
      if ((o as Mesh).isMesh) o.receiveShadow = true;
    });
    for (const name of shadowOnly) {
      root.getObjectByName(name)?.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        // Not drawn, not clickable, but in the shadow map (from either side: it's a flat frame).
        const material = (mesh.material as MeshStandardMaterial).clone();
        material.colorWrite = false;
        material.depthWrite = false;
        material.side = DoubleSide;
        material.shadowSide = DoubleSide;
        mesh.material = material;
        mesh.castShadow = true;
        mesh.receiveShadow = false;
        mesh.raycast = () => {};
      });
    }
    for (const name of shadowLights) {
      root.getObjectByName(name)?.traverse((o) => {
        const spot = o as SpotLight;
        if (!spot.isSpotLight) return;
        spot.castShadow = true;
        spot.shadow.mapSize.set(1024, 1024);
        spot.shadow.camera.near = 0.05;
        spot.shadow.camera.far = 12;
        spot.shadow.bias = -0.0005;
      });
    }
  }
  root.traverse((o) => {
    if ((o as Light).isLight) {
      (o as Light).intensity *= render.glbLightScale;
      o.visible = glbLights; // an invisible light costs nothing: three.js leaves it out of the shaders
    }
    const material = (o as Mesh).material as MeshStandardMaterial | undefined;
    if ((o as Mesh).isMesh && material) {
      for (const value of Object.values(material)) {
        if ((value as Texture | null)?.isTexture) (value as Texture).anisotropy = anisotropy;
      }
    }
  });
}

function setGlow(target: Object3D, on: boolean) {
  target.traverse((o) => {
    const material = (o as Mesh).material as MeshStandardMaterial | undefined;
    if (!(o as Mesh).isMesh || !material || material.userData.baseEmissiveIntensity === undefined) return;
    const base = material.userData.baseEmissiveIntensity as number;
    material.emissiveIntensity = on ? base * interaction.hoverGlow : base;
  });
}

/** What the welcome board's tiles say when pointed at. */
const tileHint = (tile: Tile) => (tile.id === "guide" ? `${tile.label} (coming soon)` : tile.label);

/** What a welcome-board tile does. */
function runTile(id: TileId, onGuide?: () => void) {
  if (id === "classic") window.location.assign(CLASSIC_HREF);
  else if (id === "github") window.open(GITHUB_REPO, "_blank", "noopener,noreferrer");
  else onGuide?.();
}

/**
 * A floor (its GLB) and the lift (shell.glb), each moved into place, with the door controller,
 * the clickable buttons, and on the lobby the live welcome board on the wall screen.
 */
export function LobbyScene({
  floor: floorConfig,
  doorRef,
  hover,
  onHoverChange,
  onGuide,
  onFloor,
}: {
  floor: FloorConfig;
  doorRef: RefObject<DoorController | null>;
  /**
   * Track what the pointer is over (glow + label). Off for touch, which has no hover: without
   * hover handlers, R3F skips hit-testing on every finger move and only tests taps.
   */
  hover: boolean;
  onHoverChange: (label: string | null) => void;
  /** "Guide to explore" on the welcome board. */
  onGuide?: () => void;
  /** A floor button in the lift was pressed. */
  onFloor?: (n: number) => void;
}) {
  const shell = useGLTF(assets.shell);
  const floor = useGLTF(floorConfig.asset);
  const items = useMemo(() => interactablesFor(floorConfig), [floorConfig]);
  const pressTargets = useMemo(() => {
    const targets = pressTargetsFor(shell.scene, floor.scene, floorConfig.interactables);
    new Set(targets.values()).forEach(giveOwnMaterial);
    return targets;
  }, [shell.scene, floor.scene, floorConfig.interactables]);
  // three.js objects are read through get() so they're mutated outside React's render.
  const get = useThree((s) => s.get);
  const hovered = useRef<Object3D | null>(null);
  const hoveredTile = useRef<TileId | null>(null);
  const hoverLabel = useRef<string | null>(null);
  /** The last pointer was a mouse (aims with the crosshair) rather than touch (taps). */
  const usingMouse = useRef(true);
  /** The current press may click a button (not the click that captures the mouse). */
  const armed = useRef(false);
  const [automation] = useState(() => new DoorAutomation({ ...doorConfig, playerRadius: player.radius }));

  const maxAnisotropy = get().gl.capabilities.getMaxAnisotropy();
  // The shell is the same on every floor: prepared once (labels are looked up at hover time).
  prepare(shell.scene, { maxAnisotropy, glbLights: floorConfig.lighting.glbLights });
  prepare(floor.scene, {
    maxAnisotropy,
    glbLights: floorConfig.lighting.glbLights,
    hidden: floorConfig.hidden,
    shadowOnly: floorConfig.shadowOnly,
    shadowLights: floorConfig.shadowLights,
  });
  const board = useWelcomeBoard(
    floorConfig.welcomeBoard ? floor.scene : null,
    hover ? welcomeBoard.pixelRatio.mouse : welcomeBoard.pixelRatio.touch,
  );

  /** What's pointed at: a button (it glows) or a welcome-board tile (it lights up), or nothing. */
  const setHovered = (next: Object3D | null, tile: Tile | null = null) => {
    const prev = hovered.current;
    if (prev !== next) {
      if (prev) setGlow(prev, false);
      if (next) setGlow(next, true);
      hovered.current = next;
    }
    hoveredTile.current = tile?.id ?? null;
    board.setHovered(hoveredTile.current);
    const label = next ? items[next.name].label : tile ? tileHint(tile) : null;
    if (label !== hoverLabel.current) {
      hoverLabel.current = label;
      onHoverChange(label);
    }
  };

  useEffect(() => {
    const door = new DoorController(shell.scene, shell.animations, doorConfig);
    doorRef.current = door;
    return () => {
      door.dispose();
      doorRef.current = null;
    };
  }, [shell, doorRef]);

  useFrame(({ camera, events, gl }, delta) => {
    // Re-aim every frame while a mouse is aiming (captured, or dragging when capture is refused),
    // so walking with the keys updates what's under the crosshair or cursor, and its reach.
    // Once a captured mouse is released (Esc), nothing is aimed at.
    if (isPointerLocked(gl.domElement) || (usingMouse.current && !mouseUsesCrosshair())) events.update?.();
    else if (usingMouse.current && (hovered.current || hoveredTile.current)) setHovered(null);

    const door = doorRef.current;
    if (!door) return;
    const dt = Math.min(delta, 0.1);
    automation.update(dt, { x: camera.position.x, z: camera.position.z }, door);
    door.update(dt);
  });

  // Clear the glow if the scene unmounts while something is hovered.
  useEffect(
    () => () => {
      if (hovered.current) setGlow(hovered.current, false);
    },
    [],
  );

  /** The clickable object under the pointer, if it's within reach. */
  const pick = (e: ThreeEvent<PointerEvent | MouseEvent>) => {
    const target = findInteractable(e.object, pressTargets);
    return target && e.distance <= interaction.maxReach ? target : null;
  };

  const run = (action: InteractionAction) => {
    const door = doorRef.current;
    if (action.type === "door" && door) door[action.command]();
    else if (action.type === "floor") onFloor?.(action.floor);
  };

  // A mouse aims with the crosshair, so it only interacts while captured; touch (and a mouse the
  // browser won't capture) clicks buttons directly.
  const canAim = (e: ThreeEvent<PointerEvent>) =>
    e.pointerType !== "mouse" || !mouseUsesCrosshair() || isPointerLocked(get().gl.domElement);

  // Only the nearest hit counts (stopPropagation), so walls hide buttons behind them.
  const onPointerMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    usingMouse.current = e.pointerType === "mouse";
    if (!canAim(e)) return setHovered(null);
    const tile = board.tileAt(e);
    setHovered(tile ? null : pick(e), tile);
  };
  const onPointerOut = () => setHovered(null);
  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    usingMouse.current = e.pointerType === "mouse";
    armed.current = canAim(e);
  };
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (!armed.current) return; // the click that captured the mouse
    if (e.delta > interaction.clickTolerancePx) return; // that was a drag to look around
    const tile = board.tileAt(e);
    if (tile) return runTile(tile.id, onGuide);
    const target = pick(e);
    if (target) run(items[target.name].action);
  };

  return (
    <>
      <group
        onPointerMove={hover ? onPointerMove : undefined}
        onPointerOut={hover ? onPointerOut : undefined}
        onPointerDown={onPointerDown}
        onClick={onClick}
      >
        <primitive object={floor.scene} position={floorConfig.offset} />
        <primitive object={shell.scene} position={lobbyConfig.worldOffset} />
      </group>
      {floorConfig.beam && (
        // Outside the clickable group: light, not a thing to press.
        <group position={floorConfig.offset}>
          <ProjectorBeam root={floor.scene} beam={floorConfig.beam} />
        </group>
      )}
    </>
  );
}
