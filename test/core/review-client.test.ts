import { describe, expect, it } from "vitest";
import type { ReviewCard } from "../../src/core/types";
import { ApiError, AuthExpiredError } from "../../src/web/api";
import { capDuration, classifyReviewError, keyRating, lockAxis, swipeRating, takeFresh } from "../../src/web/lib/review";

function card(cardId: string): ReviewCard {
  return { cardId, kind: "qa", front: "f", back: "b", topicTitle: "t", domainName: "d", intervals: { 1: "1m", 2: "6m", 3: "1d", 4: "3d" } };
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

describe("takeFresh", () => {
  it("drops cards already seen this session (and duplicates within a batch), marking the rest seen", () => {
    const seen = new Set(["a"]);
    const fresh = takeFresh([card("a"), card("b"), card("b"), card("c")], seen);
    expect(fresh.map((c) => c.cardId)).toEqual(["b", "c"]);
    expect([...seen]).toEqual(["a", "b", "c"]);
    expect(takeFresh([card("c")], seen)).toEqual([]);
  });
});

describe("classifyReviewError", () => {
  it("maps API failures to the page's reaction", () => {
    expect(classifyReviewError(new AuthExpiredError())).toBe("auth");
    expect(classifyReviewError(new ApiError(404, "card not found"))).toBe("gone");
    expect(classifyReviewError(new ApiError(409, "suspended"))).toBe("suspended");
    expect(classifyReviewError(new ApiError(409, "conflict"))).toBe("conflict");
    expect(classifyReviewError(new ApiError(0, "Không kết nối được máy chủ"))).toBe("retry");
    expect(classifyReviewError(new ApiError(503, "x"))).toBe("retry");
    expect(classifyReviewError(new TypeError("bad json"))).toBe("retry");
    expect(classifyReviewError(new ApiError(400, "invalid body"))).toBe("error");
  });
});
