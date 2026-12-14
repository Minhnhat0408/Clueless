import { describe, expect, it } from "vitest";
import {
  buildGraph,
  layoutGraph,
  linkDegree,
  localSubgraph,
  neighbors,
  nodeRadius,
  sectionHubId,
  simNodes,
  hubLessonCount,
  hubSize,
  showTopicLabel,
  visibleGraph,
  ALL_LABEL_K,
  HUB_R_MAX,
  HUB_R_MIN,
  PLANNED_R,
  TOPIC_R_MAX,
  TOPIC_R_MIN,
} from "../../src/core/graph-layout";
import type { LibraryResponse, LibraryTopic, TopicStatus } from "../../src/core/types";

const topic = (
  id: string,
  domainId: string,
  links: string[] = [],
  status: TopicStatus = "new",
  section: string | null = null,
): LibraryTopic => ({
  id,
  title: `Title ${id}`,
  domainId,
  order: 1,
  status,
  section,
  links,
});

const lib = (domains: { id: string; topics: LibraryTopic[] }[]): LibraryResponse => ({
  tracks: [{ id: "t", name: "Track", domains: domains.map((d) => ({ id: d.id, name: `Domain ${d.id}`, trackId: "t", enabled: true, topics: d.topics })) }],
});

describe("buildGraph", () => {
  it("two topics linking each other give exactly one link edge", () => {
    const g = buildGraph(lib([{ id: "be", topics: [topic("a", "be", ["b"]), topic("b", "be", ["a"])] }]));
    const links = g.edges.filter((e) => e.kind === "link");
    expect(links).toHaveLength(1);
    expect([links[0]!.source, links[0]!.target].sort()).toEqual(["a", "b"]);
  });

  it("gives every topic exactly one domain edge to domain:<id>", () => {
    const g = buildGraph(
      lib([
        { id: "be", topics: [topic("a", "be"), topic("b", "be")] },
        { id: "jp", topics: [topic("c", "jp", [], "done")] },
      ]),
    );
    const domainEdges = g.edges.filter((e) => e.kind === "domain");
    for (const id of ["a", "b", "c"]) {
      expect(domainEdges.filter((e) => e.source === id)).toHaveLength(1);
    }
    expect(domainEdges.find((e) => e.source === "c")!.target).toBe("domain:jp");
    const c = g.nodes.find((n) => n.id === "c")!;
    expect(c).toMatchObject({ kind: "topic", label: "Title c", domainId: "jp", status: "done" });
    expect(g.nodes.find((n) => n.id === "domain:be")).toMatchObject({ kind: "domain", label: "Domain be", domainId: "be" });
  });

  it("drops self-links, duplicate links and links to unknown ids", () => {
    const g = buildGraph(lib([{ id: "be", topics: [topic("a", "be", ["a", "b", "b", "zzz"]), topic("b", "be")] }]));
    expect(g.edges.filter((e) => e.kind === "link")).toHaveLength(1);
  });

  it("leaves out domains without topics", () => {
    const g = buildGraph(lib([{ id: "sd", topics: [] }]));
    expect(g).toEqual({ nodes: [], edges: [] });
  });

  it("groups topics with a section around a section hub; a topic without one falls back to the domain hub", () => {
    const g = buildGraph(
      lib([
        {
          id: "be",
          topics: [
            topic("a", "be", [], "new", "Internet"),
            topic("b", "be", [], "planned", "Internet"),
            topic("c", "be", [], "planned", "Databases"),
            topic("d", "be"),
          ],
        },
      ]),
    );
    const hubOf = (id: string) => g.edges.find((e) => e.kind === "domain" && e.source === id)!.target;
    expect(hubOf("a")).toBe(sectionHubId("be", "Internet"));
    expect(hubOf("b")).toBe(sectionHubId("be", "Internet"));
    expect(hubOf("c")).toBe(sectionHubId("be", "Databases"));
    expect(hubOf("d")).toBe("domain:be");
    // Hubs in first-appearance order; a section hub is labelled with the section and keeps its domain (colour).
    expect(g.nodes.filter((n) => n.kind === "domain").map((n) => [n.id, n.label, n.domainId])).toEqual([
      [sectionHubId("be", "Internet"), "Internet", "be"],
      [sectionHubId("be", "Databases"), "Databases", "be"],
      ["domain:be", "Domain be", "be"],
    ]);
    expect(g.nodes.find((n) => n.id === "a")!.hubId).toBe(sectionHubId("be", "Internet"));
    expect(g.nodes.find((n) => n.id === "d")!.hubId).toBe("domain:be");
    // No domain hub when every topic of the domain has a section.
    const onlySections = buildGraph(lib([{ id: "sd", topics: [topic("x", "sd", [], "planned", "Caching")] }]));
    expect(onlySections.nodes.map((n) => n.id)).toEqual([sectionHubId("sd", "Caching"), "x"]);
  });

  it("joins consecutive hubs of a domain with path edges, in roadmap order", () => {
    const g = buildGraph(
      lib([
        { id: "be", topics: [topic("a", "be", [], "new", "Internet"), topic("b", "be", [], "planned", "Git"), topic("c", "be", [], "planned", "APIs")] },
        { id: "sd", topics: [topic("x", "sd", [], "planned", "Caching")] },
      ]),
    );
    expect(g.edges.filter((e) => e.kind === "path")).toEqual([
      { source: sectionHubId("be", "Internet"), target: sectionHubId("be", "Git"), kind: "path" },
      { source: sectionHubId("be", "Git"), target: sectionHubId("be", "APIs"), kind: "path" },
    ]);
    // Topics never get path edges.
    expect(linkDegree(g, sectionHubId("be", "Git"))).toBe(0);
  });

  it("keeps the same section name in two domains as two hubs", () => {
    const g = buildGraph(
      lib([
        { id: "be", topics: [topic("a", "be", [], "new", "Caching")] },
        { id: "sd", topics: [topic("b", "sd", [], "new", "Caching")] },
      ]),
    );
    expect(g.nodes.filter((n) => n.kind === "domain").map((n) => n.id)).toEqual([sectionHubId("be", "Caching"), sectionHubId("sd", "Caching")]);
  });

  it("a planned topic is a topic node with status planned", () => {
    const g = buildGraph(lib([{ id: "be", topics: [topic("p", "be", [], "planned", "Internet")] }]));
    expect(g.nodes.find((n) => n.id === "p")).toMatchObject({ kind: "topic", status: "planned", domainId: "be" });
  });

  it("an empty library gives an empty graph and an empty layout", () => {
    const g = buildGraph({ tracks: [] });
    expect(g).toEqual({ nodes: [], edges: [] });
    expect(layoutGraph(g, { width: 800, height: 600 }).size).toBe(0);
  });
});

