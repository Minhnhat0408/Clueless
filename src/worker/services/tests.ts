import { drizzle } from "drizzle-orm/d1";
import { and, eq, gt, inArray, isNotNull, isNull } from "drizzle-orm";
import { studyDay } from "../../core/day";
import { applyReview, newState, reviveCard, scoreToRating, serializeCard } from "../../core/fsrs";
import { buildGradingPrompt } from "../../core/grading";
import { pickTestQuestions } from "../../core/test-picker";
import type { AnswerResult, Rating, Score, TestQuestion } from "../../core/types";
import { cardState, domains, questions, questionState, testAttempts, topicProgress, topics } from "../db/schema";
import { isBusy } from "./days";
import { badRequest, conflict, isUniqueViolation, notFound } from "./errors";
import { getSettings } from "./settings";

/** IN-list chunk: leaves room for the other bound params under D1's 100-param limit. */
const IN_CHUNK = 90;

/** MCQ attempts are stored on the 0..3 score scale (correct = 3, wrong = 0) with this grader. */
const MCQ_GRADER = "auto";

export interface AnswerInput {
  clientAttemptId: string;
  questionId: string;
  userAnswer?: string;
  choiceIndex?: number;
}

export interface GradeInput {
  attemptId: number;
  score: Score;
  grader: "self" | "claude";
  note?: string;
}

type Db = ReturnType<typeof drizzle>;

/** Live = question and its topic are not retired (same rule as cards). */
const liveQuestion = and(eq(questions.retired, 0), eq(topics.retired, 0));

const questionFields = {
  id: questions.id,
  kind: questions.kind,
  prompt: questions.prompt,
  choicesJson: questions.choicesJson,
  answerIndex: questions.answerIndex,
  explanation: questions.explanation,
  modelAnswer: questions.modelAnswer,
  rubricJson: questions.rubricJson,
  relatedCardIdsJson: questions.relatedCardIdsJson,
  topicTitle: topics.title,
  domainName: domains.name,
};

interface QuestionRow {
  id: string;
  kind: "mcq" | "free";
  prompt: string;
  choicesJson: string | null;
  answerIndex: number | null;
  explanation: string | null;
  modelAnswer: string | null;
  rubricJson: string | null;
  relatedCardIdsJson: string | null;
  topicTitle: string;
  domainName: string;
}

const parseStrings = (json: string | null): string[] => {
  const v: unknown = json == null ? [] : JSON.parse(json);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
};

function chunks<T>(xs: T[], size = IN_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

// ---------------------------------------------------------------------------
// Picking
// ---------------------------------------------------------------------------

/**
 * Today's remaining test question ids: at most `testSize` per study day (minus questions already
 * answered today), none on a busy day (FR14). Shared by GET /api/test/today and /api/today.
 */
async function pickForToday(db: D1Database, userId: number, now: Date): Promise<string[]> {
  const today = studyDay(now);
  const orm = drizzle(db);
  const [settings, busy, candidates, answeredRows] = await Promise.all([
    getSettings(db, userId),
    isBusy(db, userId, today),
    orm
      .select({ id: questions.id, topicCompletedDay: topicProgress.completedDay, dueAt: questionState.dueAt })
      .from(questions)
      .innerJoin(topics, eq(topics.id, questions.topicId))
      .innerJoin(
        topicProgress,
        and(
          eq(topicProgress.topicId, questions.topicId),
          eq(topicProgress.userId, userId),
          isNotNull(topicProgress.completedDay),
        ),
      )
      // user_id in the ON clause: another user's state must neither hide nor reschedule this user's questions.
      .leftJoin(questionState, and(eq(questionState.questionId, questions.id), eq(questionState.userId, userId)))
      .where(liveQuestion),
    orm
      .selectDistinct({ id: testAttempts.questionId })
      .from(testAttempts)
      .where(and(eq(testAttempts.userId, userId), eq(testAttempts.studyDay, today))),
  ]);
  if (busy) return [];
  const answeredToday = new Set(answeredRows.map((r) => r.id));
  return pickTestQuestions({
    candidates: candidates.map((c) => ({ id: c.id, topicCompletedDay: c.topicCompletedDay!, dueAt: c.dueAt })),
    answeredToday,
    today,
    now: now.toISOString(),
    size: settings.testSize - answeredToday.size,
  });
}

/** /api/today `test.remaining`: exactly what GET /api/test/today would serve now. */
export async function countTestRemaining(db: D1Database, userId: number, now: Date): Promise<number> {
  return (await pickForToday(db, userId, now)).length;
}

/** GET /api/test/today (FR5). Choices in authored order; never the answer, explanation, model answer or rubric. */
export async function getTestToday(db: D1Database, userId: number, now: Date): Promise<TestQuestion[]> {
  const ids = await pickForToday(db, userId, now);
  const orm = drizzle(db);
  const rows = (
    await Promise.all(
      chunks(ids).map((part) =>
        orm
          .select({
            id: questions.id,
            kind: questions.kind,
            prompt: questions.prompt,
            choicesJson: questions.choicesJson,
            topicTitle: topics.title,
          })
          .from(questions)
          .innerJoin(topics, eq(topics.id, questions.topicId))
          .where(inArray(questions.id, part)),
      ),
    )
  ).flat();
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    const q: TestQuestion = { questionId: r.id, kind: r.kind, prompt: r.prompt, topicTitle: r.topicTitle };
    if (r.kind === "mcq") q.choices = parseStrings(r.choicesJson);
    return [q];
  });
}

