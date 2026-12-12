import { Link } from "react-router";
import { BackIcon } from "./icons";

/** Back link top-left of the inner screens (default: back to Today). */
export function BackLink({ to = "/", label = "Hôm nay" }: { to?: string; label?: string }) {
  return (
    <Link
      to={to}
      className="-ml-2 mb-1 inline-flex min-h-11 items-center gap-0.5 rounded-xl pl-1 pr-3 text-sm font-medium text-muted hover:text-ink"
    >
      <BackIcon />
      {label}
    </Link>
  );
}