describe("layoutGraph", () => {
  it("lays out 300 random topics with finite positions in under 2 s", () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const domains = Array.from({ length: 6 }, (_, d) => ({ id: `d${d}`, topics: [] as LibraryTopic[] }));
    for (let i = 0; i < 300; i++) {
      const links = Array.from({ length: Math.floor(rand() * 4) }, () => `t${Math.floor(rand() * 300)}`);
      domains[i % 6]!.topics.push(topic(`t${i}`, `d${i % 6}`, links));
    }
    const g = buildGraph(lib(domains));
    const started = performance.now();
    const pos = layoutGraph(g, { width: 800, height: 600 });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(pos.size).toBe(g.nodes.length);
    expect(pos.size).toBeGreaterThanOrEqual(300);
    for (const { x, y } of pos.values()) {
      expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
    }
  });

  it("lays out a roadmap-sized library (300 topics, mostly planned, ~20 sections) in under 2 s", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const domains = [
      { id: "be", topics: [] as LibraryTopic[] },
      { id: "sd", topics: [] as LibraryTopic[] },
    ];
    for (let i = 0; i < 300; i++) {
      const d = i < 210 ? 0 : 1; // 14 sections in be, 6 in sd
      const planned = i % 7 !== 0; // ~85% planned
      const links = planned ? [] : Array.from({ length: 1 + Math.floor(rand() * 3) }, () => `t${7 * Math.floor(rand() * 43)}`);
      domains[d]!.topics.push(topic(`t${i}`, domains[d]!.id, links, planned ? "planned" : "new", `S${Math.floor(i / 15)}`));
    }
    const g = buildGraph(lib(domains));
    expect(g.nodes.filter((n) => n.kind === "domain")).toHaveLength(20);
    const started = performance.now();
    const pos = layoutGraph(g, { width: 1200, height: 620 });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(pos.size).toBe(320);
    for (const { x, y } of pos.values()) expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
    // Small planned nodes pack tighter, so the whole roadmap stays within a few panel widths (fit zoom ≥ 0.3).
    const xs = [...pos.values()].map((p) => p.x);
    const ys = [...pos.values()].map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1200 / 0.3);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(620 / 0.3);
  });

  it("gives each domain its own region: side by side on a wide panel, stacked on a tall one", () => {
    const domains = ["be", "sd"].map((d) => ({
      id: d,
      topics: Array.from({ length: 30 }, (_, i) => topic(`${d}${i}`, d, [], "planned", `${d}-S${Math.floor(i / 6)}`)),
    }));
    const g = buildGraph(lib(domains));
    const mean = (pos: Map<string, { x: number; y: number }>, d: string, axis: "x" | "y") => {
      const ps = g.nodes.filter((n) => n.domainId === d).map((n) => pos.get(n.id)![axis]);
      return ps.reduce((a, b) => a + b, 0) / ps.length;
    };
    const wide = layoutGraph(g, { width: 1200, height: 600 });
    expect(mean(wide, "be", "x")).toBeLessThan(mean(wide, "sd", "x"));
    const tall = layoutGraph(g, { width: 390, height: 700 });
    expect(mean(tall, "be", "y")).toBeLessThan(mean(tall, "sd", "y"));
  });

  it("stops after maxTicks and does not mutate the graph", () => {
    const g = buildGraph(lib([{ id: "be", topics: [topic("a", "be", ["b"]), topic("b", "be")] }]));
    const before = JSON.stringify(g);
    const pos = layoutGraph(g, { width: 400, height: 300, maxTicks: 1 });
    expect(pos.size).toBe(3);
    expect(JSON.stringify(g)).toBe(before);
  });
});

