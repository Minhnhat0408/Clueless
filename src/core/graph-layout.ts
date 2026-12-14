// Library graph: lessons as nodes, wikilinks and roadmap-section (or domain) membership as edges, laid out with d3-force.
// Only the lazy LibraryGraph chunk imports this module, so d3 never reaches the precached bundle.
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from "d3-force";
import type { SimulationLinkDatum, SimulationNodeDatum } from "d3-force";
import type { LibraryResponse, TopicStatus } from "./types";

export interface GraphNode {
  id: string;
  /** "domain" = a group hub: a roadmap section of one domain, or the domain itself for topics without a section. */
  kind: "topic" | "domain";
  label: string;
  domainId: string;
  status?: TopicStatus;
  /** Topics only: the hub this topic hangs off. */
  hubId?: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  /** link = wikilink; domain = topic → its hub; path = hub → next hub of the same domain (the roadmap's spine). */
  kind: "link" | "domain" | "path";
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export const domainNodeId = (domainId: string) => `domain:${domainId}`;
/** A section hub belongs to one domain: the same section name in two domains gives two hubs (two colours). */
export const sectionHubId = (domainId: string, section: string) => `section:${domainId}:${section}`;

/**
 * Topics gather around group hubs: one per roadmap section of a domain, or the domain hub for topics without a
 * section. Hubs come in first-appearance (roadmap) order, each joined to the next by a `path` edge; a domain with
 * no topics has none. Every topic gets one `domain` edge to its hub and one `link` edge per wikilinked lesson. A–B and B–A are the same edge; self-links
 * and links to unknown ids are dropped.
 */
export function buildGraph(lib: LibraryResponse): Graph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const topics = lib.tracks.flatMap((t) => t.domains).flatMap((d) => d.topics);
  const known = new Set(topics.map((t) => t.id));

