import { checkLesson } from "../../content/lesson-check";
import {
  AUTHORED_TRACK_ID,
  AUTHORING_LIMITS,
  type AuthoredCourse,
  type AuthoredLessonDetail,
  type AuthoredLessonState,
  type AuthoringOverview,
  type LessonCard,
  type LessonPayload,
  type LessonQuestion,
  type PublishRequest,
  type WeakCard,
} from "../../core/authoring";
import { hasGlossMarkup } from "../../core/gloss";
import { extractWikilinks } from "../../core/wikilinks";
import { badRequest, notFound } from "./errors";

/** Every function is scoped to rows whose author_id is `userId`: another user's or a seed row is a 404. */

const MAX_PUBLISH = 20;
/** C0 controls (tab and newlines included) and DEL: a course name is one line of plain text. */
const NAME_CONTROL = /[\u0000-\u001F\u007F]/;

const randomId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12);
const rows = <T>(r: D1Result): T[] => r.results as T[];

/**
 * Live lessons plus never-published drafts of user ?1: what the lesson quota counts. An edit-draft of a live
 * lesson is the same lesson, not a second one.
 */
const LESSON_COUNT = `(SELECT COUNT(*) FROM topics WHERE author_id = ?1 AND retired = 0)
  + (SELECT COUNT(*) FROM lesson_drafts ld WHERE ld.user_id = ?1
     AND NOT EXISTS (SELECT 1 FROM topics lt WHERE lt.id = ld.topic_id AND lt.retired = 0))`;

// ---- reading ---------------------------------------------------------------

type LiveRow = { id: string; courseId: string; title: string; order: number; cards: number; questions: number };
type DraftRow = LiveRow & { updatedAt: string };

export async function getAuthoring(db: D1Database, userId: number): Promise<AuthoringOverview> {
  const [courseQ, liveQ, draftQ] = await db.batch([
    db
      .prepare("SELECT id, name FROM domains WHERE author_id = ?1 AND removed_at IS NULL ORDER BY order_index, id")
      .bind(userId),
    db
      .prepare(
        `SELECT t.id AS id, t.domain_id AS courseId, t.title AS title, t.order_index AS "order",
           (SELECT COUNT(*) FROM cards c WHERE c.topic_id = t.id AND c.retired = 0) AS cards,
           (SELECT COUNT(*) FROM questions q WHERE q.topic_id = t.id AND q.retired = 0) AS questions
         FROM topics t WHERE t.author_id = ?1 AND t.retired = 0`,
      )
      .bind(userId),
    db
      .prepare(
        `SELECT topic_id AS id, domain_id AS courseId, json_extract(payload_json, '$.title') AS title,
           order_index AS "order", json_array_length(payload_json, '$.cards') AS cards,
           json_array_length(payload_json, '$.questions') AS questions, updated_at AS updatedAt
         FROM lesson_drafts WHERE user_id = ?1`,
      )
      .bind(userId),
  ]);

  const live = new Map(rows<LiveRow>(liveQ!).map((r) => [r.id, r]));
  const drafts = new Map(rows<DraftRow>(draftQ!).map((r) => [r.id, r]));
  const courses = rows<{ id: string; name: string }>(courseQ!).map((c): AuthoredCourse => ({ ...c, lessons: [] }));
  const byId = new Map(courses.map((c) => [c.id, c]));
  for (const id of new Set([...live.keys(), ...drafts.keys()])) {
    const draft = drafts.get(id);
    const row = draft ?? live.get(id)!;
    const state: AuthoredLessonState = !draft ? "live" : live.has(id) ? "edited" : "draft";
    byId.get(row.courseId)?.lessons.push({
      id,
      title: row.title,
      order: row.order,
      state,
      cards: row.cards,
      questions: row.questions,
      draftUpdatedAt: draft?.updatedAt ?? null,
    });
  }
  for (const c of courses) c.lessons.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return { courses };
}

type FoundLesson = {
  live: { courseId: string; order: number } | null;
  draft: { courseId: string; order: number; payloadJson: string; updatedAt: string } | null;
  courseId: string;
};

