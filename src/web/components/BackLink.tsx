import { Link, useLocation, useNavigate } from "react-router";
import { backTarget } from "../lib/back";
import { BackIcon } from "./icons";

const CLASS =
  "-ml-2 mb-1 inline-flex min-h-11 items-center gap-0.5 rounded-xl pl-1 pr-3 text-sm font-medium text-muted hover:text-ink";

/** Back link top-left of the inner screens (default: back to Today). */
export function BackLink({ to = "/", label = "Today" }: { to?: string; label?: string }) {
  return (
    <Link to={to} className={CLASS}>
      <BackIcon />
      {label}
    </Link>
  );
}

/**
 * Back to wherever the reader came from inside the app ("Back", history -1); a cold open falls back to the fixed
 * parent page (`to`/`label`).
 */
export function HistoryBackLink({ to, label }: { to: string; label: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const idx: unknown = typeof window === "undefined" ? undefined : (window.history.state as { idx?: unknown } | null)?.idx;
  const target = backTarget(location.key, idx, { to, label });
  if (target.kind === "link") return <BackLink to={target.to} label={target.label} />;
  return (
    <button type="button" onClick={() => void navigate(-1)} className={CLASS}>
      <BackIcon />
      {target.label}
    </button>
  );
}
