import { describe, expect, it } from "vitest";
import type { ReviewCard } from "../../src/core/types";
import { ApiError, AuthExpiredError } from "../../src/web/api";
import {
  acceptFetched,
  capDuration,
  classifyReviewError,
  DROP_GRACE_MS,
  dropUnreturned,
  isUndoKey,
  keyRating,
  lockAxis,
  minutesUntil,
  newSession,
  nextWake,
  swipeRating,
  unrate,
  WAIT_HORIZON_MS,
  WAKE_BUFFER_MS,
  WAKE_MIN_MS,
} from "../../src/web/lib/review";

function card(cardId: string): ReviewCard {
  return { cardId, kind: "qa", front: "f", back: "b", topicId: "t", topicTitle: "t", domainName: "d", intervals: { 1: "1m", 2: "6m", 3: "1d", 4: "3d" } };
}

describe("capDuration", () => {
  it("rounds and clamps to 0..3,600,000", () => {
    expect(capDuration(1234.6)).toBe(1235);
    expect(capDuration(-5)).toBe(0);
    expect(capDuration(Number.NaN)).toBe(0);
    expect(capDuration(9_999_999)).toBe(3_600_000);
  });
});

describe("keyRating", () => {
  it("maps 1–4 only", () => {
    expect(keyRating("1")).toBe(1);
    expect(keyRating("4")).toBe(4);
    expect(keyRating("5")).toBeNull();
    expect(keyRating("0")).toBeNull();
    expect(keyRating(" ")).toBeNull();
  });
});

describe("swipe", () => {
  it("locks the axis after 10px, vertical wins ties", () => {
    expect(lockAxis(5, 3)).toBeNull();
    expect(lockAxis(12, 4)).toBe("x");
    expect(lockAxis(-4, 12)).toBe("y");
    expect(lockAxis(10, 10)).toBe("y");
  });

  it("rates at ≥ 80px: left = Again, right = Good", () => {
    expect(swipeRating(-80)).toBe(1);
    expect(swipeRating(120)).toBe(3);
    expect(swipeRating(79)).toBeNull();
    expect(swipeRating(-79)).toBeNull();
  });
});

describe("session merge (acceptFetched)", () => {
  const T = Date.parse("2026-12-11T10:00:00Z");
  const ids = (cs: ReviewCard[]) => cs.map((c) => c.cardId);

  it("skips cards already queued and duplicates within a batch, marking the rest queued", () => {
    const s = newSession();
    expect(ids(acceptFetched([card("a"), card("b")], s, T))).toEqual(["a", "b"]);
    expect(ids(acceptFetched([card("a"), card("c"), card("c")], s, T))).toEqual(["c"]);
    expect([...s.queued]).toEqual(["a", "b", "c"]);
  });

  it("drops a stale copy of a just-rated card (fetch raced the POST) until its nextDueAt", () => {
    const s = newSession();
    s.rated.set("a", T + 5 * 86_400_000); // Good: 5 days
    expect(acceptFetched([card("a")], s, T)).toEqual([]);
    expect(s.rated.has("a")).toBe(true);
  });

  it("lets an Again card back once its nextDueAt has passed, and forgets its rated entry", () => {
    const s = newSession();
    s.rated.set("a", T + 60_000);
    expect(acceptFetched([card("a")], s, T + 59_999)).toEqual([]);
    expect(ids(acceptFetched([card("a")], s, T + 60_000))).toEqual(["a"]);
    expect(s.rated.has("a")).toBe(false);
    expect(s.queued.has("a")).toBe(true);
  });

  it("never re-queues a skipped card (404 / leech)", () => {
    const s = newSession();
    s.skipped.add("a");
    expect(acceptFetched([card("a")], s, T)).toEqual([]);
  });
});

