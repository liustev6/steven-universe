'use client';

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { CanvasTexture, SRGBColorSpace, type Mesh, type MeshStandardMaterial, type Object3D } from "three";
import { buildingConfig } from "../../common/buildingConfig";
import { mono, sans } from "@/app/_shared/fonts";
import { tileAtUv, type Tile, type TileId } from "./welcomeBoard";
import { loadBoardFonts, WelcomeBoardPainter } from "./welcomeBoardPainter";

const { welcomeBoard, render, interaction } = buildingConfig;
const FONTS = { sans: sans.style.fontFamily, mono: mono.style.fontFamily };

/**
 * Puts the live welcome board on the lobby's wall screen: the painter's canvas replaces the
 * screen material's emission (the baked image in the GLB shows until the fonts have loaded), and
 * is redrawn when the second turns over or the hovered tile changes.
 *
 * Returns how to find the tile under a pointer event, and to highlight one. Without a scene (a
 * floor with no board), it does nothing and finds no tiles.
 */
export function useWelcomeBoard(scene: Object3D | null, pixelRatio: number) {
  const get = useThree((s) => s.get);
  const live = useRef<{
    painter: WelcomeBoardPainter;
    texture: CanvasTexture;
    second: number;
    dirty: boolean;
  } | null>(null);
  const hovered = useRef<TileId | null>(null);

  useEffect(() => {
    if (!scene) return; // this floor has no board
    const mesh = scene.getObjectByName(welcomeBoard.mesh) as Mesh | undefined;
    const material = mesh?.material as MeshStandardMaterial | undefined;
    if (!material) {
      console.warn(`Welcome board: no "${welcomeBoard.mesh}" mesh in the lobby GLB`);
      return;
    }
    const baked = material.emissiveMap;
    let texture: CanvasTexture | null = null;
    let cancelled = false;
    loadBoardFonts(FONTS).then(() => {
      if (cancelled) return;
      const painter = new WelcomeBoardPainter(FONTS, pixelRatio);
      texture = new CanvasTexture(painter.canvas);
      texture.flipY = false; // glTF UVs: v = 0 is the top, as the canvas's first row
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = Math.min(render.textureAnisotropy, get().gl.capabilities.getMaxAnisotropy());
      material.emissiveMap = texture;
      live.current = { painter, texture, second: -1, dirty: true };
    });
    return () => {
      cancelled = true;
      live.current = null;
      material.emissiveMap = baked;
      texture?.dispose();
    };
  }, [scene, pixelRatio, get]);

  useFrame(() => {
    const board = live.current;
    if (!board) return;
    const second = Math.floor(Date.now() / 1000);
    if (second === board.second && !board.dirty) return;
    board.second = second;
    board.dirty = false;
    board.painter.paint({ now: new Date(second * 1000), hovered: hovered.current });
    board.texture.needsUpdate = true;
  });

  return useMemo(
    () => ({
      /** The tile under the pointer, if the hit is on the board and within its reach. */
      tileAt(e: ThreeEvent<PointerEvent | MouseEvent>): Tile | null {
        if (e.object.name !== welcomeBoard.mesh || !e.uv || e.distance > interaction.maxReach) return null;
        return tileAtUv(e.uv.x, e.uv.y);
      },
      setHovered(id: TileId | null) {
        if (hovered.current === id) return;
        hovered.current = id;
        if (live.current) live.current.dirty = true;
      },
    }),
    [],
  );
}
