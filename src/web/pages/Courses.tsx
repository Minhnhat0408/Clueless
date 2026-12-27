import { Link } from "react-router";
import type { AuthoredCourse, SeedCourse, YourCourses } from "../../core/authoring";
import { HistoryBackLink } from "../components/BackLink";
import { LoadError, Skeletons } from "../components/CourseBits";
import { ChevronIcon } from "../components/icons";
import { learnersText, plural, SHARED_AS } from "../lib/catalog";
import { publishableIds } from "../lib/courses";
import "../styles/courses.css";
import { useScrollTop } from "../useScrollTop";
import { useApiQuery } from "../useApi";

/** "2 live, 1 waiting to publish". */
export function courseSummary(course: AuthoredCourse): string {
  if (course.lessons.length === 0) return "No lessons yet";
  const waiting = publishableIds(course).length;
  const live = course.lessons.filter((l) => l.state !== "draft").length;
  return [live > 0 && `${live} live`, waiting > 0 && `${waiting} waiting to publish`].filter(Boolean).join(", ");
}

/** "46 lessons, 71 planned". */
export const seedSummary = (c: SeedCourse) => `${plural(c.lessons, "lesson")}${c.planned > 0 ? `, ${c.planned} planned` : ""}`;

/** Every course of this user: the ones their AI wrote open for editing, the owner's seed ones open to read. */
export function Courses() {
  const { data, loading, reload } = useApiQuery<YourCourses>("/api/authoring");
  useScrollTop();

  return (
    <section>
      <HistoryBackLink to="/settings" label="Settings" />
      <h1 className="mb-4 text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Your courses</h1>
      {!data ? (
        loading ? <Skeletons rows={3} /> : <LoadError text="Couldn't load your courses." onRetry={reload} />
      ) : data.courses.length + (data.seed?.length ?? 0) === 0 ? (
        <Empty />
      ) : (
        <ul className="lib-stones flex flex-col gap-3">
          {data.courses.map((c) => (
            <li key={c.id}>
              <Link to={`/courses/c/${encodeURIComponent(c.id)}`} className="stone lib-stone">
                <span className="min-w-0 flex-1 leading-snug">
                  <span className="block text-[16px] font-semibold [overflow-wrap:anywhere]">{c.name}</span>
                  <span className={`mt-0.5 block text-[13px] ${publishableIds(c).length > 0 ? "font-semibold text-accent-text" : "text-muted"}`}>{courseSummary(c)}</span>
                  <span className="block text-[13px] text-muted">
                    {SHARED_AS[c.visibility]}
                    {(c.visibility !== "private" || c.learners > 0) && `, ${learnersText(c.learners)}`}
                  </span>
                </span>
                <ChevronIcon className="shrink-0 text-muted" />
              </Link>
            </li>
          ))}
          {data.seed?.map((c) => (
            <li key={c.id}>
              <Link
                to={c.slug ? `/c/${encodeURIComponent(c.slug)}` : `/library#domain-${encodeURIComponent(c.id)}`}
                className="stone lib-stone"
              >
                <span className="min-w-0 flex-1 leading-snug">
                  <span className="block text-[16px] font-semibold [overflow-wrap:anywhere]">{c.name}</span>
                  <span className="mt-0.5 block text-[13px] text-muted">{seedSummary(c)}</span>
                  <span className="block text-[13px] text-muted">
                    {c.visibility === "private" ? "Only you" : `${SHARED_AS[c.visibility]}, ${learnersText(c.learners)}`}
                  </span>
                </span>
                <ChevronIcon className="shrink-0 text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Empty() {
  return (
    <div className="slab grain px-4 py-6 sm:px-6">
      <svg className="course-water relative mx-auto block" width="160" height="62" viewBox="0 0 160 62" aria-hidden="true">
        <ellipse className="course-water-ring" cx="80" cy="34" rx="62" ry="22" />
        <ellipse className="course-water-ring" cx="80" cy="34" rx="62" ry="22" />
        <ellipse cx="80" cy="31" rx="30" ry="11" strokeDasharray="5 5" />
      </svg>
      <h2 className="relative mt-3 text-center text-lg font-bold">No courses yet</h2>
      <ol className="relative mx-auto mt-3 flex max-w-sm list-decimal flex-col gap-1.5 pl-5 text-sm text-muted">
        <li>Connect your own AI to Clueless.</li>
        <li>Ask it to plan a course and write the lessons.</li>
        <li>Read each draft here, then publish it to start studying.</li>
      </ol>
      <div className="relative mt-5 text-center">
        <Link to="/settings/ai" className="btn-primary">
          Connect your AI
        </Link>
      </div>
    </div>
  );
}