/** The user's own lesson (live, draft or both) in a course they have not removed, or 404. */
async function findLesson(db: D1Database, userId: number, lessonId: string): Promise<FoundLesson> {
  const [liveQ, draftQ] = await db.batch([
    db
      .prepare(
        `SELECT t.domain_id AS courseId, t.order_index AS "order" FROM topics t
         JOIN domains d ON d.id = t.domain_id AND d.author_id = ?2 AND d.removed_at IS NULL
         WHERE t.id = ?1 AND t.author_id = ?2 AND t.retired = 0`,
      )
      .bind(lessonId, userId),
    db
      .prepare(
        `SELECT l.domain_id AS courseId, l.order_index AS "order", l.payload_json AS payloadJson, l.updated_at AS updatedAt
         FROM lesson_drafts l
         JOIN domains d ON d.id = l.domain_id AND d.author_id = ?2 AND d.removed_at IS NULL
         WHERE l.topic_id = ?1 AND l.user_id = ?2`,
      )
      .bind(lessonId, userId),
  ]);
  const live = rows<NonNullable<FoundLesson["live"]>>(liveQ!)[0] ?? null;
  const draft = rows<NonNullable<FoundLesson["draft"]>>(draftQ!)[0] ?? null;
  const courseId = draft?.courseId ?? live?.courseId;
  if (courseId === undefined) throw notFound("lesson");
  return { live, draft, courseId };
}

/** The published version of a lesson in the shape it was written in (local refs, no retired items). */
async function loadLivePayload(db: D1Database, userId: number, lessonId: string): Promise<LessonPayload> {
  const [topicQ, cardQ, questionQ] = await db.batch([
    db
      .prepare(
        `SELECT title, section, lesson_md AS body, pre_questions_json AS pre, sources_json AS sources
         FROM topics WHERE id = ?1 AND author_id = ?2 AND retired = 0`,
      )
      .bind(lessonId, userId),
    db
      .prepare("SELECT id, kind, front, back, extra FROM cards WHERE topic_id = ?1 AND author_id = ?2 AND retired = 0 ORDER BY id")
      .bind(lessonId, userId),
    db
      .prepare("SELECT * FROM questions WHERE topic_id = ?1 AND author_id = ?2 AND retired = 0 ORDER BY id")
      .bind(lessonId, userId),
  ]);
  const t = rows<{ title: string; section: string | null; body: string; pre: string; sources: string }>(topicQ!)[0];
  if (!t) throw notFound("lesson");
  const ref = (id: string) => id.slice(lessonId.length + 1);

  const cards = rows<{ id: string; kind: LessonCard["kind"]; front: string; back: string; extra: string | null }>(cardQ!).map(
    ({ id, extra, ...c }): LessonCard => ({ ref: ref(id), ...c, ...(extra == null ? {} : { extra }) }),
  );
  type Q = {
    id: string;
    kind: "mcq" | "free";
    prompt: string;
    choices_json: string;
    answer_index: number;
    explanation: string;
    model_answer: string;
    rubric_json: string;
    related_card_ids_json: string | null;
  };
  const questions = rows<Q>(questionQ!).map((q): LessonQuestion => {
    const related =
      q.related_card_ids_json == null ? {} : { relatedCards: (JSON.parse(q.related_card_ids_json) as string[]).map(ref) };
    return q.kind === "mcq"
      ? {
          ref: ref(q.id),
          kind: "mcq",
          prompt: q.prompt,
          choices: JSON.parse(q.choices_json) as string[],
          answerIndex: q.answer_index,
          explanation: q.explanation,
          ...related,
        }
      : {
          ref: ref(q.id),
          kind: "free",
          prompt: q.prompt,
          modelAnswer: q.model_answer,
          rubric: JSON.parse(q.rubric_json) as string[],
          ...related,
        };
  });

  return {
    title: t.title,
    ...(t.section == null ? {} : { section: t.section }),
    sources: JSON.parse(t.sources) as string[],
    preQuestions: JSON.parse(t.pre) as string[],
    body: t.body,
    cards,
    questions,
  };
}

export async function getAuthoredLesson(db: D1Database, userId: number, lessonId: string): Promise<AuthoredLessonDetail> {
  const found = await findLesson(db, userId, lessonId);
  const course = await db
    .prepare("SELECT name FROM domains WHERE id = ?1 AND author_id = ?2")
    .bind(found.courseId, userId)
    .first<{ name: string }>();
  return {
    id: lessonId,
    courseId: found.courseId,
    courseName: course!.name,
    order: (found.draft ?? found.live)!.order,
    state: !found.draft ? "live" : found.live ? "edited" : "draft",
    draftUpdatedAt: found.draft?.updatedAt ?? null,
    lesson: found.draft
      ? (JSON.parse(found.draft.payloadJson) as LessonPayload)
      : await loadLivePayload(db, userId, lessonId),
  };
}

