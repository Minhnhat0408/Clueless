// Lazy chunk (loaded only from Library.tsx via import()): d3-force + d3-zoom stay out of the precached bundle.
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { select } from "d3-selection";
import { zoom as d3zoom, zoomIdentity } from "d3-zoom";
import type { LibraryResponse, TopicStatus } from "../../core/types";
import { buildGraph, layoutGraph, type GraphNode } from "../../core/graph-layout";

/** Domain colours, rotated in domain order. Existing tokens only, so both tones follow data-tone. */
const DOMAIN_COLOURS = ["--lily", "--accent", "--info", "--mastery-3", "--warn", "--mastery-2", "--danger"];
const STATUS_LABEL: Record<TopicStatus, string> = { done: "đã học", started: "đang học", new: "chưa học" };

const TOPIC_R = 7;
const DOMAIN_R = 12;
const HIT_R = 14;
/** Hit circles grow when zoomed out so the tap target stays ≥ 26 px on screen. */
const MIN_HIT_PX = 13;
/** At or above this zoom every topic title is shown, not only the hovered / focused one. */
const LABELS_AT = 1.6;/** Titles shown because of zoom are cut to this many characters; the hovered / focused one is shown in full. */
const SHORT_LABEL = 26;
const short = (s: string) => (s.length > SHORT_LABEL ? `${s.slice(0, SHORT_LABEL - 1).trimEnd()}…` : s);
const PAD = 48;

/** Titles keep their on-screen size at any zoom (--gk is the zoom scale, set by the zoom handler). */
const labelStyle = (px: number, weight: number, gapPx: number) =>
  ({
    transform: `translateY(calc(${gapPx}px / var(--gk, 1)))`,
    fill: "var(--ink)",
    stroke: "var(--surface-2)",
    strokeWidth: "calc(4px / var(--gk, 1))",
    strokeLinejoin: "round",
    paintOrder: "stroke",
    fontSize: `calc(${px}px / var(--gk, 1))`,
    fontWeight: weight,
  }) as const;
