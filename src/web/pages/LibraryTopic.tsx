import { useEffect, type ReactNode } from "react";
import { useParams } from "react-router";
import { HistoryBackLink } from "../components/BackLink";
import { LessonReading, useLibraryTopic } from "../components/LessonReading";

/**
 * Free reading of any live lesson (/library/:id): body, its cards with answers shown, and backlinks. Read-only:
 * starting/completing a topic stays on Today's answer-first flow. A planned roadmap entry shows its summary instead.
 */
export function LibraryTopic() {
  const { id = "" } = useParams();
  // Keyed: following a wikilink to another lesson starts from a clean slate, never the previous lesson's body.
  return <LibraryTopicPage key={id} id={id} />;
}

function LibraryTopicPage({ id }: { id: string }) {
  const { load, retry } = useLibraryTopic(id);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);

  if (load.state === "loading") return <Skeleton />;
  if (load.state === "missing") return <Message text="This lesson isn't in the library." />;
  if (load.state === "error") {
    return (
      <Message text="Couldn't load this lesson.">
        <button type="button" onClick={retry} className="btn-primary mt-3">
          Try again
        </button>
      </Message>
    );
  }
  return (
    <article>
      <Back />
      <LessonReading detail={load.detail} />
    </article>
  );
}

/** Came from inside the app (a review, a search, another lesson) → "Back" there; opened cold → the Library. */
function Back() {
  return <HistoryBackLink to="/library" label="Library" />;
}

// ---------------------------------------------------------------------------

function Message({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <section>
      <Back />
      <div className="slab px-4 py-6 text-center">
        <p className="text-sm text-muted">{text}</p>
        {children}
      </div>
    </section>
  );
}

function Skeleton() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="mb-1 h-11 w-24" />
      <div className="paper h-[60vh] animate-pulse px-4 pt-6">
        <div className="mb-2 h-3 w-20 rounded bg-surface-2" />
        <div className="h-8 w-3/4 rounded-lg bg-surface-2" />
      </div>
    </div>
  );
}
