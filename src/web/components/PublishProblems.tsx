import { useEffect, useRef } from "react";
import { Link } from "react-router";
import { problemsText, type LessonProblems } from "../lib/courses";
import { CopyButton } from "./CopyButton";

/** A refused publish (422): nothing went live; every problem, per lesson, ready to hand back to the AI. */
export function PublishProblems({ problems, titles }: { problems: LessonProblems[]; titles: Map<string, string> }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
    ref.current?.focus({ preventScroll: true });
  }, [problems]);
  return (
    <div ref={ref} role="alert" tabIndex={-1} className="slab mb-5 scroll-mt-24 px-4 py-4">
      <h2 className="text-base font-bold text-danger">Nothing was published</h2>
      <p className="mt-1 text-sm text-muted">Send these to your AI, let it save the drafts again, then publish.</p>
      <ul className="mt-3 flex flex-col gap-3">
        {problems.map((p) => (
          <li key={p.lessonId} className="border-l-2 border-danger pl-3 text-sm [overflow-wrap:anywhere]">
            <Link to={`/courses/${encodeURIComponent(p.lessonId)}`} className="font-semibold underline underline-offset-[0.2em]">
              {titles.get(p.lessonId) ?? p.lessonId}
            </Link>
            <ul className="mt-1 list-disc pl-4 text-muted">
              {p.problems.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <CopyButton text={problemsText(problems, titles)} label="Copy for your AI" className="btn-primary mt-4 w-full" />
    </div>
  );
}

/** The AI saved again (or the draft went away) after it was shown: what is on screen now is the new one. */
export function DraftChanged({ names }: { names: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
    ref.current?.focus({ preventScroll: true });
  }, [names]);
  return (
    <div ref={ref} role="alert" tabIndex={-1} className="slab mb-5 scroll-mt-24 px-4 py-4">
      <h2 className="text-base font-bold text-accent-text">The draft changed. Read it again</h2>
      <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">
        Nothing was published: {names.join(", ")} changed after this page loaded. You are now seeing the latest.
      </p>
    </div>
  );
}
