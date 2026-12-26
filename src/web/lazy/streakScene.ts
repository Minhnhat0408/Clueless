/**
 * The streak show: the bottom of the well in 3D (three.js, loaded on demand). A firefly drops from the well mouth and
 * wakes the sleeping frog; it somersaults, and a swarm rises off the water and spells the streak. Everything is
 * procedural (no model or texture files). Tap the frog: another flip. Tap anywhere else: ripples, and the swarm
 * scatters and comes back.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export interface StreakSceneOptions {
  canvas: HTMLCanvasElement;
  streak: number;
  /** No intro and no camera drift: the settled scene, drawn once. */
  still: boolean;
}

export interface StreakScene {
  dispose(): void;
}

const NIGHT = 0x0a0e28;
const AMBER = 0xffb545;
const WELL_R = 9;
const RIM_Y = 11.6;
/** Intro timeline (seconds). */
const T_TOUCH = 1.7;
const T_JUMP = 2.25;
const JUMP_S = 1.15;
const T_SWARM = 2.7;
const SWARM_S = 2.6;
const MAX_RIPPLES = 6;
const NUMBER_Y = 4.6;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
/** Repeatable noise so the wall and the swarm look the same on every visit. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Points spread over the digits of `text`, centred, `height` world units tall (narrower if it would not fit `maxWidth`). */
function textPoints(text: string, count: number, height: number, maxWidth: number, rand: () => number): THREE.Vector2[] {
  const c = document.createElement("canvas");
  c.width = 640;
  c.height = 256;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.font = `800 210px "Bricolage Grotesque Variable", "Bricolage Grotesque", system-ui, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 320, 134);
  const { data } = g.getImageData(0, 0, c.width, c.height);
  const inside: [number, number][] = [];
  let [x0, x1, y0, y1] = [c.width, 0, c.height, 0];
  for (let y = 0; y < c.height; y += 2) {
    for (let x = 0; x < c.width; x += 2) {
      if (data[(y * c.width + x) * 4 + 3]! < 128) continue;
      inside.push([x, y]);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  if (inside.length === 0) return Array.from({ length: count }, () => new THREE.Vector2());
  const k = Math.min(height / (y1 - y0), maxWidth / (x1 - x0));
  return Array.from({ length: count }, (_, i) => {
    // An even walk over the pixels (plus jitter) fills the strokes without clumps.
    const [x, y] = inside[Math.floor(((i + rand()) / count) * inside.length) % inside.length]!;
    return new THREE.Vector2((x + rand() * 2 - (x0 + x1) / 2) * k, ((y0 + y1) / 2 - y - rand() * 2) * k);
  });
}

interface FrogRig {
  root: THREE.Group;
  /** Turns around the frog's middle, for the somersault. */
  spin: THREE.Group;
  body: THREE.Object3D;
  lids: THREE.Object3D[];
  throat: THREE.Object3D;
  legs: THREE.Object3D[];
  arms: THREE.Object3D[];
}

const FROG_MID = 0.62;

function buildFrog(): FrogRig {
  const mat = (color: number, roughness = 0.45, extra: THREE.MeshPhysicalMaterialParameters = {}) =>
    new THREE.MeshPhysicalMaterial({ color, roughness, clearcoat: 0.55, clearcoatRoughness: 0.35, ...extra });
  const skin = mat(0x7fb26f);
  const dark = mat(0x568a4b);
  const belly = mat(0xd3e8bf, 0.6);
  const ball = new THREE.SphereGeometry(1, 40, 28);
  const part = (parent: THREE.Object3D, m: THREE.Material, p: [number, number, number], s: [number, number, number], rz = 0) => {
    const o = new THREE.Mesh(ball, m);
    o.position.set(...p);
    o.scale.set(...s);
    o.rotation.z = rz;
    parent.add(o);
    return o;
  };

  const root = new THREE.Group();
  const spin = new THREE.Group();
  spin.position.y = FROG_MID;
  root.add(spin);
  const body = new THREE.Group();
  body.position.y = -FROG_MID;
  spin.add(body);

  part(body, skin, [0, 0.58, -0.05], [0.86, 0.56, 0.78]);
  part(body, skin, [0, 0.86, 0.22], [0.74, 0.42, 0.56]);
  const throat = part(body, belly, [0, 0.46, 0.33], [0.6, 0.4, 0.5]);
  for (const [x, y, z, r] of [[-0.35, 1.06, -0.42, 0.1], [0.28, 1.02, -0.52, 0.13], [0.02, 1.1, -0.28, 0.08]] as const) {
    part(body, dark, [x, y, z], [r, r * 0.45, r]);
  }

  const lids: THREE.Object3D[] = [];
  const legs: THREE.Object3D[] = [];
  const arms: THREE.Object3D[] = [];
  const iris = mat(0xf0a32f, 0.15, { emissive: 0xd9821a, emissiveIntensity: 0.55, clearcoat: 1, clearcoatRoughness: 0.05 });
  const pupil = mat(0x16120a, 0.1, { clearcoat: 1, clearcoatRoughness: 0.05 });
  const glint = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (const side of [-1, 1]) {
    part(body, skin, [side * 0.43, 1.18, 0.2], [0.29, 0.29, 0.27]);
    const eye = new THREE.Group();
    eye.position.set(side * 0.45, 1.21, 0.27);
    eye.rotation.y = side * 0.22;
    body.add(eye);
    part(eye, iris, [0, 0, 0], [0.235, 0.235, 0.235]);
    part(eye, pupil, [0, 0, 0.16], [0.14, 0.075, 0.09]);
    part(eye, glint, [-0.07, 0.09, 0.215], [0.035, 0.035, 0.02]);
    // The lid is a skin-coloured half shell that rolls forward over the eye.
    const lid = new THREE.Mesh(new THREE.SphereGeometry(0.262, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), skin);
    (lid.material as THREE.MeshPhysicalMaterial).side = THREE.DoubleSide;
    eye.add(lid);
    lids.push(lid);

    const leg = new THREE.Group();
    leg.position.set(side * 0.66, 0.34, -0.28);
    body.add(leg);
    part(leg, skin, [side * 0.12, 0, 0.08], [0.34, 0.3, 0.52], side * 0.3);
    part(leg, dark, [side * 0.26, -0.26, 0.4], [0.24, 0.07, 0.36]);
    legs.push(leg);

    const arm = new THREE.Group();
    arm.position.set(side * 0.46, 0.42, 0.52);
    body.add(arm);
    part(arm, skin, [side * 0.05, -0.14, 0.06], [0.13, 0.28, 0.14], side * 0.25);
    for (const f of [-1, 0, 1]) part(arm, dark, [side * 0.1 + f * 0.1, -0.37, 0.2 - Math.abs(f) * 0.05], [0.06, 0.045, 0.13]);
    arms.push(arm);

    part(body, dark, [side * 0.09, 1.03, 0.735], [0.022, 0.016, 0.012]);
    part(body, mat(0xe9a08a, 0.8), [side * 0.5, 0.86, 0.6], [0.1, 0.055, 0.05]);
  }
  const smile = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.QuadraticBezierCurve3(new THREE.Vector3(-0.44, 0.86, 0.68), new THREE.Vector3(0, 0.64, 0.98), new THREE.Vector3(0.44, 0.86, 0.68)),
      24, 0.018, 8),
    new THREE.MeshStandardMaterial({ color: 0x35582d, roughness: 0.8 }),
  );
  body.add(smile);
  return { root, spin, body, lids, throat, legs, arms };
}

function buildPad(): THREE.Group {
  const g = new THREE.Group();
  const notch = 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.absarc(0, 0, 1.55, notch / 2, Math.PI * 2 - notch / 2, false);
  shape.lineTo(0, 0);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.03, bevelSegments: 3, curveSegments: 60 });
  const pad = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color: 0x3f7a4b, roughness: 0.55, clearcoat: 0.4 }));
  pad.rotation.x = -Math.PI / 2;
  g.add(pad);
  const vein = new THREE.MeshStandardMaterial({ color: 0x6fae72, roughness: 0.8 });
  for (let i = 1; i < 10; i++) {
    const a = notch / 2 + (i / 10) * (Math.PI * 2 - notch);
    const v = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.02, 1.4, 5), vein);
    v.position.set(Math.cos(a) * 0.72, 0.085, -Math.sin(a) * 0.72);
    v.rotation.set(0, a, Math.PI / 2, "YXZ");
    g.add(v);
  }
  g.rotation.y = -1.0;
  return g;
}

function buildLotus(): THREE.Group {
  const g = new THREE.Group();
  const petal = new THREE.SphereGeometry(1, 16, 12);
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xf4c3d2, roughness: 0.5, emissive: 0x5a2338, emissiveIntensity: 0.35 });
  for (const [n, tilt, len] of [[9, 1.05, 0.34], [7, 0.62, 0.32], [5, 0.28, 0.27]] as const) {
    for (let i = 0; i < n; i++) {
      const hinge = new THREE.Group();
      hinge.rotation.set(0, (i / n) * Math.PI * 2 + tilt, tilt, "YXZ");
      const m = new THREE.Mesh(petal, mat);
      m.scale.set(0.035, len, 0.12);
      m.position.y = len * 0.9;
      hinge.add(m);
      g.add(hinge);
    }
  }
  const heart = new THREE.Mesh(petal, new THREE.MeshStandardMaterial({ color: 0xf6c558, emissive: 0xe09a2c, emissiveIntensity: 0.9 }));
  heart.scale.setScalar(0.1);
  heart.position.y = 0.16;
  g.add(heart);
  return g;
}

/** Ring courses of uneven, partly mossy blocks. The side behind the camera is left open. */
function buildWall(): THREE.InstancedMesh {
  const rand = rng(77);
  const courses = 18;
  const per = 40;
  const o = new THREE.Object3D();
  const color = new THREE.Color();
  const blocks: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  for (let c = 0; c < courses; c++) {
    for (let i = 0; i < per; i++) {
      const a = ((i + (c % 2) / 2 + (rand() - 0.5) * 0.12) / per) * Math.PI * 2;
      if (Math.sin(a) > 0.62) continue;
      const rim = c === courses - 1;
      const r = WELL_R + rand() * 0.22 - (rim ? 0.25 : 0);
      o.position.set(Math.cos(a) * r, c * 0.66 - 0.1, Math.sin(a) * r);
      o.rotation.set((rand() - 0.5) * 0.07, -a, (rand() - 0.5) * 0.07);
      o.scale.set(1, 0.92 + rand() * 0.08, 0.9 + rand() * 0.13);
      o.updateMatrix();
      const moss = rand() < 0.5 - c * 0.03;
      color.setHSL(moss ? 0.36 : 0.62, moss ? 0.3 : 0.16, (moss ? 0.09 : 0.1) + rand() * 0.07 + (rim ? 0.08 : 0));
      blocks.push({ m: o.matrix.clone(), c: color.clone() });
    }
  }
  const geo = new RoundedBoxGeometry(0.8, 0.66, 1.42, 3, 0.13);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.88 }), blocks.length);
  blocks.forEach((b, i) => {
    mesh.setMatrixAt(i, b.m);
    mesh.setColorAt(i, b.c);
  });
  mesh.frustumCulled = false;
  return mesh;
}

/** Night over the well mouth: a moon and a few hundred stars, seen while the camera is still looking up. */
function buildSky(glow: THREE.Texture): THREE.Group {
  const rand = rng(5);
  const g = new THREE.Group();
  const pos: number[] = [];
  for (let i = 0; i < 420; i++) pos.push((rand() - 0.5) * 70, 9 + rand() * 32, -26 - rand() * 6);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.add(new THREE.Points(geo, new THREE.PointsMaterial({ map: glow, color: 0xdfe6ff, size: 0.75, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })));
  const moon = new THREE.Mesh(new THREE.CircleGeometry(1.75, 64), new THREE.MeshBasicMaterial({ color: 0xf6eccb, fog: false, toneMapped: false }));
  moon.position.set(2.6, 22, -25);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xf0e2b0, opacity: 0.55, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  halo.scale.setScalar(15);
  halo.position.copy(moon.position).setZ(-27);
  const crater = new THREE.MeshBasicMaterial({ color: 0xdccfa4, fog: false, toneMapped: false });
  for (const [x, y, r] of [[-0.55, 0.4, 0.32], [0.5, -0.45, 0.46], [0.6, 0.65, 0.2]] as const) {
    const m = new THREE.Mesh(new THREE.CircleGeometry(r, 32), crater);
    m.position.set(x, y, 0.02);
    moon.add(m);
  }
  g.add(halo, moon);
  return g;
}

const SWARM_VERT = /* glsl */ `
  attribute vec3 aTarget; attribute vec4 aSeed;
  uniform float uTime, uForm, uMirror, uPx, uPokeAge; uniform vec3 uPoke;
  varying float vGlow;
  void main() {
    float t = uTime * (0.25 + aSeed.x * 0.35);
    float a = aSeed.y * 6.2831 + t;
    vec3 roam = vec3(cos(a) * (2.0 + aSeed.z * 3.6), 0.25 + aSeed.w * 5.5 + sin(t * 1.7 + aSeed.x * 40.0) * 0.4, sin(a) * (1.6 + aSeed.z * 3.2) - 0.8);
    float k = clamp(uForm * 1.7 - aSeed.x * 0.7, 0.0, 1.0);
    k = k * k * (3.0 - 2.0 * k);
    vec3 from = mix(vec3(roam.x, -0.4, roam.z), roam, smoothstep(0.0, 0.35, uForm + (1.0 - step(0.001, uForm)) * 0.0));
    vec3 p = mix(from, aTarget + vec3(sin(t * 3.1 + aSeed.y * 20.0), cos(t * 2.7 + aSeed.z * 20.0), sin(t * 2.3 + aSeed.w * 9.0)) * 0.035, k);
    // Mid-flight they swirl around the well's axis instead of flying straight.
    float sw = sin(k * 3.1416) * (1.4 + aSeed.w);
    p.xz = mat2(cos(sw), -sin(sw), sin(sw), cos(sw)) * p.xz;
    vec3 d = p - uPoke;
    float push = exp(-dot(d, d) * 0.45) * exp(-uPokeAge * 1.7) * smoothstep(0.0, 0.12, uPokeAge);
    p += (normalize(d + vec3(0.001)) + (aSeed.xyz - 0.5) * 1.6) * push * 2.4;
    p.y = max(p.y, 0.05) * uMirror;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vGlow = 0.62 + 0.38 * sin(uTime * (1.3 + aSeed.z * 2.5) + aSeed.y * 30.0);
    vGlow *= smoothstep(0.0, 0.12, uForm);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uPx * (0.6 + aSeed.w * 0.75) / -mv.z;
  }`;
const SWARM_FRAG = /* glsl */ `
  uniform float uAlpha; varying float vGlow;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float halo = pow(max(0.0, 1.0 - r), 2.4);
    float core = smoothstep(0.34, 0.08, r);
    vec3 c = mix(vec3(1.0, 0.52, 0.12), vec3(1.0, 0.95, 0.72), core);
    gl_FragColor = vec4(c, (halo * 0.55 + core) * vGlow * uAlpha);
  }`;

const WATER_VERT = /* glsl */ `
  varying vec3 vW;
  void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const WATER_FRAG = /* glsl */ `
  uniform float uTime, uGlow; uniform vec3 uRipples[${MAX_RIPPLES}];
  varying vec3 vW;
  vec2 slope(vec2 p) {
    vec2 s = vec2(cos(p.x * 2.1 + uTime * 0.9) + cos((p.x + p.y) * 3.3 - uTime * 1.2), cos(p.y * 2.6 - uTime * 0.8) + cos((p.x + p.y) * 3.3 - uTime * 1.2)) * 0.022;
    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      float age = uTime - uRipples[i].z;
      if (age < 0.0 || age > 5.0) continue;
      vec2 d = p - uRipples[i].xy; float r = length(d) + 0.0001;
      float front = age * 2.1;
      float env = exp(-pow((r - front + 0.7) * 1.35, 2.0)) * exp(-age * 0.8);
      s += d / r * cos((r - front) * 8.5) * env * 0.55;
    }
    return s;
  }
  void main() {
    vec2 s = slope(vW.xz);
    vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
    vec3 v = normalize(cameraPosition - vW);
    float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    vec3 refl = reflect(-v, n);
    float moon = pow(max(dot(refl, normalize(vec3(0.12, 0.72, -0.68))), 0.0), 90.0);
    float amber = pow(max(dot(refl, normalize(vec3(-vW.x, ${NUMBER_Y.toFixed(2)}, -0.6 - vW.z))), 0.0), 26.0);
    vec3 c = mix(vec3(0.012, 0.035, 0.075), vec3(0.09, 0.15, 0.30), fres);
    c += vec3(0.75, 0.82, 1.0) * moon * 0.9 + vec3(1.0, 0.58, 0.18) * amber * uGlow * 0.55;
    c += vec3(0.35, 0.45, 0.7) * clamp(dot(s, vec2(0.6, 0.8)), 0.0, 1.0) * 0.6;
    gl_FragColor = vec4(c, clamp(0.60 + fres * 0.25 + moon, 0.0, 1.0));
    #include <colorspace_fragment>
  }`;

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.18, "rgba(255,255,255,.55)");
  grad.addColorStop(0.5, "rgba(255,255,255,.12)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export function createStreakScene({ canvas, streak, still }: StreakSceneOptions): StreakScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(NIGHT);
  scene.fog = new THREE.Fog(NIGHT, 14, 40);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);

  scene.add(new THREE.HemisphereLight(0x8fa6e8, 0x24382f, 1.0));
  const moonLight = new THREE.DirectionalLight(0xc9d6ff, 2.1);
  moonLight.position.set(3, 10, 8);
  scene.add(moonLight);
  // The swarm's own light on the frog and the stones.
  const swarmLight = new THREE.PointLight(AMBER, 0, 22, 1.35);
  swarmLight.position.set(0, NUMBER_Y - 0.4, 0.6);
  scene.add(swarmLight);

  const glow = glowTexture();
  const sprite = (color: number, size: number, opacity = 1) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    s.scale.setScalar(size);
    return s;
  };

  scene.add(buildSky(glow));
  // A soft bloom behind the digits, and its reflection.
  const bloom = sprite(0xff9a2e, 1, 0);
  bloom.position.set(0, NUMBER_Y, -1.6);
  bloom.renderOrder = 2;
  const bloomBelow = sprite(0xff9a2e, 1, 0);
  bloomBelow.position.set(0, -NUMBER_Y, -1.6);
  bloomBelow.renderOrder = 1;
  scene.add(bloom, bloomBelow);

  // Everything that the water mirrors is built twice; the copy hangs upside down below the surface.
  const wall = buildWall();
  scene.add(wall);
  const wallBelow = new THREE.InstancedMesh(wall.geometry, wall.material, wall.count);
  wallBelow.instanceMatrix = wall.instanceMatrix;
  wallBelow.instanceColor = wall.instanceColor;
  wallBelow.scale.y = -1;
  scene.add(wallBelow);

  const makeStage = () => {
    const stage = new THREE.Group();
    const frog = buildFrog();
    frog.root.position.set(0, 0.1, 0.9);
    frog.root.scale.setScalar(1.1);
    const pad = buildPad();
    pad.position.set(0, 0.02, 0.85);
    pad.scale.setScalar(1.18);
    const lotus = buildLotus();
    lotus.position.set(2.9, 0.05, 0.6);
    lotus.scale.setScalar(1.25);
    const smallPad = buildPad();
    smallPad.scale.setScalar(0.55);
    smallPad.position.set(-3.1, 0.01, 0.2);
    stage.add(pad, smallPad, lotus, frog.root);
    return { stage, frog, pad, lotus, smallPad };
  };
  const above = makeStage();
  const below = makeStage();
  below.stage.scale.y = -1;
  scene.add(above.stage, below.stage);

  const water = new THREE.Mesh(
    new THREE.CircleGeometry(WELL_R + 6, 72),
    new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uGlow: { value: 0 },
        uRipples: { value: Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector3(0, 0, -100)) },
      },
    }),
  );
  water.rotation.x = -Math.PI / 2;
  water.renderOrder = 2;
  scene.add(water);
  const waterU = (water.material as THREE.ShaderMaterial).uniforms;

  // Swarm: more fireflies for more digits, so strokes stay equally dense.
  const rand = rng(4242);
  const text = String(streak);
  const count = 500 + 1100 * Math.min(text.length, 4);
  const swarmGeo = new THREE.BufferGeometry();
  const target = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const seeds = new Float32Array(count * 4).map(() => rand());
  swarmGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  swarmGeo.setAttribute("aTarget", target);
  swarmGeo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 4));
  const shared = { uTime: { value: 0 }, uForm: { value: 0 }, uPx: { value: 100 }, uPokeAge: { value: 99 }, uPoke: { value: new THREE.Vector3() } };
  const makeSwarm = (mirror: 1 | -1) => {
    const pts = new THREE.Points(
      swarmGeo,
      new THREE.ShaderMaterial({
        vertexShader: SWARM_VERT,
        fragmentShader: SWARM_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { ...shared, uMirror: { value: mirror }, uAlpha: { value: mirror === 1 ? 1 : 0.85 } },
      }),
    );
    pts.frustumCulled = false;
    pts.renderOrder = mirror === 1 ? 3 : 1;
    scene.add(pts);
    return pts;
  };
  makeSwarm(1);
  makeSwarm(-1);
  const layoutDigits = (maxWidth: number) => {
    const r = rng(99);
    textPoints(text, count, 3, maxWidth, r).forEach((p, i) => target.setXYZ(i, p.x, p.y + NUMBER_Y, -0.6 + (r() - 0.5) * 0.3));
    target.needsUpdate = true;
  };

  // The messenger that wakes the frog.
  const messenger = sprite(0xffc46a, 1.1);
  const messengerCore = sprite(0xfff2cc, 0.35);
  const messengerBelow = sprite(0xffc46a, 1.1, 0.5);
  scene.add(messenger, messengerCore, messengerBelow);
  for (const s of [messenger, messengerCore]) s.renderOrder = 4;

  let ripple = 0;
  const addRipple = (x: number, z: number, t: number) => {
    (waterU.uRipples!.value as THREE.Vector3[])[ripple++ % MAX_RIPPLES]!.set(x, z, t);
  };

  // --- camera, layout -------------------------------------------------------------------------------------
  let camZ = 9;
  const look = new THREE.Vector2();
  const lean = new THREE.Vector2();
  const resize = () => {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Portrait: a wider lens and digits that fit the narrow view.
    camera.fov = camera.aspect < 0.8 ? 54 : 43;
    camZ = 11.5;
    camera.updateProjectionMatrix();
    shared.uPx.value = h * renderer.getPixelRatio() * (camera.aspect < 0.8 ? 0.17 : 0.235);
    const visible = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * (camZ + 0.6) * camera.aspect;
    layoutDigits(Math.min(visible * 0.74, 9));
  };

  // --- frog acting ----------------------------------------------------------------------------------------
  let jumpAt = still ? -100 : T_JUMP;
  let jumpKind = 0;
  let landed = still;
  const pose = (rig: FrogRig, t: number, awake: number) => {
    const j = (t - jumpAt) / JUMP_S;
    const air = j > 0.16 && j < 0.86 ? (j - 0.16) / 0.7 : -1;
    const lift = air >= 0 ? 4 * air * (1 - air) : 0;
    const crouch = j > 0 && j <= 0.16 ? Math.sin((j / 0.16) * Math.PI * 0.5) : 0;
    const settle = j >= 0.86 && j < 1.5 ? Math.exp(-(j - 0.86) * 9) * Math.cos((j - 0.86) * 30) : 0;
    const breath = Math.sin(t * (awake > 0.5 ? 2.6 : 1.3)) * 0.018;
    rig.root.position.y = 0.1 + lift * 2.5;
    const sy = 1 + breath - crouch * 0.3 - settle * 0.24 + lift * 0.1;
    rig.spin.scale.set(1 / Math.sqrt(sy), sy, 1 / Math.sqrt(sy));
    rig.spin.position.y = FROG_MID * sy;
    const turn = air >= 0 ? smooth(air) * Math.PI * 2 : 0;
    rig.spin.rotation.set(jumpKind === 0 ? -turn : 0, jumpKind === 1 ? turn * 2 : 0, jumpKind === 2 ? turn : 0);
    rig.legs.forEach((l, i) => l.rotation.set(lift * 1.1, 0, (i ? 1 : -1) * lift * 0.5));
    rig.arms.forEach((a, i) => a.rotation.set(-lift * 1.5, 0, (i ? 1 : -1) * lift * 0.9));
    rig.throat.scale.z = 0.5 + Math.max(0, Math.sin(t * 2.6)) * 0.05 * awake;
    const blink = awake > 0.99 && t % 4.3 < 0.16 ? 1 : 0;
    const shut = Math.max(1 - awake, blink);
    // Lid open = tipped back behind the eye; shut = rolled down over the front.
    for (const l of rig.lids) l.rotation.x = -0.75 + shut * 2.05;
    rig.body.rotation.x = (1 - awake) * 0.1;
    rig.root.rotation.y = lean.x * 0.35 * awake;
  };

  const path = (t: number, out: THREE.Vector3) => {
    const k = smooth(t / T_TOUCH);
    if (t < T_TOUCH) out.set(Math.sin(k * 9) * 1.5 * (1 - k), THREE.MathUtils.lerp(11, 1.6, k), 1.75 + Math.cos(k * 9) * 0.9 * (1 - k));
    else {
      const f = t - T_TOUCH;
      out.set(Math.sin(f * 5) * 0.3 * f, 1.6 + f * f * 1.6, 1.75 - f * 0.5);
    }
  };

  const draw = (t: number) => {
    shared.uTime.value = t;
    waterU.uTime!.value = t;
    const form = still ? 1 : clamp01((t - T_SWARM) / SWARM_S);
    shared.uForm.value = form;
    shared.uPokeAge.value = t - pokeAt;
    const formed = smooth(form);
    waterU.uGlow!.value = formed;
    swarmLight.intensity = formed * (21 + Math.sin(t * 2.2) * 2);
    for (const b of [bloom, bloomBelow]) {
      b.material.opacity = formed * (0.3 + Math.sin(t * 1.6) * 0.03);
      b.scale.set(6 + text.length * 2.4, 8, 1);
    }

    const awake = still ? 1 : smooth((t - T_TOUCH - 0.05) / 0.25);
    pose(above.frog, t, awake);
    pose(below.frog, t, awake);
    for (const s of [above, below]) {
      const bob = Math.sin(t * 0.9) * 0.018;
      const dip = Math.exp(-Math.max(0, t - jumpAt - JUMP_S * 0.86) * 4) * (t > jumpAt + JUMP_S * 0.86 ? 0.07 : 0);
      s.pad.position.y = 0.02 + bob - dip;
      s.lotus.position.y = 0.05 + Math.sin(t * 0.8 + 2) * 0.02;
      s.lotus.rotation.z = Math.sin(t * 0.7) * 0.05;
      s.smallPad.position.y = 0.01 + Math.sin(t * 0.8 + 4) * 0.015;
    }
    if (!landed && t > jumpAt + JUMP_S * 0.86) {
      landed = true;
      addRipple(0, 0.9, t);
      addRipple(0, 0.9, t + 0.25);
    }

    path(t, messenger.position);
    const fade = still ? 0 : 1 - smooth((t - T_JUMP) / 0.6);
    const pulse = 0.85 + Math.sin(t * 11) * 0.15;
    messenger.material.opacity = fade * pulse;
    messengerCore.material.opacity = fade;
    messengerBelow.material.opacity = fade * 0.5;
    messengerCore.position.copy(messenger.position);
    messengerBelow.position.copy(messenger.position).setY(-messenger.position.y);

    // Follow the firefly down from the well mouth, then drift with the pointer.
    lean.lerp(look, still ? 1 : 0.045);
    const down = still ? 1 : smooth(t / (T_TOUCH + 0.5));
    const portrait = camera.aspect < 0.8;
    camera.position.set(lean.x * 0.9 + (1 - down) * 0.8, THREE.MathUtils.lerp(2.4, 3.1, down) + lean.y * 0.5, camZ);
    camera.lookAt(lean.x * 0.25, THREE.MathUtils.lerp(RIM_Y + 1.6, portrait ? 2.4 : 1.95, down), -0.3);
    renderer.render(scene, camera);
  };

  // --- input ----------------------------------------------------------------------------------------------
  let pokeAt = -100;
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const surface = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const digits = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0.6);
  let now = 0;
  const toNdc = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  };
  const onMove = (e: PointerEvent) => {
    toNdc(e);
    look.copy(ndc);
  };
  const onDown = (e: PointerEvent) => {
    toNdc(e);
    ray.setFromCamera(ndc, camera);
    if (ray.intersectObject(above.frog.root, true).length > 0) {
      if (now > jumpAt + JUMP_S && now > T_SWARM) {
        jumpKind = (jumpKind + 1) % 3;
        jumpAt = now;
        landed = false;
      }
      return;
    }
    const onWater = ray.ray.intersectPlane(surface, hit);
    if (onWater && Math.hypot(hit.x, hit.z) < WELL_R) addRipple(hit.x, hit.z, now);
    else if (!ray.ray.intersectPlane(digits, hit)) return;
    shared.uPoke.value.copy(hit);
    pokeAt = now;
  };

  resize();
  const ro = new ResizeObserver(() => {
    resize();
    if (still) draw(0);
  });
  ro.observe(canvas);
  // The digits are drawn with the display font; lay them out again if it arrives late.
  let disposed = false;
  void document.fonts.load('800 210px "Bricolage Grotesque Variable"', text).then(() => {
    if (disposed) return;
    resize();
    if (still) draw(0);
  }, () => {});

  if (still) draw(0);
  else {
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerdown", onDown);
    let last: number | undefined;
    renderer.setAnimationLoop((ms: number) => {
      // Capped step: coming back from a hidden tab resumes the show instead of skipping it.
      now += last === undefined ? 0 : Math.min(0.05, (ms - last) / 1000);
      last = ms;
      draw(now);
    });
  }

  return {
    dispose() {
      disposed = true;
      ro.disconnect();
      renderer.setAnimationLoop(null);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerdown", onDown);
      scene.traverse((o) => {
        const m = o as Partial<THREE.Mesh>;
        m.geometry?.dispose();
        for (const mat of m.material ? [m.material].flat() : []) mat.dispose();
      });
      glow.dispose();
      renderer.dispose();
    },
  };
}
