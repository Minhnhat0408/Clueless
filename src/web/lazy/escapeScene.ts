/**
 * The escape show, played when all of the day's steps are done: the frog climbs the well ledge by ledge, somersaults over
 * the rim and lands in the open, under the learner's own sky (outdoors.ts). The intro is a pure function of time, so the
 * still frame is just a late moment of it. Afterwards: tap the frog for a flip, tap elsewhere to scatter the fireflies
 * (or, by day, the dandelion seeds) and send a gust through the grass.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Condition, Phase } from "../../core/weather";
import { buildOutdoors, lightning, outdoorPalette } from "./outdoors";
import {
  buildFrog, buildLotus, buildPad, buildWall, buildWater, clamp01, disposeScene, dressFrog, FROG_MID, glowTexture, mirrorWall, rng, smooth, WELL_R,
  type FrogRig,
} from "./wellKit";

export interface EscapeSceneOptions {
  canvas: HTMLCanvasElement;
  phase: Phase;
  weather: Condition;
  /** No climb and no motion: the frog on the rim, drawn once. */
  still: boolean;
}

export interface EscapeScene {
  /** The shaders are ready and the show has begun. */
  ready: Promise<void>;
  dispose(): void;
}

interface Hop {
  at: number;
  dur: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** Height above the straight line, and how far the leap swings away from the wall. */
  arc: number;
  bulge: number;
}

const FROG_SCALE = 1.05;
const CAP_TOP = 11.86;
const T_LAND = 4.3;
/** When the still frame is taken: settled, eyes open. */
const T_STILL = 9;
const FLIP_S = 1.05;

/** Pad, three ledges, rim. `reach`: how far the ledges sit from the middle (less in portrait). */
function climb(reach: number): Hop[] {
  const stops = [
    new THREE.Vector3(0, 0.12, -5.2),
    new THREE.Vector3(-reach, 2.9, -7.25),
    new THREE.Vector3(reach, 5.7, -7.25),
    new THREE.Vector3(-reach * 0.9, 8.5, -7.25),
    new THREE.Vector3(0, CAP_TOP, -8.95),
  ];
  const times = [[1.0, 0.52, 1.0, 0.9], [1.66, 0.48, 1.0, 1.1], [2.26, 0.46, 1.0, 1.1], [3.06, T_LAND - 3.06, 2.5, 1.7]] as const;
  return times.map(([at, dur, arc, bulge], i) => ({ at, dur, arc, bulge, from: stops[i]!, to: stops[i + 1]! }));
}

const SWARM_VERT = /* glsl */ `
  attribute vec4 aSeed; attribute vec3 aHome;
  uniform float uTime, uPx, uPokeAge, uStart; uniform vec3 uRayO, uRayD;
  varying float vGlow, vSpin;
  void main() {
    // Up out of the well in a loose spiral, over the rim, then away over the meadow.
    float age = uTime - uStart - aSeed.x * 1.7;
    float k = clamp(age / (2.2 + aSeed.y * 1.4), 0.0, 1.0);
    float a = aSeed.z * 6.2831 + age * 1.5;
    float rad = 0.5 + aSeed.w * 2.4;
    vec3 well = vec3(cos(a) * rad, mix(6.0, 13.6 + aSeed.y * 2.6, smoothstep(0.0, 0.75, k)), -6.5 + sin(a) * rad * 0.5);
    float t = uTime * (0.35 + aSeed.y * 0.4);
    vec3 roam = aHome + vec3(sin(t + aSeed.x * 40.0) * 1.5, sin(t * 1.6 + aSeed.z * 30.0) * 0.55, cos(t * 0.8 + aSeed.w * 20.0) * 1.2);
    #ifdef SEEDS
      // Seeds never settle: the wind carries them across and brings them round again.
      float run = uTime * (0.5 + aSeed.y * 0.8);
      roam = vec3(mod(aHome.x + run + 20.0, 40.0) - 20.0, aHome.y + sin(t * 1.3 + aSeed.z * 30.0) * 0.7 + 0.6, aHome.z);
    #endif
    float s = smoothstep(0.42, 1.0, k);
    vec3 p = mix(well, roam, s);
    vec3 d = p - uRayO; d -= uRayD * dot(d, uRayD);
    float reach = 1.0 + distance(p, uRayO) * 0.07;
    float push = exp(-dot(d, d) / (reach * reach * 2.2)) * exp(-uPokeAge * 1.5) * smoothstep(0.0, 0.14, uPokeAge);
    p += (normalize(d + 0.001) + (aSeed.xyz - 0.35) * 1.2) * push * 2.2 * reach;
    vec4 mv = viewMatrix * vec4(p, 1.0);
    vGlow = step(0.0, age) * smoothstep(0.0, 0.1, k) * smoothstep(1.2, 3.2, -mv.z);
    #ifdef SEEDS
      vGlow *= smoothstep(20.0, 16.0, abs(p.x) * s);
    #else
      vGlow *= mix(1.0, 0.45 + 0.55 * sin(uTime * (1.1 + aSeed.y * 2.2) + aSeed.x * 40.0), s);
    #endif
    vSpin = aSeed.z * 6.28 + sin(uTime * (0.6 + aSeed.w) + aSeed.x * 9.0) * 0.7;
    gl_Position = projectionMatrix * mv;
    gl_PointSize = min(uPx * (0.6 + aSeed.w * 0.8) / -mv.z, uPx * 0.4);
  }`;
