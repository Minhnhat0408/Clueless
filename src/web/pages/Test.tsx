import { useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import type { AnswerResult, FreeAnswerResult, GradeInput, McqAnswerResult, Score, TestQuestion } from "../../core/types";
import { api } from "../api";
import { CheckIcon, LilyPad } from "../components/icons";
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
      <h1 className="mb-4 text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Test hằng ngày</h1>
      {questions ? (
        questions.length === 0 ? (
          <EndScreen title="Không còn câu test nào hôm nay" note="Câu hỏi đến từ các bài đã học xong từ hôm trước." />
        ) : (
          <Runner questions={questions} />
        )
      ) : loading ? (
        <div className="slab h-64 animate-pulse" aria-busy="true" aria-label="Đang tải" />
      ) : error ? (
        <div className="slab px-4 py-6 text-center">
          <p className="text-sm text-muted">Không tải được câu test.</p>
          <button type="button" onClick={() => void reload()} className="btn-primary mt-3">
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
          <span className="shrink-0 font-display text-base font-bold tabular-nums">
            <span className="sr-only">Câu </span>
            {index + 1}
            <span className="font-medium text-muted"> / {questions.length}</span>
          </span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
          <div className="h-full rounded-full bg-done transition-[width]" style={{ width: `${(index / questions.length) * 100}%` }} />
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
    <div className="slab px-5 py-8 text-center">
      <LilyPad flower width={56} height={56} className="bloom mx-auto" />
      <p className="mt-3 font-display text-xl font-bold">{title}</p>
      {note && <p className="mt-1 text-sm text-muted">{note}</p>}
      <Link to="/" className="btn-primary mt-5 px-6">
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
    <article className="slab grain px-4 py-5 md:px-7 md:py-6">
      <p className="relative text-[13px] font-semibold text-done-text">{q.kind === "mcq" ? "Trắc nghiệm" : "Tự luận"}</p>
      <Markdown source={q.prompt} render={markdownToHtml} className="card-face relative mt-1" />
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
      className="btn-primary relative mt-5 min-h-12 w-full text-base"
    >
      {last ? "Xong" : "Câu tiếp"}
    </button>
  );
}

const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];
const SCORE_HINT: Record<Score, string> = { 0: "Sai", 1: "Đúng ít", 2: "Thiếu ý", 3: "Đủ ý" };

