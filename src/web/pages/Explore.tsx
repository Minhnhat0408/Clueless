import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import type { CatalogCourse, CatalogResponse } from "../../core/catalog";
import { HistoryBackLink } from "../components/BackLink";
import { CourseMark, LoadError, Skeletons } from "../components/CourseBits";
import { courseFacts } from "../lib/catalog";
import "../styles/courses.css";
import { useScrollTop } from "../useScrollTop";
import { useApiQuery } from "../useApi";

const SEARCH_DEBOUNCE_MS = 250;
const QUERY_MAX = 100;

/** /explore: public courses. The query lives in the URL, so coming back from a course keeps the results. */
export function Explore() {
  const [params, setParams] = useSearchParams();
  useScrollTop(true);
  const q = (params.get("q") ?? "").trim().slice(0, QUERY_MAX);
  const [input, setInput] = useState(() => params.get("q") ?? "");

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
        // state: which tab stays lit
        { replace: true, state: window.history.state?.usr },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [input, setParams]);

  return (
    <section>
      <HistoryBackLink to="/settings" label="Settings" />
      <h1 className="mb-4 text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Find a course</h1>
      <label htmlFor="course-search" className="sr-only">
        Search courses
      </label>
      <input
        id="course-search"
        type="search"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        maxLength={QUERY_MAX}
        placeholder="Topic, lesson or author"
        autoComplete="off"
        enterKeyHint="search"
        className="field mb-5 min-h-12 px-3.5 text-base"
      />
      {/* keyed: results of an earlier query never show under a new one */}
      <Results key={q} q={q} />
    </section>
  );
}

function Results({ q }: { q: string }) {
  const { data, error, loading, reload } = useApiQuery<CatalogResponse>(`/api/catalog?q=${encodeURIComponent(q)}`);
  if (!data) {
    if (error && !loading) return <LoadError text={q ? "Search failed." : "Couldn't load the courses."} onRetry={reload} />;
    return <Skeletons rows={3} className="h-28" />;
  }
  if (data.courses.length === 0) {
    return (
      <div className="slab px-4 py-6 text-center" role="status">
        <p className="font-semibold [overflow-wrap:anywhere]">{q ? `No course matches “${q}”` : "No public courses yet"}</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted">
          {q ? "Try one word, or a lesson title." : "Write one with your AI and set it to Public."}
        </p>
        {!q && (
          <Link to="/courses" className="btn-quiet mt-3">
            Your courses
          </Link>
        )}
      </div>
    );
  }
  return (
    <ul className="lib-stones flex flex-col gap-3" aria-label="Courses">
      {data.courses.map((c) => (
        <li key={c.slug}>
          <Entry course={c} />
        </li>
      ))}
    </ul>
  );
}

function Entry({ course: c }: { course: CatalogCourse }) {
  const { state } = useLocation();
  return (
    <Link to={`/c/${encodeURIComponent(c.slug)}`} state={state} className="stone lib-stone course-entry">
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0 font-display text-[19px] font-extrabold leading-snug tracking-[-0.01em] [overflow-wrap:anywhere]">{c.name}</span>
        {c.mine ? <CourseMark text="Yours" /> : c.joined && <CourseMark text="Joined" />}
      </span>
      {c.summary && <span className="mt-1 block text-[14.5px] leading-relaxed [overflow-wrap:anywhere]">{c.summary}</span>}
      <span className="mt-2 block text-[13px] leading-relaxed text-muted [overflow-wrap:anywhere]">
        <span className="font-semibold">By {c.author}.</span> {courseFacts(c)}
      </span>
    </Link>
  );
}
