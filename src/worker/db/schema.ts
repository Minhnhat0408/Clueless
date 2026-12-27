import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

// ---------------------------------------------------------------------------
// Content tables — owned by the seed (scripts/content.ts). Upserted by id,
// never deleted: rows missing from the latest seed get `retired = 1`.
// No hard FOREIGN KEYs between content tables (keeps upsert/retire ordering
// simple); lookup columns are indexed instead.
// ---------------------------------------------------------------------------

const retired = () => integer("retired").notNull().default(0);
const seedRev = () => integer("seed_rev");
/**
 * NULL = seed content. Otherwise the user who wrote it with their own AI (services/authoring.ts): only that user
 * ever sees it, and the seed never upserts or retires it. Not to be confused with users.is_owner / domains.owner_only.
 */
const authorId = () => integer("author_id");

export const tracks = sqliteTable("tracks", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  lessonsPerDay: integer("lessons_per_day").notNull(),
  orderIndex: integer("order_index").notNull(),
  retired: retired(),
  seedRev: seedRev(),
});

export const domains = sqliteTable(
  "domains",
  {
    id: text("id").primaryKey(),
    trackId: text("track_id").notNull(),
    name: text("name").notNull(),
    orderIndex: integer("order_index").notNull(),
    lessonsPerDay: integer("lessons_per_day").notNull().default(1),
    /** 1 = only users with is_owner = 1 see this domain (and its topics, cards, questions). */
    ownerOnly: integer("owner_only").notNull().default(0),
    authorId: authorId(),
    /** Authored courses only: when the author removed it (retired = 1 and no longer listed anywhere). A new course is retired = 1, removed_at NULL until its first lesson is published. */
    removedAt: text("removed_at"),
    /** Who can find and join it (core/catalog.ts). Always 'private' for owner-only domains. */
    visibility: text("visibility", { enum: ["private", "link", "public"] }).notNull().default("private"),
    /** Random, unguessable part of the course page's URL (/c/<slug>); null until first shared. Seed domains use their id. */
    shareSlug: text("share_slug").unique(),
    /** One line for lists; `description` is the course page's plain text (blank line = paragraph). */
    summary: text("summary").notNull().default(""),
    description: text("description").notNull().default(""),
    /** The language the lessons are written in, as a reader would say it ("English"). */
    language: text("language").notNull().default(""),
    /** The app owner took it down: hidden from everyone, its author included. */
    takenDownAt: text("taken_down_at"),
    retired: retired(),
    seedRev: seedRev(),
  },
  (t) => [index("domains_track_id_idx").on(t.trackId), index("domains_author_id_idx").on(t.authorId)],
);

export const topics = sqliteTable(
  "topics",
  {
    id: text("id").primaryKey(),
    domainId: text("domain_id").notNull(),
    title: text("title").notNull(),
    orderIndex: integer("order_index").notNull(),
    roadmapUrl: text("roadmap_url"),
    lessonMd: text("lesson_md").notNull(),
    preQuestionsJson: text("pre_questions_json").notNull(),
    sourcesJson: text("sources_json").notNull(),
    linksJson: text("links_json").notNull().default("[]"),
    /** 1 = roadmap entry not written yet (no body/cards/questions): never a new lesson, not in the runway. */
    planned: integer("planned").notNull().default(0),
    /** Roadmap group name (e.g. "Internet"), for the library graph hubs. */
    section: text("section"),
    /** Quoted roadmap.sh description, shown on a planned topic's summary page. */
    roadmapSummary: text("roadmap_summary"),
    authorId: authorId(),
    retired: retired(),
    seedRev: seedRev(),
  },
  (t) => [index("topics_domain_id_idx").on(t.domainId)],
);

export const cards = sqliteTable(
  "cards",
  {
    id: text("id").primaryKey(),
    topicId: text("topic_id").notNull(),
    kind: text("kind", { enum: ["qa", "cloze", "produce"] }).notNull(),
    front: text("front").notNull(),
    back: text("back").notNull(),
    extra: text("extra"),
    authorId: authorId(),
    retired: retired(),
    seedRev: seedRev(),
  },
  (t) => [index("cards_topic_id_idx").on(t.topicId)],
);

export const questions = sqliteTable(
  "questions",
  {
    id: text("id").primaryKey(),
    topicId: text("topic_id").notNull(),
    kind: text("kind", { enum: ["mcq", "free"] }).notNull(),
    prompt: text("prompt").notNull(),
    choicesJson: text("choices_json"),
    answerIndex: integer("answer_index"),
    explanation: text("explanation"),
    modelAnswer: text("model_answer"),
    rubricJson: text("rubric_json"),
    relatedCardIdsJson: text("related_card_ids_json"),
    authorId: authorId(),
    retired: retired(),
    seedRev: seedRev(),
  },
  (t) => [index("questions_topic_id_idx").on(t.topicId)],
);

/**
 * Lessons written over MCP and not published yet: a new lesson, or a new version of a live one (same id).
 * Nothing outside services/authoring.ts reads this table, so a draft can never reach Today, Review or Test.
 */
