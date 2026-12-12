import { describe, expect, it } from "vitest";
import { buildGraph, layoutGraph } from "../../src/core/graph-layout";
import type { LibraryResponse, LibraryTopic, TopicStatus } from "../../src/core/types";

const topic = (id: string, domainId: string, links: string[] = [], status: TopicStatus = "new"): LibraryTopic => ({
  id,
  title: `Title ${id}`,
  domainId,
  order: 1,
  status,
  links,
});

const lib = (domains: { id: string; topics: LibraryTopic[] }[]): LibraryResponse => ({
  tracks: [{ id: "t", name: "Track", domains: domains.map((d) => ({ id: d.id, name: `Domain ${d.id}`, trackId: "t", topics: d.topics })) }],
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

  it("stops after maxTicks and does not mutate the graph", () => {
    const g = buildGraph(lib([{ id: "be", topics: [topic("a", "be", ["b"]), topic("b", "be")] }]));
    const before = JSON.stringify(g);
    const pos = layoutGraph(g, { width: 400, height: 300, maxTicks: 1 });
    expect(pos.size).toBe(3);
    expect(JSON.stringify(g)).toBe(before);
  });
});