  for (const domain of lib.tracks.flatMap((t) => t.domains)) {
    const hubs = new Map<string, GraphNode>();
    const topicNodes: GraphNode[] = [];
    for (const t of domain.topics) {
      const hubId = t.section ? sectionHubId(domain.id, t.section) : domainNodeId(domain.id);
      if (!hubs.has(hubId)) hubs.set(hubId, { id: hubId, kind: "domain", label: t.section ?? domain.name, domainId: domain.id });
      topicNodes.push({ id: t.id, kind: "topic", label: t.title, domainId: domain.id, status: t.status, hubId });
      edges.push({ source: t.id, target: hubId, kind: "domain" });
    }
    const hubIds = [...hubs.keys()];
    for (let i = 1; i < hubIds.length; i++) edges.push({ source: hubIds[i - 1]!, target: hubIds[i]!, kind: "path" });
    nodes.push(...hubs.values(), ...topicNodes);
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

/** Direct neighbours of `id` through any edge (link, domain or path). */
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
/** A planned (not yet written) topic is a small dot, whatever links to it. */
export const PLANNED_R = 4;

/** Lessons per hub (topic nodes by hubId, planned ones included). */
export function hubLessonCount(g: Graph): Map<string, number> {
  const out = new Map<string, number>();
  for (const n of g.nodes) if (n.kind === "topic" && n.hubId) out.set(n.hubId, (out.get(n.hubId) ?? 0) + 1);
  return out;
}

/** Hub radius in screen pixels: grows with √(lesson count), so a big section reads bigger without dwarfing the rest. */
export const HUB_R_MIN = 9;
export const HUB_R_MAX = 26;
export const hubSize = (count: number) => Math.min(HUB_R_MAX, HUB_R_MIN + 2.4 * Math.sqrt(Math.max(0, count)));

/**
 * What the collapsed graph draws: every hub (and the path between them), plus the lessons of expanded hubs (pinned,
 * or the one under the pointer), or every lesson with `showAll`. Edges are kept only between drawn nodes. Positions
 * are not touched: the layout runs on the whole graph, this only hides.
 */
export function visibleGraph(g: Graph, { pinned, hovered, showAll }: { pinned: ReadonlySet<string>; hovered?: string | null; showAll: boolean }): Graph {
  const nodes = showAll
    ? g.nodes
    : g.nodes.filter((n) => n.kind === "domain" || (n.hubId !== undefined && (pinned.has(n.hubId) || n.hubId === hovered)));
  const keep = new Set(nodes.map((n) => n.id));
  return { nodes, edges: g.edges.filter((e) => keep.has(e.source) && keep.has(e.target)) };
}

/**
 * With "All lessons" on, ~340 lesson titles would bury the graph: they appear only from this zoom up. Picked so a
 * section's lessons (~80 graph units apart) have about a title's width between them at the default 20-char cut.
 */
export const ALL_LABEL_K = 1.6;

/**
 * Whether a lesson's title is drawn at zoom `k`: always when it is emphasised (selected, hovered or lit by a
 * highlight, a search match) or its hub is expanded; otherwise (shown only by "All lessons") from ALL_LABEL_K up.
 */
export const showTopicLabel = (k: number, { emphasised, expanded }: { emphasised: boolean; expanded: boolean }) =>
  emphasised || expanded || k >= ALL_LABEL_K;

/** `id` plus its depth-1 neighbours, with only the edges among those nodes. Unknown id → empty graph. */
export function localSubgraph(g: Graph, id: string): Graph {
  if (!g.nodes.some((n) => n.id === id)) return { nodes: [], edges: [] };
  const keep = neighbors(g, id).add(id);
  return {
    nodes: g.nodes.filter((n) => keep.has(n.id)),
    edges: g.edges.filter((e) => keep.has(e.source) && keep.has(e.target)),
  };
}

/**
 * Roadmap physics (retuned on the full library: ~280 lessons, 5 domains, 62 hubs): hubs push each other apart and
 * sit PATH_LEN apart along their domain's path; planned dots barely push and hug their hub, so each section reads as
 * one cluster. The graph opens on the hubs alone, so hubs get wide room (HUB_COLLIDE) and written lessons push
 * gently (TOPIC_CHARGE), keeping sections compact: no two hubs overlap at the overview fit (≥ ~50 px apart on a
 * 672 px panel at zoom ~0.25, ~35 px on a phone at ~0.17) and about half the hub titles fit there; the rest
 * appear as you zoom.
 */
const PATH_LEN = 130;
const HUB_CHARGE = -400;
const P_DIST = 18;
const P_CHARGE = -8;
/** Share of the panel's long axis between the first and the last domain anchor. */
const DOMAIN_SPREAD = 0.7;
/** Hubs keep this much room (graph units) so their titles have space in the hubs-only overview. */
const HUB_COLLIDE = 100;
/** A written lesson's push on its neighbours. */
const TOPIC_CHARGE = -150;

export type SimNode = SimulationNodeDatum & { id: string; kind: GraphNode["kind"]; r: number; planned: boolean; domainId: string };
export type SimLink = SimulationLinkDatum<SimNode> & { kind: GraphEdge["kind"] };

/**
 * The graph's physics, shared by the static layout and the live (animated) view. The simulation is returned
 * stopped; nodes without x/y are placed by d3. The pull towards the centre follows the panel's shape: a tall phone
 * panel squeezes the layout sideways and lets it grow downwards, so it fits at a readable zoom. With several
 * domains, each is pulled towards its own anchor along the panel's long axis, so two roadmaps don't tangle.
 */
export function makeSimulation(g: Graph, nodes: SimNode[], { width, height }: { width: number; height: number }) {
  const links: SimLink[] = g.edges.map((e) => ({ source: e.source, target: e.target, kind: e.kind }));
  const cx = width / 2;
  const cy = height / 2;
  const order = [...new Set(nodes.map((n) => n.domainId))];
  const wide = width >= height;
  const span = (wide ? width : height) * DOMAIN_SPREAD;
  /** Anchor offset from the centre along the long axis: domains in library order, evenly spaced. */
  const offset = (n: SimNode) => (order.length < 2 ? 0 : span * (order.indexOf(n.domainId) / (order.length - 1) - 0.5));
  return forceSimulation(nodes)
    .stop()
    .force(
      "link",
      forceLink<SimNode, SimLink>(links)
        .id((n) => n.id)
        // A planned dot sits close to its hub, so a section reads as one cluster; path edges space the hubs out
        // along the roadmap.
        .distance((l) => (l.kind === "link" ? 95 : l.kind === "path" ? PATH_LEN : (l.source as SimNode).planned ? P_DIST : 80))
        .strength((l) => (l.kind === "domain" ? 0.5 : l.kind === "path" ? 0.4 : 0.3)),
    )
    // Planned dots push less and pack tighter: a roadmap of ~300 entries still fits the panel at a usable zoom.
    .force("charge", forceManyBody<SimNode>().strength((n) => (n.kind === "domain" ? HUB_CHARGE : n.planned ? P_CHARGE : TOPIC_CHARGE)))
    .force("collide", forceCollide<SimNode>((n) => (n.kind === "domain" ? HUB_COLLIDE : n.planned ? n.r + 6 : n.r + 16)))
    .force("x", forceX<SimNode>((n) => cx + (wide ? offset(n) : 0)).strength(0.05 * Math.min(2.5, Math.max(0.6, height / width))))
    .force("y", forceY<SimNode>((n) => cy + (wide ? 0 : offset(n))).strength(0.05 * Math.min(2.5, Math.max(0.6, width / height))))
    .force("center", forceCenter(cx, cy));
}

/** Simulation nodes for `g`: hubs sized by lesson count, planned topics small, written topics sized by link degree. */
export const simNodes = (g: Graph): SimNode[] => {
  const counts = hubLessonCount(g);
  return g.nodes.map((n) => {
    const planned = n.status === "planned";
    const r = n.kind === "domain" ? hubSize(counts.get(n.id) ?? 0) : planned ? PLANNED_R : nodeRadius(linkDegree(g, n.id));
    return { id: n.id, kind: n.kind, r, planned, domainId: n.domainId };
  });
};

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
