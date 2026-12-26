// Current weather for the sky over the well. Location = Cloudflare's IP geolocation of the request (city level),
// rounded to 2 decimals (~1 km) before it leaves the Worker. Source: Open-Meteo (free, no key). Any failure →
// CLEAR_SKY, so the page never waits on or breaks because of the weather.
import { amountFromWmo, CLEAR_SKY, conditionFromWmo, type WeatherNow } from "../../core/weather";

const OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
const TIMEOUT_MS = 2500;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

interface OpenMeteoResponse {
  current?: { weather_code?: unknown; temperature_2m?: unknown; wind_speed_10m?: unknown };
  daily?: { sunrise?: unknown; sunset?: unknown };
}

function coord(v: unknown, limit: number): number | null {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  if (!Number.isFinite(n) || Math.abs(n) > limit) return null;
  return Math.round(n * 100) / 100;
}

const whole = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

/** Open-Meteo with timezone=GMT returns "YYYY-MM-DDTHH:MM" in UTC. */
function utcMs(v: unknown): number | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}:00Z`);
  return Number.isNaN(t) ? null : t;
}

export function weatherUrl(lat: number, lon: number): string {
  const q = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: "weather_code,temperature_2m,wind_speed_10m",
    daily: "sunrise,sunset",
    timezone: "GMT",
    forecast_days: "1",
  });
  return `${OPEN_METEO}?${q}`;
}

/** `cf` = request.cf (latitude/longitude as strings on Cloudflare; absent locally). */
export async function getWeather(cf: unknown, fetchFn: FetchLike = fetch): Promise<WeatherNow> {
  const props = (cf ?? {}) as { latitude?: unknown; longitude?: unknown; city?: unknown };
  const lat = coord(props.latitude, 90);
  const lon = coord(props.longitude, 180);
  if (lat === null || lon === null) return CLEAR_SKY;
  try {
    const res = await fetchFn(weatherUrl(lat, lon), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) {
      await res.body?.cancel();
      return CLEAR_SKY;
    }
    const body = (await res.json()) as OpenMeteoResponse;
    const code = body.current?.weather_code;
    const sunrise = Array.isArray(body.daily?.sunrise) ? utcMs(body.daily.sunrise[0]) : null;
    const sunset = Array.isArray(body.daily?.sunset) ? utcMs(body.daily.sunset[0]) : null;
    return {
      condition: typeof code === "number" ? conditionFromWmo(code) : "clear",
      sunrise: sunrise !== null && sunset !== null ? sunrise : null,
      sunset: sunrise !== null && sunset !== null ? sunset : null,
      amount: typeof code === "number" ? amountFromWmo(code) : 0,
      temp: whole(body.current?.temperature_2m),
      wind: whole(body.current?.wind_speed_10m),
      place: typeof props.city === "string" && props.city ? props.city : null,
    };
  } catch (e) {
    console.warn("weather: fetch failed", e instanceof Error ? e.message : e);
    return CLEAR_SKY;
  }
}
