import { describe, expect, it } from "vitest";
import { addDays, dayStartUtc, studyDay } from "../../src/core/day";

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
  it("addDays crosses month/year and leap boundaries, negative and zero", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
    expect(addDays("2026-12-11", -29)).toBe("2026-11-12");
    expect(addDays("2026-12-11", 0)).toBe("2026-12-11");
  });
});
