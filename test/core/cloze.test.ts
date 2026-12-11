import { describe, expect, it } from "vitest";
import { clozeFrontHtml, clozeRevealedHtml, findClozes, maskClozes } from "../../src/web/lib/cloze";

describe("findClozes", () => {
  it("finds multiple clozes, including repeated indexes", () => {
    expect(findClozes("{{c1::a}} và {{c2::b}}, lại {{c1::c}}")).toEqual([
      { index: 1, text: "a" },
      { index: 2, text: "b" },
      { index: 1, text: "c" },
    ]);
  });

  it("keeps `}` inside an answer and at its end", () => {
    expect(findClozes("x {{c1::a}b}} y")).toEqual([{ index: 1, text: "a}b" }]);
    expect(findClozes("{{c1::f(){}}}")).toEqual([{ index: 1, text: "f(){}" }]);
    expect(findClozes("`{{c1::{a: 1}}}` rồi {{c2::z}}")).toEqual([
      { index: 1, text: "{a: 1}" },
      { index: 2, text: "z" },
    ]);
  });

  it("returns nothing for text without clozes or with an unclosed one", () => {
    expect(findClozes("không có cloze")).toEqual([]);
    expect(findClozes("{{c1::chưa đóng")).toEqual([]);
    expect(findClozes("{{c::thiếu số}}")).toEqual([]);
  });

  it("spans lines", () => {
    expect(findClozes("{{c1::dòng 1\ndòng 2}}")).toEqual([{ index: 1, text: "dòng 1\ndòng 2" }]);
  });
});

describe("maskClozes", () => {
  it("replaces each cloze with a numbered placeholder", () => {
    const { masked, answers } = maskClozes("A {{c1::x}} B {{c2::y}}");
    expect(answers).toEqual(["x", "y"]);
    expect(masked).not.toContain("{{");
    expect(masked).toBe("A 0 B 1");
  });
});

describe("clozeFrontHtml", () => {
  it("hides every cloze as […]", () => {
    const html = clozeFrontHtml("B-tree tốn {{c1::log(n)}} lần đọc, {{c2::O(1)}} với hash.");
    expect(html.match(/\[…\]/g)).toHaveLength(2);
    expect(html).not.toContain("log(n)");
    expect(html).not.toContain("O(1)");
  });

  it("does not turn a gap followed by (…) into a link", () => {
    const html = clozeFrontHtml("Gọi {{c1::fetch}}(url)");
    expect(html).not.toContain("<a");
    expect(html).toContain("[…]</span>(url)");
  });

  it("works inside code spans", () => {
    const html = clozeFrontHtml("`SELECT {{c1::COUNT(*)}} FROM t`");
    expect(html).toContain("<code>SELECT ");
    expect(html).not.toContain("COUNT");
  });

  it("leaves markdown without clozes unchanged", () => {
    expect(clozeFrontHtml("**đậm**")).toBe("<p><strong>đậm</strong></p>\n");
  });
});

describe("clozeRevealedHtml", () => {
  it("highlights every answer with <mark>", () => {
    const html = clozeRevealedHtml("A {{c1::x}} B {{c2::y}}");
    expect(html).toContain('<mark class="cloze-answer">x</mark>');
    expect(html).toContain('<mark class="cloze-answer">y</mark>');
  });

  it("escapes answer HTML and keeps braces", () => {
    const html = clozeRevealedHtml("{{c1::<b>{}</b>}}");
    expect(html).toContain('<mark class="cloze-answer">&lt;b&gt;{}&lt;/b&gt;</mark>');
  });

  it("renders a back-ticked answer as code", () => {
    expect(clozeRevealedHtml("Dùng {{c1::`EXPLAIN`}}")).toContain('<mark class="cloze-answer"><code>EXPLAIN</code></mark>');
  });

  it("handles Japanese text", () => {
    const html = clozeRevealedHtml("リリースを後ろ倒しにするのは{{c1::いかがでしょうか}}。");
    expect(html).toContain('<mark class="cloze-answer">いかがでしょうか</mark>。');
  });
});
