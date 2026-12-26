// The sky over the well: real weather at the learner's (IP-derived) location, or a clear sky by the clock.
// Pure: the worker fetches, the web app renders. See src/worker/services/weather.ts and src/web/ambient.ts.

export type Condition = "clear" | "cloudy" | "fog" | "rain" | "storm" | "snow";
export type Phase = "dawn" | "day" | "dusk" | "night";

/** GET /api/weather. sunrise/sunset are UTC epoch ms for today at the location, null when unknown. */
export interface WeatherNow {
  condition: Condition;
  sunrise: number | null;
  sunset: number | null;
  /** How much of it, 0..1: a drizzle vs a downpour, a few clouds vs overcast. */
  amount: number;
  /** Whole °C and km/h, null when unknown. */
  temp: number | null;
  wind: number | null;
  /** City name from the request's IP location, null when unknown. */
  place: string | null;
}

/** Fallback: no location or the weather service failed. Clear sky, phase from the local clock. */
export const CLEAR_SKY: WeatherNow = { condition: "clear", sunrise: null, sunset: null, amount: 0, temp: null, wind: null, place: null };

/** WMO weather interpretation code (Open-Meteo `weather_code`) → the sky we draw. Unknown codes → clear. */
export function conditionFromWmo(code: number): Condition {
  if (code === 0 || code === 1) return "clear";
  if (code === 2 || code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95 && code <= 99) return "storm";
  return "clear";
}

/** Strength of the condition, 0..1, from the same WMO code. */
export function amountFromWmo(code: number): number {
  if ([51, 56, 61, 66, 71, 80, 85].includes(code)) return 0.35;
  if ([53, 63, 73, 77, 81].includes(code)) return 0.65;
  if ([55, 57, 65, 67, 75, 82, 86, 95, 96, 99].includes(code)) return 1;
  if (code === 1) return 0.2;
  if (code === 2) return 0.5;
  if (code === 3 || code === 45 || code === 48) return 1;
  return 0;
}

/** What the sky is doing, in words. */
export function weatherLabel(w: Pick<WeatherNow, "condition" | "amount">): string {
  const some = (word: string) => (w.amount < 0.5 ? `Light ${word}` : w.amount < 0.9 ? word[0]!.toUpperCase() + word.slice(1) : `Heavy ${word}`);
  switch (w.condition) {
    case "clear":
      return "Clear sky";
    case "cloudy":
      return w.amount < 0.9 ? "Some clouds" : "Overcast";
    case "fog":
      return "Fog";
    case "rain":
      return some("rain");
    case "snow":
      return some("snow");
    case "storm":
      return "Thunderstorm";
  }
}

const MIN = 60_000;
/** Golden hours around sunrise / sunset. */
const DAWN_BEFORE = 45 * MIN;
const DAWN_AFTER = 60 * MIN;
const DUSK_BEFORE = 75 * MIN;
const DUSK_AFTER = 30 * MIN;

/**
 * Time of day at `now`. With sunrise/sunset: dawn = [sunrise-45m, sunrise+60m), dusk = [sunset-75m, sunset+30m),
 * day between, night otherwise. Without them, the local clock: 5-7 dawn, 7-17 day, 17-19 dusk, else night.
 */
export function phaseAt(now: number, w: Pick<WeatherNow, "sunrise" | "sunset">, localHour?: number): Phase {
  const { sunrise, sunset } = w;
  if (sunrise !== null && sunset !== null && sunrise < sunset) {
    if (now >= sunrise - DAWN_BEFORE && now < sunrise + DAWN_AFTER) return "dawn";
    if (now >= sunset - DUSK_BEFORE && now < sunset + DUSK_AFTER) return "dusk";
    if (now >= sunrise + DAWN_AFTER && now < sunset - DUSK_BEFORE) return "day";
    return "night";
  }
  const h = localHour ?? new Date(now).getHours();
  if (h >= 5 && h < 7) return "dawn";
  if (h >= 7 && h < 17) return "day";
  if (h >= 17 && h < 19) return "dusk";
  return "night";
}

/** Whether the scene is dark enough to need light ink (and the dark token set). */
export function isDarkScene(phase: Phase, condition: Condition): boolean {
  return phase === "night" || phase === "dusk" || condition === "storm";
}
