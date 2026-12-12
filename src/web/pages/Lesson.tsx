import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import type { CompleteResult, LibraryResponse, TopicDetail } from "../../core/types";
import { api, ApiError, AuthExpiredError } from "../api";
import { BackLink } from "../components/BackLink";
import { CheckIcon } from "../components/icons";
import { Markdown } from "../components/Markdown";
import { notifyError } from "../errors";
import { completeMessage, draftKey, lessonToHtml, parseDraft, preAnswersComplete } from "../lesson";
import { useApiQuery } from "../useApi";

const JA = /[\u3040-\u30ff\u3400-\u9fff]/;

type Load = { state: "loading" } | { state: "ok"; detail: TopicDetail } | { state: "missing" } | { state: "error" };

/**
 * Answer-first lesson (FR3): type an answer to every pre-question → "Nộp & đọc bài" unlocks the lesson body,
 * with the answers kept above it for comparison → "Hoàn thành" introduces the topic's cards into FSRS.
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
    return <Message text="Không tìm thấy bài học này." />;
  }
  if (load.state === "error") {
    return (
      <Message text="Không tải được bài học.">
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="btn-primary mt-3">
          Thử lại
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
          <Reading detail={detail} />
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
        <p className="font-semibold text-done-text">Trả lời trước, đọc sau</p>
        <p className="mt-0.5 text-ink">
          Tự viết câu trả lời theo hiểu biết hiện tại — sai cũng được. Bài học mở ra sau khi bạn nộp.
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
                <span className="min-w-0 [overflow-wrap:anywhere]">{q}</span>
              </label>
              <textarea
                id={fieldId}
                ref={i === 0 ? first : undefined}
                value={answers[i] ?? ""}
                onChange={(e) => update(i, e.target.value)}
                rows={4}
                placeholder="Câu trả lời của bạn…"
                aria-invalid={rejected && !(answers[i] ?? "").trim() ? true : undefined}
                className="field min-h-28 resize-y px-3.5 py-3 text-base leading-relaxed"
              />
            </li>
          );
        })}
      </ol>

      {rejected && (
        <p role="alert" className="mt-4 rounded-xl border border-warn/30 bg-warn-soft px-3.5 py-2.5 text-sm text-warn">
          Cần trả lời đủ mọi câu hỏi trước khi đọc bài.
        </p>
      )}

      <button
        type="submit"
        disabled={!ready || pending}
        className="btn-primary mt-7 min-h-12 w-full"
      >
        {pending ? "Đang nộp…" : "Nộp & đọc bài"}
      </button>
      {!ready && count > 0 && (
        <p className="mt-2 text-center text-xs text-muted">Trả lời hết {count > 1 ? `${count} câu` : "câu hỏi"} để mở bài.</p>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Phase 2: reading + complete
// ---------------------------------------------------------------------------

function Reading({ detail }: { detail: TopicDetail }) {
  const completed = !!detail.progress?.completedAt;
  const answers = detail.progress?.preAnswers ?? [];
  // Wikilinks resolve against the library; until it loads (or if it fails) they show as plain text.
  const { data: library } = useApiQuery<LibraryResponse>("/api/library");
  const render = useMemo(() => {
    const titles = new Map<string, string>();
    for (const t of library?.tracks ?? []) for (const d of t.domains) for (const topic of d.topics) titles.set(topic.id, topic.title);
    return (source: string) => lessonToHtml(source, { resolveTopic: (id) => (titles.has(id) ? { title: titles.get(id)! } : null) });
  }, [library]);

  return (
    <>
      {detail.preQuestions.length > 0 && (
        <details open className="group slab-recess mb-8">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            Câu trả lời của bạn trước khi đọc
            <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-180">
              ▾
            </span>
          </summary>
          <ol className="flex flex-col gap-4 border-t border-line/70 px-4 py-4">
            {detail.preQuestions.map((q, i) => (
              <li key={i} className="text-sm">
                <p className="font-medium text-muted [overflow-wrap:anywhere]">
                  {i + 1}. {q}
                </p>
                <p className="mt-1.5 whitespace-pre-wrap border-l-2 border-done pl-3 leading-relaxed [overflow-wrap:anywhere]">
                  {answers[i] ?? "—"}
                </p>
              </li>
            ))}
          </ol>
        </details>
      )}

      <Markdown source={detail.lessonMd ?? ""} render={render} />

      {detail.backlinks.length > 0 && (
        <nav aria-labelledby="backlinks-title" className="slab-recess mt-8 px-4 py-3">
          <h2 id="backlinks-title" className="text-sm font-semibold">
            Bài nhắc tới bài này
          </h2>
          <ul className="mt-2 flex flex-col">
            {detail.backlinks.map((b) => (
              <li key={b.id}>
                <Link to={`/library/${encodeURIComponent(b.id)}`} className="flex min-h-11 items-center text-sm text-info underline underline-offset-[0.2em] [overflow-wrap:anywhere]">
                  {b.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <div className="mt-10 border-t border-line pt-6">
        {completed ? (
          <div role="status" className="btn-done min-h-12 w-full">
            <CheckIcon width={18} height={18} />
            Đã hoàn thành
          </div>
        ) : (
          <CompleteButton topicId={detail.topic.id} />
        )}
      </div>
    </>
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
      {pending ? "Đang lưu…" : "Hoàn thành"}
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
    <div aria-busy="true" aria-label="Đang tải">
      <div className="mb-1 h-11 w-24" />
      <div className="paper h-[60vh] animate-pulse px-4 pt-6">
        <div className="mb-2 h-3 w-20 rounded bg-surface-2" />
        <div className="h-8 w-3/4 rounded-lg bg-surface-2" />
      </div>
    </div>
  );
}
