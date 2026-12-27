/**
 * The streak show: the bottom of the well in 3D (three.js, loaded on demand). A firefly drops from the well mouth and
 * wakes the sleeping frog; it somersaults, and a swarm rises off the water and spells the streak. Everything is
 * procedural (no model or texture files). Tap the frog: another flip. Tap anywhere else: ripples, and the swarm
 * scatters and comes back.
 */
import * as THREE from "three";
import type { Condition, Phase } from "../../core/weather";
import { buildFall, lightning, NOISE, outdoorPalette, type Palette } from "./outdoors";
import {
  AMBER, buildFrog, buildLotus, buildPad, buildWall, buildWater, clamp01, disposeScene, dressFrog, FROG_MID, glowTexture, mirrorWall, NIGHT, NUMBER_Y, RIM_Y,
  rng, smooth, WELL_R, type FrogRig,
} from "./wellKit";

export interface StreakSceneOptions {
  canvas: HTMLCanvasElement;
  streak: number;
  /** The learner's own sky. The well stays dim even at noon, so the fireflies can be read. */
  phase: Phase;
  weather: Condition;
  /** No intro and no camera drift: the settled scene, drawn once. */
  still: boolean;
}

export interface StreakScene {
  dispose(): void;
}

/** Intro timeline (seconds). */
const T_TOUCH = 1.7;
const T_JUMP = 2.25;
const JUMP_S = 1.15;
const T_SWARM = 2.7;
const SWARM_S = 2.6;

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

/** The sky over the well mouth, seen while the camera is still looking up. */
function buildSky(glow: THREE.Texture, p: Palette): THREE.Group {
  const rand = rng(5);
  const g = new THREE.Group();
  const back = new THREE.Mesh(
    new THREE.PlaneGeometry(170, 100),
    new THREE.ShaderMaterial({
      depthWrite: false,
      uniforms: { uSky: { value: p.sky }, uCloud: { value: p.cloud }, uShade: { value: p.cloudShade }, uCover: { value: p.cover } },
      vertexShader: `varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `uniform vec3 uSky[4], uCloud, uShade; uniform float uCover; varying vec2 vP;
        ${NOISE}
        void main() {
          float h = clamp((vP.y + 47.0) / 40.0, 0.0, 1.0);
          vec3 col = mix(mix(uSky[3], uSky[2], smoothstep(0.0, 0.3, h)), mix(uSky[1], uSky[0], smoothstep(0.55, 1.0, h)), smoothstep(0.2, 0.65, h));
          vec2 q = vP * vec2(0.07, 0.16); float n = 0.0, a = 0.5;
          for (int i = 0; i < 5; i++) { n += a * noise(q); q = q * 2.03 + 7.1; a *= 0.5; }
          float e = mix(0.62, 0.2, uCover);
          col = mix(col, mix(uShade, uCloud, smoothstep(e, e + 0.4, n)), smoothstep(e, e + 0.22, n) * 0.85);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    }),
  );
  back.position.set(0, 50, -33);
  back.renderOrder = -2;
  g.add(back);
  if (p.stars > 0) {
    const pos: number[] = [];
    for (let i = 0; i < 420; i++) pos.push((rand() - 0.5) * 70, 9 + rand() * 32, -26 - rand() * 6);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.add(new THREE.Points(geo, new THREE.PointsMaterial({ map: glow, color: 0xdfe6ff, size: 0.75, opacity: p.stars, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })));
  }
  if (!p.disc) return g;
  const disc = new THREE.Mesh(new THREE.CircleGeometry(1.75, 64), new THREE.MeshBasicMaterial({ color: p.discColor, fog: false, toneMapped: false }));
  disc.position.set(2.6, 22, -25);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: p.discColor, opacity: 0.55, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  halo.scale.setScalar(p.disc === "sun" ? 22 : 15);
  halo.position.copy(disc.position).setZ(-27);
  if (p.disc === "moon") {
    const crater = new THREE.MeshBasicMaterial({ color: 0xdccfa4, fog: false, toneMapped: false });
    for (const [x, y, r] of [[-0.55, 0.4, 0.32], [0.5, -0.45, 0.46], [0.6, 0.65, 0.2]] as const) {
      const m = new THREE.Mesh(new THREE.CircleGeometry(r, 32), crater);
      m.position.set(x, y, 0.02);
      disc.add(m);
    }
  }
  g.add(halo, disc);
  return g;
}

/** Daylight falling in through the well mouth. */
function buildShaft(p: Palette): THREE.Mesh {
  const shaft = new THREE.Mesh(
    new THREE.PlaneGeometry(13, 15),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: p.back }, uAlpha: { value: p.disc ? 0.17 : 0.08 } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 uColor; uniform float uAlpha; varying vec2 vUv;
        void main() { float x = abs(vUv.x - 0.5 - (vUv.y - 0.5) * 0.22) * 2.0;
          gl_FragColor = vec4(uColor, uAlpha * smoothstep(0.62, 0.1, x) * smoothstep(0.0, 0.7, vUv.y) * smoothstep(0.8, 0.6, vUv.y)); }`,
    }),
  );
  shaft.position.set(0, 7.4, -3.4);
  return shaft;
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

export function createStreakScene({ canvas, streak, phase, weather, still }: StreakSceneOptions): StreakScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  const scene = new THREE.Scene();
  const pal = outdoorPalette(phase, weather);
  const air = new THREE.Color(NIGHT).lerp(pal.sky[2], phase === "night" ? 0 : pal.dark ? 0.16 : 0.3);
  scene.background = air;
  scene.fog = new THREE.Fog(air, weather === "fog" ? 6 : 14, weather === "fog" ? 30 : 40);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);

  scene.add(new THREE.HemisphereLight(pal.fill, 0x24382f, pal.dark ? 1.1 : 1.35));
  const moonLight = new THREE.DirectionalLight(pal.key, pal.keyPower * 1.1);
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

  scene.add(buildSky(glow, pal));
  if (!pal.dark) scene.add(buildShaft(pal));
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
  const wallBelow = mirrorWall(wall);
  scene.add(wallBelow);

  const makeStage = () => {
    const stage = new THREE.Group();
    const frog = buildFrog();
    dressFrog(frog, phase, weather);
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

  const water = buildWater();
  scene.add(water.mesh);
  const waterU = water.uniforms;
  const addRipple = water.ripple;
  waterU.uGlint!.value = pal.disc ? 1 : 0.12;
  if (!pal.dark) {
    waterU.uDeep!.value.set(0.02, 0.07, 0.085);
    waterU.uFar!.value.setFromColor(pal.sky[2]).multiplyScalar(0.5);
  }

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
  if (pal.fall) scene.add(buildFall(pal, shared.uTime, rng(31)));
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
  let nextDrop = 0;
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
    const blink = awake > 0.99 && (t + 1) % 4.3 < 0.16 ? 1 : 0;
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

    if (pal.fall === "rain" && !still && t > nextDrop) {
      nextDrop = t + 0.4 + Math.random() * 0.5;
      addRipple((Math.random() - 0.5) * 9, Math.random() * 5 - 1, t);
    }
    if (pal.storm && !still) moonLight.intensity = pal.keyPower * 1.1 + lightning(t) * 6;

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
      disposeScene(scene);
      glow.dispose();
      renderer.dispose();
    },
  };
}
