// Lazy chunk (loaded only from Library.tsx via import()): d3 stays out of the precached bundle.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Link, useNavigate } from "react-router";
import { select } from "d3-selection";
import "d3-transition";
import { drag as d3drag } from "d3-drag";
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior } from "d3-zoom";
import type { Simulation } from "d3-force";
import type { LibraryResponse, TopicStatus } from "../../core/types";
import { StatusChip } from "../components/StatusChip";
import {
  ALL_LABEL_K,
  buildGraph,
  hubLessonCount,
  HUB_R_MIN,
  layoutGraph,
  PLANNED_R,
  localSubgraph,
  makeSimulation,
  neighbors,
  showTopicLabel,
  simNodes,
  visibleGraph,
  type GraphEdge,
  type GraphNode,
  type SimNode,
  type SimLink,
} from "../../core/graph-layout";

/**
 * Domain colours, rotated in domain order. Tokens only, so both tones follow data-tone. --accent is left out (it is
 * the "in progress" ring) and so is --danger (it reads as an error). --graph-clay is a graph-only warm hue, so the
 * third domain does not read as another teal next to --info.
 */
const DOMAIN_COLOURS = [
  "--lily",
  "--info",
  "--graph-clay",
  "--warn",
  "--mastery-2",
  "--graph-iris",
];
const STATUS_LABEL: Record<TopicStatus, string> = {
  done: "done",
  started: "in progress",
  new: "not started",
  planned: "coming soon",
};

/** Tap target radius (≥ 44 px across). Node sizes are in screen pixels: nodes, like titles, keep their size at any zoom. */
const HIT_R = 22;
/** Planned dots crowd their section: a smaller target, drawn under the written lessons so those win a tap. */
const PLANNED_HIT_R = 12;
/** A planned dot (and its title) at this opacity: present on the roadmap, clearly not written yet. */
const PLANNED_OPACITY = 0.35;
/** Leaving a hub (mouse) keeps its lessons out this long, so the pointer can cross the gap to one of them. */
const PEEK_LINGER_MS = 220;
/** Furthest zoom out (also the fit-to-view floor): every hub of the full library fits a phone at about 0.17. */
const MIN_K = 0.12;
/** Fit-to-view never zooms in further than this, so a small library fills the panel without huge gaps. */
const MAX_FIT_K = 2.5;
/** A hub title's second line (lesson count, 11 px): its height in screen px. */
const SUB_LINE = 13;
/** A pinned hub zooms in to fit its lessons, never closer than this (a one-lesson section would otherwise fill the panel). */
const PIN_MAX_K = 1.8;
/** Every topic shows its title cut to this many characters; the highlighted one is shown in full. */
const SHORT_LABEL = 20;
const short = (s: string) =>
  s.length > SHORT_LABEL ? `${s.slice(0, SHORT_LABEL - 1).trimEnd()}…` : s;
/** Fit-to-view margins: wider across (a hub title is ~120 px, centred on its node); room for the buttons on top. */
const PAD_X = 64;
const PAD_TOP = 84;
const PAD_BOTTOM = 48;
/** Extra bottom margin while the preview card covers the bottom of the panel. */
const PAD_CARD = 120;
/** Keeps the full highlighted title this far inside the panel edges. */
const EDGE = 8;
/** Live physics: cools from WARM_ALPHA to alphaMin in ~1.5 s at 60 fps. */
const WARM_ALPHA = 0.6;
const ALPHA_DECAY = 0.065;
/**
 * A roadmap-sized graph (hundreds of nodes) draws a frame in ~30 ms, not 16: it blooms from closer in and cools
 * about twice as fast, so it still settles within ~1.5 s instead of ~3 s.
 */
const BIG_GRAPH = 150;
const BIG_PULL = 0.8;
const BIG_ALPHA_DECAY = 0.13;
/** Nodes of a domain the user turned off: present and clickable, visibly not studied. */
const OFF_OPACITY = 0.4;
/** Dimmed (not highlighted) nodes and edges. */
const DIM = 0.15;
/** A press that moves less than this (screen px) is a click, not a drag. */
const CLICK_PX = 4;

/** Undoes the zoom scale (--gk, set by the zoom handler) so a node group is drawn in screen pixels. */
const unscale = { transform: "scale(calc(1 / var(--gk, 1)))" } as const;
const PRESSED =
  "aria-pressed:bg-surface aria-pressed:shadow-[inset_0_0_0_1.5px_var(--accent)]";
const fade = "motion-safe:transition-opacity motion-safe:duration-150";

/**
 * Titles sit straight on the sky. The halo is the page background of the current tone (light on a day sky,
 * dark at night), so ink text stays readable on either without a box behind it. Crowded titles are hidden by
 * declutter() rather than faded.
 */
const labelStyle = (px: number, weight: number) =>
  ({
    fill: "var(--ink)",
    stroke: "var(--bg)",
    strokeOpacity: 0.85,
    strokeWidth: 4,
    strokeLinejoin: "round",
    paintOrder: "stroke",
    fontSize: px,
    fontWeight: weight,
  }) as const;

/** Title offset (y, screen px) below or above a node of radius r. */
const labelY = (r: number, below: boolean) => (below ? r + 16 : -(r + 7));
const edgeKey = (e: GraphEdge) => `${e.kind}:${e.source}:${e.target}`;

