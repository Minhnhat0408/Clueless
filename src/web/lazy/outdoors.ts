/**
 * The world outside the well (escapeScene.ts): sky, hills, a windy meadow and the weather, coloured for the learner's
 * phase of the day. Sky, ground and grass are drawn without tone mapping and share one mist, so they meet without a seam.
 */
import * as THREE from "three";
import type { Condition, Phase } from "../../core/weather";
import { rng, smooth } from "./wellKit";

export interface Palette {
  /** Straight up, halfway, just over the hills, and the horizon itself (also the mist). */
  sky: [THREE.Color, THREE.Color, THREE.Color, THREE.Color];
  cloud: THREE.Color;
  cloudShade: THREE.Color;
  /** 0 = blue sky, 1 = overcast. */
  cover: number;
  disc: "sun" | "moon" | null;
  discColor: THREE.Color;
  /** Height of the sun or moon in the sky (tangent of its elevation). */
  discUp: number;
  stars: number;
  grass: [THREE.Color, THREE.Color];
  /** Light catching the bent blades. */
  sheen: THREE.Color;
  ridges: [THREE.Color, THREE.Color, THREE.Color];
  mist: number;
  /** Lights on the frog and the stones once outside. */
  key: THREE.Color;
  keyPower: number;
  fill: THREE.Color;
  fillPower: number;
  back: THREE.Color;
  backPower: number;
  burst: THREE.Color;
  dark: boolean;
  fall: "rain" | "snow" | null;
  storm: boolean;
}

const c = (hex: number) => new THREE.Color(hex);

function base(phase: Phase): Palette {
  const common = { cover: 0.42, mist: 1, fall: null, storm: false };
  switch (phase) {
    case "night":
      return {
        ...common, dark: true, disc: "moon", discColor: c(0xf6eccb), discUp: 0.215, stars: 1, cover: 0.3,
        sky: [c(0x090d2a), c(0x141c50), c(0x26357c), c(0x4a5fa8)], cloud: c(0x33427e), cloudShade: c(0x161e4a),
        grass: [c(0x0d2a33), c(0x3c8a70)], sheen: c(0x9fd6c8), ridges: [c(0x14284a), c(0x1e3465), c(0x2f4683)],
        key: c(0xb9cbff), keyPower: 1.9, fill: c(0x7f95e0), fillPower: 1.15, back: c(0xcfdcff), backPower: 3.2, burst: c(0xffc765),
      };
    case "dawn":
      return {
        ...common, dark: false, disc: "sun", discColor: c(0xfff3cf), discUp: 0.15, stars: 0,
        sky: [c(0x7f97d6), c(0xb7b0dc), c(0xf3bfae), c(0xffe0b0)], cloud: c(0xffd9c8), cloudShade: c(0xc79fc0),
        grass: [c(0x3d6b58), c(0xc9cf7e)], sheen: c(0xffe6a6), ridges: [c(0x8f93ac), c(0xb3a1be), c(0xd9b0b4)], mist: 1.7,
        key: c(0xffdcb8), keyPower: 2.1, fill: c(0xcdb9e6), fillPower: 1.5, back: c(0xffb87a), backPower: 4.2, burst: c(0xfff0c0),
      };
    case "dusk":
      return {
        ...common, dark: true, disc: "sun", discColor: c(0xffd08a), discUp: 0.125, stars: 0.45,
        sky: [c(0x1c1f58), c(0x5b3580), c(0xc7567a), c(0xffa45e)], cloud: c(0xff8d70), cloudShade: c(0x5e3576),
        grass: [c(0x1d3442), c(0x84865a)], sheen: c(0xffb06a), ridges: [c(0x2f2a55), c(0x57376f), c(0x9a4c78)],
        key: c(0xffc09a), keyPower: 1.9, fill: c(0x8f7ad0), fillPower: 1.3, back: c(0xff8a4a), backPower: 5, burst: c(0xffbe62),
      };
    case "day":
      return {
        ...common, dark: false, disc: "sun", discColor: c(0xfffbe4), discUp: 0.5, stars: 0, mist: 0.7,
        sky: [c(0x3d95d8), c(0x74bdea), c(0xb4def3), c(0xe6f5f3)], cloud: c(0xffffff), cloudShade: c(0xb5cfe4),
        grass: [c(0x2f7a3c), c(0xa9d657)], sheen: c(0xe9f79a), ridges: [c(0x5f9f74), c(0x86b9a2), c(0xadd0cd)],
        key: c(0xfff4dc), keyPower: 2.5, fill: c(0xbfe0f5), fillPower: 1.7, back: c(0xfff2c0), backPower: 2.4, burst: c(0xfffbe0),
      };
  }
}

