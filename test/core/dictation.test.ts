import { describe, expect, it } from "vitest";
import { joinSpeech, transcriptOf } from "../../src/web/lib/dictation";

const r = (transcript: string, isFinal = true) => ({ isFinal, 0: { transcript } });

describe("dictation", () => {
  it("adds one space between typed text and speech", () => {
    expect(joinSpeech("Lambda", "opens many connections", "en-US")).toBe("Lambda opens many connections");
    expect(joinSpeech("Lambda ", " opens", "en-US")).toBe("Lambda opens");
    expect(joinSpeech("Lambda\n", "opens", "en-US")).toBe("Lambda\nopens");
  });
  it("adds no space in Japanese", () => {
    expect(joinSpeech("今日は", "雨です", "ja-JP")).toBe("今日は雨です");
  });
  it("leaves the other side alone when one is empty", () => {
    expect(joinSpeech("", " hello", "en-US")).toBe("hello");
    expect(joinSpeech("typed ", "", "en-US")).toBe("typed ");
  });
  it("rebuilds the whole transcript from every result, interim included", () => {
    expect(transcriptOf([r("use a proxy"), r(" to pool"), r(" conn", false)], "en-US")).toBe("use a proxy to pool conn");
    expect(transcriptOf([r("今日は"), r("雨", false)], "ja-JP")).toBe("今日は雨");
  });
});
