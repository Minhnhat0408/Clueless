/**
 * The scene behind every page, one WebGL fragment shader: the inside of a stone well with still water below and the
 * real sky above (ambient.ts decides phase and weather; colours come from the same CSS variables the text contrast was
 * checked against). The view climbs with the day's steps (`setClimb`), and once they are all done it rises over the
 * rim to open hills (`escaped`). `splash` drops a ring into the water.
 * Drawn at CSS resolution, 30 fps or less, paused while hidden; one still frame under reduced motion. Without WebGL the
 * CSS layers in Layout.tsx stay visible instead.
 */
import { currentWeather, prefersReducedMotion } from "./ambient";

const MAX_SPLASH = 8;
const CLIMB_KEY = "clueless:climb";

interface Climb {
  day: string;
  climb: number;
  escaped: boolean;
}

let target: Climb = { day: "", climb: 0, escaped: false };
try {
  const v = JSON.parse(localStorage.getItem(CLIMB_KEY) ?? "null") as Partial<Climb> | null;
  if (v && typeof v.day === "string" && typeof v.climb === "number") {
    target = { day: v.day, climb: Math.min(1, Math.max(0, v.climb)), escaped: v.escaped === true };
  }
} catch {
  // start at the bottom
}
let wake: () => void = () => {};

let calmTarget = 1;
/** Reading pages get an evener background than Today, where the scene is the point. */
export function setCalm(calm: boolean): void {
  calmTarget = calm ? 1 : 0;
  wake();
}

/** Where the day's climb stands: 0 = at the water, 1 = just under the rim; `escaped` = out in the open. */
export function setClimb(day: string, climb: number, escaped: boolean): void {
  target = { day, climb, escaped };
  try {
    localStorage.setItem(CLIMB_KEY, JSON.stringify(target));
  } catch {
    // storage unavailable: other pages start at the bottom
  }
  wake();
}

/** A little up (or down, for an undo) between two visits to Today, which then sets the exact height. */
export function moveClimb(by: number): void {
  if (by !== 0 && !target.escaped) setClimb(target.day, Math.min(0.97, Math.max(0, target.climb + by)), false);
}

/** A new study day starts at the bottom again (called with today's study day on every page). */
export function startClimbDay(day: string): void {
  if (target.day !== day) setClimb(day, 0, false);
}

const splashes = new Float32Array(MAX_SPLASH * 4).fill(-100);
let nextSplash = 0;
let clock = 0;
/** A ring on the water under viewport x (px). `strength` 0..1. */
export function splash(x: number, strength = 0.7): void {
  splashes.set([x / window.innerWidth, 0.25 + Math.random() * 0.4, clock, strength], nextSplash * 4);
  nextSplash = (nextSplash + 1) % MAX_SPLASH;
}