// ---- writing drafts --------------------------------------------------------

/** Creates a hidden course (retired = 1) that appears in the app once its first lesson is published. */
export async function createCourse(db: D1Database, userId: number, name: string): Promise<{ id: string; name: string }> {
  const clean = name.trim();
  if (clean === "" || clean.length > AUTHORING_LIMITS.courseName) {
    throw badRequest(`course name must be 1 to ${AUTHORING_LIMITS.courseName} characters`);
  }
  if (NAME_CONTROL.test(clean)) throw badRequest("course name must not contain line breaks or control characters");
  if (hasGlossMarkup(clean)) throw badRequest("course name must be plain text, without {word|reading|meaning} glosses");

  // One batch (one transaction), so neither the name check nor the quota can be raced past.
  const [, found] = await db.batch([
    db
      .prepare(
        `INSERT INTO domains (id, track_id, name, order_index, lessons_per_day, author_id, retired)
         SELECT ?2, ?3, ?4, (SELECT COALESCE(MAX(order_index), 0) + 1 FROM domains WHERE author_id = ?1), 1, ?1, 1
         WHERE NOT EXISTS (SELECT 1 FROM domains WHERE author_id = ?1 AND removed_at IS NULL AND name = ?4)
           AND (SELECT COUNT(*) FROM domains WHERE author_id = ?1 AND removed_at IS NULL) < ?5`,
      )
      .bind(userId, `u${userId}-d-${randomId()}`, AUTHORED_TRACK_ID, clean, AUTHORING_LIMITS.courses),
    db
      .prepare("SELECT id, name FROM domains WHERE author_id = ?1 AND removed_at IS NULL AND name = ?2")
      .bind(userId, clean),
  ]);
  const course = rows<{ id: string; name: string }>(found!)[0];
  if (!course) throw badRequest(`you already have ${AUTHORING_LIMITS.courses} courses, which is the limit`);
  return course;
}

export type SaveDraftInput = { courseId: string; lessonId?: string; order?: number; lesson: unknown };
export type SaveDraftResult = { ok: true; lessonId: string; state: "draft" | "edited" } | { ok: false; problems: string[] };

type Kinds = { id: string; kind: string; retired: number }[];

/**
 * A ref is the identity of a review history. A retired one must not come back (its old history would revive),
 * and a kept one must not change kind (the history belongs to another sort of item).
 */
function refProblems(lessonId: string, lesson: LessonPayload, cards: Kinds, questions: Kinds): string[] {
  const out: string[] = [];
  const check = (what: "card" | "question", items: { ref: string; kind: string }[], existing: Kinds) => {
    const byId = new Map(existing.map((r) => [r.id, r]));
    for (const item of items) {
      const old = byId.get(`${lessonId}-${item.ref}`);
      if (!old) continue;
      if (old.retired) {
        out.push(`${what} ref "${item.ref}" belonged to a ${what} that was deleted from this lesson: pick a new ref`);
      } else if (old.kind !== item.kind) {
        out.push(`${what} ref "${item.ref}" is a published ${old.kind} ${what}: keep that kind, or give the ${item.kind} one a new ref`);
      }
    }
  };
  check("card", lesson.cards, cards);
  check("question", lesson.questions, questions);
  return out;
}

const linkProblem = (target: string) =>
  `[[${target}]] is not one of your lessons: link only to lessons you wrote, and not to this one`;

