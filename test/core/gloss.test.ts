import { describe, expect, it } from "vitest";
import { findGlossesInLinkLabels, findMalformedGlosses, hasGlossMarkup, parseGlosses, stripGlosses } from "../../src/core/gloss";

describe("parseGlosses", () => {
  it("parses {surface|reading|meaning} in order", () => {
    expect(parseGlosses("この{冗長化|じょうちょうか|dự phòng}は{可用性|かようせい|tính sẵn sàng}を高める")).toEqual([
      { surface: "冗長化", reading: "じょうちょうか", meaning: "dự phòng" },
      { surface: "可用性", reading: "かようせい", meaning: "tính sẵn sàng" },
    ]);
  });

  it("an empty reading ({surface||meaning}) is null", () => {
    expect(parseGlosses("{VPC||mạng riêng ảo} を作る")).toEqual([{ surface: "VPC", reading: null, meaning: "mạng riêng ảo" }]);
  });

  it("dedupes by surface, keeping the first", () => {
    expect(parseGlosses("{冗長|じょうちょう|dư thừa} … {冗長|じょうちょう|khác} {冗長化|じょうちょうか|dự phòng}")).toEqual([
      { surface: "冗長", reading: "じょうちょう", meaning: "dư thừa" },
      { surface: "冗長化", reading: "じょうちょうか", meaning: "dự phòng" },
    ]);
  });

  it("ignores code spans and fenced code", () => {
    expect(parseGlosses("`{a|b|c}` と\n```\n{d|e|f}\n```\n{g|h|i}")).toEqual([{ surface: "g", reading: "h", meaning: "i" }]);
  });

  it("treats malformed markup as plain text (no nesting, no { inside, unclosed, wrong arity)", () => {
    expect(parseGlosses("{a|b}")).toEqual([]);
    expect(parseGlosses("{a|b|c|d}")).toEqual([]);
    expect(parseGlosses("{a|b|c")).toEqual([]);
    expect(parseGlosses("{|b|c}")).toEqual([]);
    expect(parseGlosses("{a|b|}")).toEqual([]);
    expect(parseGlosses("{{c1::x}} and {x: 1}")).toEqual([]);
    // The inner well-formed gloss is still a gloss; the outer braces are text.
    expect(parseGlosses("{a|{b|c|d}|e}")).toEqual([{ surface: "b", reading: "c", meaning: "d" }]);
  });
});

describe("stripGlosses", () => {
  it("keeps the surface only", () => {
    expect(stripGlosses("この{冗長化|じょうちょうか|dự phòng}と{VPC||mạng riêng ảo}")).toBe("この冗長化とVPC");
  });

  it("leaves code and malformed markup untouched", () => {
    expect(stripGlosses("`{a|b|c}` {x|y} {g|h|i}")).toBe("`{a|b|c}` {x|y} g");
  });
});

describe("findMalformedGlosses", () => {
  it("is empty for well-formed glosses, clozes, braces without pipes and code", () => {
    expect(findMalformedGlosses("{a|b|c} {d||e} {{c1::x}} {x: 1} `{a|b}`\n```\n{p|q}\n```")).toEqual([]);
  });

  it("flags unbalanced or wrong-arity {…|…} with its offset", () => {
    const text = "ok {a|b|c}\nbad {x|y} and {p|q|r|s}\n{open|y|z";
    const bad = findMalformedGlosses(text);
    expect(bad.map((b) => b.snippet)).toEqual(["{x|y}", "{p|q|r|s}", "{open|y|z"]);
    expect(text.slice(bad[0]!.index, bad[0]!.index + 5)).toBe("{x|y}");
  });

  it("flags empty surface/meaning and nesting", () => {
    expect(findMalformedGlosses("{|b|c}").length).toBe(1);
    expect(findMalformedGlosses("{a|b|}").length).toBe(1);
    expect(findMalformedGlosses("{a|{b|c|d}|e}").length).toBeGreaterThan(0);
  });
});

describe("gloss guards", () => {
  it("flags doubled braces around a gloss, but not clozes", () => {
    expect(findMalformedGlosses("{{語|ご|từ}}").map((b) => b.snippet)).toEqual(["{{語|ご|từ}}"]);
    expect(findMalformedGlosses("x {{a|b}} y").map((b) => b.snippet)).toEqual(["{{a|b}}"]);
    expect(findMalformedGlosses("{{c1::a|b}} {{c2::{語|ご|từ}}}")).toEqual([]);
    expect(findMalformedGlosses("`{{a|b}}`")).toEqual([]);
  });

  it("hasGlossMarkup: well-formed or malformed", () => {
    expect(hasGlossMarkup("{語|ご|từ}")).toBe(true);
    expect(hasGlossMarkup("{a|b}")).toBe(true);
    expect(hasGlossMarkup("VPC basics {x: 1}")).toBe(false);
  });

  it("finds glosses inside wikilink labels and markdown link text, not elsewhere", () => {
    expect(findGlossesInLinkLabels("see [[a|{語|ご|từ}]] and [x {b||c}](https://e.com)").map((l) => l.snippet)).toEqual([
      "{語|ご|từ}",
      "x {b||c}",
    ]);
    expect(findGlossesInLinkLabels("{語|ご|từ} [[a|plain]] [ok](/x) `[{a|b|c}](/y)`")).toEqual([]);
  });
});
