import { useEffect, useState } from "react";
import type { LibraryTopicDetail } from "../../core/types";
import { api, ApiError } from "../api";
import { notifyError } from "../errors";
import { markdownToHtml } from "../lesson";
import { clozeRevealedHtml } from "../lib/cloze";
import { useLessonRender } from "../useLessonRender";
import { Backlinks } from "./Backlinks";
import { GlossList } from "./GlossList";
import { Markdown } from "./Markdown";
import { PlannedSummary } from "./PlannedSummary";
import { StatusChip } from "./StatusChip";

const JA = /[぀-ヿ㐀-鿿]/;

export type TopicLoad =
  | { state: "loading" }
  | { state: "ok"; detail: LibraryTopicDetail }
  | { state: "missing" }
  | { state: "error" };

/** Fetches one library lesson (/api/library/topics/:id); `retry` refetches after an error. */
export function useLibraryTopic(id: string): { load: TopicLoad; retry: () => void } {
  const [load, setLoad] = useState<TopicLoad>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    setLoad({ state: "loading" });
    api<LibraryTopicDetail>(`/api/library/topics/${encodeURIComponent(id)}`).then(
      (detail) => {
        if (!stale) setLoad({ state: "ok", detail });
      },
      (e: unknown) => {
        if (stale) return;
        if (e instanceof ApiError && e.status === 404) {
          setLoad({ state: "missing" });
          return;
        }
        notifyError(e);
        setLoad({ state: "error" });
      },
    );
    return () => {
      stale = true;
    };
  }, [id, attempt]);

  return { load, retry: () => setAttempt((n) => n + 1) };
}

/**
 * The lesson on paper: domain, status, title, then the body with its cards and backlinks (or a planned entry's
 * summary). Shared by the library reading page and the lesson sheet over a review card.
 */
export function LessonReading({ detail, headingId }: { detail: LibraryTopicDetail; headingId?: string }) {
  const { topic } = detail;
  return (
    <div className="paper -mx-1 px-4 pb-8 pt-6 sm:mx-0 sm:px-8 md:px-12 md:pb-12 md:pt-10">
      <header className="mb-7">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[13px] font-semibold text-done-text">{topic.domainName}</p>
          <StatusChip status={detail.status} />
        </div>
        <h1
          id={headingId}
          lang={JA.test(topic.title) ? "ja" : undefined}
          className="mt-1 text-[28px] font-extrabold leading-[1.15] tracking-[-0.02em] [overflow-wrap:anywhere] md:text-[36px]"
        >
          {topic.title}
        </h1>
        {detail.status === "new" && (
          <p className="mt-3 text-sm text-muted">
            Not studied yet. You'll do the real lesson (answer first) on Today when its turn comes.
          </p>
        )}
      </header>

      {detail.status === "planned" ? <PlannedSummary detail={detail} /> : <LessonBody detail={detail} />}
    </div>
  );
}

/** A written lesson: body, its cards with answers shown, backlinks. */
function LessonBody({ detail }: { detail: LibraryTopicDetail }) {
  const render = useLessonRender();
  return (
    <>
      <Markdown source={detail.lessonMd} render={render} />

      {detail.cards.length > 0 && (
        <section aria-labelledby="cards-title" className="mt-10 border-t border-line pt-6">
          <h2 id="cards-title" className="text-lg font-bold tracking-[-0.01em]">
            Cards in this lesson
          </h2>
          <ul className="mt-4 flex flex-col gap-3">
            {detail.cards.map((c) => (
              <li key={c.id} className="slab px-4 py-3.5">
                <Markdown
                  source={c.front}
                  render={c.kind === "cloze" ? clozeRevealedHtml : markdownToHtml}
                  lang={JA.test(c.front) ? "ja" : undefined}
                  className="card-face card-face-sm font-medium"
                />
                <div className="mt-2.5 border-t border-line/70 pt-2.5">
                  <Markdown
                    source={c.back}
                    render={markdownToHtml}
                    lang={JA.test(c.back) ? "ja" : undefined}
                    className="card-face card-face-sm"
                  />
                  <GlossList sources={[c.front, c.back]} className="mt-2" />
                </div>
                {c.extra && (
                  <Markdown source={c.extra} render={markdownToHtml} className="card-face-small mt-2 text-xs! leading-relaxed!" />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <Backlinks links={detail.backlinks} />
    </>
  );
}
