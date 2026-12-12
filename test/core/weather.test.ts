import { describe, expect, it } from "vitest";
import { conditionFromWmo, isDarkScene, phaseAt } from "../../src/core/weather";

describe("conditionFromWmo", () => {
  it.each([
    [0, "clear"],
    [1, "clear"],
    [2, "cloudy"],
    [3, "cloudy"],
    [45, "fog"],
    [48, "fog"],
    [51, "rain"],
    [61, "rain"],
    [67, "rain"],
    [80, "rain"],
    [82, "rain"],
    [71, "snow"],
    [77, "snow"],
    [85, "snow"],
    [95, "storm"],
    [99, "storm"],
    [42, "clear"],
  ] as const)("%i → %s", (code, want) => {
    expect(conditionFromWmo(code)).toBe(want);
  });
});

describe("phaseAt", () => {
  const sunrise = Date.UTC(2026, 11, 12, 21, 40); // 06:40 JST
  const sunset = Date.UTC(2026, 11, 13, 7, 30); // 16:30 JST
  const w = { sunrise, sunset };
  const m = 60_000;

  it("dawn spans 45 min before to 60 min after sunrise", () => {
    expect(phaseAt(sunrise - 46 * m, w)).toBe("night");
    expect(phaseAt(sunrise - 45 * m, w)).toBe("dawn");
    expect(phaseAt(sunrise + 59 * m, w)).toBe("dawn");
    expect(phaseAt(sunrise + 60 * m, w)).toBe("day");
  });

  it("dusk spans 75 min before to 30 min after sunset", () => {
    expect(phaseAt(sunset - 76 * m, w)).toBe("day");
    expect(phaseAt(sunset - 75 * m, w)).toBe("dusk");
    expect(phaseAt(sunset + 29 * m, w)).toBe("dusk");
    expect(phaseAt(sunset + 30 * m, w)).toBe("night");
  });

  it("falls back to the local clock without sun times", () => {
    const none = { sunrise: null, sunset: null };
    expect(phaseAt(0, none, 6)).toBe("dawn");
    expect(phaseAt(0, none, 12)).toBe("day");
    expect(phaseAt(0, none, 18)).toBe("dusk");
    expect(phaseAt(0, none, 23)).toBe("night");
    expect(phaseAt(0, none, 3)).toBe("night");
  });
});

describe("isDarkScene", () => {
  it("night, dusk and storms are dark; day, dawn otherwise light", () => {
    expect(isDarkScene("night", "clear")).toBe(true);
    expect(isDarkScene("dusk", "cloudy")).toBe(true);
    expect(isDarkScene("day", "storm")).toBe(true);
    expect(isDarkScene("day", "rain")).toBe(false);
    expect(isDarkScene("dawn", "clear")).toBe(false);
  });
});
