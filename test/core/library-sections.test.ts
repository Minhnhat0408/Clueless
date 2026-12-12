import { describe, expect, it } from "vitest";
import { domainCounts, groupBySection } from "../../src/core/library-sections";
import type { LibraryTopic, TopicStatus } from "../../src/core/types";

const t = (id: string, section: string | null, status: TopicStatus = "new"): LibraryTopic => ({
  id,
  title: id,
  domainId: "be",
  order: 1,
  status,
  section,
  links: [],
});

describe("groupBySection", () => {
  it("groups by section in first-appearance order and keeps topic order inside a group", () => {
    const groups = groupBySection([t("a", "Internet"), t("b", "Databases"), t("c", "Internet"), t("d", null), t("e", "Databases")]);
    expect(groups.map((g) => [g.section, g.topics.map((x) => x.id)])).toEqual([
      ["Internet", ["a", "c"]],
      ["Databases", ["b", "e"]],
      [null, ["d"]],
    ]);
  });

  it("a domain without sections is one null group; no topics gives no groups", () => {
    expect(groupBySection([t("a", null), t("b", null)]).map((g) => [g.section, g.topics.length])).toEqual([[null, 2]]);
    expect(groupBySection([])).toEqual([]);
  });
});

describe("domainCounts", () => {
  it("counts done over written topics only and planned apart", () => {
    expect(domainCounts([t("a", null, "done"), t("b", null, "started"), t("c", null, "planned"), t("d", null, "planned")])).toEqual({
      done: 1,
      written: 2,
      planned: 2,
    });
  });
});
