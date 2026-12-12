import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, sql, type AnyColumn } from "drizzle-orm";
import type {
  LibraryDomain,
  LibraryResponse,
  LibraryTopicDetail,
  SearchHit,
  TopicLink,
  TopicStatus,
} from "../../core/types";
import { cards, domains, topicProgress, topics, tracks } from "../db/schema";
import { badRequest, notFound } from "./errors";

type Db = ReturnType<typeof drizzle>;

export const SEARCH_LIMIT = 30;
export const SNIPPET_MAX = 160;
const SNIPPET_LEAD = 60;
const QUERY_MAX = 100;

/** The user's status for a topic: done once completed, started once the pre-questions were answered. */
function statusOf(p: { startedAt: string | null; completedAt: string | null } | null): TopicStatus {
  if (p?.completedAt) return "done";
  return p?.startedAt ? "started" : "new";
}

/** Live topics whose `links_json` lists `topicId`, by order_index (unexecuted: await it or batch it). */
export function backlinksQuery(orm: Db, topicId: string) {
  return orm
    .select({ id: topics.id, title: topics.title })
    .from(topics)
    .innerJoin(domains, and(eq(domains.id, topics.domainId), eq(domains.retired, 0)))
    .innerJoin(tracks, and(eq(tracks.id, domains.trackId), eq(tracks.retired, 0)))
    .where(
      and(
        eq(topics.retired, 0),
        sql`exists (select 1 from json_each(${topics.linksJson}) where json_each.value = ${topicId})`,
      ),
    )
    .orderBy(asc(topics.orderIndex), asc(topics.id));
}

/** Every live track and domain (empty domains included, `topics: []`) and topic with this user's status, in one batch. */
export async function getLibrary(db: D1Database, userId: number): Promise<LibraryResponse> {
  const orm = drizzle(db);
  const [skeleton, rows, progress] = await orm.batch([
    orm
      .select({
        // Aliased: D1 rows come back keyed by column name, so the joined tables' `id`/`name` must not collide.
        trackId: sql<string>`${tracks.id}`.as("track_id"),
        trackName: sql<string>`${tracks.name}`.as("track_name"),
        domainId: sql<string>`${domains.id}`.as("domain_id"),
        domainName: sql<string>`${domains.name}`.as("domain_name"),
      })
      .from(domains)
      .innerJoin(tracks, and(eq(tracks.id, domains.trackId), eq(tracks.retired, 0)))
      .where(eq(domains.retired, 0))
      .orderBy(asc(tracks.orderIndex), asc(tracks.id), asc(domains.orderIndex), asc(domains.id)),
    orm
      .select({
        domainId: topics.domainId,
        id: topics.id,
        title: topics.title,
        order: topics.orderIndex,
        linksJson: topics.linksJson,
      })
      .from(topics)
      .where(eq(topics.retired, 0))
      .orderBy(asc(topics.orderIndex), asc(topics.id)),
    orm
      .select({ topicId: topicProgress.topicId, startedAt: topicProgress.startedAt, completedAt: topicProgress.completedAt })
      .from(topicProgress)
      .where(eq(topicProgress.userId, userId)),
  ]);
  const progressByTopic = new Map(progress.map((p) => [p.topicId, p]));

  const out: LibraryResponse = { tracks: [] };
  const domainById = new Map<string, LibraryDomain>();
  let track: LibraryResponse["tracks"][number] | undefined;
  for (const r of skeleton) {
    if (track?.id !== r.trackId) {
      track = { id: r.trackId, name: r.trackName, domains: [] };
      out.tracks.push(track);
    }
    const domain: LibraryDomain = { id: r.domainId, name: r.domainName, trackId: r.trackId, topics: [] };
    track.domains.push(domain);
    domainById.set(domain.id, domain);
  }
  // Topics of retired domains/tracks have no live domain here and drop out.
  const liveRows = rows.filter((r) => domainById.has(r.domainId));
  const live = new Set(liveRows.map((r) => r.id));
  for (const r of liveRows) {
    domainById.get(r.domainId)!.topics.push({
      id: r.id,
      title: r.title,
      domainId: r.domainId,
      order: r.order,
      status: statusOf(progressByTopic.get(r.id) ?? null),
      links: parseIds(r.linksJson).filter((id) => live.has(id)),
    });
  }
  return out;
}

