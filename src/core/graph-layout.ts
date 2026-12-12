// Library graph: lessons as nodes, wikilinks and domain membership as edges, laid out once with d3-force.
// Only the lazy LibraryGraph chunk imports this module, so d3 never reaches the precached bundle.
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from "d3-force";
import type { SimulationLinkDatum, SimulationNodeDatum } from "d3-force";
import type { LibraryResponse, TopicStatus } from "./types";

export interface GraphNode {
  id: string;
  kind: "topic" | "domain";
  label: string;
  domainId: string;
  status?: TopicStatus;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: "link" | "domain";
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export const domainNodeId = (domainId: string) => `domain:${domainId}`;

/**
 * Domains (with at least one topic) become hub nodes; every topic gets one `domain` edge to its hub and one `link`
 * edge per wikilinked lesson. A–B and B–A are the same edge; self-links and links to unknown ids are dropped.
 */
export function buildGraph(lib: LibraryResponse): Graph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const topics = lib.tracks.flatMap((t) => t.domains).flatMap((d) => d.topics);
  const known = new Set(topics.map((t) => t.id));

  for (const domain of lib.tracks.flatMap((t) => t.domains)) {
    if (domain.topics.length === 0) continue;
    nodes.push({ id: domainNodeId(domain.id), kind: "domain", label: domain.name, domainId: domain.id });
    for (const t of domain.topics) {
      nodes.push({ id: t.id, kind: "topic", label: t.title, domainId: domain.id, status: t.status });
      edges.push({ source: t.id, target: domainNodeId(domain.id), kind: "domain" });
    }
  }

  const seen = new Set<string>();
  for (const t of topics) {
    for (const other of t.links) {
      if (other === t.id || !known.has(other)) continue;
      const key = t.id < other ? `${t.id}\n${other}` : `${other}\n${t.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ source: t.id, target: other, kind: "link" });
    }
  }
  return { nodes, edges };
}

/** Direct neighbours of `id` through any edge (link or domain). */
export function neighbors(g: Graph, id: string): Set<string> {
  const out = new Set<string>();
  for (const e of g.edges) {
    if (e.source === id) out.add(e.target);
    else if (e.target === id) out.add(e.source);
  }
  return out;
}

/** Number of wikilink edges touching `id` (links out + backlinks; A–B both ways counts once). Domain edges don't count. */
export const linkDegree = (g: Graph, id: string) =>
  g.edges.reduce((n, e) => n + (e.kind === "link" && (e.source === id || e.target === id) ? 1 : 0), 0);

/** Topic node radius in screen pixels: grows with √degree (like Obsidian's backlink sizing) up to a cap. */
export const TOPIC_R_MIN = 7;
export const TOPIC_R_MAX = 17;
export const nodeRadius = (degree: number) => Math.min(TOPIC_R_MAX, TOPIC_R_MIN + 3 * Math.sqrt(Math.max(0, degree)));
/** Domain hubs keep their own fixed size. */
export const DOMAIN_R = 15;

/** The graph without domain hubs or their edges; link edges are kept as they are. */
export function withoutDomains(g: Graph): Graph {
  return { nodes: g.nodes.filter((n) => n.kind !== "domain"), edges: g.edges.filter((e) => e.kind !== "domain") };
}

/** `id` plus its depth-1 neighbours, with only the edges among those nodes. Unknown id → empty graph. */
export function localSubgraph(g: Graph, id: string): Graph {
  if (!g.nodes.some((n) => n.id === id)) return { nodes: [], edges: [] };
  const keep = neighbors(g, id).add(id);
  return {
    nodes: g.nodes.filter((n) => keep.has(n.id)),
    edges: g.edges.filter((e) => keep.has(e.source) && keep.has(e.target)),
  };
}

export type SimNode = SimulationNodeDatum & { id: string; kind: GraphNode["kind"]; r: number };
export type SimLink = SimulationLinkDatum<SimNode> & { kind: GraphEdge["kind"] };

/**
 * The graph's physics, shared by the static layout and the live (animated) view. The simulation is returned
 * stopped; nodes without x/y are placed by d3. The pull towards the centre follows the panel's shape: a tall phone
 * panel squeezes the layout sideways and lets it grow downwards, so it fits at a readable zoom.
 */
export function makeSimulation(g: Graph, nodes: SimNode[], { width, height }: { width: number; height: number }) {
  const links: SimLink[] = g.edges.map((e) => ({ source: e.source, target: e.target, kind: e.kind }));
  const cx = width / 2;
  const cy = height / 2;
  return forceSimulation(nodes)
    .stop()
    .force(
      "link",
      forceLink<SimNode, SimLink>(links)
        .id((n) => n.id)
        .distance((l) => (l.kind === "domain" ? 80 : 95))
        .strength((l) => (l.kind === "domain" ? 0.5 : 0.3)),
    )
    .force("charge", forceManyBody<SimNode>().strength((n) => (n.kind === "domain" ? -600 : -280)))
    .force("collide", forceCollide<SimNode>((n) => (n.kind === "domain" ? 40 : n.r + 16)))
    .force("x", forceX(cx).strength(0.05 * Math.min(2.5, Math.max(0.6, height / width))))
    .force("y", forceY(cy).strength(0.05 * Math.min(2.5, Math.max(0.6, width / height))))
    .force("center", forceCenter(cx, cy));
}

/** Simulation nodes for `g`, sized by link degree. */
export const simNodes = (g: Graph): SimNode[] =>
  g.nodes.map((n) => ({ id: n.id, kind: n.kind, r: n.kind === "domain" ? DOMAIN_R : nodeRadius(linkDegree(g, n.id)) }));

/**
 * Runs the force simulation synchronously for at most `maxTicks` ticks (no timer, no animation) and returns each
 * node's position in a `width` × `height` space centred on (width/2, height/2). The input graph is not mutated.
 */
export function layoutGraph(
  g: Graph,
  { width, height, maxTicks = 300 }: { width: number; height: number; maxTicks?: number },
): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  if (g.nodes.length === 0) return out;

  const nodes = simNodes(g);
  const sim = makeSimulation(g, nodes, { width, height });
  const ticks = Math.min(maxTicks, Math.ceil(Math.log(sim.alphaMin()) / Math.log(1 - sim.alphaDecay())));
  for (let i = 0; i < ticks; i++) sim.tick();

  for (const n of nodes) out.set(n.id, { x: n.x ?? width / 2, y: n.y ?? height / 2 });
  return out;
}
