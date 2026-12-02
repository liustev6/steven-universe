'use client';

import { useEffect, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Color, PMREMGenerator, type RectAreaLight } from "three";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { DoorController } from "./doorController";
import type { FloorLighting } from "../floor/floors";
import { BAY_FACE_Z, buildingConfig, type AreaLightConfig } from "./buildingConfig";

RectAreaLightUniformsLib.init();

/** Blender area-light watts → three.js luminance (nits-like), for a one-sided emitter. */
const luminance = ({ blenderWatts, width, height, scale = 1 }: AreaLightConfig) => (blenderWatts * scale) / (Math.PI * width * height);

/**
 * The light the GLBs can't carry: Blender's area lights (the floor's and the lift's), a fill
 * standing in for bounce light, and a studio environment for reflections. The GLB's own spot
 * lights come in with the floor.
 *
 * Area lights aren't blocked by walls on the web (no shadows), so the lift's light would shine
 * through the closed door into the room. It's on while you're in the car, and otherwise only as
 * far as the door is open, as a real door would let it out.
 */
export function BuildingLighting({ lighting, doorRef }: { lighting: FloorLighting; doorRef: RefObject<DoorController | null> }) {
  const { render, door: doorConfig } = buildingConfig;
  // three.js objects are read through get() so they're mutated outside React's render.
  const get = useThree((s) => s.get);
  const liftLights = useRef<RectAreaLight[]>([]);
  const lift: AreaLightConfig[] = render.liftLights;

  useFrame(({ camera }) => {
    const inCar = camera.position.z > BAY_FACE_Z;
    const open = Math.min(1, (doorRef.current?.slid ?? 0) / doorConfig.slideDistance);
    const on = inCar ? 1 : open;
    liftLights.current.forEach((l, i) => {
      l.intensity = luminance(lift[i]) * on;
    });
  });

  useEffect(() => {
    const { gl, scene } = get();
    const pmrem = new PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const env = pmrem.fromScene(room, 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = lighting.environmentIntensity;
    return () => {
      scene.environment = null;
      env.dispose();
      room.dispose();
      pmrem.dispose();
    };
  }, [get, lighting.environmentIntensity]);

  return (
    <>
      {/* One hemisphere light per direction, so the up/down balance is set by intensity alone. */}
      <hemisphereLight args={[lighting.bounceFill.color, "#000000", lighting.bounceFill.fromAbove]} />
      <hemisphereLight args={["#000000", lighting.bounceFill.color, lighting.bounceFill.fromBelow]} />
      {lighting.areaLights.map((light) => (
        <rectAreaLight
          key={light.name}
          name={light.name}
          args={[new Color().setRGB(...light.color), luminance(light), light.width, light.height]}
          position={light.position}
          ref={(l: RectAreaLight | null) => l?.lookAt(...light.target)}
        />
      ))}
      {lift.map((light, i) => (
        <rectAreaLight
          key={light.name}
          name={light.name}
          args={[new Color().setRGB(...light.color), luminance(light), light.width, light.height]}
          position={light.position}
          ref={(l: RectAreaLight | null) => {
            if (!l) return;
            l.lookAt(...light.target);
            liftLights.current[i] = l;
          }}
        />
      ))}
    </>
  );
}