export default function LibraryGraph({ lib }: { lib: LibraryResponse }) {
  const navigate = useNavigate();
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const viewRef = useRef<SVGGElement>(null);
  const activeLabelRef = useRef<SVGGElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  /** Hubs whose lessons stay out (click / tap / Enter toggles); several may be pinned at once. */
  const [pinned, setPinned] = useState<ReadonlySet<string>>(() => new Set());
  /** The hub under the mouse (or under one of its lessons): its lessons show while the pointer stays. */
  const [peek, setPeek] = useState<string | null>(null);
  const peekTimer = useRef<number | undefined>(undefined);
  const [showAll, setShowAll] = useState(false);
  /** Zoomed in far enough for "All lessons" titles; flips only when crossing ALL_LABEL_K, not on every zoom event. */
  const [near, setNear] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const reduced = useMemo(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );
  const graph = useMemo(() => buildGraph(lib), [lib]);
  /** What the simulation runs on: every node (hidden ones too, so expanding a hub moves nothing). */
  const base = useMemo(
    () => (local ? localSubgraph(graph, local) : graph),
    [graph, local],
  );
  /** What is drawn: hubs, plus the lessons of expanded hubs (all of them with "All lessons" or around a lesson). */
  const view = useMemo(
    () => visibleGraph(base, { pinned, hovered: peek, showAll: showAll || local !== null }),
    [base, pinned, peek, showAll, local],
  );
  const lessonCount = useMemo(() => hubLessonCount(graph), [graph]);
  const maxCount = Math.max(1, ...lessonCount.values());
  /** Radii come from the whole graph, so a node keeps its size in the filtered views. */
  const radius = useMemo(
    () => new Map(simNodes(graph).map((n) => [n.id, n.r])),
    [graph],
  );
  const rOf = (id: string) => radius.get(id) ?? HUB_R_MIN;
  const domainName = useMemo(
    () =>
      new Map(lib.tracks.flatMap((t) => t.domains).map((d) => [d.id, d.name])),
    [lib],
  );
  const offDomains = useMemo(
    () => new Set(lib.tracks.flatMap((t) => t.domains).filter((d) => !d.enabled).map((d) => d.id)),
    [lib],
  );
  /** One colour per domain (every section hub of a domain shares it), in library order. */
  const domainColours = useMemo(
    () =>
      lib.tracks
        .flatMap((t) => t.domains)
        .filter((d) => d.topics.length > 0)
        .map((d, i) => ({
          id: d.id,
          name: d.name,
          colour: `var(${DOMAIN_COLOURS[i % DOMAIN_COLOURS.length]})`,
        })),
    [lib],
  );
  const colourOf = useMemo(() => {
    const m = new Map(domainColours.map((d) => [d.id, d.colour]));
    return (n: GraphNode) => m.get(n.domainId) ?? "var(--muted)";
  }, [domainColours]);

  // Imperative state: the simulation moves nodes by writing SVG attributes, never through React.
  const simRef = useRef<Simulation<SimNode, SimLink> | null>(null);
  const nodesById = useRef(new Map<string, SimNode>());
  const nodeEls = useRef(new Map<string, SVGGElement>());
  const edgeEls = useRef(new Map<string, SVGLineElement>());
  const labelEls = useRef(new Map<string, SVGTextElement>());
  const hubLabelEls = useRef(new Map<string, SVGTextElement>());
  /** Hub titles live in their own layer above every dot (so no lesson covers them); positioned by ticked(). */
  const hubLabelGs = useRef(new Map<string, SVGGElement>());
  /** Measured title sizes, re-measured when an element's text changes (a hub shows its full name when highlighted). */
  const labelWidth = useRef(
    new WeakMap<SVGTextElement, { text: string; w: number; w2: number }>(),
  );
  const viewGraphRef = useRef(view);
  viewGraphRef.current = view;
  const activeRef = useRef<string | null>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  /** Current zoom transform (screen = t.x + t.k · graph). */
  const tRef = useRef({ x: 0, y: 0, k: 1 });
  const selectedRef = useRef<string | null>(null);
  const pendingFit = useRef(false);
  const suppressClickUntil = useRef(0);
  const lastPointer = useRef<string>("mouse");

  /**
   * Hides titles that would overlap a title already shown, in priority order (data-prio: highlighted, hub, lesson,
   * planned), so a roadmap of ~40 hubs stays readable at overview zoom and fills in as you zoom. Screen-space boxes.
   * A written lesson's title (data-free) tries four places before it is hidden: away from its hub, towards it,
   * right, left. Hub and planned titles keep their one place.
   */
  const declutter = useCallback(() => {
    const byId = nodesById.current;
    const { x: tx, y: ty, k } = tRef.current;
    type Box = { x0: number; x1: number; y0: number; y1: number };
    type Place = Box & {
      x: number;
      y: number;
      anchor: "middle" | "start" | "end";
      /** A hub title's second line (its lesson count), centred under the first. */
      more?: Box;
    };
    const items: { el: SVGTextElement; prio: number; places: Place[] }[] = [];
    const add = (id: string, el: SVGTextElement) => {
      const n = byId.get(id);
      if (!n) return;
      const text = el.textContent ?? "";
      const size = parseFloat(el.style.fontSize) || 12;
      let m = labelWidth.current.get(el);
      if (m?.text !== text) {
        // A hub title is two lines (name, then its lesson count), each measured and boxed on its own: the short
        // count line must not block a neighbour's title the way one wide block would.
        const [name, sub] = el.querySelectorAll("tspan");
        m = sub
          ? { text, w: name!.getComputedTextLength(), w2: sub.getComputedTextLength() }
          : { text, w: el.getComputedTextLength(), w2: 0 };
        labelWidth.current.set(el, m);
      }
      const { w, w2 } = m;
      const cx = tx + k * (n.x ?? 0);
      const cy = ty + k * (n.y ?? 0);
      const place = (x: number, y: number, anchor: Place["anchor"]): Place => {
        const left =
          anchor === "middle"
            ? cx + x - w / 2
            : anchor === "start"
              ? cx + x
              : cx + x - w;
        return {
          x,
          y,
          anchor,
          x0: left - 2,
          x1: left + w + 2,
          y0: cy + y - size,
          y1: cy + y + 3,
          more:
            w2 > 0
              ? {
                  x0: cx + x - w2 / 2 - 2,
                  x1: cx + x + w2 / 2 + 2,
                  y0: cy + y + 3,
                  y1: cy + y + 3 + SUB_LINE,
                }
              : undefined,
        };
      };
      let places: Place[];
      if (el.dataset.free) {
        const hub = byId.get(el.dataset.hub ?? "");
        const below = !hub || (n.y ?? 0) > (hub.y ?? 0);
        const side = n.r + 6;
        places = [
          place(0, labelY(n.r, below), "middle"),
          place(0, labelY(n.r, !below), "middle"),
          place(side, 4, "start"),
          place(-side, 4, "end"),
        ];
      } else {
        places = [place(0, Number(el.getAttribute("y") ?? 0), "middle")];
      }
      items.push({ el, prio: Number(el.dataset.prio ?? 3), places });
    };
    for (const [id, el] of hubLabelEls.current) add(id, el);
    for (const [id, el] of labelEls.current) add(id, el);
    items.sort((a, b) => a.prio - b.prio);
    const hit = (a: Box, list: Box[]) =>
      list.some(
        (o) => a.x0 < o.x1 && o.x0 < a.x1 && a.y0 < o.y1 && o.y0 < a.y1,
      );
    // Drawn hub and lesson dots are obstacles (planned dots are too small to matter).
    const dots: Box[] = [];
    for (const id of nodeEls.current.keys()) {
      const n = byId.get(id);
      if (!n || n.planned) continue;
      const sx = tx + k * (n.x ?? 0);
      const sy = ty + k * (n.y ?? 0);
      dots.push({ x0: sx - n.r, x1: sx + n.r, y0: sy - n.r, y1: sy + n.r });
    }
    // The highlighted node's full title (top layer) is always shown, so it comes first.
    const kept: Box[] = [];
    const top = activeLabelRef.current?.querySelector("text");
    if (top) {
      const r = top.getBoundingClientRect();
      const o = svgRef.current?.getBoundingClientRect();
      if (o)
        kept.push({
          x0: r.left - o.left,
          x1: r.right - o.left,
          y0: r.top - o.top,
          y1: r.bottom - o.top,
        });
    }
    const set = (el: SVGTextElement, name: string, v: string) => {
      if (el.getAttribute(name) !== v) el.setAttribute(name, v);
    };
    for (const it of items) {
      // Highlighted, hub and lesson titles may cross a dot (the halo keeps them readable), never another title;
      // planned titles also keep clear of dots.
      const ok = it.places.find(
        (p) =>
          !hit(p, kept) &&
          !(p.more && hit(p.more, kept)) &&
          !(it.prio > 2 && hit(p, dots)),
      );
      set(it.el, "visibility", ok ? "visible" : "hidden");
      if (!ok) continue;
      kept.push(ok);
      if (ok.more) kept.push(ok.more);
      if (it.el.dataset.free) {
        set(it.el, "x", String(ok.x));
        set(it.el, "y", String(ok.y));
        set(it.el, "text-anchor", ok.anchor);
      }
    }
  }, []);

  // Titles measured before the web font loaded are too narrow or too wide: measure again once it has.
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => {
      if (!live) return;
      labelWidth.current = new WeakMap();
      declutter();
    });
    return () => {
      live = false;
    };
  }, [declutter]);

  /** Writes every node / edge / title position from the simulation nodes into the DOM. */
  const ticked = useCallback(() => {
    const byId = nodesById.current;
    for (const [id, el] of nodeEls.current) {
      const n = byId.get(id);
      if (!n) continue;
      el.setAttribute("transform", `translate(${n.x ?? 0},${n.y ?? 0})`);
      // Titles sit on the side away from the group hub, whose own name is drawn below it.
      const label = labelEls.current.get(id);
      // A written lesson's title is placed by declutter().
      if (label && !label.dataset.free) {
        const hub = byId.get(el.dataset.hub ?? "");
        const y = String(labelY(n.r, !hub || (n.y ?? 0) > (hub.y ?? 0)));
        if (label.getAttribute("y") !== y) label.setAttribute("y", y);
      }
    }
    for (const [id, el] of hubLabelGs.current) {
      const n = byId.get(id);
      if (n) el.setAttribute("transform", `translate(${n.x ?? 0},${n.y ?? 0})`);
    }
    for (const e of viewGraphRef.current.edges) {
      const el = edgeEls.current.get(edgeKey(e));
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      if (!el || !a || !b) continue;
      el.setAttribute("x1", String(a.x));
      el.setAttribute("y1", String(a.y));
      el.setAttribute("x2", String(b.x));
      el.setAttribute("y2", String(b.y));
    }
    const top = activeLabelRef.current;
    const act = activeRef.current ? byId.get(activeRef.current) : undefined;
    if (top && act) {
      top.setAttribute("transform", `translate(${act.x},${act.y})`);
      const hub = byId.get(top.dataset.hub ?? "");
      const text = top.querySelector("text");
      if (text) {
        text.setAttribute(
          "y",
          String(labelY(act.r, !hub || (act.y ?? 0) > (hub.y ?? 0))),
        );
        // A long title is shifted sideways so it stays inside the panel instead of running off its edge.
        const w = svgRef.current?.clientWidth ?? 0;
        const half = text.getBBox().width / 2;
        const sx = tRef.current.x + tRef.current.k * (act.x ?? 0);
        let dx = 0;
        if (sx - half < EDGE) dx = EDGE - (sx - half);
        else if (sx + half > w - EDGE) dx = w - EDGE - (sx + half);
        if (2 * half > w - 2 * EDGE) dx = w / 2 - sx;
        text.setAttribute("x", String(dx));
      }
    }
    declutter();
  }, [declutter]);

  /**
   * Zooms so the given nodes fit the panel (default: every drawn node). `pin` (a hub just pinned, ids = it and its
   * lessons): never zooms out and never past PIN_MAX_K, but always pans so those lessons are centred.
   */
  const fit = useCallback(
    (animate: boolean, ids?: string[], pin = false) => {
      const svg = svgRef.current;
      const z = zoomRef.current;
      // Fit to what is drawn (just the hubs, collapsed): planned dots may spill past the edge, so a big roadmap
      // opens at a zoom where titles have room. A graph of planned topics only fits them all. Given ids (one
      // hub's lessons) all fit, planned ones too.
      const all = (ids ?? viewGraphRef.current.nodes.map((g) => g.id)).flatMap((id) => {
        const n = nodesById.current.get(id);
        return n ? [n] : [];
      });
      const core = ids ? all : all.filter((n) => !n.planned);
      const nodes = core.length > 0 ? core : all;
      if (!svg || !z || !size || nodes.length === 0) return;
      // The panel can change size after mount (full screen, window resize): fit to what it is now.
      const box = wrapRef.current?.getBoundingClientRect();
      const W = box && box.width > 0 ? box.width : size.w;
      const H = box && box.height > 0 ? box.height : size.h;
      const xs = nodes.map((p) => p.x ?? 0);
      const ys = nodes.map((p) => p.y ?? 0);
      const [x0, x1, y0, y1] = [
        Math.min(...xs),
        Math.max(...xs),
        Math.min(...ys),
        Math.max(...ys),
      ];
      const bottom = selectedRef.current ? PAD_CARD : PAD_BOTTOM;
      const fitK = Math.min(
        MAX_FIT_K,
        (W - 2 * PAD_X) / Math.max(x1 - x0, 1),
        (H - PAD_TOP - bottom) / Math.max(y1 - y0, 1),
      );
      const k = pin
        ? Math.max(tRef.current.k, Math.min(PIN_MAX_K, fitK))
        : fitK;
      const t = zoomIdentity
        .translate(W / 2, PAD_TOP + (H - PAD_TOP - bottom) / 2)
        .scale(Math.max(k, MIN_K))
        .translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
      const sel = select(svg);
      if (animate && !reduced)
        sel.transition().duration(450).call(z.transform, t);
      else sel.call(z.transform, t);
    },
    [size, reduced],
  );

  // Full screen (desktop browsers; iPhone Safari has no element full screen, so the button is hidden there).
  const canFullscreen =
    typeof document !== "undefined" && document.fullscreenEnabled === true;
  const [fullscreen, setFullscreen] = useState(false);
  // The whole page goes full screen, not the panel alone: only so does the live sky (Layout's Ambient) stay behind it.
  // [data-graph-full] in index.css then spreads the panel over the page and hides the rest.
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    const onChange = () => {
      const on = document.fullscreenElement === root;
      root.toggleAttribute("data-graph-full", on);
      setFullscreen(on);
      requestAnimationFrame(() => fit(true));
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [fit]);
  // Leaving the graph (a lesson opened, Back) leaves full screen too.
  useEffect(
    () => () => {
      const root = document.documentElement;
      if (!root.hasAttribute("data-graph-full")) return;
      root.removeAttribute("data-graph-full");
      if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => undefined);
    },
    [],
  );

  // Measured once at mount: the starting layout is computed in pixel space for this panel.
  useLayoutEffect(() => {
    const r = wrapRef.current!.getBoundingClientRect();
    setSize({ w: Math.max(r.width, 200), h: Math.max(r.height, 200) });
  }, []);
  const layout = useMemo(
    () => (size ? layoutGraph(graph, { width: size.w, height: size.h }) : null),
    [graph, size],
  );

  // Pan (drag the background / one finger) and zoom (wheel / pinch).
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg || !layout) return;
    const behaviour = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([MIN_K, 4])
      // A click that moved a pixel or two is still a click (d3 swallows clicks after any movement by default).
      .clickDistance(CLICK_PX)
      .duration(reduced ? 0 : 250)
      .on(
        "zoom",
        (e: {
          transform: { k: number; toString(): string };
          sourceEvent: unknown;
        }) => {
          const v = viewRef.current;
          if (!v) return;
          // The user moved the camera: don't re-centre under them when the simulation cools.
          if (e.sourceEvent) pendingFit.current = false;
          tRef.current = e.transform as unknown as {
            x: number;
            y: number;
            k: number;
          };
          v.setAttribute("transform", e.transform.toString());
          v.style.setProperty("--gk", String(e.transform.k));
          setNear(e.transform.k >= ALL_LABEL_K);
          // Keeps the highlighted title inside the panel as the camera moves.
          if (activeRef.current) ticked();
          else declutter();
        },
      );
    zoomRef.current = behaviour;
    const sel = select(svg);
    sel.call(behaviour);
    return () => {
      sel.on(".zoom", null);
    };
  }, [layout, reduced, ticked, declutter]);

  // The simulation runs on every node, drawn or not; rebuilt when "Around this lesson" changes the graph, keeping
  // every node where it was.
  useLayoutEffect(() => {
    if (!layout || !size) return;
    const first = nodesById.current.size === 0;
    const big = base.nodes.length > BIG_GRAPH;
    const prev = nodesById.current;
    const cx = size.w / 2;
    const cy = size.h / 2;
    const nodes = simNodes(base).map((n) => {
      n.r = radius.get(n.id) ?? n.r;
      const old = prev.get(n.id);
      const p = old ?? layout.get(n.id) ?? { x: cx, y: cy };
      // First open: start from the finished layout pulled halfway in, so the graph visibly blooms out into place.
      const pull = first && !reduced ? (big ? BIG_PULL : 0.5) : 1;
      return Object.assign(n, {
        x: cx + ((p.x ?? cx) - cx) * pull,
        y: cy + ((p.y ?? cy) - cy) * pull,
        vx: old?.vx,
        vy: old?.vy,
      });
    });
    nodesById.current = new Map(nodes.map((n) => [n.id, n]));
    const sim = makeSimulation(base, nodes, {
      width: size.w,
      height: size.h,
    }).alphaDecay(big ? BIG_ALPHA_DECAY : ALPHA_DECAY);
    simRef.current = sim;
    sim.on("tick", ticked).on("end", () => {
      if (pendingFit.current) {
        pendingFit.current = false;
        fit(true);
      }
    });
    if (first) {
      // Fit to where the graph will settle (the precomputed layout), so the view does not chase the animation.
      const settled = nodesById.current;
      nodesById.current = new Map(
        nodes.map((n) => [n.id, { ...n, ...layout.get(n.id) }]),
      );
      fit(false);
      nodesById.current = settled;
      // The live run settles near, not exactly on, that layout: re-centre gently once it has cooled.
      if (!reduced) pendingFit.current = true;
    }
    if (reduced) {
      // No animation: settle synchronously (a filter change) or keep the static layout (first open), then draw.
      if (!first)
        for (let i = 0; i < 300 && sim.alpha() > sim.alphaMin(); i++)
          sim.tick();
      ticked();
      if (pendingFit.current) {
        pendingFit.current = false;
        fit(false);
      }
    } else {
      ticked();
      sim.alpha(first ? WARM_ALPHA : 0.5).restart();
    }

    // Stop the timer while the tab is hidden; resume only if it had not settled yet.
    const onVis = () => {
      if (document.hidden) sim.stop();
      else if (!reduced && sim.alpha() > sim.alphaMin()) sim.restart();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      sim.stop();
    };
  }, [base, layout, size, reduced, radius, ticked, fit]);

  // Dragging a node: it follows the pointer (fx/fy) and the reheated simulation pulls its neighbours along.
  useEffect(() => {
    const v = viewRef.current;
    if (!v || !layout) return;
    let start = { x: 0, y: 0 };
    let moved = false;
    const behaviour = d3drag<SVGGElement, unknown, SimNode | undefined>()
      .subject(function () {
        return nodesById.current.get(this.dataset.id ?? "");
      })
      // d3-drag swallows the click after any movement by default; a press that jitters a few pixels is still a click.
      .clickDistance(CLICK_PX)
      .on("start", (e: { x: number; y: number }) => {
        start = { x: e.x, y: e.y };
        moved = false;
      })
      .on("drag", (e: { x: number; y: number; subject?: SimNode }) => {
        const n = e.subject;
        if (!n) return;
        if (!moved) {
          if (
            Math.hypot(e.x - start.x, e.y - start.y) * tRef.current.k <
            CLICK_PX
          )
            return;
          // Only a real drag pins the node and reheats the simulation, so a plain tap leaves the graph still.
          moved = true;
          pendingFit.current = false;
          if (!reduced) simRef.current?.alphaTarget(0.3).restart();
        }
        n.fx = e.x;
        n.fy = e.y;
        if (reduced) {
          n.x = e.x;
          n.y = e.y;
          ticked();
        }
      })
      .on("end", (e: { subject?: SimNode }) => {
        const n = e.subject;
        if (!n || !moved) return;
        n.fx = null;
        n.fy = null;
        if (!reduced) simRef.current?.alphaTarget(0);
        // The click that may follow a drag must not open the topic.
        suppressClickUntil.current = performance.now() + 400;
        if (n.kind === "topic") setSelected(n.id);
      });
    const sel = select(v).selectAll<SVGGElement, unknown>("g[data-id]");
    sel.call(behaviour);
    return () => {
      sel.on(".drag", null);
    };
  }, [view, layout, reduced, ticked]);

  const activeId =
    [hovered, selected, focused].find(
      (id) => id && view.nodes.some((n) => n.id === id),
    ) ?? null;
  activeRef.current = activeId;
  selectedRef.current = selected;
  // After every render: new elements (filter change, highlight title) get their positions.
  useLayoutEffect(() => ticked());

  const open = (id: string) =>
    void navigate(`/library/${encodeURIComponent(id)}`);
  /** Pins a hub open, or folds it back (dropping the selection if it was one of its lessons). */
  const togglePin = (hubId: string) => {
    const next = new Set(pinned);
    if (next.delete(hubId)) {
      if (selected && nodeById.get(selected)?.hubId === hubId) setSelected(null);
      // Unpinning under the mouse must fold the lessons away now, not when the pointer leaves.
      window.clearTimeout(peekTimer.current);
      setPeek(null);
    } else {
      next.add(hubId);
      // At overview zoom a section's lessons are a knot around the hub: zoom in (never out) until they fit.
      pendingFit.current = false;
      fit(true, [hubId, ...base.nodes.filter((n) => n.hubId === hubId).map((n) => n.id)], true);
    }
    setPinned(next);
  };
  /** Mouse over a hub, or one of its lessons: show that hub's lessons until the pointer has been away a moment. */
  const peekAt = (hubId: string | undefined) => {
    window.clearTimeout(peekTimer.current);
    if (hubId) setPeek(hubId);
  };
  const peekLeave = () => {
    window.clearTimeout(peekTimer.current);
    peekTimer.current = window.setTimeout(() => setPeek(null), PEEK_LINGER_MS);
  };
  useEffect(() => () => window.clearTimeout(peekTimer.current), []);
  const onNodeClick = (id: string, kind: GraphNode["kind"]) => {
    if (performance.now() < suppressClickUntil.current) return;
    // A hub (mouse or touch) folds its lessons in or out.
    if (kind === "domain") return togglePin(id);
    // Touch: the first tap selects and shows the preview card ("Read" opens it).
    if (lastPointer.current === "touch" || lastPointer.current === "pen")
      setSelected(id);
    else open(id);
  };
  const onKey = (e: KeyboardEvent, id: string, kind: GraphNode["kind"]) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (kind === "domain") togglePin(id);
      else open(id);
    } else if (e.key === "Escape") {
      setSelected(null);
    }
  };
  const toggleLocal = () => {
    pendingFit.current = true;
    setLocal(local ? null : selected);
  };

  const lit = activeId ? neighbors(view, activeId) : null;
  // Search: every lesson, drawn or folded away; matching titles stay lit while nothing is hovered or selected.
  const q = foldTitle(query.trim());
  const matches = q
    ? base.nodes.filter(
        (n) => n.kind === "topic" && foldTitle(n.label).includes(q),
      )
    : [];
  const matchSet = q ? new Set(matches.map((n) => n.id)) : null;
  /** Matches per hub: a folded hub holding a match stays lit and says how many it holds. */
  const hubMatches = new Map<string, number>();
  for (const n of matches)
    if (n.hubId) hubMatches.set(n.hubId, (hubMatches.get(n.hubId) ?? 0) + 1);
  const isLit = (id: string) =>
    activeId
      ? id === activeId || !!lit?.has(id)
      : matchSet
        ? matchSet.has(id) || hubMatches.has(id)
        : true;
  /** Pins the lesson's hub open, selects it and pans/zooms so it sits in the middle of the panel. */
  const goTo = (id: string) => {
    const n = nodesById.current.get(id);
    const svg = svgRef.current;
    const z = zoomRef.current;
    const box = wrapRef.current?.getBoundingClientRect();
    const hubId = nodeById.get(id)?.hubId;
    if (hubId && !pinned.has(hubId)) setPinned(new Set(pinned).add(hubId));
    setSelected(id);
    setQuery("");
    if (!n || !svg || !z || !box) return;
    const k = Math.max(tRef.current.k, 1.1);
    const t = zoomIdentity
      .translate(box.width / 2, box.height / 2)
      .scale(k)
      .translate(-(n.x ?? 0), -(n.y ?? 0));
    const sel = select(svg);
    if (reduced) sel.call(z.transform, t);
    else sel.transition().duration(450).call(z.transform, t);
  };
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  /** A hub whose lessons are out: pinned, or peeked at with the mouse. */
  const expanded = (hubId: string | undefined) =>
    !!hubId && (pinned.has(hubId) || peek === hubId);
  const activeNode = activeId ? nodeById.get(activeId) : undefined;
  const selectedNode = selected ? nodeById.get(selected) : undefined;
  const domains = view.nodes.filter((n) => n.kind === "domain");
  // Planned dots first: drawn underneath, so a written lesson on top of a crowded section wins the tap.
  const topics = view.nodes
    .filter((n) => n.kind === "topic")
    .sort(
      (a, b) => Number(b.status === "planned") - Number(a.status === "planned"),
    );
  const hasPlanned = graph.nodes.some((n) => n.status === "planned");

  return (
    <div>
      {/* No panel fill: the graph floats on the sky (the page background shows through). */}
      <div
        ref={wrapRef}
        className="lib-graph relative h-[min(68vh,620px)] min-h-[380px] overflow-hidden"
        onPointerDownCapture={(e) => (lastPointer.current = e.pointerType)}
      >
        {layout && (
          <svg
            ref={svgRef}
            width="100%"
            height="100%"
            role="group"
            aria-label="Graph of links between lessons"
            className="block cursor-grab select-none active:cursor-grabbing"
            style={{ touchAction: "none" }}
            onClick={(e) => {
              // A click (tap) on the empty sky clears the selection.
              if (e.target === e.currentTarget) setSelected(null);
            }}
          >
            <g ref={viewRef}>
              {/* The roadmap path first, so it lies under the section spokes and wikilinks. */}
              {[...view.edges]
                .sort(
                  (a, b) =>
                    Number(b.kind === "path") - Number(a.kind === "path"),
                )
                .map((e) => {
                  const on =
                    activeId !== null &&
                    (e.source === activeId || e.target === activeId);
                  const base = e.kind === "link" ? 0.75 : 0.45;
                  return (
                    <line
                      key={edgeKey(e)}
                      ref={(el) => {
                        if (el) edgeEls.current.set(edgeKey(e), el);
                        else edgeEls.current.delete(edgeKey(e));
                      }}
                      vectorEffect="non-scaling-stroke"
                      className={fade}
                      style={
                        e.kind === "link"
                          ? {
                              stroke: on ? "var(--accent)" : "var(--muted)",
                              strokeWidth: on ? 2 : 1.4,
                              opacity: activeId && !on ? DIM * base : base,
                            }
                          : e.kind === "path"
                            ? // The roadmap's spine: section to section, in the domain's colour, under everything else.
                              {
                                stroke: colourOf(nodeById.get(e.source)!),
                                strokeWidth: 3,
                                strokeLinecap: "round",
                                opacity: activeId ? DIM * 0.5 : 0.5,
                              }
                            : {
                                stroke: "var(--muted)",
                                strokeWidth: 1,
                                strokeDasharray: "3 4",
                                opacity: activeId && !on ? DIM * base : base,
                              }
                      }
                    />
                  );
                })}

              {domains.map((n) => {
                const r = rOf(n.id);
                const count = lessonCount.get(n.id) ?? 0;
                const isOpen = expanded(n.id);
                return (
                  <g
                    key={n.id}
                    data-id={n.id}
                    data-hub={n.id}
                    ref={(el) => {
                      if (el) nodeEls.current.set(n.id, el);
                      else nodeEls.current.delete(n.id);
                    }}
                    role="button"
                    tabIndex={0}
                    aria-expanded={isOpen}
                    aria-label={`${n.label}, ${count} ${count === 1 ? "lesson" : "lessons"}`}
                    className={`cursor-pointer outline-none ${fade}`}
                    style={{ opacity: isLit(n.id) ? (offDomains.has(n.domainId) ? OFF_OPACITY : 1) : DIM }}
                    onPointerEnter={(e) => {
                      if (e.pointerType !== "mouse") return;
                      setHovered(n.id);
                      peekAt(n.id);
                    }}
                    onPointerLeave={() => {
                      setHovered(null);
                      peekLeave();
                    }}
                    onClick={() => onNodeClick(n.id, "domain")}
                    onKeyDown={(e) => onKey(e, n.id, "domain")}
                    onFocus={(e) => {
                      // A mouse click focuses the hub too: only keyboard focus rings and highlights it.
                      if (isFocusVisible(e.currentTarget)) setFocused(n.id);
                    }}
                    onBlur={() => setFocused(null)}
                  >
                    <g style={unscale}>
                      <circle
                        r={Math.max(HIT_R, r + 6)}
                        style={{ fill: "transparent", pointerEvents: "all" }}
                      />
                      {focused === n.id && (
                        <circle
                          r={r + 6}
                          style={{ fill: "none", stroke: "var(--focus)", strokeWidth: 2 }}
                        />
                      )}
                      <circle
                        r={r}
                        style={{
                          fill: "var(--bg)",
                          stroke: colourOf(n),
                          strokeWidth: r > 14 ? 3.5 : 3,
                        }}
                      />
                      {/* Folded: a solid core. Open (pinned): a ring, the lessons are out around it. */}
                      <circle
                        r={r * 0.5}
                        style={
                          pinned.has(n.id)
                            ? { fill: "none", stroke: colourOf(n), strokeWidth: 2 }
                            : { fill: colourOf(n) }
                        }
                      />
                    </g>
                  </g>
                );
              })}

              {topics.map((n) => {
                const status = n.status ?? "new";
                const planned = status === "planned";
                const r = rOf(n.id);
                // Lessons of an open hub (or around a lesson) always have titles; with "All lessons", only zoomed in.
                const showLabel =
                  activeId !== n.id &&
                  showTopicLabel(near ? ALL_LABEL_K : 0, {
                    emphasised: (!!activeId || !!matchSet) && isLit(n.id),
                    expanded: local !== null || expanded(n.hubId),
                  });
                return (
                  <g
                    key={n.id}
                    data-id={n.id}
                    data-hub={n.hubId}
                    ref={(el) => {
                      if (el) nodeEls.current.set(n.id, el);
                      else nodeEls.current.delete(n.id);
                    }}
                    role="link"
                    // ~250 planned dots would each be a tab stop; they stay clickable and tappable.
                    tabIndex={planned ? -1 : 0}
                    aria-label={`${n.label}, ${STATUS_LABEL[status]}`}
                    className={`cursor-pointer outline-none ${fade}`}
                    style={{ opacity: isLit(n.id) ? (offDomains.has(n.domainId) ? OFF_OPACITY : 1) : DIM }}
                    onClick={() => onNodeClick(n.id, "topic")}
                    onKeyDown={(e) => onKey(e, n.id, "topic")}
                    onPointerEnter={(e) => {
                      if (e.pointerType !== "mouse") return;
                      setHovered(n.id);
                      // Keeps a peeked hub open while the pointer is on one of its lessons.
                      if (peek === n.hubId) peekAt(n.hubId);
                    }}
                    onPointerLeave={() => {
                      setHovered(null);
                      if (peek === n.hubId) peekLeave();
                    }}
                    onFocus={(e) => {
                      setFocused(n.id);
                      // Keyboard focus selects (so "Around this lesson" works without a mouse); a mouse press does not.
                      if (isFocusVisible(e.currentTarget)) setSelected(n.id);
                    }}
                    onBlur={() => setFocused(null)}
                  >
                    <title>{n.label}</title>
                    <g style={unscale}>
                      <circle
                        r={planned ? PLANNED_HIT_R : Math.max(HIT_R, r + 4)}
                        style={{ fill: "transparent", pointerEvents: "all" }}
                      />
                      {(focused === n.id || selected === n.id) && (
                        <circle
                          r={r + 5}
                          style={{
                            fill: "none",
                            stroke:
                              focused === n.id ? "var(--focus)" : "var(--ink)",
                            strokeWidth: 2,
                          }}
                        />
                      )}
                      <circle
                        r={r}
                        style={{
                          fill: colourOf(n),
                          opacity: planned ? PLANNED_OPACITY : 1,
                          fillOpacity:
                            status === "new"
                              ? 0.3
                              : status === "started"
                                ? 0.7
                                : 1,
                          // A "new" node keeps a solid rim in its domain colour so it still reads on a pale sky.
                          stroke:
                            status === "started"
                              ? "var(--accent)"
                              : status === "new"
                                ? colourOf(n)
                                : "none",
                          strokeWidth: 3,
                        }}
                      />
                      {showLabel && (
                        <text
                          ref={(el) => {
                            if (el) labelEls.current.set(n.id, el);
                            else labelEls.current.delete(n.id);
                          }}
                          data-prio={
                            (activeId || matchSet) && isLit(n.id)
                              ? 0
                              : planned
                                ? 3
                                : 2
                          }
                          data-free={planned ? undefined : "1"}
                          data-hub={n.hubId}
                          // A lesson title's anchor, x and y are set by declutter().
                          textAnchor={planned ? "middle" : undefined}
                          style={
                            planned
                              ? { ...labelStyle(11, 500), fill: "var(--muted)" }
                              : labelStyle(12.5, 600)
                          }
                        >
                          {short(n.label)}
                        </text>
                      )}
                    </g>
                  </g>
                );
              })}

              {/* Hub titles above every dot: the name, then its lesson count in a smaller line. */}
              {domains.map((n) => {
                const count = lessonCount.get(n.id) ?? 0;
                const found = hubMatches.get(n.id) ?? 0;
                return (
                  <g
                    key={n.id}
                    ref={(el) => {
                      if (el) hubLabelGs.current.set(n.id, el);
                      else hubLabelGs.current.delete(n.id);
                    }}
                    aria-hidden="true"
                    className={fade}
                    style={{
                      pointerEvents: "none",
                      opacity: isLit(n.id) ? (offDomains.has(n.domainId) ? OFF_OPACITY : 1) : DIM,
                    }}
                  >
                    <g style={unscale}>
                      <text
                        ref={(el) => {
                          if (el) hubLabelEls.current.set(n.id, el);
                          else hubLabelEls.current.delete(n.id);
                        }}
                        // Highlighted first; then bigger sections, then studied domains before turned-off ones.
                        data-prio={
                          (activeId || matchSet) && isLit(n.id)
                            ? 0
                            : 1 +
                              (offDomains.has(n.domainId) ? 0.5 : 0) +
                              0.4 * (1 - count / maxCount)
                        }
                        textAnchor="middle"
                        y={rOf(n.id) + 17}
                        style={labelStyle(13, 700)}
                      >
                        <tspan>{activeId === n.id ? n.label : short(n.label)}</tspan>
                        <tspan
                          x={0}
                          dy="1.3em"
                          style={{ fill: "var(--muted)", fontSize: 11, fontWeight: 500 }}
                        >
                          {found
                            ? `${found} ${found === 1 ? "match" : "matches"}`
                            : `${count} ${count === 1 ? "lesson" : "lessons"}`}
                        </tspan>
                      </text>
                    </g>
                  </g>
                );
              })}

              {/* Nodes are never reordered (moving one between mousedown and mouseup cancels the click), so the
                  highlighted title, in full, is drawn in its own top layer. */}
              {activeNode?.kind === "topic" && (
                <g
                  ref={activeLabelRef}
                  data-hub={activeNode.hubId}
                  aria-hidden="true"
                  style={{ pointerEvents: "none" }}
                >
                  <g style={unscale}>
                    <text
                      textAnchor="middle"
                      style={{
                        ...labelStyle(13.5, 700),
                        strokeOpacity: 1,
                        strokeWidth: 6,
                      }}
                    >
                      {activeNode.label}
                    </text>
                  </g>
                </g>
              )}
            </g>
          </svg>
        )}

        <div className="pointer-events-none absolute inset-x-1 top-1 flex flex-wrap items-start justify-between gap-1.5">
          <div className="pointer-events-auto relative w-full sm:w-[190px]">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches[0]) {
                  e.preventDefault();
                  goTo(matches[0].id);
                } else if (e.key === "Escape") setQuery("");
              }}
              placeholder="Find a lesson on the graph"
              aria-label="Find a lesson on the graph"
              className="field min-h-9 w-full px-3 text-[14px]"
            />
            {q && (
              <ul
                className="slab mt-1 max-h-[min(50vh,320px)] overflow-y-auto py-1 text-[14px]"
                aria-label="Results"
              >
                {matches.length === 0 && (
                  <li className="px-3 py-2 text-muted">
                    No lessons match.
                  </li>
                )}
                {matches.slice(0, 12).map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      className="block w-full px-3 py-1.5 text-left leading-snug hover:bg-surface-2 focus-visible:bg-surface-2"
                      onClick={() => goTo(n.id)}
                    >
                      <span
                        className={
                          n.status === "planned" ? "text-muted" : "text-ink"
                        }
                      >
                        {n.label}
                      </span>
                      {n.status === "planned" && (
                        <span className="ml-1.5 text-[12px] text-muted">
                          Coming soon
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="pointer-events-auto flex flex-wrap justify-end gap-1.5">
            <button
              type="button"
              className="btn-quiet !min-h-9 px-3 text-[13px]"
              onClick={() => fit(true)}
            >
              Recenter
            </button>
            {canFullscreen && (
              <button
                type="button"
                className={`btn-quiet !min-h-9 px-3 text-[13px] ${PRESSED}`}
                aria-pressed={fullscreen}
                onClick={toggleFullscreen}
              >
                {fullscreen ? "Exit full screen" : "Full screen"}
              </button>
            )}
            <button
              type="button"
              className={`btn-quiet !min-h-9 px-3 text-[13px] ${PRESSED}`}
              aria-pressed={showAll}
              onClick={() => setShowAll(!showAll)}
            >
              All lessons
            </button>
            <button
              type="button"
              className={`btn-quiet !min-h-9 px-3 text-[13px] ${PRESSED}`}
              aria-pressed={local !== null}
              disabled={!local && !selected}
              onClick={toggleLocal}
            >
              Around this lesson
            </button>
          </div>
        </div>

        {selectedNode?.kind === "topic" && (
          <div
            className="slab absolute inset-x-2 bottom-2 flex items-center gap-3 px-4 py-3 sm:right-auto sm:w-[360px]"
            aria-live="polite"
          >
            <div className="min-w-0 flex-1">
              <p className="font-semibold leading-snug text-ink">
                {selectedNode.label}
              </p>
              <p className="mt-1 flex items-center gap-2 text-[13px] text-muted">
                <span className="truncate">
                  {domainName.get(selectedNode.domainId)}
                </span>
                <StatusChip status={selectedNode.status ?? "new"} />
              </p>
            </div>
            <Link
              to={`/library/${encodeURIComponent(selectedNode.id)}`}
              className="btn-primary !min-h-10 shrink-0 px-4 text-sm"
            >
              {selectedNode.status === "planned" ? "View summary" : "Read"}
            </Link>
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-muted">
        {/* Status only, so a neutral fill: the node colour is the domain, named on its hub. */}
        <Legend fill="var(--ink)" label="Done" />
        <Legend
          fill="var(--ink)"
          opacity={0.7}
          stroke="var(--accent)"
          label="In progress"
        />
        <Legend
          fill="var(--ink)"
          opacity={0.3}
          stroke="var(--ink)"
          label="Not started"
        />
        {hasPlanned && (
          <Legend
            fill="var(--ink)"
            dot={PLANNED_R}
            groupOpacity={PLANNED_OPACITY}
            label="Coming soon"
          />
        )}
        {domainColours.length > 1 && (
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:ml-auto">
            {domainColours.map((d) => (
              <span key={d.id} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ background: d.colour }}
                />
                {d.name}
              </span>
            ))}
          </span>
        )}
        <span className="w-full">
          Each circle is one part of the roadmap, sized by its lessons. Point at
          one to see its lessons; click or tap it to keep them out. "All lessons"
          shows every lesson, with names once you zoom in. The more links a lesson
          has, the bigger its dot; small faded dots are coming soon. Drag the
          background to pan, pinch or scroll to zoom. Click a lesson to read it;
          on a phone, tap to preview.
        </span>
      </div>
    </div>
  );
}

/** `:focus-visible` is unsupported (matches() throws) on iOS Safari < 15.4: treat focus there as keyboard focus. */
function isFocusVisible(el: Element) {
  try {
    return el.matches(":focus-visible");
  } catch {
    return true;
  }
}

function Legend({
  fill,
  opacity = 1,
  stroke,
  dot = 5.5,
  groupOpacity = 1,
  label,
}: {
  fill: string;
  opacity?: number;
  stroke?: string;
  dot?: number;
  groupOpacity?: number;
  label: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="16" height="16" aria-hidden="true">
        <circle
          cx="8"
          cy="8"
          r={dot}
          style={{
            fill,
            fillOpacity: opacity,
            opacity: groupOpacity,
            stroke: stroke ?? "none",
            strokeWidth: 2,
          }}
        />
      </svg>
      {label}
    </span>
  );
}

/** Case- and accent-insensitive title match: "cafe" finds "Café", "dns" finds "DNS". */
function foldTitle(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    // d with stroke (U+0111/U+0110) has no NFD decomposition.
    .replace(/[\u0110\u0111]/g, "d")
    .toLowerCase();
}