/** Validates and stores a draft; content problems come back all at once in `problems`, not as an exception. */
export async function saveDraft(db: D1Database, userId: number, input: SaveDraftInput, now: Date): Promise<SaveDraftResult> {
  const { courseId, lessonId } = input;
  const course = await db
    .prepare("SELECT id FROM domains WHERE id = ?1 AND author_id = ?2 AND removed_at IS NULL")
    .bind(courseId, userId)
    .first();
  if (!course) throw notFound("course");
  const found = lessonId === undefined ? null : await findLesson(db, userId, lessonId);

  const problems: string[] = [];
  if (found && found.courseId !== courseId) problems.push(`lesson ${lessonId} is in another course: use courseId ${found.courseId}`);
  if (input.order !== undefined && !(Number.isSafeInteger(input.order) && input.order >= 0 && input.order <= 1_000_000)) {
    problems.push("order must be a whole number from 0 to 1000000");
  }
  const checked = checkLesson(input.lesson);
  if (!checked.ok) return { ok: false, problems: [...problems, ...checked.problems] };
  const { lesson } = checked;

  const links = extractWikilinks(lesson.body);
  const [linkQ, cardQ, questionQ] = await db.batch([
    db
      .prepare(
        `SELECT id FROM topics WHERE author_id = ?1 AND retired = 0 AND id IN (SELECT value FROM json_each(?2))
         UNION SELECT topic_id FROM lesson_drafts WHERE user_id = ?1 AND topic_id IN (SELECT value FROM json_each(?2))`,
      )
      .bind(userId, JSON.stringify(links)),
    db.prepare("SELECT id, kind, retired FROM cards WHERE topic_id = ?1 AND author_id = ?2").bind(lessonId ?? "", userId),
    db.prepare("SELECT id, kind, retired FROM questions WHERE topic_id = ?1 AND author_id = ?2").bind(lessonId ?? "", userId),
  ]);
  const known = new Set(rows<{ id: string }>(linkQ!).map((r) => r.id));
  problems.push(...links.filter((l) => l === lessonId || !known.has(l)).map(linkProblem));
  if (lessonId !== undefined) problems.push(...refProblems(lessonId, lesson, rows(cardQ!), rows(questionQ!)));
  if (problems.length > 0) return { ok: false, problems };

  const id = lessonId ?? `u${userId}-l-${randomId()}`;
  const savedAt = now.toISOString();
  const order = input.order ?? (found ? (found.draft ?? found.live)!.order : null);
  // The guards sit in the statement itself: the quota cannot be raced past, and a lesson or course removed
  // meanwhile gets no draft that could publish it again.
  const guard = lessonId === undefined
    ? `${LESSON_COUNT} < ${AUTHORING_LIMITS.lessons}`
    : `(EXISTS (SELECT 1 FROM topics WHERE id = ?2 AND author_id = ?1 AND retired = 0)
        OR EXISTS (SELECT 1 FROM lesson_drafts WHERE topic_id = ?2 AND user_id = ?1))`;
  const res = await db
    .prepare(
      `INSERT INTO lesson_drafts (topic_id, user_id, domain_id, order_index, payload_json, created_at, updated_at)
       SELECT ?2, ?1, ?3, COALESCE(?4, 1 + MAX(
           COALESCE((SELECT MAX(order_index) FROM topics WHERE domain_id = ?3 AND author_id = ?1 AND retired = 0), 0),
           COALESCE((SELECT MAX(order_index) FROM lesson_drafts WHERE domain_id = ?3 AND user_id = ?1), 0))), ?5, ?6, ?6
       WHERE EXISTS (SELECT 1 FROM domains WHERE id = ?3 AND author_id = ?1 AND removed_at IS NULL) AND ${guard}
       ON CONFLICT(topic_id) DO UPDATE SET order_index = excluded.order_index, payload_json = excluded.payload_json,
         -- Strictly later than the draft it replaces, even for two saves in one millisecond: publishDrafts tells
         -- versions apart by updated_at.
         updated_at = CASE WHEN excluded.updated_at > lesson_drafts.updated_at THEN excluded.updated_at
           ELSE strftime('%Y-%m-%dT%H:%M:%fZ', lesson_drafts.updated_at, '+0.001 seconds') END
       WHERE lesson_drafts.user_id = ?1`,
    )
    .bind(userId, id, courseId, order, JSON.stringify(lesson), savedAt)
    .run();
  if (res.meta.changes === 0) {
    if (lessonId !== undefined) throw notFound("lesson");
    return { ok: false, problems: [`you already have ${AUTHORING_LIMITS.lessons} lessons, which is the limit`] };
  }
  return { ok: true, lessonId: id, state: found?.live ? "edited" : "draft" };
}

// ---- publishing and removing (browser only) --------------------------------

export type PublishResult = { ok: true; published: string[] } | { ok: false; problems: { lessonId: string; problems: string[] }[] };

