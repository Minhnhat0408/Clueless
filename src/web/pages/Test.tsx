import { useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import type { AnswerResult, FreeAnswerResult, GradeInput, McqAnswerResult, Score, TestQuestion } from "../../core/types";
import { api } from "../api";
import { CheckIcon } from "../components/icons";
import { InlineMarkdown, Markdown } from "../components/Markdown";
import { markdownToHtml } from "../lesson";
import { gradeChoice, MAX_ANSWER, pastePreview, shuffledOrder, testErrorAction } from "../lib/test";
import { useApiQuery } from "../useApi";

/**
 * Daily test (FR5): one question at a time. mcq choices are shuffled per presentation and the ORIGINAL index is
 * posted back. Free answers get a copy-paste grading prompt for Claude; the user pastes Claude's
 * `SCORE: n/3 · thiếu: …` line back (live-parsed) or self-grades 0–3.
 */
export function Test() {
  const { data, error, loading, reload } = useApiQuery<TestQuestion[]>("/api/test/today");
  // Snapshot of the first successful load: later refetches must not reshuffle the running test.
  const [questions, setQuestions] = useState<TestQuestion[] | null>(null);
  if (data && questions === null) setQuestions(data);

  return (
    <section>
      <h1 className="mb-4 text-[28px] font-semibold leading-tight tracking-tight">Test hằng ngày</h1>
      {questions ? (
        questions.length === 0 ? (
          <EndScreen title="Không còn câu test nào hôm nay" note="Câu hỏi đến từ các bài đã học xong từ hôm trước." />
        ) : (
          <Runner questions={questions} />
        )
      ) : loading ? (
        <div className="h-64 animate-pulse rounded-2xl border border-line bg-surface" aria-busy="true" aria-label="Đang tải" />
      ) : error ? (
        <div className="rounded-2xl border border-line bg-surface px-4 py-6 text-center">
          <p className="text-sm text-muted">Không tải được câu test.</p>
          <button
            type="button"
            onClick={() => void reload()}
            className="mt-3 min-h-11 rounded-xl bg-accent px-5 text-sm font-semibold text-accent-ink"
          >
            Thử lại
          </button>
        </div>
      ) : null}
    </section>
  );
}

function Runner({ questions }: { questions: TestQuestion[] }) {
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState(0);

  if (index >= questions.length) {
    return <EndScreen title="Xong test hôm nay" note={`Đã làm ${done}/${questions.length} câu.`} />;
  }
  const q = questions[index]!;
  return (
    <>
      <div className="mb-4">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="min-w-0 truncate text-muted">{q.topicTitle}</span>
          <span className="shrink-0 font-semibold tabular-nums">
            <span className="sr-only">Câu </span>
            {index + 1}/{questions.length}
          </span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
          <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${(index / questions.length) * 100}%` }} />
        </div>
      </div>
      {/* key: a fresh presentation (shuffle + attempt id) per question */}
      <QuestionView
        key={q.questionId}
        q={q}
        last={index === questions.length - 1}
        onNext={(answered) => {
          if (answered) setDone((n) => n + 1);
          setIndex((i) => i + 1);
        }}
      />
    </>
  );
}

function EndScreen({ title, note }: { title: string; note?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface px-5 py-8 text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent" aria-hidden="true">
        <CheckIcon width={26} height={26} />
      </span>
      <p className="mt-3 text-lg font-semibold">{title}</p>
      {note && <p className="mt-1 text-sm text-muted">{note}</p>}
      <Link
        to="/"
        className="mt-5 inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-6 text-sm font-semibold text-accent-ink"
      >
        Về Hôm nay
      </Link>
    </div>
  );
}

/** Runs `fn` unless a request is already in flight (a ref: a disabled button alone doesn't stop a double tap). */
function useLock() {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return { busy, run };
}

/** Toasts a failed request; returns true when the question must be skipped. */
function handleError(e: unknown): boolean {
  const { message, skip } = testErrorAction(e);
  if (message) toast.error(message);
  return skip;
}

function QuestionView({ q, last, onNext }: { q: TestQuestion; last: boolean; onNext: (answered: boolean) => void }) {
  // One attempt id per presentation, reused on retry so a lost response replays instead of double-answering.
  const [clientAttemptId] = useState(() => crypto.randomUUID());
  const { busy, run } = useLock();
  const [result, setResult] = useState<AnswerResult | null>(null);

  function submit(body: { choiceIndex: number } | { userAnswer: string }) {
    return run(async () => {
      try {
        const r = await api<AnswerResult>("/api/test/answer", {
          method: "POST",
          json: { clientAttemptId, questionId: q.questionId, ...body },
        });
        setResult(r);
      } catch (e) {
        if (handleError(e)) onNext(false);
      }
    });
  }

  return (
    <article className="rounded-2xl border border-line bg-surface px-4 py-5 md:px-6">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{q.kind === "mcq" ? "Trắc nghiệm" : "Tự luận"}</p>
      <Markdown source={q.prompt} render={markdownToHtml} className="card-face mt-1" />
      {q.kind === "mcq" ? (
        <Mcq
          q={q}
          busy={busy}
          result={result as McqAnswerResult | null}
          onChoose={(choiceIndex) => void submit({ choiceIndex })}
        />
      ) : result ? (
        <FreeResult result={result as FreeAnswerResult} onNext={onNext} />
      ) : (
        <FreeAnswer busy={busy} onSubmit={(userAnswer) => void submit({ userAnswer })} />
      )}
      {q.kind === "mcq" && result && <NextButton last={last} onClick={() => onNext(true)} />}
    </article>
  );
}

function NextButton({ last, onClick }: { last: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      autoFocus
      onClick={onClick}
      className="mt-5 min-h-12 w-full rounded-xl bg-accent px-4 text-base font-semibold text-accent-ink active:opacity-80"
    >
      {last ? "Xong" : "Câu tiếp"}
    </button>
  );
}

const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

function Mcq(props: { q: TestQuestion; busy: boolean; result: McqAnswerResult | null; onChoose: (original: number) => void }) {
  const { q, busy, result, onChoose } = props;
  const choices = q.choices ?? [];
  const [order] = useState(() => shuffledOrder(choices.length));
  const [chosen, setChosen] = useState<number | null>(null);

  return (
    <>
      <ul className="mt-4 flex flex-col gap-2" aria-label="Các lựa chọn">
        {order.map((original, pos) => {
          const isAnswer = result !== null && original === result.answerIndex;
          const isWrongPick = result !== null && original === chosen && !result.correct;
          const state = isAnswer ? "answer" : isWrongPick ? "wrong" : result ? "dim" : chosen === original ? "pending" : "idle";
          const cls: Record<typeof state, string> = {
            idle: "border-line bg-surface hover:border-accent/50 active:bg-surface-2",
            pending: "border-accent bg-accent-soft",
            answer: "border-accent bg-accent-soft",
            wrong: "border-danger bg-danger-soft",
            dim: "border-line bg-surface opacity-70",
          };
          return (
            <li key={original}>
              <button
                type="button"
                disabled={busy || result !== null}
                aria-pressed={chosen === original}
                onClick={() => {
                  setChosen(original);
                  onChoose(original);
                }}
                className={`flex min-h-12 w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left text-[15px] leading-snug transition-colors disabled:cursor-default ${cls[state]}`}
              >
                <span
                  aria-hidden="true"
                  className={`mt-px flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                    state === "answer"
                      ? "bg-accent text-accent-ink"
                      : state === "wrong"
                        ? "bg-danger text-white"
                        : "bg-surface-2 text-muted"
                  }`}
                >
                  {state === "answer" ? <CheckIcon width={14} height={14} /> : state === "wrong" ? "✕" : LETTERS[pos]}
                </span>
                <span className="min-w-0 flex-1">
                  <InlineMarkdown source={choices[original] ?? ""} />
                  {state === "answer" && <span className="sr-only"> (đáp án đúng)</span>}
                  {state === "wrong" && <span className="sr-only"> (bạn chọn, sai)</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {result && (
        <div
          role="status"
          className={`mt-4 rounded-xl border px-4 py-3 ${result.correct ? "border-accent/40 bg-accent-soft" : "border-danger/40 bg-danger-soft"}`}
        >
          <p className={`font-semibold ${result.correct ? "text-accent" : "text-danger"}`}>{result.correct ? "Đúng" : "Sai"}</p>
          {result.explanation && <Markdown source={result.explanation} render={markdownToHtml} className="card-face card-face-small mt-1 text-ink!" />}
        </div>
      )}
    </>
  );
}

function FreeAnswer({ busy, onSubmit }: { busy: boolean; onSubmit: (answer: string) => void }) {
  const [answer, setAnswer] = useState("");
  const blank = !answer.trim();
  return (
    <form
      className="mt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blank) onSubmit(answer);
      }}
    >
      <label htmlFor="free-answer" className="text-sm font-medium">
        Câu trả lời của bạn
      </label>
      <textarea
        id="free-answer"
        value={answer}
        maxLength={MAX_ANSWER}
        rows={6}
        onChange={(e) => setAnswer(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !blank) {
            e.preventDefault();
            onSubmit(answer);
          }
        }}
        className="mt-1.5 block w-full resize-y rounded-xl border border-line bg-bg px-3 py-2.5 text-base leading-relaxed outline-none focus:border-accent"
        placeholder="Trả lời bằng lời của bạn trước khi xem đáp án mẫu…"
      />
      <button
        type="submit"
        disabled={busy || blank}
        className="mt-3 min-h-12 w-full rounded-xl bg-accent px-4 text-base font-semibold text-accent-ink active:opacity-80 disabled:opacity-50"
      >
        {busy ? "Đang nộp…" : "Nộp bài"}
      </button>
    </form>
  );
}

/** iOS Safari often ignores `select()` on text controls; `setSelectionRange` covers it. */
function selectAll(el: HTMLTextAreaElement) {
  el.select();
  el.setSelectionRange(0, el.value.length);
}

function FreeResult({ result, onNext }: { result: FreeAnswerResult; onNext: (answered: boolean) => void }) {
  const [pasted, setPasted] = useState("");
  const [selfScore, setSelfScore] = useState<Score | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const { busy, run } = useLock();
  const preview = pastePreview(pasted);
  const choice = gradeChoice(pasted, selfScore);

  async function copyPrompt() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(result.gradingPrompt);
      toast.success("Đã copy prompt — dán vào Claude");
    } catch {
      setShowPrompt(true);
      toast("Không copy tự động được — chọn tất cả trong ô bên dưới rồi copy");
    }
  }

  function save() {
    if (!choice) return;
    void run(async () => {
      const body: GradeInput = { attemptId: result.attemptId, ...choice };
      try {
        await api("/api/test/grade", { method: "POST", json: body });
        toast.success(`Đã lưu điểm ${choice.score}/3`);
        onNext(true);
      } catch (e) {
        if (handleError(e)) onNext(true);
      }
    });
  }

  return (
    <div className="mt-4 flex flex-col gap-4">
      <div className="rounded-xl border border-line bg-bg px-4 py-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">Đáp án mẫu</p>
        <Markdown source={result.modelAnswer} render={markdownToHtml} className="card-face card-face-small mt-1 text-ink!" />
        {result.rubric.length > 0 && (
          <>
            <p className="mt-3 text-xs font-medium uppercase tracking-wide text-muted">Rubric</p>
            <ul className="mt-1 list-disc pl-5 text-[15px] leading-relaxed">
              {result.rubric.map((r, i) => (
                <li key={i}>
                  <InlineMarkdown source={r} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div>
        <p className="text-sm font-semibold">Chấm bằng Claude</p>
        <p className="mt-0.5 text-sm text-muted">Copy prompt, dán vào Claude, rồi dán câu trả lời của Claude vào ô dưới.</p>
        <button
          type="button"
          onClick={() => void copyPrompt()}
          className="mt-2 min-h-11 w-full rounded-xl border border-accent/50 bg-accent-soft px-4 text-sm font-semibold text-accent active:opacity-80"
        >
          Copy prompt chấm bài
        </button>
        {showPrompt && (
          <textarea
            readOnly
            aria-label="Prompt chấm bài"
            value={result.gradingPrompt}
            rows={6}
            autoFocus
            onFocus={(e) => selectAll(e.currentTarget)}
            onClick={(e) => selectAll(e.currentTarget)}
            className="mt-2 block w-full resize-y rounded-xl border border-line bg-bg px-3 py-2 font-mono text-xs leading-relaxed"
          />
        )}
        <label htmlFor="pasted" className="mt-3 block text-sm font-medium">
          Dán kết quả của Claude
        </label>
        <textarea
          id="pasted"
          value={pasted}
          rows={3}
          onChange={(e) => setPasted(e.target.value)}
          placeholder="…SCORE: 2/3 · thiếu: …"
          className="mt-1.5 block w-full resize-y rounded-xl border border-line bg-bg px-3 py-2 text-[15px] outline-none focus:border-accent"
        />
        {preview && (
          <p role="status" className={`mt-1.5 text-sm font-medium ${preview.ok ? "text-accent" : "text-warn"}`}>
            {preview.text}
          </p>
        )}
      </div>

      <div>
        <p className="text-sm font-semibold">Hoặc tự chấm</p>
        <div className="mt-2 grid grid-cols-4 gap-2" role="group" aria-label="Tự chấm điểm 0 đến 3">
          {([0, 1, 2, 3] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={selfScore === s}
              onClick={() => setSelfScore((cur) => (cur === s ? null : s))}
              className={`min-h-11 rounded-xl border text-base font-semibold tabular-nums ${
                selfScore === s ? "border-accent bg-accent text-accent-ink" : "border-line bg-surface hover:border-accent/50"
              }`}
            >
              {s}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-muted">0 sai · 1 đúng một phần nhỏ · 2 thiếu ý quan trọng · 3 đúng đủ</p>
      </div>

      <div>
        <button
          type="button"
          disabled={!choice || busy}
          onClick={save}
          className="min-h-12 w-full rounded-xl bg-accent px-4 text-base font-semibold text-accent-ink active:opacity-80 disabled:opacity-50"
        >
          {busy ? "Đang lưu…" : choice ? `Lưu điểm ${choice.score}/3${choice.grader === "self" ? " (tự chấm)" : ""}` : "Lưu điểm"}
        </button>
      </div>
    </div>
  );
}
