import { weatherLabel, type WeatherNow } from "../../core/weather";

/** The weather in words for the Today header, e.g. "Light rain, 8° in Tokyo". Unknown parts are left out. */
export function weatherLine(w: WeatherNow | null): string | null {
  if (!w) return null;
  return `${weatherLabel(w)}${w.temp !== null ? `, ${Math.round(w.temp)}°` : ""}${w.place ? ` in ${w.place}` : ""}`;
}
