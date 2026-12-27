import { drizzle } from "drizzle-orm/d1";
import { and, eq, gt, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { studyDay } from "../../core/day";
import { applyReview, newState, reviveCard, scoreToRating, serializeCard, storedDueAt } from "../../core/fsrs";
import { buildGradingPrompt } from "../../core/grading";
import { isDueForTest, pickTestQuestions } from "../../core/test-picker";
import type { AnswerResult, Rating, Score, Settings, TestQuestion } from "../../core/types";
import { cardState, domains, questions, questionState, testAttempts, topicProgress, topics } from "../db/schema";
import { isBusy } from "./days";
import { domainEnabled, domainVisible } from "./domain-filter";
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

/**
 * Live = question and its topic are not retired and its domain is visible to the user (same rule as cards). The
 * picker also drops domains the user disabled (`enabledOnly`); answering does not, so a question already served
 * stays answerable.
 */
const liveQuestion = (userId: number, enabledOnly = false) =>
  and(eq(questions.retired, 0), eq(topics.retired, 0), enabledOnly ? domainEnabled(userId) : domainVisible(userId));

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

/** A drizzle query as a D1 statement, for a raw `db.batch` mixing it with hand-written SQL. */
function prepare(db: D1Database, query: { toSQL(): { sql: string; params: unknown[] } }): D1PreparedStatement {
  const { sql: text, params } = query.toSQL();
  return db.prepare(text).bind(...params);
}

function chunks<T>(xs: T[], size = IN_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

// ---------------------------------------------------------------------------
// Picking
// ---------------------------------------------------------------------------

/** Test candidates (live questions of completed topics + this user's due) for the picker (unexecuted). */
export function testCandidatesQuery(orm: Db, userId: number) {
  return (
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
      .where(liveQuestion(userId, true))
  );
}

/** Question ids this user answered on `day` (unexecuted). */
export function answeredOnQuery(orm: Db, userId: number, day: string) {
  return orm
    .selectDistinct({ id: testAttempts.questionId })
    .from(testAttempts)
    .where(and(eq(testAttempts.userId, userId), eq(testAttempts.studyDay, day)));
}

/** Pure part of the daily pick: at most `testSize` per study day minus today's answers, none when busy. */
export function pickFromRows(input: {
  settings: Settings;
  busy: boolean;
  candidates: { id: string; topicCompletedDay: string | null; dueAt: string | null }[];
  answeredRows: { id: string }[];
  now: Date;
}): string[] {
  if (input.busy) return [];
  const answeredToday = new Set(input.answeredRows.map((r) => r.id));
  return pickTestQuestions({
    candidates: input.candidates.map((c) => ({ id: c.id, topicCompletedDay: c.topicCompletedDay!, dueAt: c.dueAt })),
    answeredToday,
    today: studyDay(input.now),
    now: input.now.toISOString(),
    size: input.settings.testSize - answeredToday.size,
  });
}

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
    testCandidatesQuery(orm, userId),
    answeredOnQuery(orm, userId, today),
  ]);
  return pickFromRows({ settings, busy, candidates, answeredRows, now });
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
          .where(and(inArray(questions.id, part), domainVisible(userId))),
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

/**
 * A live question of a topic this user has completed (else 404), with what the picker's eligibility
 * rule needs: the topic's completed day and this user's question_state due time (null = never graded).
 */
async function loadAnswerable(
  orm: Db,
  userId: number,
  questionId: string,
): Promise<QuestionRow & { topicCompletedDay: string; dueAt: string | null }> {
  const [row] = await orm
    .select({ ...questionFields, topicCompletedDay: topicProgress.completedDay, dueAt: questionState.dueAt })
    .from(questions)
    .innerJoin(topics, eq(topics.id, questions.topicId))
    .innerJoin(domains, eq(domains.id, topics.domainId))
    .innerJoin(
      topicProgress,
      and(
        eq(topicProgress.topicId, questions.topicId),
        eq(topicProgress.userId, userId),
        isNotNull(topicProgress.completedDay),
      ),
    )
    .leftJoin(questionState, and(eq(questionState.questionId, questions.id), eq(questionState.userId, userId)))
    .where(and(eq(questions.id, questionId), liveQuestion(userId)));
  if (!row) throw notFound("question");
  return { ...row, topicCompletedDay: row.topicCompletedDay! };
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

async function replay(orm: Db, userId: number, a: AttemptRow): Promise<AnswerResult> {
  // Any state of the question (even retired since): the replay must return the original answer. Still only one
  // the user may see: an attempt row alone never unlocks an answer.
  const [q] = await selectQuestion(orm).where(and(eq(questions.id, a.questionId), domainVisible(userId)));
  if (!q) throw notFound("question");
  return toResult(q, a);
}

interface NextState {
  fsrsJson: string;
  dueAt: string;
}

/**
 * The user's question_state after one graded attempt (a new FSRS card on the first). Pure computation
 * plus one read: callers run it BEFORE any write so a failure here (e.g. unreadable fsrs_json) leaves
 * nothing half-applied.
 */
async function nextQuestionState(
  orm: Db,
  userId: number,
  questionId: string,
  rating: Rating,
  now: Date,
): Promise<NextState> {
  const [prev] = await orm
    .select({ fsrsJson: questionState.fsrsJson })
    .from(questionState)
    .where(and(eq(questionState.userId, userId), eq(questionState.questionId, questionId)));
  const before = prev ? reviveCard(prev.fsrsJson) : await newState(questionId, now);
  const { card } = await applyReview(before, rating, now);
  return { fsrsJson: serializeCard(card), dueAt: storedDueAt(card) };
}

/**
 * FR5 weakness push: the related cards this user has (not suspended) become due now. Only `due_at`
 * changes (FSRS state untouched, no review logged); cards already due keep their earlier due time.
 */
function relatedDueNow(orm: Db, userId: number, relatedJson: string | null, now: Date, guard?: SQL) {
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
          guard,
        ),
      ),
  );
}

