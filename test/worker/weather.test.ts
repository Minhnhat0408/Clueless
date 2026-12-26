import { describe, expect, it, vi } from "vitest";
import { CLEAR_SKY } from "../../src/core/weather";
import app from "../../src/worker/index";
import { type FetchLike, getWeather, weatherUrl } from "../../src/worker/services/weather";
import { env } from "cloudflare:test";

const TOKYO = { latitude: "35.68950", longitude: "139.69171" };

const ok = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });

describe("getWeather", () => {
  it("rounds the location to 2 decimals before calling Open-Meteo", async () => {
    const f = vi.fn<FetchLike>(ok({ current: { weather_code: 0 }, daily: { sunrise: ["2026-12-12T21:40"], sunset: ["2026-12-13T07:30"] } }));
    await getWeather(TOKYO, f);
    expect(f).toHaveBeenCalledTimes(1);
    const url = new URL(f.mock.calls[0]![0]);
    expect(url.origin + url.pathname).toBe("https://api.open-meteo.com/v1/forecast");
    expect(url.searchParams.get("latitude")).toBe("35.69");
    expect(url.searchParams.get("longitude")).toBe("139.69");
    expect(url.searchParams.get("timezone")).toBe("GMT");
  });

  it("maps the weather code and returns UTC sun times", async () => {
    const w = await getWeather(
      { ...TOKYO, city: "Tokyo" },
      ok({ current: { weather_code: 63, temperature_2m: 7.6, wind_speed_10m: 12.2 }, daily: { sunrise: ["2026-12-12T21:40"], sunset: ["2026-12-13T07:30"] } }),
    );
    expect(w).toEqual({
      condition: "rain",
      sunrise: Date.UTC(2026, 11, 12, 21, 40),
      sunset: Date.UTC(2026, 11, 13, 7, 30),
      amount: 0.65,
      temp: 8,
      wind: 12,
      place: "Tokyo",
    });
  });

  it("falls back to a clear sky without a location, on HTTP errors, bad JSON or a thrown fetch", async () => {
    const never = vi.fn<FetchLike>();
    expect(await getWeather(undefined, never)).toEqual(CLEAR_SKY);
    expect(await getWeather({ latitude: "abc", longitude: "1" }, never)).toEqual(CLEAR_SKY);
    expect(never).not.toHaveBeenCalled();
    expect(await getWeather(TOKYO, async () => new Response("nope", { status: 503 }))).toEqual(CLEAR_SKY);
    expect(await getWeather(TOKYO, async () => new Response("{not json", { status: 200 }))).toEqual(CLEAR_SKY);
    expect(
      await getWeather(TOKYO, async () => {
        throw new Error("down");
      }),
    ).toEqual(CLEAR_SKY);
  });

  it("drops sun times that are missing or malformed, keeps the condition", async () => {
    const w = await getWeather(TOKYO, ok({ current: { weather_code: 3 }, daily: { sunrise: ["x"], sunset: ["2026-12-13T07:30"] } }));
    expect(w).toEqual({ condition: "cloudy", sunrise: null, sunset: null, amount: 1, temp: null, wind: null, place: null });
  });

  it("builds the URL without extra parameters", () => {
    expect(weatherUrl(1, 2)).toContain("current=weather_code");
  });
});

describe("GET /api/weather", () => {
  it("answers a clear sky locally (no request.cf location) and is cacheable privately", async () => {
    const res = await app.request("/api/weather", {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, max-age=900");
    expect(await res.json()).toEqual(CLEAR_SKY);
  });
});
