import { useEffect, useId, useRef } from "react";
import { Link } from "react-router";
import { LessonReading, useLibraryTopic } from "./LessonReading";

interface LessonSheetProps {
  /** Lesson to show; null = closed. */
  topicId: string | null;
  /** Known before the lesson loads (from the card), so the dialog is labelled from the first frame. */
  title: string;
  onClose: () => void;
}

/**
 * The lesson over a study screen, without leaving it: a modal sheet (native <dialog>, so Esc, focus moving in and
 * an inert page behind come from the browser). Bottom sheet on phones, centred panel on desktop; it scrolls on its
 * own while the page behind is locked. Closing leaves the screen underneath exactly as it was.
 */
export function LessonSheet({ topicId, title, onClose }: LessonSheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (topicId && !dialog.open) {
      dialog.showModal();
      // First focus on Close, not the "Open full page" link: Enter right after opening must not leave the screen.
      closeRef.current?.focus();
    } else if (!topicId && dialog.open) dialog.close();
  }, [topicId]);

  // Page behind stays put while the sheet scrolls. Cleanup also runs when a link inside navigates away.
  useEffect(() => {
    if (!topicId) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, [topicId]);

  return (
    <dialog
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        // Esc: close through state so the opener can restore focus.
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // backdrop tap
      }}
      className="m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-[26px] bg-surface p-0 text-ink shadow-[inset_0_0_0_1px_var(--stone-edge)] backdrop:bg-[rgba(14,30,26,0.55)] md:m-auto md:h-[90vh] md:max-h-[90vh] md:max-w-[720px] md:rounded-[24px_28px_24px_26px]"
    >
      {topicId && (
        <>
          <div className="sticky top-0 z-10 flex items-center gap-2 bg-surface/95 px-4 pb-2 pt-3 backdrop-blur-sm md:px-5">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Lesson</p>
              <h2 id={titleId} className="truncate text-sm font-semibold">
                {title}
              </h2>
            </div>
            <Link
              to={`/library/${encodeURIComponent(topicId)}`}
              className="inline-flex min-h-11 shrink-0 items-center px-2 text-[13px] font-medium text-muted underline underline-offset-[0.2em] hover:text-ink"
            >
              Open full page
            </Link>
            <button type="button" ref={closeRef} onClick={onClose} className="btn-quiet shrink-0 px-4">
              Close
            </button>
          </div>
          <div className="px-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-1 md:px-5 md:pb-5">
            <SheetBody key={topicId} topicId={topicId} />
          </div>
        </>
      )}
    </dialog>
  );
}

function SheetBody({ topicId }: { topicId: string }) {
  const { load, retry } = useLibraryTopic(topicId);
  if (load.state === "loading") {
    return (
      <div aria-busy="true" aria-label="Loading" className="paper h-[50vh] animate-pulse px-4 pt-6">
        <div className="mb-2 h-3 w-20 rounded bg-surface-2" />
        <div className="h-8 w-3/4 rounded-lg bg-surface-2" />
      </div>
    );
  }
  if (load.state === "ok") return <LessonReading detail={load.detail} />;
  return (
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
  );
}
