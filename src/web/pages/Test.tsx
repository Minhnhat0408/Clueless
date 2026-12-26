import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { studyDay } from "../../core/day";
import type { AnswerResult, FreeAnswerResult, GradeInput, McqAnswerResult, Me, Score, TestQuestion } from "../../core/types";
import { api } from "../api";
import { FrogFinish, CountUp } from "../components/FrogFinish";
import { FrogProgress } from "../components/FrogProgress";
import { CheckIcon, LilyPad } from "../components/icons";
import { InlineMarkdown, Markdown } from "../components/Markdown";
import { markdownToHtml } from "../lesson";
import {
  addPending,
  parsePending,
  PENDING_KEY,
  pendingFor,
  prunePending,
  removePending,
  type PendingGrade,
} from "../lib/pending";
import { gradeChoice, MAX_ANSWER, pastePreview, shuffledOrder, testErrorAction } from "../lib/test";
import { MicControls, useDictation } from "../components/MicButton";
import { ripple } from "../ripple";
import { useApiQuery } from "../useApi";

/**
 * Daily test (FR5): one question at a time. mcq choices are shuffled per presentation and the ORIGINAL index is
 * posted back. Free answers get a copy-paste grading prompt for Claude; the user pastes Claude's
 * `SCORE: n/3 · missing: …` line back (live-parsed) or self-grades 0–3.
 */
// localStorage can be missing or throw (private mode, blocked storage): pending grades are then memory-only.
function readStore(): PendingGrade[] {
  try {
    return parsePending(localStorage.getItem(PENDING_KEY));
  } catch {
    return [];
  }
}

function updateStore(fn: (list: PendingGrade[]) => PendingGrade[]): void {
  try {
    const next = fn(readStore());
    if (next.length > 0) localStorage.setItem(PENDING_KEY, JSON.stringify(next));
    else localStorage.removeItem(PENDING_KEY);
  } catch {
    // storage unavailable
  }
}

type Item = { type: "pending"; pending: PendingGrade } | { type: "question"; q: TestQuestion };

function itemKey(it: Item): string {
  return it.type === "pending" ? `pending-${it.pending.attemptId}` : it.q.questionId;
}

export function Test() {
  const { data, error, loading, reload } = useApiQuery<TestQuestion[]>("/api/test/today");
  const me = useApiQuery<Me>("/api/me");
  // Ungraded free answers from an earlier visit (reload / app restart), pruned to recent study days.
  const [pending] = useState<PendingGrade[]>(() => {
    const today = studyDay(new Date());
    let kept: PendingGrade[] = [];
    updateStore((list) => (kept = prunePending(list, today)));
    return kept;
  });
  // Snapshot once both loads settle: later refetches must not reshuffle the running test.
  const [items, setItems] = useState<Item[] | null>(null);
  const meSettled = me.data !== undefined || me.error !== undefined;
  const email = me.data?.email ?? null;
  if (items === null && meSettled && (data || (error && pending.length > 0))) {
    const mine = pendingFor(pending, email);
    const pendingIds = new Set(mine.map((p) => p.questionId));
    setItems([
      ...mine.map((p): Item => ({ type: "pending", pending: p })),
      ...(data ?? []).filter((q) => !pendingIds.has(q.questionId)).map((q): Item => ({ type: "question", q })),
    ]);
  }

  return (
    <section>
      <h1 className="mb-4 text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Daily test</h1>
      {items ? (
        items.length === 0 ? (
          <EndScreen title="No test questions left today" note="Questions come from lessons you finished on earlier days." />
        ) : (
          <Runner items={items} email={email} />
        )
      ) : loading || !meSettled ? (
        <div className="slab h-64 animate-pulse" aria-busy="true" aria-label="Loading" />
      ) : error ? (
        <div className="slab px-4 py-6 text-center">
          <p className="text-sm text-muted">Couldn't load the test.</p>
          <button type="button" onClick={() => void reload()} className="btn-primary mt-3">
            Try again
          </button>
        </div>
      ) : null}
    </section>
  );
}

function Runner({ items, email }: { items: Item[]; email: string | null }) {
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState(0);

  if (index >= items.length) {
    return (
      <EndScreen
        happy={done > 0}
        title="Test done for today"
        note={
          <>
            Answered <CountUp value={done} />/{items.length}.
          </>
        }
      />
    );
  }
  const item = items[index]!;
  const topicTitle = item.type === "pending" ? item.pending.topicTitle : item.q.topicTitle;
  const last = index === items.length - 1;
  const onNext = (answered: boolean) => {
    if (answered) setDone((n) => n + 1);
    setIndex((i) => i + 1);
  };
  return (
    <>
      <div className="mb-4">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="min-w-0 truncate text-muted">{topicTitle}</span>
          <span className="shrink-0 font-display text-base font-bold tabular-nums">
            <span className="sr-only">Question </span>
            {index + 1}
            <span className="font-medium text-muted"> / {items.length}</span>
          </span>
        </div>
        <FrogProgress done={index} total={items.length} />
      </div>
      {/* key: a fresh presentation (shuffle + attempt id) per item */}
      {item.type === "pending" ? (
        <PendingView key={itemKey(item)} pending={item.pending} rise={index > 0} onNext={onNext} />
      ) : (
        <QuestionView key={itemKey(item)} q={item.q} email={email} last={last} rise={index > 0} onNext={onNext} />
      )}
    </>
  );
}

