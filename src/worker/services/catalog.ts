// Finding, joining, leaving and reporting courses (core/catalog.ts). A course is a domain. What a user STUDIES is
// decided by domain-filter.ts; this file is the only place that shows anything of a course they have not joined.
import {
  COURSE_INFO_LIMITS,
  type CatalogCourse,
  type CatalogDetail,
  type CatalogResponse,
  type CourseReport,
  type CourseVisibility,
} from "../../core/catalog";
import type { SeedCourse } from "../../core/authoring";
import { cleanText, isAppOwner } from "./account";
import { badRequest, notFound } from "./errors";
import { fold } from "./library";

const RESULT_LIMIT = 50;
const QUERY_MAX = 100;
const REPORT_LIMIT = 200;

const rows = <T>(r: D1Result): T[] => r.results as T[];

/** SQL, with user ?1: the user joined `d`. */
const JOINED = "EXISTS (SELECT 1 FROM user_domains j WHERE j.user_id = ?1 AND j.domain_id = d.id AND j.joined = 1)";
const IS_OWNER = "EXISTS (SELECT 1 FROM users o WHERE o.id = ?1 AND o.is_owner = 1)";

/**
 * SQL, with user ?1: the user may see the course page of `d`. Public and link courses are open to anyone, a private
 * one (removed ones included) to its author and to members. An owner-only domain is the app owner's, whatever its
 * other columns or a stale membership say.
 */
const VISIBLE = `d.taken_down_at IS NULL AND d.retired = 0 AND (
    (d.owner_only = 1 AND ${IS_OWNER})
    OR (d.owner_only = 0 AND (
      (d.removed_at IS NULL AND (d.visibility IN ('public', 'link') OR d.author_id IS ?1)) OR ${JOINED})))`;

/** SQL: the user id of the author of `d`. Seed courses (author_id NULL) are the app owner's work. */
const AUTHOR = "COALESCE(d.author_id, (SELECT MIN(ow.id) FROM users ow WHERE ow.is_owner = 1))";
/** What an author without a display name is called (only possible for seed courses: sharing requires one). */
const AUTHOR_NAME = "COALESCE(a.display_name, 'Clueless')";

const LIVE_LESSONS = "FROM topics t WHERE t.domain_id = d.id AND t.retired = 0";

/** The columns of a card. */
const CARD = `d.id AS domainId, d.share_slug AS slug, d.name AS name, d.summary AS summary, d.language AS language,
  ${AUTHOR_NAME} AS author,
  (SELECT COUNT(*) ${LIVE_LESSONS} AND t.planned = 0) AS lessons,
  (SELECT COUNT(*) FROM user_domains l WHERE l.domain_id = d.id AND l.joined = 1 AND l.user_id IS NOT ${AUTHOR}) AS learners,
  (d.owner_only = 0 AND ${AUTHOR} IS NOT ?1 AND ${JOINED}) AS joined,
  (${AUTHOR} IS ?1) AS mine`;
const FROM = `FROM domains d LEFT JOIN users a ON a.id = ${AUTHOR}`;

type CardRow = Omit<CatalogCourse, "joined" | "mine"> & { domainId: string; joined: number; mine: number };

const toCard = (r: CardRow): CatalogCourse => ({
  slug: r.slug,
  name: r.name,
  summary: r.summary,
  language: r.language,
  author: r.author,
  lessons: r.lessons,
  learners: r.learners,
  joined: r.joined === 1,
  mine: r.mine === 1,
});

/** The seed courses of user ?1, for "Your courses". They are the app owner's work; anyone else gets none. */
export async function getSeedCourses(db: D1Database, userId: number): Promise<SeedCourse[]> {
  const res = await db
    .prepare(
      `SELECT d.id AS id, d.name AS name, d.visibility AS visibility, d.share_slug AS slug,
         (SELECT COUNT(*) ${LIVE_LESSONS} AND t.planned = 0) AS lessons,
         (SELECT COUNT(*) ${LIVE_LESSONS} AND t.planned = 1) AS planned,
         (SELECT COUNT(*) FROM user_domains l
          WHERE l.domain_id = d.id AND l.joined = 1 AND l.user_id <> ?1 AND d.owner_only = 0) AS learners
       FROM domains d JOIN tracks tr ON tr.id = d.track_id
       WHERE d.author_id IS NULL AND d.retired = 0 AND d.taken_down_at IS NULL AND ${AUTHOR} IS ?1
       ORDER BY tr.order_index, d.order_index, d.id`,
    )
    .bind(userId)
    .all<SeedCourse>();
  return res.results;
}

/** Search ignores case and Latin accents. Only U+0300-036F is stripped: Japanese voicing marks tell words apart. */
const searchKey = (s: string) => fold(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u0111/g, "d");

