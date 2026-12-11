import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { DefaultScheduler, Rating } from "ts-fsrs";

describe("worker smoke", () => {
  it("GET /api/health returns { ok: true }", async () => {
    const res = await SELF.fetch("http://example.com/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("ts-fsrs schedules a review inside workerd", async () => {
    const scheduler = await DefaultScheduler();
    const now = new Date();
    const card = scheduler.newCard({ now, cardId: "x" });
    const result = scheduler.review({ card, grade: Rating.Good, now });
    expect(result.card.cardId).toBe("x");
    expect(result.card.dueAt.getTime()).toBeGreaterThan(now.getTime());
  });
});