export default function LibraryGraph({ lib }: { lib: LibraryResponse }) {
  const navigate = useNavigate();
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const viewRef = useRef<SVGGElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [allLabels, setAllLabels] = useState(false);

  const graph = useMemo(() => buildGraph(lib), [lib]);
  const colourOf = useMemo(() => {
    const domains = graph.nodes.filter((n) => n.kind === "domain");
    const m = new Map(domains.map((d, i) => [d.domainId, `var(${DOMAIN_COLOURS[i % DOMAIN_COLOURS.length]})`]));
    return (n: GraphNode) => m.get(n.domainId) ?? "var(--muted)";
  }, [graph]);
  const neighbours = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const e of graph.edges) {
      if (!m.has(e.source)) m.set(e.source, new Set());
      if (!m.has(e.target)) m.set(e.target, new Set());
      m.get(e.source)!.add(e.target);
      m.get(e.target)!.add(e.source);
    }
    return m;
  }, [graph]);

  // Measured once at mount: the layout is computed a single time in pixel space (no re-layout, no animation).
  useLayoutEffect(() => {
    const r = wrapRef.current!.getBoundingClientRect();
    setSize({ w: Math.max(r.width, 200), h: Math.max(r.height, 200) });
  }, []);
  const pos = useMemo(() => (size ? layoutGraph(graph, { width: size.w, height: size.h }) : null), [graph, size]);

  // Pan (drag / one finger) and zoom (wheel / pinch). The initial transform fits the whole graph in view.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg || !pos || !size || pos.size === 0) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behaviour = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.3, 4])
      // A click that moved a pixel or two is still a click (d3 swallows clicks after any movement by default).
      .clickDistance(4)
      .duration(reduced ? 0 : 250)
      .on("zoom", (e: { transform: { k: number; toString(): string } }) => {
        const view = viewRef.current;
        if (!view) return;
        view.setAttribute("transform", e.transform.toString());
        view.style.setProperty("--gk", String(e.transform.k));
        const r = String(Math.max(HIT_R, MIN_HIT_PX / e.transform.k));
        for (const c of view.querySelectorAll("circle[data-hit]")) c.setAttribute("r", r);
        setAllLabels(e.transform.k >= LABELS_AT);
      });
    const sel = select(svg);
    sel.call(behaviour);

    const xs = [...pos.values()].map((p) => p.x);
    const ys = [...pos.values()].map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min(1.4, (size.w - 2 * PAD) / Math.max(x1 - x0, 1), (size.h - 2 * PAD) / Math.max(y1 - y0, 1));
    sel.call(
      behaviour.transform,
      zoomIdentity
        .translate(size.w / 2, size.h / 2)
        .scale(Math.max(k, 0.3))
        .translate(-(x0 + x1) / 2, -(y0 + y1) / 2),
    );
    return () => {
      sel.on(".zoom", null);
    };
  }, [pos, size]);

  const open = (id: string) => void navigate(`/library/${encodeURIComponent(id)}`);
  const onKey = (e: KeyboardEvent, id: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open(id);
    }
  };

  const domains = graph.nodes.filter((n) => n.kind === "domain");
  const topics = graph.nodes.filter((n) => n.kind === "topic");
  // Nodes are never reordered (moving a node between mousedown and mouseup would cancel the click), so the
  // active title is drawn in its own top layer instead.
  const activeNode = active ? topics.find((n) => n.id === active) : undefined;
  const activePos = activeNode ? pos?.get(activeNode.id) : undefined;
  const lit = active ? neighbours.get(active) : undefined;
  const dim = (id: string) => (active && id !== active && !lit?.has(id) ? 0.25 : 1);

  return (
    <div>
      <div ref={wrapRef} className="slab-recess relative h-[min(68vh,620px)] min-h-[380px] overflow-hidden">
        {pos && (
          <svg
            ref={svgRef}
            width="100%"
            height="100%"
            role="group"
            aria-label="Graph liên kết giữa các bài"
            className="block cursor-grab select-none active:cursor-grabbing"
            style={{ touchAction: "none" }}
          >
            <g ref={viewRef}>
              {graph.edges.map((e) => {
                const a = pos.get(e.source)!;
                const b = pos.get(e.target)!;
                const on = active !== null && (e.source === active || e.target === active);
                return (
                  <line
                    key={`${e.kind}:${e.source}:${e.target}`}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    vectorEffect="non-scaling-stroke"
                    style={
                      e.kind === "link"
                        ? { stroke: on ? "var(--accent)" : "var(--muted)", strokeWidth: on ? 2 : 1.4, opacity: active && !on ? 0.2 : 0.75 }
                        : { stroke: "var(--muted)", strokeWidth: 1, strokeDasharray: "3 4", opacity: active && !on ? 0.12 : 0.45 }
                    }
                  />
                );
              })}

              {domains.map((n) => {
                const p = pos.get(n.id)!;
                return (
                  <g key={n.id} transform={`translate(${p.x},${p.y})`} style={{ opacity: dim(n.id) }}>
                    <circle r={DOMAIN_R} style={{ fill: "var(--surface-2)", stroke: colourOf(n), strokeWidth: 3 }} />
                    <circle r={DOMAIN_R - 6} style={{ fill: colourOf(n) }} />
                    <text y={DOMAIN_R} textAnchor="middle" style={labelStyle(14, 700, 17)}>
                      {n.label}
                    </text>
                  </g>
                );
              })}

              {topics.map((n) => {
                const p = pos.get(n.id)!;
                const status = n.status ?? "new";
                const label = active !== n.id && allLabels ? short(n.label) : null;
                return (
                  <g
                    key={n.id}
                    transform={`translate(${p.x},${p.y})`}
                    role="link"
                    tabIndex={0}
                    aria-label={`${n.label}, ${STATUS_LABEL[status]}`}
                    className="cursor-pointer outline-none"
                    style={{ opacity: dim(n.id) }}
                    onClick={() => open(n.id)}
                    onKeyDown={(e) => onKey(e, n.id)}
                    onPointerEnter={(e) => e.pointerType === "mouse" && setActive(n.id)}
                    onPointerLeave={() => focused !== n.id && setActive(null)}
                    onFocus={() => {
                      setFocused(n.id);
                      setActive(n.id);
                    }}
                    onBlur={() => {
                      setFocused(null);
                      setActive(null);
                    }}
                  >
                    <title>{n.label}</title>
                    <circle data-hit="" r={HIT_R} style={{ fill: "transparent", pointerEvents: "all" }} />
                    {focused === n.id && <circle r={TOPIC_R + 5} style={{ fill: "none", stroke: "var(--focus)", strokeWidth: 2 }} />}
                    <circle
                      r={TOPIC_R}
                      style={{
                        fill: colourOf(n),
                        fillOpacity: status === "new" ? 0.4 : status === "started" ? 0.7 : 1,
                        stroke: status === "started" ? "var(--accent)" : "none",
                        strokeWidth: 2.5,
                      }}
                    />
                    {label && (
                      <text y={-TOPIC_R} textAnchor="middle" style={labelStyle(13, 600, -7)}>
                        {label}
                      </text>
                    )}
                  </g>
                );
              })}
              {activeNode && activePos && (
                <text
                  x={activePos.x}
                  y={activePos.y - TOPIC_R}
                  textAnchor="middle"
                  aria-hidden="true"
                  style={{ ...labelStyle(13, 600, -7), pointerEvents: "none" }}
                >
                  {activeNode.label}
                </text>
              )}
            </g>
          </svg>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-muted">
        <Legend fill="var(--lily)" label="Đã học" />
        <Legend fill="var(--lily)" opacity={0.7} stroke="var(--accent)" label="Đang học" />
        <Legend fill="var(--lily)" opacity={0.4} label="Chưa học" />
        <span className="w-full">Kéo để di chuyển, chụm hoặc cuộn để phóng to. Chạm vào bài để đọc.</span>
      </div>
    </div>
  );
}

function Legend({ fill, opacity = 1, stroke, label }: { fill: string; opacity?: number; stroke?: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="16" height="16" aria-hidden="true">
        <circle cx="8" cy="8" r="6" style={{ fill, fillOpacity: opacity, stroke: stroke ?? "none", strokeWidth: 2 }} />
      </svg>
      {label}
    </span>
  );
}
