import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { stripGlosses } from "../../core/gloss";
import { GlossList } from "../components/GlossList";
import type { CompleteResult, TopicDetail } from "../../core/types";
import { api, ApiError, AuthExpiredError } from "../api";
import { BackLink } from "../components/BackLink";
import { CheckIcon } from "../components/icons";
import { Backlinks } from "../components/Backlinks";
import { Markdown } from "../components/Markdown";
import { DictateField } from "../components/MicButton";
import { notifyError } from "../errors";
import { completeMessage, draftKey, parseDraft, preAnswersComplete, reanswerDraftKey } from "../lesson";
import { useLessonRender } from "../useLessonRender";

const JA = /[\u3040-\u30ff\u3400-\u9fff]/;

type Load = { state: "loading" } | { state: "ok"; detail: TopicDetail } | { state: "missing" } | { state: "error" };

/**
 * Answer-first lesson (FR3): type an answer to every pre-question → "Submit & read" unlocks the lesson body,
 * with the answers kept above it for comparison → "Mark as done" introduces the topic's cards into FSRS.
 */
export function Lesson() {
  const { id = "" } = useParams();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    setLoad({ state: "loading" });
    api<TopicDetail>(`/api/topics/${encodeURIComponent(id)}`).then(
      (detail) => {
        if (!stale) setLoad({ state: "ok", detail });
      },
      (e: unknown) => {
        if (stale) return;
        if (e instanceof ApiError && e.status === 404) {
          setLoad({ state: "missing" });
          return;
        }
        notifyError(e);
        setLoad({ state: "error" });
      },
    );
    return () => {
      stale = true;
    };
  }, [id, attempt]);

  if (load.state === "loading") return <Skeleton />;
  if (load.state === "missing") {
    return <Message text="This lesson doesn't exist." />;
  }
  if (load.state === "error") {
    return (
      <Message text="Couldn't load this lesson.">
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="btn-primary mt-3">
          Try again
        </button>
      </Message>
    );
  }

  const { detail } = load;
  const started = detail.lessonMd !== null && !!detail.progress?.startedAt;

  return (
    <article>
      <BackLink />
      <div className="paper -mx-1 px-4 pb-8 pt-6 sm:mx-0 sm:px-8 md:px-12 md:pb-12 md:pt-10">
        <header className="mb-7">
          <p className="text-[13px] font-semibold text-done-text">{detail.topic.domainName}</p>
          <h1
            lang={JA.test(detail.topic.title) ? "ja" : undefined}
            className="mt-1 text-[28px] font-extrabold leading-[1.15] tracking-[-0.02em] [overflow-wrap:anywhere] md:text-[36px]"
          >
            {detail.topic.title}
          </h1>
        </header>

        {started ? (
          <Reading detail={detail} onSaved={(d) => setLoad({ state: "ok", detail: d })} />
        ) : (
          <PreQuestions key={detail.topic.id} detail={detail} onStarted={(d) => setLoad({ state: "ok", detail: d })} />
        )}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Phase 1: pre-questions
// ---------------------------------------------------------------------------

function readDraft(topicId: string, count: number): string[] {
  try {
    return parseDraft(localStorage.getItem(draftKey(topicId)), count);
  } catch {
    return parseDraft(null, count);
  }
}

function writeDraft(topicId: string, answers: string[]): void {
  try {
    if (answers.some((a) => a !== "")) localStorage.setItem(draftKey(topicId), JSON.stringify(answers));
    else localStorage.removeItem(draftKey(topicId));
  } catch {
    // storage unavailable (private mode, quota): drafts are a convenience only
  }
}

function PreQuestions({ detail, onStarted }: { detail: TopicDetail; onStarted: (d: TopicDetail) => void }) {
  const topicId = detail.topic.id;
  const count = detail.preQuestions.length;
  const [answers, setAnswers] = useState(() => readDraft(topicId, count));
  const [pending, setPending] = useState(false);
  const [rejected, setRejected] = useState(false);
  const first = useRef<HTMLTextAreaElement>(null);

  const ready = preAnswersComplete(answers, count);

  function update(i: number, value: string) {
    const next = answers.map((a, j) => (j === i ? value : a));
    setAnswers(next);
    setRejected(false);
    writeDraft(topicId, next);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || pending) return;
    setPending(true);
    setRejected(false);
    try {
      const d = await api<TopicDetail>(`/api/topics/${encodeURIComponent(topicId)}/start`, {
        method: "POST",
        json: { preAnswers: answers.map((a) => a.trim()) },
      });
      try {
        localStorage.removeItem(draftKey(topicId));
      } catch {
        // ignore
      }
      onStarted(d);
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (err instanceof ApiError && !(err instanceof AuthExpiredError) && err.message === "pre_answers_required") {
        setRejected(true);
        first.current?.focus();
      } else {
        notifyError(err);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      <div className="mb-6 rounded-[14px_18px_16px_12px] bg-done-soft px-4 py-3 text-sm">
        <p className="font-semibold text-done-text">Answer first, then read</p>
        <p className="mt-0.5 text-ink">
          Write what you know right now. Wrong answers are fine. The lesson opens once you submit.
        </p>
      </div>

      <ol className="flex flex-col gap-5">
        {detail.preQuestions.map((q, i) => {
          const fieldId = `pre-answer-${i}`;
          return (
            <li key={i}>
              <label htmlFor={fieldId} className="mb-2 flex gap-2 text-[15px] font-medium leading-snug">
                <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-2 font-display text-xs font-bold tabular-nums text-muted">
                  {i + 1}
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{stripGlosses(q)}</span>
              </label>
              <GlossList sources={[q]} className="mb-2" />
              <textarea
                id={fieldId}
                ref={i === 0 ? first : undefined}
                value={answers[i] ?? ""}
                onChange={(e) => update(i, e.target.value)}
                rows={4}
                placeholder="Your answer…"
                aria-invalid={rejected && !(answers[i] ?? "").trim() ? true : undefined}
                className="field min-h-28 resize-y px-3.5 py-3 text-base leading-relaxed"
              />
              <div className="mt-2">
                <DictateField value={answers[i] ?? ""} onText={(text) => update(i, text)} disabled={pending} />
              </div>
            </li>
          );
        })}
      </ol>

      {rejected && (
        <p role="alert" className="mt-4 rounded-xl border border-warn/30 bg-warn-soft px-3.5 py-2.5 text-sm text-warn">
          Answer every question before reading the lesson.
        </p>
      )}

      <button
        type="submit"
        disabled={!ready || pending}
        className="btn-primary mt-7 min-h-12 w-full"
      >
        {pending ? "Submitting…" : "Submit & read"}
      </button>
      {!ready && count > 0 && (
        <p className="mt-2 text-center text-xs text-muted">Answer {count > 1 ? `all ${count} questions` : "the question"} to open the lesson.</p>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Phase 2: reading + complete
// ---------------------------------------------------------------------------

function Reading({ detail, onSaved }: { detail: TopicDetail; onSaved: (d: TopicDetail) => void }) {
  const completed = !!detail.progress?.completedAt;
  const answers = detail.progress?.preAnswers ?? [];
  const render = useLessonRender();

  return (
    <>
      {detail.preQuestions.length > 0 && (
        <details open className="group slab-recess mb-8">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            Your answers before reading
            <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-180">
              ▾
            </span>
          </summary>
          <ol className="flex flex-col gap-4 border-t border-line/70 px-4 py-4">
            {detail.preQuestions.map((q, i) => (
              <li key={i} className="text-sm">
                <p className="font-medium text-muted [overflow-wrap:anywhere]">
                  {i + 1}. {stripGlosses(q)}
                </p>
                <GlossList sources={[q]} className="mt-1.5" />
                <p className="mt-1.5 whitespace-pre-wrap border-l-2 border-done pl-3 leading-relaxed [overflow-wrap:anywhere]">
                  {answers[i] ?? "—"}
                </p>
              </li>
            ))}
          </ol>
        </details>
      )}

      <Markdown source={detail.lessonMd ?? ""} render={render} />

      <Backlinks links={detail.backlinks} />

      {detail.preQuestions.length > 0 && <AnswerAgain key={detail.topic.id} detail={detail} onSaved={onSaved} />}

      <div className="mt-10 border-t border-line pt-6">
        {completed ? (
          <div role="status" className="btn-done min-h-12 w-full">
            <CheckIcon width={18} height={18} />
            Done
          </div>
        ) : (
          <CompleteButton topicId={detail.topic.id} />
        )}
      </div>
    </>
  );
}

/**
 * The pre-questions again, after reading: each shows the first answer (never changed) above a box for a new one.
 * Optional and editable; saved answers come back on the next visit. Unsaved typing is kept as a local draft.
 */
function AnswerAgain({ detail, onSaved }: { detail: TopicDetail; onSaved: (d: TopicDetail) => void }) {
  const topicId = detail.topic.id;
  const count = detail.preQuestions.length;
  const key = reanswerDraftKey(topicId);
  const saved = detail.progress?.postAnswers ?? null;
  const before = detail.progress?.preAnswers ?? [];
  const [answers, setAnswers] = useState<string[]>(() => {
    try {
      const draft = localStorage.getItem(key);
      if (draft) return parseDraft(draft, count);
    } catch {
      // storage unavailable: start from the saved answers
    }
    return parseDraft(saved ? JSON.stringify(saved) : null, count);
  });
  const [pending, setPending] = useState(false);
  const dirty = answers.some((a, i) => a.trim() !== (saved?.[i] ?? ""));
  const canSave = dirty && answers.some((a) => a.trim() !== "");

  function update(i: number, value: string) {
    const next = answers.map((a, j) => (j === i ? value : a));
    setAnswers(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // drafts are a convenience only
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!canSave || pending) return;
    setPending(true);
    try {
      const d = await api<TopicDetail>(`/api/topics/${encodeURIComponent(topicId)}/reanswer`, {
        method: "PUT",
        json: { answers: answers.map((a) => a.trim()) },
      });
      try {
        localStorage.removeItem(key);
      } catch {
        // ignore
      }
      setAnswers(parseDraft(JSON.stringify(d.progress?.postAnswers ?? []), count));
      onSaved(d);
      toast.success("Answers saved");
    } catch (err) {
      notifyError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} noValidate className="slab-recess mt-10 px-4 py-5">
      <h2 className="text-base font-bold">Answer again</h2>
      <p className="mt-1 text-sm text-muted">
        Now that you've read it, answer the same questions again and compare with what you wrote before.
      </p>
      <ol className="mt-5 flex flex-col gap-6">
        {detail.preQuestions.map((q, i) => {
          const fieldId = `re-answer-${i}`;
          return (
            <li key={i} className="text-sm">
              <label htmlFor={fieldId} className="font-medium [overflow-wrap:anywhere]">
                {i + 1}. {stripGlosses(q)}
              </label>
              <p className="mt-2 text-xs font-semibold text-muted">Before reading</p>
              <p className="mt-1 whitespace-pre-wrap border-l-2 border-line pl-3 leading-relaxed text-muted [overflow-wrap:anywhere]">
                {before[i] ?? "—"}
              </p>
              <textarea
                id={fieldId}
                value={answers[i] ?? ""}
                onChange={(e) => update(i, e.target.value)}
                rows={3}
                placeholder="Your answer now…"
                className="field mt-3 min-h-24 resize-y px-3.5 py-3 text-base leading-relaxed"
              />
              <div className="mt-2">
                <DictateField value={answers[i] ?? ""} onText={(text) => update(i, text)} disabled={pending} />
              </div>
            </li>
          );
        })}
      </ol>
      <button type="submit" disabled={!canSave || pending} className="btn-primary mt-5 min-h-11 w-full">
        {pending ? "Saving…" : saved && !dirty ? "Answers saved" : "Save answers"}
      </button>
    </form>
  );
}

function CompleteButton({ topicId }: { topicId: string }) {
  const [pending, setPending] = useState(false);
  const navigate = useNavigate();

  async function complete() {
    if (pending) return;
    setPending(true);
    try {
      const result = await api<CompleteResult>(`/api/topics/${encodeURIComponent(topicId)}/complete`, { method: "POST" });
      toast.success(completeMessage(result));
      void navigate("/");
    } catch (e) {
      notifyError(e);
      setPending(false);
    }
  }

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => void complete()}
      className="btn-primary min-h-12 w-full"
    >
      {pending ? "Saving…" : "Mark as done"}
    </button>
  );
}

// ---------------------------------------------------------------------------

function Message({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <section>
      <BackLink />
      <div className="slab px-4 py-6 text-center">
        <p className="text-sm text-muted">{text}</p>
        {children}
      </div>
    </section>
  );
}

function Skeleton() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="mb-1 h-11 w-24" />
      <div className="paper h-[60vh] animate-pulse px-4 pt-6">
        <div className="mb-2 h-3 w-20 rounded bg-surface-2" />
        <div className="h-8 w-3/4 rounded-lg bg-surface-2" />
      </div>
    </div>
  );
}