/** Overcast skies: the same greys as the app's own (index.css --sky-*), light and dark. */
const GREY: Record<Exclude<Condition, "clear">, [light: number[], dark: number[]]> = {
  cloudy: [[0x8fa9bc, 0xb0c4d1, 0xcfdbe1, 0xe6ecec], [0x131826, 0x1f2638, 0x303a54, 0x4a5673]],
  fog: [[0xb0bfca, 0xc4cfd6, 0xd6dee1, 0xe4e9ea], [0x1a2030, 0x2b3246, 0x3d4660, 0x525d7a]],
  rain: [[0x7d8f9f, 0x98a7b4, 0xb4c0c9, 0xccd6da], [0x0d1220, 0x18202f, 0x283449, 0x43526b]],
  storm: [[0x39424f, 0x515d6c, 0x74828f, 0x9aa7ad], [0x090c16, 0x131a28, 0x222c40, 0x3b485e]],
  snow: [[0x9db6cc, 0xb8cad9, 0xd2dee7, 0xeaf0f3], [0x161c2c, 0x263047, 0x3b4762, 0x606d88]],
};

export function outdoorPalette(phase: Phase, weather: Condition): Palette {
  const p = base(phase);
  if (weather === "clear") return p;
  const grey = GREY[weather][p.dark ? 1 : 0].map(c);
  // Dawn and dusk keep some of their own colour behind the clouds.
  const k = (phase === "dawn" || phase === "dusk" ? 0.62 : 0.94) * (weather === "cloudy" ? 0.8 : 1);
  p.sky.forEach((s, i) => s.lerp(grey[i]!, k));
  p.cloud.lerp(grey[3]!, k * 0.8);
  p.cloudShade.lerp(grey[0]!, k);
  p.cover = weather === "cloudy" ? 0.72 : 1;
  p.stars = 0;
  p.disc = null;
  p.keyPower *= 0.75;
  p.backPower *= 0.55;
  p.back.lerp(grey[3]!, k);
  p.key.lerp(grey[3]!, k * 0.6);
  p.mist = { cloudy: 1.2, fog: 6, rain: 2.4, storm: 2.2, snow: 2.6 }[weather];
  p.ridges.forEach((r, i) => r.lerp(p.sky[3], 0.12 + i * 0.14));
  const flat = p.sky[1].clone().lerp(p.grass[0], 0.55);
  p.grass[0].lerp(flat, 0.35);
  p.grass[1].lerp(p.sky[2], weather === "cloudy" ? 0.15 : 0.3);
  p.sheen.lerp(p.sky[3], 0.6);
  if (weather === "snow") {
    const white = p.sky[3].clone().lerp(c(p.dark ? 0xaebbdc : 0xffffff), 0.7);
    p.grass[0].lerp(white, 0.45);
    p.grass[1].lerp(white, 0.85);
    p.sheen.copy(white);
    p.ridges.forEach((r) => r.lerp(white, 0.65));
  }
  p.storm = weather === "storm";
  p.fall = weather === "snow" ? "snow" : weather === "rain" || weather === "storm" ? "rain" : null;
  return p;
}

export const NOISE = /* glsl */ `
  float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }`;

export const MAX_GUSTS = 3;
/** Passing gusts, plus the rings that the landing and each tap send through the grass. */
const WIND = /* glsl */ `
  uniform float uTime; uniform vec3 uGusts[${MAX_GUSTS}];
  float breeze(vec2 p) { return noise(p * vec2(0.13, 0.2) - vec2(uTime * 0.85, uTime * 0.12)); }
  vec2 gust(vec2 p) {
    vec2 push = vec2(0.0);
    for (int i = 0; i < ${MAX_GUSTS}; i++) {
      float age = uTime - uGusts[i].z;
      if (age < 0.0 || age > 4.0) continue;
      vec2 d = p - uGusts[i].xy; float r = length(d) + 0.001;
      push += d / r * exp(-pow((r - age * 15.0) * 0.4, 2.0)) * exp(-age * 0.9);
    }
    return push;
  }`;
