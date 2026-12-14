import type { TopicStatus } from "../../core/types";

const CHIP: Record<TopicStatus, { label: string; className: string }> = {
  done: { label: "Done", className: "bg-done-soft text-done-text" },
  started: { label: "In progress", className: "bg-accent-soft text-accent-text" },
  new: { label: "Not started", className: "bg-surface-2 text-muted shadow-[inset_0_0_0_1px_var(--line)]" },
  planned: { label: "Coming soon", className: "bg-surface-2 text-muted opacity-70 shadow-[inset_0_0_0_1px_var(--line)]" },
};

/** A topic's study status as a small pill. */
export function StatusChip({ status, className = "" }: { status: TopicStatus; className?: string }) {
  const c = CHIP[status];
  return (
    <span className={`inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold ${c.className} ${className}`}>
      {c.label}
    </span>
  );
}