/** Public courses whose name, summary, description, lesson titles or author match `q` (all of them when empty). */
export async function searchCatalog(db: D1Database, userId: number, q: string): Promise<CatalogResponse> {
  const query = q.trim();
  if (query.length > QUERY_MAX) throw badRequest("bad_query");
  const needle = searchKey(query);
  const listed = `d.visibility = 'public' AND d.owner_only = 0 AND d.retired = 0 AND d.removed_at IS NULL
    AND d.taken_down_at IS NULL AND d.share_slug IS NOT NULL AND EXISTS (SELECT 1 ${LIVE_LESSONS} AND t.planned = 0)`;
  // Matched here, not in SQL (SQLite folds ASCII only). Lesson bodies are never read.
  const [courseQ, titleQ] = await db.batch([
    db.prepare(`SELECT ${CARD}, d.description AS description ${FROM} WHERE ${listed}`).bind(userId),
    db
      .prepare(
        `SELECT t.domain_id AS domainId, t.title AS title FROM topics t JOIN domains d ON d.id = t.domain_id
         WHERE ?1 <> '' AND t.retired = 0 AND ${listed}`,
      )
      .bind(needle),
  ]);
  const titles = new Map<string, string[]>();
  for (const { domainId, title } of rows<{ domainId: string; title: string }>(titleQ!)) {
    const list = titles.get(domainId);
    if (list) list.push(title);
    else titles.set(domainId, [title]);
  }
  const has = (s: string) => searchKey(s).includes(needle);
  /** 0 = name, 1 = summary or author, 2 = description or a lesson title, -1 = no match. */
  const rank = (r: CardRow & { description: string }) => {
    if (needle === "" || has(r.name)) return 0;
    if (has(r.summary) || has(r.author)) return 1;
    return has(r.description) || (titles.get(r.domainId) ?? []).some(has) ? 2 : -1;
  };
  const courses = rows<CardRow & { description: string }>(courseQ!)
    .map((r) => ({ r, rank: rank(r) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || b.r.learners - a.r.learners || a.r.name.localeCompare(b.r.name))
    .slice(0, RESULT_LIMIT)
    .map((x) => toCard(x.r));
  return { courses };
}

/** Fenced blocks and code spans, kept at odd indexes (as in core/wikilinks.ts). */
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/;
const WIKILINK = /\[\[([a-z0-9][a-z0-9-]*)(?:\|([^\]\n]+))?\]\]/g;

/**
 * The sample is read outside the course, so its [[links]] become plain words: a lesson id holds its author's user
 * id, and an unlabelled link may point at a lesson of a course the reader may not see.
 */
function unlink(md: string, titles: Map<string, string>): string {
  return md
    .split(CODE)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(WIKILINK, (_all, id: string, label: string | undefined) => label ?? titles.get(id) ?? "another lesson"),
    )
    .join("");
}

export async function getCatalogCourse(db: D1Database, userId: number, slug: string): Promise<CatalogDetail> {
  const inCourse = `FROM topics t JOIN domains d ON d.id = t.domain_id WHERE d.share_slug = ?2 AND t.retired = 0 AND ${VISIBLE}`;
  const order = "ORDER BY t.order_index, t.id";
  const [courseQ, outlineQ, sampleQ] = await db.batch(
    [
      `SELECT ${CARD}, d.description AS description, d.visibility AS visibility ${FROM} WHERE d.share_slug = ?2 AND ${VISIBLE}`,
      `SELECT t.id AS id, t.title AS title, t.section AS section, t.planned AS planned ${inCourse} ${order}`,
      `SELECT t.title AS title, t.lesson_md AS lessonMd ${inCourse} AND t.planned = 0 ${order} LIMIT 1`,
    ].map((s) => db.prepare(s).bind(userId, slug)),
  );
  const course = rows<CardRow & { description: string; visibility: CourseVisibility }>(courseQ!)[0];
  if (!course) throw notFound("course");
  const outline = rows<{ id: string; title: string; section: string | null; planned: number }>(outlineQ!);
  const sample = rows<{ title: string; lessonMd: string }>(sampleQ!)[0];
  return {
    ...toCard(course),
    domainId: course.domainId,
    description: course.description,
    visibility: course.visibility,
    outline: outline.map((t) => ({ title: t.title, section: t.section, planned: t.planned === 1 })),
    sample: sample
      ? { title: sample.title, lessonMd: unlink(sample.lessonMd, new Map(outline.map((t) => [t.id, t.title]))) }
      : null,
  };
}

/** Joins a public or link course, or one the user had joined before and may still see. Idempotent; switches it on. */
export async function joinCourse(db: D1Database, userId: number, slug: string, now: Date): Promise<{ domainId: string }> {
  // One batch (one transaction): the visibility that is checked is the one the membership is written under. The
  // author and the owner of a private domain need no membership, so no row is written for them.
  const [, found] = await db.batch([
    db
      .prepare(
        `INSERT INTO user_domains (user_id, domain_id, enabled, joined, joined_at)
         SELECT ?1, d.id, 1, 1, ?3 FROM domains d
         WHERE d.share_slug = ?2 AND d.owner_only = 0 AND ${AUTHOR} IS NOT ?1 AND ${VISIBLE}
         ON CONFLICT(user_id, domain_id) DO UPDATE SET enabled = 1, joined = 1,
           joined_at = CASE WHEN user_domains.joined = 1 THEN user_domains.joined_at ELSE excluded.joined_at END`,
      )
      .bind(userId, slug, now.toISOString()),
    db.prepare(`SELECT d.id AS domainId FROM domains d WHERE d.share_slug = ?2 AND ${VISIBLE}`).bind(userId, slug),
  ]);
  const course = rows<{ domainId: string }>(found!)[0];
  if (!course) throw notFound("course");
  return { domainId: course.domainId };
}

