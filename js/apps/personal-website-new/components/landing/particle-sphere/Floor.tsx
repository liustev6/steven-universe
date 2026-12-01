'use client';

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  WebGLRenderTarget,
} from "three";
import { f, PERLIN, TO_SRGB, vec3 } from "./glsl-common";
import { clearAmount, readingAmount, type About, type Intro } from "./morph";
import { sphereConfig } from "./sphere-config";

const { floor } = sphereConfig;

/** The texture covers this many metres square around the sphere (faded to dark well before its edge), baked at this many px. */
const EXTENT = 40;
const BAKE_PX = 1024;
/** Damp patches: noise (scale, detail, roughness) mapped to brightness ×0.7 (darker) .. ×1.35 (lighter). */
const PATCHES = { scale: 0.5, octaves: 6, roughness: 0.6, from: [0.35, 0.65], to: [0.7, 1.35] };
/** A fine grain stretched toward the camera (×6 across, ×0.15 along), brightness ×0.75 .. ×1.25. */
const GRAIN = { scale: 4, stretch: [6, 0.15] };
/** Fades into the background with distance from the camera (per metre). */
const FADE = 0.12;

const srgbToLinear = (c: readonly number[]) => c.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
const hexToSrgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
/** The page's background: the far floor fades into it, so there's no horizon line. */
const background = srgbToLinear(hexToSrgb(sphereConfig.background));

/**
 * Blender's Noise Texture (fBM, normalised): `octaves` layers of Perlin, each `roughness` as strong
 * and twice as fine as the last, 0..1 around 0.5.
 */
const fbm = (name: string, octaves: number, roughness: number) => /* glsl */ `
float ${name}(vec3 p) {
  float sum = 0.0, amp = 1.0, total = 0.0;
  for (int i = 0; i < ${octaves}; i++) { sum += cnoise(p) * amp; total += amp; amp *= ${f(roughness)}; p *= 2.0; }
  return 0.5 + 0.5 * sum / total;
}
`;

/** Drawn once at load: the damp patches over the floor, as brightness ×0.7..×1.35 (stored halved). */
const bakeFragment = /* glsl */ `
varying vec2 vUv;
${PERLIN}
${fbm("patchNoise", PATCHES.octaves, PATCHES.roughness)}
void main() {
  vec2 p = (vUv - 0.5) * ${f(EXTENT)};   // metres on the floor
  float n = patchNoise(vec3(p * ${f(PATCHES.scale)}, 0.0));
  float b = mix(${f(PATCHES.to[0])}, ${f(PATCHES.to[1])}, smoothstep(${f(PATCHES.from[0])}, ${f(PATCHES.from[1])}, n));
  gl_FragColor = vec4(b * 0.5, 0.0, 0.0, 1.0);
}
`;

const floorVertex = /* glsl */ `
varying vec2 vLocal;
varying float vDistance;
void main() {
  vLocal = position.xy;  // metres on the floor, centred under the sphere
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  vDistance = length(view.xyz);
  gl_Position = projectionMatrix * view;
}
`;

/**
 * Each frame: the baked patches, a fine streaky grain (live, faded out where it would be finer
 * than a pixel), the light pool under the sphere and the reading light in front of it, and the
 * fade into the dark.
 */
const floorFragment = /* glsl */ `
uniform sampler2D uPatches;
uniform float uReading;
uniform float uClear;  // Home → About: the whole floor fades into the background
varying vec2 vLocal;
varying float vDistance;
${PERLIN}
${TO_SRGB}
${fbm("grainNoise", 2, 0.5)}
void main() {
  float patches = texture2D(uPatches, vLocal / ${f(EXTENT)} + 0.5).r * 2.0;
  vec2 q = vLocal * vec2(${f(GRAIN.stretch[0])}, ${f(GRAIN.stretch[1])}) * ${f(GRAIN.scale)};
  float fine = 1.0 - smoothstep(0.4, 1.0, max(fwidth(q.x), fwidth(q.y)));  // no shimmer far away
  float grain = 1.0 + (grainNoise(vec3(q, 0.0)) - 0.5) * 0.5 * fine;
  float texture = patches * grain;
  float fade = exp(-vDistance * ${f(FADE)});
  float pool = exp(-pow(length(vLocal) / ${f(floor.pool.radius)}, 2.0)) * texture * ${f(floor.pool.strength)};
  // The reading light, in front of the sphere (the plane's local y is the floor's −z).
  vec2 r = vec2(vLocal.x / ${f(floor.reading.radius[0])}, (-vLocal.y - ${f(floor.reading.centreZ)}) / ${f(floor.reading.radius[1])});
  pool += exp(-dot(r, r)) * texture * ${f(floor.reading.strength)} * uReading;
  vec3 c = mix(${vec3(background)}, ${vec3(srgbToLinear(floor.colour))} * texture, fade) + ${vec3(srgbToLinear(floor.pool.colour))} * pool;
  gl_FragColor = vec4(toSRGB(mix(c, ${vec3(background)}, uClear)), 1.0);
}
`;

/**
 * The floor under the sphere, ported from Blender's "Ground | Dark floor with light
 * pool": a plane `floor.y` below the sphere. The damp patches never change, so they're drawn once
 * into a small image (1 byte a pixel, mipmapped so the far floor doesn't shimmer).
 */
export default function Floor({ still, introRef, aboutRef }: { still: boolean; introRef: RefObject<Intro>; aboutRef: RefObject<About> }) {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const target = useMemo(
    () =>
      new WebGLRenderTarget(BAKE_PX, BAKE_PX, {
        format: RedFormat,
        depthBuffer: false,
        generateMipmaps: true,
        minFilter: LinearMipmapLinearFilter,
        magFilter: LinearFilter,
        wrapS: RepeatWrapping,
        wrapT: RepeatWrapping,
        anisotropy: gl.capabilities.getMaxAnisotropy(),  // sharp at the floor's low angle
      }),
    [gl],
  );
  const material = useMemo(
    () => new ShaderMaterial({ vertexShader: floorVertex, fragmentShader: floorFragment, uniforms: { uPatches: { value: target.texture }, uReading: { value: 0 }, uClear: { value: 0 } } }),
    [target],
  );

  // The reading light comes up at the end of the walk in (with the notes).
  const mesh = useRef<Mesh<PlaneGeometry, ShaderMaterial>>(null);
  useFrame(() => {
    if (!mesh.current) return;
    const u = mesh.current.material.uniforms;
    u.uReading.value = readingAmount(introRef.current, still);
    u.uClear.value = clearAmount(aboutRef.current);
  });

  // Draw the patches once, then let the floor show.
  useEffect(() => {
    const bake = new ShaderMaterial({
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: bakeFragment,
    });
    const quad = new Mesh(new PlaneGeometry(2, 2), bake);
    const scene = new Scene();
    scene.add(quad);
    const previous = gl.getRenderTarget();
    gl.setRenderTarget(target);
    gl.render(scene, new OrthographicCamera());
    gl.setRenderTarget(previous);
    quad.geometry.dispose();
    bake.dispose();
    invalidate();
    return () => {
      target.dispose();
      material.dispose();
    };
  }, [gl, target, material, invalidate]);

  return (
    <mesh ref={mesh} rotation-x={-Math.PI / 2} position-y={floor.y} material={material} renderOrder={-1}>
      <planeGeometry args={[EXTENT, EXTENT]} />
    </mesh>
  );
}