const FIREFLY_FRAG = /* glsl */ `
  varying float vGlow;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float core = smoothstep(0.3, 0.06, r);
    vec3 c = mix(vec3(1.0, 0.55, 0.12), vec3(1.0, 0.96, 0.74), core);
    gl_FragColor = vec4(c, (pow(max(0.0, 1.0 - r), 2.4) * 0.6 + core) * max(vGlow, 0.0));
  }`;
/** A dandelion seed: a fan of filaments, a stalk and the seed. */
const SEED_FRAG = /* glsl */ `
  uniform vec3 uInk, uStem; varying float vGlow, vSpin;
  void main() {
    vec2 q = (gl_PointCoord - 0.5) * 2.0;
    q = mat2(cos(vSpin), -sin(vSpin), sin(vSpin), cos(vSpin)) * q;
    vec2 f = q - vec2(0.0, 0.05);
    float r = length(f), a = atan(f.x, -f.y);
    float fan = smoothstep(1.45, 1.05, abs(a)) * smoothstep(0.86, 0.6, r);
    float hair = fan * (0.12 + 0.75 * pow(0.5 + 0.5 * cos(a * 17.0), 3.0)) * smoothstep(0.0, 0.12, r);
    float tips = fan * smoothstep(0.35, 0.75, r) * 0.45;
    float stalk = smoothstep(0.045, 0.01, abs(q.x)) * step(0.0, f.y) * step(q.y, 0.68);
    float seed = smoothstep(0.1, 0.06, length((q - vec2(0.0, 0.72)) * vec2(1.6, 0.7)));
    float body = max(stalk * 0.7, seed);
    gl_FragColor = vec4(mix(uInk, uStem, body), max(max(hair, tips), body) * vGlow);
    #include <colorspace_fragment>
  }`;
const SNOWBALL_FRAG = /* glsl */ `
  uniform vec3 uInk; varying float vGlow;
  void main() { gl_FragColor = vec4(uInk, smoothstep(0.42, 0.12, length(gl_PointCoord - 0.5)) * vGlow); \n#include <colorspace_fragment>\n }`;

const BURST_FRAG = /* glsl */ `
  uniform vec3 uColor; uniform float uAge, uTime; varying vec2 vUv;
  void main() {
    vec2 q = vUv * 2.0 - 1.0; float r = length(q), a = atan(q.y, q.x);
    float rays = pow(0.5 + 0.5 * sin(a * 9.0 + uTime * 0.25 + sin(a * 4.0) * 1.3), 2.0) * 0.6 + pow(0.5 + 0.5 * sin(a * 14.0 - uTime * 0.18), 3.0) * 0.4;
    float grow = 1.0 - exp(-max(uAge, 0.0) * 5.0);
    float flash = exp(-max(uAge, 0.0) * 1.9) * step(0.0, uAge);
    float fade = pow(max(0.0, 1.0 - r / (0.25 + 0.75 * grow)), 1.6);
    float ring = exp(-pow((r - grow * 0.95) * 16.0, 2.0)) * flash * 0.5 * smoothstep(1.0, 0.8, r);
    // What stays afterwards is hollow in the middle: nothing odd shows when the frog jumps out of the way.
    float rest = grow * smoothstep(0.03, 0.24, r);
    float light = fade * (flash * 1.15 + rest * 0.16) + rays * fade * (flash + rest * 0.24) + ring;
    gl_FragColor = vec4(uColor, clamp(light, 0.0, 1.0));
    #include <colorspace_fragment>
  }`;

