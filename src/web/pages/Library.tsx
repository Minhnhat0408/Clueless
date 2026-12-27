import { Component, lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { AUTHORED_TRACK_ID } from "../../core/authoring";
import { domainCounts, groupBySection } from "../../core/library-sections";
import type { LibraryDomain, LibraryResponse, LibraryTopic, SearchHit } from "../../core/types";
import { NoCourses } from "../components/NoCourses";
import { StatusChip } from "../components/StatusChip";
import { useApiQuery } from "../useApi";

type View = "list" | "graph";
const VIEWS: { id: View; label: string }[] = [
  { id: "list", label: "List" },
  { id: "graph", label: "Graph" },
];

const SEARCH_DEBOUNCE_MS = 250;
const QUERY_MAX = 100;

// d3-force + d3-zoom live in this lazy chunk only (assets/lazy/, fetched on first open, never precached).
const LibraryGraph = lazy(() => import("../lazy/LibraryGraph"));

const topicHref = (id: string) => `/library/${encodeURIComponent(id)}`;

/** A snippet can be cut from raw markdown: show `[[id|text]]` as its text and `[[id]]` as the id. */
const snippetText = (s: string) => s.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\[\[([^\]]*)\]\]/g, "$1");

/**
 * Library: every lesson, free to read (no start/complete). "List" groups Track → Domain, with search over
 * titles and lesson bodies; "Graph" shows the wikilinks between lessons. View and query live in the URL.
 */