export const lessonDrafts = sqliteTable(
  "lesson_drafts",
  {
    /** The topic id the lesson has (or gets) once published. */
    topicId: text("topic_id").primaryKey(),
    userId: integer("user_id").notNull(),
    domainId: text("domain_id").notNull(),
    orderIndex: integer("order_index").notNull(),
    /** LessonPayload (core/authoring.ts) as JSON. */
    payloadJson: text("payload_json").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [index("lesson_drafts_user_idx").on(t.userId, t.domainId)],
);

export const CONTENT_TABLES = [
  "tracks",
  "domains",
  "topics",
  "cards",
  "questions",
] as const;

// ---------------------------------------------------------------------------
// Progress tables — owned by the app, per user, NEVER written by the seed.
// Times are ISO-8601 UTC strings; study days are `YYYY-MM-DD` (JST, 04:00).
// ---------------------------------------------------------------------------

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull().unique(),
  createdAt: text("created_at").notNull(),
  /** 1 = the app owner: the only user who sees owner-only domains. Set by migration 0004, never by the app. */
  isOwner: integer("is_owner").notNull().default(0),
  /** Shown as the author of shared courses; the email never is. Null until the user picks one. */
  displayName: text("display_name"),
});

/** A learner's report about a course, for the app owner. */
export const courseReports = sqliteTable(
  "course_reports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    domainId: text("domain_id").notNull(),
    userId: integer("user_id").notNull(),
    reason: text("reason").notNull(),
    createdAt: text("created_at").notNull(),
    resolvedAt: text("resolved_at"),
  },
  (t) => [index("course_reports_domain_idx").on(t.domainId)],
);

export const topicProgress = sqliteTable(
  "topic_progress",
  {
    userId: integer("user_id").notNull(),
    topicId: text("topic_id").notNull(),
    startedAt: text("started_at"),
    completedAt: text("completed_at"),
    completedDay: text("completed_day"),
    preAnswersJson: text("pre_answers_json"),
    /** Answers to the same pre-questions written after reading; editable, null until first saved. */
    postAnswersJson: text("post_answers_json"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.topicId] })],
);

export const cardState = sqliteTable(
  "card_state",
  {
    userId: integer("user_id").notNull(),
    cardId: text("card_id").notNull(),
    fsrsJson: text("fsrs_json").notNull(),
    dueAt: text("due_at").notNull(),
    introducedDay: text("introduced_day"),
    suspended: integer("suspended").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.cardId] }),
    index("card_state_user_due_idx").on(t.userId, t.dueAt),
  ],
);

export const reviewLog = sqliteTable(
  "review_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull(),
    clientReviewId: text("client_review_id").notNull().unique(),
    cardId: text("card_id").notNull(),
    rating: integer("rating").notNull(),
    reviewedAt: text("reviewed_at").notNull(),
    studyDay: text("study_day").notNull(),
    durationMs: integer("duration_ms"),
    revlogJson: text("revlog_json"),
  },
  (t) => [index("review_log_user_day_idx").on(t.userId, t.studyDay)],
);

export const questionState = sqliteTable(
  "question_state",
  {
    userId: integer("user_id").notNull(),
    questionId: text("question_id").notNull(),
    fsrsJson: text("fsrs_json").notNull(),
    dueAt: text("due_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.questionId] })],
);

export const testAttempts = sqliteTable("test_attempts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  clientAttemptId: text("client_attempt_id").notNull().unique(),
  questionId: text("question_id").notNull(),
  studyDay: text("study_day").notNull(),
  answeredAt: text("answered_at").notNull(),
  userAnswer: text("user_answer"),
  choiceIndex: integer("choice_index"),
  score: integer("score"),
  grader: text("grader"),
  note: text("note"),
});

export const settings = sqliteTable(
  "settings",
  {
    userId: integer("user_id").notNull(),
    key: text("key").notNull(),
    valueJson: text("value_json").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

export const cardFlags = sqliteTable("card_flags", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  cardId: text("card_id").notNull(),
  reason: text("reason").notNull(),
  createdAt: text("created_at").notNull(),
  resolvedAt: text("resolved_at"),
});

export const dayFlags = sqliteTable(
  "day_flags",
  {
    userId: integer("user_id").notNull(),
    studyDay: text("study_day").notNull(),
    busy: integer("busy").notNull().default(0),
    /** 1 = a missed day whose streak was revived by catching up (today.ts reviveStreak). */
    repaired: integer("repaired").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.studyDay] })],
);

export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: text("created_at").notNull(),
  failCount: integer("fail_count").notNull().default(0),
});

export const notificationLog = sqliteTable(
  "notification_log",
  {
    userId: integer("user_id").notNull(),
    kind: text("kind").notNull(),
    studyDay: text("study_day").notNull(),
    sentAt: text("sent_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.studyDay] })],
);

/** Per-user domain on/off + lessons/day override (null = the domain's default from content). */
export const userDomains = sqliteTable(
  "user_domains",
  {
    userId: integer("user_id").notNull(),
    domainId: text("domain_id").notNull(),
    enabled: integer("enabled").notNull().default(1),
    lessonsPerDay: integer("lessons_per_day"),
    /** 1 = the user joined this course (services/catalog.ts). Own courses and the owner's private domains need no membership. */
    joined: integer("joined").notNull().default(0),
    joinedAt: text("joined_at"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.domainId] })],
);

export const PROGRESS_TABLES = [
  "users",
  "topic_progress",
  "card_state",
  "review_log",
  "question_state",
  "test_attempts",
  "settings",
  "card_flags",
  "day_flags",
  "push_subscriptions",
  "notification_log",
  "user_domains",
  "lesson_drafts",
  "course_reports",
] as const;
