import { f, ROTATE, SIMPLEX, TO_SRGB, vec3 } from "./glsl-common";
import { sphereConfig } from "./sphere-config";
import { SWIPE_LIFE, SWIPE_SAMPLES } from "./use-swipes";

const { ballScale, loopSeconds, light, intro, about, swipe } = sphereConfig;

/** The cloud as exported from Blender: cloud-local units → metres (a 1 m sphere), and its radius in those units. */
const CLOUD_SCALE = 0.3489655554294586;
const CLOUD_RADIUS = 1.43;

/**
 * The flow, from the cloud's geometry nodes: everything turns once per loop around an axis tilted
 * 35° from vertical, ribbons at different heights slide ±0.3 rad (2.4 waves, twice per loop), a
 * drifting noise swells the sphere in and out by ±16%, and each ball shimmers a few mm.
 */
const TILT = (35 * Math.PI) / 180;
const SLIDE = { radians: 0.3, waves: 2.4 };
const SWELL = { amount: 0.32, scale: 1.1, drift: 0.7 };
const SHIMMER = 0.012;

/**
 * The five light sweeps: each crosses the camera-facing side along its own line (one every 36°),
 * offset beside the centre, at its own speed and start, so they take turns unevenly. A ball is
 * lit where it faces within the patch (cos 0.86 soft edge → 0.985 full). Plus a ±15% twinkle,
 * and depth: balls behind the centre at 0.2×, in front at 1.15×. Soft white, linear.
 */
const SWEEPS = [
  { speed: 1, start: 0, offset: -0.3 },
  { speed: 2, start: 0.13, offset: 0.2 },
  { speed: 3, start: 0.47, offset: 0 },
  { speed: 2, start: 0.71, offset: 0.35 },
  { speed: 3, start: 0.29, offset: -0.15 },
];
const REACH = 0.9;
const PATCH = [0.86, 0.985];
const TWINKLE = 0.15;
const DEPTH = [0.2, 1.15];
const COLOUR = [0.86, 0.9, 1.0];

/** The intro: dots fade in behind the text over 0.15 s, white, and arc 0.35 m toward the viewer mid-flight. */
const APPEAR = 0.15;
const ARC = 0.35;

/** Swipes: full pull within 35% of the radius; pulled balls light up, +0.8 by 120 px of pull. */
const CORE = 0.35;
const GLOW = 0.8;
const GLOW_PX = 120;

// The rubber band: a damped spring's response to a unit push, e^(−ζωt)·sin(ω_d t)/ω_d.
const omega = 2 * Math.PI * swipe.hz;
const omegaD = omega * Math.sqrt(1 - swipe.damping * swipe.damping);

const sweepLines = SWEEPS.map(({ speed, start, offset }, i) => {
  const angle = (i * Math.PI) / SWEEPS.length;
  return `total += sweep(${f(speed)}, ${f(start)}, ${f(Math.cos(angle))}, ${f(Math.sin(angle))}, ${f(offset)}, dirV, lightLoop);`;
}).join("\n  ");

/**
 * The balls. Each frame, every ball flows (see above, in Blender's axes) and gets its brightness
 * from the light sweeps. The intro: hidden until Continue; then (uIntroTime, seconds since) it
 * appears at its spot in the real title's letters (aText, CSS px from the screen's centre), behind
 * the fading text, and after its delay flies to its place in the (already moving) sphere. Once
 * there, swipes push it: each recent pointer movement near it (uSwipe: where, and the push;
 * uSwipeAge: how long ago) sets its spring ringing, and it's shifted on screen by the sum.
 * Home → About (uAboutTime, seconds since the scroll; rewinding to go back): after its own delay
 * it leaves the sphere for its spot in the About text (aAbout, CSS px from the screen's centre),
 * arcing toward the viewer, and fades as the real text fades in over it.
 */
