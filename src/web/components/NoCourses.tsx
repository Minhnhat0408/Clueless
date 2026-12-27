import { Link, useLocation } from "react-router";
import { navTab } from "../lib/settingsIndex";
import { EmptyWater } from "./CourseBits";

/** Nothing to study yet (Today, Library, Settings): the way to a course, or to writing one. */
export function NoCourses({ text }: { text: string }) {
  const { pathname } = useLocation();
  return (
    <div className="slab grain px-4 py-6 text-center sm:px-6">
      <EmptyWater />
      <h2 className="relative mt-3 text-lg font-bold">No courses yet</h2>
      <p className="relative mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-muted">{text}</p>
      <div className="relative mt-4 flex flex-col items-center gap-1">
        <Link to="/explore" state={{ tab: navTab(pathname) }} className="btn-primary">
          Find a course
        </Link>
        <Link to="/settings/ai" className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-muted underline underline-offset-[0.25em] hover:text-ink">
          Or write your own with your AI
        </Link>
      </div>
    </div>
  );
}
