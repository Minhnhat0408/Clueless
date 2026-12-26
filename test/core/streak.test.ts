import { describe, expect, it } from "vitest";
import { computeStreak, revivalOf } from "../../src/core/streak";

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

describe("revivalOf", () => {
  // Mon 14, Tue 15, Wed 16 studied; Thu 17 missed.
  const upToWed = ["2026-12-14", "2026-12-15", "2026-12-16"];
  it("yesterday missed: revivable today only, with the streak it would restore", () => {
    expect(revivalOf(upToWed, "2026-12-18")).toEqual({ missedDay: "2026-12-17", streak: 3, lastDay: "2026-12-18" });
    expect(revivalOf(upToWed, "2026-12-19")).toBeNull(); // Fri missed too: Thu is gone
  });
  it("studying today keeps the offer open", () => {
    expect(revivalOf([...upToWed, "2026-12-18"], "2026-12-18")).toMatchObject({ missedDay: "2026-12-17", streak: 3 });
  });
  it("a missed Friday stays revivable through Monday, weekend study or not", () => {
    const upToThu = [...upToWed, "2026-12-17"];
    for (const today of ["2026-12-19", "2026-12-20", "2026-12-21"]) {
      expect(revivalOf(upToThu, today)).toEqual({ missedDay: "2026-12-18", streak: 4, lastDay: "2026-12-21" });
    }
    expect(revivalOf([...upToThu, "2026-12-19"], "2026-12-21")).toMatchObject({ missedDay: "2026-12-18", streak: 4 });
    expect(revivalOf([...upToThu, "2026-12-21"], "2026-12-22")).toBeNull();
  });
  it("nothing to revive: no gap, two weekdays missed, or a streak under 2 days", () => {
    expect(revivalOf(upToWed, "2026-12-17")).toBeNull();
    expect(revivalOf(["2026-12-14", "2026-12-15"], "2026-12-18")).toBeNull();
    expect(revivalOf(["2026-12-16"], "2026-12-18")).toBeNull();
    expect(revivalOf([], "2026-12-18")).toBeNull();
  });
});
