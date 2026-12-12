import { describe, expect, it } from "vitest";
import { extractWikilinks, wikilinksToMarkdown } from "../../src/core/wikilinks";

const resolve = (id: string) => (id === "a" ? { title: "A" } : id === "b" ? { title: "B" } : null);

describe("extractWikilinks", () => {
  it("returns unique topic ids in order of first appearance", () => {
    expect(extractWikilinks("xem [[be-02-clustered-index|bài 2]] và [[be-03-x]] rồi [[be-02-clustered-index]]")).toEqual([
      "be-02-clustered-index",
      "be-03-x",
    ]);
  });

  it("ignores code spans and fenced code", () => {
    expect(extractWikilinks("`[[a]]` và ```\n[[b]]\n``` và [[c]]")).toEqual(["c"]);
    expect(extractWikilinks("```sql\nSELECT arr[[1]];\n```\n[[d|text]]")).toEqual(["d"]);
  });

  it("ignores ids that are not lowercase slugs", () => {
    expect(extractWikilinks("[[Bad Id]] [[ok-1]]")).toEqual(["ok-1"]);
    expect(extractWikilinks("[[-x]] [[x_y]] [[ ]] [[]]")).toEqual([]);
  });

  it("returns [] when there are no links", () => {
    expect(extractWikilinks("plain [text](/library/a) and [single]")).toEqual([]);
  });
});

describe("wikilinksToMarkdown", () => {
  it("renders [[id|text]] and [[id]] to /library links, unresolved ones to plain text", () => {
    expect(wikilinksToMarkdown("[[a|x]] [[b]] [[zz]]", resolve)).toBe("[x](/library/a) [B](/library/b) zz");
    expect(wikilinksToMarkdown("[[zz|chữ]]", resolve)).toBe("chữ");
  });

  it("leaves code spans and fenced code untouched", () => {
    const md = "`[[a]]` và [[a]]\n```\n[[b|x]]\n```\n";
    expect(wikilinksToMarkdown(md, resolve)).toBe("`[[a]]` và [A](/library/a)\n```\n[[b|x]]\n```\n");
  });

  it("leaves non-slug brackets alone", () => {
    expect(wikilinksToMarkdown("[[Bad Id]] [[a]]", resolve)).toBe("[[Bad Id]] [A](/library/a)");
  });
});