const MIST = /* glsl */ `
  uniform vec3 uMistColor; uniform float uMist;
  vec3 misty(vec3 col, float dist) { return mix(col, uMistColor, 1.0 - exp(-pow(dist * 0.0085 * uMist, 1.35))); }`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uSky[4]; uniform vec3 uCloud, uCloudShade, uDiscColor, uDisc; uniform float uTime, uCover, uStars, uKind;
  varying vec3 vDir;
  ${NOISE}
  float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    vec3 col = mix(uSky[3], uSky[2], smoothstep(0.0, 0.13, h));
    col = mix(col, uSky[1], smoothstep(0.08, 0.3, h));
    col = mix(col, uSky[0], smoothstep(0.24, 0.75, h));

    if (uStars > 0.0) {
      vec2 g = vec2(atan(d.x, -d.z), asin(clamp(d.y, -1.0, 1.0))) * 58.0;
      vec2 id = floor(g); float r = hash(id);
      vec2 at = 0.5 + 0.34 * (vec2(hash(id + 7.1), hash(id + 3.7)) - 0.5) * 2.0;
      float s = smoothstep(0.02 + 0.13 * hash(id + 9.0), 0.0, length(fract(g) - at)) * step(0.72, r);
      col += vec3(0.86, 0.9, 1.0) * s * uStars * smoothstep(0.02, 0.2, h) * (0.65 + 0.35 * sin(uTime * (1.0 + r * 2.0) + r * 60.0));
    }
    float clearing = 1.0;
    if (uKind > 0.0) {
      float a = acos(clamp(dot(d, uDisc), -1.0, 1.0));
      float size = uKind > 1.5 ? 0.052 : 0.045;
      col += uDiscColor * (exp(-a * 5.0) * 0.2 + exp(-a * 17.0) * 0.38);
      vec3 disc = uDiscColor;
      if (uKind > 1.5) {
        vec2 q = vec2(dot(d - uDisc, normalize(cross(uDisc, vec3(0, 1, 0)))), d.y - uDisc.y) / size;
        disc *= 1.0 - 0.13 * smoothstep(0.42, 0.3, length(q - vec2(-0.3, 0.25))) - 0.13 * smoothstep(0.34, 0.24, length(q - vec2(0.35, -0.3))) - 0.1 * smoothstep(0.2, 0.12, length(q - vec2(0.4, 0.45)));
      }
      col = mix(col, disc, smoothstep(size, size - 0.004, a));
      // Clouds leave the moon alone: over its face they look like smudges.
      if (uKind > 1.5) clearing = smoothstep(0.045, 0.16, a);
    }
    // Two samples of the same cloud: the second, nearer the light, tells the lit side from the shaded one.
    vec2 uv = d.xz / (d.y + 0.22) * 1.05 + vec2(uTime * 0.012, 0.0);
    float n = fbm(uv * 1.5 + 4.0), lit = fbm(uv * 1.5 + 4.0 + uDisc.xz * 0.22 + vec2(0.0, 0.1));
    float edge = mix(0.74, 0.12, uCover);
    float cover = smoothstep(edge, edge + 0.2, n) * smoothstep(0.015, 0.12, h) * clearing;
    vec3 cl = mix(uCloudShade, uCloud, clamp(0.55 + (n - lit) * 3.6 + (uCover > 0.9 ? (n - 0.5) * 1.4 : 0.15), 0.0, 1.0));
    col = mix(col, cl, cover * mix(0.88, 0.62, uCover));
    // A little noise against banding.
    gl_FragColor = vec4(col + (hash(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
    #include <colorspace_fragment>
  }`;

/** Height of the land around the well: level at the rim, a dip behind it, then hills rising to both sides. */
export function groundY(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const side = x / Math.max(r, 1);
  const out = r - 10;
  const roll = Math.sin(x * 0.11 + 1.3) * Math.cos(z * 0.09) + 0.5 * Math.sin(x * 0.23 + z * 0.17);
  return 11.5 - smooth(out / 13) * 0.7 + smooth((out - 6) / 48) * (13 * side * side + 1.5 + roll * 1.7);
}

/** Rain or snow: one set of drops that wraps around the camera's box. */
export function buildFall(p: Palette, time: THREE.IUniform<number>, rand: () => number): THREE.Mesh {
  const snow = p.fall === "snow";
  const n = snow ? 1100 : 1300;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(new Float32Array(n * 4).map(() => rand()), 4));
  g.instanceCount = n;
  const uniforms = { uTime: time, uColor: { value: snow ? c(0xffffff) : p.sky[3].clone().lerp(c(0xffffff), 0.5) }, uAlpha: { value: snow ? 0.9 : p.storm ? 0.62 : 0.5 } };
  const fall = new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `attribute vec4 aSeed; uniform float uTime; varying vec2 vUv;
      void main() {
        vUv = position.xy;
        vec3 box = vec3(24.0, 13.0, 20.0), p = aSeed.xyz * box;
        ${snow ? "p.y -= uTime * (0.9 + aSeed.w * 0.9); p.x += sin(uTime * (0.6 + aSeed.w) + aSeed.x * 30.0) * 0.7 + uTime * 0.5;" : "p.y -= uTime * (15.0 + aSeed.w * 5.0); p.x += uTime * 1.6;"}
        vec3 o = cameraPosition + vec3(-12.0, -6.5, -20.5);
        p = o + mod(p - o, box);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        mv.xy += ${snow ? "position.xy * (0.022 + aSeed.w * 0.04)" : "vec2(position.x * 0.012 + position.y * 0.035, position.y * 0.36)"};
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform vec3 uColor; uniform float uAlpha; varying vec2 vUv;
      void main() { gl_FragColor = vec4(uColor, uAlpha * ${snow ? "smoothstep(1.0, 0.35, length(vUv))" : "(1.0 - abs(vUv.y))"}); \n#include <colorspace_fragment>\n }`,
    uniforms,
  }));
  fall.frustumCulled = false;
  fall.renderOrder = 5;
  return fall;
}

