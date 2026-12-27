import { describe, expect, it } from "vitest";
import { CLEAR_SKY, type WeatherNow } from "../../src/core/weather";
import { LIVE_SKY, parseSkyChoice, pinnedWeather } from "../../src/web/lib/skyChoice";

describe("parseSkyChoice", () => {
  it("is live without a stored choice, or with a broken one", () => {
    for (const raw of [null, "", "{oops", "null", "[]", '{"weather":"lava","phase":3}']) expect(parseSkyChoice(raw)).toEqual(LIVE_SKY);
  });
  it("keeps weather and time apart", () => {
    expect(parseSkyChoice('{"weather":"rain","phase":"live"}')).toEqual({ weather: "rain", phase: "live" });
    expect(parseSkyChoice('{"phase":"dusk"}')).toEqual({ weather: "live", phase: "dusk" });
  });
});

describe("pinnedWeather", () => {
  const live: WeatherNow = { ...CLEAR_SKY, sunrise: 1, sunset: 2, temp: 8, wind: 12, place: "Tokyo" };
  it("passes the real weather through when live", () => {
    expect(pinnedWeather({ weather: "live", phase: "night" }, live)).toBe(live);
  });
  it("keeps the real sun times but claims no temperature or place", () => {
    expect(pinnedWeather({ weather: "snow", phase: "live" }, live)).toEqual({ condition: "snow", amount: 0.7, sunrise: 1, sunset: 2, temp: null, wind: null, place: null });
  });
});
