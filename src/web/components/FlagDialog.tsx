import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api } from "../api";
import { notifyError } from "../errors";

const MAX_REASON = 500;

interface FlagDialogProps {
  /** Card being flagged; null = closed. */
  cardId: string | null;
  onClose: () => void;
}

/** FR12 🚩: a short reason → POST /api/cards/:id/flag. Bottom sheet on phones, centred dialog on desktop. */
export function FlagDialog({ cardId, onClose }: FlagDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (cardId && !dialog.open) {
      setReason("");
      dialog.showModal();
    } else if (!cardId && dialog.open) {
      dialog.close();
    }
  }, [cardId]);

  const trimmed = reason.trim();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!cardId || !trimmed || pending) return;
    setPending(true);
    try {
      await api(`/api/cards/${encodeURIComponent(cardId)}/flag`, { method: "POST", json: { reason: trimmed } });
      toast.success("Sent. Claude will fix this card");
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
      aria-labelledby="flag-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // backdrop tap
      }}
      className="m-0 mt-auto w-full max-w-none rounded-t-[26px] bg-surface p-0 text-ink shadow-[inset_0_0_0_1px_var(--stone-edge)] backdrop:bg-[rgba(14,30,26,0.55)] md:m-auto md:max-w-md md:rounded-[24px_28px_24px_26px]"
    >
      <form
        onSubmit={(e) => void submit(e)}
        className="px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 md:px-5 md:pb-5"
      >
        <h2 id="flag-title" className="text-lg font-bold">
          Report a problem with this card
        </h2>
        <p className="mt-1 text-sm text-muted">Wrong, confusing or vague? Write a short note so Claude can fix it.</p>
        <label htmlFor="flag-reason" className="sr-only">
          Reason
        </label>
        <textarea
          id="flag-reason"
          value={reason}
          maxLength={MAX_REASON}
          onChange={(e) => setReason(e.target.value)}
          rows={4}
          placeholder="e.g. the answer misses a case…"
          className="field mt-3 resize-y px-3.5 py-3 text-base leading-relaxed"
        />
        <p className="mt-1 text-right text-xs tabular-nums text-muted">
          {reason.length}/{MAX_REASON}
        </p>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="btn-quiet flex-1"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!trimmed || pending}
            className="btn-primary flex-1"
          >
            {pending ? "Sending…" : "Send"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
