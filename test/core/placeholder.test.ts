import { describe, expect, it } from "vitest";

describe("core project", () => {
  it("runs in node", () => {
    expect(typeof process.versions.node).toBe("string");
  });
});
