'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat, ShaderMaterial, UnsignedByteType, type Mesh, type PlaneGeometry } from "three";
import { useInputDevice } from "@/app/_shared/hooks/useInputDevice";
import { f } from "../glsl-common";
import { clearAmount, readingAmount, type About, type Intro } from "../morph";
import { sphereConfig } from "../sphere-config";
import { notesLayout, screenShape } from "./layout";
import { AREA, HEIGHT, loadNotesFont, paintNotes, WIDTH } from "./paint";

const { floor, notes } = sphereConfig;
const hexToSrgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const INK = hexToSrgb(notes.ink);

const vertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = vec2(uv.x, 1.0 - uv.y);  // the field's first row is the far edge
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * Ink from the distance field: solid inside the 0.5 line, with an edge one screen pixel soft
 * however near or far (fwidth), so it's crisp both up close and at a glance. Laid over the floor
 * as dark ink (blended normally): where the floor is lit it reads, where it's dark it disappears.
 */
const fragment = /* glsl */ `
uniform sampler2D uField;
uniform float uAmount;
varying vec2 vUv;
void main() {
  float d = texture2D(uField, vUv).r;
  float edge = max(fwidth(d) * 0.7, 1e-4);
  float ink = smoothstep(0.5 - edge, 0.5 + edge, d);
  if (ink <= 0.0) discard;
  gl_FragColor = vec4(${f(INK[0])}, ${f(INK[1])}, ${f(INK[2])}, ink * uAmount * ${f(notes.opacity)});
}
`;

/**
 * The notes written on the floor in front of the sphere (see layout.ts), painted once into a
 * distance-field texture and laid on the floor; repainted only when the screen changes shape or
 * the input changes (mouse ↔ touch). They appear with the reading light, as the camera's walk in
 * ends.
 */
export default function FloorNotes({ still, introRef, aboutRef }: { still: boolean; introRef: RefObject<Intro>; aboutRef: RefObject<About> }) {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const shape = useThree((s) => screenShape(s.size.width, s.size.height));
  const input = useInputDevice();
  const [texture, setTexture] = useState<DataTexture | null>(null);
  const material = useMemo(
    () => new ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: { uField: { value: null }, uAmount: { value: 0 } }, transparent: true, depthWrite: false }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);

  useEffect(() => {
    let cancelled = false;
    let made: DataTexture | null = null;
    loadNotesFont().then(() => {
      if (cancelled) return;
      made = new DataTexture(paintNotes(notesLayout(shape, input)), WIDTH, HEIGHT, RedFormat, UnsignedByteType);
      made.minFilter = LinearMipmapLinearFilter;
      made.magFilter = LinearFilter;
      made.generateMipmaps = true;
      made.anisotropy = gl.capabilities.getMaxAnisotropy(); // sharp at the floor's low angle
      made.unpackAlignment = 1;
      made.needsUpdate = true;
      material.uniforms.uField.value = made;
      setTexture(made);
      invalidate();
    });
    return () => {
      cancelled = true;
      made?.dispose();
    };
  }, [shape, input, gl, material, invalidate]);

  // In with the reading light, at the end of the walk in; out as the scene clears for About.
  const mesh = useRef<Mesh<PlaneGeometry, ShaderMaterial>>(null);
  useFrame(() => {
    if (mesh.current) mesh.current.material.uniforms.uAmount.value = readingAmount(introRef.current, still) * (1 - clearAmount(aboutRef.current));
  });

  if (!texture) return null;
  const [x0, x1] = AREA.x;
  const [z0, z1] = AREA.z;
  return (
    <mesh ref={mesh} rotation-x={-Math.PI / 2} position={[(x0 + x1) / 2, floor.y + 0.002, (z0 + z1) / 2]} material={material} renderOrder={0}>
      <planeGeometry args={[x1 - x0, z1 - z0]} />
    </mesh>
  );
}