/*
 * The publish statements. ?1 = JSON [{id, u: updated_at that was validated, links}], ?2 = user id. They copy the
 * drafts inside SQL (lesson bodies never become bound parameters, which D1 caps at 2 MB each), so the number of
 * statements is constant. All of them share one guard: every draft is still the validated version, in a course
 * that still exists. The drafts are only deleted by the last statement, so the guard holds for all or for none.
 */
const UNCHANGED = `NOT EXISTS (SELECT 1 FROM json_each(?1) g WHERE NOT EXISTS (
    SELECT 1 FROM lesson_drafts gd JOIN domains gc ON gc.id = gd.domain_id AND gc.author_id = ?2 AND gc.removed_at IS NULL
    WHERE gd.topic_id = json_extract(g.value, '$.id') AND gd.user_id = ?2 AND gd.updated_at = json_extract(g.value, '$.u')))`;

const DRAFTS = `json_each(?1) e JOIN lesson_drafts d ON d.topic_id = json_extract(e.value, '$.id') AND d.user_id = ?2`;

/** Ids of the items the publish set keeps, `path` = '$.cards' or '$.questions'. */
const keptIds = (path: string) =>
  `SELECT d.topic_id || '-' || json_extract(i.value, '$.ref') FROM ${DRAFTS} JOIN json_each(d.payload_json, '${path}') i`;

const retireMissing = (table: "cards" | "questions") =>
  `UPDATE ${table} SET retired = 1 WHERE author_id = ?2 AND retired = 0
     AND topic_id IN (SELECT json_extract(value, '$.id') FROM json_each(?1))
     AND id NOT IN (${keptIds(`$.${table}`)}) AND ${UNCHANGED}`;

const PUBLISH_SQL = [
  `UPDATE domains SET retired = 0 WHERE author_id = ?2 AND removed_at IS NULL
     AND id IN (SELECT d.domain_id FROM ${DRAFTS}) AND ${UNCHANGED}`,
  `INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json, links_json,
       planned, section, author_id, retired)
     SELECT d.topic_id, d.domain_id, json_extract(d.payload_json, '$.title'), d.order_index,
       json_extract(d.payload_json, '$.body'), json_extract(d.payload_json, '$.preQuestions'),
       json_extract(d.payload_json, '$.sources'), json_extract(e.value, '$.links'), 0,
       json_extract(d.payload_json, '$.section'), ?2, 0
     FROM ${DRAFTS} WHERE ${UNCHANGED}
     ON CONFLICT(id) DO UPDATE SET title = excluded.title, order_index = excluded.order_index,
       lesson_md = excluded.lesson_md, pre_questions_json = excluded.pre_questions_json,
       sources_json = excluded.sources_json, links_json = excluded.links_json, section = excluded.section, retired = 0
     WHERE topics.author_id = ?2`,
  `INSERT INTO cards (id, topic_id, kind, front, back, extra, author_id, retired)
     SELECT d.topic_id || '-' || json_extract(i.value, '$.ref'), d.topic_id, json_extract(i.value, '$.kind'),
       json_extract(i.value, '$.front'), json_extract(i.value, '$.back'), json_extract(i.value, '$.extra'), ?2, 0
     FROM ${DRAFTS} JOIN json_each(d.payload_json, '$.cards') i WHERE ${UNCHANGED}
     ON CONFLICT(id) DO UPDATE SET front = excluded.front, back = excluded.back, extra = excluded.extra, retired = 0
     WHERE cards.author_id = ?2`,
  `INSERT INTO questions (id, topic_id, kind, prompt, choices_json, answer_index, explanation, model_answer,
       rubric_json, related_card_ids_json, author_id, retired)
     SELECT d.topic_id || '-' || json_extract(i.value, '$.ref'), d.topic_id, json_extract(i.value, '$.kind'),
       json_extract(i.value, '$.prompt'), json_extract(i.value, '$.choices'), json_extract(i.value, '$.answerIndex'),
       json_extract(i.value, '$.explanation'), json_extract(i.value, '$.modelAnswer'), json_extract(i.value, '$.rubric'),
       CASE WHEN json_type(i.value, '$.relatedCards') = 'array' THEN
         (SELECT json_group_array(d.topic_id || '-' || r.value) FROM json_each(i.value, '$.relatedCards') r) END,
       ?2, 0
     FROM ${DRAFTS} JOIN json_each(d.payload_json, '$.questions') i WHERE ${UNCHANGED}
     ON CONFLICT(id) DO UPDATE SET prompt = excluded.prompt, choices_json = excluded.choices_json,
       answer_index = excluded.answer_index, explanation = excluded.explanation, model_answer = excluded.model_answer,
       rubric_json = excluded.rubric_json, related_card_ids_json = excluded.related_card_ids_json, retired = 0
     WHERE questions.author_id = ?2`,
  retireMissing("cards"),
  retireMissing("questions"),
  `DELETE FROM lesson_drafts WHERE user_id = ?2 AND topic_id IN (SELECT json_extract(value, '$.id') FROM json_each(?1))
     AND ${UNCHANGED}`,
];

