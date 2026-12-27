import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/core/types";
import type { DomainSetting } from "../../src/core/types";
import { domainsDirty, fieldError, groupByTrack, parseDraft, parseDomainsDraft, toDomainsDraft, toDraft } from "../../src/web/lib/settings";

describe("settings form", () => {
  it("round-trips the defaults", () => {
    expect(parseDraft(toDraft(DEFAULT_SETTINGS))).toEqual(DEFAULT_SETTINGS);
  });

  it("validates integers within 0..max like the server", () => {
    expect(fieldError("0", 50)).toBeNull();
    expect(fieldError(" 50 ", 50)).toBeNull();
    expect(fieldError("51", 50)).toBe("Max 50");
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

const dom = (id: string, trackId: string, over: Partial<DomainSetting> = {}): DomainSetting => ({
  id,
  name: id.toUpperCase(),
  trackId,
  trackName: trackId === "tech" ? "Tech" : "AWS",
  enabled: true,
  lessonsPerDay: 1,
  canLeave: false, slug: null, defaultLessonsPerDay: 1,
  ...over,
});

describe("domain form", () => {
  const saved = [dom("be", "tech"), dom("sd", "tech", { enabled: false, lessonsPerDay: 0, defaultLessonsPerDay: 2 }), dom("saa", "aws", { lessonsPerDay: 3 })];

  it("round-trips the saved settings into the PUT body", () => {
    expect(parseDomainsDraft(toDomainsDraft(saved), saved)).toEqual([
      { id: "be", enabled: true, lessonsPerDay: 1 },
      { id: "sd", enabled: false, lessonsPerDay: 0 },
      { id: "saa", enabled: true, lessonsPerDay: 3 },
    ]);
  });

  it("is not dirty until something changes", () => {
    const draft = toDomainsDraft(saved);
    expect(domainsDirty(draft, saved)).toBe(false);
    expect(domainsDirty({ ...draft, be: { ...draft.be!, enabled: false } }, saved)).toBe(true);
    expect(domainsDirty({ ...draft, saa: { ...draft.saa!, lessonsPerDay: "4" } }, saved)).toBe(true);
    expect(domainsDirty({ ...draft, saa: { ...draft.saa!, lessonsPerDay: "oops" } }, saved)).toBe(true);
  });

  it("returns null while a number is invalid (0..10 integers, like the server)", () => {
    const draft = toDomainsDraft(saved);
    for (const bad of ["", "11", "-1", "1.5", "x"]) {
      expect(parseDomainsDraft({ ...draft, be: { ...draft.be!, lessonsPerDay: bad } }, saved)).toBeNull();
    }
    expect(parseDomainsDraft({ ...draft, be: { ...draft.be!, lessonsPerDay: " 10 " } }, saved)).not.toBeNull();
    expect(parseDomainsDraft({ ...draft, be: { ...draft.be!, lessonsPerDay: "0" } }, saved)).not.toBeNull();
  });

  it("a disabled row with invalid text does not block Save: it sends its saved number", () => {
    const draft = toDomainsDraft(saved);
    const body = parseDomainsDraft({ ...draft, saa: { enabled: false, lessonsPerDay: "oops" } }, saved);
    expect(body).toEqual([
      { id: "be", enabled: true, lessonsPerDay: 1 },
      { id: "sd", enabled: false, lessonsPerDay: 0 },
      { id: "saa", enabled: false, lessonsPerDay: 3 },
    ]);
    // still blocked while the row is enabled
    expect(parseDomainsDraft({ ...draft, saa: { enabled: true, lessonsPerDay: "oops" } }, saved)).toBeNull();
  });

  it("groups domains by track in order", () => {
    expect(groupByTrack(saved).map((g) => [g.trackName, g.domains.map((d) => d.id)])).toEqual([
      ["Tech", ["be", "sd"]],
      ["AWS", ["saa"]],
    ]);
  });
});
