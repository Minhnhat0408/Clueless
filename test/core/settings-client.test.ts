import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/core/types";
import { fieldError, parseDraft, toDraft } from "../../src/web/lib/settings";

describe("settings form", () => {
  it("round-trips the defaults", () => {
    expect(parseDraft(toDraft(DEFAULT_SETTINGS))).toEqual(DEFAULT_SETTINGS);
  });

  it("validates integers within 0..max like the server", () => {
    expect(fieldError("0", 50)).toBeNull();
    expect(fieldError(" 50 ", 50)).toBeNull();
    expect(fieldError("51", 50)).toBe("Tối đa 50");
    expect(fieldError("", 50)).not.toBeNull();
    expect(fieldError("-1", 50)).not.toBeNull();
    expect(fieldError("2.5", 50)).not.toBeNull();
    expect(fieldError("1e2", 500)).not.toBeNull();
  });

  it("parseDraft returns null while any field is invalid", () => {
    expect(parseDraft({ ...toDraft(DEFAULT_SETTINGS), testSize: "99" })).toBeNull();
    expect(parseDraft({ ...toDraft(DEFAULT_SETTINGS), backlogPause: "5000" })).toEqual({ ...DEFAULT_SETTINGS, backlogPause: 5000 });
  });
});
