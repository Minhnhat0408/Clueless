import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LibraryTopicDetail } from "../../src/core/types";

// InlineMarkdown sanitises with DOMPurify (needs a DOM); plain text is enough to check the page's structure.
vi.mock("../../src/web/components/Markdown", () => ({
  InlineMarkdown: ({ source }: { source: string }) => createElement("span", null, source),
}));

const { PlannedSummary, sourceLinks } = await import("../../src/web/components/PlannedSummary");

const detail = (over: Partial<LibraryTopicDetail> = {}): LibraryTopicDetail => ({
  topic: {
    id: "be-07-dns",
    title: "DNS",
    domainName: "Backend",
    trackId: "tech",
    roadmapUrl: "https://roadmap.sh/backend",
    sources: ["https://www.cloudflare.com/learning/dns/what-is-dns/", "javascript:alert(1)", "not a url"],
  },
  status: "planned",
  lessonMd: "",
  cards: [],
  backlinks: [{ id: "be-01", title: "Index" }],
  roadmapSummary: "DNS turns names into addresses.\n\nIt is a distributed database.",
  ...over,
});

const render = (d: LibraryTopicDetail) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PlannedSummary, { detail: d })));

afterEach(() => vi.restoreAllMocks());

describe("PlannedSummary", () => {
  it("shows the coming-soon line, the attributed quote, safe sources and backlinks, with no study control", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const html = render(detail());
    expect(html).toContain("Bài này sắp được soạn");
    expect(html).toContain("<blockquote");
    expect(html).toContain("DNS turns names into addresses.");
    expect(html).toContain("It is a distributed database.");
    expect(html).toContain('href="https://roadmap.sh/backend"');
    expect(html).toContain('href="https://www.cloudflare.com/learning/dns/what-is-dns/"');
    expect(html).not.toContain("javascript:");
    expect(html).toContain("Bài nhắc tới bài này");
    // Review focus 5: nothing to start or study, no form, and rendering makes no request.
    expect(html).not.toMatch(/<button|<form|<input/);
    expect(html).not.toMatch(/Bắt đầu|Học ngay|Đọc bài|Hôm nay/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("without a summary or sources it shows only the coming-soon line", () => {
    const html = render(detail({ roadmapSummary: null, backlinks: [], topic: { ...detail().topic, sources: [], roadmapUrl: null } }));
    expect(html).toContain("Bài này sắp được soạn");
    expect(html).not.toContain("<blockquote");
    expect(html).not.toContain("Tham khảo");
  });
});

describe("sourceLinks", () => {
  it("keeps http(s) URLs only, labelled host + path", () => {
    expect(sourceLinks(["https://www.example.com/a/b/", "http://x.dev", "ftp://x.dev/f", "data:text/html,hi", "oops"])).toEqual([
      { href: "https://www.example.com/a/b/", label: "example.com/a/b" },
      { href: "http://x.dev/", label: "x.dev" },
    ]);
  });
});
