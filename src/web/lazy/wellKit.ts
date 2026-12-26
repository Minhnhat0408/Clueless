/** What the two shows share: the frog, the well (wall, water, pad, lotus) and small helpers. All procedural. */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export const NIGHT = 0x0a0e28;
export const AMBER = 0xffb545;
export const WELL_R = 9;
export const RIM_Y = 11.6;
export const MAX_RIPPLES = 6;
/** Height of the streak number's centre; the water mirrors its glow. */
export const NUMBER_Y = 4.6;

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
/** Repeatable noise so the wall and the swarm look the same on every visit. */
export function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

export interface FrogRig {
  root: THREE.Group;
  /** Turns around the frog's middle, for the somersault. */
  spin: THREE.Group;
  body: THREE.Object3D;
  lids: THREE.Object3D[];
  throat: THREE.Object3D;
  legs: THREE.Object3D[];
  arms: THREE.Object3D[];
}

export const FROG_MID = 0.62;

export function buildFrog(): FrogRig {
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

export function buildPad(): THREE.Group {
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

export function buildLotus(): THREE.Group {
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
export function buildWall(): THREE.InstancedMesh {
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

/** The water surface. `ripple(x, z, t)` starts a ring; the caller drives uTime and uGlow (the number's reflection). */
export function buildWater() {
  const material = new THREE.ShaderMaterial({
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uGlow: { value: 0 },
      uRipples: { value: Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector3(0, 0, -100)) },
    },
  });
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(WELL_R + 6, 72), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 2;
  let next = 0;
  return {
    mesh,
    uniforms: material.uniforms,
    ripple(x: number, z: number, t: number) {
      (material.uniforms.uRipples!.value as THREE.Vector3[])[next++ % MAX_RIPPLES]!.set(x, z, t);
    },
  };
}

/** The same blocks upside down under the surface: what the water mirrors. */
export function mirrorWall(wall: THREE.InstancedMesh): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(wall.geometry, wall.material, wall.count);
  m.instanceMatrix = wall.instanceMatrix;
  m.instanceColor = wall.instanceColor;
  m.scale.y = -1;
  return m;
}

export function glowTexture(): THREE.CanvasTexture {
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

export function disposeScene(scene: THREE.Scene): void {
  scene.traverse((o) => {
    const m = o as Partial<THREE.Mesh>;
    m.geometry?.dispose();
    for (const mat of m.material ? [m.material].flat() : []) mat.dispose();
    if (o instanceof THREE.InstancedMesh) o.dispose();
  });
}
