import { describe, expect, it } from "vitest";
import { CLEAR_SKY, type WeatherNow } from "../../src/core/weather";
import { escapeSummary } from "../../src/web/lib/escape";
import { weatherLine } from "../../src/web/lib/skyLine";
import { nextTrick, type Trick } from "../../src/web/lib/tricks";

describe("weatherLine", () => {
  const rain: WeatherNow = { ...CLEAR_SKY, condition: "rain", amount: 0.35, temp: 8, place: "Tokyo" };
  it("says the weather, temperature and place", () => {
    expect(weatherLine(rain)).toBe("Light rain, 8° in Tokyo");
  });
  it("keeps zero and negative temperatures", () => {
    expect(weatherLine({ ...rain, temp: 0 })).toBe("Light rain, 0° in Tokyo");
    expect(weatherLine({ ...rain, temp: -3 })).toBe("Light rain, -3° in Tokyo");
  });
  it("leaves out what is unknown", () => {
    expect(weatherLine({ ...rain, temp: null })).toBe("Light rain in Tokyo");
    expect(weatherLine({ ...rain, place: null })).toBe("Light rain, 8°");
    expect(weatherLine(null)).toBeNull();
  });
});

describe("escapeSummary", () => {
  const day = "2026-12-26";
  const on = (reviews: number, tests: number) => escapeSummary([{ day: "2026-12-25", reviews: 9, tests: 9 }, { day, reviews, tests }], day);
  it("counts the day's cards and questions", () => {
    expect(on(72, 10)).toBe("72 cards and 10 questions today");
    expect(on(1, 1)).toBe("1 card and 1 question today");
  });
  it("leaves out zeros", () => {
    expect(on(5, 0)).toBe("5 cards today");
    expect(on(0, 3)).toBe("3 questions today");
  });
  it("still says something without either", () => {
    expect(on(0, 0)).toBe("All of today's steps are done");
    expect(escapeSummary([], day)).toBe("All of today's steps are done");
  });
});

describe("nextTrick", () => {
  it("hops first, then never repeats itself", () => {
    expect(nextTrick(null)).toBe("hop");
    for (const prev of ["hop", "spin", "fly", "bounce"] as Trick[])
      for (const r of [0, 0.4, 0.8, 0.999, 1]) expect(nextTrick(prev, r)).not.toBe(prev);
  });
});
