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
      toast.success("Đã gửi, Claude sẽ sửa thẻ này");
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
      className="m-0 mt-auto w-full max-w-none rounded-t-2xl border border-line bg-surface p-0 text-ink backdrop:bg-black/45 md:m-auto md:max-w-md md:rounded-2xl"
    >
      <form
        onSubmit={(e) => void submit(e)}
        className="px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 md:px-5 md:pb-5"
      >
        <h2 id="flag-title" className="text-base font-semibold">
          Báo thẻ này có vấn đề
        </h2>
        <p className="mt-1 text-sm text-muted">Sai, khó hiểu hay mơ hồ? Ghi ngắn gọn để Claude sửa lại.</p>
        <label htmlFor="flag-reason" className="sr-only">
          Lý do
        </label>
        <textarea
          id="flag-reason"
          value={reason}
          maxLength={MAX_REASON}
          onChange={(e) => setReason(e.target.value)}
          rows={4}
          placeholder="Ví dụ: đáp án thiếu trường hợp…"
          className="mt-3 block w-full resize-y rounded-xl border border-line bg-bg px-3.5 py-3 text-base leading-relaxed text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
        />
        <p className="mt-1 text-right text-xs tabular-nums text-muted">
          {reason.length}/{MAX_REASON}
        </p>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 flex-1 rounded-xl border border-line px-4 text-[15px] font-medium text-muted hover:text-ink"
          >
            Huỷ
          </button>
          <button
            type="submit"
            disabled={!trimmed || pending}
            className="min-h-11 flex-1 rounded-xl bg-accent px-4 text-[15px] font-semibold text-accent-ink disabled:opacity-45"
          >
            {pending ? "Đang gửi…" : "Gửi"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