// ---------------------------------------------------------------------------
// Answering + grading
// ---------------------------------------------------------------------------

function selectQuestion(orm: Db) {
  return orm
    .select(questionFields)
    .from(questions)
    .innerJoin(topics, eq(topics.id, questions.topicId))
    .innerJoin(domains, eq(domains.id, topics.domainId));
}

/** A live question of a topic this user has completed, else 404. */
async function loadAnswerable(orm: Db, userId: number, questionId: string): Promise<QuestionRow> {
  const [row] = await selectQuestion(orm)
    .innerJoin(
      topicProgress,
      and(
        eq(topicProgress.topicId, questions.topicId),
        eq(topicProgress.userId, userId),
        isNotNull(topicProgress.completedAt),
      ),
    )
    .where(and(eq(questions.id, questionId), liveQuestion));
  if (!row) throw notFound("question");
  return row;
}

interface AttemptRow {
  id: number;
  questionId: string;
  userAnswer: string | null;
  score: number | null;
}

async function findOwnAttempt(orm: Db, userId: number, clientAttemptId: string): Promise<AttemptRow | null> {
  const [row] = await orm
    .select({
      id: testAttempts.id,
      questionId: testAttempts.questionId,
      userAnswer: testAttempts.userAnswer,
      score: testAttempts.score,
    })
    .from(testAttempts)
    .where(and(eq(testAttempts.userId, userId), eq(testAttempts.clientAttemptId, clientAttemptId)));
  return row ?? null;
}

/** The answer response, built only from the stored attempt + question so a replay is identical. */
function toResult(q: QuestionRow, a: AttemptRow): AnswerResult {
  if (q.kind === "mcq") {
    return { attemptId: a.id, correct: a.score === 3, answerIndex: q.answerIndex ?? 0, explanation: q.explanation ?? "" };
  }
  const modelAnswer = q.modelAnswer ?? "";
  const rubric = parseStrings(q.rubricJson);
  return {
    attemptId: a.id,
    modelAnswer,
    rubric,
    gradingPrompt: buildGradingPrompt(
      { prompt: q.prompt, modelAnswer, rubric },
      a.userAnswer ?? "",
      { domainName: q.domainName },
    ),
  };
}

async function replay(orm: Db, a: AttemptRow): Promise<AnswerResult> {
  // Any state of the question (even retired since): the replay must return the original answer.
  const [q] = await selectQuestion(orm).where(eq(questions.id, a.questionId));
  if (!q) throw notFound("question");
  return toResult(q, a);
}

/**
 * Upsert of the user's question_state after one graded attempt (created lazily on the first). The
 * query is wrapped because a drizzle query is thenable: returning it bare from an async function
 * would execute it instead of leaving it for the batch.
 */
async function scheduleQuestion(orm: Db, userId: number, questionId: string, rating: Rating, now: Date) {
  const [prev] = await orm
    .select({ fsrsJson: questionState.fsrsJson })
    .from(questionState)
    .where(and(eq(questionState.userId, userId), eq(questionState.questionId, questionId)));
  const before = prev ? reviveCard(prev.fsrsJson) : await newState(questionId, now);
  const { card } = await applyReview(before, rating, now);
  const values = { fsrsJson: serializeCard(card), dueAt: card.dueAt.toISOString() };
  return {
    query: orm
      .insert(questionState)
      .values({ userId, questionId, ...values })
      .onConflictDoUpdate({ target: [questionState.userId, questionState.questionId], set: values }),
  };
}

/**
 * FR5 weakness push: the related cards this user has (not suspended) become due now. Only `due_at`
 * changes (FSRS state untouched, no review logged); cards already due keep their earlier due time.
 */
function relatedDueNow(orm: Db, userId: number, relatedJson: string | null, now: Date) {
  const nowIso = now.toISOString();
  return chunks(parseStrings(relatedJson)).map((ids) =>
    orm
      .update(cardState)
      .set({ dueAt: nowIso })
      .where(
        and(
          eq(cardState.userId, userId),
          eq(cardState.suspended, 0),
          inArray(cardState.cardId, ids),
          gt(cardState.dueAt, nowIso),
        ),
      ),
  );
}

