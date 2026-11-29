'use client';

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import {
  AdditiveBlending,
  Box3,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Matrix4,
  ShaderMaterial,
  Vector3,
  type Mesh,
  type Object3D,
} from "three";

export type BeamConfig = {
  /** The projector's lens: the beam starts at its centre. */
  lens: string;
  /** What the beam lands on: it ends at this mesh's rectangle (the screen). */
  screen: string;
  /** Light colour (linear RGB), as the Blender spot. */
  color: [number, number, number];
  /** How bright the haze glows at the lens. */
  intensity: number;
  /** Metres over which the glow fades to about a third, from the lens towards the screen. */
  falloff: number;
};

/**
 * A projector's beam, as light in haze: a soft, glowing pyramid from the lens to the screen's
 * corners. Blender draws it with a volume (haze) the web can't have; this fakes the look with one
 * additive mesh, shaded like the usual volumetric-cone trick: brightest at the lens, fading towards
 * the screen, soft at its outline, with a slow drift of dust, and fading out near the camera so
 * walking into it doesn't pop.
 *
 * The shape is read from the GLB (`lens`, `screen`), so it follows the projector and the screen
 * when they move in Blender. Costs one draw call and a few triangles; nothing else.
 */
export function ProjectorBeam({ root, beam }: { root: Object3D; beam: BeamConfig }) {
  const geometry = useMemo(() => beamGeometry(root, beam), [root, beam]);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          uColor: { value: new Color().setRGB(...beam.color) },
          uIntensity: { value: beam.intensity },
          uFalloff: { value: beam.falloff },
          uTime: { value: 0 },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
        toneMapped: false,
      }),
    [beam],
  );

  const mesh = useRef<Mesh>(null);

  useFrame((_, delta) => {
    if (mesh.current) (mesh.current.material as ShaderMaterial).uniforms.uTime.value += delta;
  });

  if (!geometry) return null;
  // Not clickable: it's light, and it mustn't hide the buttons behind it.
  return <mesh ref={mesh} geometry={geometry} material={material} renderOrder={1} raycast={() => null} />;
}

/** The pyramid's four sides, in `root`'s coordinates, or null if the GLB lacks the nodes. */
function beamGeometry(root: Object3D, beam: BeamConfig) {
  const lensNode = root.getObjectByName(beam.lens);
  const screenNode = root.getObjectByName(beam.screen);
  if (!lensNode || !screenNode) {
    console.warn(`Projector beam: "${beam.lens}" or "${beam.screen}" is missing from the GLB`);
    return null;
  }
  root.updateMatrixWorld(true);
  const toRoot = new Matrix4().copy(root.matrixWorld).invert();
  const lens = new Box3().setFromObject(lensNode).applyMatrix4(toRoot).getCenter(new Vector3());
  const screen = new Box3().setFromObject(screenNode).applyMatrix4(toRoot);

  // The far end: the screen's rectangle (it's a flat, upright plane facing the lens).
  const z = (screen.min.z + screen.max.z) / 2;
  const far = [
    new Vector3(screen.min.x, screen.min.y, z),
    new Vector3(screen.max.x, screen.min.y, z),
    new Vector3(screen.max.x, screen.max.y, z),
    new Vector3(screen.min.x, screen.max.y, z),
  ];
  // The near end: a small aperture at the lens, the screen's shape scaled down (a point would
  // make the sides meet in a seam).
  const centre = new Vector3().addVectors(screen.min, screen.max).multiplyScalar(0.5).setZ(z);
  const near = far.map((corner) => corner.clone().sub(centre).multiplyScalar(0.015).add(lens));

  // Each side's outward normal, then each corner's: the average of the two sides meeting there.
  // Interpolated across a side, the normal turns smoothly round the beam, as a cone's does: with
  // flat sides, the brightness (which depends on it) would jump at each edge and draw lines.
  const sideNormal = [0, 1, 2, 3].map((i) => {
    const j = (i + 1) % 4;
    return new Vector3().subVectors(near[j], near[i]).cross(new Vector3().subVectors(far[i], near[i])).normalize();
  });
  const cornerNormal = [0, 1, 2, 3].map((i) => new Vector3().addVectors(sideNormal[(i + 3) % 4], sideNormal[i]).normalize());

  const position: number[] = [];
  const normal: number[] = [];
  const distance: number[] = [];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    // Two triangles per side, from corner i to corner j; `distance` from the lens.
    for (const [p, k] of [[near[i], i], [near[j], j], [far[j], j], [near[i], i], [far[j], j], [far[i], i]] as const) {
      position.push(p.x, p.y, p.z);
      normal.push(cornerNormal[k].x, cornerNormal[k].y, cornerNormal[k].z);
      distance.push(p.distanceTo(lens));
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normal, 3));
  geometry.setAttribute("lensDistance", new Float32BufferAttribute(distance, 1));
  return geometry;
}

const VERTEX = /* glsl */ `
  attribute float lensDistance;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vLensDistance;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vLensDistance = lensDistance;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uFalloff;
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vLensDistance;

  // Value noise, for the dust: cheap, smooth, no texture.
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }

  void main() {
    vec3 toCamera = cameraPosition - vWorld;
    // Looking through the middle of the beam you see more haze than at its outline, where the
    // surface turns edge-on: brightness follows how squarely the surface faces you, so the
    // outline fades out softly.
    float facing = pow(abs(dot(normalize(vNormal), normalize(toCamera))), 2.0);
    // A glow round the lens, and a much fainter shaft on towards the screen.
    float along = exp(-vLensDistance / uFalloff) + 0.04 * exp(-vLensDistance / (4.0 * uFalloff));
    float nearCamera = smoothstep(0.25, 1.2, length(toCamera));
    float dust = 0.8 + 0.4 * noise(vWorld * 2.5 + vec3(0.0, uTime * 0.06, uTime * 0.03));
    float glow = uIntensity * along * facing * nearCamera * dust;
    gl_FragColor = vec4(uColor, glow);
    #include <colorspace_fragment>
  }
`;