/** Browser only, never an MCP tool: makes these drafts live in one atomic batch, all or nothing. */
export async function publishDrafts(db: D1Database, userId: number, lessons: PublishRequest["lessons"]): Promise<PublishResult> {
  const seen = new Map(lessons.map((l) => [l.id, l.version]));
  const ids = [...seen.keys()];
  if (ids.length > MAX_PUBLISH) throw badRequest(`publish at most ${MAX_PUBLISH} lessons at a time`);
  if (ids.length === 0) return { ok: true, published: [] };
  const idsJson = JSON.stringify(ids);
  const inIds = "IN (SELECT value FROM json_each(?2))";

  const [draftQ, topicQ, cardQ, questionQ] = await db.batch([
    db
      .prepare(
        `SELECT l.topic_id AS id, l.payload_json AS payloadJson, l.updated_at AS updatedAt
         FROM lesson_drafts l JOIN domains d ON d.id = l.domain_id AND d.author_id = ?1 AND d.removed_at IS NULL
         WHERE l.user_id = ?1 AND l.topic_id ${inIds}`,
      )
      .bind(userId, idsJson),
    db.prepare("SELECT id, retired FROM topics WHERE author_id = ?1").bind(userId),
    db.prepare(`SELECT id, kind, retired, topic_id AS topicId FROM cards WHERE author_id = ?1 AND topic_id ${inIds}`).bind(userId, idsJson),
    db.prepare(`SELECT id, kind, retired, topic_id AS topicId FROM questions WHERE author_id = ?1 AND topic_id ${inIds}`).bind(userId, idsJson),
  ]);
  const drafts = new Map(rows<{ id: string; payloadJson: string; updatedAt: string }>(draftQ!).map((d) => [d.id, d]));
  if (ids.some((id) => !drafts.has(id))) throw notFound("lesson");

  const topicRows = rows<{ id: string; retired: number }>(topicQ!);
  const removed = new Set(topicRows.filter((t) => t.retired).map((t) => t.id));
  const linkable = new Set([...topicRows.filter((t) => !t.retired).map((t) => t.id), ...ids]);
  type Item = Kinds[number] & { topicId: string };
  const cards = rows<Item>(cardQ!);
  const questions = rows<Item>(questionQ!);

  const failed: { lessonId: string; problems: string[] }[] = [];
  const expected = ids.map((id) => {
    const draft = drafts.get(id)!;
    // Not run through checkLesson again: saveDraft, the only writer of this table, stored what checkLesson returned,
    // and at about 2 ms a lesson a second pass would not fit the Workers Free CPU limit (10 ms a request).
    const lesson = JSON.parse(draft.payloadJson) as LessonPayload;
    const links = extractWikilinks(lesson.body);
    const problems: string[] = [];
    if (draft.updatedAt !== seen.get(id)) problems.push("this draft changed after you opened it: read the new version, then publish");
    if (removed.has(id)) problems.push("this lesson was removed: discard the draft");
    problems.push(
      ...links
        .filter((l) => l === id || !linkable.has(l))
        .map((l) => `[[${l}]] is not published: publish it together with this lesson, or remove the link`),
      ...refProblems(id, lesson, cards.filter((c) => c.topicId === id), questions.filter((q) => q.topicId === id)),
    );
    if (problems.length > 0) failed.push({ lessonId: id, problems });
    return { id, u: draft.updatedAt, links };
  });
  if (failed.length > 0) return { ok: false, problems: failed };

  const expectedJson = JSON.stringify(expected);
  const results = await db.batch(PUBLISH_SQL.map((s) => db.prepare(s).bind(expectedJson, userId)));
  if (results[results.length - 1]!.meta.changes !== ids.length) {
    return {
      ok: false,
      problems: ids.map((lessonId) => ({
        lessonId,
        problems: ["a draft changed while publishing and nothing was published: read it again, then publish"],
      })),
    };
  }
  return { ok: true, published: ids };
}