describe("graph helpers", () => {
  // a–b–c chain of wikilinks, d alone; a, b, d in "be", c in "jp".
  const g = buildGraph(
    lib([
      { id: "be", topics: [topic("a", "be", ["b"]), topic("b", "be", ["c"]), topic("d", "be")] },
      { id: "jp", topics: [topic("c", "jp")] },
    ]),
  );
  const ids = (x: { nodes: { id: string }[] }) => x.nodes.map((n) => n.id).sort();

  it("neighbors returns direct neighbours through link and domain edges", () => {
    expect([...neighbors(g, "b")].sort()).toEqual(["a", "c", "domain:be"]);
    expect([...neighbors(g, "d")]).toEqual(["domain:be"]);
    expect([...neighbors(g, "domain:jp")]).toEqual(["c"]);
    expect(neighbors(g, "nope").size).toBe(0);
  });

  it("linkDegree counts link edges only", () => {
    expect(linkDegree(g, "b")).toBe(2);
    expect(linkDegree(g, "a")).toBe(1);
    expect(linkDegree(g, "d")).toBe(0);
  });

  it("nodeRadius grows with degree and stops at a cap", () => {
    let prev = 0;
    for (let d = 0; d <= 40; d++) {
      const r = nodeRadius(d);
      expect(r).toBeGreaterThanOrEqual(prev);
      expect(r).toBeLessThanOrEqual(TOPIC_R_MAX);
      prev = r;
    }
    expect(nodeRadius(1)).toBeGreaterThan(nodeRadius(0));
    expect(nodeRadius(1000)).toBe(TOPIC_R_MAX);
  });

  it("a planned node gets the small fixed radius whatever its links; written topics size by degree", () => {
    const pg = buildGraph(
      lib([{ id: "be", topics: [topic("p", "be", ["a", "b"], "planned", "Internet"), topic("a", "be"), topic("b", "be")] }]),
    );
    const r = new Map(simNodes(pg).map((n) => [n.id, n]));
    expect(r.get("p")).toMatchObject({ r: PLANNED_R, planned: true });
    expect(PLANNED_R).toBeLessThan(TOPIC_R_MIN);
    expect(r.get("a")).toMatchObject({ r: nodeRadius(1), planned: false });
  });

  it("localSubgraph keeps the node and its depth-1 neighbours only", () => {
    const sub = localSubgraph(g, "a");
    expect(ids(sub)).toEqual(["a", "b", "domain:be"]);
    // b–c and the other domain edges are gone; only edges among kept nodes remain.
    expect(sub.edges.every((e) => ["a", "b", "domain:be"].includes(e.source) && ["a", "b", "domain:be"].includes(e.target))).toBe(true);
    expect(sub.edges).toHaveLength(3); // a–b, a–hub, b–hub
    expect(localSubgraph(g, "nope")).toEqual({ nodes: [], edges: [] });
  });

});

