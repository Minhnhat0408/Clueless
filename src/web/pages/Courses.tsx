import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import type { AuthoredCourse, AuthoredLesson, AuthoringOverview } from "../../core/authoring";
import { api } from "../api";
import { HistoryBackLink } from "../components/BackLink";
import { ConfirmSheet, type Confirm } from "../components/ConfirmSheet";
import { publishLessons } from "../components/publish";
import { DraftChanged, PublishProblems } from "../components/PublishProblems";
import { notifyError } from "../errors";
import { lessonTitles, MAX_PUBLISH, publishableIds, publishRequest, staleIds, type LessonProblems } from "../lib/courses";
import "../styles/courses.css";
import { useApiQuery } from "../useApi";

const href = (id: string) => `/courses/${encodeURIComponent(id)}`;
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const STATE = { draft: "Draft", live: "Live", edited: "Edited" } as const;

/** Every course the learner's AI wrote: what is live, what is still a draft. Publishing happens only here. */
export function Courses() {
  const { data, loading, reload } = useApiQuery<AuthoringOverview>("/api/authoring");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<LessonProblems[] | null>(null);
  const [changed, setChanged] = useState<string[] | null>(null);
  const [settled, setSettled] = useState<ReadonlySet<string>>(() => new Set());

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

  async function remove(path: string, done: string) {
    try {
      await api(path, { method: "DELETE" });
      toast.success(done);
      setProblems(null);
      await reload();
    } catch (e) {
      notifyError(e);
    }
  }

  const askRemoveCourse = (c: AuthoredCourse) =>
    setConfirm({
      title: `Remove "${c.name}"?`,
      text: "Every lesson in it goes, drafts included. Its cards leave your review schedule; your review history is kept.",
      action: "Remove course",
      run: () => remove(`/api/authoring/courses/${encodeURIComponent(c.id)}`, "Course removed"),
    });

  const askRemoveLesson = (l: AuthoredLesson) =>
    setConfirm({
      title: `Remove "${l.title}"?`,
      text: `Its cards leave your review schedule; your review history is kept.${l.state === "edited" ? " The unpublished changes are deleted too." : ""}`,
      action: "Remove lesson",
      run: () => remove(`/api/authoring/lessons/${encodeURIComponent(l.id)}`, "Lesson removed"),
    });

  return (
    <section>
      <HistoryBackLink to="/settings" label="Settings" />
      <h1 className="mb-5 text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Your courses</h1>

      {changed && <DraftChanged names={changed} />}
      {problems && <PublishProblems problems={problems} titles={lessonTitles(data)} />}

      {!data ? (
        loading ? (
          <div className="flex flex-col gap-2.5" aria-busy="true" aria-label="Loading">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 animate-pulse rounded-[20px_30px_26px_16px] bg-surface-2/60" />
            ))}
          </div>
        ) : (
          <div className="slab px-4 py-6 text-center">
            <p className="text-sm text-muted">Couldn't load your courses.</p>
            <button type="button" onClick={() => void reload()} className="btn-primary mt-3">
              Try again
            </button>
          </div>
        )
      ) : data.courses.length === 0 ? (
        <Empty />
      ) : (
        <div className="flex flex-col gap-10">
          {data.courses.map((course) => {
            const waiting = publishableIds(course);
            const live = course.lessons.filter((l) => l.state !== "draft").length;
            return (
              <section key={course.id} aria-labelledby={`course-${course.id}`}>
                <h2 id={`course-${course.id}`} className="text-xl font-bold tracking-[-0.01em] [overflow-wrap:anywhere]">
                  {course.name}
                </h2>
                <p className="mt-0.5 text-sm text-muted">
                  {course.lessons.length === 0 ? "No lessons yet. Ask your AI to write one." : [live > 0 && `${live} live`, waiting.length > 0 && `${waiting.length} waiting to publish`].filter(Boolean).join(" · ")}
                </p>
                <ol className="lib-stones mt-3 flex flex-col gap-2.5">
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
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
                            <p className="text-[13px] text-muted">
                              <span className={`font-semibold ${l.state === "edited" ? "text-accent-text" : "text-ink"}`}>
                                {l.state === "edited" && <span aria-hidden="true" className="course-dot" />}
                                {STATE[l.state]}
                              </span>
                              {` · ${count(l.cards, "card")} · ${count(l.questions, "question")}`}
                            </p>
                            {l.state === "live" && <RemoveButton onClick={() => askRemoveLesson(l)} />}
                          </div>
                          {l.state !== "live" && (
                            <div className="relative z-10 mt-2 flex flex-wrap items-center justify-between gap-2">
                              <button type="button" disabled={busy} onClick={() => void publish([l])} className="btn-quiet">
                                {l.state === "edited" ? "Publish changes" : "Publish"}
                              </button>
                              {l.state === "edited" && <RemoveButton onClick={() => askRemoveLesson(l)} />}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  {waiting.length > 1 ? (
                    <button type="button" disabled={busy} onClick={() => void publish(course.lessons.filter((l) => waiting.slice(0, MAX_PUBLISH).includes(l.id)))} className="btn-primary">
                      {busy
                        ? "Publishing…"
                        : waiting.length > MAX_PUBLISH
                          ? `Publish the next ${MAX_PUBLISH} drafts`
                          : `Publish all ${waiting.length} drafts`}
                    </button>
                  ) : (
                    <span />
                  )}
                  <button type="button" onClick={() => askRemoveCourse(course)} className="min-h-11 rounded-xl px-2 text-sm font-medium text-muted hover:text-danger">
                    Remove course
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      )}

      <ConfirmSheet confirm={confirm} onClose={() => setConfirm(null)} />
    </section>
  );
}

/** Above the stretched lesson link, so it takes its own tap. */
function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="relative z-10 -my-1 ml-auto min-h-11 rounded-xl px-2 text-sm font-medium text-muted hover:text-danger">
      Remove
    </button>
  );
}

function Empty() {
  return (
    <div className="slab grain px-4 py-6 sm:px-6">
      <svg className="course-water relative mx-auto block" width="160" height="62" viewBox="0 0 160 62" aria-hidden="true">
        <ellipse className="course-water-ring" cx="80" cy="34" rx="62" ry="22" />
        <ellipse className="course-water-ring" cx="80" cy="34" rx="62" ry="22" />
        <ellipse cx="80" cy="31" rx="30" ry="11" strokeDasharray="5 5" />
      </svg>
      <h2 className="relative mt-3 text-center text-lg font-bold">No courses yet</h2>
      <ol className="relative mx-auto mt-3 flex max-w-sm list-decimal flex-col gap-1.5 pl-5 text-sm text-muted">
        <li>Connect your own AI to Clueless.</li>
        <li>Ask it to plan a course and write the lessons.</li>
        <li>Read each draft here, then publish it to start studying.</li>
      </ol>
      <div className="relative mt-5 text-center">
        <Link to="/settings#courses" className="btn-primary">
          Connect your AI
        </Link>
      </div>
    </div>
  );
}
