import { describe, expect, it } from "vitest";
import { addDays } from "../../src/core/day";
import {
  buildHeatGrid,
  describeCell,
  formatDay,
  heatLevel,
  isWeekend,
  masteryLevel,
  mondayOf,
  percent,
  weekdayMon0,
} from "../../src/web/lib/progress";

describe("heatLevel", () => {
  it.each([
    [0, 0],
    [1, 1],
    [20, 1],
    [21, 2],
    [60, 2],
    [61, 3],
    [500, 3],
  ])("%i reviews → level %i", (reviews, level) => {
    expect(heatLevel(reviews)).toBe(level);
  });
});

describe("calendar math (Monday-first, UTC on YYYY-MM-DD)", () => {
  it("weekdayMon0 / isWeekend / mondayOf", () => {
    expect(weekdayMon0("2026-12-07")).toBe(0); // Monday
    expect(weekdayMon0("2026-12-11")).toBe(4); // Friday
    expect(weekdayMon0("2026-12-13")).toBe(6); // Sunday
    expect(isWeekend("2026-12-12")).toBe(true);
    expect(isWeekend("2026-12-11")).toBe(false);
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
    expect(mondayOf("2027-01-02")).toBe("2026-12-28"); // across the year boundary
  });

  it("formatDay", () => {
    expect(formatDay("2026-12-11")).toBe("Fri, 11 Dec 2026");
    expect(formatDay("2026-12-13")).toBe("Sun, 13 Dec 2026");
  });
});

describe("buildHeatGrid", () => {
  const today = "2026-12-11"; // Friday

  it("has weeks × 7 cells, Monday-aligned, ending with today's week", () => {
    const g = buildHeatGrid([], today, 26);
    expect(g.cells).toHaveLength(26 * 7);
    expect(g.cells[0]!.day).toBe("2026-06-15"); // Monday, 25 weeks before 2026-12-07
    expect(weekdayMon0(g.cells[0]!.day)).toBe(0);
    expect(g.cells.at(-1)!.day).toBe("2026-12-13"); // Sunday of today's week
    for (const c of g.cells) expect(weekdayMon0(c.day)).toBe(c.row);
    // The server's window (today − 181 … today) always reaches back to the grid's first Monday.
    expect(addDays(today, -(26 * 7 - 1)) <= g.cells[0]!.day).toBe(true);
  });

  it("classifies active / rest / empty / future and marks today", () => {
    const g = buildHeatGrid(
      [
        { day: "2026-12-05", reviews: 0, tests: 2, correct: 1 }, // Saturday with tests: active, not rest
        { day: "2026-12-09", reviews: 25, tests: 0, correct: 0 },
      ],
      today,
    );
    const at = (day: string) => g.cells.find((c) => c.day === day)!;
    expect(at("2026-12-05").kind).toBe("active");
    expect(at("2026-12-05").level).toBe(0);
    expect(at("2026-12-05").testOnly).toBe(true);
    expect(at("2026-12-09").testOnly).toBe(false);
    expect(at("2026-12-08").testOnly).toBe(false);
    expect(at("2026-12-06").kind).toBe("rest"); // Sunday, nothing
    expect(at("2026-12-08").kind).toBe("empty"); // Tuesday, nothing → missed
    expect(at("2026-12-09")).toMatchObject({ kind: "active", level: 2, reviews: 25 });
    expect(at("2026-12-11")).toMatchObject({ kind: "empty", isToday: true });
    expect(at("2026-12-12").kind).toBe("future");
    expect(at("2026-12-13").kind).toBe("future");
    expect(g.cells.filter((c) => c.isToday)).toHaveLength(1);
    expect(g.activeDays).toBe(2);
  });

  it("ignores days outside the grid", () => {
    const g = buildHeatGrid([{ day: "2025-01-01", reviews: 5, tests: 0, correct: 0 }], today);
    expect(g.activeDays).toBe(0);
  });

  it("works across a year boundary and labels months", () => {
    const g = buildHeatGrid([{ day: "2027-01-01", reviews: 70, tests: 0, correct: 0 }], "2027-01-03", 4); // Sunday
    expect(g.cells[0]!.day).toBe("2026-12-07");
    expect(g.cells.at(-1)!.day).toBe("2027-01-03");
    expect(g.cells.find((c) => c.day === "2027-01-01")).toMatchObject({ col: 3, row: 4, level: 3 });
    expect(g.cells.find((c) => c.day === "2027-01-02")!.kind).toBe("rest");
    expect(g.monthLabels).toEqual([
      { col: 0, label: "Dec" },
      { col: 3, label: "Jan" },
    ]);
  });

  it("drops the first-column label when the next month label is too close", () => {
    const g = buildHeatGrid([], "2026-12-11", 3); // starts Mon 2026-11-23; Dec 1 is in column 1
    expect(g.monthLabels).toEqual([{ col: 1, label: "Dec" }]);
  });
});

describe("describeCell", () => {
  const g = buildHeatGrid([{ day: "2026-12-09", reviews: 25, tests: 3, correct: 2 }], "2026-12-11", 1);
  const at = (day: string) => describeCell(g.cells.find((c) => c.day === day)!);
  it("describes each kind", () => {
    expect(at("2026-12-09")).toBe("Wed, 9 Dec 2026: 25 cards reviewed, 3 test questions (2 right)");
    expect(at("2026-12-08")).toBe("Tue, 8 Dec 2026: no study");
    expect(at("2026-12-11")).toBe("Fri, 11 Dec 2026: nothing studied yet today");
    expect(at("2026-12-12")).toBe("Sat, 12 Dec 2026: not yet");
  });
  it("calls an idle weekend rest", () => {
    const past = buildHeatGrid([], "2026-12-14", 2);
    expect(describeCell(past.cells.find((c) => c.day === "2026-12-12")!)).toBe("Sat, 12 Dec 2026: weekend off");
  });
});

describe("masteryLevel", () => {
  it.each([
    [null, "none"],
    [1, 4],
    [0.9, 4],
    [14 / 15, 4],
    [8 / 9, 3],
    [0.7, 3],
    [0.69, 2],
    [0.5, 2],
    [3 / 6, 2],
    [0.49, 1],
    [0, 1],
    [Number.NaN, "none"],
  ] as const)("%s → %s", (acc, level) => {
    expect(masteryLevel(acc)).toBe(level);
  });

  it("percent rounds", () => {
    expect(percent(8 / 9)).toBe(89);
    expect(percent(1)).toBe(100);
  });
});