describe("collapsed groups", () => {
  // be: Internet {a, b (planned)} → Git {c}; c links a. jp: no sections {d}.
  const g = buildGraph(
    lib([
      {
        id: "be",
        topics: [
          topic("a", "be", [], "new", "Internet"),
          topic("b", "be", [], "planned", "Internet"),
          topic("c", "be", ["a"], "done", "Git"),
        ],
      },
      { id: "jp", topics: [topic("d", "jp")] },
    ]),
  );
  const net = sectionHubId("be", "Internet");
  const git = sectionHubId("be", "Git");
  const ids = (x: { nodes: { id: string }[] }) => x.nodes.map((n) => n.id).sort();
  const kinds = (x: { edges: { kind: string }[] }) => x.edges.map((e) => e.kind).sort();

  it("hubLessonCount counts every topic of a hub, planned ones included", () => {
    const c = hubLessonCount(g);
    expect(c.get(net)).toBe(2);
    expect(c.get(git)).toBe(1);
    expect(c.get("domain:jp")).toBe(1);
    expect(c.has("a")).toBe(false);
  });

  it("hubSize grows with the square root of the lesson count, clamped", () => {
    expect(hubSize(0)).toBe(HUB_R_MIN);
    expect(hubSize(1)).toBeGreaterThanOrEqual(HUB_R_MIN);
    expect(hubSize(16)).toBeGreaterThan(hubSize(4));
    // √ scale: 4× the lessons is less than 4× the growth.
    expect(hubSize(16) - hubSize(0)).toBeCloseTo(2 * (hubSize(4) - hubSize(0)), 5);
    expect(hubSize(10_000)).toBe(HUB_R_MAX);
    // simNodes uses it for hubs.
    const r = new Map(simNodes(g).map((n) => [n.id, n.r]));
    expect(r.get(net)).toBe(hubSize(2));
  });

  it("by default shows only the hubs and the path between them", () => {
    const v = visibleGraph(g, { pinned: new Set(), showAll: false });
    expect(ids(v)).toEqual([git, net, "domain:jp"].sort());
    expect(kinds(v)).toEqual(["path"]);
  });

  it("a pinned hub shows its lessons, with edges only among visible nodes", () => {
    const v = visibleGraph(g, { pinned: new Set([git]), showAll: false });
    expect(ids(v)).toEqual(["c", git, net, "domain:jp"].sort());
    // c–a is a link to a hidden lesson: dropped.
    expect(kinds(v)).toEqual(["domain", "path"]);
    const both = visibleGraph(g, { pinned: new Set([git, net]), showAll: false });
    expect(ids(both)).toEqual(["a", "b", "c", git, net, "domain:jp"].sort());
    expect(kinds(both)).toEqual(["domain", "domain", "domain", "link", "path"]);
  });

  it("a hovered hub shows its lessons too, on top of the pinned ones", () => {
    const v = visibleGraph(g, { pinned: new Set([git]), hovered: "domain:jp", showAll: false });
    expect(ids(v)).toEqual(["c", "d", git, net, "domain:jp"].sort());
    // Hovering a lesson id (not a hub) expands nothing extra.
    expect(ids(visibleGraph(g, { pinned: new Set(), hovered: "a", showAll: false }))).toEqual([git, net, "domain:jp"].sort());
  });

  it("showAll shows the whole graph", () => {
    const v = visibleGraph(g, { pinned: new Set(), showAll: true });
    expect(ids(v)).toEqual(ids(g));
    expect(v.edges).toHaveLength(g.edges.length);
  });

  it("showTopicLabel: emphasised or expanded-group lessons always; All-lessons ones only from ALL_LABEL_K", () => {
    expect(ALL_LABEL_K).toBeGreaterThan(1);
    const plain = { emphasised: false, expanded: false };
    expect(showTopicLabel(0.5, plain)).toBe(false);
    expect(showTopicLabel(ALL_LABEL_K - 0.01, plain)).toBe(false);
    expect(showTopicLabel(ALL_LABEL_K, plain)).toBe(true);
    expect(showTopicLabel(0.3, { emphasised: true, expanded: false })).toBe(true);
    expect(showTopicLabel(0.3, { emphasised: false, expanded: true })).toBe(true);
  });
});
