import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Link } from "react-router";
import { LessonLinkContext } from "../lessonLinks";
import { LessonReading, useLibraryTopic } from "./LessonReading";

interface LessonSheetProps {
  /** Lesson to show; null = closed. */
  topicId: string | null;
  /** Known before the lesson loads (from the card), so the dialog is labelled from the first frame. */
  title: string;
  /** Asks the opener to close (sets `topicId` to null). */
  onClose: () => void;
  /** Gets focus back once the dialog has actually closed. */
  returnFocus?: RefObject<HTMLElement | null>;
}

/**
 * The lesson over a study screen, without leaving it: a modal sheet (native <dialog>, so Esc, focus moving in and
 * an inert page behind come from the browser). Bottom sheet on phones, centred panel on desktop; it scrolls on its
 * own while the page behind is locked. Links to other lessons swap the sheet's lesson in place; only "Open full
 * page" leaves. Closing leaves the screen underneath exactly as it was.
 */
export function LessonSheet({ topicId, title, onClose, returnFocus }: LessonSheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const pressOnBackdrop = useRef(false);
  const titleId = useId();
  /** The lesson on show: starts at `topicId`, follows links inside the sheet. */
  const [current, setCurrent] = useState(topicId);
  const [prevTopicId, setPrevTopicId] = useState(topicId);
  if (topicId !== prevTopicId) {
    setPrevTopicId(topicId);
    setCurrent(topicId);
  }

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (topicId && !dialog.open) {
      dialog.showModal();
      // First focus on Close, not the "Open full page" link: Enter right after opening must not leave the screen.
      closeRef.current?.focus();
    } else if (!topicId && dialog.open) {
      dialog.close();
    }
  }, [topicId]);

  // Page behind stays put while the sheet scrolls. Cleanup also runs when "Open full page" navigates away.
  useEffect(() => {
    if (!topicId) return;
    const root = document.documentElement;
    const { overflow, scrollbarGutter } = root.style;
    // A classic (non-overlay) scrollbar would vanish with the lock and shift the page: keep its gutter.
    if (window.innerWidth > root.clientWidth) root.style.scrollbarGutter = "stable";
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = overflow;
      root.style.scrollbarGutter = scrollbarGutter;
    };
  }, [topicId]);

  function openInPlace(id: string) {
    setCurrent(id);
    ref.current?.scrollTo({ top: 0 });
    // The clicked link is gone with the old lesson: keep focus inside, on the sheet's title.
    titleRef.current?.focus({ preventScroll: true });
  }

  return (
    <dialog
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClose={() => {
        onClose();
        returnFocus?.current?.focus({ preventScroll: true });
      }}
      onCancel={(e) => {
        // Esc: close through state, like every other way out.
        e.preventDefault();
        onClose();
      }}
      // Backdrop: only a press that starts and ends outside the panel (a drag out of the text must not close it).
      onPointerDown={(e) => {
        pressOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressOnBackdrop.current) onClose();
        pressOnBackdrop.current = false;
      }}
      className="m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-[26px] bg-surface p-0 text-ink shadow-[inset_0_0_0_1px_var(--stone-edge)] backdrop:bg-[rgba(14,30,26,0.55)] md:m-auto md:max-h-[90vh] md:max-w-[720px] md:rounded-[24px_28px_24px_26px]"
    >
      {topicId && current && (
        <LessonLinkContext.Provider value={openInPlace}>
          <SheetContent
            id={current}
            fallbackTitle={current === topicId ? title : ""}
            titleId={titleId}
            titleRef={titleRef}
            closeRef={closeRef}
            onClose={onClose}
          />
        </LessonLinkContext.Provider>
      )}
    </dialog>
  );
}

interface SheetContentProps {
  id: string;
  fallbackTitle: string;
  titleId: string;
  titleRef: RefObject<HTMLHeadingElement | null>;
  closeRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}

function SheetContent({ id, fallbackTitle, titleId, titleRef, closeRef, onClose }: SheetContentProps) {
  const { load, retry } = useLibraryTopic(id);
  const title = load.state === "ok" ? load.detail.topic.title : fallbackTitle || "Lesson";
  return (
    <>
      <div className="sticky top-0 z-10 flex items-center gap-2 bg-surface/95 px-4 pb-2 pt-3 backdrop-blur-sm md:px-5">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Lesson</p>
          <h2 id={titleId} ref={titleRef} tabIndex={-1} className="truncate text-sm font-semibold outline-none">
            {title}
          </h2>
        </div>
        <Link
          to={`/library/${encodeURIComponent(id)}`}
          className="inline-flex min-h-11 shrink-0 items-center px-2 text-[13px] font-medium text-muted underline underline-offset-[0.2em] hover:text-ink"
        >
          Open full page
        </Link>
        <button type="button" ref={closeRef} onClick={onClose} className="btn-quiet shrink-0 px-4">
          Close
        </button>
      </div>
      <div className="px-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-1 md:px-5 md:pb-5">
        {load.state === "loading" ? (
          <div aria-busy="true" aria-label="Loading" className="paper h-[50vh] animate-pulse px-4 pt-6">
            <div className="mb-2 h-3 w-20 rounded bg-surface-2" />
            <div className="h-8 w-3/4 rounded-lg bg-surface-2" />
          </div>
        ) : load.state === "ok" ? (
          <LessonReading detail={load.detail} />
        ) : (
          <div className="slab px-4 py-6 text-center">
            <p className="text-sm text-muted">
              {load.state === "missing" ? "This lesson isn't in the library." : "Couldn't load this lesson."}
            </p>
            {load.state === "error" && (
              <button type="button" onClick={retry} className="btn-primary mt-3">
                Try again
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