const VERT = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;
const FRAG = `
precision highp float;
uniform vec2 uRes; uniform float uTime, uClimb, uEsc, uDark, uCalm;
uniform vec3 uTop, uMid, uLow, uBottom, uWaterA, uWaterB, uCloud, uSun;
uniform vec4 uSunAt; // x, y (up), glow strength, stars
uniform vec4 uSky; // cloud cover, rain, snow, fog
uniform float uWind, uFlash, uFlashX;
uniform vec4 uSplash[${MAX_SPLASH}];

float hash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1; a *= 0.5; }
  return v;
}

const float EYE = 0.30;       // eye level, share of the height
float bow(float x) { return 1.0 + mix(0.45, 0.95, smoothstep(0.5, 1.4, uRes.x / uRes.y)) * x * x; } // nearer (taller) towards the sides

vec3 skyAt(vec2 uv, float asp) {
  vec3 c = mix(uBottom, uLow, smoothstep(EYE, 0.55, uv.y));
  c = mix(c, uMid, smoothstep(0.5, 0.78, uv.y));
  c = mix(c, uTop, smoothstep(0.72, 1.0, uv.y));
  vec2 s = (uv - uSunAt.xy) * vec2(asp, 1.0);
  c = mix(c, uSun, (exp(-dot(s, s) * 7.0) * 0.45 + exp(-dot(s, s) * 1.6) * 0.18) * uSunAt.z);

  // stars
  vec2 g = uv * vec2(asp, 1.0) * 30.0, id = floor(g);
  float h = hash(id);
  if (h > 0.8 && uSunAt.w > 0.01) {
    vec2 o = fract(g) - 0.2 - 0.6 * vec2(hash(id + 7.0), hash(id + 13.0));
    float tw = 0.55 + 0.45 * sin(uTime * (0.6 + h * 2.0) + h * 80.0);
    c += vec3(0.9, 0.94, 1.0) * smoothstep(0.075 * (h - 0.62) * 3.0, 0.0, length(o)) * tw * uSunAt.w;
  }

  // clouds: a flat layer seen from below, bigger overhead
  if (uSky.x > 0.01) {
    float d = 1.0 / (uv.y - EYE + 0.42);
    vec2 q = vec2((uv.x - 0.5) * asp * d * 1.5, d * 2.3) + vec2(uTime * (0.006 + uWind * 0.022), uTime * 0.004);
    float n = fbm(q + fbm(q * 0.7 - uTime * 0.008) * 0.6);
    float edge = mix(0.66, 0.26, uSky.x);
    float a = smoothstep(edge, edge + 0.26, n);
    float lit = clamp((n - fbm(q + vec2(0.16, -0.22))) * 2.4 + 0.5, 0.0, 1.0);
    vec3 cc = mix(uCloud * mix(0.80, 0.62, uDark), min(uCloud * 1.06, vec3(1.0)), lit);
    cc = mix(cc, uSun, 0.10 * uSunAt.z * lit);
    cc += vec3(0.55, 0.62, 0.85) * uFlash * exp(-pow((uv.x - uFlashX) * 2.4, 2.0)) * (0.35 + lit);
    c = mix(c, cc, a * mix(0.86, 0.6, uDark) * smoothstep(EYE - 0.05, EYE + 0.18, uv.y));
  }

  // a bolt: one jagged line, no full-screen flicker
  if (uFlash > 0.02) {
    float y = uv.y;
    float bx = uFlashX + (noise(vec2(y * 9.0, uFlashX * 91.0)) - 0.5) * 0.13 + (noise(vec2(y * 34.0, uFlashX * 37.0)) - 0.5) * 0.035;
    float w = abs(uv.x - bx) * asp;
    float on = smoothstep(EYE + 0.06, EYE + 0.16, y) * uFlash;
    c += (vec3(0.95, 0.97, 1.0) * smoothstep(0.0035, 0.0, w) + vec3(0.45, 0.5, 0.95) * exp(-w * 26.0) * 0.4) * on;
  }
  return c;
}

/** Courses of stone on the inside of a cylinder. c = height above eye level (straightened), x = -1..1 */
vec3 wallAt(float x, float c, vec3 sky, float rim) {
  float th = asin(clamp(x * 0.93, -1.0, 1.0));
  vec2 b = vec2(th * max(1.5, 3.1 * uRes.x / uRes.y), c * 15.0 + uClimb * 11.0 + uEsc * 9.0);
  float row = floor(b.y);
  b.x += mod(row, 2.0) * 0.5 + hash(vec2(row, 3.0)) * 0.22;
  vec2 id = vec2(floor(b.x), row), f = fract(b);
  float r = hash(id + 0.5);
  vec2 e = min(f, 1.0 - f) * vec2(2.2, 1.0);
  float joint = smoothstep(0.03, 0.13, min(e.x, e.y) + (noise(b * 5.0) - 0.5) * 0.05);
  float bevel = smoothstep(0.0, 0.30, 1.0 - f.y) - smoothstep(0.62, 1.0, 1.0 - f.y);
  vec3 stone = mix(mix(uLow, vec3(0.80, 0.77, 0.70), 0.55) * 0.93, mix(uMid, vec3(0.21, 0.23, 0.36), 0.55), uDark);
  // moss creeps over the joints in patches, more of it near the water
  float damp = smoothstep(0.30, -0.10, c);
  float m = smoothstep(0.50, 0.74, fbm(b * vec2(0.55, 0.8) + 4.0) + damp * 0.16 + (1.0 - joint) * 0.10);
  vec3 moss = mix(vec3(0.60, 0.68, 0.48), stone * vec3(0.62, 1.10, 0.80), uDark);
  vec3 col = mix(stone, mix(stone, moss, 0.75), m);
  col *= 0.94 + 0.12 * r + (noise(b * vec2(5.0, 9.0)) - 0.5) * 0.09;
  col *= mix(mix(0.86, 0.80, uDark), 1.0, joint) + 0.05 * bevel;
  // open sky lights the top courses; the side walls turn away from it
  col = mix(col, sky, mix(0.10, 0.30, smoothstep(0.45, 0.0, rim - c)));
  col *= 1.0 - 0.20 * x * x - mix(0.02, 0.10, uDark) * smoothstep(0.1, 0.5, rim - c);
  return col;
}

vec3 hillsAt(vec2 uv, float asp, vec3 c) {
  float up = mix(-0.42, 0.0, smoothstep(0.15, 1.0, uEsc));
  vec3 green = mix(vec3(0.42, 0.60, 0.38), vec3(0.055, 0.12, 0.135), uDark);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float x = uv.x * asp * (0.9 + fi * 0.55) + fi * 7.3;
    float y = 0.315 - fi * 0.052 + (noise(vec2(x * 1.3, fi)) - 0.5) * (0.12 - fi * 0.02) + (noise(vec2(x * 4.0, fi + 5.0)) - 0.5) * 0.018 + up * (1.0 + fi * 0.3);
    if (i == 2) { // grass blades sway on the nearest one
      float y0 = y;
      for (int j = 0; j < 3; j++) {
        float fj = float(j), h = max(uv.y - y0, 0.0);
        float gx = uv.x * asp * (70.0 + fj * 37.0) + fj * 0.37 + (sin(uTime * 1.3 + uv.x * 9.0 + fj) * (0.4 + uWind) + hash(vec2(floor(uv.x * asp * 9.0), fj)) - 0.5) * h * 55.0;
        float tall = hash(vec2(floor(gx), fj + 2.0));
        y = max(y, y0 + (0.005 + 0.030 * tall * tall) * (1.0 - pow(abs(fract(gx) - 0.5) * 2.0, 0.7)));
      }
    }
    float a = smoothstep(0.0, 1.6 / uRes.y, y - uv.y);
    vec3 g = mix(mix(uBottom, green, 0.42 + fi * 0.24), green * 0.85, smoothstep(0.0, 0.3, y - uv.y));
    if (uSky.z > 0.0) g = mix(g, mix(vec3(0.95), vec3(0.42, 0.48, 0.60), uDark), 0.75 * smoothstep(0.12, 0.0, y - uv.y));
    c = mix(c, g, a);
  }
  return c;
}

vec2 rings(vec2 p, vec2 q) { // p: 0..1 across, depth 0 (far) .. 1; q: ground plane
  vec2 s = vec2(0.0);
  for (int i = 0; i < ${MAX_SPLASH}; i++) {
    vec4 w = uSplash[i]; float t = uTime - w.z;
    if (t < 0.0 || t > 4.0) continue;
    vec2 d = (p - w.xy) * vec2(uRes.x / uRes.y * 1.6, 1.0);
    float r = length(d), f = r - t * 0.34;
    s += vec2(1.0) * sin(f * 70.0) * exp(-f * f * 130.0) * exp(-t * 1.1) * w.w;
  }
  if (uSky.y > 0.0) for (int i = 0; i < 2; i++) { // raindrops landing
    vec2 g = q * (2.6 + float(i) * 1.7), id = floor(g);
    float h = hash(id + float(i) * 17.0), t = fract(uTime * 0.9 + h * 9.0);
    if (h > 1.0 - uSky.y * 0.75) {
      vec2 d = fract(g) - 0.5; float f = length(d) - t * 0.42;
      s += sin(f * 60.0) * exp(-f * f * 420.0) * (1.0 - t) * 0.5;
    }
  }
  return s;
}

void main() {
  vec2 px = gl_FragCoord.xy, uv = px / uRes;
  float asp = uRes.x / uRes.y, x = uv.x * 2.0 - 1.0;
  vec3 sky = skyAt(uv, asp);
  vec3 col = sky;

  float esc = uEsc * uEsc * (3.0 - 2.0 * uEsc);
  if (uEsc > 0.0) col = hillsAt(uv, asp, col);

  float c = (uv.y - EYE) / bow(x);
  float rim = mix(mix(0.40, 0.17, uClimb), -0.215, esc);
  // the rim stones stand a little proud of each other
  float th = asin(clamp(x * 0.93, -1.0, 1.0));
  float lip = rim + (hash(vec2(floor(th * 7.0), 8.0)) - 0.5) * 0.005;
  float water = -mix(mix(0.055, 0.125, uClimb), 0.62, esc);
  float aa = 1.5 / uRes.y;

  if (c < lip + aa) {
    vec3 w = wallAt(x, c, mix(uLow, uMid, 0.5), rim);
    float cap = smoothstep(0.030, 0.022, lip - c); // capstones catch the light
    w = mix(w, mix(w * 1.12, uSky.z > 0.0 ? mix(vec3(0.97), vec3(0.62, 0.68, 0.80), uDark) : mix(w, uBottom, 0.35), 0.75), cap);
    col = mix(col, w, smoothstep(lip + aa, lip, c));
  }
  if (c < water) {
    float depth = (water - c) / (EYE + water);         // 0 at the far edge, 1 at the bottom of the screen
    float z = 1.0 / (depth * 0.9 + 0.09);
    vec2 q = vec2(x * asp * z * 0.7, z * 2.4);
    vec2 s = rings(vec2(uv.x, clamp(depth, 0.0, 1.0)), q);
    float wave = noise(vec2(q.x * 0.9, q.y * 1.5 + uTime * 0.22)) + noise(vec2(q.x * 1.9 - uTime * 0.14, q.y * 2.8)) * 0.5 - 0.75;
    float bend = wave * 0.05 + s.x * 0.05;
    vec3 below = mix(uWaterA, uWaterB, smoothstep(0.0, 0.9, depth));
    // mirror: the wall just above the far edge, then the sky over the rim
    float mc = water + (water - c) * 1.25 + bend;
    vec3 mir = mc < rim ? wallAt(x + bend * 0.25, mc, mix(uLow, uMid, 0.5), rim) : skyAt(vec2(uv.x + bend * 0.3, clamp(EYE + mc * bow(x), 0.0, 1.0)), asp);
    vec3 w = mix(below, mir, mix(0.42, 0.30, depth));
    w += mix(vec3(0.30), uSun * 0.16 + 0.03, uDark) * smoothstep(0.30, 0.62, wave) * (1.0 - depth * 0.6) * 0.55;
    w += mix(vec3(0.35), vec3(0.42, 0.50, 0.70), uDark) * clamp(s.x, -0.4, 1.0) * 0.55;
    w = mix(w, mix(uWaterA, uBottom, 0.6), smoothstep(0.035, 0.0, depth) * 0.55);
    col = mix(col, w, smoothstep(0.0, aa * 1.5, water - c));
  }

  if (uSky.w > 0.0) { // fog drifts in banks, thickest low
    vec2 q = vec2(uv.x * asp * 1.3 + uTime * 0.018, uv.y * 3.2);
    float n = fbm(q + fbm(q * 1.4 - uTime * 0.02));
    float a = smoothstep(0.24, 0.78, n + (0.62 - uv.y) * 0.5) * uSky.w;
    col = mix(col, mix(uCloud * 0.97, uCloud * 0.55, uDark), a * mix(0.88, 0.55, uDark));
  }
  // Text sits straight on the scene: keep it lighter than dark ink needs, or darker than light ink needs. Everywhere on
  // reading pages, only behind the date on Today (and the closing line under it once the day is done).
  float lum = dot(col * col, vec3(0.2126, 0.7152, 0.0722)); // gamma 2 is close enough
  float calm = max(uCalm, smoothstep(mix(0.42, 0.20, uEsc), mix(0.62, 0.34, uEsc), uv.y));
  float far = mix(max(0.655 - lum, 0.0) / max(1.0 - lum, 0.01), 1.0 - sqrt(0.075 * (1.0 - exp(-lum / 0.075)) / max(lum, 0.0001)), uDark);
  col = mix(col, mix(vec3(1.0), vec3(0.0), uDark), clamp(far, 0.0, 1.0) * mix(0.25, 1.0, calm));
  if (uSky.y > 0.0) for (int i = 0; i < 3; i++) {
    float fi = float(i), sc = 15.0 + fi * 11.0;
    vec2 p = vec2(uv.x * asp + (uv.y) * (0.05 + uWind * 0.32), uv.y);
    float cx = floor(p.x * sc), h = hash(vec2(cx, fi * 9.0));
    float y = p.y * (1.3 + fi * 0.5) + uTime * (2.3 - fi * 0.35) * (0.85 + h * 0.3) + h * 13.0;
    float hh = hash(vec2(cx, floor(y) + fi * 31.0));
    float on = step(1.0 - (0.25 + uSky.y * 0.65), hh);
    float l = smoothstep(0.075, 0.0, abs(fract(p.x * sc) - 0.5 - (hh - 0.5) * 0.6)) * smoothstep(0.0, 0.17, fract(y)) * smoothstep(0.19, 0.17, fract(y));
    col = mix(col, mix(vec3(0.30, 0.40, 0.50), vec3(0.72, 0.80, 0.95), uDark), l * on * (0.42 - fi * 0.09) * (1.0 - 0.5 * uCalm));
  }
  if (uSky.z > 0.0) for (int i = 0; i < 4; i++) {
    float fi = float(i), sc = 6.0 + fi * 4.5;
    vec2 p = vec2(uv.x * asp + sin(uTime * 0.4 + fi * 2.0 + uv.y * 3.0) * 0.035 + uTime * uWind * 0.06, uv.y + uTime * (0.11 - fi * 0.016)) * sc;
    vec2 id = floor(p); float h = hash(id + fi * 21.0);
    vec2 d = fract(p) - 0.25 - 0.5 * vec2(h, hash(id + 5.0));
    float r = 0.04 + 0.055 * hash(id + 9.0);
    col = mix(col, vec3(1.0), smoothstep(r, r * 0.35, length(d)) * step(1.0 - uSky.z * 0.75, h) * mix(0.9, 0.42, uDark) * (1.0 - 0.4 * uCalm));
  }
  // out in the open: fireflies after dark, drifting seeds by day
  if (esc > 0.3) for (int i = 0; i < 16; i++) {
    float fi = float(i), a = hash(vec2(fi, 1.0)), b = hash(vec2(fi, 2.0));
    vec2 p = vec2(fract(a + uTime * (0.006 + b * 0.01) + sin(uTime * 0.5 + fi) * 0.02), 0.10 + b * 0.42 + sin(uTime * (0.4 + a) + fi * 3.0) * 0.03);
    float d = length((uv - p) * vec2(asp, 1.0)), g = 0.5 + 0.5 * sin(uTime * (1.0 + a * 2.0) + fi * 5.0);
    vec3 add = mix(vec3(1.0), vec3(1.0, 0.72, 0.28), uDark) * (smoothstep(0.0032, 0.0012, d) + exp(-d * 95.0) * 0.5 * uDark);
    col += add * g * (esc - 0.3) * mix(0.55, 1.2, uDark) * (1.0 - uSky.y);
  }
  col += (hash(px + fract(uTime)) - 0.5) / 160.0; // breaks up banding
  gl_FragColor = vec4(col, 1.0);
}`;