const UV_VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export function createEscapeScene({ canvas, phase, weather, still }: EscapeSceneOptions): EscapeScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  const pal = outdoorPalette(phase, weather);
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
  const glow = glowTexture();
  const rand = rng(808);

  // --- light: dim and blue-green at the bottom, the sky's own colours at the top ------------------------------
  const deep = new THREE.Color(0x5f8fa8);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x24382f, 1);
  const key = new THREE.DirectionalLight(0xffffff, 1);
  key.position.set(-3, 7, 9);
  const back = new THREE.DirectionalLight(pal.back, 0);
  back.position.set(4, 5, -8);
  scene.add(hemi, key, back);

  const out = buildOutdoors(pal, small ? 15000 : 34000);
  scene.add(out.group);

  // --- the well ------------------------------------------------------------------------------------------------
  const wall = buildWall();
  // Deeper stones are darker: the light comes from above.
  const tint = new THREE.Color();
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < wall.count; i++) {
    wall.getMatrixAt(i, m4);
    wall.getColorAt(i, tint);
    wall.setColorAt(i, tint.multiplyScalar(0.62 + 0.75 * clamp01(m4.elements[13]! / 11.5) ** 1.6));
  }
  const backing = new THREE.Mesh(
    new THREE.CylinderGeometry(WELL_R + 0.45, WELL_R + 0.45, 24, 64, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x070a14, side: THREE.BackSide }),
  );
  backing.position.y = -0.6;
  const water = buildWater();
  scene.add(wall, mirrorWall(wall), backing, water.mesh);

  // Capstones: a broad lip to land on.
  const stone = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  const o = new THREE.Object3D();
  const caps = new THREE.InstancedMesh(new RoundedBoxGeometry(1.95, 0.5, 2.05, 4, 0.16), stone, 20);
  for (let i = 0; i < 20; i++) {
    const a = Math.PI * 1.5 + (i - 9.5 + 0.5) * 0.2215;
    o.position.set(Math.cos(a) * 9.1, CAP_TOP - 0.25 - rand() * 0.05, Math.sin(a) * 9.1);
    o.rotation.set((rand() - 0.5) * 0.04, -a, (rand() - 0.5) * 0.04);
    o.scale.set(0.95 + rand() * 0.1, 1, 0.97);
    if (i === 9) {
      // The frog's own stone lies level.
      o.position.y = CAP_TOP - 0.25;
      o.rotation.set(0, -a, 0);
    }
    o.updateMatrix();
    caps.setMatrixAt(i, o.matrix);
    if (pal.fall === "snow") tint.setHSL(0.6, 0.12, 0.72 + rand() * 0.1);
    else if (rand() < 0.3) tint.setHSL(0.27, 0.24, 0.27 + rand() * 0.06);
    else tint.setHSL(0.1, 0.07, 0.34 + rand() * 0.09);
    caps.setColorAt(i, tint);
  }
  caps.frustumCulled = false;
  scene.add(caps);

  // Ledges and their corbels, moved into place by the layout.
  const ledgeGeo = new RoundedBoxGeometry(2.7, 0.42, 2.4, 4, 0.15);
  const corbelGeo = new RoundedBoxGeometry(1.7, 0.55, 1.9, 3, 0.16);
  const ledges = [0.2, 0.26, 0.33].map((light, i) => {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(i === 1 ? 0.3 : 0.6, 0.16, light), roughness: 0.9 });
    const slab = new THREE.Mesh(ledgeGeo, mat);
    slab.position.y = -0.21;
    const corbel = new THREE.Mesh(corbelGeo, mat);
    corbel.position.set(0, -0.62, -0.25);
    g.add(slab, corbel);
    const moss = new THREE.MeshStandardMaterial({ color: 0x46753e, roughness: 1 });
    for (let k = 0; k < 13; k++) {
      const tuft = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), moss);
      const s = 0.07 + rand() * 0.12;
      tuft.scale.set(s * 1.4, s * (0.5 + rand() * 0.9), s);
      tuft.position.set((rand() - 0.5) * 2.5, -0.02 - rand() * 0.12, 1.1 + rand() * 0.06);
      g.add(tuft);
    }
    scene.add(g);
    return g;
  });

  const pad = buildPad();
  pad.scale.setScalar(1.1);
  const lotus = buildLotus();
  lotus.scale.setScalar(1.15);
  lotus.position.set(2.5, 0.05, -4.9);
  scene.add(pad, lotus);

  // Light falling in through the mouth.
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(2.2, 1.7, 13, 48, 1, true),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 vUv; varying float vFace; void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vFace = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uAlpha; varying vec2 vUv; varying float vFace;
        void main() { gl_FragColor = vec4(uColor, uAlpha * pow(vFace, 2.5) * (0.25 + 0.75 * vUv.y) * smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.7, vUv.y)); \n#include <colorspace_fragment>\n }`,
      uniforms: { uColor: { value: pal.sky[2].clone().lerp(pal.burst, 0.35) }, uAlpha: { value: 0 } },
    }),
  );
  shaft.position.set(0, 6, -4.0);
  shaft.renderOrder = 3;
  scene.add(shaft);

  // --- the frog ------------------------------------------------------------------------------------------------
  const frog = buildFrog();
  dressFrog(frog, phase, weather);
  frog.root.scale.setScalar(FROG_SCALE);
  const twin = buildFrog();
  dressFrog(twin, phase, weather);
  twin.root.scale.setScalar(FROG_SCALE);
  const underwater = new THREE.Group();
  underwater.scale.y = -1;
  underwater.add(twin.root);
  for (const rig of [frog, twin]) {
    for (const lid of rig.lids) {
      // Wide awake: the eyes stand out further and the pupils are rounder than in the streak show.
      const eyeball = lid.parent!;
      eyeball.position.z += 0.05;
      eyeball.position.y += 0.03;
      eyeball.children[1]!.scale.y = 0.125;
    }
  }
  scene.add(frog.root, underwater);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.1, 2.3),
    new THREE.MeshBasicMaterial({ map: glow, color: 0x05070f, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 1;
  scene.add(shadow);

  // --- burst, swarm, dust --------------------------------------------------------------------------------------
  const burst = new THREE.Mesh(
    new THREE.PlaneGeometry(17, 17),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      // Added light is invisible on a bright sky, so by day the rays are painted over it instead.
      blending: pal.dark ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: UV_VERT,
      fragmentShader: BURST_FRAG,
      uniforms: { uColor: { value: pal.burst }, uAge: { value: -1 }, uTime: { value: 0 } },
    }),
  );
  burst.position.set(0, CAP_TOP + 0.95, -9.85);
  scene.add(burst);
  const burstU = burst.material.uniforms;

  const kind = pal.fall === "snow" ? "snow" : pal.dark ? "fireflies" : "seeds";
  const count = kind === "seeds" ? (small ? 170 : 300) : small ? 600 : 1050;
  const swarmGeo = new THREE.BufferGeometry();
  const home = new Float32Array(count * 3);
  const seed = new Float32Array(count * 4).map(() => rand());
  for (let i = 0; i < count; i++) {
    const near = rand();
    const z = -10.5 - 26 * near ** 1.6;
    home.set([(rand() - 0.5) * (kind === "seeds" ? 40 : 16 + (-z - 10) * 1.6), 11.9 + rand() ** 2.3 * (3 + near * 5), kind === "seeds" ? -5.5 - near * 14 : z], i * 3);
  }
  swarmGeo.setAttribute("position", new THREE.BufferAttribute(home, 3));
  swarmGeo.setAttribute("aHome", new THREE.BufferAttribute(home, 3));
  swarmGeo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
  const swarmU = {
    uTime: { value: 0 }, uPx: { value: 100 }, uPokeAge: { value: 99 }, uStart: { value: still ? -20 : T_LAND - 0.75 },
    uRayO: { value: new THREE.Vector3() }, uRayD: { value: new THREE.Vector3(0, 0, -1) },
    uInk: { value: new THREE.Color(0xffffff) }, uStem: { value: new THREE.Color(0x8a6a4a) },
  };
  const swarm = new THREE.Points(swarmGeo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: kind === "fireflies" ? THREE.AdditiveBlending : THREE.NormalBlending,
    defines: kind === "seeds" ? { SEEDS: "" } : {},
    vertexShader: SWARM_VERT,
    fragmentShader: { fireflies: FIREFLY_FRAG, seeds: SEED_FRAG, snow: SNOWBALL_FRAG }[kind],
    uniforms: swarmU,
  }));
  swarm.frustumCulled = false;
  swarm.renderOrder = 6;
  scene.add(swarm);

  // Puffs of dust (stone) or drops (water) at every take-off and landing.
  const PUFF = 16;
  const puffs: { at: number; p: THREE.Vector3; wet: boolean }[] = [];
  const dustGeo = new THREE.BufferGeometry();
  const dustPos = new THREE.BufferAttribute(new Float32Array(PUFF * 6 * 3), 3);
  const dustLook = new THREE.BufferAttribute(new Float32Array(PUFF * 6 * 2), 2);
  dustGeo.setAttribute("position", dustPos);
  dustGeo.setAttribute("aLook", dustLook);
  const dustU = { uPx: { value: 100 }, uColor: { value: new THREE.Color(0xd9d3c4).lerp(pal.sky[2], 0.3) } };
  const dust = new THREE.Points(dustGeo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: dustU,
    vertexShader: `attribute vec2 aLook; uniform float uPx; varying float vA; void main() { vA = aLook.y; vec4 mv = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = uPx * aLook.x / -mv.z; }`,
    fragmentShader: `uniform vec3 uColor; varying float vA; void main() { gl_FragColor = vec4(uColor, smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5)) * vA); \n#include <colorspace_fragment>\n }`,
  }));
  dust.frustumCulled = false;
  dust.renderOrder = 4;
  scene.add(dust);
  const drawDust = (t: number) => {
    for (let n = 0; n < 6; n++) {
      const puff = puffs[n];
      const age = puff ? t - puff.at : -1;
      for (let i = 0; i < PUFF; i++) {
        const k = n * PUFF + i;
        const life = puff?.wet ? 0.75 : 0.6 + (i % 5) * 0.08;
        if (!puff || age < 0 || age > life) {
          dustLook.setXY(k, 0, 0);
          continue;
        }
        const a = (i / PUFF) * Math.PI * 2 + n;
        const v = 1 + ((i * 7) % 5) * 0.16;
        const reach = 0.75 + (1 - Math.exp(-age * 6)) * 0.75 * v;
        const y = puff.wet ? age * (3.4 * v) - age * age * 9 : 0.08 + age * 0.45 * v;
        dustPos.setXYZ(k, puff.p.x + Math.cos(a) * reach, puff.p.y + y, puff.p.z + Math.sin(a) * reach * 0.7);
        dustLook.setXY(k, puff.wet ? 0.09 * v : 0.3 + age * 0.9, (1 - age / life) * (puff.wet ? 0.8 : 0.34));
      }
    }
    dustPos.needsUpdate = true;
    dustLook.needsUpdate = true;
  };

  // --- layout --------------------------------------------------------------------------------------------------
  let hops = climb(2.2);
  let portrait = false;
  const layout = () => {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    portrait = camera.aspect < 0.8;
    camera.fov = portrait ? 54 : 43;
    camera.updateProjectionMatrix();
    out.setAspect(portrait);
    hops = climb(portrait ? 1.15 : 2.2);
    hops.slice(0, 3).forEach((hop, i) => ledges[i]!.position.set(hop.to.x, hop.to.y, hop.to.z - 0.1));
    puffs.length = 0;
    hops.forEach((hop, i) => puffs.push({ at: hop.at + hop.dur, p: hop.to, wet: false }, ...(i === 0 ? [{ at: hop.at, p: hop.from, wet: true }] : [])));
    const px = h * renderer.getPixelRatio() * (portrait ? 0.8 : 1);
    swarmU.uPx.value = px * { fireflies: 0.24, seeds: 0.4, snow: 0.14 }[kind];
    dustU.uPx.value = px;
  };
  if (!still) {
    water.ripple(0, -5.2, 1.02);
    water.ripple(0, -5.2, 1.25);
    out.gust(0, -9, T_LAND);
  }

  // --- acting --------------------------------------------------------------------------------------------------
  let flipAt = -100;
  let flipKind = 0;
  const feet = new THREE.Vector3();
  const ground = new THREE.Vector3();
  const lean = new THREE.Vector2();
  const look = new THREE.Vector2();

  /** Where the frog stands or, mid-leap, the point on the straight line below it. */
  const track = (t: number, into: THREE.Vector3) => {
    into.copy(hops[0]!.from);
    for (const h of hops) if (t > h.at) into.lerpVectors(h.from, h.to, smooth((t - h.at) / h.dur));
    return into;
  };

  const act = (rig: FrogRig, t: number) => {
    let [lift, bulge, crouch, settle, stretch, turn, yaw, roll] = [0, 0, 0, 0, 0, 0, 0, 0];
    hops.forEach((h, i) => {
      const u = (t - h.at) / h.dur;
      const last = i === hops.length - 1;
      const wind = last ? 0.3 : i === 0 ? 0.32 : 0.12;
      if (u < 0 && u * h.dur > -wind) crouch = Math.sin((1 + (u * h.dur) / wind) * Math.PI * 0.5) * (last ? 1.25 : 1);
      const side = Math.sign(h.to.x - h.from.x);
      if (u >= 0 && u < 1) {
        lift = 4 * u * (1 - u) * h.arc;
        bulge = Math.sin(u * Math.PI) * h.bulge;
        stretch = u < 0.5 ? Math.cos(u * Math.PI) : -0.25 * Math.sin((u - 0.5) * Math.PI);
        if (last) turn = smooth((u - 0.12) / 0.8) * Math.PI * 2;
        else roll = -side * Math.sin(u * Math.PI) * 0.3;
      }
      const after = t - h.at - h.dur;
      if (after >= 0 && after < 0.7) settle = Math.exp(-after * (last ? 6 : 10)) * Math.cos(after * (last ? 17 : 26));
      // Turned a little towards the next ledge.
      const next = hops[i + 1];
      const facing = i === 0 ? -0.45 * smooth((t - 0.55) / 0.3) : 0;
      if (i === 0) yaw = facing;
      if (after >= -h.dur * 0.4 && next) yaw = THREE.MathUtils.lerp(yaw, Math.sign(next.to.x - next.from.x) * (i === 2 ? 0.25 : 0.5), smooth((after + h.dur * 0.4) / 0.22));
    });
    const rise = smooth((t - 3.2) / 0.6);
    yaw *= 1 - rise;

    // A flip on request, from the rim.
    const f = (t - flipAt) / FLIP_S;
    let [flipX, flipY, flipZ] = [0, 0, 0];
    if (f > 0 && f < 1.6) {
      const air = clamp01((f - 0.16) / 0.7);
      if (f < 0.16) crouch = Math.sin((f / 0.16) * Math.PI * 0.5);
      else if (f < 0.86) {
        lift = 4 * air * (1 - air) * 1.15;
        stretch = air < 0.5 ? 0.6 : 0;
        const w = smooth(air) * Math.PI * 2;
        [flipX, flipY, flipZ] = [flipKind === 0 ? -w : 0, flipKind === 1 ? w * 2 : 0, flipKind === 2 ? w : 0];
      } else settle = Math.exp(-(f - 0.86) * 9) * Math.cos((f - 0.86) * 24);
    }
    const flying = clamp01(lift / 0.8);

    track(t, ground);
    feet.copy(ground);
    feet.y += lift;
    feet.z += bulge;
    rig.root.position.copy(feet);

    const done = smooth((t - T_LAND - 0.25) / 0.4);
    const breath = Math.sin(t * 2.6) * 0.018;
    // A happy little bounce now and then once it is out.
    const beat = (t - T_LAND - 1.1) % 5.2;
    const bounce = done > 0.9 && f > 1.6 && beat > 0 && beat < 0.8 ? Math.sin((beat / 0.8) * Math.PI * 2) * 0.07 : 0;
    const sy = Math.max(0.55, 1 + breath + bounce - crouch * 0.3 - settle * 0.26 + stretch * 0.2);
    const sx = 1 / Math.sqrt(sy);
    rig.spin.scale.set(sx, sy, sx);
    rig.spin.position.y = FROG_MID * sy;

    const looksUp = smooth((t - 0.15) / 0.3) * (1 - rise);
    rig.spin.rotation.set(-turn + flipX, flipY, roll + flipZ);
    rig.body.rotation.x = -looksUp * 0.42 - (1 - looksUp) * 0.05;
    rig.root.rotation.y = yaw + lean.x * 0.35 * done;
    // Arms up for the crowd on landing.
    const cheer = done * (1 - smooth((t - T_LAND - 1.9) / 0.5));
    rig.legs.forEach((l, i) => l.rotation.set(flying * 1.1, 0, (i ? 1 : -1) * flying * 0.5));
    rig.arms.forEach((a, i) => {
      const s = i ? 1 : -1;
      a.rotation.set(-flying * 1.5 - cheer * 0.9, 0, s * (flying * 0.9 + cheer * (1.9 + Math.sin(t * 16) * 0.16)));
    });
    const croak = done * Math.max(0, Math.sin(t * 1.3)) ** 6;
    rig.throat.scale.set(0.6 + croak * 0.06, 0.4 + croak * 0.06, 0.5 + Math.max(0, Math.sin(t * 2.6)) * 0.05 + croak * 0.14);
    const blink = (t + 1.5) % 3.7 < 0.15 ? 1 : 0;
    for (const l of rig.lids) l.rotation.x = -1.4 + Math.max(blink, settle > 0.55 ? 0.7 : 0) * 2.4;
    return lift;
  };

  const eye = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const heart = new THREE.Vector3();
  const sample = new THREE.Vector3();
  const mean = new THREE.Vector3();
  /** Climbs with the frog (its path, averaged over a moment, so leaps do not jerk the view), then swings over the rim. */
  const film = (t: number) => {
    mean.set(0, 0, 0);
    for (let i = 0; i < 12; i++) mean.add(track(Math.min(t + (i / 11 - 0.5) * 0.7, 3.06), sample));
    mean.divideScalar(12);
    const open = smooth((t - 0.1) / 1.2);
    eye.set(mean.x * 0.3, mean.y + THREE.MathUtils.lerp(1.5, 0.9, open), portrait ? 2.6 : 1.7);
    aim.set(mean.x * (portrait ? 0.75 : 0.45), mean.y + THREE.MathUtils.lerp(1.0, 1.7, open), -7);
    const w = smooth((t - 3.0) / 1.75);
    const over = Math.sin(clamp01((t - 3.2) / 2.1) * Math.PI) ** 2;
    sample.set(0, 12.95 + over * 1.6, portrait ? -1.5 : -2.6 + over * 0.7);
    eye.lerp(sample, w);
    sample.set(0, portrait ? 12.8 : 12.72, -9);
    aim.lerp(sample, w);
    // Keep the somersault in frame.
    heart.copy(feet).y += 0.7;
    aim.lerp(heart, 0.8 * Math.sin(clamp01((t - 2.95) / 1.55) * Math.PI) ** 1.2);
    const sway = still ? 0 : w;
    eye.x += lean.x * 0.8 * w + Math.sin(t * 0.35) * 0.12 * sway;
    eye.y += lean.y * 0.35 * w + Math.sin(t * 0.5) * 0.05 * sway;
    // The landing thumps the camera.
    const hit = t - T_LAND;
    if (hit > 0 && hit < 0.6) eye.y -= Math.exp(-hit * 9) * Math.sin(hit * 34) * 0.09;
    camera.position.copy(eye);
    camera.lookAt(aim);
  };

  const draw = (t: number) => {
    out.update(t);
    water.uniforms.uTime!.value = t;
    swarmU.uTime.value = t;
    swarmU.uPokeAge.value = t - pokeAt;
    burstU.uTime!.value = t;
    burstU.uAge!.value = t - T_LAND + 0.12;
    lean.lerp(look, 0.05);

    const lift = act(frog, t);
    const inWater = t < 2.2;
    underwater.visible = pad.visible = lotus.visible = water.mesh.visible = t < 3;
    if (inWater) act(twin, t);
    shadow.position.copy(ground).y += 0.03;
    shadow.scale.setScalar(1 - clamp01(lift / 3) * 0.4);
    shadow.material.opacity = 0.75 * (1 - clamp01(lift / 1.6));
    const dip = t > hops[0]!.at ? Math.exp(-(t - hops[0]!.at) * 4) * Math.cos((t - hops[0]!.at) * 14) * 0.1 : 0;
    pad.position.set(0, 0.02 + Math.sin(t * 0.9) * 0.018 - dip, -5.25);

    // Day breaks as the camera rises.
    const up = smooth((ground.y - 0.5) / (CAP_TOP - 1.5));
    const thump = t > T_LAND ? Math.exp(-(t - T_LAND) * 2.4) : 0;
    hemi.color.copy(deep).lerp(pal.fill, up);
    hemi.intensity = THREE.MathUtils.lerp(1.9, pal.fillPower, up);
    key.color.copy(deep).lerp(pal.key, 0.25 + up * 0.75);
    key.intensity = THREE.MathUtils.lerp(1.7, pal.keyPower, up) + thump * 0.4 + (pal.storm && !still ? lightning(t) * 5 : 0);
    back.intensity = pal.backPower * (0.15 + up * 0.85) + thump * 3;
    (shaft.material as THREE.ShaderMaterial).uniforms.uAlpha!.value = (pal.dark ? 0.42 : 0.55) * (1 - smooth((t - 2.6) / 0.7));
    shaft.visible = t < 3.4;

    drawDust(t);
    film(t);
    renderer.render(scene, camera);
  };

  // --- input ---------------------------------------------------------------------------------------------------
  let now = 0;
  let pokeAt = -100;
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const meadow = new THREE.Plane(new THREE.Vector3(0, 1, 0), -11.5);
  const toNdc = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  };
  const onMove = (e: PointerEvent) => {
    toNdc(e);
    look.copy(ndc);
  };
  const onDown = (e: PointerEvent) => {
    if (now < T_LAND + 0.5) return;
    toNdc(e);
    ray.setFromCamera(ndc, camera);
    if (ray.intersectObject(frog.root, true).length > 0) {
      if (now > flipAt + FLIP_S) {
        flipKind = (flipKind + 1) % 3;
        flipAt = now;
        out.gust(0, -9, now + FLIP_S * 0.86);
      }
      return;
    }
    swarmU.uRayO.value.copy(ray.ray.origin);
    swarmU.uRayD.value.copy(ray.ray.direction);
    pokeAt = now;
    if (ray.ray.intersectPlane(meadow, hit) && hit.length() < 60) out.gust(hit.x, hit.z, now);
  };

  layout();
  const ro = new ResizeObserver(() => {
    layout();
    if (still) draw(T_STILL);
  });
  ro.observe(canvas);

  let disposed = false;
  let ready = Promise.resolve();
  if (still) draw(T_STILL);
  else {
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerdown", onDown);
    let last: number | undefined;
    const frame = (ms: number) => {
      // Capped step: coming back from a hidden tab resumes the show instead of skipping it.
      now += last === undefined ? 0 : Math.min(0.05, (ms - last) / 1000);
      last = ms;
      draw(now);
    };
    // Compiled off the main thread where the browser can: the first leap must not stutter.
    ready = renderer.compileAsync(scene, camera).then(() => {
      if (!disposed) renderer.setAnimationLoop(frame);
    });
  }

  return {
    ready,
    dispose() {
      disposed = true;
      ro.disconnect();
      renderer.setAnimationLoop(null);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerdown", onDown);
      // Freeing materials while they still compile makes three throw from its polling timer.
      const free = () => {
        disposeScene(scene);
        glow.dispose();
        renderer.dispose();
      };
      void ready.then(free, free);
    },
  };
}
