import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import type { AuthoredLessonDetail, AuthoringOverview, LessonCard, LessonQuestion } from "../../core/authoring";
import { api, ApiError } from "../api";
import { HistoryBackLink } from "../components/BackLink";
import { ConfirmSheet, type Confirm } from "../components/ConfirmSheet";
import { GlossList } from "../components/GlossList";
import { CheckIcon } from "../components/icons";
import { InlineMarkdown, Markdown } from "../components/Markdown";
import { publishLessons } from "../components/publish";
import { DraftChanged, PublishProblems } from "../components/PublishProblems";
import { notifyError } from "../errors";
import { lessonToHtml, markdownToHtml } from "../lesson";
import { LessonLinkContext } from "../lessonLinks";
import { clozeRevealedHtml } from "../lib/cloze";
import { lessonTitles, publishRequest, safeSourceUrl, staleIds, type LessonProblems } from "../lib/courses";
import "../styles/courses.css";
import { useApiQuery } from "../useApi";

const JA = /[぀-ヿ㐀-鿿]/;
const langOf = (s: string) => (JA.test(s) ? "ja" : undefined);

type Load = { state: "loading" } | { state: "ok"; detail: AuthoredLessonDetail } | { state: "missing" } | { state: "error" };

/** /courses/:lessonId: everything that will be learned, read-only, with the answers, before it is published. */
export function CoursePreview() {
  const { lessonId = "" } = useParams();
  // Keyed: a link to a sibling lesson starts from a clean slate.
  return <Preview key={lessonId} id={lessonId} />;
}

