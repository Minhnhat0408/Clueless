import { describe, expect, it } from "vitest";
import {
  applyReview,
  formatInterval,
  newState,
  previewIntervals,
  reviveCard,
  rollbackReview,
  scoreToRating,
  serializeCard,
  storedDueAt,
} from "../../src/core/fsrs";
import { dayStartUtc, studyDay } from "../../src/core/day";
import type { FsrsCard } from "../../src/core/types";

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

describe("storedDueAt (due_at column vs exact FSRS due)", () => {
  const base = (dueAt: Date, scheduledDays: number) => ({ dueAt, scheduledDays }) as FsrsCard;
  const NOW = new Date("2026-12-11T01:00:00.000Z"); // 10:00 JST

  it("a 4.78-day interval is due from the start (04:00 JST) of its due study day", () => {
    const exact = new Date(NOW.getTime() + 4.78 * 86_400_000); // 2026-12-15T19:43:12Z = 16th 04:43 JST
    expect(exact.toISOString()).toBe("2026-12-15T19:43:12.000Z");
    expect(storedDueAt(base(exact, 4.78))).toBe("2026-12-15T19:00:00.000Z");
  });

  it("rounds an exact due late in the JST day down to that study day's start", () => {
    // 2026-12-17T18:30Z = 18th 03:30 JST → still study day 17th → 2026-12-16T19:00Z.
    expect(storedDueAt(base(new Date("2026-12-17T18:30:00.000Z"), 6.7))).toBe("2026-12-16T19:00:00.000Z");
  });

  it("keeps sub-day learning steps exact (in-session Again / Hard return)", () => {
    const tenMin = new Date(NOW.getTime() + 10 * 60_000);
    expect(storedDueAt(base(tenMin, 10 / 1440))).toBe(tenMin.toISOString());
  });

  it("matches a real scheduler result: Good on a mature card rounds, Again on a new card stays exact", async () => {
    const fresh = await newState("c", NOW);
    const again = (await applyReview(fresh, 1, NOW)).card;
    expect(again.scheduledDays).toBeLessThan(1);
    expect(storedDueAt(again)).toBe(again.dueAt.toISOString());

    const mature: FsrsCard = {
      ...fresh,
      state: 2,
      scheduleStatus: "review",
      stability: 10,
      stabilityFast: 8,
      difficulty: 5,
      reps: 10,
      lapses: 0,
      dueAt: NOW,
      lastReviewAt: new Date(NOW.getTime() - 10 * 86_400_000),
      scheduledDays: 10,
    };
    const good = (await applyReview(mature, 3, NOW)).card;
    expect(good.scheduledDays).toBeGreaterThanOrEqual(1);
    expect(storedDueAt(good)).toBe(dayStartUtc(studyDay(good.dueAt)).toISOString());
    expect(storedDueAt(good)).toMatch(/T19:00:00\.000Z$/);
  });
});

describe("rollbackReview (undo)", () => {
  /** A stored review: fsrs_json + revlog_json exactly as the review service writes them. */
  async function stored(card: FsrsCard, rating: 1 | 2 | 3 | 4, at: Date) {
    const { card: next, revlog } = await applyReview(card, rating, at);
    return {
      fsrsJson: serializeCard(next),
      revlogJson: JSON.stringify({ ...(revlog as Record<string, unknown>), nextDueAt: "x", prevDueAt: "y" }),
    };
  }

  it("restores the exact pre-review state from the stored JSON, for every state and rating", async () => {
    let card = await newState("c1", now);
    let at = now;
    for (const rating of [1, 1, 3, 3, 4, 1, 2, 1, 3] as const) {
      at = new Date(Math.max(at.getTime() + 60_000, card.dueAt.getTime()));
      const s = await stored(card, rating, at);
      const back = await rollbackReview(reviveCard(s.fsrsJson), s.revlogJson);
      expect(back, `rating ${rating} from state ${card.state}`).toEqual(card);
      card = reviveCard(s.fsrsJson);
    }
  });

  it("gives back lapses taken by an Again on a mature card", async () => {
    const mature: FsrsCard = {
      ...(await newState("c1", now)),
      state: 2,
      scheduleStatus: "review",
      stability: 10,
      stabilityFast: 8,
      difficulty: 5,
      reps: 10,
      lapses: 5,
      lastReviewAt: new Date(now.getTime() - 10 * 86_400_000),
      scheduledDays: 10,
    };
    const s = await stored(mature, 1, now);
    expect(reviveCard(s.fsrsJson).lapses).toBe(6);
    expect((await rollbackReview(reviveCard(s.fsrsJson), s.revlogJson)).lapses).toBe(5);
  });
});
