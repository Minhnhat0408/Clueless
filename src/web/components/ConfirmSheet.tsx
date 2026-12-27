import { useEffect, useRef, useState } from "react";

export interface Confirm {
  title: string;
  text: string;
  action: string;
  /** Label of the way out; "Keep it" by default. */
  cancel?: string;
  run: () => Promise<void>;
}

/** "Are you sure" for the removals: a bottom sheet on phones, a centred dialog on desktop (like FlagDialog). */
export function ConfirmSheet({ confirm, onClose }: { confirm: Confirm | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (confirm && !dialog.open) dialog.showModal();
    else if (!confirm && dialog.open) dialog.close();
  }, [confirm]);

  async function run() {
    if (!confirm || pending) return;
    setPending(true);
    try {
      await confirm.run();
    } finally {
      setPending(false);
      onClose();
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // backdrop tap
      }}
      className="m-0 mt-auto w-full max-w-none rounded-t-[26px] bg-surface p-0 text-ink shadow-[inset_0_0_0_1px_var(--stone-edge)] backdrop:bg-[rgba(14,30,26,0.55)] md:m-auto md:max-w-md md:rounded-[24px_28px_24px_26px]"
    >
      <div className="px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 md:px-5 md:pb-5">
        <h2 id="confirm-title" className="text-lg font-bold [overflow-wrap:anywhere]">
          {confirm?.title}
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">{confirm?.text}</p>
        <div className="mt-4 flex gap-2">
          <button type="button" autoFocus onClick={onClose} className="btn-quiet flex-1">
            {confirm?.cancel ?? "Keep it"}
          </button>
          <button type="button" disabled={pending} onClick={() => void run()} className="btn-quiet flex-1 text-danger!">
            {pending ? "Working…" : confirm?.action}
          </button>
        </div>
      </div>
    </dialog>
  );
}