function Preview({ id }: { id: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });

  const fetchDetail = useCallback(async () => {
    try {
      const detail = await api<AuthoredLessonDetail>(`/api/authoring/lessons/${encodeURIComponent(id)}`);
      setLoad({ state: "ok", detail });
      return detail;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return setLoad({ state: "missing" });
      notifyError(e);
      setLoad({ state: "error" });
    }
  }, [id]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
    void fetchDetail();
  }, [fetchDetail]);

  return (
    <article>
      <HistoryBackLink to="/courses" label="Your courses" />
      {load.state === "loading" ? (
        <div className="paper h-[60vh] animate-pulse" aria-busy="true" aria-label="Loading" />
      ) : load.state === "ok" ? (
        <Sheet detail={load.detail} reload={fetchDetail} />
      ) : (
        <div className="slab px-4 py-6 text-center">
          <p className="text-sm text-muted">{load.state === "missing" ? "This lesson isn't in your courses." : "Couldn't load this lesson."}</p>
          {load.state === "error" && (
            <button type="button" onClick={() => void fetchDetail()} className="btn-primary mt-3">
              Try again
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function Sheet({ detail, reload }: { detail: AuthoredLessonDetail; reload: () => Promise<AuthoredLessonDetail | void> }) {
  const { lesson, state, id } = detail;
  const navigate = useNavigate();
  const overview = useApiQuery<AuthoringOverview>("/api/authoring");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [problems, setProblems] = useState<LessonProblems[] | null>(null);
  const [changed, setChanged] = useState<string[] | null>(null);
  const titles = useMemo(() => lessonTitles(overview.data).set(id, lesson.title), [overview.data, id, lesson.title]);
  // [[links]] go to the author's own lessons, drafts included: the Library would not have those yet.
  const render = useCallback(
    (source: string) =>
      lessonToHtml(source, { resolveTopic: (t) => (titles.has(t) ? { title: titles.get(t)! } : null) }),
    [titles],
  );
  const openLesson = useCallback((t: string) => void navigate(`/courses/${encodeURIComponent(t)}`), [navigate]);

  async function publish() {
    if (busy) return;
    setBusy(true);
    setProblems(null);
    setChanged(null);
    // The version on screen, never one fetched just now: publishing means "I read this".
    const sent = publishRequest([detail]);
    const result = await publishLessons(sent);
    const now = await reload();
    if (!result.ok) {
      if (now && staleIds(sent, [now]).length > 0) setChanged([now.lesson.title]);
      else setProblems(result.problems);
    }
    setBusy(false);
  }

  async function remove(path: string, done: string, after: () => unknown) {
    try {
      await api(path, { method: "DELETE" });
      toast.success(done);
      await after();
    } catch (e) {
      notifyError(e);
    }
  }
  const course = overview.data?.courses.find((c) => c.id === detail.courseId);
  const leave = () => navigate(`/courses/c/${encodeURIComponent(detail.courseId)}`, { replace: true });

  const askDiscard = () =>
    setConfirm({
      title: state === "edited" ? "Discard these changes?" : "Discard this draft?",
      text:
        state === "edited"
          ? "The published version stays as it is. The changes your AI made can't be brought back."
          : "The draft your AI wrote is deleted and can't be brought back.",
      action: state === "edited" ? "Discard changes" : "Discard draft",
      run: () => remove(`/api/authoring/drafts/${encodeURIComponent(id)}`, "Draft discarded", state === "edited" ? reload : leave),
    });

  const askRemove = () =>
    setConfirm({
      title: `Remove "${lesson.title}"?`,
      text: `Its cards leave your review schedule; your review history is kept.${course && course.learners > 0 ? " It goes for everyone studying this course too." : ""}${state === "edited" ? " The unpublished changes are deleted too." : ""}`,
      action: "Remove lesson",
      run: () => remove(`/api/authoring/lessons/${encodeURIComponent(id)}`, "Lesson removed", leave),
    });

  return (
    <LessonLinkContext.Provider value={openLesson}>
      {changed && <DraftChanged names={changed} />}
      {problems && <PublishProblems problems={problems} titles={titles} />}

      <div className="paper -mx-1 px-4 pb-8 pt-6 sm:mx-0 sm:px-8 md:px-12 md:pb-12 md:pt-10">
        <header className="mb-6">
          <p className="text-[13px] font-semibold text-done-text [overflow-wrap:anywhere]">
            {detail.courseName}
            {lesson.section && ` · ${lesson.section}`}
          </p>
          <h1
            lang={langOf(lesson.title)}
            className="mt-1 text-[28px] font-extrabold leading-[1.15] tracking-[-0.02em] [overflow-wrap:anywhere] md:text-[36px]"
          >
            {lesson.title}
          </h1>
          <p className="mt-2 text-sm text-muted">
            {state === "draft" && "Draft. Nothing here is in your schedule yet."}
            {state === "live" && "Live. This is what you are studying."}
            {state === "edited" && "Edited. Publishing replaces the live version; cards you kept keep their review history."}
          </p>
        </header>

        {state !== "live" && (
          <p className="mb-7 rounded-[14px_18px_16px_12px] bg-warn-soft px-4 py-3 text-sm font-semibold text-warn">
            Your AI wrote this. Check the facts before you publish.
          </p>
        )}

        {lesson.preQuestions.length > 0 && (
          <Part title="Before reading">
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-[15px] leading-relaxed">
              {lesson.preQuestions.map((q, i) => (
                <li key={i}>
                  <Markdown source={q} render={markdownToHtml} className="card-face card-face-sm" />
                </li>
              ))}
            </ol>
          </Part>
        )}

        <Markdown source={lesson.body} render={render} />

        <Part title={`Cards (${lesson.cards.length})`} ruled>
          <ul className="flex flex-col gap-3">
            {lesson.cards.map((c) => (
              <Card key={c.ref} card={c} />
            ))}
          </ul>
        </Part>

        <Part title={`Test questions (${lesson.questions.length})`} ruled>
          <ol className="flex flex-col gap-3">
            {lesson.questions.map((q, i) => (
              <Question key={q.ref} q={q} n={i + 1} />
            ))}
          </ol>
        </Part>

        {lesson.sources.length > 0 && (
          <Part title="Sources" ruled>
            <ul className="flex flex-col">
              {lesson.sources.map((s, i) => {
                const url = safeSourceUrl(s);
                return (
                  <li key={i} className="py-1.5 text-sm [overflow-wrap:anywhere]">
                    {url ? (
                      <a href={url} target="_blank" rel="noopener noreferrer" className="text-info underline underline-offset-[0.2em]">
                        {s}
                      </a>
                    ) : (
                      s
                    )}
                  </li>
                );
              })}
            </ul>
          </Part>
        )}
      </div>

      {state !== "live" && (
        <div className="course-actions mt-3">
          <div className="slab flex gap-2 p-2">
            <button type="button" disabled={busy} onClick={askDiscard} className="btn-quiet flex-1">
              {state === "edited" ? "Discard changes" : "Discard draft"}
            </button>
            <button type="button" disabled={busy} onClick={() => void publish()} className="btn-primary flex-1">
              {busy ? "Publishing…" : "Publish"}
            </button>
          </div>
        </div>
      )}
      {state !== "draft" && (
        <div className="mt-4 text-center">
          <button type="button" onClick={askRemove} className="btn-quiet text-muted!">
            Remove lesson
          </button>
        </div>
      )}

      <ConfirmSheet confirm={confirm} onClose={() => setConfirm(null)} />
    </LessonLinkContext.Provider>
  );
}

function Part({ title, ruled = false, children }: { title: string; ruled?: boolean; children: ReactNode }) {
  return (
    <section className={ruled ? "mt-10 border-t border-line pt-6" : "mb-8 border-b border-line pb-6"}>
      <h2 className="mb-3 text-lg font-bold tracking-[-0.01em]">{title}</h2>
      {children}
    </section>
  );
}

const KIND = { qa: "Question and answer", cloze: "Fill the gap", produce: "Say or write it" } as const;

function Card({ card }: { card: LessonCard }) {
  return (
    <li className="slab px-4 py-3.5">
      <p className="mb-1.5 text-xs font-semibold text-muted">{KIND[card.kind]}</p>
      <Markdown
        source={card.front}
        render={card.kind === "cloze" ? clozeRevealedHtml : markdownToHtml}
        lang={langOf(card.front)}
        className="card-face card-face-sm font-medium"
      />
      <div className="mt-2.5 border-t border-line/70 pt-2.5">
        <Markdown source={card.back} render={markdownToHtml} lang={langOf(card.back)} className="card-face card-face-sm" />
        <GlossList sources={[card.front, card.back]} className="mt-2" />
      </div>
      {card.extra && <Markdown source={card.extra} render={markdownToHtml} className="card-face-small mt-2 text-xs! leading-relaxed!" />}
    </li>
  );
}

function Question({ q, n }: { q: LessonQuestion; n: number }) {
  return (
    <li className="slab px-4 py-3.5">
      <p className="mb-1.5 text-xs font-semibold text-muted">
        {n}. {q.kind === "mcq" ? "Multiple choice" : "Free answer"}
      </p>
      <Markdown source={q.prompt} render={markdownToHtml} lang={langOf(q.prompt)} className="card-face card-face-sm font-medium" />
      {q.kind === "mcq" ? (
        <>
          <ul className="mt-3 flex flex-col gap-1.5">
            {q.choices.map((choice, i) => {
              const right = i === q.answerIndex;
              return (
                <li
                  key={i}
                  className={`flex items-start gap-2 rounded-[10px_12px_11px_9px] px-3 py-2 text-sm [overflow-wrap:anywhere] ${right ? "bg-done-soft font-semibold" : "bg-surface-2"}`}
                >
                  <span className="min-w-0 flex-1">
                    <InlineMarkdown source={choice} lang={langOf(choice)} />
                  </span>
                  {right && (
                    <span className="flex shrink-0 items-center gap-1 text-done-text">
                      <CheckIcon width={16} height={16} />
                      Correct
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <Markdown source={q.explanation} render={markdownToHtml} lang={langOf(q.explanation)} className="card-face card-face-sm mt-3" />
        </>
      ) : (
        <>
          <p className="mt-3 text-xs font-semibold text-done-text">Model answer</p>
          <Markdown source={q.modelAnswer} render={markdownToHtml} lang={langOf(q.modelAnswer)} className="card-face card-face-sm mt-1" />
          <p className="mt-3 text-xs font-semibold text-muted">Marked on</p>
          <ul className="mt-1 list-disc pl-5 text-sm leading-relaxed [overflow-wrap:anywhere]">
            {q.rubric.map((r, i) => (
              <li key={i}>
                <InlineMarkdown source={r} />
              </li>
            ))}
          </ul>
        </>
      )}
    </li>
  );
}
