import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import type { AuthoringOverview } from "../../core/authoring";
import type { CatalogDetail } from "../../core/catalog";
import { api, ApiError } from "../api";
import { HistoryBackLink } from "../components/BackLink";
import { ConfirmSheet, type Confirm } from "../components/ConfirmSheet";
import { LilyPad, LoadError } from "../components/CourseBits";
import { ChevronIcon } from "../components/icons";
import { Markdown } from "../components/Markdown";
import { ReportSheet } from "../components/ReportSheet";
import { notifyError } from "../errors";
import { lessonToHtml } from "../lesson";
import { courseFacts, leaveText, outlineSections, paragraphs } from "../lib/catalog";
import "../styles/courses.css";
import { useApiQuery } from "../useApi";

type Load = { state: "loading" } | { state: "ok"; course: CatalogDetail } | { state: "missing" } | { state: "error" };

/** /c/:slug: what a course holds, a lesson to try, and Join. */
export function Course() {
  const { slug = "" } = useParams();
  return <CoursePage key={slug} slug={slug} />;
}

function CoursePage({ slug }: { slug: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const path = `/api/catalog/${encodeURIComponent(slug)}`;

  const fetchCourse = useCallback(async () => {
    try {
      setLoad({ state: "ok", course: await api<CatalogDetail>(path) });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return setLoad({ state: "missing" });
      notifyError(e);
      setLoad({ state: "error" });
    }
  }, [path]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
    void fetchCourse();
  }, [fetchCourse]);

  return (
    <article>
      <HistoryBackLink to="/explore" label="Find a course" />
      {load.state === "loading" ? (
        <div className="paper h-[60vh] motion-safe:animate-pulse" aria-busy="true" aria-label="Loading" />
      ) : load.state === "ok" ? (
        <Sheet course={load.course} path={path} reload={fetchCourse} />
      ) : load.state === "error" ? (
        <LoadError text="Couldn't load this course." onRetry={fetchCourse} />
      ) : (
        <div className="slab px-4 py-7 text-center">
          <h1 className="text-lg font-bold">No course here</h1>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted">The link may be mistyped, or its author has made the course private.</p>
          <Link to="/explore" className="btn-primary mt-4">
            Find a course
          </Link>
        </div>
      )}
    </article>
  );
}