function Mcq(props: { q: TestQuestion; busy: boolean; result: McqAnswerResult | null; onChoose: (original: number) => void }) {
  const { q, busy, result, onChoose } = props;
  const choices = q.choices ?? [];
  const [order] = useState(() => shuffledOrder(choices.length));
  const [chosen, setChosen] = useState<number | null>(null);

  return (
    <>
      <ul className="relative mt-4 flex flex-col gap-2" aria-label="Các lựa chọn">
        {order.map((original, pos) => {
          const isAnswer = result !== null && original === result.answerIndex;
          const isWrongPick = result !== null && original === chosen && !result.correct;
          const state = isAnswer ? "answer" : isWrongPick ? "wrong" : result ? "dim" : chosen === original ? "pending" : "idle";
          const cls: Record<typeof state, string> = {
            idle: "bg-surface-2/60 shadow-[inset_0_0_0_1.5px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--muted)] active:bg-surface-2",
            pending: "bg-accent-soft shadow-[inset_0_0_0_2px_var(--accent)]",
            answer: "bg-done-soft shadow-[inset_0_0_0_2px_var(--done)]",
            wrong: "bg-danger-soft shadow-[inset_0_0_0_2px_var(--danger)] shake",
            dim: "bg-surface-2/40 opacity-75",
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
                className={`flex min-h-12 w-full items-start gap-3 rounded-[14px_16px_14px_12px] px-3 py-2.5 text-left text-[15px] leading-snug transition-[background-color,box-shadow] disabled:cursor-default ${cls[state]}`}
              >
                {state === "answer" ? (
                  <span aria-hidden="true" className="relative -my-0.5 flex size-7 shrink-0 items-center justify-center">
                    <LilyPad flower={result?.correct} width={28} height={28} className={result?.correct ? "bloom" : ""} />
                    <CheckIcon width={13} height={13} strokeWidth={3} className="absolute left-[5px] top-[9px] text-done-ink" />
                  </span>
                ) : (
                  <span
                    aria-hidden="true"
                    className={`mt-px flex size-6 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold ${
                      state === "wrong" ? "bg-danger text-surface" : "bg-surface text-muted"
                    }`}
                  >
                    {state === "wrong" ? "✕" : LETTERS[pos]}
                  </span>
                )}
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
          className={`fade-in relative mt-4 rounded-[14px_18px_16px_12px] px-4 py-3 ${result.correct ? "bg-done-soft" : "bg-danger-soft"}`}
        >
          <p className={`font-display text-lg font-bold ${result.correct ? "text-done-text" : "text-danger"}`}>
            {result.correct ? "Đúng" : "Sai"}
          </p>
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
      className="relative mt-4"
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
        className="field mt-1.5 resize-y px-3 py-2.5 text-base leading-relaxed"
        placeholder="Trả lời bằng lời của bạn trước khi xem đáp án mẫu…"
      />
      <button
        type="submit"
        disabled={busy || blank}
        className="btn-primary mt-3 min-h-12 w-full text-base"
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
    <div className="relative mt-4 flex flex-col gap-4">
      <div className="slab-recess px-4 py-3">
        <p className="text-[13px] font-semibold text-done-text">Đáp án mẫu</p>
        <Markdown source={result.modelAnswer} render={markdownToHtml} className="card-face card-face-small mt-1 text-ink!" />
        {result.rubric.length > 0 && (
          <>
            <p className="mt-3 text-[13px] font-semibold text-done-text">Rubric</p>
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
        <h2 className="text-base font-bold">Chấm bằng Claude</h2>
        <p className="mt-0.5 text-sm text-muted">Copy prompt, dán vào Claude, rồi dán câu trả lời của Claude vào ô dưới.</p>
        <button
          type="button"
          onClick={() => void copyPrompt()}
          className="btn-quiet mt-2 w-full"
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
            className="field mt-2 resize-y px-3 py-2 font-mono text-xs leading-relaxed"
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
          className="field mt-1.5 resize-y px-3 py-2 text-[15px]"
        />
        {preview && (
          <p role="status" className={`mt-1.5 text-sm font-medium ${preview.ok ? "text-done-text" : "text-warn"}`}>
            {preview.text}
          </p>
        )}
      </div>

      <div>
        <h2 className="text-base font-bold">Hoặc tự chấm</h2>
        <div className="mt-2 grid grid-cols-4 gap-2" role="group" aria-label="Tự chấm điểm 0 đến 3">
          {([0, 1, 2, 3] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={selfScore === s}
              onClick={() => setSelfScore((cur) => (cur === s ? null : s))}
              className={`flex min-h-14 flex-col items-center justify-center rounded-[14px_12px_15px_13px] px-1 py-1.5 leading-tight ${
                selfScore === s ? "bg-accent text-accent-ink" : "bg-surface-2/60 shadow-[inset_0_0_0_1.5px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--muted)]"
              }`}
            >
              <span className="font-display text-lg font-bold tabular-nums">{s}</span>
              <span className={`text-[11px] ${selfScore === s ? "" : "text-muted"}`}>{SCORE_HINT[s]}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <button
          type="button"
          disabled={!choice || busy}
          onClick={save}
          className="btn-primary min-h-12 w-full text-base"
        >
          {busy ? "Đang lưu…" : choice ? `Lưu điểm ${choice.score}/3${choice.grader === "self" ? " (tự chấm)" : ""}` : "Lưu điểm"}
        </button>
      </div>
    </div>
  );
}
