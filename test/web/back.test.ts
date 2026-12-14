import { describe, expect, it } from "vitest";
import { backTarget } from "../../src/web/lib/back";

const library = { to: "/library", label: "Library" };

describe("backTarget", () => {
  it("steps back in history after an in-app navigation", () => {
    expect(backTarget("k3x9", 2, library)).toEqual({ kind: "history", label: "Back" });
  });

  it("goes to the parent page when the lesson is the first entry (cold open)", () => {
    expect(backTarget("default", 0, library)).toEqual({ kind: "link", to: "/library", label: "Library" });
  });

  it("goes to the parent page when history is at its first entry even with a real key", () => {
    expect(backTarget("k3x9", 0, library)).toEqual({ kind: "link", to: "/library", label: "Library" });
  });

  it("trusts the key when there is no history index (memory router, no state)", () => {
    expect(backTarget("k3x9", undefined, library)).toEqual({ kind: "history", label: "Back" });
    expect(backTarget("default", undefined, library)).toEqual({ kind: "link", to: "/library", label: "Library" });
  });
});