const COLORS = ["--sky-top", "--sky-mid", "--sky-low", "--sky-bottom", "--water-top", "--water-bottom", "--cloud-color", "--sun-color"] as const;
const COLOR_UNIFORMS = ["uTop", "uMid", "uLow", "uBottom", "uWaterA", "uWaterB", "uCloud", "uSun"] as const;

/** "#rrggbb" or "r, g, b" → 0..1 */
function parseColor(v: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(v.trim());
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const p = v.split(",").map((x) => Number(x) / 255);
  return p.length === 3 && p.every(Number.isFinite) ? (p as [number, number, number]) : [0, 0, 0];
}

/** Everything that cross-fades when the sky changes, as one flat array: 8 colours, then the scalars. */
function readLook(): number[] {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const v = (n: string) => css.getPropertyValue(n);
  const num = (n: string) => Number.parseFloat(v(n)) || 0;
  const w = currentWeather();
  const is = (c: string) => root.dataset.weather === c;
  const wet = is("rain") || is("storm");
  const cover = is("clear") ? w.amount * 0.6 : is("cloudy") ? 0.35 + w.amount * 0.5 : is("fog") ? 0.4 : 0.92;
  return [
    ...COLORS.flatMap((c) => parseColor(v(c))),
    num("--sun-x") / 100,
    1 - num("--sun-y") / 100,
    num("--sun"),
    num("--stars"),
    cover,
    wet ? 0.25 + w.amount * 0.75 : 0,
    is("snow") ? 0.35 + w.amount * 0.65 : 0,
    is("fog") ? 1 : 0,
    Math.min(1, (w.wind ?? 8) / 45),
    root.dataset.tone === "dark" ? 1 : 0,
  ];
}

