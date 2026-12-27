import { describe, expect, it } from "vitest";
import { CLEAR_SKY, type WeatherNow } from "../../src/core/weather";
import { escapeSummary, wayOut } from "../../src/web/lib/escape";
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
    expect(on(0, 0)).toBe("You made it out today");
    expect(escapeSummary([], day)).toBe("You made it out today");
  });
});

describe("wayOut", () => {
  const lesson = (doneForToday: boolean, topic = true) =>
    ({ domainId: "d", domainName: "D", trackId: "t", trackName: "T", doneForToday, topic: topic ? { id: "x", title: "X", domainName: "D" } : null });
  const plan = (due: number, done: number, test: number, lessons: ReturnType<typeof lesson>[]) =>
    ({ reviews: { due, remainingCap: 150, done }, test: { remaining: test }, lessons });

  it("needs the reviews, the test and only one of the lessons", () => {
    expect(wayOut(plan(0, 20, 0, [lesson(true), lesson(false), lesson(false)]))).toEqual({ out: true, climb: 1, left: "", extra: 2 });
    expect(wayOut(plan(0, 20, 0, [lesson(false), lesson(false)])).out).toBe(false);
  });
  it("one lesson alone is not enough while cards are waiting", () => {
    const w = wayOut(plan(24, 0, 0, [lesson(true)]));
    expect(w.out).toBe(false);
    expect(w.left).toBe("24 cards");
  });
  it("climbs with every card", () => {
    const at = (done: number) => wayOut(plan(30 - done, done, 5, [lesson(false)])).climb;
    expect(at(0)).toBe(0);
    expect(at(15)).toBeCloseTo(1 / 6);
    expect(at(30)).toBeCloseTo(1 / 3);
  });
  it("says what is left", () => {
    expect(wayOut(plan(1, 0, 8, [lesson(false), lesson(false)])).left).toBe("1 card, the test and 1 new lesson");
    expect(wayOut(plan(0, 0, 8, [lesson(true)])).left).toBe("the test");
  });
  it("counts only the cards allowed today, and no lesson when none is available", () => {
    expect(wayOut({ ...plan(400, 150, 0, [lesson(false, false)]), reviews: { due: 400, remainingCap: 0, done: 150 } }).out).toBe(true);
  });
});

describe("nextTrick", () => {
  it("hops first, then never repeats itself", () => {
    expect(nextTrick(null)).toBe("hop");
    for (const prev of ["hop", "spin", "fly", "bounce"] as Trick[])
      for (const r of [0, 0.4, 0.8, 0.999, 1]) expect(nextTrick(prev, r)).not.toBe(prev);
  });
});
