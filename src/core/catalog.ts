// Finding, joining and sharing courses: shared types and limits (worker, MCP tools and web). A course is a domain.

/**
 * private = only its author (or, for seed domains, the app owner) and people who had already joined.
 * link = anyone in the app who has the link. public = also listed in the catalog.
 */
export type CourseVisibility = "private" | "link" | "public";

export const COURSE_INFO_LIMITS = { summary: 160, description: 2_000, language: 40, displayName: 40, reportReason: 500 } as const;

/** A card in the catalog. */
export type CatalogCourse = {
  /** Path of the course page: /c/<slug>. */
  slug: string;
  name: string;
  summary: string;
  language: string;
  /** Display name of the author; seed courses are the app owner's. Never an email. */
  author: string;
  /** Live, written lessons. */
  lessons: number;
  /** People studying it, its author not counted. */
  learners: number;
  joined: boolean;
  /** The viewer wrote it, so there is nothing to join. */
  mine: boolean;
};
/** GET /api/catalog?q= : public courses, best match first. */
export type CatalogResponse = { courses: CatalogCourse[] };

/** GET /api/catalog/:slug : the course page; 404 for a private course unless the viewer joined or wrote it. */
export type CatalogDetail = CatalogCourse & {
  domainId: string;
  description: string;
  visibility: CourseVisibility;
  /** Lesson titles in learning order, planned ones included. */
  outline: { title: string; section: string | null; planned: boolean }[];
  /** The first lesson's body, to try before joining; null when there is none. */
  sample: { title: string; lessonMd: string } | null;
};

/** What the author edits. PUT /api/authoring/courses/:id takes all of it plus visibility; MCP may set the info of private courses only. */
export type CourseInfo = { name: string; summary: string; description: string; language: string };
export type CourseSettings = CourseInfo & { visibility: CourseVisibility };

/** GET /api/reports (app owner only). */
export type CourseReport = { id: number; domainId: string; slug: string | null; courseName: string; author: string; reason: string; createdAt: string; takenDown: boolean };
