/**
 * Ambient state on <html>, read by CSS (index.css):
 * - data-phase: dawn | day | dusk | night, from today's sunrise/sunset at the learner's location (or the clock)
 * - data-weather: clear | cloudy | fog | rain | storm | snow, the current weather there (GET /api/weather)
 * - data-tone: dark | light, which token set the scene needs for readable text
 * - data-hidden: present while the tab is hidden, pausing the ambient loops
 * Without weather data the sky is clear and the phase comes from the local clock (sunny by day).
 * Settings can pin the weather and/or the time of day on this device (lib/skyChoice.ts); "live" follows the real ones.
 * Preview any scene with ?sky=<weather>[:<phase>], e.g. ?sky=rain:night (kept for the tab's session).
 */
import { CLEAR_SKY, isDarkScene, phaseAt, type Condition, type Phase, type WeatherNow } from "../core/weather";
import { CONDITIONS, LIVE_SKY, parseSkyChoice, PHASES, pinnedWeather, type SkyChoice } from "./lib/skyChoice";

const CACHE_KEY = "clueless:weather";
const PREVIEW_KEY = "clueless:sky-preview";
const CHOICE_KEY = "clueless:sky";
const REFETCH_MS = 15 * 60_000;
const TICK_MS = 5 * 60_000;

interface Cached {
  at: number;
  weather: WeatherNow;
}

const isTime = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isFinite(v));

function parseWeather(v: unknown): WeatherNow | null {
  if (!v || typeof v !== "object") return null;
  const w = v as Partial<WeatherNow>;
  if (!CONDITIONS.includes(w.condition as Condition) || !isTime(w.sunrise) || !isTime(w.sunset)) return null;
  // The rest was added later: a cached entry without it is still a valid sky.
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  return {
    condition: w.condition as Condition,
    sunrise: w.sunrise,
    sunset: w.sunset,
    amount: num(w.amount) ?? 0.6,
    temp: num(w.temp),
    wind: num(w.wind),
    place: typeof w.place === "string" ? w.place : null,
  };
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

function readChoice(): SkyChoice {
  try {
    return parseSkyChoice(localStorage.getItem(CHOICE_KEY));
  } catch {
    return LIVE_SKY;
  }
}

let choice = readChoice();
/** Repaints and, if due, asks for the weather again; set once the ambient runs. */
let repaint: () => void = () => {};

/** What Settings picked. A new choice shows at once and ends a ?sky= preview. */
export const skyChoiceStore = {
  subscribe: (cb: () => void) => weatherStore.subscribe(cb),
  get: (): SkyChoice => choice,
  set(next: SkyChoice): void {
    choice = next;
    try {
      sessionStorage.removeItem(PREVIEW_KEY);
      localStorage.setItem(CHOICE_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable: it lasts until the app is closed
    }
    repaint();
  },
};

let live: WeatherNow | null = null;
/** The real weather whatever is pinned, or null while unknown. */
export const liveWeather = (): WeatherNow | null => live;

let current: WeatherNow = CLEAR_SKY;
/** False until a real answer arrived: the fallback sky must not be announced as the weather. */
let known = false;
const listeners = new Set<() => void>();

/** For useSyncExternalStore: the current weather, or null while it is only a guess. */
export const weatherStore = {
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  get: (): WeatherNow | null => (known ? current : null),
};

/** Same, but always a sky to draw. */
export const currentWeather = (): WeatherNow => current;

export function startAmbient(): void {
  const root = document.documentElement;
  let preview = readPreview();
  let cached = readCache();

  const apply = () => {
    const weather = preview ? { ...CLEAR_SKY, condition: preview.condition, amount: 0.8, temp: 9, wind: 14, place: "Preview" } : pinnedWeather(choice, cached?.weather ?? CLEAR_SKY);
    // Open-Meteo always has a temperature: without one this is the fallback sky.
    live = cached && cached.weather.temp !== null ? cached.weather : null;
    known = weather.temp !== null || choice.weather !== "live";
    if (JSON.stringify(weather) !== JSON.stringify(current)) current = weather;
    const phase = preview?.phase ?? (choice.phase === "live" ? phaseAt(Date.now(), weather) : choice.phase);
    root.dataset.phase = phase;
    root.dataset.weather = weather.condition;
    root.dataset.tone = isDarkScene(phase, weather.condition) ? "dark" : "light";
    const top = getComputedStyle(root).getPropertyValue("--sky-top").trim();
    if (top) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", top);
    for (const l of listeners) l();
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

  repaint = () => {
    preview = null;
    apply();
    void refresh();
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
