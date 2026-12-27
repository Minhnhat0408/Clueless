import type { Condition, Phase, WeatherNow } from "../../core/weather";

export const CONDITIONS: readonly Condition[] = ["clear", "cloudy", "fog", "rain", "storm", "snow"];
export const PHASES: readonly Phase[] = ["dawn", "day", "dusk", "night"];

/** The sky on this device: "live" follows the real weather or time, anything else is pinned. */
export interface SkyChoice {
  weather: Condition | "live";
  phase: Phase | "live";
}

export const LIVE_SKY: SkyChoice = { weather: "live", phase: "live" };

/** From localStorage. Anything unknown means live. */
export function parseSkyChoice(raw: string | null): SkyChoice {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<SkyChoice> | null;
    return {
      weather: CONDITIONS.includes(v?.weather as Condition) ? (v!.weather as Condition) : "live",
      phase: PHASES.includes(v?.phase as Phase) ? (v!.phase as Phase) : "live",
    };
  } catch {
    return LIVE_SKY;
  }
}

/** The weather to draw. A pinned one keeps the real sun times, but not the temperature and place: those would be made up. */
export function pinnedWeather(choice: SkyChoice, live: WeatherNow): WeatherNow {
  if (choice.weather === "live") return live;
  const amount = choice.weather === "clear" ? 0 : choice.weather === "cloudy" ? 1 : 0.7;
  return { ...live, condition: choice.weather, amount, temp: null, wind: null, place: null };
}