/**
 * POST /api/test/answer (FR5). Idempotent on `clientAttemptId` (same pattern as reviews): a replay
 * returns the first response; the attempt insert runs first in one batch so a concurrent duplicate
 * aborts before any state change; another user's client id → 409 conflict. A question already answered
 * today (different client id) → 409 already_answered.
 * mcq: graded now (correct → Good, wrong → Again + related cards due now). free: stored ungraded, the
 * response carries the copy-paste grading prompt; question_state is only touched by the grade.
 */
export async function submitAnswer(db: D1Database, userId: number, input: AnswerInput, now: Date): Promise<AnswerResult> {
  const orm = drizzle(db);
  const prior = await findOwnAttempt(orm, userId, input.clientAttemptId);
  if (prior) return replay(orm, prior);

  const q = await loadAnswerable(orm, userId, input.questionId);
  const today = studyDay(now);
  let userAnswer: string | null = null;
  let choiceIndex: number | null = null;
  if (q.kind === "mcq") {
    const n = parseStrings(q.choicesJson).length;
    if (input.choiceIndex === undefined) throw badRequest("choiceIndex required");
    if (input.choiceIndex >= n) throw badRequest("choiceIndex out of range");
    choiceIndex = input.choiceIndex;
  } else {
    if (!input.userAnswer?.trim()) throw badRequest("userAnswer required");
    userAnswer = input.userAnswer;
  }

  const [answered] = await orm
    .select({ id: testAttempts.id })
    .from(testAttempts)
    .where(
      and(eq(testAttempts.userId, userId), eq(testAttempts.questionId, q.id), eq(testAttempts.studyDay, today)),
    )
    .limit(1);
  if (answered) throw conflict("already_answered");

  const correct = q.kind === "mcq" && choiceIndex === q.answerIndex;
  const insert = orm.insert(testAttempts).values({
    userId,
    clientAttemptId: input.clientAttemptId,
    questionId: q.id,
    studyDay: today,
    answeredAt: now.toISOString(),
    userAnswer,
    choiceIndex,
    ...(q.kind === "mcq" ? { score: correct ? 3 : 0, grader: MCQ_GRADER } : {}),
  });
  try {
    if (q.kind === "mcq") {
      const schedule = await scheduleQuestion(orm, userId, q.id, correct ? 3 : 1, now);
      const related = correct ? [] : relatedDueNow(orm, userId, q.relatedCardIdsJson, now);
      await orm.batch([insert, schedule.query, ...related]);
    } else {
      await insert;
    }
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const raced = await findOwnAttempt(orm, userId, input.clientAttemptId);
    if (raced) return replay(orm, raced);
    throw conflict("conflict");
  }
  const stored = await findOwnAttempt(orm, userId, input.clientAttemptId);
  if (!stored) throw new Error(`test_attempts ${input.clientAttemptId} missing after insert`);
  return toResult(q, stored);
}

/**
 * POST /api/test/grade (FR5): the learner's (or Claude's) 0..3 score for a free attempt of theirs.
 * The attempt row is claimed first (`score IS NULL` guard) so a concurrent second grade can't
 * schedule twice; then question_state gets `scoreToRating(score)` and a score ≤ 1 makes the related
 * cards due now. Not this user's / not free → 404; already graded → 409 already_graded.
 */
export async function gradeAttempt(db: D1Database, userId: number, input: GradeInput, now: Date): Promise<{ ok: true }> {
  const orm = drizzle(db);
  const [row] = await orm
    .select({
      questionId: testAttempts.questionId,
      score: testAttempts.score,
      kind: questions.kind,
      relatedCardIdsJson: questions.relatedCardIdsJson,
    })
    .from(testAttempts)
    .innerJoin(questions, eq(questions.id, testAttempts.questionId))
    .where(and(eq(testAttempts.id, input.attemptId), eq(testAttempts.userId, userId)));
  if (!row || row.kind !== "free") throw notFound("attempt");
  if (row.score !== null) throw conflict("already_graded");

  const claimed = await orm
    .update(testAttempts)
    .set({ score: input.score, grader: input.grader, note: input.note ?? null })
    .where(and(eq(testAttempts.id, input.attemptId), eq(testAttempts.userId, userId), isNull(testAttempts.score)))
    .run();
  if (claimed.meta.changes === 0) throw conflict("already_graded");

  const schedule = await scheduleQuestion(orm, userId, row.questionId, scoreToRating(input.score), now);
  const related = input.score <= 1 ? relatedDueNow(orm, userId, row.relatedCardIdsJson, now) : [];
  await orm.batch([schedule.query, ...related]);
  return { ok: true };
}
