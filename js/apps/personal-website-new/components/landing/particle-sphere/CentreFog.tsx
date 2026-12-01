'use client';

import { useMemo, useRef, useState, type RefObject } from "react";
import { createPortal, useFrame, useThree } from "@react-three/fiber";
import { useFBO } from "@react-three/drei";
import { AdditiveBlending, HalfFloatType, Matrix4, Scene, Vector2, type ShaderMaterial } from "three";
import { f, PERLIN, TO_SRGB, vec3 } from "./glsl-common";
import { clearAmount, morphProgress, type About, type Intro } from "./morph";
import { sphereConfig } from "./sphere-config";

const { fog } = sphereConfig;

/** The fog's glow under the wisps, and its colour (linear). */
const HAZE = 0.12;
const COLOUR = [0.72, 0.82, 1.0];
/** Wisps: Blender's Noise Texture (scale 3, ~5 octaves, roughness 0.6, distortion 1.2), kept where it's above 0.5, full by 0.72. */
const NOISE = { scale: 3, octaves: 5, roughness: 0.6, distortion: 1.2 };
const WISPS = [0.5, 0.72];
/** Swirls once around the vertical axis, and drifts round a 0.35 m circle, per loop (s). */
const LOOP_SECONDS = 640 / 60;
const DRIFT = 0.35;
/** Samples along each ray through the fog, and its resolution (1/4, like EEVEE's 4 px volume tiles). */
const STEPS = 24;
const DOWNSCALE = 4;

/** The sphere the fog lives in, and the camera-facing square that covers it on screen. */
const RADIUS = fog.fade[1] + 0.02;
const QUAD = RADIUS * 2.6;

/** Both passes draw the same square, kept facing the camera at the sphere's centre. */
const billboardVertex = /* glsl */ `
varying vec3 vView;
void main() {
  vec4 view = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0) + vec4(position.xy, 0.0, 0.0);
  vView = view.xyz;
  gl_Position = projectionMatrix * view;
}
`;

/**
 * Pass 1, at a quarter of the screen's resolution: each pixel's ray through the fog sphere, sampled
 * at ${STEPS} depths. At each: Blender's Noise Texture (Perlin, distorted, several octaves), kept to
 * thin wisps over a faint haze, faded out from the centre; the glow is added up in linear light,
 * like Blender's volume.
 */
const marchFragment = /* glsl */ `
uniform float uTime;
uniform mat4 uCameraWorld;
varying vec3 vView;
const float TAU = 6.283185307;
${PERLIN}

float blenderNoise(vec3 p) {
  p += vec3(cnoise(p + vec3(13.5, 1.2, 7.7)), cnoise(p + vec3(2.1, 19.3, 4.4)), cnoise(p + vec3(8.8, 5.6, 23.1))) * ${f(NOISE.distortion)};
  float sum = 0.0, amp = 1.0, total = 0.0, scale = 1.0;
  for (int i = 0; i < ${NOISE.octaves}; i++) {
    sum += cnoise(p * scale) * amp;
    total += amp;
    amp *= ${f(NOISE.roughness)};
    scale *= 2.0;
  }
  return 0.5 + 0.5 * sum / total;
}

void main() {
  vec3 dir = normalize(vView);
  vec3 centre = (viewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float along = dot(dir, centre);
  float h = along * along - (dot(centre, centre) - ${f(RADIUS * RADIUS)});
  if (h <= 0.0) discard;
  h = sqrt(h);
  float t0 = max(along - h, 0.0);
  float dt = (along + h - t0) / ${f(STEPS)};
  // A different start depth per pixel hides the steps; the blur in pass 2 smooths it out.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

  float ang = uTime / ${f(LOOP_SECONDS)} * TAU;
  float ca = cos(ang), sa = sin(ang);
  vec3 drift = vec3(ca, sa, 0.0) * ${f(DRIFT)};

  float glow = 0.0;
  for (int i = 0; i < ${STEPS}; i++) {
    vec3 world = (uCameraWorld * vec4(dir * (t0 + (float(i) + jitter) * dt), 1.0)).xyz;
    vec3 b = vec3(world.x, -world.z, world.y);   // three Y-up → Blender Z-up, metres
    float fade = 1.0 - smoothstep(${f(fog.fade[0])}, ${f(fog.fade[1])}, length(b));
    if (fade <= 0.0) continue;
    vec3 q = vec3(ca * b.x - sa * b.y, sa * b.x + ca * b.y, b.z) + drift;  // swirl around Z, then drift
    float wisps = smoothstep(${f(WISPS[0])}, ${f(WISPS[1])}, blenderNoise(q * ${f(NOISE.scale)}));
    glow += fade * (wisps + ${f(HAZE)});
  }
  gl_FragColor = vec4(${vec3(COLOUR)} * glow * dt * ${f(fog.brightness)}, 1.0);
}
`;

