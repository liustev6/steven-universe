'use client';

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { LinearSRGBColorSpace, RepeatWrapping, type Material, type Mesh, type Object3D, type RectAreaLight, type Texture } from "three";
import { neonHue, neonTurn, type NeonLoopConfig } from "./neon";

/**
 * Turns floor 3's rainbow neon round the room (neon.ts): slides the tube's emissive map along
 * its U and recolours the area lights under it to match. The lights are the building's
 * (BuildingLighting), found by name once they're there.
 */
export function NeonLoop({ root, neon }: { root: Object3D; neon: NeonLoopConfig }) {
  // three.js objects are read through get() so they're mutated outside React's render.
  const get = useThree((s) => s.get);
  const map = useRef<Texture | null>(null);
  const lights = useRef<{ light: RectAreaLight; loopU: number }[]>([]);

  useEffect(() => {
    let found: Texture | null = null;
    root.traverse((o) => {
      const material = (o as Mesh).material as (Material & { emissiveMap?: Texture | null }) | undefined;
      if (!found && material?.name === neon.material && material.emissiveMap) found = material.emissiveMap;
    });
    const texture = found as Texture | null;
    if (texture) {
      texture.wrapS = RepeatWrapping; // the loop's start is mid-face: U runs past 1 there
      texture.needsUpdate = true;
    }
    map.current = texture;
    return () => {
      if (texture) texture.offset.x = 0;
      map.current = null;
      lights.current = [];
    };
  }, [root, neon.material]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (map.current) map.current.offset.x = -neonTurn(t, neon.lapSeconds);
    // The lights come with the floor's lighting; (re)find them when they're new.
    if (lights.current.length !== neon.lights.length || lights.current.some(({ light }) => !light.parent)) {
      const { scene } = get();
      lights.current = neon.lights.flatMap(({ name, loopU }) => {
        const light = scene.getObjectByName(name) as RectAreaLight | undefined;
        return light ? [{ light, loopU }] : [];
      });
    }
    for (const { light, loopU } of lights.current) {
      // Full colour (HSV value 1), as Blender's light colours are set: linear RGB.
      light.color.setHSL(neonHue(loopU, t, neon.lapSeconds), 1, 0.5, LinearSRGBColorSpace);
    }
  });

  return null;
}
