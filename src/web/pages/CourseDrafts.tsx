import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import type { AuthoredCourse, AuthoredLesson, AuthoringOverview } from "../../core/authoring";
import { api } from "../api";
import { HistoryBackLink } from "../components/BackLink";
import { ConfirmSheet, type Confirm } from "../components/ConfirmSheet";
import { CopyButton } from "../components/CopyButton";
import { LoadError, Skeletons } from "../components/CourseBits";
import { ChevronIcon } from "../components/icons";
import { publishLessons } from "../components/publish";
import { DraftChanged, PublishProblems } from "../components/PublishProblems";
import { notifyError } from "../errors";
import { courseLink, learnersText, plural, removeCourseText, SHARED_AS } from "../lib/catalog";
import { lessonTitles, MAX_PUBLISH, publishableIds, publishRequest, staleIds, type LessonProblems } from "../lib/courses";
import "../styles/courses.css";
import { useScrollTop } from "../useScrollTop";
import { useApiQuery } from "../useApi";
import { courseSummary } from "./Courses";

const href = (id: string) => `/courses/${encodeURIComponent(id)}`;
const STATE = { draft: "Draft", live: "Live", edited: "Edited" } as const;

/** /courses/c/:courseId: one course's lessons. Publishing happens here and on a lesson's preview only. */
export function CourseDrafts() {
  const { courseId = "" } = useParams();
  const { data, loading, reload } = useApiQuery<AuthoringOverview>("/api/authoring");
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<LessonProblems[] | null>(null);
  const [changed, setChanged] = useState<string[] | null>(null);
  const [settled, setSettled] = useState<ReadonlySet<string>>(() => new Set());
  const course = data?.courses.find((c) => c.id === courseId);
  useScrollTop();

  async function publish(lessons: AuthoredLesson[]) {
    if (busy) return;
    setBusy(true);
    setProblems(null);
    setChanged(null);
    const sent = publishRequest(lessons);
    const result = await publishLessons(sent);
    // Reload either way: after a refusal it shows whether a draft moved under the reader's feet.
    let now: AuthoringOverview | undefined;
    try {
      now = await api<AuthoringOverview>("/api/authoring");
    } catch {
      // the reload below reports it
    }
    await reload();
    const stale = !result.ok && now ? staleIds(sent, now.courses.flatMap((c) => c.lessons)) : [];
    if (result.ok) setSettled(new Set(sent.map((l) => l.id)));
    else if (stale.length > 0) setChanged(stale.map((id) => lessons.find((l) => l.id === id)?.title ?? id));
    else setProblems(result.problems);
    setBusy(false);
  }

  const askRemoveCourse = (c: AuthoredCourse) =>
    setConfirm({
      title: `Remove "${c.name}"?`,
      text: removeCourseText(c.learners),
      action: "Remove course",
      run: async () => {
        try {
          await api(`/api/authoring/courses/${encodeURIComponent(c.id)}`, { method: "DELETE" });
          toast.success("Course removed");
          await navigate("/courses", { replace: true });
        } catch (e) {
          notifyError(e);
        }
      },
    });

  const waiting = course ? publishableIds(course) : [];
  const share = `/courses/c/${encodeURIComponent(courseId)}/share`;
  const link = course?.slug && course.visibility !== "private" ? courseLink(window.location.origin, course.slug) : null;

  return (
    <section>
      <HistoryBackLink to="/courses" label="Your courses" />
      {!data ? (
        loading ? <Skeletons rows={3} /> : <LoadError text="Couldn't load this course." onRetry={reload} />
      ) : !course ? (
        <p className="slab px-4 py-6 text-center text-sm text-muted">This course isn't in your courses.</p>
      ) : (
        <>
          <h1 className="text-[28px] font-extrabold leading-tight tracking-[-0.02em] [overflow-wrap:anywhere] md:text-[32px]">{course.name}</h1>
          <p className="mb-4 mt-1 text-sm text-muted">
            {courseSummary(course)}
            {(course.visibility !== "private" || course.learners > 0) && `, ${learnersText(course.learners)}`}
          </p>

          <div className="slab mb-4 flex items-center gap-2 py-1.5 pl-4 pr-2">
            <Link to={share} className="flex min-h-12 min-w-0 flex-1 items-center gap-2">
              <span className="min-w-0 leading-snug">
                <span className="block text-[15.5px] font-semibold">Share</span>
                <span className={`block text-[13px] ${course.visibility === "private" ? "text-muted" : "font-semibold text-done-text"}`}>{SHARED_AS[course.visibility]}</span>
              </span>
              {!link && <ChevronIcon className="ml-auto mr-2 shrink-0 text-muted" />}
            </Link>
            {link && <CopyButton text={link} label="Copy link" />}
          </div>

          {changed && <DraftChanged names={changed} />}
          {problems && <PublishProblems problems={problems} titles={lessonTitles(data)} />}

          {waiting.length > 1 && (
            <button type="button" disabled={busy} onClick={() => void publish(course.lessons.filter((l) => waiting.slice(0, MAX_PUBLISH).includes(l.id)))} className="btn-primary mb-4 w-full">
              {busy ? "Publishing…" : waiting.length > MAX_PUBLISH ? `Publish the next ${MAX_PUBLISH} drafts` : `Publish all ${waiting.length} drafts`}
            </button>
          )}
          {course.lessons.length === 0 && <p className="slab-recess px-4 py-5 text-center text-sm text-muted">No lessons yet. Ask your AI to write one.</p>}
          <ol className="lib-stones flex flex-col gap-2.5">
            {course.lessons.map((l) => (
              <li key={l.id}>
                <div className="stone lib-stone course-stone" data-state={l.state} data-settle={settled.has(l.id) ? "" : undefined}>
                  <span aria-hidden="true" className="w-7 shrink-0 text-center font-display text-lg font-extrabold leading-snug tabular-nums text-muted">
                    {String(l.order).padStart(2, "0")}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link to={href(l.id)} className="course-link block text-[15.5px] font-semibold leading-snug [overflow-wrap:anywhere]">
                      {l.title}
                    </Link>
                    <p className="mt-1 text-[13px] text-muted">
                      <span className={`font-semibold ${l.state === "edited" ? "text-accent-text" : "text-ink"}`}>
                        {l.state === "edited" && <span aria-hidden="true" className="course-dot" />}
                        {STATE[l.state]}
                      </span>
                      {`, ${plural(l.cards, "card")}, ${plural(l.questions, "question")}`}
                    </p>
                    {l.state !== "live" && (
                      <div className="relative z-10 mt-2">
                        <button type="button" disabled={busy} onClick={() => void publish([l])} className="btn-quiet">
                          {l.state === "edited" ? "Publish changes" : "Publish"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-8 text-center">
            <button type="button" onClick={() => askRemoveCourse(course)} className="min-h-11 rounded-xl px-3 text-sm font-medium text-muted underline decoration-line underline-offset-[0.25em] hover:text-danger">
              Remove course
            </button>
          </div>
        </>
      )}
      <ConfirmSheet confirm={confirm} onClose={() => setConfirm(null)} />
    </section>
  );
}