/** Lightning, 0..1: one strike every few seconds, never a flicker. */
export function lightning(t: number): number {
  const since = (t % 6.5) - 3;
  return since < 0 ? 0 : Math.exp(-since * 5);
}

export interface Outdoors {
  group: THREE.Group;
  update(t: number): void;
  gust(x: number, z: number, t: number): void;
  setAspect(portrait: boolean): void;
}

export function buildOutdoors(p: Palette, blades: number): Outdoors {
  const group = new THREE.Group();
  const time = { value: 0 };
  const gusts = { value: Array.from({ length: MAX_GUSTS }, () => new THREE.Vector3(0, 0, -100)) };
  const disc = { value: new THREE.Vector3(0, 1, 0) };
  const mist = { uMistColor: { value: p.sky[3].clone().lerp(p.sky[2], 0.25) }, uMist: { value: p.mist } };
  const windy = { uTime: time, uGusts: gusts, ...mist };

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(300, 32, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: SKY_FRAG,
      uniforms: {
        uTime: time, uDisc: disc, uSky: { value: p.sky }, uCloud: { value: p.cloud }, uCloudShade: { value: p.cloudShade },
        uDiscColor: { value: p.discColor }, uCover: { value: p.cover }, uStars: { value: p.stars }, uKind: { value: p.disc === "moon" ? 2 : p.disc ? 1 : 0 },
      },
    }),
  );
  sky.renderOrder = -10;
  group.add(sky);

  // Far ridges: flat silhouettes, each paler and with mist at its foot; the nearest carries a treeline.
  const rand = rng(31);
  p.ridges.forEach((color, i) => {
    const radius = 105 + i * 38;
    const n = 260;
    const pos: number[] = [];
    const up: number[] = [];
    const index: number[] = [];
    const ph = rand() * 9;
    for (let j = 0; j <= n; j++) {
      const a = Math.PI + (j / n) * Math.PI;
      const w = (j / n) * 30;
      let top = 11 + i * 5 + Math.sin(w * 0.55 + ph) * 3.4 + Math.sin(w * 1.3 + ph * 2) * 1.6 + Math.abs(j / n - 0.5) * 16;
      if (i === 0) top += Math.max(0, Math.sin(w * 0.9 + 1)) * (rand() * 1.5 + 0.7);
      const [x, z] = [Math.cos(a) * radius, Math.sin(a) * radius];
      pos.push(x, -2, z, x, 11.5 + top * 0.62, z);
      up.push(0, 1);
      if (j < n) index.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 1, j * 2 + 3, j * 2 + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("aUp", new THREE.Float32BufferAttribute(up, 1));
    geo.setIndex(index);
    const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: `attribute float aUp; varying float vUp; void main() { vUp = aUp; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 uColor, uMistColor; uniform float uThick; varying float vUp;
        void main() { gl_FragColor = vec4(mix(uMistColor, uColor, smoothstep(0.45, 1.0, vUp) * uThick), 1.0); \n#include <colorspace_fragment>\n }`,
      uniforms: { uColor: { value: color }, uThick: { value: Math.min(1, 2.1 / p.mist) }, uMistColor: mist.uMistColor },
    }));
    m.frustumCulled = false;
    m.renderOrder = -9 - i * 0.1;
    group.add(m);
  });

  // Ground: a fan of rings that get wider with distance; no ground in front, where the camera is.
  const [rings, spokes] = [56, 120];
  const pos: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const r = 9.5 + 95 * (i / rings) ** 2.2;
    for (let j = 0; j <= spokes; j++) {
      const a = Math.PI * 0.8 + (j / spokes) * Math.PI * 1.4;
      const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
      pos.push(x, groundY(x, z), z);
      if (i < rings && j < spokes) {
        const k = i * (spokes + 1) + j;
        index.push(k, k + spokes + 1, k + 1, k + 1, k + spokes + 1, k + spokes + 2);
      }
    }
  }
  const groundGeo = new THREE.BufferGeometry();
  groundGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  groundGeo.setIndex(index);
  groundGeo.computeVertexNormals();
  const grassU = { ...windy, uLow: { value: p.grass[0] }, uTip: { value: p.grass[1] }, uSheen: { value: p.sheen } };
  const ground = new THREE.Mesh(groundGeo, new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader: `varying vec3 vP, vN; void main() { vP = position; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform vec3 uLow, uTip, uSheen; varying vec3 vP, vN;
      ${NOISE}${WIND}${MIST}
      void main() {
        float far = smoothstep(12.0, 34.0, length(vP.xz));
        float n = noise(vP.xz * 1.7) * 0.5 + noise(vP.xz * 0.35) * 0.5;
        float slope = clamp(abs(vN.y) * 0.4 + 0.45 + vN.z * sign(vN.y) * 0.9, 0.0, 1.2);
        vec3 col = mix(uLow, uTip, (0.12 + 0.62 * far) * slope * (0.65 + n * 0.6));
        col = mix(col, uSheen, smoothstep(0.55, 0.95, breeze(vP.xz)) * 0.22 * far);
        gl_FragColor = vec4(misty(col, distance(cameraPosition, vP)), 1.0);
        #include <colorspace_fragment>
      }`,
    uniforms: grassU,
  }));
  ground.frustumCulled = false;
  group.add(ground);

  // Blades: thick near the rim, sparse further out, where the ground's own colour takes over.
  const blade = new THREE.InstancedBufferGeometry();
  blade.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.4, 0.45, 0, 0.4, 0.45, 0, 0, 1, 0], 3));
  blade.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
  const at = new Float32Array(blades * 3);
  const rnd = new Float32Array(blades * 4);
  const spots: [number, number][] = [];
  for (let i = 0; i < blades; i++) {
    const r = 10.15 + 34 * rand() ** 1.75;
    const a = Math.PI * (0.98 + rand() * 1.04);
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    at.set([x, groundY(x, z) - 0.03, z], i * 3);
    const tuft = 0.65 + 0.5 * Math.max(0, Math.sin(x * 1.1) * Math.cos(z * 1.3));
    rnd.set([(0.3 + rand() * 0.38) * tuft * (1 + (r - 10) * 0.02), rand() * Math.PI, 0.05 + (r - 10) * 0.0042, rand()], i * 4);
    if (i % 90 === 0) spots.push([x, z]);
  }
  blade.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 3));
  blade.setAttribute("aRnd", new THREE.InstancedBufferAttribute(rnd, 4));
  blade.instanceCount = blades;
  const grass = new THREE.Mesh(blade, new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `attribute vec3 aAt; attribute vec4 aRnd; varying float vY, vTint, vBend, vDist;
      ${NOISE}${WIND}
      void main() {
        float y = position.y, b = breeze(aAt.xz);
        vec2 push = vec2(0.12 + b * 0.75 + sin(uTime * 3.0 + aRnd.w * 40.0) * 0.05, 0.1) + gust(aAt.xz) * 1.5 + (vec2(aRnd.w, fract(aRnd.w * 7.0)) - 0.5) * 0.5;
        float lean = length(push);
        vec3 p = aAt + vec3(cos(aRnd.y), 0.0, sin(aRnd.y)) * position.x * aRnd.z;
        p.xz += push * y * y * aRnd.x;
        p.y += y * aRnd.x * (1.0 - min(lean, 1.4) * 0.28 * y);
        vY = y; vTint = aRnd.w; vBend = smoothstep(0.45, 0.95, b) + length(gust(aAt.xz)) * 0.8;
        vec4 mv = modelViewMatrix * vec4(p, 1.0); vDist = length(mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `uniform vec3 uLow, uTip, uSheen; varying float vY, vTint, vBend, vDist; ${MIST}
      void main() {
        // Further out the blades take the ground's colour, so they read as texture and not as spikes.
        float far = smoothstep(9.0, 30.0, vDist);
        vec3 col = mix(mix(uLow * 0.8, mix(uLow, uTip, 0.6), far), uTip, vY * (0.62 + vTint * 0.45));
        col = mix(col, uSheen, vBend * vY * vY * 0.45);
        gl_FragColor = vec4(misty(col, vDist), 1.0);
        #include <colorspace_fragment>
      }`,
    uniforms: grassU,
  }));
  grass.frustumCulled = false;
  group.add(grass);

  // Wild flowers: round heads just over the grass tips (none under snow).
  if (p.fall !== "snow") {
    const head = new THREE.InstancedBufferGeometry();
    head.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    head.setIndex([0, 1, 2, 0, 2, 3]);
    const f = new Float32Array(spots.length * 4);
    spots.forEach(([x, z], i) => f.set([x, groundY(x, z) + 0.42 + rand() * 0.2, z, rand()], i * 4));
    head.setAttribute("aAt", new THREE.InstancedBufferAttribute(f, 4));
    head.instanceCount = spots.length;
    const flowers = new THREE.Mesh(head, new THREE.ShaderMaterial({
      transparent: true,
      vertexShader: /* glsl */ `attribute vec4 aAt; varying vec2 vUv; varying float vKind, vDist; ${NOISE}${WIND}
        void main() {
          vUv = position.xy; vKind = aAt.w;
          vec3 p = aAt.xyz; p.xz += (vec2(0.12 + breeze(p.xz) * 0.75, 0.1) + gust(p.xz) * 1.2) * 0.45;
          vec4 mv = modelViewMatrix * vec4(p, 1.0); vDist = length(mv.xyz);
          mv.xy += position.xy * vec2(1.0, 0.72) * (0.075 + aAt.w * 0.05 + vDist * 0.0016);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `uniform vec3 uTint; varying vec2 vUv; varying float vKind, vDist; ${MIST}
        void main() {
          float r = length(vUv), petals = 0.78 + 0.22 * cos(atan(vUv.y, vUv.x) * 7.0 + vKind * 9.0);
          float a = smoothstep(petals, petals - 0.18, r);
          if (a < 0.02) discard;
          vec3 petal = vKind < 0.5 ? vec3(0.96, 0.95, 0.9) : vKind < 0.8 ? vec3(0.95, 0.62, 0.72) : vec3(0.98, 0.72, 0.2);
          vec3 col = mix(petal, vec3(0.93, 0.62, 0.1), smoothstep(0.36, 0.26, r)) * uTint;
          gl_FragColor = vec4(misty(col, vDist), a);
          #include <colorspace_fragment>
        }`,
      uniforms: { ...windy, uTint: { value: p.dark ? p.sky[3].clone().lerp(c(0xffffff), 0.4) : c(0xffffff) } },
    }));
    flowers.frustumCulled = false;
    group.add(flowers);
  }

  // Someone lives out here: a cottage on the left hill, a round tree on the right one.
  const matte = (color: THREE.Color) => new THREE.ShaderMaterial({
    vertexShader: `varying vec3 vN; varying float vDist; void main() { vN = normalize(mat3(modelMatrix) * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vDist = length(mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uColor, uLight; varying vec3 vN; varying float vDist; ${MIST}
      void main() { vec3 col = uColor * (0.62 + 0.5 * clamp(dot(normalize(vN), normalize(vec3(0.5, 0.75, 0.35))), 0.0, 1.0)) * uLight;
      gl_FragColor = vec4(misty(col, vDist), 1.0);
      #include <colorspace_fragment>
      }`,
    uniforms: { ...mist, uColor: { value: color }, uLight: { value: p.dark ? p.fill.clone().lerp(p.sky[3], 0.4).multiplyScalar(0.75) : c(0xffffff).lerp(p.sky[3], 0.4) } },
  });
  const leaf = matte(p.fall === "snow" ? c(0xdfe8ee) : p.dark ? c(0x4f8a72) : p.grass[0].clone().lerp(p.grass[1], 0.35));
  const tree = new THREE.Group();
  const crown = new THREE.IcosahedronGeometry(1, 4);
  for (const [x, y, z, s] of [[0, 4.4, 0, 2.1], [-1.5, 3.6, 0.3, 1.5], [1.6, 3.7, 0.2, 1.6], [0.5, 5.7, -0.2, 1.4], [-0.7, 5.3, 0.4, 1.3]] as const) {
    const m = new THREE.Mesh(crown, leaf);
    m.position.set(x, y, z);
    m.scale.setScalar(s);
    tree.add(m);
  }
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.4, 3.4, 10), matte(c(0x6b4c3a)));
  trunk.position.y = 1.5;
  tree.add(trunk);
  tree.position.set(19, groundY(19, -39) - 0.2, -39);
  group.add(tree);

  const house = new THREE.Group();
  const walls = new THREE.Mesh(new THREE.BoxGeometry(3, 1.8, 2.2), matte(c(0xf3e6cf)));
  walls.position.y = 0.9;
  const gable = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.55, 3.5, 3), matte(p.fall === "snow" ? c(0xf2f6f9) : c(0xb5543c)));
  gable.rotation.set(0, 0, Math.PI / 2);
  gable.rotation.order = "ZYX";
  gable.scale.set(0.95, 1, 1);
  gable.position.y = 2.35;
  const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.1, 0.4), matte(c(0xa08a7c)));
  chimney.position.set(0.8, 3.5, -0.2);
  house.add(walls, gable, chimney);
  const lit = p.dark || p.cover === 1;
  for (const x of [-0.75, 0.75]) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.7), new THREE.MeshBasicMaterial({ color: lit ? 0xffcf70 : 0x5c7686, toneMapped: false }));
    w.position.set(x, 1, 1.12);
    house.add(w);
  }
  house.position.set(-17, groundY(-17, -38) - 0.1, -38);
  house.rotation.y = 0.35;
  group.add(house);

  if (p.fall) group.add(buildFall(p, time, rand));

  let next = 0;
  return {
    group,
    update(t) {
      time.value = t;
    },
    gust(x, z, t) {
      gusts.value[next++ % MAX_GUSTS]!.set(x, z, t);
    },
    setAspect(portrait) {
      // Beside the frog, wherever the frame has room for it.
      disc.value.set(portrait ? 0.15 : 0.36, p.discUp * (portrait && p.disc === "moon" ? 1.5 : 1), -1).normalize();
    },
  };
}