/** Browser only. */
export async function discardDraft(db: D1Database, userId: number, lessonId: string): Promise<void> {
  const res = await db.prepare("DELETE FROM lesson_drafts WHERE topic_id = ?1 AND user_id = ?2").bind(lessonId, userId).run();
  if (res.meta.changes === 0) throw notFound("draft");
}

/** Browser only: retires the live lesson and its items and drops its draft. Progress rows are kept. */
export async function removeLesson(db: D1Database, userId: number, lessonId: string): Promise<void> {
  await findLesson(db, userId, lessonId);
  await db.batch(
    [
      "UPDATE topics SET retired = 1 WHERE id = ?1 AND author_id = ?2",
      "UPDATE cards SET retired = 1 WHERE topic_id = ?1 AND author_id = ?2",
      "UPDATE questions SET retired = 1 WHERE topic_id = ?1 AND author_id = ?2",
      "DELETE FROM lesson_drafts WHERE topic_id = ?1 AND user_id = ?2",
    ].map((s) => db.prepare(s).bind(lessonId, userId)),
  );
}

/** Browser only: the same for a whole course (sets removed_at). */
export async function removeCourse(db: D1Database, userId: number, courseId: string, now: Date): Promise<void> {
  const inCourse = "topic_id IN (SELECT id FROM topics WHERE domain_id = ?1 AND author_id = ?2)";
  const [course] = await db.batch([
    db
      .prepare("UPDATE domains SET retired = 1, removed_at = ?3 WHERE id = ?1 AND author_id = ?2 AND removed_at IS NULL")
      .bind(courseId, userId, now.toISOString()),
    // Scoped to the user's own rows: harmless when the course is not theirs (nothing matches).
    ...[
      `UPDATE cards SET retired = 1 WHERE author_id = ?2 AND ${inCourse}`,
      `UPDATE questions SET retired = 1 WHERE author_id = ?2 AND ${inCourse}`,
      "UPDATE topics SET retired = 1 WHERE domain_id = ?1 AND author_id = ?2",
      "DELETE FROM lesson_drafts WHERE domain_id = ?1 AND user_id = ?2",
    ].map((s) => db.prepare(s).bind(courseId, userId)),
  ]);
  if (course!.meta.changes === 0) throw notFound("course");
}

/** The user's most-forgotten cards in their own courses, worst first. */
export async function getWeakCards(db: D1Database, userId: number, limit: number): Promise<WeakCard[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id AS id, c.front AS front, c.back AS back, t.id AS lessonId, t.title AS lessonTitle,
         s.fsrs_json AS fsrsJson, s.suspended AS suspended
       FROM card_state s
       JOIN cards c ON c.id = s.card_id AND c.author_id = ?1 AND c.retired = 0
       JOIN topics t ON t.id = c.topic_id AND t.author_id = ?1 AND t.retired = 0
       JOIN domains d ON d.id = t.domain_id AND d.author_id = ?1 AND d.retired = 0
       WHERE s.user_id = ?1
       ORDER BY c.id`,
    )
    .bind(userId)
    .all<{ id: string; front: string; back: string; lessonId: string; lessonTitle: string; fsrsJson: string; suspended: number }>();
  // Lapses are parsed here, not with json_extract (same rule as scripts/report-queries.sql).
  return results
    .map(({ id, fsrsJson, suspended, lessonId, lessonTitle, front, back }) => ({
      lessonId,
      lessonTitle,
      ref: id.slice(lessonId.length + 1),
      front,
      back,
      lapses: (JSON.parse(fsrsJson) as { lapses?: number }).lapses ?? 0,
      suspended: suspended === 1,
    }))
    .filter((c) => c.lapses > 0)
    .sort((a, b) => b.lapses - a.lapses)
    .slice(0, Math.max(0, limit));
}

export type { LessonPayload };
