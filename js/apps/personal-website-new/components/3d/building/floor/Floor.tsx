'use client';

import { useEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { rememberFloorScene } from "../common/floorCache";
import type { FloorConfig, FloorId } from "./floors";
import { useButtons, useSurface, type Surface } from "../common/interaction";
import { Host } from "./Host";
import { buildingConfig } from "../common/buildingConfig";
import { prepareGlb } from "../common/prepareGlb";
import { ProjectorBeam } from "./about-me/ProjectorBeam";
import { NeonLoop } from "./my-server/NeonLoop";
import { SpinningChair } from "./SpinningChair";
import { useWelcomeBoard } from "./lobby/useWelcomeBoard";
import { CLASSIC_HREF, GITHUB_REPO, type Tile, type TileId } from "./lobby/welcomeBoard";

const { welcomeBoard } = buildingConfig;

/** What the welcome board's tiles say when pointed at. */
const tileHint = (tile: Tile) => (tile.id === "guide" ? `${tile.label} (coming soon)` : tile.label);

/** What a welcome-board tile does. */
function runTile(id: TileId) {
  if (id === "classic") window.location.assign(CLASSIC_HREF);
  else if (id === "github") window.open(GITHUB_REPO, "_blank", "noopener,noreferrer");
}

/**
 * One floor of the building: its GLB moved into place, its call button, and its extras (the
 * welcome board and the host on the lobby, the projector beam in the theatre, the server room's
 * turning neon). Mounted while it's
 * the floor you're on; unmounting takes all of it away, buttons included.
 *
 * It suspends while its files download, so wrap it in its own Suspense: the lift stays up round
 * it. `onLoaded` / `onUnloaded` tell the building when it's ready (the doors can open).
 */
export function Floor({
  floor,
  hover,
  onLoaded,
  onUnloaded,
}: {
  floor: FloorConfig;
  hover: boolean;
  onLoaded: (id: FloorId) => void;
  onUnloaded: (id: FloorId) => void;
}) {
  const gltf = useGLTF(floor.asset);
  // three.js objects are read through get() so they're mutated outside React's render.
  const get = useThree((s) => s.get);
  prepareGlb(gltf.scene, {
    maxAnisotropy: get().gl.capabilities.getMaxAnisotropy(),
    glbLights: floor.lighting.glbLights,
    hidden: floor.hidden,
    shadowOnly: floor.shadowOnly,
    shadowLights: floor.shadowLights,
  });
  useButtons(gltf.scene, floor.interactables);

  // The lobby's welcome board: drawn live on its wall screen, its tiles clickable.
  const board = useWelcomeBoard(
    floor.welcomeBoard ? gltf.scene : null,
    hover ? welcomeBoard.pixelRatio.mouse : welcomeBoard.pixelRatio.touch,
  );
  const boardMesh = useMemo(
    () => (floor.welcomeBoard ? (gltf.scene.getObjectByName(welcomeBoard.mesh) ?? null) : null),
    [floor.welcomeBoard, gltf.scene],
  );
  const boardSurface = useMemo<Surface>(
    () => ({
      hit(e) {
        const tile = board.tileAt(e);
        return tile ? { key: tile.id, label: tileHint(tile), activate: () => runTile(tile.id) } : null;
      },
      setHovered: (key) => board.setHovered(key as TileId | null),
    }),
    [board],
  );
  useSurface(boardMesh, boardSurface);

  useEffect(() => {
    rememberFloorScene(floor.id, gltf.scene);
    onLoaded(floor.id);
    return () => onUnloaded(floor.id);
  }, [floor.id, gltf.scene, onLoaded, onUnloaded]);

  return (
    <>
      <primitive object={gltf.scene} position={floor.offset} />
      {floor.beam && (
        <group position={floor.offset}>
          <ProjectorBeam root={gltf.scene} beam={floor.beam} />
        </group>
      )}
      {floor.host && <Host placement={floor.host} offset={floor.offset} />}
      {floor.neon && <NeonLoop root={gltf.scene} neon={floor.neon} />}
      {floor.spinningChairs?.map((name) => <SpinningChair key={name} root={gltf.scene} name={name} />)}
    </>
  );
}