/** Cards leave the schedule; progress and the on/off and lessons-per-day choices are kept for a later return. */
export async function leaveCourse(db: D1Database, userId: number, domainId: string): Promise<void> {
  const res = await db
    .prepare(
      `UPDATE user_domains SET joined = 0 WHERE user_id = ?1 AND domain_id = ?2 AND joined = 1
         AND EXISTS (SELECT 1 FROM domains d WHERE d.id = ?2 AND d.owner_only = 0 AND ${AUTHOR} IS NOT ?1)`,
    )
    .bind(userId, domainId)
    .run();
  if (res.meta.changes === 0) throw notFound("course");
}

export async function reportCourse(db: D1Database, userId: number, slug: string, reason: string, now: Date): Promise<void> {
  const clean = cleanText("reason", reason, COURSE_INFO_LIMITS.reportReason, { required: true });
  const target = `SELECT d.id FROM domains d WHERE d.share_slug = ?2 AND ${VISIBLE}`;
  // There is no unique index: one transaction keeps one open report per user and course.
  const [, , found] = await db.batch([
    db
      .prepare(
        `UPDATE course_reports SET reason = ?3, created_at = ?4
         WHERE user_id = ?1 AND resolved_at IS NULL AND domain_id IN (${target})`,
      )
      .bind(userId, slug, clean, now.toISOString()),
    db
      .prepare(
        `INSERT INTO course_reports (domain_id, user_id, reason, created_at)
         SELECT d.id, ?1, ?3, ?4 FROM domains d WHERE d.share_slug = ?2 AND ${VISIBLE}
           AND NOT EXISTS (SELECT 1 FROM course_reports r WHERE r.domain_id = d.id AND r.user_id = ?1 AND r.resolved_at IS NULL)`,
      )
      .bind(userId, slug, clean, now.toISOString()),
    db.prepare(target).bind(userId, slug),
  ]);
  if (rows(found!).length === 0) throw notFound("course");
}

/** App owner only (404 for anyone else): open reports, newest first. */
export async function listReports(db: D1Database, userId: number): Promise<{ reports: CourseReport[] }> {
  if (!(await isAppOwner(db, userId))) throw notFound("page");
  const { results } = await db
    .prepare(
      `SELECT r.id AS id, r.domain_id AS domainId, d.share_slug AS slug, d.name AS courseName,
         ${AUTHOR_NAME} AS author,
         r.reason AS reason, r.created_at AS createdAt, d.taken_down_at IS NOT NULL AS takenDown
       FROM course_reports r JOIN domains d ON d.id = r.domain_id LEFT JOIN users a ON a.id = ${AUTHOR}
       WHERE r.resolved_at IS NULL ORDER BY r.created_at DESC, r.id DESC LIMIT ?1`,
    )
    .bind(REPORT_LIMIT)
    .all<Omit<CourseReport, "takenDown"> & { takenDown: number }>();
  return { reports: results.map((r) => ({ ...r, takenDown: r.takenDown === 1 })) };
}

/** App owner only: dismiss the report, or take the course down for everyone (which resolves all of its reports). */
export async function resolveReport(
  db: D1Database,
  userId: number,
  reportId: number,
  action: "dismiss" | "takedown",
  now: Date,
): Promise<void> {
  if (!(await isAppOwner(db, userId))) throw notFound("page");
  const at = now.toISOString();
  const open = "SELECT domain_id FROM course_reports WHERE id = ?1 AND resolved_at IS NULL";
  if (action === "dismiss") {
    const res = await db.prepare("UPDATE course_reports SET resolved_at = ?2 WHERE id = ?1 AND resolved_at IS NULL").bind(reportId, at).run();
    if (res.meta.changes === 0) throw notFound("report");
    return;
  }
  const [down, , found] = await db.batch([
    db
      .prepare(
        `UPDATE domains SET taken_down_at = COALESCE(taken_down_at, ?2), visibility = 'private'
         WHERE author_id IS NOT NULL AND id IN (${open})`,
      )
      .bind(reportId, at),
    db
      .prepare(
        `UPDATE course_reports SET resolved_at = ?2 WHERE resolved_at IS NULL
           AND domain_id IN (SELECT d.id FROM domains d WHERE d.taken_down_at IS NOT NULL AND d.id IN (${open}))`,
      )
      .bind(reportId, at),
    db.prepare("SELECT 1 FROM course_reports WHERE id = ?1 AND resolved_at IS NULL").bind(reportId),
  ]);
  if (down!.meta.changes > 0) return;
  // Still open and nothing taken down: a seed course. Otherwise there is no such open report.
  if (rows(found!).length > 0) throw badRequest("seed courses cannot be taken down");
  throw notFound("report");
}