function Sheet({ course, path, reload }: { course: CatalogDetail; path: string; reload: () => Promise<void> }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  /** Just joined on this page: the lily pad lands once. */
  const [landed, setLanded] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [reporting, setReporting] = useState(false);
  const { joined, mine } = course;

  async function join() {
    if (busy) return;
    setBusy(true);
    try {
      await api(`${path}/join`, { method: "POST" });
      setLanded(true);
      await reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  }

  const askLeave = () => {
    const isPrivate = course.visibility === "private";
    setConfirm({
      title: `Leave "${course.name}"?`,
      text: leaveText(isPrivate),
      action: "Leave course",
      cancel: "Stay",
      run: async () => {
        try {
          await api(`/api/courses/${encodeURIComponent(course.domainId)}/leave`, { method: "POST" });
          toast.success("You left the course");
          setLanded(false);
          // A private course is gone for a non-member: there is no page to stay on.
          if (isPrivate) await navigate("/explore", { replace: true });
          else await reload();
        } catch (e) {
          notifyError(e);
        }
      },
    });
  };

  const about = paragraphs(course.description);

  return (
    <>
      <div className="paper -mx-1 px-4 pb-7 pt-6 sm:mx-0 sm:px-8 md:px-12 md:pb-10 md:pt-10">
        <header>
          <h1 className="text-[30px] font-extrabold leading-[1.12] tracking-[-0.02em] [overflow-wrap:anywhere] md:text-[38px]">{course.name}</h1>
          <p className="mt-2 text-sm font-semibold text-done-text [overflow-wrap:anywhere]">By {course.author}</p>
          {course.summary && <p className="mt-4 text-[17px] leading-relaxed [overflow-wrap:anywhere]">{course.summary}</p>}
          <p className="mt-2 text-sm text-muted">{courseFacts(course)}</p>
          {mine && <Own domainId={course.domainId} />}
          {joined && !mine && (
            <div className="slab-recess mt-4 px-3 py-2.5">
              <div className="flex items-center gap-2" role="status">
                <span className="course-landing" data-land={landed ? "" : undefined}>
                  <LilyPad size={26} />
                </span>
                <p className="min-w-0 text-sm font-semibold leading-snug">
                  You're studying this.{" "}
                  <Link to="/settings/study" className="inline-block py-1 underline underline-offset-[0.25em]">
                    Lessons per day
                  </Link>
                </p>
              </div>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={askLeave} className="btn-quiet">
                  Leave
                </button>
                <Link to="/" className="btn-primary flex-1">
                  Go to Today
                </Link>
              </div>
            </div>
          )}
        </header>

        {about.length > 0 && (
          <div className="mt-5 flex flex-col gap-3 border-t border-line pt-5 text-[15px] leading-relaxed [overflow-wrap:anywhere]">
            {about.map((p, i) => (
              <p key={i} className="whitespace-pre-line">
                {p}
              </p>
            ))}
          </div>
        )}

        {course.sample && <Sample sample={course.sample} />}
        <Outline outline={course.outline} />

        {!mine && (
          <div className="mt-8 border-t border-line pt-2">
            <button type="button" onClick={() => setReporting(true)} className="-ml-2 min-h-11 rounded-xl px-2 text-sm font-medium text-muted underline underline-offset-[0.25em] hover:text-danger">
              Report this course
            </button>
          </div>
        )}
      </div>

      {/* only Join stays within reach while reading */}
      {!mine && !joined && (
        <div className="course-actions mt-3">
          <div className="slab p-2">
            <button type="button" disabled={busy} onClick={() => void join()} className="btn-primary w-full">
              {busy ? "Joining…" : "Join course"}
            </button>
          </div>
        </div>
      )}

      <ConfirmSheet confirm={confirm} onClose={() => setConfirm(null)} />
      <ReportSheet slug={course.slug} open={reporting} onClose={() => setReporting(false)} />
    </>
  );
}

/** Your own course: the way to its sharing settings, when it is one of the courses listed there (seed ones are not). */
function Own({ domainId }: { domainId: string }) {
  const { data } = useApiQuery<AuthoringOverview>("/api/authoring");
  const listed = data?.courses.some((c) => c.id === domainId);
  return (
    <div className="slab-recess mt-4 flex min-h-14 flex-wrap items-center justify-between gap-2 px-3 py-1.5">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <LilyPad size={22} />
        Your course
      </p>
      {listed && (
        <Link to={`/courses/c/${encodeURIComponent(domainId)}/share`} className="btn-quiet">
          Edit sharing
        </Link>
      )}
    </div>
  );
}

// [[links]] in the sample point at lessons a visitor can't open yet: they render as plain text.
const renderSample = (source: string) => lessonToHtml(source, { resolveTopic: () => null });

function Sample({ sample }: { sample: NonNullable<CatalogDetail["sample"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="mt-6">
      <button type="button" aria-expanded={open} aria-controls="course-sample" onClick={() => setOpen((v) => !v)} className="stone lib-stone w-full text-left">
        <span className="min-w-0 flex-1 leading-snug">
          <span className="block text-[15.5px] font-semibold">Try the first lesson</span>
          <span className="block text-[13px] text-muted [overflow-wrap:anywhere]">{sample.title}</span>
        </span>
        <ChevronIcon className={`shrink-0 text-muted motion-safe:transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <div id="course-sample" className="course-sample mt-4 border-b border-line pb-6">
          <Markdown source={sample.lessonMd} render={renderSample} />
          <button type="button" onClick={() => setOpen(false)} className="btn-quiet mt-4">
            Close the lesson
          </button>
        </div>
      )}
    </section>
  );
}

function Outline({ outline }: { outline: CatalogDetail["outline"] }) {
  const sections = outlineSections(outline);
  if (sections.length === 0) return null;
  const flat = sections.length === 1 && sections[0]!.section === null;
  return (
    <section className="mt-8" aria-labelledby="course-outline">
      <h2 id="course-outline" className="mb-2 text-lg font-bold tracking-[-0.01em]">
        Lessons
      </h2>
      {flat ? (
        <Rows lessons={sections[0]!.lessons} />
      ) : (
        sections.map((s, i) => (
          <details key={s.section ?? ""} open={i === 0} className="course-section border-b border-line/70">
            <summary className="flex min-h-12 cursor-pointer items-center gap-2 py-1">
              <ChevronIcon width={16} height={16} className="course-section-mark shrink-0 text-muted" />
              <span className="min-w-0 flex-1 text-[15px] font-semibold [overflow-wrap:anywhere]">{s.section ?? "Other"}</span>
              <span className="shrink-0 text-[13px] tabular-nums text-muted">{s.lessons.length}</span>
            </summary>
            <Rows lessons={s.lessons} />
          </details>
        ))
      )}
    </section>
  );
}

function Rows({ lessons }: { lessons: ReturnType<typeof outlineSections>[number]["lessons"] }) {
  return (
    <ol className="pb-2">
      {lessons.map((l) => (
        <li key={l.n} className={`flex items-baseline gap-3 py-1.5 ${l.planned ? "text-muted" : ""}`}>
          <span aria-hidden="true" className="w-7 shrink-0 text-right font-display text-sm font-extrabold tabular-nums text-muted">
            {l.n}
          </span>
          <span className="min-w-0 flex-1 text-[15px] leading-snug [overflow-wrap:anywhere]">{l.title}</span>
          {l.planned && <span className="shrink-0 text-xs">coming soon</span>}
        </li>
      ))}
    </ol>
  );
}
