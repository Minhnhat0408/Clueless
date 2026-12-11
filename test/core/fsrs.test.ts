import { describe, expect, it } from "vitest";
import {
  applyReview,
  formatInterval,
  newState,
  previewIntervals,
  reviveCard,
  scoreToRating,
  serializeCard,
} from "../../src/core/fsrs";

const now = new Date("2026-12-11T10:00:00Z");

describe("fsrs wrapper", () => {
  it("newState keeps cardId", async () => {
    const c = await newState("be-idx-c01", now);
    expect(c.cardId).toBe("be-idx-c01");
  });

  it("reviveCard(JSON) -> applyReview succeeds", async () => {
    const c = await newState("c1", now);
    const first = await applyReview(c, 3, now);
    const revived = reviveCard(serializeCard(first.card));
    expect(revived.dueAt).toBeInstanceOf(Date);
    expect(revived.lastReviewAt).toBeInstanceOf(Date);
    const later = new Date(now.getTime() + 86_400_000);
    const second = await applyReview(revived, 3, later);
    expect(second.card.reps).toBe(2);
  });

  it("reviveCard handles a card with null lastReviewAt", async () => {
    const c = await newState("c1", now);
    const revived = reviveCard(serializeCard(c));
    expect(revived.lastReviewAt).toBeNull();
    await expect(applyReview(revived, 3, now)).resolves.toBeDefined();
  });

  it("plain JSON.parse without revive makes applyReview reject (the trap)", async () => {
    const c = await newState("c1", now);
    const first = await applyReview(c, 3, now);
    const plain = JSON.parse(JSON.stringify(first.card));
    await expect(applyReview(plain, 3, now)).rejects.toThrow(/valid Date/);
  });

  it("newState card has exactly the keys FsrsCard declares", async () => {
    const c = await newState("k", now);
    expect(Object.keys(c).sort()).toEqual(
      [
        "cardId",
        "difficulty",
        "dueAt",
        "lapses",
        "lastReviewAt",
        "learningStep",
        "reps",
        "scheduleStatus",
        "scheduledDays",
        "stability",
        "stabilityFast",
        "state",
      ].sort(),
    );
  });

  it("applyReview does not mutate the input card", async () => {
    const c = await newState("c1", now);
    const snapshot = serializeCard(c);
    await applyReview(c, 4, now);
    expect(serializeCard(c)).toBe(snapshot);
  });

  it("scoreToRating maps 0..3 to 1..4", () => {
    expect(scoreToRating(0)).toBe(1);
    expect(scoreToRating(1)).toBe(2);
    expect(scoreToRating(2)).toBe(3);
    expect(scoreToRating(3)).toBe(4);
  });

  it("previewIntervals returns a label per rating", async () => {
    const c = await newState("c1", now);
    const p = await previewIntervals(c, now);
    expect(Object.keys(p).sort()).toEqual(["1", "2", "3", "4"]);
    for (const r of [1, 2, 3, 4] as const) {
      expect(p[r]).toMatch(/^\d+(\.\d)?(m|h|d|mo|y)$/);
    }
  });
});

describe("formatInterval", () => {
  const MIN = 60_000;
  const H = 60 * MIN;
  const D = 24 * H;
  it("minutes under 1h", () => {
    expect(formatInterval(10 * MIN)).toBe("10m");
    expect(formatInterval(0)).toBe("0m");
  });
  it("hours under 1d", () => {
    expect(formatInterval(5 * H)).toBe("5h");
    expect(formatInterval(H)).toBe("1h");
  });
  it("days under 30d, min 1", () => {
    expect(formatInterval(D)).toBe("1d");
    expect(formatInterval(3.6 * D)).toBe("4d");
    expect(formatInterval(29 * D)).toBe("29d");
  });
  it("months with one decimal under 365d", () => {
    expect(formatInterval(30 * D)).toBe("1.0mo");
    expect(formatInterval(36 * D)).toBe("1.2mo");
  });
  it("years with one decimal", () => {
    expect(formatInterval(365 * D)).toBe("1.0y");
    expect(formatInterval(400 * D)).toBe("1.1y");
  });
});
