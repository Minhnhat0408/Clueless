import { describe, expect, it } from "vitest";
import { dayStartUtc, studyDay } from "../../src/core/day";

describe("study day (Asia/Tokyo, 04:00 rollover)", () => {
  it("just before rollover stays on the same day", () => {
    expect(studyDay(new Date("2026-12-12T18:59:00Z"))).toBe("2026-12-12");
  });
  it("at rollover moves to next day", () => {
    expect(studyDay(new Date("2026-12-12T19:00:00Z"))).toBe("2026-12-13");
  });
  it("dayStartUtc", () => {
    expect(dayStartUtc("2026-12-13").toISOString()).toBe("2026-12-12T19:00:00.000Z");
  });
  it("round-trips with studyDay", () => {
    const start = dayStartUtc("2026-12-13");
    expect(studyDay(start)).toBe("2026-12-13");
    expect(studyDay(new Date(start.getTime() - 1))).toBe("2026-12-12");
  });
});
