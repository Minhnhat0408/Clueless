/**
 * Ambient state on <html>, read by CSS (index.css):
 * - data-phase: dawn | day | dusk | night, from today's sunrise/sunset at the learner's location (or the clock)
 * - data-weather: clear | cloudy | fog | rain | storm | snow, the current weather there (GET /api/weather)
 * - data-tone: dark | light, which token set the scene needs for readable text
 * - data-hidden: present while the tab is hidden, pausing the ambient loops
 * Without weather data the sky is clear and the phase comes from the local clock (sunny by day).
 * Preview any scene with ?sky=<weather>[:<phase>], e.g. ?sky=rain:night (kept for the tab's session).
 */
import { CLEAR_SKY, isDarkScene, phaseAt, type Condition, type Phase, type WeatherNow } from "../core/weather";

const CACHE_KEY = "clueless:weather";
const PREVIEW_KEY = "clueless:sky-preview";
const REFETCH_MS = 30 * 60_000;
const TICK_MS = 5 * 60_000;
const CONDITIONS: readonly Condition[] = ["clear", "cloudy", "fog", "rain", "storm", "snow"];
const PHASES: readonly Phase[] = ["dawn", "day", "dusk", "night"];

interface Cached {
  at: number;
  weather: WeatherNow;
}

const isTime = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isFinite(v));

function parseWeather(v: unknown): WeatherNow | null {
  if (!v || typeof v !== "object") return null;
  const w = v as Partial<WeatherNow>;
  if (!CONDITIONS.includes(w.condition as Condition) || !isTime(w.sunrise) || !isTime(w.sunset)) return null;
  return { condition: w.condition as Condition, sunrise: w.sunrise, sunset: w.sunset };
}

function readCache(): Cached | null {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as Partial<Cached> | null;
    const weather = parseWeather(v?.weather);
    return v && typeof v.at === "number" && weather ? { at: v.at, weather } : null;
  } catch {
    return null;
  }
}

function writeCache(c: Cached): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(c));
  } catch {
    // storage unavailable: refetch next time
  }
}

/** ?sky=rain:night → a fixed scene for this tab's session (design previews). `?sky=` clears it. */
function readPreview(): { condition: Condition; phase?: Phase } | null {
  try {
    const q = new URLSearchParams(location.search).get("sky");
    if (q !== null) {
      if (q === "") sessionStorage.removeItem(PREVIEW_KEY);
      else sessionStorage.setItem(PREVIEW_KEY, q);
    }
    const raw = sessionStorage.getItem(PREVIEW_KEY);
    if (!raw) return null;
    const [c, p] = raw.split(":");
    if (!CONDITIONS.includes(c as Condition)) return null;
    return { condition: c as Condition, phase: PHASES.includes(p as Phase) ? (p as Phase) : undefined };
  } catch {
    return null;
  }
}

export function startAmbient(): void {
  const root = document.documentElement;
  const preview = readPreview();
  let cached = readCache();

  const apply = () => {
    const weather = preview ? { ...CLEAR_SKY, condition: preview.condition } : (cached?.weather ?? CLEAR_SKY);
    const phase = preview?.phase ?? phaseAt(Date.now(), weather);
    root.dataset.phase = phase;
    root.dataset.weather = weather.condition;
    root.dataset.tone = isDarkScene(phase, weather.condition) ? "dark" : "light";
    const top = getComputedStyle(root).getPropertyValue("--sky-top").trim();
    if (top) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", top);
  };

  const refresh = async () => {
    if (preview || (cached && Date.now() - cached.at < REFETCH_MS)) return;
    try {
      const res = await fetch("/api/weather", { credentials: "same-origin", headers: { accept: "application/json" } });
      if (!res.ok) return;
      const weather = parseWeather(await res.json());
      if (!weather) return;
      cached = { at: Date.now(), weather };
      writeCache(cached);
      apply();
    } catch {
      // offline or signed out: keep the current sky
    }
  };

  const setHidden = () => {
    if (document.hidden) root.dataset.hidden = "";
    else delete root.dataset.hidden;
  };

  apply();
  setHidden();
  void refresh();
  setInterval(apply, TICK_MS);
  setInterval(() => void refresh(), REFETCH_MS);
  document.addEventListener("visibilitychange", () => {
    setHidden();
    if (!document.hidden) {
      apply();
      void refresh();
    }
  });
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
