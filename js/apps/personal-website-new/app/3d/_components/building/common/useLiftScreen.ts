'use client';

import { useEffect, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { CanvasTexture, SRGBColorSpace, type Mesh, type MeshStandardMaterial, type Object3D } from "three";
import { buildingConfig } from "./buildingConfig";
import { mono, sans } from "@/app/_shared/fonts";
import { LiftScreenPainter, loadLiftScreenFonts, type LiftScreenState } from "./liftScreenPainter";

const FONTS = { sans: sans.style.fontFamily, mono: mono.style.fontFamily };
/** The material the screen and its button meshes share in shell.glb. */
const SCREEN_MATERIAL = "Lift screen display";
/** Repaints per second while something on it moves (the ride); otherwise only on a change. */
const ANIMATED_FPS = 15;

/** What on the screen would look different: repaint when this changes. */
const keyOf = (s: LiftScreenState) =>
  `${s.current}|${s.target}|${s.phase}|${s.doors}|${Math.round(s.ride * 100)}|${Math.round(s.loading * 100)}|${s.floors.map((f) => f.built).join()}`;

/**
 * Puts the live control screen on the lift's screen: the painter's canvas replaces the emission of
 * every mesh using the screen's material (the screen, and the button meshes over it, each showing
 * its own patch). It's repainted from `stateRef` when what it shows changes; the baked image in the
 * GLB shows until the fonts have loaded.
 */
export function useLiftScreen(shell: Object3D, stateRef: RefObject<LiftScreenState | null>) {
  const get = useThree((s) => s.get);
  const live = useRef<{ painter: LiftScreenPainter; texture: CanvasTexture; key: string; lastPaint: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let texture: CanvasTexture | null = null;
    const swapped: { material: MeshStandardMaterial; baked: MeshStandardMaterial["emissiveMap"] }[] = [];
    loadLiftScreenFonts(FONTS).then(() => {
      if (cancelled) return;
      const painter = new LiftScreenPainter(FONTS);
      texture = new CanvasTexture(painter.canvas);
      texture.flipY = false; // glTF UVs: v = 0 is the top, as the canvas's first row
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = Math.min(buildingConfig.render.textureAnisotropy, get().gl.capabilities.getMaxAnisotropy());
      // Buttons have their own (cloned) material for their hover glow: swap those too.
      shell.traverse((o) => {
        const material = (o as Mesh).material as MeshStandardMaterial | undefined;
        if (!(o as Mesh).isMesh || material?.name !== SCREEN_MATERIAL || !texture) return;
        swapped.push({ material, baked: material.emissiveMap });
        material.emissiveMap = texture;
      });
      live.current = { painter, texture, key: "", lastPaint: 0 };
    });
    return () => {
      cancelled = true;
      live.current = null;
      for (const { material, baked } of swapped) material.emissiveMap = baked;
      texture?.dispose();
    };
  }, [shell, get]);

  useFrame(({ clock }) => {
    const screen = live.current;
    const state = stateRef.current;
    if (!screen || !state) return;
    const t = clock.elapsedTime;
    const key = keyOf(state);
    const animated = state.phase !== "idle";
    const due = animated && t - screen.lastPaint >= 1 / ANIMATED_FPS;
    if (key === screen.key && !due) return;
    screen.key = key;
    screen.lastPaint = t;
    screen.painter.paint(state, t);
    screen.texture.needsUpdate = true;
  });
}
