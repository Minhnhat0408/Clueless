import type { CatalogDetail, CatalogResponse, CourseReport } from "../../core/catalog";

/** Public courses whose name, summary, description, lesson titles or author match `q` (all of them when empty). */
export async function searchCatalog(_db: D1Database, _userId: number, _q: string): Promise<CatalogResponse> {
  throw new Error("not implemented");
}

export async function getCatalogCourse(_db: D1Database, _userId: number, _slug: string): Promise<CatalogDetail> {
  throw new Error("not implemented");
}

/** Joins a public or link course, or one the user had joined before and may still see. Idempotent; switches it on. */
export async function joinCourse(_db: D1Database, _userId: number, _slug: string, _now: Date): Promise<{ domainId: string }> {
  throw new Error("not implemented");
}

/** Cards leave the schedule; progress and the on/off and lessons-per-day choices are kept for a later return. */
export async function leaveCourse(_db: D1Database, _userId: number, _domainId: string): Promise<void> {
  throw new Error("not implemented");
}

export async function reportCourse(_db: D1Database, _userId: number, _slug: string, _reason: string, _now: Date): Promise<void> {
  throw new Error("not implemented");
}

/** App owner only (404 for anyone else): open reports, newest first. */
export async function listReports(_db: D1Database, _userId: number): Promise<{ reports: CourseReport[] }> {
  throw new Error("not implemented");
}

/** App owner only: dismiss the report, or take the course down for everyone (which resolves all of its reports). */
export async function resolveReport(_db: D1Database, _userId: number, _reportId: number, _action: "dismiss" | "takedown", _now: Date): Promise<void> {
  throw new Error("not implemented");
}