function EndScreen({ title, note, happy = false }: { title: string; note?: ReactNode; happy?: boolean }) {
  return (
    <div className="slab px-5 py-8 text-center">
      <FrogFinish happy={happy} flower />
      <p className="mt-3 font-display text-xl font-bold">{title}</p>
      {note && <p className="mt-1 text-sm text-muted">{note}</p>}
      <Link to="/" className="btn-primary mt-5 px-6">
        Back to Today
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

/** A free answer submitted earlier (before a reload): only the grading step is left. */
function PendingView({ pending, rise, onNext }: { pending: PendingGrade; rise: boolean; onNext: (answered: boolean) => void }) {
  return (
    <article className={`slab grain px-4 py-5 md:px-7 md:py-6 ${rise ? "question-rise" : ""}`}>
      <p className="relative text-[13px] font-semibold text-done-text">Written answer, not graded</p>
      <Markdown source={pending.prompt} render={markdownToHtml} className="card-face relative mt-1" />
      <p className="relative mt-2 text-sm text-muted">You submitted this but didn't save a score. It only counts once graded.</p>
      <FreeResult
        result={pending.result}
        onDone={() => {
          updateStore((list) => removePending(list, pending.attemptId));
          onNext(true);
        }}
      />
    </article>
  );
}

function QuestionView(props: {
  q: TestQuestion;
  email: string | null;
  last: boolean;
  /** Not the first of the session: comes up like the next review card. */
  rise: boolean;
  onNext: (answered: boolean) => void;
}) {
  const { q, email, last, rise, onNext } = props;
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
        if (q.kind === "free" && "gradingPrompt" in r) {
          // Survives a reload before grading (the user leaves the app to ask Claude).
          const entry: PendingGrade = {
            email,
            questionId: q.questionId,
            clientAttemptId,
            attemptId: r.attemptId,
            studyDay: studyDay(new Date()),
            topicTitle: q.topicTitle,
            prompt: q.prompt,
            result: r,
          };
          updateStore((list) => addPending(list, entry));
        }
        setResult(r);
      } catch (e) {
        if (handleError(e)) onNext(false);
      }
    });
  }

  return (
    <article className={`slab grain px-4 py-5 md:px-7 md:py-6 ${rise ? "question-rise" : ""}`}>
      <p className="relative text-[13px] font-semibold text-done-text">{q.kind === "mcq" ? "Multiple choice" : "Written answer"}</p>
      <Markdown source={q.prompt} render={markdownToHtml} className="card-face relative mt-1" />
      {q.kind === "mcq" ? (
        <Mcq
          q={q}
          busy={busy}
          result={result as McqAnswerResult | null}
          onChoose={(choiceIndex) => void submit({ choiceIndex })}
        />
      ) : result ? (
        <FreeResult
          result={result as FreeAnswerResult}
          onDone={() => {
            updateStore((list) => removePending(list, result.attemptId));
            onNext(true);
          }}
        />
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
      {last ? "Finish" : "Next question"}
    </button>
  );
}

const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];
const SCORE_HINT: Record<Score, string> = { 0: "Wrong", 1: "Partly", 2: "Mostly", 3: "Complete" };