export const particleVertex = /* glsl */ `
uniform float uTime;
uniform float uPixelScale;
uniform float uIntroTime;
uniform float uAboutTime;  // seconds into Home → About
uniform float uPerCssPx;
uniform float uTextDot;
uniform vec2 uScreenCss;
uniform vec4 uSwipe[${SWIPE_SAMPLES}];
uniform float uSwipeAge[${SWIPE_SAMPLES}];
attribute float aSize;
attribute float aPhase;
attribute vec3 aJitter;
attribute vec2 aText;
attribute float aDelay;
attribute vec2 aAbout;
attribute float aAboutDelay;
varying float vBright;

const float TAU = 6.283185307;
const float PI = 3.141592654;
const vec3 AXIS = vec3(${f(Math.sin(TILT))}, 0.0, ${f(Math.cos(TILT))});
${SIMPLEX}
${ROTATE}

// One light: crosses the camera-facing side along a line at (c, s), offset beside the centre.
float sweep(float speed, float start, float c, float s, float offset, vec3 dirV, float loop) {
  float u = fract(loop * speed + start);
  float along = (u * 2.0 - 1.0) * ${f(REACH)};
  vec3 toward = normalize(vec3(along * c - s * offset, along * s + c * offset, 1.0));
  float lit = smoothstep(${f(PATCH[0])}, ${f(PATCH[1])}, dot(dirV, toward));
  return lit * sin(PI * u);
}

void main() {
  vec3 rest = position;  // cloud-local, Blender axes (Z up)
  float loop = uTime / ${f(loopSeconds)};

  float slide = ${f(SLIDE.radians)} * sin(dot(rest, AXIS) * ${f(SLIDE.waves)} + loop * TAU * 2.0);
  vec3 p = rotateAround(rest, AXIS, loop * TAU + slide);
  vec3 drift = vec3(cos(loop * TAU * 2.0), sin(loop * TAU * 2.0), 0.0) * ${f(SWELL.drift)};
  vec3 q = rest * ${f(SWELL.scale)} + drift;
  float n = 0.5 + 0.25 * (0.7 * snoise(q) + 0.3 * snoise(q * 2.0));
  p *= (n - 0.5) * ${f(SWELL.amount)} + 1.0;
  p += aJitter * ${f(SHIMMER)} * sin(aPhase * 7.0 + loop * TAU * 8.0);

  vec3 world = vec3(p.x, p.z, -p.y) * ${f(CLOUD_SCALE)};  // Blender Z-up → three Y-up, metres
  vec4 onSphere = modelViewMatrix * vec4(world, 1.0);
  vec3 centre = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 rel = onSphere.xyz - centre;
  vec3 dirV = normalize(rel);

  // The intro: at its spot in the letters, exactly behind the real text. Placed in view space (x, y
  // from the screen's centre, at the sphere's depth, where one CSS px is uPerCssPx metres), so it
  // lines up however the camera is aimed; after its delay, off to the sphere, arcing toward the viewer.
  vec3 letter = vec3(aText * uPerCssPx, centre.z);
  float appear = smoothstep(0.0, ${f(APPEAR)}, uIntroTime);
  float k = smoothstep(aDelay, aDelay + ${f(intro.flight)}, uIntroTime);
  vec3 home = mix(letter, onSphere.xyz, k) + vec3(0.0, 0.0, ${f(ARC)} * sin(PI * k));

  // Home → About: the same, the other way and into the About text.
  float ka = smoothstep(aAboutDelay, aAboutDelay + ${f(about.flight)}, uAboutTime);
  vec3 word = vec3(aAbout * uPerCssPx, centre.z);
  vec4 view = vec4(mix(home, word, ka) + vec3(0.0, 0.0, ${f(ARC)} * sin(PI * ka)), 1.0);
  float textIn = smoothstep(${f(about.textIn)}, ${f(about.textIn + about.textFade)}, uAboutTime);

  float lightLoop = uTime / ${f(light.loopSeconds)};
  float total = 0.0;
  ${sweepLines}
  float level = total * ${f(light.lit)} + ${f(light.unlit)};
  float twinkle = 1.0 + ${f(TWINKLE)} * sin(aPhase * 7.0 + lightLoop * TAU * 5.0);
  float depth = mix(${f(DEPTH[0])}, ${f(DEPTH[1])}, smoothstep(-1.0, 1.0, rel.z / ${f(CLOUD_RADIUS * CLOUD_SCALE)}));
  vBright = mix(mix(appear, level * twinkle * depth, k), 1.0 - textIn, ka);

  gl_Position = projectionMatrix * view;
  gl_PointSize = mix(mix(uTextDot, aSize * ${f(ballScale * CLOUD_SCALE)} * uPixelScale / -view.z, k), uTextDot, ka);

  // Swipes: where this ball is on screen (CSS px from the centre, y up), and each recent pointer
  // movement's pull on it, through the spring: carried along the drag, then gliding back.
  vec2 onScreen = gl_Position.xy / gl_Position.w * 0.5 * uScreenCss;
  vec2 shove = vec2(0.0);
  for (int i = 0; i < ${SWIPE_SAMPLES}; i++) {
    float age = uSwipeAge[i];
    if (age >= ${f(SWIPE_LIFE)}) continue;
    float reach = 1.0 - smoothstep(${f(swipe.radius * CORE)}, ${f(swipe.radius)}, distance(onScreen, uSwipe[i].xy));
    if (reach <= 0.0) continue;
    float spring = exp(${f(-swipe.damping * omega)} * age) * sin(${f(omegaD)} * age) / ${f(omegaD)};
    shove += uSwipe[i].zw * reach * spring;
  }
  shove *= ${f(swipe.gain)} * k * (1.0 - ka);  // only while in the sphere
  float far = length(shove);
  if (far > ${f(swipe.maxPx)}) shove *= ${f(swipe.maxPx)} / far;
  gl_Position.xy += shove / (0.5 * uScreenCss) * gl_Position.w;
  // Pulled balls catch the light: more the further they're pulled.
  vBright += ${f(GLOW)} * smoothstep(0.0, ${f(GLOW_PX)}, far);
}
`;

/** Each ball as a soft-edged round dot of light, added on (blend additively). */
export const particleFragment = /* glsl */ `
varying float vBright;
${TO_SRGB}
void main() {
  float r = length(gl_PointCoord - 0.5);
  float edge = fwidth(r);
  float a = 1.0 - smoothstep(0.5 - edge, 0.5, r);
  if (a <= 0.0) discard;
  gl_FragColor = vec4(toSRGB(${vec3(COLOUR)} * vBright) * a, 1.0);
}
`;
