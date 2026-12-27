import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/** Copies `text`; says so on the button itself. The text stays selectable next to it when the clipboard is refused. */
export function CopyButton({ text, label, className = "btn-quiet" }: { text: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it yourself");
    }
  }

  return (
    <button type="button" onClick={() => void copy()} className={className}>
      <span aria-live="polite">{copied ? "Copied" : label}</span>
    </button>
  );
}