/** `onContext(false)` = the browser took the GPU away (phones do, in the background), `true` = start again. */
export function startScene(canvas: HTMLCanvasElement, onContext: (back: boolean) => void): (() => void) | null {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) return null;
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  const frag = compile(gl.FRAGMENT_SHADER, FRAG);
  gl.attachShader(prog, frag);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.warn("scene shader:", gl.getShaderInfoLog(frag) ?? gl.getProgramInfoLog(prog));
    return null;
  }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(prog, 0, "p");
  gl.vertexAttribPointer(gl.getAttribLocation(prog, "p"), 2, gl.FLOAT, false, 0, 0);
  const at: Record<string, WebGLUniformLocation | null> = {};
  const u = (n: string) => (at[n] ??= gl.getUniformLocation(prog, n));

  let look = readLook();
  let goal = look;
  let climb = target.climb;
  let esc = target.escaped ? 1 : 0;
  let calm = calmTarget;
  let flash = 0;
  let flashX = 0.5;
  let nextFlash = 3;
  let last = 0;
  let raf = 0;
  const reduced = prefersReducedMotion();

  const draw = () => {
    gl.uniform2f(u("uRes"), canvas.width, canvas.height);
    gl.uniform1f(u("uTime"), clock);
    gl.uniform1f(u("uClimb"), climb);
    gl.uniform1f(u("uEsc"), esc);
    gl.uniform1f(u("uCalm"), calm);
    COLOR_UNIFORMS.forEach((n, i) => gl.uniform3f(u(n), look[i * 3]!, look[i * 3 + 1]!, look[i * 3 + 2]!));
    const s = look.slice(24);
    gl.uniform4f(u("uSunAt"), s[0]!, s[1]!, s[2]!, s[3]!);
    gl.uniform4f(u("uSky"), s[4]!, s[5]! < 0.02 ? 0 : s[5]!, s[6]! < 0.02 ? 0 : s[6]!, s[7]! < 0.02 ? 0 : s[7]!);
    gl.uniform1f(u("uWind"), s[8]!);
    gl.uniform1f(u("uDark"), s[9]!);
    gl.uniform1f(u("uFlash"), flash);
    gl.uniform1f(u("uFlashX"), flashX);
    gl.uniform4fv(u("uSplash[0]"), splashes);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const step = (dt: number) => {
    clock += dt;
    const k = 1 - Math.exp(-dt * 2.2);
    look = look.map((v, i) => v + (goal[i]! - v) * k);
    calm += (calmTarget - calm) * k;
    climb += (target.climb - climb) * (1 - Math.exp(-dt * 1.5));
    const e = target.escaped ? 1 : 0;
    // Leaving the well takes its time; a new day drops back in quickly.
    esc += Math.sign(e - esc) * Math.min(Math.abs(e - esc), dt / (e ? 3.4 : 1.2));
    flash *= Math.exp(-dt * 5);
    if (document.documentElement.dataset.weather === "storm" && clock > nextFlash) {
      flash = 1;
      flashX = 0.12 + Math.random() * 0.76;
      nextFlash = clock + 7 + Math.random() * 12;
    }
  };

  const loop = (ms: number) => {
    raf = requestAnimationFrame(loop);
    if (ms - last < 31) return;
    step(last === 0 ? 0 : Math.min(0.1, (ms - last) / 1000));
    last = ms;
    draw();
  };
  const still = () => {
    look = goal;
    climb = target.climb;
    calm = calmTarget;
    esc = target.escaped ? 1 : 0;
    draw();
  };
  wake = reduced ? still : () => {};

  const resize = () => {
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(r.width));
    canvas.height = Math.max(1, Math.round(r.height));
    gl.viewport(0, 0, canvas.width, canvas.height);
    draw();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  const mo = new MutationObserver(() => {
    goal = readLook();
    if (reduced) still();
  });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-phase", "data-weather", "data-tone"] });
  const onLost = (e: Event) => {
    e.preventDefault(); // without this it is never given back
    cancelAnimationFrame(raf);
    onContext(false);
  };
  const onRestored = () => onContext(true);
  canvas.addEventListener("webglcontextrestored", onRestored);
  canvas.addEventListener("webglcontextlost", onLost);
  // rAF already stops in a hidden tab.
  if (!reduced) raf = requestAnimationFrame(loop);
  resize();

  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
    mo.disconnect();
    canvas.removeEventListener("webglcontextlost", onLost);
    canvas.removeEventListener("webglcontextrestored", onRestored);
    wake = () => {};
  };
}
