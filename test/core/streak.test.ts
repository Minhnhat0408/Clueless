import { describe, expect, it } from "vitest";
import { computeStreak } from "../../src/core/streak";

describe("computeStreak", () => {
  it("Fri + Mon with weekend skipped counts 2", () => {
    expect(computeStreak(["2026-12-11", "2026-12-14"], "2026-12-14")).toBe(2);
  });
  it("no activity yet today does not break", () => {
    expect(computeStreak(["2026-12-10", "2026-12-11"], "2026-12-14")).toBe(2);
  });
  it("a missed weekday breaks", () => {
    // Wed 12-09 missing
    expect(computeStreak(["2026-12-08", "2026-12-10", "2026-12-11"], "2026-12-11")).toBe(2);
  });
  it("active weekend days count", () => {
    expect(computeStreak(["2026-12-11", "2026-12-13", "2026-12-14"], "2026-12-14")).toBe(3);
  });
  it("empty is 0", () => {
    expect(computeStreak([], "2026-12-14")).toBe(0);
  });
  it("missed yesterday (weekday) with none today is 0", () => {
    expect(computeStreak(["2026-12-09"], "2026-12-11")).toBe(0);
  });
  it("today on weekend with no activity does not break", () => {
    expect(computeStreak(["2026-12-10", "2026-12-11"], "2026-12-13")).toBe(2);
  });
});
