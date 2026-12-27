import { describe, expect, it } from "vitest";
import { CardInput, DomainInput, Id } from "../../src/content/schema";

describe("seed ids", () => {
  it("may not look like authored ids", () => {
    expect(Id.safeParse("u12-d-abc").success).toBe(false);
    expect(CardInput.safeParse({ id: "u1-l-x-c01", kind: "qa", front: "f", back: "b" }).success).toBe(false);
    expect(DomainInput.safeParse({ id: "u1-d", track: "tech", name: "n", order: 1, lessonsPerDay: 0 }).success).toBe(false);
    expect(Id.safeParse("ux-1").success).toBe(true);
    expect(Id.safeParse("u2net").success).toBe(true);
  });
});