function parseIds(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Raw markdown syntax out, whitespace collapsed: enough for a one-line preview. */
function plain(md: string): string {
  return md
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/\[\[|\]\]/g, "")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Up to SNIPPET_MAX characters starting SNIPPET_LEAD before the first match of `q`, or the lesson's opening. */
export function makeSnippet(lessonMd: string, q: string): string | null {
  const text = plain(lessonMd);
  const needle = q.toLowerCase();
  let at = text.toLowerCase().indexOf(needle);
  let source = text;
  if (at < 0) {
    // The match only exists in the raw markdown (e.g. q contains `[[`): window the raw text instead.
    const raw = lessonMd.toLowerCase().indexOf(needle);
    if (raw >= 0) {
      source = lessonMd.replace(/\s+/g, " ");
      at = source.toLowerCase().indexOf(needle);
    }
  }
  const start = at < 0 ? 0 : Math.max(0, at - SNIPPET_LEAD);
  const snippet = source.slice(start, start + SNIPPET_MAX).trim();
  return snippet === "" ? null : snippet;
}

/**
 * Title matches first, then lesson-content matches, at most SEARCH_LIMIT in all. Lessons are free to read
 * in the library, so every live lesson's content is searchable, started or not.
 */
export async function searchLibrary(db: D1Database, userId: number, rawQuery: string): Promise<{ hits: SearchHit[] }> {
  const q = rawQuery.trim();
  if (q.length < 1 || q.length > QUERY_MAX) throw badRequest("bad_query");
  const orm = drizzle(db);
  const base = () =>
    orm
      .select({
        id: topics.id,
        title: topics.title,
        domainName: domains.name,
        lessonMd: topics.lessonMd,
        startedAt: topicProgress.startedAt,
        completedAt: topicProgress.completedAt,
      })
      .from(topics)
      .innerJoin(domains, and(eq(domains.id, topics.domainId), eq(domains.retired, 0)))
      .innerJoin(tracks, and(eq(tracks.id, domains.trackId), eq(tracks.retired, 0)))
      .leftJoin(topicProgress, and(eq(topicProgress.topicId, topics.id), eq(topicProgress.userId, userId)));
  const order = [asc(tracks.orderIndex), asc(domains.orderIndex), asc(topics.orderIndex), asc(topics.id)] as const;
  // D1 caps a LIKE pattern at 50 bytes, below the 100-character query limit (and `%`, `_`, `\` would need
  // escaping). instr() is the same ASCII case-insensitive substring match with neither problem.
  const contains = (col: AnyColumn) => sql`instr(lower(${col}), lower(${q})) > 0`;
  const titleLike = contains(topics.title);
  const bodyLike = contains(topics.lessonMd);

  const [byTitle, byBody] = await orm.batch([
    base().where(and(eq(topics.retired, 0), titleLike)).orderBy(...order).limit(SEARCH_LIMIT),
    base().where(and(eq(topics.retired, 0), bodyLike, sql`not (${titleLike})`)).orderBy(...order).limit(SEARCH_LIMIT),
  ]);
  const hits = [...byTitle, ...byBody].slice(0, SEARCH_LIMIT).map(
    (r): SearchHit => ({
      id: r.id,
      title: r.title,
      domainName: r.domainName,
      status: statusOf(r),
      snippet: makeSnippet(r.lessonMd, q),
    }),
  );
  return { hits };
}

/** A live topic's full lesson and cards. Read-only: starting or completing stays in the lessons service. */
export async function getLibraryTopic(db: D1Database, userId: number, topicId: string): Promise<LibraryTopicDetail> {
  const orm = drizzle(db);
  const [topicRows, progress, cardRows, backlinks] = await orm.batch([
    orm
      .select({
        id: topics.id,
        title: topics.title,
        domainName: domains.name,
        trackId: domains.trackId,
        roadmapUrl: topics.roadmapUrl,
        sourcesJson: topics.sourcesJson,
        lessonMd: topics.lessonMd,
      })
      .from(topics)
      .innerJoin(domains, and(eq(domains.id, topics.domainId), eq(domains.retired, 0)))
      .innerJoin(tracks, and(eq(tracks.id, domains.trackId), eq(tracks.retired, 0)))
      .where(and(eq(topics.id, topicId), eq(topics.retired, 0))),
    orm
      .select({ startedAt: topicProgress.startedAt, completedAt: topicProgress.completedAt })
      .from(topicProgress)
      .where(and(eq(topicProgress.userId, userId), eq(topicProgress.topicId, topicId))),
    orm
      .select({ id: cards.id, kind: cards.kind, front: cards.front, back: cards.back, extra: cards.extra })
      .from(cards)
      .where(and(eq(cards.topicId, topicId), eq(cards.retired, 0)))
      .orderBy(asc(cards.id)),
    backlinksQuery(orm, topicId),
  ]);
  const t = topicRows[0];
  if (!t) throw notFound("topic");
  return {
    topic: {
      id: t.id,
      title: t.title,
      domainName: t.domainName,
      trackId: t.trackId,
      roadmapUrl: t.roadmapUrl,
      sources: JSON.parse(t.sourcesJson) as string[],
    },
    status: statusOf(progress[0] ?? null),
    lessonMd: t.lessonMd,
    cards: cardRows,
    backlinks: backlinks satisfies TopicLink[],
  };
}