export function Library() {
  const [params, setParams] = useSearchParams();
  const view: View = params.get("view") === "graph" ? "graph" : "list";
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  function select(next: View, focus = false) {
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (next === "list") p.delete("view");
        else p.set("view", next);
        return p;
      },
      { replace: true },
    );
    if (focus) tabRefs.current[VIEWS.findIndex((v) => v.id === next)]?.focus();
  }

  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = VIEWS.findIndex((v) => v.id === view);
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    select(VIEWS[(i + step + VIEWS.length) % VIEWS.length]!.id, true);
  }

  return (
    <section>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Library</h1>
        <div role="tablist" aria-label="View" onKeyDown={onTabKey} className="slab-recess flex gap-1 p-1">
          {VIEWS.map((v, i) => {
            const selected = v.id === view;
            return (
              <button
                key={v.id}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                type="button"
                role="tab"
                id={`library-tab-${v.id}`}
                aria-selected={selected}
                aria-controls={`library-panel-${v.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => select(v.id)}
                className={`min-h-9 rounded-[10px_12px_11px_9px] px-4 text-sm transition-colors ${
                  selected ? "bg-surface font-semibold text-ink shadow-[inset_0_0_0_1px_var(--stone-edge)]" : "font-medium text-muted hover:text-ink"
                }`}
              >
                {v.label}
              </button>
            );
          })}
        </div>
      </div>

      <div role="tabpanel" id={`library-panel-${view}`} aria-labelledby={`library-tab-${view}`}>
        {view === "list" ? <ListView /> : <GraphView />}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// List: search box over the grouped list
// ---------------------------------------------------------------------------

function ListView() {
  const [params, setParams] = useSearchParams();
  const q = (params.get("q") ?? "").trim().slice(0, QUERY_MAX);
  const [input, setInput] = useState(() => params.get("q") ?? "");

  // Debounced: the URL (and so the request) follows the box 250 ms after the last keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          const next = input.trim();
          if (next === (p.get("q") ?? "").trim()) return prev;
          if (next) p.set("q", next);
          else p.delete("q");
          return p;
        },
        { replace: true },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [input, setParams]);

  return (
    <>
      <div className="mb-7">
        <div className="mb-1.5 flex items-end justify-between gap-3">
          <label htmlFor="library-search" className="text-[13px] font-semibold text-muted">
            Search the library
          </label>
          <Link to="/explore" state={{ tab: "/library" }} className="-my-3 flex min-h-11 items-center px-1 text-[13px] font-semibold text-muted underline underline-offset-[0.25em] hover:text-ink">
            Find a course
          </Link>
        </div>
        <input
          id="library-search"
          type="search"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={QUERY_MAX}
          placeholder="Title or text, e.g. B-tree"
          autoComplete="off"
          enterKeyHint="search"
          className="field min-h-12 px-3.5 text-base"
        />
      </div>
      {q ? <SearchResults key={q} q={q} /> : <TopicList />}
    </>
  );
}

function SearchResults({ q }: { q: string }) {
  const { data, error, loading, reload } = useApiQuery<{ hits: SearchHit[] }>(`/api/library/search?q=${encodeURIComponent(q)}`);
  if (!data) {
    if (error && !loading) return <LoadError text="Search failed." onRetry={reload} />;
    return <ListSkeleton rows={3} />;
  }
  if (data.hits.length === 0) {
    return <p className="slab-recess px-4 py-5 text-center text-sm text-muted">No lessons match “{q}”.</p>;
  }
  return (
    <section aria-label="Search results">
      <p className="mb-3 text-sm text-muted" role="status">
        {data.hits.length} {data.hits.length === 1 ? "lesson matches" : "lessons match"} “{q}”
      </p>
      <ul className="lib-stones flex flex-col gap-3">
        {data.hits.map((h) => (
          <li key={h.id}>
            <Link to={topicHref(h.id)} className="stone lib-stone flex-col !items-stretch !gap-1">
              <span className="flex items-start justify-between gap-3">
                <span className="min-w-0 leading-snug">
                  <span className="block text-[13px] font-semibold text-done-text">{h.domainName}</span>
                  <span className="block text-[15.5px] font-semibold [overflow-wrap:anywhere]">{h.title}</span>
                </span>
                <StatusChip status={h.status} className="mt-0.5" />
              </span>
              {h.snippet && <span className="line-clamp-2 text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">{snippetText(h.snippet)}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const hasNoCourses = (lib: LibraryResponse) => lib.tracks.every((t) => t.domains.length === 0);

function TopicList() {
  const { data, error, loading, reload } = useApiQuery<LibraryResponse>("/api/library");
  // /library#domain-aws (from Your courses). Kept from the first render: the search box's URL sync drops the hash.
  const { hash } = useLocation();
  const [target] = useState(() => (hash.startsWith("#domain-") ? decodeURIComponent(hash.slice(1)) : null));
  const ready = Boolean(data);
  useEffect(() => {
    if (ready && target) document.getElementById(target)?.scrollIntoView();
  }, [ready, target]);
  if (!data) {
    if (error && !loading) return <LoadError text="Couldn't load the library." onRetry={reload} />;
    return <ListSkeleton rows={5} />;
  }
  if (hasNoCourses(data)) return <NoCourses text="The Library holds the lessons of the courses you study. Join one to fill it." />;
  return (
    <div className="flex flex-col gap-10">
      {data.tracks.filter((t) => t.domains.length > 0).map((track) => (
        <section key={track.id} aria-labelledby={`track-${track.id}`}>
          <div className="flex items-center justify-between gap-3">
            <h2 id={`track-${track.id}`} className="text-xl font-bold tracking-[-0.01em]">
              {track.name}
            </h2>
            {track.id === AUTHORED_TRACK_ID && (
              <Link to="/courses" className="flex min-h-11 items-center px-1 text-sm font-semibold text-muted underline underline-offset-[0.25em] hover:text-ink">
                Drafts
              </Link>
            )}
          </div>
          <div className="mt-4 flex flex-col gap-7">
            {track.domains.map((d) => (
              <DomainBlock key={d.id} domain={d} authored={track.id === AUTHORED_TRACK_ID} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function DomainBlock({ domain, authored }: { domain: LibraryDomain; authored: boolean }) {
  const { done, written, planned } = domainCounts(domain.topics);
  const groups = groupBySection(domain.topics);
  const sectioned = groups.some((g) => g.section !== null);
  return (
    <section aria-labelledby={`domain-${domain.id}`} className={domain.enabled ? undefined : "opacity-60"}>
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h3 id={`domain-${domain.id}`} className="scroll-mt-24 text-[15px] font-semibold text-done-text">
          {domain.name}
          {!domain.enabled && (
            <span className="ml-2 rounded-full px-2 py-0.5 align-middle text-[11px] font-semibold uppercase tracking-wide text-muted shadow-[inset_0_0_0_1.5px_var(--line)]">
              Off
            </span>
          )}
        </h3>
        {domain.topics.length > 0 && (
          <span className="shrink-0 text-[13px] tabular-nums text-muted">
            {written > 0 && `${done}/${written} done`}
            {written > 0 && planned > 0 && " · "}
            {planned > 0 && `${planned} coming soon`}
          </span>
        )}
      </div>
      {domain.topics.length === 0 ? (
        <p className="slab-recess px-4 py-3 text-sm text-muted">
          {authored ? "No lessons here. Ask your AI to write one." : "No lessons yet."}
        </p>
      ) : !sectioned ? (
        <TopicRows topics={domain.topics} />
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map((g, i) => {
            const headingId = `domain-${domain.id}-s${i}`;
            const gPlanned = g.topics.filter((t) => t.status === "planned").length;
            return (
              <section key={g.section ?? ""} aria-labelledby={headingId}>
                <h4 id={headingId} className="mb-2 flex items-baseline gap-2 pl-1 text-[13px] font-semibold text-muted">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{g.section ?? "Other"}</span>
                  <span aria-hidden="true" className="h-px flex-1 self-center bg-line/70" />
                  <span className="shrink-0 font-normal tabular-nums">
                    {gPlanned === g.topics.length ? `${gPlanned} coming soon` : `${g.topics.length - gPlanned}/${g.topics.length} written`}
                  </span>
                </h4>
                <TopicRows topics={g.topics} />
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

function TopicRows({ topics }: { topics: LibraryTopic[] }) {
  // A roadmap runs past 99 entries: the number column widens for every row of the group, so titles stay aligned.
  const wide = topics.some((t) => t.order >= 100);
  return (
    <ol className="lib-stones flex flex-col gap-2.5">
      {topics.map((t) => {
        const planned = t.status === "planned";
        return (
          <li key={t.id}>
            <Link to={topicHref(t.id)} className="stone lib-stone" data-state={planned ? "planned" : undefined}>
              <span
                aria-hidden="true"
                className={`${wide ? "w-10" : "w-7"} shrink-0 text-center font-display font-extrabold tabular-nums text-muted ${planned ? "text-[15px] opacity-70" : "text-lg"}`}
              >
                {String(t.order).padStart(2, "0")}
              </span>
              <span
                className={`min-w-0 flex-1 leading-snug [overflow-wrap:anywhere] ${planned ? "text-[14.5px] font-medium" : "text-[15.5px] font-semibold"}`}
              >
                {t.title}
              </span>
              <StatusChip status={t.status} />
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

// ---------------------------------------------------------------------------

function GraphView() {
  const { data, error, loading, reload } = useApiQuery<LibraryResponse>("/api/library");
  if (!data) {
    if (error && !loading) return <LoadError text="Couldn't load the library." onRetry={reload} />;
    return <GraphSkeleton />;
  }
  if (hasNoCourses(data)) return <NoCourses text="The graph links the lessons of the courses you study. Join one to fill it." />;
  if (!data.tracks.some((t) => t.domains.some((d) => d.topics.length > 0))) {
    return <p className="slab-recess px-4 py-10 text-center text-sm text-muted">No lessons to link yet.</p>;
  }
  return (
    <ChunkBoundary>
      <Suspense fallback={<GraphSkeleton />}>
        <LibraryGraph lib={data} />
      </Suspense>
    </ChunkBoundary>
  );
}

function GraphSkeleton() {
  return <div aria-busy="true" aria-label="Loading graph" className="h-[min(68vh,620px)] min-h-[380px] rounded-[14px_16px_14px_12px] border border-line/50 motion-safe:animate-pulse" />;
}

/** The graph chunk is fetched on demand (not precached): offline before the first visit it cannot load.
 * React.lazy keeps a rejected import, so "Try again" reloads the page. */
class ChunkBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="slab px-4 py-6 text-center">
        <p className="text-sm text-muted">Couldn't load the graph. The first open needs a connection.</p>
        <button type="button" onClick={() => window.location.reload()} className="btn-primary mt-3">
          Try again
        </button>
      </div>
    );
  }
}

function LoadError({ text, onRetry }: { text: string; onRetry: () => Promise<void> }) {
  return (
    <div className="slab px-4 py-6 text-center">
      <p className="text-sm text-muted">{text}</p>
      <button type="button" onClick={() => void onRetry()} className="btn-primary mt-3">
        Try again
      </button>
    </div>
  );
}

function ListSkeleton({ rows }: { rows: number }) {
  return (
    <div className="flex flex-col gap-2.5" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-14 animate-pulse rounded-[20px_30px_26px_16px] bg-surface-2/60" />
      ))}
    </div>
  );
}