function Mcq(props: { q: TestQuestion; busy: boolean; result: McqAnswerResult | null; onChoose: (original: number) => void }) {
  const { q, busy, result, onChoose } = props;
  const choices = q.choices ?? [];
  const [order] = useState(() => shuffledOrder(choices.length));
  const [chosen, setChosen] = useState<number | null>(null);
  const list = useRef<HTMLUListElement>(null);

  // The answer lands in the water like a review rating: a big ring when right, a small plop when wrong.
  useEffect(() => {
    if (result) ripple(list.current?.querySelector<HTMLElement>('[aria-pressed="true"] > span'), result.correct ? 3 : 1, 96);
  }, [result]);

  return (
    <>
      <ul ref={list} className="relative mt-4 flex flex-col gap-2" aria-label="Choices">
        {order.map((original, pos) => {
          const isAnswer = result !== null && original === result.answerIndex;
          const isWrongPick = result !== null && original === chosen && !result.correct;
          const state = isAnswer ? "answer" : isWrongPick ? "wrong" : result ? "dim" : chosen === original ? "pending" : "idle";
          // Once a choice was sent, only that one stays tappable (to retry it) until the result arrives.
          const locked = busy || result !== null || (chosen !== null && chosen !== original);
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
                disabled={locked}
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
                  {state === "answer" && <span className="sr-only"> (correct answer)</span>}
                  {state === "wrong" && <span className="sr-only"> (your choice, wrong)</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {chosen !== null && !busy && !result && (
        <p role="status" className="relative mt-2 text-sm text-warn">
          Not sent. Tap your choice again to retry.
        </p>
      )}
      {result && (
        <div
          role="status"
          className={`fade-in relative mt-4 rounded-[14px_18px_16px_12px] px-4 py-3 ${result.correct ? "bg-done-soft" : "bg-danger-soft"}`}
        >
          <p className={`font-display text-lg font-bold ${result.correct ? "text-done-text" : "text-danger"}`}>
            {result.correct ? "Correct" : "Wrong"}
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
  const dictation = useDictation(answer, (text) => setAnswer(text.slice(0, MAX_ANSWER)));
  return (
    <form
      className="relative mt-4"
      onSubmit={(e) => {
        e.preventDefault();
        dictation.stop();
        if (!blank) onSubmit(answer);
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="free-answer" className="text-sm font-medium">
          Your answer
        </label>
        <MicControls dictation={dictation} disabled={busy} />
      </div>
      <textarea
        id="free-answer"
        value={answer}
        maxLength={MAX_ANSWER}
        rows={6}
        onChange={(e) => {
          // Typing takes over: the next transcript would overwrite the edit.
          dictation.stop();
          setAnswer(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !blank) {
            e.preventDefault();
            dictation.stop();
            onSubmit(answer);
          }
        }}
        className="field mt-1.5 resize-y px-3 py-2.5 text-base leading-relaxed"
        placeholder="Answer in your own words before you see the model answer…"
      />
      <button
        type="submit"
        disabled={busy || blank}
        className="btn-primary mt-3 min-h-12 w-full text-base"
      >
        {busy ? "Submitting…" : "Submit"}
      </button>
    </form>
  );
}

/** iOS Safari often ignores `select()` on text controls; `setSelectionRange` covers it. */
function selectAll(el: HTMLTextAreaElement) {
  el.select();
  el.setSelectionRange(0, el.value.length);
}

/** `onDone`: graded, or the attempt can't be graded any more (409 already_graded / 404): drop it and move on. */
function FreeResult({ result, onDone }: { result: FreeAnswerResult; onDone: () => void }) {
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
      toast.success("Prompt copied. Paste it into Claude");
    } catch {
      setShowPrompt(true);
      toast("Couldn't copy automatically. Select all in the box below and copy it");
    }
  }

  function save() {
    if (!choice) return;
    void run(async () => {
      const body: GradeInput = { attemptId: result.attemptId, ...choice };
      try {
        await api("/api/test/grade", { method: "POST", json: body });
        toast.success(`Saved score ${choice.score}/3`);
        onDone();
      } catch (e) {
        if (handleError(e)) onDone();
      }
    });
  }

  return (
    <div className="relative mt-4 flex flex-col gap-4">
      <div className="slab-recess px-4 py-3">
        <p className="text-[13px] font-semibold text-done-text">Model answer</p>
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
        <h2 className="text-base font-bold">Grade with Claude</h2>
        <p className="mt-0.5 text-sm text-muted">Copy the prompt, paste it into Claude, then paste Claude's reply in the box below.</p>
        <button
          type="button"
          onClick={() => void copyPrompt()}
          className="btn-quiet mt-2 w-full"
        >
          Copy grading prompt
        </button>
        {showPrompt && (
          <textarea
            readOnly
            aria-label="Grading prompt"
            value={result.gradingPrompt}
            rows={6}
            autoFocus
            onFocus={(e) => selectAll(e.currentTarget)}
            onClick={(e) => selectAll(e.currentTarget)}
            className="field mt-2 resize-y px-3 py-2 font-mono text-xs leading-relaxed"
          />
        )}
        <label htmlFor="pasted" className="mt-3 block text-sm font-medium">
          Paste Claude's reply
        </label>
        <textarea
          id="pasted"
          value={pasted}
          rows={3}
          onChange={(e) => setPasted(e.target.value)}
          placeholder="…SCORE: 2/3 · missing: …"
          className="field mt-1.5 resize-y px-3 py-2 text-[15px]"
        />
        {preview && (
          <p role="status" className={`mt-1.5 text-sm font-medium ${preview.ok ? "text-done-text" : "text-warn"}`}>
            {preview.text}
          </p>
        )}
      </div>

      <div>
        <h2 className="text-base font-bold">Or grade it yourself</h2>
        <div className="mt-2 grid grid-cols-4 gap-2" role="group" aria-label="Self-grade from 0 to 3">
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
          {busy ? "Saving…" : choice ? `Save score ${choice.score}/3${choice.grader === "self" ? " (self-graded)" : ""}` : "Save score"}
        </button>
      </div>
    </div>
  );
}
