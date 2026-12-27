import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { COURSE_INFO_LIMITS } from "../../core/catalog";
import { api } from "../api";
import { notifyError } from "../errors";

/** Report a course to the app owner: a short reason. Bottom sheet on phones (like FlagDialog). */
export function ReportSheet({ slug, open, onClose }: { slug: string; open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  const trimmed = reason.trim();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!trimmed || pending) return;
    setPending(true);
    try {
      await api(`/api/catalog/${encodeURIComponent(slug)}/report`, { method: "POST", json: { reason: trimmed } });
      toast.success("Report sent");
      setReason("");
      onClose();
    } catch (err) {
      notifyError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="report-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // backdrop tap
      }}
      className="m-0 mt-auto w-full max-w-none rounded-t-[26px] bg-surface p-0 text-ink shadow-[inset_0_0_0_1px_var(--stone-edge)] backdrop:bg-[rgba(14,30,26,0.55)] md:m-auto md:max-w-md md:rounded-[24px_28px_24px_26px]"
    >
      <form onSubmit={(e) => void submit(e)} className="px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 md:px-5 md:pb-5">
        <h2 id="report-title" className="text-lg font-bold">
          Report this course
        </h2>
        <p className="mt-1 text-sm text-muted">The app owner reads it and can take the course down.</p>
        <label htmlFor="report-reason" className="sr-only">
          What is wrong
        </label>
        <textarea
          id="report-reason"
          value={reason}
          maxLength={COURSE_INFO_LIMITS.reportReason}
          onChange={(e) => setReason(e.target.value)}
          rows={4}
          placeholder="What is wrong with it?"
          className="field mt-3 resize-y px-3.5 py-3 text-base leading-relaxed"
        />
        <p className="mt-1 text-right text-xs tabular-nums text-muted">
          {reason.length}/{COURSE_INFO_LIMITS.reportReason}
        </p>
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={onClose} className="btn-quiet flex-1">
            Cancel
          </button>
          <button type="submit" disabled={!trimmed || pending} className="btn-primary flex-1">
            {pending ? "Sending…" : "Send report"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
