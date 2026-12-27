import { describe, expect, it } from "vitest";
import { buildReminder, isWeekendDay } from "../../src/core/reminder";
import type { TodayPlan } from "../../src/core/types";
import { urlBase64ToUint8Array } from "../../src/web/base64url";

const topic = (id: string, title: string) => ({ id, title, domainName: "Backend" });

const plan = (over: Partial<TodayPlan> = {}): TodayPlan => ({
  studyDay: "2026-12-11",
  reviews: { due: 23, remainingCap: 150, done: 0 },
  test: { remaining: 8 },
  lessons: [
    { domainId: "be", domainName: "Backend", trackId: "tech", trackName: "Kỹ thuật", topic: topic("t1", "HTTP caching"), doneForToday: false },
    { domainId: "biz", domainName: "Business JP", trackId: "jp", trackName: "Tiếng Nhật", topic: topic("j1", "Kính ngữ"), doneForToday: false },
  ],
  pausedNewLessons: false,
  pauseReason: null,
  busy: false,
  lowRunway: [],
  streak: 4,
  revival: null,
  revivedDay: null,
  ...over,
});

describe("buildReminder: morning", () => {
  it("summarises cards, test questions and lesson titles, linking to Today", () => {
    const r = buildReminder("morning", plan(), false, 0);
    expect(r).not.toBeNull();
    expect(r!.body).toBe("Today: 23 cards · 8 test questions · lessons: HTTP caching, Kính ngữ");
    expect(r!.url).toBe("/");
    expect(r!.title.length).toBeGreaterThan(0);
    expect(r!.body).not.toContain("running out");
  });

  it("counts only the reviews allowed today when the backlog exceeds the cap", () => {
    const r = buildReminder("morning", plan({ reviews: { due: 400, remainingCap: 150, done: 0 } }), false, 0);
    expect(r!.body).toContain("150 cards");
  });

  it("leaves out lessons that are missing or already done", () => {
    const r = buildReminder(
      "morning",
      plan({
        lessons: [
          { domainId: "be", domainName: "Backend", trackId: "tech", trackName: "Kỹ thuật", topic: null, doneForToday: false },
          { domainId: "biz", domainName: "Business JP", trackId: "jp", trackName: "Tiếng Nhật", topic: topic("j1", "Kính ngữ"), doneForToday: true },
        ],
      }),
      false,
      0,
    );
    expect(r!.body).toBe("Today: 23 cards · 8 test questions");
  });

  it("ignores the runway warning: it never changes the push text (FR13 stays on the Today page)", () => {
    const r = buildReminder("morning", plan({ lowRunway: [{ domainId: "be", remainingTopics: 3 }] }), false, 0);
    expect(r!.body).toBe("Today: 23 cards · 8 test questions · lessons: HTTP caching, Kính ngữ");
    expect(r!.body).not.toContain("running out");
  });

  it("is silent on weekends", () => {
    expect(buildReminder("morning", plan(), true, 0)).toBeNull();
  });

  it("is silent when there is nothing to do, even when a track is running low on lessons", () => {
    const empty = plan({ reviews: { due: 0, remainingCap: 150, done: 0 }, test: { remaining: 0 }, lessons: [] });
    expect(buildReminder("morning", empty, false, 0)).toBeNull();
    expect(buildReminder("morning", { ...empty, lowRunway: [{ domainId: "biz", remainingTopics: 0 }] }, false, 0)).toBeNull();
  });
});

describe("buildReminder: evening", () => {
  it("nudges when nothing was reviewed yet, linking to Review", () => {
    const r = buildReminder("evening", plan(), false, 0);
    expect(r).not.toBeNull();
    expect(r!.body).toContain("23 cards");
    expect(r!.url).toBe("/review");
  });

  it("is silent once at least one review was done today", () => {
    expect(buildReminder("evening", plan(), false, 1)).toBeNull();
  });

  it("is silent on a busy day (FR14)", () => {
    expect(buildReminder("evening", plan({ busy: true }), false, 0)).toBeNull();
  });

  it("is silent on weekends", () => {
    expect(buildReminder("evening", plan(), true, 0)).toBeNull();
  });

  it("is silent when there is nothing left to do", () => {
    const empty = plan({ reviews: { due: 0, remainingCap: 150, done: 0 }, test: { remaining: 0 }, lessons: [] });
    expect(buildReminder("evening", empty, false, 0)).toBeNull();
  });

  it("links to Today when only a lesson or test is pending", () => {
    const r = buildReminder("evening", plan({ reviews: { due: 0, remainingCap: 150, done: 0 } }), false, 0);
    expect(r!.url).toBe("/");
  });
});

describe("isWeekendDay", () => {
  it("uses the calendar weekday of the study day", () => {
    expect(isWeekendDay("2026-12-11")).toBe(false); // Friday
    expect(isWeekendDay("2026-12-12")).toBe(true); // Saturday
    expect(isWeekendDay("2026-12-13")).toBe(true); // Sunday
    expect(isWeekendDay("2026-12-14")).toBe(false); // Monday
  });
});

describe("urlBase64ToUint8Array", () => {
  it("decodes unpadded base64url (VAPID public key format)", () => {
    // bytes 0xfb 0xff 0xbf use both url-safe characters ('-' and '_')
    expect([...urlBase64ToUint8Array("-_-_")]).toEqual([0xfb, 0xff, 0xbf]);
    expect([...urlBase64ToUint8Array("AQID")]).toEqual([1, 2, 3]);
    expect([...urlBase64ToUint8Array("AQ")]).toEqual([1]);
    expect([...urlBase64ToUint8Array("AQI")]).toEqual([1, 2]);
  });

  it("also accepts padded standard base64", () => {
    expect([...urlBase64ToUint8Array("AQ==")]).toEqual([1]);
    expect([...urlBase64ToUint8Array("+/+/")]).toEqual([0xfb, 0xff, 0xbf]);
  });

  it("round-trips a 65-byte uncompressed P-256 point", () => {
    const bytes = Uint8Array.from({ length: 65 }, (_, i) => (i === 0 ? 4 : (i * 37) % 256));
    const b64url = Buffer.from(bytes).toString("base64url");
    expect(urlBase64ToUint8Array(b64url)).toEqual(bytes);
  });
});
