import { useContext } from "react";
import { Link } from "react-router";
import { LessonLinkContext } from "../lessonLinks";
import type { TopicLink } from "../../core/types";

/** "Linked from": live lessons whose body links here, each opening the library reading page. */
export function Backlinks({ links }: { links: TopicLink[] }) {
  const openLessonInPlace = useContext(LessonLinkContext);
  if (links.length === 0) return null;
  return (
    <nav aria-labelledby="backlinks-title" className="slab-recess mt-8 px-4 py-3">
      <h2 id="backlinks-title" className="text-sm font-semibold">
        Linked from
      </h2>
      <ul className="mt-2 flex flex-col">
        {links.map((b) => (
          <li key={b.id}>
            <Link
              to={`/library/${encodeURIComponent(b.id)}`}
              onClick={(e) => {
                if (!openLessonInPlace || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                openLessonInPlace(b.id);
              }}
              className="flex min-h-11 items-center text-sm text-info underline underline-offset-[0.2em] [overflow-wrap:anywhere]"
            >
              {b.title}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
