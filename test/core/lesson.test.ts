import { describe, expect, it } from "vitest";
import {
  completeMessage,
  draftKey,
  isAllowedImageSrc,
  isExternalHref,
  lessonToHtml,
  parseDraft,
  preAnswersComplete,
  stripLeadingH1,
} from "../../src/web/lesson";

describe("lessonToHtml", () => {
  it("drops the leading # title (the page header shows it) but keeps later headings", () => {
    const html = lessonToHtml("# Title\n\nBody\n\n## Section");
    expect(html).not.toContain("<h1");
    expect(html).toContain("<h2>Section</h2>");
    expect(html).toContain("<p>Body</p>");
  });

  it("renders wikilinks as /library links when the topic resolves, and leaves code alone", () => {
    const resolveTopic = () => ({ title: "A" });
    expect(lessonToHtml("[[a|x]]", { resolveTopic })).toContain('<a href="/library/a">x</a>');
    expect(lessonToHtml("`[[a]]`", { resolveTopic })).toContain("<code>[[a]]</code>");
    expect(lessonToHtml("[[a]]", { resolveTopic })).toContain('<a href="/library/a">A</a>');
  });

  it("shows an unresolved wikilink as plain text, never a link", () => {
    const html = lessonToHtml("see [[gone|old topic]]", { resolveTopic: () => null });
    expect(html).not.toContain("<a");
    expect(html).toContain("old topic");
    expect(lessonToHtml("see [[gone]]")).not.toContain("<a");
  });

  it("turns mermaid fences into a placeholder with the escaped source", () => {
    const html = lessonToHtml("```mermaid\nflowchart TD\n  A[<b>x</b>] --> B\n```");
    expect(html).toContain('<div class="mermaid-block"><pre><code class="language-mermaid">');
    expect(html).toContain("A[&lt;b&gt;x&lt;/b&gt;] --&gt; B");
    expect(html).not.toContain("<b>x</b>");
  });

  it("renders other fences as normal code blocks, and GFM tables", () => {
    const html = lessonToHtml("```sql\nSELECT 1 < 2;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(html).toContain('<pre><code class="language-sql">SELECT 1 &lt; 2;');
    expect(html).not.toContain("mermaid-block");
    expect(html).toContain("<table>");
  });
});

describe("stripLeadingH1", () => {
  it("only strips a heading at the very top", () => {
    expect(stripLeadingH1("\n# A\ntext")).toBe("text");
    expect(stripLeadingH1("text\n# A")).toBe("text\n# A");
    expect(stripLeadingH1("## A\ntext")).toBe("## A\ntext");
  });
});

describe("isAllowedImageSrc", () => {
  it("allows /content-assets/ paths only", () => {
    expect(isAllowedImageSrc("/content-assets/be/btree.png")).toBe(true);
    expect(isAllowedImageSrc("https://evil.example/x.png")).toBe(false);
    expect(isAllowedImageSrc("//evil.example/content-assets/x.png")).toBe(false);
    expect(isAllowedImageSrc("data:image/png;base64,AAAA")).toBe(false);
    expect(isAllowedImageSrc("/api/backup")).toBe(false);
  });

  it("rejects path traversal out of /content-assets/", () => {
    expect(isAllowedImageSrc("/content-assets/../api/x")).toBe(false);
    expect(isAllowedImageSrc("/content-assets/%2e%2e/api/x")).toBe(false);
    expect(isAllowedImageSrc("/content-assets/..\\api")).toBe(false);
  });
});

describe("isExternalHref", () => {
  const origin = "https://clueless.example";
  it("classifies other origins and non-http schemes as external", () => {
    expect(isExternalHref("https://roadmap.sh/backend", origin)).toBe(true);
    expect(isExternalHref("mailto:a@b.c", origin)).toBe(true);
    expect(isExternalHref("/topic/be-01", origin)).toBe(false);
    expect(isExternalHref("#section", origin)).toBe(false);
    expect(isExternalHref("https://clueless.example/review", origin)).toBe(false);
  });
});

describe("pre-answer drafts", () => {
  it("keys per topic", () => {
    expect(draftKey("be-01")).toBe("clueless:pre-answers:be-01");
    expect(draftKey("be-01")).not.toBe(draftKey("be-02"));
  });

  it("parses a stored draft, padding/truncating to the question count", () => {
    expect(parseDraft('["a","b"]', 2)).toEqual(["a", "b"]);
    expect(parseDraft('["a"]', 2)).toEqual(["a", ""]);
    expect(parseDraft('["a","b","c"]', 1)).toEqual(["a"]);
    expect(parseDraft('[1,"b"]', 2)).toEqual(["", "b"]);
  });

  it("falls back to empty answers on missing or malformed data", () => {
    expect(parseDraft(null, 2)).toEqual(["", ""]);
    expect(parseDraft("{oops", 1)).toEqual([""]);
    expect(parseDraft('{"0":"a"}', 1)).toEqual([""]);
  });
});

describe("preAnswersComplete", () => {
  it("mirrors the server: one non-empty trimmed answer per question", () => {
    expect(preAnswersComplete(["a", "b"], 2)).toBe(true);
    expect(preAnswersComplete(["a", "  "], 2)).toBe(false);
    expect(preAnswersComplete(["a"], 2)).toBe(false);
    expect(preAnswersComplete([], 0)).toBe(true);
  });
});

describe("completeMessage", () => {
  it("mentions queued cards only when there are some", () => {
    expect(completeMessage({ introduced: 5, queued: 0 })).toBe("Đã thêm 5 thẻ");
    expect(completeMessage({ introduced: 3, queued: 2 })).toBe("Đã thêm 3 thẻ (2 thẻ chờ)");
  });
});