/** Pass 2, full resolution: the quarter-size fog, smoothly scaled up, softened, and added on as light. */
const compositeFragment = /* glsl */ `
uniform sampler2D uFog;
uniform vec2 uTexel;
uniform vec2 uScreen;
uniform float uAmount;
${TO_SRGB}
void main() {
  vec2 uv = gl_FragCoord.xy / uScreen;
  vec3 c = uAmount * 0.25 * (
    texture2D(uFog, uv + vec2(0.6, 0.6) * uTexel).rgb + texture2D(uFog, uv + vec2(-0.6, 0.6) * uTexel).rgb +
    texture2D(uFog, uv + vec2(0.6, -0.6) * uTexel).rgb + texture2D(uFog, uv + vec2(-0.6, -0.6) * uTexel).rgb);
  gl_FragColor = vec4(toSRGB(c), 1.0);
}
`;

/**
 * The white fog in the sphere's centre, a cheap take on Blender's volume: marched at a quarter of
 * the resolution (like EEVEE's 4 px volume tiles), then blurred up onto the screen. It fades in
 * over the second half of the intro, as the sphere forms (before that it isn't marched at all), and
 * out again as the scene clears for About.
 */
export default function CentreFog({ still, introRef, aboutRef }: { still: boolean; introRef: RefObject<Intro>; aboutRef: RefObject<About> }) {
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const width = Math.max(1, Math.round((size.width * dpr) / DOWNSCALE));
  const height = Math.max(1, Math.round((size.height * dpr) / DOWNSCALE));
  const target = useFBO(width, height, { type: HalfFloatType, depthBuffer: false });
  const [fogScene] = useState(() => new Scene());
  const march = useRef<ShaderMaterial>(null);
  const composite = useRef<ShaderMaterial>(null);

  const marchUniforms = useMemo(() => ({ uTime: { value: 0 }, uCameraWorld: { value: new Matrix4() } }), []);
  const compositeUniforms = useMemo(
    () => ({ uFog: { value: target.texture }, uTexel: { value: new Vector2() }, uScreen: { value: new Vector2() }, uAmount: { value: 0 } }),
    [target],
  );

  useFrame(({ gl, camera, clock }) => {
    if (!march.current || !composite.current) return;
    const m = morphProgress(introRef.current, still);
    const amount = (m <= 0.4 ? 0 : (m - 0.4) / 0.6) * (1 - clearAmount(aboutRef.current));
    composite.current.uniforms.uAmount.value = amount * amount * (3 - 2 * amount);
    composite.current.visible = amount > 0;
    if (amount <= 0) return;
    march.current.uniforms.uTime.value = still ? 3 : clock.elapsedTime;
    march.current.uniforms.uCameraWorld.value.copy(camera.matrixWorld);
    composite.current.uniforms.uTexel.value.set(1 / width, 1 / height);
    composite.current.uniforms.uScreen.value.set(size.width * dpr, size.height * dpr);
    const previous = gl.getRenderTarget();
    gl.setRenderTarget(target);
    gl.setClearColor(0x000000, 0);
    gl.clear();
    gl.render(fogScene, camera);
    gl.setRenderTarget(previous);
  });

  return (
    <>
      {createPortal(
        <mesh frustumCulled={false}>
          <planeGeometry args={[QUAD, QUAD]} />
          <shaderMaterial ref={march} vertexShader={billboardVertex} fragmentShader={marchFragment} uniforms={marchUniforms} depthTest={false} depthWrite={false} />
        </mesh>,
        fogScene,
      )}
      <mesh frustumCulled={false} renderOrder={1}>
        <planeGeometry args={[QUAD, QUAD]} />
        <shaderMaterial ref={composite} vertexShader={billboardVertex} fragmentShader={compositeFragment} uniforms={compositeUniforms} blending={AdditiveBlending} depthWrite={false} transparent />
      </mesh>
    </>
  );
}