/**
 * POST /api/test/answer (FR5). Idempotent on `clientAttemptId` (same pattern as reviews): a replay
 * returns the first response; the attempt insert runs first in one batch so a concurrent duplicate
 * aborts before any state change; another user's client id → 409 conflict.
 * Eligibility is the picker's (`isDueForTest`): not live / topic not completed → 404; answered today
 * under another client id → 409 already_answered; topic completed today or question not due → 409 not_due.
 * mcq: graded now (correct → Good, wrong → Again + related cards due now). free: stored ungraded, the
 * response carries the copy-paste grading prompt; question_state is only touched by the grade.
 */
export async function submitAnswer(db: D1Database, userId: number, input: AnswerInput, now: Date): Promise<AnswerResult> {
  const orm = drizzle(db);
  const prior = await findOwnAttempt(orm, userId, input.clientAttemptId);
  if (prior) return replay(orm, userId, prior);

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
  if (!isDueForTest(q, today, now.toISOString())) throw conflict("not_due");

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
      const next = await nextQuestionState(orm, userId, q.id, correct ? 3 : 1, now);
      const schedule = orm
        .insert(questionState)
        .values({ userId, questionId: q.id, ...next })
        .onConflictDoUpdate({ target: [questionState.userId, questionState.questionId], set: next });
      const related = correct ? [] : relatedDueNow(orm, userId, q.relatedCardIdsJson, now);
      await orm.batch([insert, schedule, ...related]);
    } else {
      await insert;
    }
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const raced = await findOwnAttempt(orm, userId, input.clientAttemptId);
    if (raced) return replay(orm, userId, raced);
    throw conflict("conflict");
  }
  const stored = await findOwnAttempt(orm, userId, input.clientAttemptId);
  if (!stored) throw new Error(`test_attempts ${input.clientAttemptId} missing after insert`);
  return toResult(q, stored);
}

/**
 * POST /api/test/grade (FR5): the learner's (or Claude's) 0..3 score for a free attempt of theirs.
 * Not this user's / not free → 404; already graded → 409 already_graded.
 * Atomic: the next FSRS state is computed first (nothing written yet), then ONE batch (one
 * transaction) runs the question_state upsert and the related-card pushes (score ≤ 1), each guarded by
 * "this attempt is still ungraded", and finally claims the attempt (`score IS NULL` guard). Batches are
 * serialized, so of two concurrent grades only the first applies anything; the second's guards see the
 * claimed row, its claim changes 0 rows → 409. Any failure rolls the whole batch back, leaving the
 * attempt ungraded and re-gradable.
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
    .innerJoin(topics, eq(topics.id, questions.topicId))
    .where(and(eq(testAttempts.id, input.attemptId), eq(testAttempts.userId, userId), domainVisible(userId)));
  if (!row || row.kind !== "free") throw notFound("attempt");
  if (row.score !== null) throw conflict("already_graded");

  const next = await nextQuestionState(orm, userId, row.questionId, scoreToRating(input.score), now);
  const ungraded = sql`exists (select 1 from test_attempts where id = ${input.attemptId} and user_id = ${userId} and score is null)`;
  // INSERT … SELECT so the guard can apply; its WHERE also keeps SQLite's ON CONFLICT parse unambiguous.
  const schedule = db
    .prepare(
      `INSERT INTO question_state (user_id, question_id, fsrs_json, due_at)
       SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM test_attempts WHERE id = ? AND user_id = ? AND score IS NULL)
       ON CONFLICT (user_id, question_id) DO UPDATE SET fsrs_json = excluded.fsrs_json, due_at = excluded.due_at`,
    )
    .bind(userId, row.questionId, next.fsrsJson, next.dueAt, input.attemptId, userId);
  const related = input.score <= 1 ? relatedDueNow(orm, userId, row.relatedCardIdsJson, now, ungraded) : [];
  const claim = orm
    .update(testAttempts)
    .set({ score: input.score, grader: input.grader, note: input.note ?? null })
    .where(and(eq(testAttempts.id, input.attemptId), eq(testAttempts.userId, userId), isNull(testAttempts.score)));
  // Raw D1 batch: drizzle's batch can't carry the guarded INSERT … SELECT, so its queries go in as SQL.
  const results = await db.batch([schedule, ...[...related, claim].map((q) => prepare(db, q))]);
  if (results.at(-1)!.meta.changes === 0) throw conflict("already_graded");
  return { ok: true };
}
