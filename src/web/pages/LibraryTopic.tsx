import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router";
import type { LibraryTopicDetail } from "../../core/types";
import { api, ApiError } from "../api";
import { BackLink } from "../components/BackLink";
import { Backlinks } from "../components/Backlinks";
import { GlossList } from "../components/GlossList";
import { InlineMarkdown, Markdown } from "../components/Markdown";
import { PlannedSummary } from "../components/PlannedSummary";
import { StatusChip } from "../components/StatusChip";
import { notifyError } from "../errors";
import { markdownToHtml } from "../lesson";
import { clozeRevealedHtml } from "../lib/cloze";
import { useLessonRender } from "../useLessonRender";

const JA = /[぀-ヿ㐀-鿿]/;

type Load = { state: "loading" } | { state: "ok"; detail: LibraryTopicDetail } | { state: "missing" } | { state: "error" };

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
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);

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

  if (load.state === "loading") return <Skeleton />;
  if (load.state === "missing") return <Message text="This lesson isn't in the library." />;
  if (load.state === "error") {
    return (
      <Message text="Couldn't load this lesson.">
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="btn-primary mt-3">
          Try again
        </button>
      </Message>
    );
  }
  return <Reading detail={load.detail} />;
}

function Reading({ detail }: { detail: LibraryTopicDetail }) {
  const { topic } = detail;
  return (
    <article>
      <BackLink to="/library" label="Library" />
      <div className="paper -mx-1 px-4 pb-8 pt-6 sm:mx-0 sm:px-8 md:px-12 md:pb-12 md:pt-10">
        <header className="mb-7">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[13px] font-semibold text-done-text">{topic.domainName}</p>
            <StatusChip status={detail.status} />
          </div>
          <h1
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
    </article>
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
                  <p className="mt-2 text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
                    <InlineMarkdown source={c.extra} />
                  </p>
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

// ---------------------------------------------------------------------------

function Message({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <section>
      <BackLink to="/library" label="Library" />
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