describe("waiting for rated cards (nextWake / dropUnreturned)", () => {
  const T = Date.parse("2026-12-11T10:00:00Z");

  it("wakes just after the earliest due card within the horizon, never sooner than the minimum", () => {
    const s = newSession();
    expect(nextWake(s, T)).toBeNull();
    s.rated.set("good", T + 5 * 86_400_000);
    expect(nextWake(s, T)).toBeNull();
    s.rated.set("again", T + 60_000);
    expect(nextWake(s, T)).toBe(T + 60_000 + WAKE_BUFFER_MS);
    expect(nextWake(s, T + 59_000)).toBe(T + 59_000 + WAKE_MIN_MS);
  });

  it("ignores cards due beyond the horizon (e.g. Hard → 14h)", () => {
    const s = newSession();
    s.rated.set("hard", T + WAIT_HORIZON_MS + 1);
    expect(nextWake(s, T)).toBeNull();
  });

  it("gives up on a due card the server did not return (cap hit, suspended), after a grace period", () => {
    const s = newSession();
    s.rated.set("again", T);
    dropUnreturned(s, new Set(), T + DROP_GRACE_MS - 1);
    expect(s.rated.has("again")).toBe(true);
    dropUnreturned(s, new Set(["again"]), T + DROP_GRACE_MS);
    expect(s.rated.has("again")).toBe(true);
    dropUnreturned(s, new Set(), T + DROP_GRACE_MS);
    expect(s.rated.has("again")).toBe(false);
    expect(nextWake(s, T + DROP_GRACE_MS)).toBeNull();
  });

  it("rounds minutes up, at least 1", () => {
    expect(minutesUntil(T + 61_000, T)).toBe(2);
    expect(minutesUntil(T + 1_000, T)).toBe(1);
    expect(minutesUntil(T - 5_000, T)).toBe(1);
  });
});

describe("classifyReviewError", () => {
  it("maps API failures to the page's reaction", () => {
    expect(classifyReviewError(new AuthExpiredError())).toBe("auth");
    expect(classifyReviewError(new ApiError(404, "card not found"))).toBe("gone");
    expect(classifyReviewError(new ApiError(409, "suspended"))).toBe("suspended");
    expect(classifyReviewError(new ApiError(409, "conflict"))).toBe("conflict");
    expect(classifyReviewError(new ApiError(0, "Can't reach the server"))).toBe("retry");
    expect(classifyReviewError(new ApiError(503, "x"))).toBe("retry");
    expect(classifyReviewError(new TypeError("bad json"))).toBe("retry");
    expect(classifyReviewError(new ApiError(400, "invalid body"))).toBe("error");
  });
});

describe("undo (unrate / isUndoKey)", () => {
  it("puts the card back first, queued again, its rated entry forgotten", () => {
    const s = newSession();
    acceptFetched([card("a"), card("b"), card("c")], s, 0);
    s.queued.delete("a");
    s.rated.set("a", 5_000);
    const { cards, removed } = unrate(s, card("a"), [card("b"), card("c")]);
    expect(cards.map((c) => c.cardId)).toEqual(["a", "b", "c"]);
    expect(removed).toBe(false);
    expect(s.queued.has("a")).toBe(true);
    expect(s.rated.has("a")).toBe(false);
  });

  it("drops a copy of the card that a refill already brought back (an Again card)", () => {
    const s = newSession();
    const { cards, removed } = unrate(s, card("a"), [card("b"), card("a"), card("c")]);
    expect(cards.map((c) => c.cardId)).toEqual(["a", "b", "c"]);
    expect(removed).toBe(true);
  });

  it("a later fetch does not add the restored card twice", () => {
    const s = newSession();
    unrate(s, card("a"), []);
    expect(acceptFetched([card("a"), card("b")], s, 0).map((c) => c.cardId)).toEqual(["b"]);
  });

  it("U undoes, with or without shift; other keys do not", () => {
    expect(isUndoKey("u")).toBe(true);
    expect(isUndoKey("U")).toBe(true);
    for (const k of ["z", "1", " ", "Enter"]) expect(isUndoKey(k)).toBe(false);
  });
});
